// Work modes in practice (hooks/modes.ts is the pure half): the work state
// kept with the loop, the plan in use, weighing the signals at each prompt
// and stop, the switch a person approves, and `/devloop mode`.

import type { Loop, Work, WorkMode } from '../types'
export { workOf } from './modes'
import type { Config } from './config'
import { confirm } from './journal'
import { DEPTHS, depthOf, DOC_FILE, HOTFIX_LIMIT, isDepth, MAIN_ONLY, reproductionAfter, MODE_NAMES, MODES, modeNamed, modesLabel, modesOf, ownWork, planProgress, readPlan, scoreModes, signalsOf, suggestMode, suggestionText, withCommits, workOf } from './modes'
import { matchesAny } from './rules'
import { PLAN_COMMITS } from './scripts'
import { baseFor, git, loopOf, note, record, save } from './state'
import type { Engine, Place } from './state'

function hashOf(text: string): string {
  let h = 0
  for (let i = 0; i < text.length; i += 1) {
    h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0
  }

  return (h >>> 0).toString(16)
}

/**
 * A file the agent read or wrote: when it is a plan (by `modes.plans`, with
 * two or more tasks), it becomes the plan in use and its progress is kept.
 */
export async function notePlan($: Engine, at: Place, cfg: Config, rel: string | null): Promise<void> {
  if (rel === null || rel === '' || !matchesAny(rel, cfg.modes.plans)) {
    return
  }
  const text = await $.fs.read(`${at.root}/${rel}`).catch(() => null)
  if (text === null) {
    return
  }
  const read = readPlan(text)
  if (read === null) {
    return
  }
  const hash = hashOf(text)
  const loop = await loopOf($)
  const work = workOf(loop)
  if (work.plan?.path === rel && work.plan.hash === hash) {
    return
  }
  // A re-read keeps what the branch's commits said of each task until they are read again.
  const was = new Map((work.plan?.tasks ?? []).map(one => [one.commit ?? '', one.isCommitted === true]))
  const tasks = read.tasks.map(one => ({ ...one, isCommitted: one.commit !== undefined && one.commit !== null && was.get(one.commit) === true }))
  await save($, at.root, before => ({ ...before, work: { ...workOf(before), plan: { path: rel, hash, done: tasks.filter(one => one.isDone || one.isCommitted).length, total: read.total, tasks, settings: read.settings } } }))
  await notePlanCommits($, at, cfg).catch(() => undefined)
}

/**
 * The plan's tasks marked built by the branch's commits: a task whose commit
 * step's message is the subject of a commit since the change's base counts
 * as done, ticked or not (a builder in a worktree commits, a coordinator
 * cherry-picks, and nobody ticks the plan). Read at each stop and prompt.
 */
export async function notePlanCommits($: Engine, at: Place, cfg: Config, known?: string | null): Promise<void> {
  let plan = workOf(await loopOf($)).plan
  // A plan an earlier devloop stored has no commit read for any task: its file is read again for them.
  if (plan !== null && plan.tasks.every(one => one.commit === undefined)) {
    const text = await $.fs.read(`${at.root}/${plan.path}`).catch(() => null)
    const read = text === null ? null : readPlan(text)
    if (text !== null && read !== null) {
      const again = { ...plan, hash: hashOf(text), done: read.done, total: read.total, tasks: read.tasks, settings: read.settings }
      const path = plan.path
      await save($, at.root, before => {
        const now = workOf(before)

        return now.plan?.path === path ? { ...before, work: { ...now, plan: again } } : before
      })
      plan = again
    }
  }
  if (plan === null || !plan.tasks.some(one => one.commit !== undefined && one.commit !== null)) {
    return
  }
  // `known`: the base a snapshot just found; else the one the snapshot would find.
  const base = known !== undefined ? known : await baseFor($, at, cfg.defaultBranch).catch(() => null)
  const ran = await git($, at, PLAN_COMMITS, [base ?? ''])
  if (ran === null || ran.code !== 0) {
    return
  }
  const read = withCommits(plan, new Set(ran.out.split('\n').map(one => one.trim()).filter(one => one !== '')))
  if (read.done === plan.done && read.tasks.every((one, n) => one.isCommitted === (plan.tasks[n]?.isCommitted === true))) {
    return
  }
  await save($, at.root, before => {
    const now = workOf(before)

    return now.plan?.path === plan.path && now.plan.hash === plan.hash ? { ...before, work: { ...now, plan: { ...now.plan, tasks: read.tasks, done: read.done } } } : before
  })
}

/**
 * The session's starting point, kept once per session: what the branch
 * already held is not this session's work.
 */
async function startSession($: Engine, at: Place): Promise<Loop> {
  const session = await $.session.id().catch(() => null) ?? 'unknown'
  const loop = await loopOf($)
  if (workOf(loop).start?.session === session) {
    return loop
  }

  return save($, at.root, before => ({ ...before, work: { ...workOf(before), start: { session, tree: before.tree, changed: [...before.changed], lines: before.size.lines, touched: [] } } }))
}

/** A file this session wrote through a file tool: its own work even when the branch had already changed it. */
export async function noteTouched($: Engine, at: Place, rel: string | null): Promise<void> {
  if (rel === null || rel === '') {
    return
  }
  const start = workOf(await loopOf($)).start
  if (start === undefined || start === null || start.touched.includes(rel)) {
    return
  }
  await save($, at.root, before => {
    const now = workOf(before).start
    return now === undefined || now === null || now.touched.includes(rel) ? before : { ...before, work: { ...workOf(before), start: { ...now, touched: [...now.touched, rel].slice(-200) } } }
  })
}

/** The best mode the signals point at now, or null, with every mode that scored. */
async function weighed(cfg: Config, loop: Loop, words: string): Promise<{ mode: WorkMode; why: string } | null> {
  const work = workOf(loop)
  const own = ownWork(loop, work)
  const scored = scoreModes(signalsOf({
    words, branch: loop.limit.branch ?? null, changed: own.changed, lines: own.lines, isClean: own.isClean,
    plan: work.plan === null ? null : { path: work.plan.path, total: work.plan.total }, isSpec: loop.phase !== 'idle',
  }, cfg))

  const best = suggestMode(work.mode, scored, work.declined, cfg)

  return best === null ? null : { mode: best.mode, why: best.why }
}

/**
 * At each stop and each person's prompt: weighs the signals. They never
 * switch the mode or ask the person: words, files and branches are cheap
 * clues, not meaning ("bug fix + refactor" names two modes and asks for
 * neither). What they point at is kept as a hint the agent hears with the
 * next prompt; the agent, which has read the request, decides with the
 * devloop_mode tool. Docs and an audit still end by themselves on a change
 * they do not cover. Nothing is weighed under `modes.auto: "off"`.
 */
export async function weigh($: Engine, at: Place, cfg: Config, words: string, view?: (loop: Loop) => Loop): Promise<void> {
  if (cfg.modes.auto === 'off') {
    return
  }
  // `view`: the tree as a stop just read it, before the stop saves it (a shell's changes are not in the loop yet).
  const kept = await startSession($, at)
  const loop = view === undefined ? kept : view(kept)
  const now = workOf(loop)
  const own = ownWork(loop, now)
  // Docs mode ends by itself once a code file changes: back to small fix, which only adds rails.
  if (now.mode === 'docs' && own.changed.some(file => !DOC_FILE.test(file))) {
    await switchTo($, at, 'small-fix', 'a file other than documentation changed', false)

    return
  }
  // An audit ends by itself once this session changes the tree: the change is a small fix's, with its checks and review.
  if (now.mode === 'audit' && !own.isClean) {
    await switchTo($, at, 'small-fix', 'the audit changed a file, so it is a change now', false)

    return
  }
  // A hotfix that outgrew its limits: the agent hears that it reads as a bug fix now.
  const grown = now.mode === 'hotfix' && (own.changed.length > HOTFIX_LIMIT.files || own.lines > HOTFIX_LIMIT.lines)
    ? { mode: 'bug-fix' as WorkMode, why: `the hotfix is ${own.changed.length} files, ${own.lines} lines in this session` } : null
  const found = grown ?? (await weighed(cfg, loop, words))
  const hint = found === null || modesOf(now).includes(found.mode) || now.declined[found.mode] !== undefined ? null : { mode: found.mode, why: found.why }
  if (hint?.mode === now.hint?.mode && hint?.why === now.hint?.why) {
    return
  }
  await save($, at.root, before => ({ ...before, work: { ...workOf(before), hint } }))
}

/** Whether work is under way in this session: a new kind of work then joins as a side mode rather than replacing it. */
function isBusy(loop: Loop, work: Work): boolean {
  return !ownWork(loop, work).isClean
}

/**
 * The agent's decision (the devloop_mode tool). Under `modes.auto: "apply"`
 * a decision that only adds rails is made at once and the person sees a
 * toast: from small fix (unless a person set it) to another main mode, or a
 * side mode beside work under way. Anything else (leaving a mode with rails,
 * a rail-removing mode, reverse engineering, a mode a person set) is asked
 * of the person at the stop or their next prompt. Spec mode is
 * /devloop spec's.
 */
export async function decideMode($: Engine, at: Place, cfg: Config, name: string, reason: string, as: string): Promise<string> {
  const mode = modeNamed(name)
  if (mode === null) {
    return `No mode called "${name}". The modes: ${MODE_NAMES.join(', ')}.`
  }
  const loop = await loopOf($)
  const work = workOf(loop)
  if (mode === 'spec' || work.mode === 'spec') {
    return mode === 'spec' ? 'Spec mode starts when a person runs /devloop spec <name>: suggest that to them instead.' : 'A devloop spec is open: the mode is spec build until it closes.'
  }
  if (modesOf(work).includes(mode)) {
    return `${MODES[mode].label} is already in force (${modesLabel(work)}).`
  }
  // Quick removes the checks at stops and the review: the agent never proposes taking its own checks away.
  if (mode === 'quick') {
    return 'Quick mode removes the checks at stops and the review, so only a person chooses it: tell them /devloop mode sets how detailed the work is, and leave the choice to them.'
  }
  if (cfg.modes.auto === 'off') {
    return 'This repository sets modes.auto to "off": only a person switches, with /devloop mode. Say in your report which mode fits.'
  }
  if (work.declined[mode] !== undefined) {
    return `The person already kept ${modesLabel(work).toLowerCase()} over ${MODES[mode].label.toLowerCase()} in this change; it is not asked again. Say in your report why it fits, if it still does.`
  }
  // Beside work under way a new kind of work joins as a side mode, unless the main mode is small fix (no rails to keep) or the agent says otherwise.
  // A depth (quick, thorough) says how detailed the work is, beside whatever kind it is: always a side mode.
  const isSide = isDepth(mode) || as === 'side' || (as !== 'main' && work.mode !== 'small-fix' && isBusy(loop, work))
  if (isSide && MAIN_ONLY.includes(mode)) {
    return `${MODES[mode].label} cannot sit beside another mode; propose it as the main mode (as: "main") if it should replace ${MODES[work.mode].label.toLowerCase()}.`
  }
  if (MODES[mode].isRelaxing && !cfg.modes.relaxable.includes(mode)) {
    return `${MODES[mode].label} mode removes rails, and this repository's modes.relaxable does not allow it.`
  }
  const why = reason.trim().slice(0, 200) || 'no reason given'
  // A side mode only adds rails; a main switch from small fix only adds them too, unless it relaxes or needs the person's say.
  // Docs and spike remove rails even beside another mode (a spike stops the review), so they are always the person's; a main-only mode would drop the side modes, which is the person's too.
  const isSafe = MODES[mode].isRelaxing ? false
    : isSide ? true
      : !work.isPinned && isSafeBySelf(work.mode, mode) && !(MAIN_ONLY.includes(mode) && (work.also ?? []).length > 0)
  if (cfg.modes.auto === 'apply' && isSafe) {
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), hint: null } }))
    const said = isSide ? await addSide($, at, mode, `the agent decided: ${why}`, false) : await switchTo($, at, mode, `the agent decided: ${why}`, false)

    return `${said} The person was told, and can change it with /devloop mode.`
  }
  await save($, at.root, before => ({ ...before, work: { ...workOf(before), hint: null, pending: { mode, why: `the agent proposed it: ${why}`, isWorded: false, isSide } } }))

  return `Proposed: the person is asked at the end of this turn whether to ${isSide ? `add ${MODES[mode].label.toLowerCase()} beside ${modesLabel(work).toLowerCase()}` : `switch to ${MODES[mode].label.toLowerCase()} mode`}. Until they answer, work under ${modesLabel(work).toLowerCase()}'s rails.`
}

/**
 * Whether a main switch adds rails only: from small fix, which has none of
 * its own to lose, to a mode that removes none and needs nothing of the
 * person (reverse engineering asks whether the target may be studied).
 */
function isSafeBySelf(from: WorkMode, to: WorkMode): boolean {
  return from === 'small-fix' && !MODES[to].isRelaxing && to !== 'reverse' && to !== 'spec'
}

/**
 * At a person's prompt or at a stop: a proposal waiting for the person is
 * asked now, in one dialog: Switch (or Add alongside, for a side mode) or
 * Keep. Answers are recorded.
 */
export async function askPending($: Engine, at: Place): Promise<string | null> {
  const loop = await loopOf($)
  const work = workOf(loop)
  const pending = work.pending
  if (pending === null || modesOf(work).includes(pending.mode)) {
    return null
  }
  const keep = `Keep ${modesLabel(work).toLowerCase()}`
  const yes = pending.isSide === true ? 'Add alongside' : 'Switch'
  // A mode that removes checks says so plainly, and Keep comes first, so Enter never removes a check.
  const isRelaxing = MODES[pending.mode].isRelaxing
  const options = isRelaxing ? [keep, yes] : [yes, keep]
  const question = isRelaxing
    ? `${pending.why[0]?.toUpperCase() ?? ''}${pending.why.slice(1)}. ${MODES[pending.mode].label} mode removes checks: ${MODES[pending.mode].rails}. ${pending.isSide === true ? `Add it beside ${modesLabel(work).toLowerCase()}` : 'Switch to it'}?`
    : pending.isSide === true
    ? `${pending.why[0]?.toUpperCase() ?? ''}${pending.why.slice(1)}. Add ${MODES[pending.mode].label.toLowerCase()} as a side mode beside ${modesLabel(work).toLowerCase()}? Its rails join (${MODES[pending.mode].rails}); nothing is removed.`
    : suggestionText(work.mode, { mode: pending.mode, why: pending.why, score: 0, isClose: false, isWorded: false })
  const answer = await $.ui.ask(question, options).catch(() => keep)
  await record($, at.root, 'mode-suggested', `${work.mode}->${pending.mode}`, answer === yes ? 'switched' : 'kept').catch(() => undefined)
  // Anything but a yes (a closed dialog, another answer) keeps the mode.
  if (answer !== yes) {
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), pending: null, declined: { ...workOf(before).declined, [pending.mode]: 4 } } }))

    return null
  }

  return settled($, at, pending.mode, pending.isSide === true ? await addSide($, at, pending.mode, pending.why, true) : await switchTo($, at, pending.mode, pending.why, true))
}

/** Adds a side mode: its rails join the main mode's. */
export async function addSide($: Engine, at: Place, mode: WorkMode, why: string, isPerson: boolean): Promise<string> {
  const from = workOf(await loopOf($))
  if (from.mode === 'spec' || MAIN_ONLY.includes(mode)) {
    return `${MODES[mode].label} cannot be a side mode.`
  }
  const now = await $.clock.now()
  // One depth replaces the other: work is quick or thorough, never both.
  const also = [...new Set([...(from.also ?? []), mode])].filter(one => one !== from.mode && !(isDepth(mode) && isDepth(one) && one !== mode))
  const text = `mode: ${modesLabel(from).toLowerCase()} -> ${modesLabel({ mode: from.mode, also }).toLowerCase()} (${why})`
  await save($, at.root, before => note({ ...before, work: { ...workOf(before), also, pending: null, reproduced: mode === 'bug-fix' ? null : workOf(before).reproduced } }, 'info', text, now))
  $.ui.toast(`devloop: ${text}`, { timeoutMs: 10_000 })
  await record($, at.root, 'mode-switched', `${from.mode}+${mode}`, isPerson ? 'by a person' : 'by the agent').catch(() => undefined)

  return `Mode: ${modesLabel({ mode: from.mode, also })}. ${MODES[mode].label} adds: ${MODES[mode].rails}.`
}

/**
 * After a switch was tried: when it did not happen (a refused permission,
 * a spec in the way), the suggestion is dropped and counted as declined,
 * so it is not asked again at every prompt.
 */
async function settled($: Engine, at: Place, mode: WorkMode, said: string): Promise<string> {
  const after = workOf(await loopOf($))
  if (!modesOf(after).includes(mode)) {
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), pending: null, declined: { ...workOf(before).declined, [mode]: 4 } } }))
  }

  return said
}

/**
 * Switches the mode: a person's (pinned) or by itself. Starts the mode's
 * own state over (a bug fix's reproduction, a reverse engineer's phase),
 * and says the change in the activity and as a toast. Spec mode is the
 * spec's own: it is never switched to or from here.
 */
export async function switchTo($: Engine, at: Place, mode: WorkMode, why: string, isPerson: boolean): Promise<string> {
  const loop = await loopOf($)
  const from = workOf(loop)
  if (from.mode === 'spec' || mode === 'spec') {
    return mode === 'spec' ? 'Spec mode starts with /devloop spec <name>.' : 'A spec is open: finish it, or close it with /devloop done, before another mode.'
  }
  let isStudyAllowed = from.isStudyAllowed
  if (mode === 'reverse' && !isStudyAllowed && isPerson) {
    isStudyAllowed = await confirm($, 'Reverse engineer mode studies something to rebuild its concepts. Are you allowed to study the target (its licence, terms or ownership)? devloop cannot check this.', 'Yes, I may study it', 'No')
    if (!isStudyAllowed) {
      return 'Not switched: reverse engineer mode needs your say that the target may be studied.'
    }
  }
  const now = await $.clock.now()
  const text = `mode: ${MODES[from.mode].label.toLowerCase()} -> ${MODES[mode].label.toLowerCase()} (${why})`
  await save($, at.root, before => note({
    ...before,
    work: {
      ...workOf(before), mode, isPinned: isPerson, reason: why, at: now, pending: null, phase: mode === 'reverse' ? 'investigate' : null, isStudyAllowed,
      // A bug fix's reproduction stands while bug fix stays in force (as the new main mode's side, say); a switch to it starts over.
      reproduced: reproductionAfter(workOf(before), mode),
      // Side modes stay beside the new main one, except one it replaces; a mode that cannot have sides drops them.
      also: MAIN_ONLY.includes(mode) && mode !== 'small-fix' ? [] : (workOf(before).also ?? []).filter(one => one !== mode),
      // An audit or docs mode ends by itself on a change made after it began, so what came before (a person's "now audit it") is its baseline.
      ...(mode === 'audit' || mode === 'docs' ? { start: { session: workOf(before).start?.session ?? 'unknown', tree: before.tree, changed: [...before.changed], lines: before.size.lines, touched: [] } } : {}),
    },
  }, 'info', text, now))
  $.ui.toast(`devloop: ${text}`, { timeoutMs: 10_000 })
  await record($, at.root, 'mode-switched', `${from.mode}->${mode}`, isPerson ? 'by a person' : 'by itself').catch(() => undefined)

  return `Mode: ${MODES[mode].label}. ${MODES[mode].rails}.`
}

/** `/devloop mode`: the list with the current one marked, or a switch (`mode <name>`, `mode auto`, `mode rebuild`). */
export async function modeCommand($: Engine, at: Place, cfg: Config, args: string): Promise<string> {
  const loop = await loopOf($)
  const work = workOf(loop)
  const word = args.trim()
  if (word === '' || word === 'list') {
    const rows = MODE_NAMES.map(name => `${name === work.mode ? '▸' : (work.also ?? []).includes(name) ? '+' : ' '} ${MODES[name].label.padEnd(18)} ${MODES[name].summary}${MODES[name].isRelaxing && !cfg.modes.relaxable.includes(name) ? ' (not allowed by modes.relaxable)' : ''}`)
    const plan = work.plan === null ? '' : `\nPlan in use: ${work.plan.path} (${planProgress(work.plan)})`

    return [`Mode: ${modesLabel(work)} (${work.reason}${work.isPinned ? ', set by a person' : ''}).${plan}`, '', ...rows, '', ...(work.mode === 'spec' ? ['A spec is open: the kind of work stays spec build until it closes; Thorough can still be chosen.'] : []), '/devloop mode opens a menu to choose how detailed the work is (Quick, Standard, Thorough) or its kind; /devloop mode <name> switches straight away (quick, standard and thorough set the depth); add <name> and drop <name> add and remove a side mode; auto lets the agent decide again.'].join('\n')
  }
  if (word === 'auto') {
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), isPinned: false, declined: {} } }))

    return 'The mode is no longer pinned: the agent may change it again when the request calls for another.'
  }
  const [verb, rest] = [word.split(/\s+/)[0] ?? '', word.split(/\s+/).slice(1).join(' ')]
  if (verb === 'add' || verb === 'drop') {
    const side = modeNamed(rest)
    if (side === null) {
      return `No mode called "${rest}". /devloop mode lists them.`
    }
    if (verb === 'add') {
      if (MODES[side].isRelaxing && !cfg.modes.relaxable.includes(side)) {
        return `${MODES[side].label} mode removes rails, and this repository's modes.relaxable does not allow it.`
      }
      return modesOf(work).includes(side) ? `${MODES[side].label} is already in force.` : addSide($, at, side, 'added by a person', true)
    }
    if (!(work.also ?? []).includes(side)) {
      return `${MODES[side].label} is not a side mode here (${modesLabel(work)}).`
    }
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), also: (workOf(before).also ?? []).filter(one => one !== side) } }))
    await record($, at.root, 'mode-switched', `-${side}`, 'by a person').catch(() => undefined)

    return `Mode: ${modesLabel({ mode: work.mode, also: (work.also ?? []).filter(one => one !== side) })}.`
  }
  if (word === 'rebuild') {
    if (work.mode !== 'reverse') {
      return 'rebuild is the second phase of reverse engineer mode: /devloop mode reverse first.'
    }
    if (!work.isStudyAllowed) {
      return 'Reverse engineer mode has no record that the target may be studied: switch to it again with /devloop mode reverse, which asks.'
    }
    const isYes = await confirm($, 'Start rebuilding? The investigation ledger should answer the questions that matter; product code becomes editable, and each behaviour you rebuild needs a parity check.', 'Start rebuilding', 'Keep investigating')
    if (!isYes) {
      return 'Still investigating.'
    }
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), phase: 'rebuild' } }))

    return 'Rebuilding: product code is editable. Code copied from the studied source shows as a gate row.'
  }
  if (word === 'standard') {
    return setDepth($, at, cfg, 'standard')
  }
  const mode = modeNamed(word)
  if (mode === null) {
    return `No mode called "${word}". /devloop mode lists them.`
  }
  if (isDepth(mode)) {
    return setDepth($, at, cfg, mode === 'quick' ? 'quick' : 'thorough')
  }
  if (MODES[mode].isRelaxing && !cfg.modes.relaxable.includes(mode)) {
    return `${MODES[mode].label} mode removes rails, and this repository's modes.relaxable does not allow it.`
  }

  return switchTo($, at, mode, 'set by a person', true)
}

/** What each depth does, as the picker and the mode list say it. */
const DEPTH_LINES = {
  quick: 'Quick: no checks at stops, no review; guardrails stay',
  standard: 'Standard: devloop\'s usual checks and one review',
  thorough: 'Thorough: every test, the full review, up to 3 rounds',
} as const

/**
 * How detailed the work is, a person's choice: Quick or Thorough joins the
 * modes in force as a side mode (one replacing the other), Standard takes
 * both away. A spec, an audit or a reverse engineer's investigation keeps its
 * own rails, so none of them takes a depth.
 */
export async function setDepth($: Engine, at: Place, cfg: Config, depth: 'quick' | 'standard' | 'thorough'): Promise<string> {
  const work = workOf(await loopOf($))
  // A spec build runs on the checks a person approved: Thorough may add to them, nothing takes them away.
  if (work.mode === 'spec') {
    if (depth === 'quick') {
      return 'A spec build runs on the checks you approved, so Quick is not available until the spec closes; Thorough is.'
    }
    if (depthOf(work) === depth) {
      return `The work is already ${depth} (${modesLabel(work)}).`
    }
    // The stored work keeps its own main mode (spec build is read from the open spec), so only its side modes change.
    await save($, at.root, before => {
      const stored = before.work ?? workOf({ phase: 'idle' })
      const also = (stored.also ?? []).filter(one => !isDepth(one))

      return { ...before, work: { ...stored, also: depth === 'thorough' ? [...also, 'thorough'] : also } }
    })
    await record($, at.root, 'mode-switched', depth === 'thorough' ? 'spec+thorough' : '-thorough', 'by a person').catch(() => undefined)

    return depth === 'thorough' ? `Mode: Spec build + Thorough. Thorough adds: ${MODES.thorough.rails}.` : `Mode: Spec build. Standard: ${DEPTH_LINES.standard.slice('Standard: '.length)}.`
  }
  if (MAIN_ONLY.includes(work.mode) && work.mode !== 'small-fix') {
    return `${MODES[work.mode].label} keeps its own checks, so it takes no depth: the depth applies once it ends.`
  }
  if (depth === 'quick' && !cfg.modes.relaxable.includes('quick')) {
    return 'Quick mode removes the checks at stops and the review, and this repository\'s modes.relaxable does not allow it.'
  }
  if (depthOf(work) === depth) {
    return `The work is already ${depth} (${modesLabel(work)}).`
  }
  if (depth !== 'standard') {
    return addSide($, at, depth, 'set by a person', true)
  }
  const also = (work.also ?? []).filter(one => !DEPTHS.includes(one))
  await save($, at.root, before => ({ ...before, work: { ...workOf(before), also: (workOf(before).also ?? []).filter(one => !DEPTHS.includes(one)) } }))
  await record($, at.root, 'mode-switched', `-${depthOf(work)}`, 'by a person').catch(() => undefined)

  return `Mode: ${modesLabel({ mode: work.mode, also })}. Standard: ${DEPTH_LINES.standard.slice('Standard: '.length)}.`
}

/** The main modes the picker offers by name; any other is typed under Other. */
const PICKED_KINDS: readonly WorkMode[] = ['small-fix', 'bug-fix', 'feature']

/**
 * `/devloop mode` on its own: a person picks how detailed the work is (Quick, Standard,
 * Thorough) in a dialog, or goes on to pick the kind of work. Only a person
 * opens it; a closed dialog changes nothing.
 */
export async function modesPicker($: Engine, at: Place, cfg: Config): Promise<string> {
  const work = workOf(await loopOf($))
  const now = depthOf(work)
  const KIND = 'Change the kind of work'
  const options = [DEPTH_LINES.quick, DEPTH_LINES.standard, DEPTH_LINES.thorough, KIND]
  const picked = await $.ui.ask(`How detailed should this work be? Now: ${modesLabel(work)}, ${now}.`, { options, header: 'Depth' }).catch(() => null)
  if (picked === null) {
    return 'No change.'
  }
  if (picked === DEPTH_LINES.quick || picked === DEPTH_LINES.standard || picked === DEPTH_LINES.thorough) {
    return setDepth($, at, cfg, picked === DEPTH_LINES.quick ? 'quick' : picked === DEPTH_LINES.standard ? 'standard' : 'thorough')
  }
  if (picked !== KIND) {
    // Typed under Other: a depth or a mode by name.
    return modeCommand($, at, cfg, picked)
  }
  const others = MODE_NAMES.filter(one => !PICKED_KINDS.includes(one) && !DEPTHS.includes(one) && one !== 'spec')
  const kind = await $.ui.ask(
    `What kind of work is it? Now: ${MODES[work.mode].label}. Type another under Other: ${others.join(', ')}.`,
    { options: PICKED_KINDS.map(one => MODES[one].label), header: 'Work' },
  ).catch(() => null)
  if (kind === null) {
    return 'No change.'
  }
  const chosen = PICKED_KINDS.find(one => MODES[one].label === kind) ?? modeNamed(kind)
  if (chosen === null) {
    return `No mode called "${kind}". /devloop mode lists them.`
  }

  return modeCommand($, at, cfg, chosen)
}

/**
 * What the agent is told of the mode: one line, with its rails. `sizes`, on a
 * thread's first prompt, says what the branch holds beside this session's
 * own work, so a mode that does not fit the request is visible at once.
 */
export function modeLine(work: Work, sizes?: { branch: number; own: number }): string {
  const def = MODES[work.mode]
  const sides = modesOf(work).slice(1).map(one => ` Side mode ${MODES[one].label}: ${MODES[one].rails}.`).join('')
  const plan = work.plan === null || work.mode !== 'feature' ? '' : ` Plan: ${work.plan.path}, ${planProgress(work.plan)}.`
  const phase = work.mode === 'reverse' ? ` Phase: ${work.phase === 'rebuild' ? 'rebuild' : 'investigate (product code is read-only; keep the ledger in .devloop/investigations/: each conclusion observed, inferred or unknown, with its evidence)'}.` : ''
  const pending = work.pending === null ? '' : ` ${work.pending.isSide === true ? `Adding ${MODES[work.pending.mode].label.toLowerCase()} as a side mode` : `A switch to ${MODES[work.pending.mode].label.toLowerCase()} mode`} waits for the person's answer.`

  const size = sizes === undefined ? '' : `; the branch differs from its base in ${sizes.branch} files, this session has changed ${sizes.own}`
  const fit = sizes === undefined ? '' : ' You decide the mode from what the person asked: if this one does not fit, say so in one line and set the right one with the devloop_mode tool.'

  return `Mode: ${modesLabel(work)} (${work.reason}${size}). Rails: ${def.rails}.${sides}${plan}${phase}${pending}${fit}`
}

/**
 * What the signals hinted at, for the agent: a clue to weigh against the
 * request, never a decision. Null when there is none.
 */
export function hintLine(work: Work): string | null {
  if (work.hint === null || work.hint === undefined || work.mode === 'spec') {
    return null
  }

  return `devloop's signals point at ${MODES[work.hint.mode].label.toLowerCase()} (${work.hint.why}); they read words and files, not meaning. Decide from what the person asked: if ${MODES[work.hint.mode].label.toLowerCase()} fits, call the devloop_mode tool (beside the work under way it joins as a side mode); if not, ignore this.`
}
