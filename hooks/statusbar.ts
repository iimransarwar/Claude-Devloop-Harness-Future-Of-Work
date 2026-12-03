// The status row above the prompt, as data: pure, nothing here touches `$`.

import type { Loop } from '../types'
import type { Config } from './config'
import { featureCounts, tierFor } from './gate'
import type { Check } from './gate'
import { backgroundFor } from './rules'
import { failuresText } from './failures'
import { ago, recordOn, runningOn, testStates } from './testruns'
import type { TestState } from './testruns'
import { progressText } from './progress'
import type { Running, RunningCheck } from './state'
import { MODES, depthOf, hasMode, isDepth, modesOf, workLabel, workOf } from './modes'

type Color = 'success' | 'error' | 'warning' | 'subtle'

export type BarParts = {
  phase: string
  tests: { text: string; color: 'success' | 'error' | 'warning' | 'subtle' }
  review: { text: string; color: Color } | null
  gate: { met: number; total: number }
  risk: { text: string; color: 'success' | 'warning' | 'error' }
}

/**
 * The row's parts, or null when no row is shown (idle with no change).
 * `now` lets a background run say how long it has gone; absent, it names no
 * time. The tests part reads as the gate's Verification row does: a
 * foreground failure first, then a background check running, failing or
 * unable to run on this tree; after an edit nothing on record speaks for
 * the tree, so it reads "not run since the last change", with how long ago
 * the last pass was when `now` is known.
 */
export function barParts(loop: Loop, cfg: Config, checks: readonly Check[], now?: number): BarParts | null {
  const tier = tierFor(loop, cfg)
  if (loop.phase === 'idle' && tier === 'none') {
    return null
  }
  const { passing, total } = featureCounts(loop)
  const phase = loop.phase === 'idle' ? modePhase(loop)
    : loop.phase === 'spec' ? `Writing spec "${loop.spec ?? ''}"`
      : `Building "${loop.spec ?? ''}" · ${passing}/${total} features`
  const status = loop.verify.status
  // An edit since the last pass moved the tree the passes and the runs name, as the gate's `isMoved` reads it.
  const isMoved = status === 'pass' && loop.isDirty
  const background = isMoved ? [] : backgroundFor(cfg.verify, loop.changed).map(one => one.run)
  const running = background.flatMap(run => runningOn(loop, run) ?? [])
  const outcomes = background.map(run => recordOn(loop, run)?.outcome)
  const since = now === undefined || running.length === 0 ? null : ago(now - Math.min(...running.map(one => one.startedAt)))
  // A failure says how many checks failed and what became of the others, never "tests failing" for one test of thousands.
  const failingText = (): string => {
    const states = testStates(loop, cfg)
    const count = (state: TestState['state']): number => states.filter(one => one.state === state).length
    const failing = count('fail')
    if (failing === 0) {
      return '✗ failing'
    }
    const rest = [count('pass') > 0 ? `${count('pass')} passed` : '', count('running') > 0 ? `${count('running')} running` : '', count('not run') + count('could not run') > 0 ? `${count('not run') + count('could not run')} not run` : ''].filter(one => one !== '')

    return `✗ ${failing} check${failing === 1 ? '' : 's'} failing${rest.length === 0 ? '' : `, ${rest.join(', ')}`}`
  }
  const tests: BarParts['tests'] = cfg.verify.length === 0 ? { text: 'not set', color: 'subtle' }
    : isMoved ? { text: `not run since the last change${now === undefined || loop.verify.at <= 0 ? '' : ` (passed ${ago(now - loop.verify.at)} ago)`}`, color: 'warning' }
    : status === 'fail' ? { text: failingText(), color: 'error' }
      : status === 'error' ? { text: '! error', color: 'error' }
        : running.length > 0 ? { text: since === null ? 'running…' : `running ${since}…`, color: 'warning' }
          : outcomes.includes('fail') ? { text: failingText(), color: 'error' }
            : outcomes.some(one => one !== undefined && one !== 'pass') ? { text: '! could not run', color: 'error' }
              : status === 'pass' ? { text: '✓ passed', color: 'success' }
                : { text: 'not run', color: 'subtle' }
  // A verdict with a promoted checklist failure on its tree is a failing verdict (as `brief` reads it).
  const isFailing = loop.review.status === 'pass' && (loop.checklistFails ?? []).some(one => one.tree !== null && one.tree === loop.review.tree)
  // A pass on another tree is out of date (rule 15), unless the gate's row carries it here (only task state changed since).
  const isPassed = loop.review.status === 'pass' || (loop.review.status === 'none' && loop.review.cycle.ended === 'pass' && loop.review.tree !== null)
  const isStale = isPassed && loop.review.tree !== loop.tree && checks.find(one => one.label === 'Independent review')?.isMet !== true
  // A feature build's review waits for its plan: never "out of date" while builders are still merging tasks.
  const plan = hasMode(loop.work, 'feature') ? loop.work?.plan ?? null : null
  const isPlanOpen = plan !== null && plan.done < plan.total && loop.review.status !== 'running' && loop.review.status !== 'fail'
  const review: BarParts['review'] = tier === 'low' ? null
    : hasMode(loop.work, 'spike') ? { text: 'none in a spike', color: 'subtle' }
    : hasMode(workOf(loop), 'light') ? { text: 'none in light mode', color: 'subtle' }
    : isPlanOpen && plan !== null ? { text: `at the end of the plan (${plan.done}/${plan.total} tasks)`, color: 'subtle' }
    : isFailing || loop.review.status === 'fail' ? { text: '✗ changes asked', color: 'error' }
      : isStale ? { text: 'out of date', color: 'warning' }
        : loop.review.status === 'pass' ? { text: '✓ passed', color: 'success' }
          : loop.review.status === 'running' ? { text: '… running', color: 'warning' }
            : loop.review.cycle.ended === 'cap' ? { text: `rounds spent (${loop.review.round})`, color: 'warning' }
              : { text: 'not run', color: 'subtle' }

  return {
    phase,
    tests,
    review,
    gate: { met: checks.filter(one => one.isMet).length, total: checks.length },
    risk: tier === 'high' ? { text: 'high', color: 'error' }
      : tier === 'medium' ? { text: 'medium', color: 'warning' }
        : tier === 'low' ? { text: 'low', color: 'success' }
          : { text: 'no changes', color: 'success' },
  }
}

/** The spinner's frames, one per tick. */
const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
/** Ticks each agent's words stay before the next agent's. */
const HOLD = 8
/** The most words shown of one task. */
const WORDS = 5

/** A task's words for the row: "devloop " dropped, at most five words. */
export function taskWords(description: string): string {
  const words = description.replace(/^devloop\s+/i, '').replace(/[,:;]+/g, ' ').trim().split(/\s+/).filter(one => one !== '')

  return words.length === 0 ? 'working' : words.slice(0, WORDS).join(' ')
}

/**
 * What the row says agents are doing, or null when none is running: a
 * spinner frame, and one running agent's words at a time, turning to the
 * next every few ticks, with how many there are when more than one.
 */
export function activityText(tasks: readonly string[], frame: number): { icon: string; text: string } | null {
  if (tasks.length === 0) {
    return null
  }
  const at = Math.floor(frame / HOLD) % tasks.length
  const words = taskWords(tasks[at] ?? '')

  return { icon: SPIN[frame % SPIN.length] ?? '⠋', text: tasks.length === 1 ? words : `${tasks.length} agents · ${words}` }
}

/** The work mode as the row names it: a feature build with its plan's progress, a reverse engineer with its phase. */
export function modePhase(loop: Loop): string {
  const work = workOf(loop)
  // Side kinds of work follow the main one ("Bug fix + Refactor"); the person's mode comes after a dot ("· Thorough").
  const sides = modesOf(work).slice(1).filter(one => !isDepth(one)).map(one => ` + ${MODES[one].label}`).join('')
  const depth = depthOf(work)
  const mode = depth === 'standard' ? '' : ` · ${MODES[depth].label}`
  if (work.mode === 'feature' && work.plan !== null) {
    const name = work.plan.path.split('/').pop()?.replace(/\.md$/, '') ?? work.plan.path

    return `Feature "${name}"${sides} · ${work.plan.done}/${work.plan.total} tasks${mode}`
  }
  if (work.mode === 'reverse') {
    return `Reverse engineer${sides} · ${work.phase === 'rebuild' ? 'rebuilding' : 'investigating'}`
  }

  return `${workLabel(work)}${mode}`
}

/** One line of a pane tab's detail: text, and its color (none: the default). */
export type DetailLine = { text: string; color?: Color }

const MARKS: Record<TestState['state'], DetailLine['color'] & string> = { pass: 'success', fail: 'error', 'could not run': 'error', running: 'warning', 'not run': 'subtle' }
const GLYPHS: Record<TestState['state'], string> = { pass: '✓', fail: '✗', 'could not run': '!', running: '…', 'not run': '·' }

/** A clock time, local, as HH:MM:SS: a foreground check's start, which no redraw ages while it runs. */
function clockOf(at: number): string {
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, '0')

  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

/** A short time while a check runs, to the second: 12s, 3m 05s, 1h 04m. */
export function since(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  const two = (n: number): string => String(n).padStart(2, '0')

  return seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${two(seconds % 60)}s` : `${Math.floor(seconds / 3600)}h ${two(Math.floor(seconds / 60) % 60)}m`
}

/**
 * A running background check's lines under its row: what it has printed so
 * far. With no progress from this session, its child is not one this
 * session runs (its session or the plugin ended first): Run checks starts it.
 */
function runningLines(progress: RunningCheck | undefined, now: number): DetailLine[] {
  if (progress === undefined) {
    return [{ text: '    Not running in this session (the session or plugin that started it ended first): Run checks below starts it again.', color: 'warning' }]
  }
  if (progress.lines === 0 && progress.tail.length === 0) {
    return [{ text: '    Running, nothing printed yet: a quiet runner prints only when it ends. Run checks below can stop it and start it again.', color: 'subtle' }]
  }
  const last = progress.at === undefined ? '' : ` · last printed ${since(now - progress.at)} ago`

  return progressText(progress).map((line, i) => ({ text: i === 0 ? `${line.text}${last}` : line.text, color: line.isFailing === true ? 'error' as const : line.isQuoted === true ? 'subtle' as const : undefined }))
}

/**
 * Whether a foreground check's marker stands for a run going now: never
 * past its time limit (a run cannot outlive it; a marker left by a hook that
 * was torn down mid-run must not hide the check's result), and never once a
 * run of it ended after the marker's start.
 */
function isForegroundRunning(progress: RunningCheck, last: { at: number } | undefined, cfg: Config, now: number): boolean {
  return now - progress.startedAt <= cfg.verifyTimeoutSec * 1000 + 60_000 && (last === undefined || last.at < progress.startedAt)
}

/**
 * The Tests tab: each check that applies to the change as it stands on this
 * tree, with what a failure printed and where its whole output was kept, so
 * a person can open the log; a check not run here names its last run. A
 * check running now shows it: a background one what it has printed so far,
 * a foreground one since when (its output is read when it ends).
 */
export function testsDetail(loop: Loop, cfg: Config, now: number, running: Running = {}): DetailLine[] {
  if (cfg.verify.length === 0) {
    return [{ text: 'No verify commands are set: devloop.json "verify".', color: 'subtle' }]
  }
  const states = testStates(loop, cfg)
  if (states.length === 0) {
    return [{ text: 'No check applies to the files changed.', color: 'subtle' }]
  }
  const lines = states.flatMap((one): DetailLine[] => {
    const last = loop.verify.runs?.[one.run]
    const progress = running[one.run]
    // A foreground check running now (a stop's or a person's run): its row says so, and since when.
    if (!one.isBackground && progress !== undefined && isForegroundRunning(progress, last, cfg, now)) {
      return [{ text: `${GLYPHS.running} ${one.run}: running now · since ${clockOf(progress.startedAt)} (its output shows when it ends)`, color: MARKS.running }]
    }
    const live = one.state === 'running' ? runningLines(progress?.startedAt === one.startedAt ? progress : undefined, now) : []
    const when = one.state === 'running' && one.startedAt !== null ? ` · started ${since(now - one.startedAt)} ago`
      : one.durationMs !== null && one.state !== 'not run' ? ` · took ${ago(one.durationMs)}` : ''
    const log = one.saved ?? last?.saved ?? null
    const earlier = one.state === 'not run' && last !== undefined ? `    Last run, on an earlier tree: ${last.outcome}` : null

    const named = failuresText(one.failures, '    ')
    const again = one.isBackground && (one.state === 'fail' || one.state === 'could not run') ? [{ text: '    It does not run again by itself on this code: Run checks below (or /devloop verify) runs it again.', color: 'subtle' as const }] : []

    return [
      { text: `${GLYPHS[one.state]} ${one.run}${one.isBackground ? ' (background)' : ''}: ${one.state}${when}`, color: MARKS[one.state] },
      ...(named === '' ? [] : named.split('\n').map(line => ({ text: line, color: 'error' as const }))),
      ...again,
      ...one.lines.split('\n').filter(line => line.trim() !== '').slice(0, 6).map(line => ({ text: `    ${line}`, color: 'subtle' as const })),
      ...live,
      ...(earlier === null ? [] : [{ text: earlier, color: 'subtle' as const }]),
      ...(log === null ? [] : [{ text: one.state === 'running' ? `    Log of its last run (this run's is kept when it ends): ${log}` : `    Log: ${log}` }]),
    ]
  })

  return [...lines, { text: `Fix rounds since your last prompt: ${loop.verify.rounds}`, color: 'subtle' }]
}

/**
 * The Review tab: where the review stands, its rounds against the cap, the
 * reviewers of the round, the summary, and every open finding in full (file,
 * line, the quoted line, the problem and the evidence), with how a person
 * settles the ones that are theirs.
 */
export function reviewDetail(loop: Loop, cfg: Config, checks: readonly Check[]): DetailLine[] {
  const part = barParts(loop, cfg, checks)?.review ?? null
  const ended = loop.review.cycle.ended
  const open = loop.findings.filter(one => one.status === 'open')
  const settled = loop.findings.filter(one => one.status !== 'open')

  return [
    { text: part === null ? 'Review: not needed at this risk' : `Review: ${part.text}`, color: part?.color },
    { text: `Round ${loop.review.round} of ${cfg.maxReviewRounds}${ended === 'cap' ? ' · rounds spent: a person reads the change, or Review below starts a fresh review' : ended === 'stalled' ? ' · stalled: a person reads the change, or Review below starts a fresh review' : ended === 'pass' ? ' · passed' : ''}`, color: 'subtle' },
    ...loop.review.agents.map(one => ({ text: `  Reviewer ${one.name} (${one.mode})${one.answer === null ? ': working' : ': answered'}`, color: 'subtle' as const })),
    ...(loop.review.summary ?? '').split('\n').filter(line => line.trim() !== '').map(line => ({ text: line })),
    { text: open.length === 0 ? 'No open findings' : `${open.length} open finding${open.length === 1 ? '' : 's'}`, color: open.length === 0 ? 'success' : 'warning' },
    ...open.flatMap((one): DetailLine[] => [
      { text: `${one.id} ${one.severity}${one.isBlocking ? ' blocking' : ''} · ${one.file === '' ? 'the change' : `${one.file}:${one.line}`}${one.route === 'decision' ? ' · yours to decide' : ''}`, color: one.isBlocking ? 'error' : 'warning' },
      { text: `    ${one.problem}` },
      ...(one.quote === '' ? [] : [{ text: `    Quoted: ${one.quote}`, color: 'subtle' as const }]),
      ...(one.evidence === '' ? [] : [{ text: `    Evidence: ${one.evidence}`, color: 'subtle' as const }]),
    ]),
    ...(open.some(one => one.route === 'decision') ? [{ text: 'Settle yours: /devloop findings resolve all <note>, or resolve <id> <note>', color: 'subtle' as const }] : []),
    ...(settled.length === 0 ? [] : [{ text: `Settled: ${settled.map(one => `${one.id} ${one.status}`).join(', ')}`, color: 'subtle' as const }]),
  ]
}
