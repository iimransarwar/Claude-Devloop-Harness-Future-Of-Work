// Offers (specs/elicitation): where devloop used to tell the person to type a
// command, it asks them in a dialog and runs that command on their yes. This
// half is pure: which offers are due and in what order, how each is worded,
// and the record of the events already answered. hooks/offering.ts asks them.

import type { Loop } from '../types'
import type { Learned } from './autolearn'
import type { Config } from './config'
import type { Watch } from './followup'
import { isCapSpent, isStallSpent, testsCoverage, tierFor } from './gate'
import { isAtLimit, limitOn } from './limits'
import { digest } from './output'
import { specProblems } from './spec'

export type OfferKind = 'budget' | 'continue' | 'verify' | 'decisions' | 'tests' | 'approve' | 'open-spec' | 'review' | 'done' | 'promote' | 'proposals' | 'eval'

/** The order offers due together are asked in. */
export const OFFER_ORDER: readonly OfferKind[] = ['budget', 'continue', 'verify', 'decisions', 'tests', 'approve', 'open-spec', 'review', 'done', 'promote', 'proposals', 'eval']

/** The option that decides nothing; first wherever the yes relaxes a guard or spends the person's say. */
export const NOT_NOW = 'Not now'

/** How many answered events are kept, the newest last. */
export const ANSWERS_KEPT = 200

/** One event answered: an event is the pair of its kind and its key. */
export type Answered = { kind: OfferKind; key: string; answer: 'yes' | 'no'; at: number }

/** The `offers:<root>` record. */
export type Offers = {
  shape: 'offers-1'
  answered: Answered[]
  /** The builder's proposal of spec mode, until it is answered or a spec opens. */
  openSpec: { name: string; why: string; at: number } | null
  /** A change of model seen at a session's start, until it is answered. */
  model: { from: string; to: string; at: number } | null
}

export const EMPTY_OFFERS: Offers = { shape: 'offers-1', answered: [], openSpec: null, model: null }

/** Where a repository's offers record is kept in `$.store`. */
export const offersKey = (root: string): string => `offers:${root}`

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isAnsweredEntry = (v: unknown): v is Answered =>
  isRecord(v) && typeof v.kind === 'string' && (OFFER_ORDER as readonly string[]).includes(v.kind) && typeof v.key === 'string' && (v.answer === 'yes' || v.answer === 'no') && typeof v.at === 'number'

/** The record as stored; another shape, or none, reads as empty. */
export function offersOf(stored: unknown): Offers {
  if (!isRecord(stored) || stored.shape !== 'offers-1') {
    return EMPTY_OFFERS
  }
  const { openSpec, model } = stored

  return {
    shape: 'offers-1',
    answered: Array.isArray(stored.answered) ? stored.answered.filter(isAnsweredEntry) : [],
    openSpec: isRecord(openSpec) && typeof openSpec.name === 'string' && typeof openSpec.why === 'string' && typeof openSpec.at === 'number' ? { name: openSpec.name, why: openSpec.why, at: openSpec.at } : null,
    model: isRecord(model) && typeof model.from === 'string' && typeof model.to === 'string' && typeof model.at === 'number' ? { from: model.from, to: model.to, at: model.at } : null,
  }
}

/** Whether this event was answered already, either way. */
export const isAnswered = (offers: Offers, kind: OfferKind, key: string): boolean =>
  offers.answered.some(one => one.kind === kind && one.key === key)

/** The record with one more answer, the newest last; answering a proposed spec or a change of model clears it. */
export function withAnswer(offers: Offers, kind: OfferKind, key: string, answer: 'yes' | 'no', at: number): Offers {
  return {
    ...offers,
    answered: [...offers.answered.filter(one => one.kind !== kind || one.key !== key), { kind, key, answer, at }].slice(-ANSWERS_KEPT),
    openSpec: kind === 'open-spec' ? null : offers.openSpec,
    model: kind === 'eval' ? null : offers.model,
  }
}

/**
 * Words another agent wrote, made one line before they are placed in a
 * dialog or a turn's text: every run of white space one space, control
 * characters removed, then cut.
 */
export const oneLine = (text: string, max: number): string =>
  text.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/ {2,}/g, ' ').trim().slice(0, max)

/** A spec's folder name as /devloop spec makes it from what was typed; empty when nothing is left. */
export const specSlug = (raw: string): string =>
  raw.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)

/** The spec name a reason suggests: its leading `<name>:`, else its first three words slugged; and the reason without that prefix. */
export function specNameOf(reason: string): { name: string; why: string } {
  const named = /^([a-z0-9][a-z0-9-]{0,47}):\s/.exec(reason)
  if (named !== null) {
    return { name: named[1] ?? '', why: oneLine(reason.slice(named[0].length), 200) }
  }

  return { name: specSlug(reason.trim().split(/\s+/).slice(0, 3).join(' ')), why: oneLine(reason, 200) }
}

/** What the builder is told when a person settles findings that waited on them: `/devloop findings resolve`, and the decisions offer. */
export const settledText = (ids: readonly string[], note: string): string =>
  `The person settled ${ids.join(', ')} as decided: "${(note.split('\n')[0] ?? '').slice(0, 300)}". They no longer block the change. Carry on with what waited on them; if nothing did, say where the change stands in a line or two.`

/** What the builder is told when the person raised the cost cap. */
export const budgetText = (usd: number): string =>
  `The person raised this session's cost cap to about $${usd.toFixed(2)}. Carry on with what the cap stopped; if it stopped nothing, say so in one line.`

/** What the builder is told when the checks a person ran from the verify offer failed: the verify command's answer follows. */
export const verifyFailedText = (said: string): string => `The checks the person ran again failed.\n${said}`

/** What the builder is told with the proposals a person handed it: each line exactly as the dialog showed it. */
export const proposalsText = (lines: readonly string[]): string =>
  [
    'The person approved these proposals from devloop\'s proposer, each shown to them in full. Apply each as written and nothing else:',
    ...lines,
    'A file that is a person\'s to edit (devloop.json, REVIEW.md, .claude/, evals/, git hooks or config) is not yours: give the person the exact text for it instead.',
  ].join('\n')

/** The yes of the tests offer and of `/devloop tests accept`'s confirmation. */
export const ACCEPT_TESTS = 'Accept the changes'

/** At most this many test files are named in the tests dialog. */
const NAMED_TESTS = 8

/** The tests dialog's question, the offer's and `/devloop tests accept`'s: the changed files, the first eight named. */
export function testsQuestion(files: readonly string[]): string {
  const named = `${files.slice(0, NAMED_TESTS).join(', ')}${files.length > NAMED_TESTS ? ` and ${files.length - NAMED_TESTS} more` : ''}`

  return `The build changed ${files.length} test file${files.length === 1 ? '' : 's'} you approved: ${named}. Accept what changed? Read the test diff first.`
}

/** What a person is told once changed test files are accepted. */
export const acceptedText = (files: readonly string[]): string =>
  `Accepted: ${files.join(', ')}. The row "Tests unchanged since approval" counts them while they stay as they are.`

/** The proposer's text longer than this is not offered: /devloop learn still lists it. */
export const PROPOSAL_TEXT_MAX = 300

/** At most this many findings and proposals are shown in one dialog. */
const SHOWN = 5

/** What a safe point reads, once more after each answer. */
export type OfferFacts = {
  loop: Loop
  /** The policy in force. */
  cfg: Config
  offers: Offers
  /** The branch checked out, as the safe point last read it. */
  branch: string | null
  learned: Learned
  /** The newest watch of `followups:<root>`, or null. */
  watch: Watch | null
  /** In the spec phase, SPEC.md and features.json as they are now; null in any other phase. */
  spec: { text: string; features: string } | null
  /** Whether `<root>/evals/tasks` exists: read only while a change of model waits. */
  hasEvalTasks: boolean
}

/** What each kind's yes needs beside its key, fixed when the offer is worded, so the yes does what the dialog said. */
export type OfferData = {
  budget: { cap: number; raised: number }
  /** How many more failed rounds the dialog offers. */
  continue: { n: number }
  verify: Record<string, never>
  /** The findings shown, every one that waited on a person. */
  decisions: { ids: string[] }
  /** The changed test files the dialog counts: a yes accepts no other. */
  tests: { files: string[] }
  approve: { name: string }
  /** The name suggested. */
  'open-spec': { name: string }
  review: Record<string, never>
  /** The merged pull request. */
  done: { pr: number }
  promote: { id: string }
  /** The proposals shown, and each one's line as the dialog showed it. */
  proposals: { ids: string[]; lines: string[] }
  eval: Record<string, never>
}

/**
 * One offer due. `own`: the offer opens the dialog it words here; `command`:
 * it runs the person's command, whose confirmation is the dialog (the
 * question and options here are that dialog's, for the record).
 */
export type Offer = {
  [K in keyof OfferData]: { kind: K; key: string; question: string; options: string[]; yes: string; dialog: 'own' | 'command'; data: OfferData[K] }
}[keyof OfferData]

type Due<K extends keyof OfferData> = (facts: OfferFacts) => Extract<Offer, { kind: K }> | null

const money = (usd: number): string => `$${usd.toFixed(2)}`

/** Finding ids (`F<n>`) in the order of their numbers. */
const byNumber = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true })

/** Each kind's facts, wording and key; an offer whose kind is not listed is never due. */
const DUE: { [K in keyof OfferData]: Due<K> } = {
  budget: ({ loop, cfg }) => {
    const cap = loop.budgetUsd ?? cfg.budgetUsd
    if (!loop.isOverBudget || cap === null) {
      return null
    }
    const raised = cap * 2

    return {
      kind: 'budget', key: cap.toFixed(2), dialog: 'own', data: { cap, raised },
      question: `The session's cost cap of ${money(cap)} is reached (an estimate). Raise it to ${money(raised)}? The guards refuse work past the cap.`,
      options: [NOT_NOW, 'Raise the cap'], yes: 'Raise the cap',
    }
  },
  continue: ({ loop, cfg, branch }) => {
    const limit = limitOn(loop.limit, branch)
    const n = cfg.loop.failedRounds
    if (n === 0 || !isAtLimit(limit, cfg)) {
      return null
    }

    return {
      kind: 'continue', key: `${branch ?? ''}:${limit.failed}`, dialog: 'own', data: { n },
      question: `The loop limit is reached: ${limit.failed} failed round${limit.failed === 1 ? '' : 's'} on ${branch ?? 'this detached head'} without a person. Allow ${n} more?`,
      options: [NOT_NOW, `Allow ${n} more`], yes: `Allow ${n} more`,
    }
  },
  verify: ({ loop }) => {
    if (loop.verify.status !== 'error') {
      return null
    }
    const failed = loop.verify.failed ?? ''

    return {
      kind: 'verify', key: `${loop.tree ?? ''}:${failed.slice(0, 40)}`, dialog: 'own', data: {},
      question: `The stop gate could not run (${oneLine(failed, 120)}), so this change is not verified. Run the checks now?`,
      options: ['Run the checks', NOT_NOW], yes: 'Run the checks',
    }
  },
  decisions: ({ loop }) => {
    const waiting = loop.findings.filter(one => one.status === 'open' && one.route === 'decision').sort((a, b) => byNumber(a.id, b.id))
    if (waiting.length === 0 || loop.review.status === 'running') {
      return null
    }
    const ids = waiting.map(one => one.id)

    return {
      kind: 'decisions', key: `${loop.review.round}:${ids.join(',')}`, dialog: 'own', data: { ids },
      question: [
        `${ids.join(', ')} await${ids.length === 1 ? 's' : ''} your decision before this change ships:`,
        ...waiting.slice(0, SHOWN).map(one => `  ${one.id} ${oneLine(one.file, 120)}:${one.line} ${oneLine(one.problem, 160)}`),
        'Accept them as they are? A note typed under Other is recorded as your decision instead.',
      ].join('\n'),
      options: [NOT_NOW, 'Accept as they are'], yes: 'Accept as they are',
    }
  },
  // From the names the evidence of this tree holds: nothing is hashed until a yes.
  tests: ({ loop }) => {
    if (loop.phase !== 'build' || loop.evidence.tree !== loop.tree) {
      return null
    }
    const files = [...testsCoverage(loop).uncovered].sort()
    if (files.length === 0) {
      return null
    }
    const accepted = loop.testsAccepted ?? {}

    return {
      kind: 'tests', key: digest(files.map(file => `${file} ${accepted[file] ?? '-'}`).join('\n')).slice(0, 12), dialog: 'own', data: { files },
      question: testsQuestion(files), options: [NOT_NOW, ACCEPT_TESTS], yes: ACCEPT_TESTS,
    }
  },
  approve: ({ loop, spec }) => {
    if (loop.phase !== 'spec' || loop.spec === null || spec === null || specProblems(spec.features, spec.text).length > 0) {
      return null
    }

    return {
      kind: 'approve', key: digest(`${spec.text}\n${spec.features}`).slice(0, 12), dialog: 'command', data: { name: loop.spec },
      question: `Approve the spec "${loop.spec}" as written?`, options: ['Approve', 'Not yet'], yes: 'Approve',
    }
  },
  'open-spec': ({ loop, offers }) => {
    const proposed = offers.openSpec
    if (proposed === null || loop.phase !== 'idle') {
      return null
    }

    return {
      kind: 'open-spec', key: proposed.name, dialog: 'own', data: { name: proposed.name },
      question: `The builder proposes a spec before this work: ${oneLine(proposed.why, 200).replace(/\.+$/, '')}. Open a spec named "${proposed.name}"? Until you approve it, only its folder and test files change. Another name can be typed under Other.`,
      options: ['Open the spec', NOT_NOW], yes: 'Open the spec',
    }
  },
  // Only a review "autoReview" off left unstarted: a spent or stalled review keeps its typed command, whose dialog exists.
  review: ({ loop, cfg, branch }) => {
    const isVerified = loop.verify.status === 'pass' && loop.verify.tree === loop.tree
    if (cfg.autoReview !== false || tierFor(loop, cfg) === 'none' || !isVerified || loop.review.status !== 'none' || isCapSpent(loop.review, cfg) || isStallSpent(loop.review) || isAtLimit(limitOn(loop.limit, branch), cfg)) {
      return null
    }

    return {
      kind: 'review', key: `${loop.tree ?? ''}:manual`, dialog: 'own', data: {},
      question: 'This change is verified but not reviewed on this tree, and "autoReview" is off. Start a review round?',
      options: ['Start the review', NOT_NOW], yes: 'Start the review',
    }
  },
  done: ({ loop, cfg, watch, branch }) => {
    const isOpen = tierFor(loop, cfg) !== 'none' || loop.phase !== 'idle'
    const startedAt = loop.tally.startedAt
    if (!isOpen || watch === null || watch.ended !== 'merged' || watch.branch !== branch || (startedAt !== null && (watch.endedAt === null || watch.endedAt < startedAt))) {
      return null
    }

    return {
      kind: 'done', key: String(watch.pr), dialog: 'own', data: { pr: watch.pr },
      question: `Pull request #${watch.pr} is merged. Close the change?`, options: ['Close the change', NOT_NOW], yes: 'Close the change',
    }
  },
  proposals: ({ learned }) => {
    const waiting = learned.proposals
      .filter(one => one.file !== null && one.file !== '' && one.text !== null && one.text !== '' && one.text.length <= PROPOSAL_TEXT_MAX && one.handedAt === undefined)
      .sort((a, b) => a.at - b.at)
      .slice(0, SHOWN)
    if (waiting.length === 0) {
      return null
    }
    const lines = waiting.map(one => `${one.id} | ${oneLine(one.kind, 40)} | ${oneLine(one.file ?? '', 120)} | ${oneLine(one.text ?? '', PROPOSAL_TEXT_MAX)}`)
    const ids = waiting.map(one => one.id)

    return {
      kind: 'proposals', key: ids.join(','), dialog: 'own', data: { ids, lines },
      question: [
        `devloop's proposer suggests ${ids.length} change${ids.length === 1 ? '' : 's'} from failures that repeated:`,
        ...lines.map(line => `  ${line}`),
        'Hand them to the builder to apply? They are the proposer\'s words: read them first.',
      ].join('\n'),
      options: [NOT_NOW, 'Hand them to the builder'], yes: 'Hand them to the builder',
    }
  },
  promote: ({ learned, cfg, offers }) => {
    const rule = learned.rules.find(one => one.status === 'trial' && one.isTold && !cfg.rules.some(each => each.id === one.id) && !isAnswered(offers, 'promote', one.id))

    return rule === undefined ? null : {
      kind: 'promote', key: rule.id, dialog: 'command', data: { id: rule.id },
      question: `Promote trial rule ${rule.id} to blocking (refuse) on this machine?`, options: ['Promote it', 'Keep it on trial'], yes: 'Promote it',
    }
  },
  eval: ({ offers, hasEvalTasks }) => {
    const changed = offers.model
    if (changed === null || !hasEvalTasks) {
      return null
    }

    return {
      kind: 'eval', key: `${changed.from}>${changed.to}`, dialog: 'own', data: {},
      question: `The model changed (${changed.from} to ${changed.to}). Run the eval suite now, so what the old model needed can be pruned?`,
      options: ['Run the evals', NOT_NOW], yes: 'Run the evals',
    }
  },
}

/** The offers due now, in `OFFER_ORDER`: each one whose facts hold and whose event has no answer yet. */
export function dueOffers(facts: OfferFacts): Offer[] {
  const due = DUE as Partial<Record<OfferKind, (facts: OfferFacts) => Offer | null>>

  return OFFER_ORDER.flatMap(kind => {
    const one = due[kind]?.(facts) ?? null

    return one === null || isAnswered(facts.offers, one.kind, one.key) ? [] : [one]
  })
}
