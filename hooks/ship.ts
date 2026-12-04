// Shipping: what stands between a command that ships and the gate, and the
// on-demand proof the gate runs (the builder cannot run /devloop verify), which
// /devloop gate shares.

import type { Loop } from '../types'
import type { Config } from './config'
import { pushesToDefault, pushSends, shipRules } from './enforce'
import { gate, isShippable, tierFor } from './gate'
import type { Check, GateFacts } from './gate'
import { isOnDefault, relative, shipsAt, shipsHere, shipsOf, whereOf } from './rules'
import type { ShipIntent, Verdict } from './rules'
import { hasMode, workOf } from './modes'
import { runRegressions } from './regress'
import { COMMON_DIRS, otherRepositories, readCommonDirs } from './scripts'
import { startReview } from './review'
import { notePassing } from './rounds'
import { factsOf, git, loopOf, pushRange, realRootOf, refresh, runFeatures, save, snapshotInForce, verifyNow, withSnapshot } from './state'
import type { Engine, Place } from './state'

export type Proven = {
  loop: Loop
  /** The policy in force: the base branch's, whole. */
  judging: Config
  facts: GateFacts
  rows: Check[]
  /** The approved spec changed on disk, so no feature counts. */
  isSpecChanged: boolean
}

/**
 * Proves what the gate can on the tree as it stands: every check of the base
 * branch's policy that has no pass on this tree runs (a failure on this very
 * tree is not run again, and a change with no files runs none), every
 * feature pass that does not cover the tree runs again, and the evidence
 * rows are proven.
 */
export async function prove($: Engine, at: Place): Promise<Proven> {
  const found = await snapshotInForce($, at)
  if (found === null) {
    throw new Error('the repository has not opted in')
  }
  const { snap, policy } = found
  const judging = policy.cfg
  const before = await save($, at.root, loop => withSnapshot(loop, snap, judging))
  const isFailedHere = snap.tree === before.verify.tree && before.verify.status === 'fail'
  const isEmpty = tierFor(before, judging) === 'none' && before.isBaseKnown
  if (judging.verify.length > 0 && !isFailedHere && !isEmpty) {
    await verifyNow($, at, judging, 'full')
  } else {
    await refresh($, at, judging)
  }
  let isSpecChanged = false
  if (before.phase === 'build') {
    isSpecChanged = (await runFeatures($, at, judging, null)) === null
  }
  // The regression checks of closed specs run with the full profile here (C2).
  if (!isEmpty) {
    await runRegressions($, at, judging, snap.tree)
  }
  // The newest commit for which the gate was fully met (DESIGN 4.16, decision 4).
  if (!isSpecChanged) {
    await notePassing($, at, snap).catch(() => undefined)
  }
  const loop = await loopOf($)
  // The time, so a held push says how long a background run has gone.
  const facts = { ...factsOf(at, policy), now: await $.clock.now() }

  return { loop, judging, facts, rows: gate(loop, judging, facts), isSpecChanged }
}

/** Whether every unmet row is a review that has not run: the one thing an automatic round can fix. */
const isOnlyUnreviewed = (loop: Loop, rows: readonly Check[]): boolean => {
  const open = rows.filter(row => !row.isMet)

  return open.length > 0 && loop.review.status === 'none' && !loop.review.isStalled && open.every(row => row.label === 'Independent review' || row.label.startsWith('Review: '))
}

/**
 * What stands between a shell command that ships and the gate, or null to
 * let it run. Merging is a person's; a push to the default branch is judged
 * on what it would land; everything else ships only through a green gate,
 * judged by the base branch's policy. When the only thing missing is a
 * review and `autoReview` is on, the gate starts the round itself.
 */
export async function judgeShipping($: Engine, at: Place, text: string): Promise<Verdict> {
  // What the line ships from this repository: a push made from another repository's folder is not this gate's (0.11.4).
  const ships = await shipsFromHere($, at, text)
  if (ships.length === 0) {
    return null
  }
  const found = await snapshotInForce($, at)
  if (found === null) {
    return null
  }
  const { snap, policy } = found
  const judging = policy.cfg
  // A merge ships only on the default branch (or possibly on it, after a switch the model cannot follow);
  // a merge on a feature branch brings work in.
  const intents = ships.filter(one => one.kind !== 'merge' || isOnDefault(one, snap.branch, judging.defaultBranch))
  if (intents.length === 0) {
    return null
  }
  const loop = await save($, at.root, before => withSnapshot(before, snap, judging))
  // Merging, another branch, a push to the default branch: the rules the classic hook shares (hooks/enforce.ts).
  const ranges: Record<string, string[] | null> = {}
  for (const source of pushesToDefault(intents, snap.branch, judging.defaultBranch)) {
    ranges[source] = await pushRange($, at, judging, source)
  }
  const before = shipRules(intents, snap.branch, judging, tierFor(loop, judging), ranges)
  if (before !== null) {
    return before
  }
  // The gate judges the tree, a push sends commits (final round, D1 F4): a push goes only when they are the same thing.
  if (intents.some(one => one.kind === 'push')) {
    const sends = pushSends(snap.committable, [{ tree: snap.headTree, isHead: true }], snap)
    if (sends !== null) {
      return sends
    }
  }
  if (tierFor(loop, judging) === 'none' && loop.isBaseKnown) {
    return null
  }
  // Light mode (the person's): a push to another branch than the default, or a pull request, goes without the gate.
  if (isLightShip(loop, intents, snap.branch, judging.defaultBranch)) {
    return null
  }
  const proven = await prove($, at)
  if (proven.isSpecChanged) {
    return { rule: 'gate', reason: 'The spec or its feature list changed after it was approved, so no feature counts as passing. A person must reopen it (/devloop spec) and approve it again.' }
  }
  if (isShippable(proven.loop, proven.judging, proven.facts)) {
    return null
  }
  // DESIGN 9.2: an unattended run is not stranded on a review only a person could start.
  if (proven.judging.autoReview && isOnlyUnreviewed(proven.loop, proven.rows)) {
    const started = await startReview($, at, true)
    if ((await loopOf($)).review.status === 'running') {
      return { rule: 'gate', reason: `The gate is green but for the review, which had not run, so the harness started one: ${started} Retry this command after its verdict (the devloop_status tool shows it).` }
    }
  }
  const open = proven.rows.filter(check => !check.isMet).map(check => `${check.label} (${check.note})`).join('; ')

  return { rule: 'gate', reason: `The gate is not green, so nothing ships yet. Still needed: ${open}.` }
}

// ---------------------------------------------------------------- shipping from another repository (0.11.4)

/**
 * The folders among `folders` that hold another repository than the one the
 * gate watches: outside its root as spelled and once links are followed, and
 * not one of its worktrees (git names another common directory there, or
 * none). A folder that is not there yet, whose place git or the file system
 * cannot tell, or a repository whose own common directory git cannot name,
 * leaves the set empty for it: the gate still judges what ships from there.
 */
export async function foldersElsewhere($: Engine, at: Place, folders: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>()
  const realOf = async (path: string): Promise<string | null> => (await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath ?? null
  const rootReal = (await realOf(at.root)) ?? at.root
  const outside: string[] = []
  for (const folder of folders) {
    if (relative(at.root, at.root, folder) !== null) {
      continue
    }
    const real = await realOf(folder)
    if (real !== null && relative(rootReal, rootReal, real) === null) {
      outside.push(folder)
    }
  }
  if (outside.length === 0) {
    return out
  }
  const ran = await git($, at, COMMON_DIRS, [at.root, ...outside], 10_000)

  return ran === null || ran.code !== 0 ? out : otherRepositories(at.root, outside, readCommonDirs(ran.out))
}

/**
 * What a line ships from the repository the gate watches: `shipsOf`, less
 * what it ships from a folder that holds another repository
 * (`foldersElsewhere`), such as `cd ../other && git push` or
 * `git -C ~/work/other push`. The gate and the check after a push judge
 * this; nothing else does.
 */
export async function shipsFromHere($: Engine, at: Place, text: string): Promise<ShipIntent[]> {
  if (shipsOf(text).length === 0) {
    return []
  }
  const cwd = await $.session.cwd().catch(() => at.cwd)
  const home = (await $.env.get('HOME').catch(() => undefined)) ?? null
  const where = whereOf(at.root, cwd, { home, ...(await realRootOf($, at.root)) })
  const folders = [...new Set(shipsAt(text, where).flatMap(one => (one.folder === null ? [] : [one.folder])))]
  const elsewhere = await foldersElsewhere($, at, folders)

  return shipsHere(text, where, folder => elsewhere.has(folder))
}

/**
 * Whether Light mode lets a line ship without the gate: every push names
 * what it sends and lands on a branch other than the default, and anything
 * else is a pull request opened or marked ready. A merge, or anything that
 * lands on the default branch, is judged as in every other mode.
 */
export function isLightShip(loop: Pick<Loop, 'work' | 'phase' | 'depth'>, intents: readonly ShipIntent[], branch: string | null, defaultBranch: string): boolean {
  if (!hasMode(workOf(loop), 'light') || intents.length === 0 || pushesToDefault(intents, branch, defaultBranch).length > 0) {
    return false
  }

  return intents.every(one => (one.kind === 'push' && !one.isAll && (one.unnamed ?? null) === null) || one.kind === 'pr-create' || one.kind === 'pr-ready')
}

