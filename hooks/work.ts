// Work modes in practice (hooks/modes.ts is the pure half): the work state
// kept with the loop, the plan in use, weighing the signals at each prompt
// and stop, the switch a person approves, and `/devloop mode`.

import type { Loop, Work, WorkMode } from '../types'
export { workOf } from './modes'
import type { Config } from './config'
import { confirm } from './journal'
import { DOC_FILE, HOTFIX_LIMIT, MODE_NAMES, MODES, modeNamed, ownWork, readPlan, scoreModes, signalsOf, suggestMode, suggestionText, workOf } from './modes'
import type { Suggestion } from './modes'
import { matchesAny } from './rules'
import { loopOf, note, record, save } from './state'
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
  await save($, at.root, before => ({ ...before, work: { ...workOf(before), plan: { path: rel, hash, done: read.done, total: read.total, tasks: read.tasks, settings: read.settings } } }))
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
async function weighed(cfg: Config, loop: Loop, words: string): Promise<{ best: Suggestion | null; candidates: WorkMode[]; worded: WorkMode[] }> {
  const work = workOf(loop)
  const own = ownWork(loop, work)
  const scored = scoreModes(signalsOf({
    words, branch: loop.limit.branch ?? null, changed: own.changed, lines: own.lines, isClean: own.isClean,
    plan: work.plan === null ? null : { path: work.plan.path, total: work.plan.total }, isSpec: loop.phase !== 'idle',
  }, cfg))

  return { best: suggestMode(work.mode, scored, work.declined, cfg), candidates: scored.map(one => one.mode), worded: scored.filter(one => one.isWorded).map(one => one.mode) }
}

/** Model calls this session spent settling an unclear mode. */
let modelCalls = 0

/**
 * When two modes score close on a person's words, one fast model call
 * picks between the scored modes (at most `modes.modelCalls` a session).
 * Any answer outside the candidates, or none, keeps the scores' choice.
 */
async function settle($: Engine, cfg: Config, words: string, s: Suggestion, loop: Loop, candidates: readonly WorkMode[], worded: readonly WorkMode[]): Promise<Suggestion> {
  if (!s.isClose || words.trim() === '' || modelCalls >= cfg.modes.modelCalls) {
    return s
  }
  modelCalls += 1
  const list = MODE_NAMES.map(name => `${name}: ${MODES[name].summary}`).join('\n')
  const prompt = `Which kind of software work does this request describe? Answer with one name from the list and nothing else.\n\n${list}\n\nRequest: ${words.slice(0, 1500)}\nBranch: ${loop.limit.branch ?? 'unknown'}\nFiles changed in this session: ${ownWork(loop, workOf(loop)).changed.slice(0, 20).join(', ') || 'none yet'}`
  const r = await $.model.complete({ model: 'haiku', prompt, maxTokens: 10 }).catch(() => null)
  const named = r !== null && r.isAnswered ? modeNamed(r.text.trim().split(/\s+/)[0] ?? '') : null
  // Only a mode the signals already point at, never a spec (that is /devloop spec's) or the mode in force.
  if (named === null || named === 'spec' || !candidates.includes(named) || named === workOf(loop).mode || (MODES[named].isRelaxing && !cfg.modes.relaxable.includes(named))) {
    return s
  }

  // Whether the person's words back the mode the model picked, not the one the scores picked.
  return { ...s, mode: named, why: `${s.why}; a model read the request as ${MODES[named].label.toLowerCase()}`, isClose: false, isWorded: worded.includes(named) }
}

/**
 * At each stop and each person's prompt: weighs the signals and, when they
 * point at another mode, keeps a suggestion for the person's next prompt.
 * Under `modes.auto: "apply"` a rail-adding switch is made at once (a
 * pinned mode only ever gets a suggestion). Nothing switches under `off`.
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
  // A hotfix that outgrew its limits is suggested as the bug fix it has become.
  if (now.mode === 'hotfix' && (own.changed.length > HOTFIX_LIMIT.files || own.lines > HOTFIX_LIMIT.lines) && now.pending === null && now.declined['bug-fix'] === undefined) {
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), pending: { mode: 'bug-fix', why: `the hotfix is ${own.changed.length} files, ${own.lines} lines in this session` } } }))

    return
  }
  const found = await weighed(cfg, loop, words)
  if (found.best === null) {
    return
  }
  const s = await settle($, cfg, words, found.best, loop, found.candidates, found.worded)
  const work = workOf(loop)
  // A switch by itself needs the person's words among its reasons: files, branches and plans are the agent's to shape.
  if (cfg.modes.auto === 'apply' && !work.isPinned && s.isWorded && isSafeBySelf(work.mode, s.mode)) {
    await switchTo($, at, s.mode, `${s.why} (switched by itself: modes.auto is "apply")`, false)

    return
  }
  if (work.pending?.mode === s.mode) {
    return
  }
  await save($, at.root, before => ({ ...before, work: { ...workOf(before), pending: { mode: s.mode, why: s.why, isWorded: s.isWorded } } }))
}

/**
 * The agent's proposal (the devloop_mode tool): kept as a suggestion for the
 * person's next prompt, never a switch. Spec mode is /devloop spec's.
 */
export async function proposeMode($: Engine, at: Place, cfg: Config, name: string, reason: string): Promise<string> {
  const mode = modeNamed(name)
  if (mode === null) {
    return `No mode called "${name}". The modes: ${MODE_NAMES.join(', ')}.`
  }
  const work = workOf(await loopOf($))
  if (mode === 'spec' || work.mode === 'spec') {
    return mode === 'spec' ? 'Spec mode starts when a person runs /devloop spec <name>: suggest that to them instead.' : 'A devloop spec is open: the mode is spec build until it closes.'
  }
  if (mode === work.mode) {
    return `The mode is already ${MODES[mode].label.toLowerCase()}.`
  }
  if (cfg.modes.auto === 'off') {
    return 'This repository sets modes.auto to "off": only a person switches, with /devloop mode. Say in your report which mode fits.'
  }
  if (work.declined[mode] !== undefined) {
    return `The person already kept ${MODES[work.mode].label.toLowerCase()} mode over ${MODES[mode].label.toLowerCase()} in this change; it is not asked again. Say in your report why it fits, if it still does.`
  }
  if (MODES[mode].isRelaxing && !cfg.modes.relaxable.includes(mode)) {
    return `${MODES[mode].label} mode removes rails, and this repository's modes.relaxable does not allow it.`
  }
  const why = `the agent proposed it: ${reason.trim().slice(0, 200) || 'no reason given'}`
  await save($, at.root, before => ({ ...before, work: { ...workOf(before), pending: { mode, why, isWorded: false } } }))

  return `Proposed: the person is asked at their next prompt whether to switch to ${MODES[mode].label.toLowerCase()} mode. Until they answer, work under ${MODES[work.mode].label.toLowerCase()} mode's rails; say in your report that you proposed it.`
}

/**
 * Whether devloop may make a switch by itself: only from small fix, which
 * has no rails of its own to lose, to a mode that only adds rails and needs
 * nothing of the person (reverse engineering asks whether the target may be
 * studied). Anything else is asked, since signals such as a plan file or the
 * changed files are the agent's to shape.
 */
function isSafeBySelf(from: WorkMode, to: WorkMode): boolean {
  return from === 'small-fix' && !MODES[to].isRelaxing && to !== 'reverse' && to !== 'spec'
}

/** Rail-adding switches a person said devloop may make by itself, per repository. */
async function autoModes($: Engine, root: string): Promise<WorkMode[]> {
  const kept = await $.store.get(`modes-auto:${root}`)

  return Array.isArray(kept) ? (kept as WorkMode[]) : []
}

/**
 * At a person's prompt: a suggestion waiting is asked now, in one dialog:
 * Switch, Keep, and for a rail-adding mode, "Switch by itself next time".
 * A switch a person allowed to happen by itself is made without asking.
 * Answers are recorded, so later suggestions learn from them.
 */
export async function askPending($: Engine, at: Place): Promise<string | null> {
  const loop = await loopOf($)
  const work = workOf(loop)
  const pending = work.pending
  if (pending === null || pending.mode === work.mode) {
    return null
  }
  if (pending.isWorded === true && isSafeBySelf(work.mode, pending.mode) && (await autoModes($, at.root)).includes(pending.mode)) {
    return settled($, at, pending.mode, await switchTo($, at, pending.mode, `${pending.why} (you let devloop switch to this mode by itself)`, false))
  }
  const keep = `Keep ${MODES[work.mode].label.toLowerCase()}`
  const options = isSafeBySelf(work.mode, pending.mode) ? ['Switch', keep, 'Switch by itself next time'] : ['Switch', keep]
  const question = suggestionText(work.mode, { mode: pending.mode, why: pending.why, score: 0, isClose: false, isWorded: pending.isWorded === true })
  const answer = await $.ui.ask(question, options).catch(() => keep)
  await record($, at.root, 'mode-suggested', `${work.mode}->${pending.mode}`, answer === 'Switch' || answer === 'Switch by itself next time' ? 'switched' : 'kept').catch(() => undefined)
  // Anything but a switch (a closed dialog, another answer) keeps the mode.
  if (answer !== 'Switch' && answer !== 'Switch by itself next time') {
    // Declined: suggested again in this change only once its signals weigh twice what a plain suggestion does.
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), pending: null, declined: { ...workOf(before).declined, [pending.mode]: 4 } } }))

    return null
  }
  if (answer === 'Switch by itself next time') {
    const kept = await autoModes($, at.root)
    await $.store.set(`modes-auto:${at.root}`, [...new Set([...kept, pending.mode])])
  }

  return settled($, at, pending.mode, await switchTo($, at, pending.mode, pending.why, true))
}

/**
 * After a switch was tried: when it did not happen (a refused permission,
 * a spec in the way), the suggestion is dropped and counted as declined,
 * so it is not asked again at every prompt.
 */
async function settled($: Engine, at: Place, mode: WorkMode, said: string): Promise<string> {
  const after = workOf(await loopOf($))
  if (after.mode !== mode) {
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
      ...workOf(before), mode, isPinned: isPerson, reason: why, at: now, pending: null, reproduced: null, phase: mode === 'reverse' ? 'investigate' : null, isStudyAllowed,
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
  if (word === '') {
    const rows = MODE_NAMES.map(name => `${name === work.mode ? '▸' : ' '} ${MODES[name].label.padEnd(18)} ${MODES[name].summary}${MODES[name].isRelaxing && !cfg.modes.relaxable.includes(name) ? ' (not allowed by modes.relaxable)' : ''}`)
    const plan = work.plan === null ? '' : `\nPlan in use: ${work.plan.path} (${work.plan.done}/${work.plan.total} tasks)`

    return [`Mode: ${MODES[work.mode].label} (${work.reason}${work.isPinned ? ', set by a person' : ''}).${plan}`, '', ...rows, '', '/devloop mode <name> switches; /devloop mode auto lets the signals suggest again.'].join('\n')
  }
  if (word === 'auto') {
    await save($, at.root, before => ({ ...before, work: { ...workOf(before), isPinned: false, declined: {} } }))

    return 'The mode is no longer pinned: devloop suggests a switch when the signals point elsewhere.'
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
  const mode = modeNamed(word)
  if (mode === null) {
    return `No mode called "${word}". /devloop mode lists them.`
  }
  if (MODES[mode].isRelaxing && !cfg.modes.relaxable.includes(mode)) {
    return `${MODES[mode].label} mode removes rails, and this repository's modes.relaxable does not allow it.`
  }

  return switchTo($, at, mode, 'set by a person', true)
}

/**
 * What the agent is told of the mode: one line, with its rails. `sizes`, on a
 * thread's first prompt, says what the branch holds beside this session's
 * own work, so a mode that does not fit the request is visible at once.
 */
export function modeLine(work: Work, sizes?: { branch: number; own: number }): string {
  const def = MODES[work.mode]
  const plan = work.plan === null || work.mode !== 'feature' ? '' : ` Plan: ${work.plan.path}, ${work.plan.done}/${work.plan.total} tasks done.`
  const phase = work.mode === 'reverse' ? ` Phase: ${work.phase === 'rebuild' ? 'rebuild' : 'investigate (product code is read-only; keep the ledger in .devloop/investigations/: each conclusion observed, inferred or unknown, with its evidence)'}.` : ''
  const pending = work.pending === null ? '' : ` A switch to ${MODES[work.pending.mode].label.toLowerCase()} mode is suggested to the person; do not switch it yourself.`

  const size = sizes === undefined ? '' : `; the branch differs from its base in ${sizes.branch} files, this session has changed ${sizes.own}`
  const fit = sizes === undefined ? '' : ' If this mode does not fit the request, say so in one line and propose the right one with the devloop_mode tool.'

  return `Mode: ${def.label} (${work.reason}${size}). Rails: ${def.rails}.${plan}${phase}${pending}${fit}`
}
