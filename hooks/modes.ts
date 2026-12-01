// Work modes (docs/superpowers/specs/2026-11-29-adaptive-mode-design.md):
// what kind of work is under way, read from cheap signals, suggested to a
// person, and the rails each mode adds. Pure: no `$`.

import type { Config } from './config'
import { matchesAny } from './rules'
import type { Depth, Loop, Tier, Work, WorkMode } from '../types'

export type { WorkMode }

/** One mode as devloop describes and applies it. */
export type ModeDef = {
  label: string
  /** One line: what the mode is for. */
  summary: string
  /** What devloop does differently, said to the person when suggesting it and to the agent while it holds. */
  rails: string
  /** A mode with fewer rails than small fix: only a person picks it, and only where the policy lists it as relaxable. */
  isRelaxing: boolean
  /** The risk tier a change in this mode is at least (null: as its files say). */
  floor: 'high' | null
  /** Every test runs, not only the ones for the changed files. */
  isFullTests: boolean
  /** Test files are locked: an edit to one is refused unless a person allows it. */
  isTestLocked: boolean
  /** Added to the reviewer's brief. */
  reviewBrief: string
}

export const MODES: Record<WorkMode, ModeDef> = {
  'small-fix': {
    label: 'Small fix', summary: 'a typo, a config value, a one-function change', rails: 'the usual checks at each stop, a fast review for medium risk',
    isRelaxing: false, floor: null, isFullTests: false, isTestLocked: false, reviewBrief: '',
  },
  'bug-fix': {
    label: 'Bug fix', summary: 'something that should work and does not',
    rails: 'reproduce it first: a check that fails before the fix and passes after it; the reviewer asks whether the root cause was fixed',
    isRelaxing: false, floor: null, isFullTests: false, isTestLocked: false,
    reviewBrief: 'This is a bug fix. Judge whether the root cause was fixed, not only the symptom, and whether the same fault sits elsewhere in the code. A fix with no test that reproduces the bug is a finding.',
  },
  feature: {
    label: 'Feature build', summary: 'new behaviour built from a plan',
    rails: 'progress from the plan; the whole-change review waits until every task is done',
    isRelaxing: false, floor: null, isFullTests: false, isTestLocked: false, reviewBrief: '',
  },
  spec: {
    label: 'Spec build', summary: 'work with acceptance criteria a person approved', rails: 'each feature has its own check; tests are locked after approval',
    isRelaxing: false, floor: null, isFullTests: false, isTestLocked: false, reviewBrief: '',
  },
  refactor: {
    label: 'Refactor', summary: 'new structure, the same behaviour',
    rails: 'test files are locked (a refactor that needs its tests changed has changed behaviour; beside a bug fix, a new test file that reproduces the bug may be written with a file tool); every test runs; the reviewer looks for behaviour and interface changes',
    isRelaxing: false, floor: null, isFullTests: true, isTestLocked: true,
    reviewBrief: 'This is a refactor: behaviour must not change. Report any behaviour change, and any change to a public interface (exported names, routes, schemas, flags, file formats), as a finding.',
  },
  hotfix: {
    label: 'Hotfix', summary: 'an urgent fix to something already released',
    rails: 'high risk whatever the paths; kept small (past 5 files or 150 lines devloop suggests bug fix mode); the review asks what would roll it back',
    isRelaxing: false, floor: 'high', isFullTests: false, isTestLocked: false,
    reviewBrief: 'This is a hotfix to released code. Keep to what is needed for the fix; report anything else as a finding. Say what would roll it back.',
  },
  deps: {
    label: 'Dependency upgrade', summary: 'bumping libraries, the runtime or the toolchain',
    rails: 'every test runs; the reviewer looks for breaking changes in the versions bumped; a new dependency is flagged for a person',
    isRelaxing: false, floor: null, isFullTests: true, isTestLocked: false,
    reviewBrief: 'This is a dependency upgrade. Look for breaking changes the versions bring (changelogs in the repository, renamed or removed APIs in use). Report a newly added dependency, as opposed to an upgraded one, for a person (decision).',
  },
  migration: {
    label: 'Migration', summary: 'a change to stored data or its schema',
    rails: 'high risk; a rollback (a down migration or a written rollback step) must exist; the reviewer checks for data loss and locking',
    isRelaxing: false, floor: 'high', isFullTests: false, isTestLocked: false,
    reviewBrief: 'This is a data or schema migration. Check for data loss, long locks on large tables, the order of deploy steps, and whether the rollback really undoes it.',
  },
  docs: {
    label: 'Docs', summary: 'documentation only', rails: 'documentation is low risk, so it needs no review; the mode ends by itself (back to small fix) once a code file changes',
    isRelaxing: true, floor: null, isFullTests: false, isTestLocked: false, reviewBrief: '',
  },
  spike: {
    label: 'Spike', summary: 'a throwaway experiment to learn something', rails: 'no review while working, and never shippable to the default branch',
    isRelaxing: true, floor: null, isFullTests: false, isTestLocked: false, reviewBrief: '',
  },
  release: {
    label: 'Release', summary: 'cutting a version', rails: 'every test and regression check; the version and the changelog change together; the tag stays a person\'s',
    isRelaxing: false, floor: null, isFullTests: true, isTestLocked: false,
    reviewBrief: 'This is a release. Check that the version and the changelog agree, and that nothing but release work is in the change.',
  },
  reverse: {
    label: 'Reverse engineer', summary: 'understand how something works, then build your own version from the concepts',
    rails: 'investigate first (product code read-only; a ledger of observed, inferred and unknown findings), rebuild once a person approves it, with parity checks; code copied from the studied source is a gate row',
    isRelaxing: false, floor: null, isFullTests: false, isTestLocked: false,
    reviewBrief: 'This change rebuilds behaviour studied elsewhere. Report code that looks copied from the studied source rather than written from its concepts, and behaviour the parity checks do not cover.',
  },
  audit: {
    label: 'Audit', summary: 'a read-only review, audit or investigation whose deliverable is a report',
    rails: 'change no files: the findings go to the person as a report (each with its evidence: file and line, observed or inferred); subagents are briefed read-only; the mode ends by itself (back to small fix) once this session changes a file',
    isRelaxing: false, floor: null, isFullTests: false, isTestLocked: false, reviewBrief: '',
  },  light: {
    label: 'Light', summary: 'the least time: no checks at stops, no review',
    rails: 'no checks run when Claude stops and no review rounds start; every guardrail still holds (secrets, protected files, risky commands); a push to a branch other than the default, or a pull request, is not held by the gate, while anything that lands on the default branch still needs a green gate',
    isRelaxing: true, floor: null, isFullTests: false, isTestLocked: false, reviewBrief: '',
  },
  thorough: {
    label: 'Thorough', summary: 'the most careful pass: every test, full review, more rounds',
    rails: 'every test runs at each stop, background checks included, waiting up to the full verify time; high risk, so the full review and every specialist run, never the fast critic; up to 3 review rounds',
    isRelaxing: false, floor: 'high', isFullTests: true, isTestLocked: false,
    reviewBrief: 'The person asked for a thorough pass. Read every changed file in full, not only the changed lines; check each behaviour\'s error paths, edge cases and tests; report anything a careful senior engineer would want fixed before merging.',
  },
}

export const MODE_NAMES = Object.keys(MODES) as WorkMode[]

/** The work state of a loop that has none yet: small fix, or spec build while a spec is open. */
export function workOf(loop: Pick<Loop, 'work' | 'phase'> & Partial<Pick<Loop, 'depth'>>): Work {
  const stored: Work = loop.work ?? { mode: 'small-fix', isPinned: false, reason: 'the default', at: 0, plan: null, declined: {}, pending: null, reproduced: null, phase: null, isStudyAllowed: false }
  // The person's mode (Loop.depth) joins the kind of work as a side mode; one stored by an older version is ignored.
  const kinds = (stored.also ?? []).filter(one => !isDepth(one))
  const depth = loop.depth ?? 'standard'
  const base: Work = { ...stored, also: depth === 'standard' ? kinds : [...kinds, depth] }

  return loop.phase !== 'idle' && base.mode !== 'spec' ? { ...base, mode: 'spec', reason: 'a devloop spec is open', pending: null } : base
}


/**
 * The modes in force: the main one first, then its side modes. A spec is
 * spec build alone (its own locks), and a mode is listed once.
 */
export function modesOf(work: Pick<Work, 'mode'> & Partial<Pick<Work, 'also'>> | null | undefined): WorkMode[] {
  if (work === null || work === undefined) {
    return []
  }
  // A spec build keeps its own locks; of the side modes only Thorough, which only adds checks, joins it.
  if (work.mode === 'spec') {
    return (work.also ?? []).includes('thorough') ? ['spec', 'thorough'] : ['spec']
  }
  // An audit or a reverse engineer's investigation keeps its own rails: the person's mode waits until it ends.
  if (work.mode === 'audit' || work.mode === 'reverse') {
    return [...new Set([work.mode, ...(work.also ?? []).filter(one => one !== 'spec' && !isDepth(one))])]
  }

  return [...new Set([work.mode, ...(work.also ?? []).filter(one => one !== 'spec')])]
}

/** Whether a mode is in force, as the main mode or a side one. */
export function hasMode(work: Pick<Work, 'mode'> & Partial<Pick<Work, 'also'>> | null | undefined, mode: WorkMode): boolean {
  return modesOf(work).includes(mode)
}

/** Modes that cannot sit beside another: a spec has its own locks, an audit changes nothing, a reverse engineer's investigation locks product code. */
export const MAIN_ONLY: readonly WorkMode[] = ['spec', 'audit', 'reverse', 'small-fix']

/**
 * The person's mode, how much time devloop spends (0.14): Light (no checks at
 * stops, no review) or Thorough (every test, the full review, more rounds);
 * neither is Standard, devloop's usual rails. It is the person's alone, kept
 * on the loop (`Loop.depth`), and `workOf` puts it among the modes in force
 * beside the kind of work, where that kind takes it.
 */
export const DEPTHS: readonly WorkMode[] = ['light', 'thorough']

/** Whether a mode is the person's mode (`DEPTHS`) rather than a kind of work. */
export const isDepth = (mode: WorkMode): boolean => DEPTHS.includes(mode)

/** The mode in force: Light, Thorough, or Standard when neither applies. */
export function depthOf(work: Pick<Work, 'mode'> & Partial<Pick<Work, 'also'>> | null | undefined): Depth {
  const modes = modesOf(work)

  return modes.includes('light') ? 'light' : modes.includes('thorough') ? 'thorough' : 'standard'
}

/** What a mid-change switch of the person's mode is weighed on: the policy and the change at each mode. */
export type DepthSwitch = {
  from: Depth
  to: Depth
  tierFrom: Tier
  tierTo: Tier
  roundsFrom: number
  roundsTo: number
  /** Review rounds this change's cycle has used. */
  round: number
  /** The cycle has not ended with a pass: its rounds count toward the limit. */
  isCycleOpen: boolean
  isRunning: boolean
  /** How long a stop may wait for its checks under Thorough. */
  stopWaitSec: number
  approversTo: string
  defaultBranch: string
}

const RANKS: Record<Depth, number> = { light: 0, standard: 1, thorough: 2 }

/** Whether the switch removes checks (toward Light): Keep is then the first answer. */
export const isDepthRelaxing = (from: Depth, to: Depth): boolean => RANKS[to] < RANKS[from]

/**
 * What switching the person's mode does to the change under way, one line
 * each, for the dialog that asks before it is made: the checks at stops, the
 * review, the risk and the round limit, and what can leave unchecked.
 */
export function depthSwitchEffects(s: DepthSwitch): string[] {
  const out: string[] = []
  if (s.to === 'light') {
    out.push('No checks run when Claude stops, and no background checks start.')
    out.push(`No review round starts by itself${s.isRunning ? ` (round ${s.round}, running now, still gives its verdict)` : ''}; /devloop review still starts one.`)
    out.push('The gate does not loosen: verification and review stay unmet until a Standard or Thorough pass.')
    out.push(`A push to a branch other than ${s.defaultBranch}, or a pull request, goes out unchecked; anything that lands on ${s.defaultBranch} still needs a green gate.`)
  }
  if (s.from === 'light') {
    out.push('The next stop checks the code as it is now; branch pushes or pull requests made under Light have already gone out unchecked.')
  }
  if (s.to === 'thorough') {
    out.push(`The next stop runs every test, background checks included, and waits for them (up to ${s.stopWaitSec}s).`)
  }
  if (s.from === 'thorough' && s.to === 'standard') {
    out.push('Background checks go back to running after the stop, and a small change may get the fast critic again.')
  }
  if (s.tierTo !== s.tierFrom) {
    out.push(RANKS[s.to] > RANKS[s.from]
      ? `Risk goes from ${s.tierFrom} to ${s.tierTo}: the full review, never the fast critic; ${s.approversTo}.`
      : `Risk goes back from ${s.tierFrom} to ${s.tierTo}.`)
  }
  if (s.to !== 'light' && s.roundsTo !== s.roundsFrom) {
    const used = s.isCycleOpen && s.round > 0
    const more = used && s.round >= s.roundsFrom && s.round < s.roundsTo ? `; this change has used ${s.round}, so ${s.roundsTo - s.round} more can run`
      : used && s.round >= s.roundsTo ? `; this change has used ${s.round}, so its review counts as spent and a person reads the change` : ''
    out.push(`Review rounds allowed: ${s.roundsTo} (was ${s.roundsFrom})${more}.`)
  }
  out.push('The mode stays until you change it, for later changes and sessions too.')

  return out
}

/** The kind of work alone, without the person's mode: "Bug fix + Refactor". */
export function workLabel(work: Pick<Work, 'mode'> & Partial<Pick<Work, 'also'>>): string {
  return modesOf(work).filter(one => !isDepth(one)).map(one => MODES[one].label).join(' + ')
}

/** A mode by name, as typed or as a menu option begins: light (quick), standard, thorough. */
export function depthNamed(text: string): Depth | null {
  const word = text.trim().toLowerCase().split(/[\s:(]/)[0] ?? ''
  const names: Record<string, Depth> = { light: 'light', quick: 'light', fast: 'light', standard: 'standard', normal: 'standard', usual: 'standard', thorough: 'thorough', detailed: 'thorough', careful: 'thorough' }

  return names[word] ?? null
}

/** "Small fix + Docs": the main mode's label, then each side mode's. */
export function modesLabel(work: Pick<Work, 'mode'> & Partial<Pick<Work, 'also'>>): string {
  return modesOf(work).map(one => MODES[one].label).join(' + ')
}

/**
 * The work a closed change leaves for the next one: its first side mode
 * becomes the main mode (the earlier work is done), the rest stay beside it.
 * Null when there were none: the next change starts as a small fix.
 */
export function promoted(work: Work | undefined): Work | undefined {
  // The person's mode lives on the loop (Loop.depth) and stays; one stored among the side modes by 0.13 never becomes the main mode.
  const also = (work?.also ?? []).filter(one => !isDepth(one))
  const [first, ...rest] = also
  if (work === undefined || first === undefined) {
    return undefined
  }

  // A feature build carried on keeps its plan (its progress and its added checks); everything else starts over.
  return { ...workOf({ phase: 'idle' }), mode: first, also: rest, reason: 'the side mode of the change before', isStudyAllowed: false, plan: first === 'feature' || rest.includes('feature') ? work.plan : null }
}

/** A bug fix's reproduction after a main switch: kept while bug fix stays in force as a side, started over otherwise. */
export function reproductionAfter(before: Pick<Work, 'also' | 'reproduced'>, mode: WorkMode): string | null {
  return mode !== 'bug-fix' && (before.also ?? []).includes('bug-fix') ? before.reproduced : null
}

/** A mode as a person may type it: its name or a few spellings. */
export function modeNamed(text: string): WorkMode | null {
  const t = text.trim().toLowerCase().replace(/[\s_]+/g, '-')
  const aliases: Record<string, WorkMode> = {
    small: 'small-fix', fix: 'small-fix', 'small-fix': 'small-fix', bug: 'bug-fix', bugfix: 'bug-fix', 'bug-fix': 'bug-fix',
    feature: 'feature', 'feature-build': 'feature', build: 'feature', spec: 'spec', 'spec-build': 'spec', refactor: 'refactor',
    hotfix: 'hotfix', deps: 'deps', dependencies: 'deps', upgrade: 'deps', 'dependency-upgrade': 'deps', migration: 'migration', migrate: 'migration',
    docs: 'docs', doc: 'docs', spike: 'spike', prototype: 'spike', release: 'release', reverse: 'reverse', 're': 'reverse', 'reverse-engineer': 'reverse',
    audit: 'audit', investigate: 'audit', investigation: 'audit', 'read-only': 'audit',
    light: 'light', quick: 'light', fast: 'light', thorough: 'thorough', detailed: 'thorough', careful: 'thorough', deep: 'thorough',
  }

  return aliases[t] ?? null
}

/**
 * This session's own work: the files that changed since it started (or that
 * it wrote through a file tool), the lines added since, and whether the tree
 * is as the session found it. With no start on record, the whole branch.
 */
export function ownWork(loop: Pick<Loop, 'changed' | 'size' | 'tree'>, work: Pick<Work, 'start'>): { changed: string[]; lines: number; isClean: boolean } {
  const start = work.start
  if (start === undefined || start === null) {
    return { changed: [...loop.changed], lines: loop.size.lines, isClean: loop.changed.length === 0 }
  }
  const changed = loop.changed.filter(file => !start.changed.includes(file) || start.touched.includes(file))
  const isSameTree = start.tree !== null && loop.tree !== null ? start.tree === loop.tree : changed.length === 0 && loop.size.lines === start.lines

  return { changed, lines: changed.length === 0 ? 0 : Math.max(0, loop.size.lines - start.lines), isClean: isSameTree && start.touched.length === 0 }
}

// ---------------------------------------------------------------- signals

/** What devloop knows when it weighs the modes: nothing here runs a command. */
export type Signals = {
  /** The person's own words in this prompt (relayed blocks removed), or '' at a stop. */
  words: string
  branch: string | null
  /** This session's own changed files and lines, not what the branch held when it started (that sets the risk tier, not the mode). */
  changed: readonly string[]
  lines: number
  /** Nothing in the tree changed in this session. */
  isClean: boolean
  /** The plan in use, with its task count. */
  plan: { path: string; total: number } | null
  /** A devloop spec is being written or built. */
  isSpec: boolean
}

type Weighted = { mode: WorkMode; weight: number; why: string; isWords?: boolean }

/** Words that point at a mode, as whole words or phrases. */
const WORDS: readonly { mode: WorkMode; pattern: RegExp; why: string }[] = [
  { mode: 'bug-fix', pattern: /\b(?:bugs?|broken|crash(?:es|ed|ing)?|regression|doesn'?t work|does not work|not working|fails? (?:to|when|on)|error(?:s)? (?:when|on|in)|stack ?trace|exception|wrong (?:result|output|value)|fix (?:the|a|this) (?:bug|issue|crash|error))\b/i, why: 'describes something broken' },
  { mode: 'feature', pattern: /\b(?:add (?:a|an|the|support)|build (?:a|an|the|it)|implement|new feature|feature build|support for|let users|plan(?:ned)? (?:to|for)|tasks? \d)\b/i, why: 'asks for new behaviour' },
  { mode: 'spec', pattern: /\b(?:spec (?:it )?out|write (?:the )?(?:spec|requirements)|acceptance criteria)\b/i, why: 'asks for a spec first' },
  { mode: 'refactor', pattern: /\b(?:refactor(?:ing)?|clean ?up|restructure|rename|extract (?:a|the)|simplify|reorganis|reorganiz|split (?:up|out)|move .{1,30} into)\b/i, why: 'asks to restructure' },
  { mode: 'hotfix', pattern: /\b(?:hot ?fix|prod(?:uction)? is down|outage|incident|urgent(?:ly)?|roll ?back|sev ?[12])\b/i, why: 'says it is urgent' },
  { mode: 'deps', pattern: /\b(?:upgrade|bump (?:the )?(?:version|deps|dependencies)|update (?:the )?(?:deps|dependencies|packages)|renovate|dependabot)\b/i, why: 'asks for an upgrade' },
  { mode: 'migration', pattern: /\b(?:migrat(?:e|ion|ions)|schema change|backfill|add (?:a )?column|drop (?:a )?(?:column|table))\b/i, why: 'changes stored data' },
  { mode: 'docs', pattern: /\b(?:docs?|documentation|readme|document (?:the|how|this))\b/i, why: 'is about documentation' },
  { mode: 'spike', pattern: /\b(?:spike|prototype|proof of concept|poc|experiment|try (?:it )?out|quick hack|throwaway)\b/i, why: 'asks for an experiment' },
  { mode: 'release', pattern: /\b(?:cut (?:a )?(?:release|version)|release (?:notes|it|v?\d)|tag (?:a|the) (?:release|version)|changelog)\b/i, why: 'asks for a release' },
  { mode: 'audit', pattern: /\b(?:audit(?:s|ing)?|security review|code review|review (?:the|this|my|our|how|whether)|investigat(?:e|ion|ing)|look into|assess(?:ment)?|read[- ]only)\b/i, why: 'asks for a read-only review' },
  { mode: 'reverse', pattern: /\b(?:reverse[- ]engineer(?:ing)?|how does .{1,40} work|figure out how|study (?:this|the) (?:repo|code|app)|borrow (?:the )?(?:feature|concept|idea)s?|replicate|decompil\w*)\b/i, why: 'asks to study how something works' },
]

/** Branch prefixes. */
const BRANCHES: readonly { mode: WorkMode; pattern: RegExp }[] = [
  { mode: 'bug-fix', pattern: /^(?:fix|bugfix|bug)[/-]/i },
  { mode: 'feature', pattern: /^(?:feat|feature)[/-]/i },
  { mode: 'refactor', pattern: /^refactor[/-]/i },
  { mode: 'hotfix', pattern: /^hotfix[/-]/i },
  { mode: 'deps', pattern: /^(?:deps|chore\/deps|renovate|dependabot)[/-]/i },
  { mode: 'docs', pattern: /^docs?[/-]/i },
  { mode: 'spike', pattern: /^(?:spike|poc|experiment)[/-]/i },
  { mode: 'release', pattern: /^release[/-]/i },
  { mode: 'migration', pattern: /^migrat\w*[/-]/i },
  { mode: 'reverse', pattern: /^(?:re|reverse)[/-]/i },
]

export const DOC_FILE = /(?:\.(?:md|mdx|rst|txt|adoc)$|^docs?\/)/i
const MANIFEST = /(?:^|\/)(?:package(?:-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|requirements[^/]*\.txt|poetry\.lock|pyproject\.toml|Pipfile(?:\.lock)?|Gemfile(?:\.lock)?|pubspec\.(?:yaml|lock)|composer\.(?:json|lock)|.*\.gradle(?:\.kts)?|gradle\.properties|libs\.versions\.toml|Podfile(?:\.lock)?)$/

/**
 * Every weighted signal: the person's words weigh most, then a plan or spec,
 * then the branch, then this session's files. Running subagents are no
 * signal: reviewers run as often as builders. An audit holds only while this
 * session has changed nothing.
 */
export function signalsOf(input: Signals, cfg: Pick<Config, 'blastRadius' | 'modes'>): Weighted[] {
  const out: Weighted[] = []
  for (const one of WORDS) {
    const said = input.words.match(one.pattern)?.[0]
    // An audit holds only while nothing changed; docs only while nothing but documentation did (a code change under way is not docs work).
    const isOpen = one.mode === 'audit' ? input.isClean : one.mode === 'docs' ? input.changed.every(file => DOC_FILE.test(file)) : true
    if (said !== undefined && isOpen) {
      out.push({ mode: one.mode, weight: 4, why: `you wrote "${said.trim()}"`, isWords: true })
    }
  }
  if (input.isClean && out.some(one => one.mode === 'audit')) {
    out.push({ mode: 'audit', weight: 1, why: 'nothing changed in this session' })
  }
  if (input.isSpec) {
    out.push({ mode: 'spec', weight: 10, why: 'a devloop spec is open' })
  }
  if (input.plan !== null) {
    out.push({ mode: 'feature', weight: 5, why: `plan ${input.plan.path} (${input.plan.total} tasks)` })
  }
  const branch = input.branch ?? ''
  for (const one of BRANCHES) {
    if (one.pattern.test(branch)) {
      out.push({ mode: one.mode, weight: 2, why: `branch ${branch}` })
    }
  }
  const files = input.changed
  if (files.length > 0) {
    if (files.every(file => DOC_FILE.test(file))) {
      out.push({ mode: 'docs', weight: 2, why: 'only documentation changed' })
    }
    if (files.every(file => MANIFEST.test(file))) {
      out.push({ mode: 'deps', weight: 3, why: 'only dependency manifests changed' })
    }
    if (files.some(file => matchesAny(file, cfg.modes.migrations))) {
      out.push({ mode: 'migration', weight: 3, why: 'a migration file changed' })
    }
  }
  if (files.length > cfg.blastRadius.maxFiles || input.lines > cfg.blastRadius.maxLines) {
    out.push({ mode: 'feature', weight: 2, why: `${files.length} files, ${input.lines} lines in this session` })
  }

  return out
}

/** Each mode's score and reasons, highest first. */
export function scoreModes(weighted: readonly Weighted[]): { mode: WorkMode; score: number; why: string[]; isWorded: boolean }[] {
  const by = new Map<WorkMode, { score: number; why: string[]; isWorded: boolean }>()
  for (const one of weighted) {
    const at = by.get(one.mode) ?? { score: 0, why: [], isWorded: false }
    at.score += one.weight
    at.isWorded = at.isWorded || one.isWords === true
    if (!at.why.includes(one.why)) {
      at.why.push(one.why)
    }
    by.set(one.mode, at)
  }

  return [...by.entries()].map(([mode, one]) => ({ mode, ...one })).sort((a, b) => b.score - a.score)
}

/** A mode suggested, with its reasons, or null. `isWorded`: the person's words are among them (only then may a switch happen by itself). */
export type Suggestion = { mode: WorkMode; why: string; score: number; isClose: boolean; isWorded: boolean }

/** The score a mode must reach, and the lead it must have over the next, to be suggested. */
const THRESHOLD = 3
const MARGIN = 2

/**
 * The mode to suggest, or null: the best scored, when it clears the
 * threshold, leads the next, differs from the current one, was not declined
 * in this change (unless it now scores twice what it did), and, if it
 * relaxes rails, is one the policy allows. A spec in progress is spec mode
 * by itself, never suggested away from. `isClose` says the next mode is
 * within the margin: a model may settle it.
 */
export function suggestMode(
  current: WorkMode,
  scored: readonly { mode: WorkMode; score: number; why: string[]; isWorded: boolean }[],
  declined: Readonly<Partial<Record<WorkMode, number>>>,
  cfg: Pick<Config, 'modes'>,
): Suggestion | null {
  if (current === 'spec') {
    return null
  }
  const [first, second] = scored
  if (first === undefined || first.score < THRESHOLD || first.mode === current) {
    return null
  }
  const isClose = second !== undefined && first.score - second.score < MARGIN
  const before = declined[first.mode]
  if (before !== undefined && first.score < before * 2) {
    return null
  }
  if (MODES[first.mode].isRelaxing && !cfg.modes.relaxable.includes(first.mode)) {
    return null
  }

  return { mode: first.mode, why: first.why.slice(0, 3).join('; '), score: first.score, isClose, isWorded: first.isWorded }
}

/** The question a person is asked. */
export function suggestionText(current: WorkMode, s: Suggestion): string {
  const to = MODES[s.mode]

  return `This looks like ${to.label.toLowerCase()} work (${s.why}). ${to.label} mode: ${to.rails}. Switch from ${MODES[current].label.toLowerCase()}?`
}

// ---------------------------------------------------------------- plans

/** What a plan carries for devloop, from its ```devloop block. */
export type PlanSettings = {
  verify: { run: string; from: string | null }[]
  high: string[]
  maxReviewRounds: number | null
  base: string | null
}

/**
 * One plan task: its title, whether its boxes are ticked, the subject of the
 * commit its steps make (null when none is written), and whether a commit
 * with that subject is on the branch.
 */
export type PlanTask = { title: string; isDone: boolean; commit?: string | null; isCommitted?: boolean }

export type PlanRead = { total: number; done: number; tasks: PlanTask[]; settings: PlanSettings | null }

/** A task is done when its boxes are ticked or its commit is on the branch. */
export const isTaskDone = (task: PlanTask): boolean => task.isDone || task.isCommitted === true

/**
 * The subject of the last commit a task's steps make: the first line of a
 * `git commit -m "..."` (or '...', `-am`, `--message`), or of the heredoc a `-m "$(cat <<'EOF'`
 * opens; or the code span a Commit step gives, as in `**Step 5: Commit** \`msg\``.
 * Null when the task writes no commit.
 */
export function commitOf(body: readonly string[]): string | null {
  let found: string | null = null
  for (let at = 0; at < body.length; at += 1) {
    const line = body[at] ?? ''
    const m = line.match(/\bgit\s+commit\b.*?\s(?:-[a-zA-Z]*m\s+|--message[=\s]+)(["'])(.*)$/)
    if (m === null) {
      // A Commit step that gives its message as a code span: `**Step 5: Commit** \`msg\`` or `**Commit:** \`msg\``.
      const span = line.match(/\*\*(?:Step\s+\d+\s*:\s*)?Commit:?\*\*\s*:?\s*`([^`]+)`/i)?.[1]?.trim()
      if (span !== undefined && span !== '') {
        found = /^git\s+commit\b/.test(span) ? commitOf([span]) ?? found : span
      }
      continue
    }
    const rest = m[2] ?? ''
    if (/^\$\(cat\s+<</.test(rest)) {
      const next = body.slice(at + 1).find(one => one.trim() !== '')
      found = next === undefined ? found : next.trim()
      continue
    }
    const end = rest.indexOf(m[1] ?? '"')
    const subject = (end === -1 ? rest : rest.slice(0, end)).trim()
    found = subject === '' ? found : subject
  }

  return found
}

/** A plan's progress as a person reads it: done of total, and how many count by their commit alone. */
export function planProgress(plan: { done: number; total: number; tasks: readonly PlanTask[] }): string {
  const byCommit = plan.tasks.filter(one => !one.isDone && one.isCommitted === true).length

  return `${plan.done}/${plan.total} tasks done${byCommit > 0 ? ` (${byCommit} by their commit on the branch, boxes not ticked)` : ''}`
}

/**
 * The plan with each task marked committed by the branch's commit subjects,
 * and its done count. A task once committed stays so: a base that moves past
 * its commit (a change closed, `/devloop base`) does not unbuild it.
 */
export function withCommits<T extends { tasks: PlanTask[]; done: number }>(plan: T, subjects: ReadonlySet<string>): T {
  const tasks = plan.tasks.map(one => ({ ...one, isCommitted: one.isCommitted === true || (one.commit !== undefined && one.commit !== null && subjects.has(one.commit)) }))

  return { ...plan, tasks, done: tasks.filter(isTaskDone).length }
}

/**
 * A plan's tasks and progress: its `- [ ]` / `- [x]` lines, or, with none,
 * its `### Task N` headings (each done once its section holds a checked box
 * and no unchecked one, and each with the subject of the commit its steps
 * make, so a commit on the branch can mark it built: `withCommits`). Fewer
 * than two tasks is not a plan.
 */
export function readPlan(text: string): PlanRead | null {
  const lines = text.split('\n')
  const headings = lines.map((line, at) => ({ line, at })).filter(one => /^#{2,4}\s+Task\s+\d+/i.test(one.line))
  let tasks: PlanTask[]
  if (headings.length >= 2) {
    tasks = headings.map((one, n) => {
      const end = headings[n + 1]?.at ?? lines.length
      const body = lines.slice(one.at + 1, end)
      const open = body.some(line => /^\s*[-*]\s+\[ \]/.test(line))
      const ticked = body.some(line => /^\s*[-*]\s+\[[xX]\]/.test(line))
      return { title: one.line.replace(/^#+\s*/, '').trim(), isDone: ticked && !open, commit: commitOf(body) }
    })
  } else {
    tasks = lines.filter(line => /^\s*[-*]\s+\[[ xX]\]/.test(line)).map(line => ({ title: line.replace(/^\s*[-*]\s+\[[ xX]\]\s*/, '').trim(), isDone: /\[[xX]\]/.test(line) }))
  }
  if (tasks.length < 2) {
    return null
  }

  return { total: tasks.length, done: tasks.filter(one => one.isDone).length, tasks, settings: planSettings(text) }
}

/** The plan's ```devloop block: one `key: <JSON>` per line; a line that does not read is left out. */
export function planSettings(text: string): PlanSettings | null {
  const block = text.match(/```devloop\s*\n([\s\S]*?)```/)?.[1]
  if (block === undefined) {
    return null
  }
  const out: PlanSettings = { verify: [], high: [], maxReviewRounds: null, base: null }
  for (const line of block.split('\n')) {
    const m = line.match(/^\s*([a-zA-Z]+)\s*:\s*(.+?)\s*$/)
    if (m === null) {
      continue
    }
    const [, key, raw] = m
    let value: unknown
    try {
      value = JSON.parse(raw ?? '')
    } catch {
      value = raw
    }
    if (key === 'verify' && Array.isArray(value)) {
      for (const one of value) {
        if (typeof one === 'string' && one.trim() !== '') {
          out.verify.push({ run: one, from: null })
        } else if (typeof one === 'object' && one !== null && typeof (one as { run?: unknown }).run === 'string') {
          const from = (one as { from?: unknown }).from
          out.verify.push({ run: (one as { run: string }).run, from: typeof from === 'string' ? from : null })
        }
      }
    } else if (key === 'high' && Array.isArray(value)) {
      out.high = value.filter((one): one is string => typeof one === 'string' && one.trim() !== '')
    } else if (key === 'maxReviewRounds' && typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 10) {
      out.maxReviewRounds = value
    } else if (key === 'base' && typeof value === 'string' && /^[0-9a-f]{7,40}$/i.test(value)) {
      out.base = value
    }
  }

  return out
}

/** Whether a plan's check applies yet: no `from`, or that task is done. */
export function isPlanCheckDue(check: { from: string | null }, plan: Pick<PlanRead, 'tasks'>): boolean {
  if (check.from === null) {
    return true
  }
  const wanted = check.from.trim().toLowerCase()
  const task = plan.tasks.find(one => one.title.toLowerCase().startsWith(wanted) || one.title.toLowerCase().includes(`${wanted}:`) || one.title.toLowerCase() === wanted)

  return task !== undefined && isTaskDone(task)
}

// ---------------------------------------------------------------- the rails, as policy

/** The parts of a work state the rails read. */
export type WorkFacts = { mode: WorkMode; also?: WorkMode[]; plan: Pick<PlanRead, 'tasks' | 'settings'> | null }

/**
 * The policy in force with a mode's rails added: only ever tighter. Every
 * test for a full-tests mode; a plan's added checks (those due), high-risk
 * paths and more review rounds. A plan never removes a check, lowers a
 * tier or cuts rounds here; those are a person's.
 */
export function withRails(cfg: Config, work: WorkFacts | null | undefined): Config {
  if (work === null || work === undefined) {
    return cfg
  }
  // Every mode in force adds its rails, the main one's and each side mode's.
  const modes = modesOf(work)
  let out = cfg
  if (modes.some(one => MODES[one].isFullTests) && cfg.testing.scope !== 'full') {
    out = { ...out, testing: { ...out.testing, scope: 'full' } }
  }
  // Thorough: background checks run at the stop, which waits up to the full verify time; never the fast critic; at least 3 review rounds.
  if (modes.includes('thorough')) {
    out = {
      ...out,
      verify: out.verify.map(({ background: _background, ...step }) => step),
      stopTimeoutSec: Math.max(out.stopTimeoutSec, out.verifyTimeoutSec),
      fastReview: { ...out.fastReview, maxFiles: 0, maxLines: 0 },
      maxReviewRounds: Math.max(out.maxReviewRounds, 3),
    }
  }
  const settings = work.plan?.settings ?? null
  if (settings !== null && work.plan !== null && modes.includes('feature')) {
    const plan = work.plan
    const added = settings.verify.filter(one => isPlanCheckDue(one, plan) && !out.verify.some(step => step.run === one.run))
    if (added.length > 0) {
      out = { ...out, verify: [...out.verify, ...added.map(one => ({ run: one.run, profile: 'fast' as const, when: null }))] }
    }
    const high = settings.high.filter(one => !out.tiers.high.includes(one))
    if (high.length > 0) {
      out = { ...out, tiers: { ...out.tiers, high: [...out.tiers.high, ...high] } }
    }
    if (settings.maxReviewRounds !== null && settings.maxReviewRounds > out.maxReviewRounds) {
      out = { ...out, maxReviewRounds: settings.maxReviewRounds }
    }
  }

  return out
}

// ---------------------------------------------------------------- write rails

// The write rails live with the other write rules (hooks/rules.ts), so file
// tools and shell commands are judged alike.
export { LEDGER_DIR, modeWriteRefusal } from './rules'

// ---------------------------------------------------------------- gate facts

const ROLLBACK = /(?:^|[/_.-])(?:down|rollback|revert|undo)(?:[/_.-]|$)/i
const CHANGELOG = /(?:^|\/)(?:CHANGELOG|CHANGES|HISTORY|RELEASE[-_ ]?NOTES)(?:\.[a-z]+)?$/i
const VERSION_FILE = /(?:^|\/)(?:package\.json|plugin\.json|pyproject\.toml|Cargo\.toml|pubspec\.yaml|setup\.(?:py|cfg)|VERSION|version\.(?:txt|ts|js|py)|.*\.gradle(?:\.kts)?|gradle\.properties|.*\.podspec|.*\.csproj|Info\.plist)$/

/** A migration's rollback: a changed file whose name says it undoes the change. */
export function hasRollback(changed: readonly string[]): boolean {
  return changed.some(file => ROLLBACK.test(file))
}

/** A release changes a version file and the changelog together. */
export function releaseParts(changed: readonly string[]): { version: boolean; changelog: boolean } {
  return { version: changed.some(file => VERSION_FILE.test(file)), changelog: changed.some(file => CHANGELOG.test(file)) }
}

/** Past this a hotfix is a bug fix. */
export const HOTFIX_LIMIT = { files: 5, lines: 150 }

// ---------------------------------------------------------------- the clean-room row

/** A line as compared: whitespace collapsed; lines too short or too common to say anything are null. */
function normal(line: string): string | null {
  const t = line.replace(/\s+/g, ' ').trim()

  return t.length < 16 || /^[\s{}()[\];,]*$/.test(t) || /^(?:\/\/|#|\*|\/\*)/.test(t) ? null : t
}

/** The studied material's lines, as compared. */
export function referenceLines(texts: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const text of texts) {
    for (const line of text.split('\n')) {
      const n = normal(line)
      if (n !== null) {
        out.add(n)
      }
    }
  }

  return out
}

/** How many consecutive matching lines make a copy. */
export const COPY_RUN = 6

/**
 * Runs of added lines that match the studied material: at least `COPY_RUN`
 * meaningful lines in a row, in one file. Blank and trivial lines neither
 * count nor break a run.
 */
export function copiedRuns(added: readonly { file: string; line: number; text: string }[], reference: ReadonlySet<string>, run = COPY_RUN): { file: string; from: number; to: number }[] {
  const out: { file: string; from: number; to: number }[] = []
  let file = ''
  let start = -1
  let last = -1
  let count = 0
  const close = (): void => {
    if (count >= run) {
      out.push({ file, from: start, to: last })
    }
    count = 0
    start = -1
  }
  for (const one of added) {
    if (one.file !== file) {
      close()
      file = one.file
    }
    const n = normal(one.text)
    if (n === null) {
      continue
    }
    if (reference.has(n)) {
      if (count === 0) {
        start = one.line
      }
      count += 1
      last = one.line
    } else {
      close()
    }
  }
  close()

  return out
}

// ---------------------------------------------------------------- the every-mode rule

/**
 * Whether a check's output says it ran no tests (a pass that proves
 * nothing): the common runners' own words for it.
 */
export function ranNoTests(output: string): boolean {
  const saysNone = /\b(?:Ran 0 tests|0 tests? (?:ran|run|passed|executed)|No tests (?:found|ran|to run|were found|collected)|collected 0 items|no test files|0 passing|Tests: +0 total|0 examples, 0 failures)\b/i.test(output)
  // A run that also reports passing tests ran some (go test prints "[no test files]" for each untested package beside "ok" lines).
  const saysSome = /\b[1-9]\d*\s+(?:passed|passing|tests? (?:passed|ran|run)|examples?)\b|^ok\s+\S|\bRan [1-9]\d* tests?\b|\bTests: +[1-9]\d* (?:passed|total)\b/im.test(output)

  return saysNone && !saysSome
}
