// Work modes in practice (hooks/modes.ts is the pure half): the work state
// kept with the loop, the plan in use, weighing the signals at each prompt
// and stop, the switch a person approves, and `/devloop mode`.

import type { Depth, Loop, Work, WorkMode } from '../types'
export { workOf } from './modes'
import type { Config } from './config'
import { confirm } from './journal'
import { depthNamed, depthOf, depthSwitchEffects, DOC_FILE, isDepthRelaxing, withRails, HOTFIX_LIMIT, isDepth, MAIN_ONLY, reproductionAfter, MODE_NAMES, MODES, modeNamed, modesLabel, modesOf, ownWork, planProgress, readPlan, scoreModes, signalsOf, suggestMode, suggestionText, withCommits, workLabel, workOf } from './modes'
import { isAnswered, specNameOf } from './offers'
import { offersNow, saveOffers } from './offering'
import { matchesAny } from './rules'
import { PLAN_COMMITS } from './scripts'
import { approvers, tierFor } from './gate'
import { baseFor, git, loopOf, note, policyInForce, record, save } from './state'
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
 * /devloop spec's: with no spec open and offers on, a proposed spec is kept
 * and offered to the person at the next safe point (specs/elicitation).
 */
export async function decideMode($: Engine, at: Place, cfg: Config, name: string, reason: string, as: string): Promise<string> {
  const mode = modeNamed(name)
  if (mode === null) {
    return `No mode called "${name}". The modes: ${MODE_NAMES.join(', ')}.`
  }
  const loop = await loopOf($)
  const work = workOf(loop)
  if (mode === 'spec' && loop.phase === 'idle' && cfg.elicitation.offers === 'on') {
    const proposed = specNameOf(reason.trim())
    // A name the person already answered is not asked again: the offer would never come.
    if (proposed.name !== '' && !isAnswered(await offersNow($, at.root), 'open-spec', proposed.name)) {
      const now = await $.clock.now()
      await saveOffers($, at.root, before => ({ ...before, openSpec: { name: proposed.name, why: proposed.why || 'no reason given', at: now } }))

      return `Proposed: the person is asked whether to open a spec named "${proposed.name}". Until they answer, work under the current mode. Start the reason with a short name and a colon to suggest another name.`
    }
  }
  if (mode === 'spec' || work.mode === 'spec') {
    return mode === 'spec' ? 'Spec mode starts when a person runs /devloop spec <name>: suggest that to them instead.' : 'A devloop spec is open: the mode is spec build until it closes.'
  }
  if (modesOf(work).includes(mode)) {
    return `${MODES[mode].label} is already in force (${modesLabel(work)}).`
  }
  // The mode (Light, Standard, Thorough) is the person's alone: the agent neither raises nor lowers it.
  if (isDepth(mode)) {
    return 'The mode (Light, Standard or Thorough) is the person\'s alone: it says how much time devloop spends, and only they change it, with /devloop mode. Say in your report if another would suit this work.'
  }
  if (cfg.modes.auto === 'off') {
    return 'This repository sets modes.auto to "off": the kind of work stays as it is. Say in your report which kind fits.'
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

    return `${said} The person was told.`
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
  // The person's mode lives on the loop (Loop.depth), never among the stored side modes.
  const also = [...new Set([...(from.also ?? []), mode])].filter(one => one !== from.mode && !isDepth(one))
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
      also: MAIN_ONLY.includes(mode) && mode !== 'small-fix' ? [] : (workOf(before).also ?? []).filter(one => one !== mode && !isDepth(one)),
      // An audit or docs mode ends by itself on a change made after it began, so what came before (a person's "now audit it") is its baseline.
      ...(mode === 'audit' || mode === 'docs' ? { start: { session: workOf(before).start?.session ?? 'unknown', tree: before.tree, changed: [...before.changed], lines: before.size.lines, touched: [] } } : {}),
    },
  }, 'info', text, now))
  $.ui.toast(`devloop: ${text}`, { timeoutMs: 10_000 })
  await record($, at.root, 'mode-switched', `${from.mode}->${mode}`, isPerson ? 'by a person' : 'by itself').catch(() => undefined)

  return `Mode: ${MODES[mode].label}. ${MODES[mode].rails}.`
}

/** What each mode does, as the menu offers it and as `/devloop mode` says it. */
const DEPTH_LINES: Record<Depth, string> = {
  light: 'Light: no checks at stops, no review; guardrails stay',
  standard: 'Standard: devloop\'s usual checks and one review',
  thorough: 'Thorough: every test, the full review, up to 3 rounds',
}

/** A mode's name as a person reads it. */
const DEPTH_NAMES: Record<Depth, string> = { light: 'Light', standard: 'Standard', thorough: 'Thorough' }

/** The mode and the kind of work, one line each: what `/devloop mode` tells the agent, and the line after a person's choice. */
function modeStatus(loop: Loop): string {
  const work = workOf(loop)
  const plan = work.plan === null ? '' : ` Plan in use: ${work.plan.path} (${planProgress(work.plan)}).`
  const depth = loop.depth ?? 'standard'
  const held = depthOf(work) === depth ? '' : work.mode === 'spec' ? ' (a spec build runs on the checks you approved, so it applies once the spec closes)' : ` (${MODES[work.mode].label.toLowerCase()} keeps its own checks, so it applies once that ends)`

  return [
    `Mode: ${DEPTH_NAMES[depth]}${held}. ${DEPTH_LINES[depth].slice(DEPTH_NAMES[depth].length + 2)}. Only the person changes it, with /devloop mode.`,
    `Work: ${workLabel(work)} (${work.reason}). The agent decides the kind of work as it goes.${plan}`,
  ].join('\n')
}

/**
 * `/devloop mode`: the person's mode, how much time devloop spends (0.14).
 * With nothing after it the person gets the menu (`modesPicker`); `light`,
 * `standard` or `thorough` sets it at once; `list` (and anything the agent
 * asks) says the mode and the kind of work; `rebuild` is a reverse
 * engineer's approval to start rebuilding. The kind of work is not set here:
 * the agent decides it.
 */
export async function modeCommand($: Engine, at: Place, cfg: Config, args: string): Promise<string> {
  const loop = await loopOf($)
  const work = workOf(loop)
  const word = args.trim()
  if (word === '' || word === 'list') {
    return modeStatus(loop)
  }
  if (word === 'rebuild') {
    if (work.mode !== 'reverse') {
      return 'rebuild is the second phase of reverse engineering: the agent switches to it when the work calls for it, and you are asked first.'
    }
    if (!work.isStudyAllowed) {
      return 'Reverse engineering has no record that the target may be studied: ask the agent to switch to it again, and you are asked whether you may study it.'
    }
    const isYes = await confirm($, 'Start rebuilding? The investigation ledger should answer the questions that matter; product code becomes editable, and each behaviour you rebuild needs a parity check.', 'Start rebuilding', 'Keep investigating')
    if (!isYes) {
      return 'Still investigating.'
    }
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), phase: 'rebuild' } }))

    return 'Rebuilding: product code is editable. Code copied from the studied source shows as a gate row.'
  }
  const depth = depthNamed(word)
  if (depth !== null) {
    return setDepth($, at, cfg, depth)
  }

  return `"${word}" is not a mode. The modes are Light, Standard and Thorough: /devloop mode opens the menu. The kind of work (now ${workLabel(work).toLowerCase()}) is the agent's to decide: tell it in the chat if it is wrong.`
}

/**
 * Sets the person's mode (Loop.depth), which stays across changes and
 * sessions until they change it. Light needs `"light"` in modes.relaxable. A
 * spec build takes Thorough, never Light; an audit or a reverse engineer's
 * investigation takes neither until it ends: the mode is kept and applies then.
 * In the middle of a change the person is first told what the switch does to
 * it, and it is made only on their yes.
 */
export async function setDepth($: Engine, at: Place, cfg: Config, depth: Depth): Promise<string> {
  const loop = await loopOf($)
  if (depth === 'light' && !cfg.modes.relaxable.includes('light')) {
    return 'Light removes the checks at stops and the review, and this repository\'s modes.relaxable does not allow it.'
  }
  const from = loop.depth ?? 'standard'
  if (from === depth) {
    return `The mode is already ${DEPTH_NAMES[depth]}.\n${modeStatus(loop)}`
  }
  // In the middle of a change the switch is asked, with what it does to this change; with nothing under way it is made at once.
  // A mode that waits (Light in a spec build, either during an audit or an investigation) changes nothing now: no question.
  const isNow = modesOf(workOf({ ...loop, depth })).join() !== modesOf(workOf(loop)).join()
  if (isNow && (loop.changed.length > 0 || loop.review.round > 0)) {
    const raw = (await policyInForce($, at, undefined, { isRaw: true }).catch(() => null))?.cfg ?? cfg
    const atDepth = (d: Depth) => {
      const shaped = { ...loop, depth: d }
      const railed = withRails(raw, workOf(shaped))

      return { cfg: railed, tier: tierFor(shaped, railed) }
    }
    const before = atDepth(from)
    const after = atDepth(depth)
    const lines = depthSwitchEffects({
      from, to: depth, tierFrom: before.tier, tierTo: after.tier, roundsFrom: before.cfg.maxReviewRounds, roundsTo: after.cfg.maxReviewRounds,
      round: loop.review.round, isCycleOpen: loop.review.cycle.ended !== 'pass', isRunning: loop.review.status === 'running',
      stopWaitSec: after.cfg.stopTimeoutSec, approversTo: approvers(after.tier, after.cfg), defaultBranch: raw.defaultBranch,
    })
    const yes = `Switch to ${DEPTH_NAMES[depth]}`
    const no = `Keep ${DEPTH_NAMES[from]}`
    const question = `Switch from ${DEPTH_NAMES[from]} to ${DEPTH_NAMES[depth]} in the middle of this change?\n${lines.map(one => `- ${one}`).join('\n')}`
    // A switch that removes checks offers Keep first, so Enter keeps them.
    const picked = await $.ui.ask(question, isDepthRelaxing(from, depth) ? [no, yes] : [yes, no]).catch(() => no)
    if (picked !== yes) {
      return `The mode stays ${DEPTH_NAMES[from]}.`
    }
  }
  const after = await save($, at.root, before => ({ ...before, depth }))
  await record($, at.root, 'mode-set', depth, 'by a person').catch(() => undefined)
  $.ui.toast(`devloop: mode: ${DEPTH_NAMES[depth]}`, { timeoutMs: 6_000 })

  return modeStatus(after)
}

/**
 * The person's menu (`/devloop mode`, setup): Light, Standard or Thorough.
 * A closed dialog changes nothing; a mode typed under Other is taken by name.
 */
export async function modesPicker($: Engine, at: Place, cfg: Config): Promise<string> {
  const loop = await loopOf($)
  const now = loop.depth ?? 'standard'
  const picked = await $.ui.ask(
    `How much time should devloop spend on this project's work? Now: ${DEPTH_NAMES[now]}. It stays until you change it.`,
    { options: [DEPTH_LINES.light, DEPTH_LINES.standard, DEPTH_LINES.thorough], header: 'Mode' },
  ).catch(() => null)
  if (picked === null) {
    return 'No change.'
  }
  const depth = depthNamed(picked)

  return depth === null ? `"${picked}" is not a mode: choose Light, Standard or Thorough.` : setDepth($, at, cfg, depth)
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
