import { describe, expect, mock, test } from 'claude-code/testing'

import { parseConfig } from '../../hooks/config'
import { approved, change, CONFIG, devloop, edit, prompt, start, stop, world } from '../world'
import type { Dollar, World } from '../world'

// specs/elicitation: a person who has decided something does not type again.
// A command that hands the builder work starts its turn, and where devloop
// told the person to type a command it asks them in a dialog. One test per
// feature, named by its criterion's number; features.json runs each by name.

type Answer = { text?: string; context?: readonly string[] }
type Stopped = { block?: string; additionalContext?: readonly string[] }
type Found = { id: string; route: string; status: string }
type Kept = { kind: string; key: string; answer: string }

const PERSON = { kind: 'composer' } as const
const AGENT = { kind: 'plugin', name: 'agent' } as const

/** A /devloop command, with its whole answer. */
const run = async ($: Dollar, args: string, origin: { kind: string; name?: string } = PERSON): Promise<Answer> =>
  (await $.command.run({ command: 'devloop', args, origin: origin as never, presentation: { isFullscreen: false, columns: 80 } })) as Answer

/** The clock of each world made by `timed`. */
const clocks = new WeakMap<World, ReturnType<typeof mock.clock>>()

/**
 * A world whose timers run when its clock moves: the kit's mock clock, set to
 * the time a plain world starts at. devloop starts a turn from a zero-delay
 * timer, which never fires in a plain world.
 */
function timed(on: Parameters<typeof world>[0], config: Parameters<typeof world>[1] = CONFIG): World {
  const clock = mock.clock(on, { now: 1000 })
  const w = world(on, config, { isClockMocked: true })
  clocks.set(w, clock)

  return w
}

/** The turns devloop or a person started whose text matches, once every timer that is due has fired. */
const started = async (w: World, text: RegExp): Promise<string[]> => {
  await clocks.get(w)?.advance(1)

  return w.submitted.filter(one => text.test(one))
}
/** The dialogs asked whose question matches. */
const asked = (w: World, question: RegExp): string[] => w.questions.filter(one => question.test(one))
/** The options of the first dialog whose question matches, in the order offered. */
const optionsOf = (w: World, question: RegExp): string[] => w.offered[w.questions.findIndex(one => question.test(one))] ?? []
/** What devloop attached to the last prompt. */
const lastContext = (w: World): string => (w.contexts[w.contexts.length - 1] ?? []).join('\n')
/** The person answers each dialog by its question; any other dialog gets `otherwise`. */
const answering = (w: World, pairs: readonly (readonly [RegExp, string])[], otherwise = 'Not now'): void => {
  w.onAsk = () => {
    const question = w.questions[w.questions.length - 1] ?? ''
    w.answer = pairs.find(([one]) => one.test(question))?.[1] ?? otherwise
  }
}
const loopIn = (w: World): Record<string, unknown> => (w.store['loop:/repo'] as { value: Record<string, unknown> }).value
const findingsOf = (w: World): Found[] => (loopIn(w).findings as Found[] | undefined) ?? []
const answeredIn = (w: World): Kept[] => (w.store['offers:/repo'] as { answered?: Kept[] } | undefined)?.answered ?? []
const status = ($: Dollar): Promise<string> => devloop($, 'status')

/** A subagent's turn ends with this answer. */
const answer = ($: Dollar, agentId: string, text: string) =>
  $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: `t-${agentId}`, agentId, reason: 'answer' })

const FEATURES = [
  { id: 'rejects-bad-password', description: 'a wrong password is refused', check: 'npm test -- bad-password' },
  { id: 'accepts-good-password', description: 'a right password signs in', check: 'npm test -- good-password' },
]

/** A spec folder with nothing left to fill in. */
function specFiles(w: World, features: readonly object[] = FEATURES): void {
  w.files['/repo/specs/login/SPEC.md'] = '# login'
  w.files['/repo/specs/login/features.json'] = JSON.stringify(features)
}

const CHARGE = ['import x', 'export function charge(cents: number) {', '  return Math.floor(cents)', '}'].join('\n')

/** The first edit of a change, verified at its stop. */
async function firstEdit($: Dollar, w: World): Promise<void> {
  w.files['/repo/src/charge.ts'] = CHARGE
  await edit($, '/repo/src/charge.ts')
  change(w, 'src/charge.ts')
  expect(((await stop($)) as Stopped).block).toBeUndefined()
}

/** A review round that leaves one finding for a person: F1, a requirement the change does not meet. */
async function decisionWaiting($: Dollar, w: World): Promise<void> {
  await prompt($, 'add a reset link\nand lock the account after five tries')
  await firstEdit($, w)
  expect(await devloop($, 'review')).toMatch(/round 1 of 2 started/)
  await answer($, 'agent-1', 'F1 | high | REQUEST:3 | lock the account after five tries | no lockout anywhere | searched src/ for lock\nVERDICT: FAIL')
  expect(findingsOf(w)[0]?.route).toBe('decision')
}

/** Three refusals of one rule, as the ledger keeps them: a repeat /devloop learn lists. */
const REPEATS = Array.from({ length: 3 }, (_, i) => ({ at: 500 + i, kind: 'guard-deny', key: 'protected', detail: `REVIEW.md ${i}` }))

const TRIAL = {
  id: 'learn-1', group: 'refusal:protected', when: ['src/**'], pattern: 'console\\.log', why: 'use the logger', evalTask: 'evals/tasks/no-log.json', at: 1000,
  status: 'trial', hits: 3, last: 1000, seen: [], isTold: true, promotedAt: null, evidence: { label: 'guard-deny: protected', count: 3, sample: 'REVIEW.md' },
}
const PROPOSAL = {
  id: 'learn-2', group: 'refusal:protected', kind: 'instruction', globs: [], pattern: null, file: 'CLAUDE.md', text: 'Never edit REVIEW.md: ask the person.',
  why: 'it was refused three times', evalTask: 'evals/tasks/review-md.json', at: 1000, reason: null, evidence: { label: 'guard-deny: protected', count: 3, sample: 'REVIEW.md' },
}
const learned = (rules: readonly object[], proposals: readonly object[]): object => ({ shape: 'learning-1', next: 3, proposals, rules, asked: [], dropped: 0, runs: 1 })
const learnedIn = (w: World): { rules: { status: string }[]; proposals: { handedAt?: number }[] } => w.store['learning:/repo'] as never

/** The session's cost reaches a cap of one dollar a person set. */
async function capReached($: Dollar, w: World, usd = '1'): Promise<void> {
  w.answer = 'Set the cap'
  expect(await devloop($, `budget ${usd}`)).toMatch(/cap is now about/)
  w.cost = 2
}

const BUDGET = /^The session's cost cap of \$[\d.]+ is reached \(an estimate\)\. Raise it to \$[\d.]+\? The guards refuse work past the cap\.$/
const PROMOTE = /^Promote trial rule learn-1 to blocking/

describe('elicitation', () => {
  test('1: a person\'s approve starts the build turn by itself', async ($, on) => {
    const w = timed(on)
    await start($)
    specFiles(w)
    await devloop($, 'spec login')
    w.answer = 'Approve'
    const said = await run($, 'approve')
    expect(said.text).toMatch(/Spec "login" approved/)
    expect(await started(w, /^The person approved the spec "login"\. Build it one failing feature at a time/)).toHaveLength(1)
    expect(said.context ?? []).toEqual([])
  })

  test('2: every other command that hands the builder work starts its turn', async ($, on) => {
    const w = timed(on)
    w.store['ledger:/repo'] = REPEATS
    await start($)
    // findings resolve: the finding waits; the person leaves the dialog and settles it by command.
    w.answer = 'Not now'
    await decisionWaiting($, w)
    w.answer = 'Resolve'
    expect(await devloop($, 'findings resolve F1 not needed for now')).toMatch(/F1 is resolved: not needed for now/)
    expect(await started(w, /^The person settled F1 as decided: "not needed for now"\. They no longer block the change\./)).toHaveLength(1)
    // questions close
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_question', question: 'Which port?' })).result)).toMatch(/Recorded as Q1/)
    w.answer = 'Close it'
    expect(await devloop($, 'questions close Q1 8080')).toMatch(/Q1 is closed/)
    expect(await started(w, /^The person answered the open question Q1 \("Which port\?"\): 8080/)).toHaveLength(1)
    // allow
    w.answer = 'Allow once'
    expect(await devloop($, 'allow src/gen/**')).toMatch(/is exempt from the guards until the next turn ends/)
    expect(await started(w, /^The person exempted "src\/gen\/\*\*" from the edit guards until the next turn ends\./)).toHaveLength(1)
    // continue
    const more = await run($, 'continue 2')
    expect(more.text).toMatch(/2 more failed rounds allowed/)
    expect(await started(w, /^The person allowed 2 more failed rounds on this branch/)).toHaveLength(1)
    expect(more.context ?? []).toEqual([])
    // learn
    expect(await devloop($, 'learn')).toMatch(/Failures seen more than once/)
    expect(await started(w, /propose the cheapest durable fix/)).toHaveLength(1)
    // prune
    expect(await devloop($, 'prune')).toMatch(/What to weigh when pruning the harness/)
    expect(await started(w, /^The person is pruning the harness\./)).toHaveLength(1)
    // spec
    specFiles(w)
    expect(await devloop($, 'spec login')).toMatch(/Spec "login" (started|reopened)/)
    expect(await started(w, /^The person started the spec "login"\. Follow the devloop:spec skill/)).toHaveLength(1)
  })

  test('3: a command typed mid-turn, by an agent, or declined starts no turn and keeps its context', async ($, on) => {
    const w = timed(on)
    w.store['ledger:/repo'] = REPEATS
    await start($)
    // With no turn running, a person's command starts one.
    w.answer = 'Allow once'
    expect(await devloop($, 'allow src/a/**')).toMatch(/until the next turn ends/)
    expect(await started(w, /^The person exempted "src\/a\/\*\*"/)).toHaveLength(1)
    // While a turn runs, it does not: the context is attached, as before.
    await $.turn.start({ turnId: 'busy' } as never)
    const during = await run($, 'allow src/b/**')
    expect(during.text).toMatch(/until this turn ends/)
    expect((during.context ?? []).join('\n')).toMatch(/The person exempted "src\/b\/\*\*" from the edit guards until this turn ends\./)
    expect(await started(w, /src\/b\//)).toEqual([])
    await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 'busy', reason: 'answer' } as never)
    // A command that did not come from a person starts nothing.
    const agents = await run($, 'learn', AGENT)
    expect((agents.context ?? []).join('\n')).toMatch(/propose the cheapest durable fix/)
    expect(await started(w, /propose the cheapest durable fix/)).toEqual([])
    // A confirmation the person declined decides nothing and starts nothing.
    w.answer = 'No'
    expect(await devloop($, 'allow src/c/**')).toMatch(/No exemption granted/)
    expect(await started(w, /src\/c\//)).toEqual([])
  })

  test('3 off: with elicitation.start off no turn is started, and an offer\'s turn text is appended', async ($, on) => {
    expect(parseConfig('{}').cfg.elicitation).toEqual({ start: 'on', offers: 'on' })
    expect(parseConfig('{"elicitation":{"start":"off"}}').cfg.elicitation).toEqual({ start: 'off', offers: 'on' })
    const wrong = parseConfig('{"elicitation":"yes"}')
    expect(wrong.cfg.elicitation).toEqual({ start: 'off', offers: 'off' })
    expect(wrong.errors).toContain('elicitation: expected { "start": "on" | "off", "offers": "on" | "off" }; using "off"')
    const w = timed(on, { ...CONFIG, elicitation: { start: 'off', offers: 'on' } })
    await start($)
    expect(await status($)).not.toMatch(/devloop\.json: elicitation/)
    specFiles(w)
    await devloop($, 'spec login')
    w.answer = 'Approve'
    const said = await run($, 'approve')
    expect(said.text).toMatch(/Spec "login" approved/)
    expect((said.context ?? []).join('\n')).toMatch(/^The person approved the spec "login"\./)
    expect(await started(w, /The person approved the spec/)).toEqual([])
    // An offer still asks; its turn text is added to the session and starts no turn.
    await capReached($, w)
    await prompt($, 'go on')
    w.answer = 'Raise the cap'
    await stop($)
    expect(asked(w, BUDGET)).toHaveLength(1)
    expect(w.appended.some(one => /^The person raised this session's cost cap to about \$2\.00\./.test(one))).toBe(true)
    expect(await started(w, /raised this session's cost cap/)).toEqual([])
  })

  test('4: a finished spec is offered for approval once per spec text, and Approve hands the build over', async ($, on) => {
    const w = timed(on)
    await start($)
    specFiles(w)
    await devloop($, 'spec login')
    const question = /^Approve the spec "login" as written\?/
    w.answer = 'Not yet'
    await prompt($, 'the spec is written')
    expect(asked(w, question)).toHaveLength(1)
    expect(w.toasts.some(one => /the spec "login" looks ready; running its checks before asking you to approve/.test(one))).toBe(true)
    expect(loopIn(w).phase).toBe('spec')
    // The same spec text is not offered again.
    await prompt($, 'anything else?')
    expect(asked(w, question)).toHaveLength(1)
    // A changed spec is a new event.
    specFiles(w, [...FEATURES, { id: 'locks-after-five', description: 'five wrong passwords lock the account', check: 'npm test -- lock' }])
    w.answer = 'Approve'
    await prompt($, 'one more feature')
    expect(asked(w, question)).toHaveLength(2)
    expect(loopIn(w).phase).toBe('build')
    expect(lastContext(w)).toMatch(/The person approved the spec "login"\. Build it one failing feature at a time/)
  })

  test('5: a spec the builder proposes is opened on the person\'s yes', async ($, on) => {
    const w = timed(on)
    await start($)
    await prompt($, 'add single sign-on')
    const said = String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'spec', reason: 'sso: it touches login, sessions and the user table' })).result)
    expect(said).toMatch(/^Proposed: the person is asked whether to open a spec named "sso"\./)
    const question = /^The builder proposes a spec before this work: it touches login, sessions and the user table\. Open a spec named "sso"\?/
    w.answer = 'Open the spec'
    await stop($)
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Open the spec', 'Not now'])
    expect(loopIn(w)).toMatchObject({ phase: 'spec', spec: 'sso' })
    expect(await started(w, /^The person started the spec "sso"\. Follow the devloop:spec skill/)).toHaveLength(1)
  })

  test('6: findings that wait on a person are offered, and accepting them tells the builder', async ($, on) => {
    const w = timed(on)
    await start($)
    w.answer = 'Accept as they are'
    await decisionWaiting($, w)
    const question = /^F1 awaits your decision before this change ships:\n {2}F1 REQUEST:3 /
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Not now', 'Accept as they are'])
    expect(findingsOf(w)[0]?.status).toBe('resolved')
    expect(await status($)).not.toMatch(/awaits a person's decision/)
    expect(await started(w, /^The person settled F1 as decided: "accepted as it is"\. They no longer block the change\./)).toHaveLength(1)
  })

  test('7: a trial rule is offered for promotion and waiting proposals to be handed to the builder', async ($, on) => {
    const w = timed(on)
    w.store['learning:/repo'] = learned([TRIAL], [PROPOSAL])
    await start($)
    expect(await devloop($, 'rules')).toMatch(/Trial rules \(1;[\s\S]*Waiting proposals \(1;/)
    const proposals = /^devloop's proposer suggests 1 change from failures that repeated:\n {2}learn-2 \| instruction \| CLAUDE\.md \| Never edit REVIEW\.md: ask the person\.\nHand them to the builder to apply\?/
    answering(w, [[PROMOTE, 'Promote it'], [proposals, 'Hand them to the builder']])
    // Nobody has approved the proposal yet: its text is in no turn.
    expect([...w.submitted, ...w.appended, ...w.contexts.flat()].join('\n')).not.toMatch(/Never edit REVIEW\.md/)
    await prompt($, 'what next?')
    expect(asked(w, PROMOTE)).toHaveLength(1)
    expect(learnedIn(w).rules[0]?.status).toBe('promoted')
    expect(asked(w, proposals)).toHaveLength(1)
    expect(optionsOf(w, proposals)).toEqual(['Not now', 'Hand them to the builder'])
    expect(w.questions.findIndex(one => PROMOTE.test(one))).toBeLessThan(w.questions.findIndex(one => proposals.test(one)))
    expect(lastContext(w)).toMatch(/The person approved these proposals from devloop's proposer, each shown to them in full\. Apply each as written and nothing else:\nlearn-2 \| instruction \| CLAUDE\.md \| Never edit REVIEW\.md: ask the person\./)
    expect(typeof learnedIn(w).proposals[0]?.handedAt).toBe('number')
  })

  test('8: after the stop gate could not run, the person is offered the checks, and they run', async ($, on) => {
    const w = world(on)
    await start($)
    change(w, 'src/a.ts')
    w.isClockBroken = true
    expect(((await stop($)) as Stopped).block).toBeUndefined()
    w.isClockBroken = false
    expect(await status($)).toMatch(/\[ \] Verification: the harness could not verify/)
    const question = /^The stop gate could not run \(.+\), so this change is not verified\. Run the checks now\?$/
    w.answer = 'Run the checks'
    await prompt($, 'carry on')
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Run the checks', 'Not now'])
    expect(w.toasts.some(one => /^devloop: Verification passed/.test(one))).toBe(true)
    expect(await status($)).toMatch(/\[x\] Verification: /)
  })

  test('9: at the cost cap the person is offered twice the cap, and the builder is told to carry on', async ($, on) => {
    const w = timed(on)
    await start($)
    await capReached($, w)
    await prompt($, 'go on')
    w.answer = 'Raise the cap'
    await stop($)
    expect(w.toasts.some(one => /cost cap of \$1\.00 is reached/.test(one))).toBe(true)
    const question = /^The session's cost cap of \$1\.00 is reached \(an estimate\)\. Raise it to \$2\.00\? The guards refuse work past the cap\.$/
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Not now', 'Raise the cap'])
    expect(loopIn(w)).toMatchObject({ budgetUsd: 2, isOverBudget: false })
    expect(await started(w, /^The person raised this session's cost cap to about \$2\.00\. Carry on with what the cap stopped/)).toHaveLength(1)
  })

  test('10 limit: at the loop limit the person is offered more rounds, and the builder is told', async ($, on) => {
    const w = timed(on, { ...CONFIG, maxFixRounds: 10, loop: { failedRounds: 2 } })
    w.exits['npm test'] = 1
    await start($)
    await prompt($, 'fix the login')
    const failing = async (file: string): Promise<Stopped> => {
      change(w, file)

      return (await stop($)) as Stopped
    }
    expect((await failing('src/a.ts')).block).toMatch(/fix round 1/)
    expect((await failing('src/b.ts')).block).toMatch(/fix round 2/)
    expect(asked(w, /loop limit/)).toEqual([])
    w.answer = 'Allow 2 more'
    const at = await failing('src/c.ts')
    expect(at.block).toBeUndefined()
    expect(at.additionalContext?.join('\n')).toMatch(/Loop limit: 2 failed rounds on this branch without a person/)
    const question = /^The loop limit is reached: 2 failed rounds on feature without a person\. Allow 2 more\?$/
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Not now', 'Allow 2 more'])
    expect(await started(w, /^The person allowed 2 more failed rounds on this branch/)).toHaveLength(1)
  })

  test('10 review: with autoReview off a verified change is offered a review round', async ($, on) => {
    const w = timed(on, { ...CONFIG, autoReview: false })
    await start($)
    await prompt($, 'add a reset link')
    const question = /^This change is verified but not reviewed on this tree, and "autoReview" is off\. Start a review round\?$/
    w.answer = 'Not now'
    await firstEdit($, w)
    expect(await status($)).toMatch(/\[ \] Independent review: not run: \/devloop review/)
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Start the review', 'Not now'])
    expect(w.spawned).toEqual([])
    // The tree moves: a new event, and this time the person says yes.
    change(w, 'src/other.ts')
    await prompt($, 'and the other file')
    w.answer = 'Start the review'
    expect(((await stop($)) as Stopped).block).toBeUndefined()
    expect(asked(w, question)).toHaveLength(2)
    expect(w.spawned.length).toBe(1)
    expect(w.toasts.some(one => /^devloop: Review round 1 of 2 started/.test(one))).toBe(true)
  })

  test('11: when the watched pull request is merged the person is offered to close the change', async ($, on) => {
    const w = timed(on)
    await start($)
    await prompt($, 'add a reset link')
    await firstEdit($, w)
    w.store['followups:/repo'] = {
      watches: [{
        n: 1, pr: 7, url: 'https://github.com/acme/app/pull/7', branch: 'feature', head: 'h1', startedAt: 1000, until: 9_000_000, status: 'ended', ended: 'merged', endedAt: 2000,
        told: { failing: [], green: true, reviews: [], comments: [], isBaselined: true },
      }],
      polls: 3,
    }
    expect(await devloop($, 'followups')).toMatch(/#7 \(feature\) ended \(merged\)/)
    const question = /^Pull request #7 is merged\. Close the change\?$/
    answering(w, [[question, 'Close the change'], [/gate is not green/, 'Close anyway'], [/What did you read of this change/, 'The diff']])
    await prompt($, 'it is merged')
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Close the change', 'Not now'])
    expect(await devloop($, 'metrics')).toMatch(/changes closed: 1 /)
  })

  test('12: after the model changed the person is offered the evals, once per change of model', async ($, on) => {
    const w = timed(on)
    w.store['model:/repo'] = 'model-old'
    w.files['/repo/evals/tasks/t1.json'] = '{}'
    await start($)
    expect(w.toasts.some(one => /the model changed \(model-old to model-a\)/.test(one))).toBe(true)
    const question = /^The model changed \(model-old to model-a\)\. Run the eval suite now, so what the old model needed can be pruned\?$/
    w.answer = 'Not now'
    await prompt($, 'go on')
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Run the evals', 'Not now'])
    await prompt($, 'and again')
    expect(asked(w, question)).toHaveLength(1)
    // The model changes again: a new event, and a yes settles it too.
    w.store['model:/repo'] = 'model-older'
    await start($)
    w.answer = 'Run the evals'
    await prompt($, 'go on')
    expect(asked(w, /^The model changed \(model-older to model-a\)\./)).toHaveLength(1)
    expect(answeredIn(w).filter(one => one.kind === 'eval').map(one => [one.key, one.answer])).toEqual([['model-old>model-a', 'no'], ['model-older>model-a', 'yes']])
  })

  test('13: approved tests the build changed are accepted by a person, in a dialog or by command, until they change again', async ($, on) => {
    const w = timed(on)
    w.testHashes = { 'src/a.test.ts': 'h1', 'src/b.test.ts': 'h2' }
    await start($)
    await approved($, w)
    const label = 'Tests unchanged since approval'
    const unmet = new RegExp(`\\[ \\] ${label}: changed since approval: src/a\\.test\\.ts`)
    const met = new RegExp(`\\[x\\] ${label}: no approved test changed; accepted by a person after the change: src/a\\.test\\.ts`)
    change(w, 'src/a.ts')
    w.testHashes = { 'src/a.test.ts': 'h1-moved', 'src/b.test.ts': 'h2' }
    change(w, 'src/a.test.ts')
    expect(await status($)).toMatch(unmet)
    const question = /^The build changed 1 test file you approved: src\/a\.test\.ts\. Accept what changed\? Read the test diff first\.$/
    w.answer = 'Accept the changes'
    await prompt($, 'the build is done')
    expect(asked(w, question)).toHaveLength(1)
    expect(optionsOf(w, question)).toEqual(['Not now', 'Accept the changes'])
    expect(await status($)).toMatch(met)
    // The file changes again: what was accepted is no longer what is there.
    w.testHashes = { 'src/a.test.ts': 'h1-again', 'src/b.test.ts': 'h2' }
    change(w, 'src/c.ts')
    expect(await status($)).toMatch(unmet)
    // The typed command accepts it too, and only for a person.
    expect(await devloop($, 'tests accept', AGENT)).toBe('Changed tests are accepted by a person, from the prompt.')
    expect(await status($)).toMatch(unmet)
    w.answer = 'Accept the changes'
    expect(await devloop($, 'tests accept')).toMatch(/^Accepted: src\/a\.test\.ts\. The row "Tests unchanged since approval" counts them while they stay as they are\.$/)
    expect(await status($)).toMatch(met)
    expect(await devloop($, 'tests accept')).toBe('No approved test file has changed.')
  })

  test('14: an offer is asked once per event, a new event is asked again, and offers due together are asked in order', async ($, on) => {
    const w = timed(on)
    await start($)
    await prompt($, 'go on')
    await capReached($, w)
    w.store['learning:/repo'] = learned([TRIAL], [])
    w.answer = 'Not now'
    await stop($)
    // Both were due at this stop: the cap first, then the rule.
    expect(asked(w, BUDGET)).toHaveLength(1)
    expect(asked(w, PROMOTE)).toHaveLength(1)
    expect(w.questions.findIndex(one => BUDGET.test(one))).toBeLessThan(w.questions.findIndex(one => PROMOTE.test(one)))
    expect(loopIn(w).isOverBudget).toBe(true)
    expect(learnedIn(w).rules[0]?.status).toBe('trial')
    // Neither is asked again for the same event.
    await prompt($, 'go on')
    await stop($)
    expect(asked(w, BUDGET)).toHaveLength(1)
    expect(asked(w, PROMOTE)).toHaveLength(1)
    // A new cap reached is a new event.
    await capReached($, w, '1.5')
    w.answer = 'Not now'
    await prompt($, 'go on')
    await stop($)
    expect(asked(w, BUDGET)).toHaveLength(2)
    expect(asked(w, PROMOTE)).toHaveLength(1)
    expect(answeredIn(w).map(one => [one.kind, one.key, one.answer])).toEqual([['budget', '1.00', 'no'], ['promote', 'learn-1', 'no'], ['budget', '1.50', 'no']])
  })

  test('15: no offer at a stop the gate blocks or at a subagent\'s turn end; the next free stop asks', async ($, on) => {
    const w = timed(on)
    await start($)
    await capReached($, w)
    await prompt($, 'go on')
    w.answer = 'Not now'
    // The checks fail: the gate hands the turn back, and nothing is asked.
    w.exits['npm test'] = 1
    change(w, 'src/a.ts')
    expect(((await stop($)) as Stopped).block).toMatch(/fix round 1/)
    expect(w.toasts.some(one => /cost cap of \$1\.00 is reached \(an estimate\)\. \/devloop budget <usd> raises it\./.test(one))).toBe(true)
    expect(asked(w, BUDGET)).toEqual([])
    // A subagent's turn ends: nothing is asked.
    await answer($, 'agent-9', 'done')
    expect(asked(w, BUDGET)).toEqual([])
    // The checks pass and the turn ends: now the person is asked.
    w.exits['npm test'] = 0
    change(w, 'src/b.ts')
    expect(((await stop($)) as Stopped).block).toBeUndefined()
    expect(asked(w, BUDGET)).toHaveLength(1)
  })

  test('15 off: with elicitation.offers off nothing is offered and each message still names its command', async ($, on) => {
    expect(parseConfig('{"elicitation":{"offers":"off"}}').cfg.elicitation).toEqual({ start: 'on', offers: 'off' })
    const w = timed(on, { ...CONFIG, elicitation: { start: 'on', offers: 'off' } })
    await start($)
    expect(await status($)).not.toMatch(/devloop\.json: elicitation/)
    await capReached($, w)
    await prompt($, 'go on')
    w.answer = 'Raise the cap'
    await stop($)
    expect(w.toasts.some(one => /cost cap of \$1\.00 is reached \(an estimate\)\. \/devloop budget <usd> raises it\./.test(one))).toBe(true)
    expect(asked(w, BUDGET)).toEqual([])
    expect(loopIn(w).isOverBudget).toBe(true)
    // The builder's proposal of a spec is answered as before.
    const said = String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'spec', reason: 'sso: it touches login' })).result)
    expect(said).toBe('Spec mode starts when a person runs /devloop spec <name>: suggest that to them instead.')
    // The other half is still on: a person's command starts its turn.
    w.answer = 'Allow once'
    expect(await devloop($, 'allow src/a/**')).toMatch(/until the next turn ends/)
    expect(await started(w, /^The person exempted "src\/a\/\*\*"/)).toHaveLength(1)
  })
})
