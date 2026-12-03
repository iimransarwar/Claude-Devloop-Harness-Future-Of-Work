// One click each (0.17.0): the Tests tab shows a running check working (what
// it has printed so far), a person's Run checks runs every check again, and a
// person's Review starts a fresh review once the rounds are spent.

import { describe, expect, mock, test } from 'claude-code/testing'

import { whenSettled } from '../hooks/background'
import { DEFAULTS } from '../hooks/config'
import { FRESH } from '../hooks/fresh'
import { progressAfter, progressText, shownOf, startReading } from '../hooks/progress'
import { since, testsDetail } from '../hooks/statusbar'
import type { Config } from '../hooks/config'
import type { Loop } from '../types'
import { change, CONFIG, devloop, edit, start, stop, until, world } from './world'
import type { Dollar, World } from './world'

const SLOW = 'bash tests/run-all.sh'
const BG = { ...CONFIG, autoReview: false, verify: ['npm test', { run: SLOW, background: true }] }
const PANE_PROPS = { title: 'Dev loop', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {}, id: 'devloop', plugin: 'devloop' }
const loopIn = (w: World): Loop => (w.store['loop:/repo'] as { value: Loop }).value
const stopOn = async ($: Dollar, w: World, file = 'src/a.ts') => { w.files[`/repo/${file}`] = 'export const a = 1'; change(w, file); return stop($) }
/** The pane, mounted once on its Tests tab: each call reads the tab as it is drawn now. */
const testsTab = async ($: Dollar): Promise<() => Promise<string>> => {
  const ui = await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'Pane', requestId: 'devloop', props: PANE_PROPS } as never)
  await ui.press({ key: 'tab-tests' })

  return async () => (await ui.findAll({ type: 'Text' })).map(one => JSON.stringify(one)).join('\n')
}
const read = (...pieces: string[]) => pieces.reduce(progressAfter, startReading())

describe('what a running check has printed so far', () => {
  test('counts the tests its runner marked, names the failing ones, and keeps the last five; a line split across pieces is one line', () => {
    let p = read('(pass) a [1.0ms]\n(pass) b\nok   c\n(fa')
    expect(shownOf(p)).toMatchObject({ lines: 3, passed: 3, failed: 0, tail: ['(pass) a [1.0ms]', '(pass) b', 'ok   c', '(fa'] })
    p = progressAfter(p, 'il) d [2ms]\nFAIL e: expected 1\nnot ok 7 - f\n✓ g\nrunning h')
    expect(shownOf(p)).toMatchObject({ lines: 7, passed: 4, failed: 3, failing: ['d', 'e: expected 1', 'f'] })
    expect(p.tail).toEqual(['(fail) d [2ms]', 'FAIL e: expected 1', 'not ok 7 - f', '✓ g', 'running h'])
  })

  test('a summary is no test: counts, go\'s package lines, prose, and a runner naming a failure twice count nothing more', () => {
    const p = read([
      '=== RUN   TestA', '--- PASS: TestA (0.00s)', 'PASS', 'ok  \texample.com/pkg\t0.012s', 'FAIL\texample.com/other\t0.020s',
      'PASS: 12', 'FAIL: 0', 'ok, starting the server', 'FAILED to connect, retrying',
      'tests/x.py::test_a FAILED [ 50%]', 'FAILED tests/x.py::test_a - AssertionError', '(fail) b [1ms]', '(fail) b [1ms]', '',
    ].join('\n'))
    expect(shownOf(p)).toMatchObject({ passed: 1, failed: 2, failing: ['tests/x.py::test_a', 'b'] })
  })

  test('colour codes split across pieces, carriage-return redraws and tabs read as the line shows; a long line counts for nothing, even in pieces', () => {
    const p = read('\u001b[3', '2m(pass)\u001b[0m a‮\nloading 10%\rloading 90%\n', `(fail) ${'x'.repeat(1500)}`, `${'y'.repeat(1500)}\n`, `${'z'.repeat(2500)} (fail) w\n(fail) late\n`)
    expect(shownOf(p)).toMatchObject({ passed: 1, failed: 1, failing: ['late'] })
    expect(p.tail[0]).toBe('(pass) a')
    expect(p.tail[1]).toBe('loading 90%')
    expect(p.tail.every(line => line.length <= 160)).toBe(true)
  })

  test('the wording: nothing marked yet, or the counts, the first failing ones of how many, and the latest lines as quoted', () => {
    expect(progressText(shownOf(read('compiling\n')))[0]?.text).toBe('    1 line printed so far, no test marked passed or failed yet')
    const text = progressText(shownOf(read(['(fail) a', '(fail) b', '(fail) c', '(fail) d', '(pass) e', ''].join('\n')))).map(one => one.text)
    expect(text.slice(0, 2)).toEqual(['    So far: 1 passed, 4 failed (as its output marked them) · 5 lines printed', '    Failing so far (quoted from its output), the first 3 of 4:'])
    expect(text).toContain('    Latest output (quoted):')
    expect([since(12_000), since(185_000), since(3_840_000)]).toEqual(['12s', '3m 05s', '1h 04m'])
  })
})

describe('the Tests tab shows a check working', () => {
  test('a background check: nothing printed yet, then what it printed and when, then its result; its progress goes when it ends', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    const tab = await testsTab($)
    expect(await tab()).toMatch(/Running, nothing printed yet: a quiet runner prints only when it ends/)
    w.now += 2000; w.spawns[0]?.write('(pass) one\n(fail) two [3ms]\nstill going')
    await whenSettled()
    const shown = await tab()
    expect(shown).toMatch(/So far: 1 passed, 1 failed \(as its output marked them\) · 2 lines printed · last printed 0s ago/)
    expect(shown).toMatch(/- two/)
    expect(shown).toMatch(/still going/)
    w.now += 60_000; w.spawns[0]?.finish(1, '(pass) one\n(fail) two [3ms]'); await whenSettled()
    const after = await tab()
    expect(after).not.toMatch(/So far:/)
    expect(after).toMatch(/run-all\.sh \(background\): fail/)
  })

  test('a run that went quiet: the timer\'s tick writes what it printed last, and its times move on', async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    const w = world(on, BG, { isClockMocked: true }); await start($); await stopOn($, w)
    await clock.advance(1_500)
    w.spawns[0]?.write('$ bun test\n')
    await clock.advance(500)
    w.spawns[0]?.write('(pass) a\n(fail) b\n(fail) c\n')
    await whenSettled()
    await clock.advance(5_000)
    const tab = await testsTab($)
    expect(await tab()).toMatch(/So far: 1 passed, 2 failed .* · last printed [45]s ago/)
    await clock.advance(60_000)
    expect(await tab()).toMatch(/started 1m 0[67]s ago/)
  })

  test('a run cancelled by a stop on a newer tree: the tab shows the new run, not what the old one printed', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    w.now += 2000; w.spawns[0]?.write('(fail) old\n'); await whenSettled()
    const tab = await testsTab($)
    expect(await tab()).toMatch(/- old/)
    w.now += 5000; await stopOn($, w, 'src/b.ts'); await whenSettled()
    expect(w.spawns[0]?.isKilled).toBe(true)
    const shown = await tab()
    expect(shown).not.toMatch(/- old/)
    expect(shown).toMatch(/Running, nothing printed yet/)
  })

  test('a foreground check shows "running now" while its marker stands for a run going now, never past its time limit or a later end', () => {
    const cfg: Config = { ...DEFAULTS, verify: [{ run: 'npm test', profile: 'full', when: null }] }
    const loop = { ...FRESH, tree: 't1', changed: ['src/a.ts'] } as Loop
    const marker = { lines: 0, passed: 0, failed: 0, failing: [], tail: [], startedAt: 1_000_000 }
    expect(testsDetail(loop, cfg, 1_005_000, { 'npm test': marker })[0]?.text).toMatch(/^… npm test: running now · since \d\d:\d\d:\d\d \(its output shows when it ends\)$/)
    expect(testsDetail(loop, cfg, 1_000_000 + DEFAULTS.verifyTimeoutSec * 1000 + 61_000, { 'npm test': marker })[0]?.text).not.toMatch(/running now/)
    const ended = { ...loop, verify: { ...loop.verify, runs: { 'npm test': { tree: 't1', outcome: 'pass', at: 1_002_000, durationMs: 2000, lines: '', isOlderTree: false, saved: null } } } } as Loop
    expect(testsDetail(ended, cfg, 1_005_000, { 'npm test': marker })[0]?.text).not.toMatch(/running now/)
  })
})

describe('Run checks, one click: every check again', () => {
  test('from a person: foreground checks run again where they passed, then a passed background check starts again; a running one is left to finish', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    w.now += 60_000; w.spawns[0]?.finish(0, '(pass) all'); await whenSettled()
    expect(loopIn(w).verify.passedOn[SLOW]).toBe(loopIn(w).tree)
    const ran = w.ran.filter(one => one === 'npm test').length
    expect(await devloop($, 'verify')).toContain(`Running again in the background (the Tests tab shows each as it runs): ${SLOW}`)
    expect(w.spawns.length).toBe(2)
    expect(w.ran.filter(one => one === 'npm test').length).toBe(ran + 1)
    // Clicked again while it runs: asked; let it finish (any answer but yes), it is not started twice.
    expect(await devloop($, 'verify')).toContain(`Already running in the background on this code, left to finish: ${SLOW}`)
    expect(w.questions.at(-1)).toMatch(new RegExp(`^Still running in the background on this code: ${SLOW} \\(started \\d+s ago\\)\\. Stop it and start again, or let it finish\\?$`))
    expect(w.spawns.length).toBe(2)
    // Start again: the running one is ended and a new one starts.
    w.answer = 'Start again'
    expect(await devloop($, 'verify')).toContain(`Running again in the background (the Tests tab shows each as it runs): ${SLOW}`)
    expect(w.spawns[1]?.isKilled).toBe(true)
    expect(w.spawns.length).toBe(3)
  })

  test('a person\'s run where a foreground check fails starts no background check, as at a stop', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    w.now += 60_000; w.spawns[0]?.finish(0, '(pass) all'); await whenSettled()
    w.exits['npm test'] = 1
    expect(await devloop($, 'verify')).toContain('The background checks were not started: they start once the checks above pass, as at a stop.')
    expect(w.spawns.length).toBe(1)
    // The foreground check passed on this tree before and failed now: its pass there no longer stands.
    expect(loopIn(w).verify.passedOn['npm test']).toBeUndefined()
  })

  test('a background check that passed and fails on the person\'s run on the same code is failing, counts no round, and wakes no turn', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    w.now += 60_000; w.spawns[0]?.finish(0, '(pass) all'); await whenSettled()
    const failed = loopIn(w).limit.failed
    const woken = w.submitted.length
    await devloop($, 'verify')
    w.now += 60_000; w.spawns[1]?.finish(1, '(fail) timing'); await whenSettled()
    expect(loopIn(w).verify.passedOn[SLOW]).toBeUndefined()
    expect(loopIn(w).limit.failed).toBe(failed)
    expect(w.submitted.length).toBe(woken)
    expect(await devloop($, 'status')).toMatch(/\[ \] Verification: failing/)
  })

  test('the agent\'s /devloop verify still runs only what has no pass on this code, and starts no background check', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    w.now += 60_000; w.spawns[0]?.finish(0, '(pass) all'); await whenSettled()
    const ran = w.ran.filter(one => one === 'npm test').length
    expect(await devloop($, 'verify', { kind: 'sdk' })).not.toContain('Running again')
    expect(w.spawns.length).toBe(1)
    expect(w.ran.filter(one => one === 'npm test').length).toBe(ran)
  })

  test('the Run checks button ends its press at once: the open pane shows the check running, a second press starts nothing, and the answer is logged when it ends', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    w.now += 60_000; w.spawns[0]?.finish(0, '(pass) all'); await whenSettled()
    const ran = w.ran.filter(one => one === 'npm test').length
    let release = (): void => undefined
    w.held['npm test'] = new Promise<void>(resolve => { release = resolve })
    const ui = await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'Pane', requestId: 'devloop', props: PANE_PROPS } as never)
    await ui.press({ key: 'tab-tests' })
    const tab = async () => (await ui.findAll({ type: 'Text' })).map(one => JSON.stringify(one)).join('\n')
    const shows = async (text: string, isShown = true) => until(async () => (await tab()).includes(text) === isShown, tab)
    const logged = (text: string) => w.logs.some(line => line.includes(text))
    w.logs.length = 0
    await ui.press({ key: 'tests-verify' })
    // The press has ended while npm test still runs: the pane is drawn again with it running.
    expect(await shows('npm test: running now')).toBe(true)
    expect(w.ran.filter(one => one === 'npm test').length).toBe(ran + 1)
    await ui.press({ key: 'tests-verify' })
    expect(w.toasts.at(-1)).toBe('devloop: /devloop verify is still running from your last press.')
    release()
    expect(await until(() => logged(`Running again in the background (the Tests tab shows each as it runs): ${SLOW}`), tab)).toBe(true)
    expect(w.ran.filter(one => one === 'npm test').length).toBe(ran + 1)
    expect(await shows('npm test: running now', false)).toBe(true)
  })
})

describe('Review, one click: a fresh review once the rounds are spent or the review stalled', () => {
  const answer = ($: Dollar, agentId: string, text: string) => $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: `t-${agentId}`, agentId, reason: 'answer' })
  const F_HIGH = 'F1 | high | src/a.ts:1 | export const a = 1 | rounds down | a test with 0.5'
  /** The builder edits a file and stops. */
  const fix = async ($: Dollar, w: World, file: string) => { w.files[`/repo/${file}`] = 'export const a = 1'; await edit($, `/repo/${file}`); change(w, file); await stop($) }
  /** A change whose rounds all failed on the same finding: two rounds spend the default cap; with a higher cap, the third stalls it. */
  const stopped = async ($: Dollar, w: World, rounds: number) => {
    await start($); await fix($, w, 'src/a.ts')
    expect(await devloop($, 'review')).toMatch(/round 1 of \d started/)
    for (let round = 1; round <= rounds; round += 1) {
      await answer($, w.spawned.at(-1)?.agentId ?? '', `${F_HIGH}\nVERDICT: FAIL`)
      if (round < rounds) {
        // The stop after the fix re-reviews it by itself.
        await fix($, w, `src/try-${round}.ts`)
        expect(loopIn(w).review.round).toBe(round + 1)
      }
    }
    expect(loopIn(w).review.status).not.toBe('running')
  }

  test('rounds spent: a person is asked; on no the cap is said; on yes round 1 of a new cycle starts, which carries the open finding', async ($, on) => {
    const w = world(on); await stopped($, w, 2)
    w.answer = 'Leave it'
    expect(await devloop($, 'review')).toBe('The review cap of 2 rounds is spent. This change needs a person to read it; /devloop done closes it when they have.')
    expect(w.questions.at(-1)).toMatch(/^This change's review has stopped: its 2 rounds are spent\. Start a fresh review of the change as it stands\?/)
    const before = w.spawned.length
    w.answer = 'Start a fresh review'
    expect(await devloop($, 'review')).toMatch(/^Review round 1 of 2 started in a fresh context/)
    expect(w.spawned.length).toBe(before + 1)
    expect(loopIn(w).review.cycle.ended).toBeNull()
    expect(loopIn(w).review.restartedRounds).toBe(2)
    // The fresh round re-checks the open finding, and its summary names it as fixed once the round settles it.
    expect(w.spawned.at(-1)?.prompt ?? '').toMatch(/Open findings to re-check[\s\S]*F1 \| high \| src\/a.ts:1/)
    await answer($, w.spawned.at(-1)?.agentId ?? '', 'F1 | resolved\nVERDICT: PASS')
    expect(loopIn(w).review.cycle.summary).toMatch(/^Review done: passed in round 1 of 2\.\nFixed: F1 /)
  })

  test('stalled: the same question, naming why, and on yes a fresh cycle', async ($, on) => {
    const w = world(on, { ...CONFIG, maxReviewRounds: 5 }); await stopped($, w, 3)
    expect(loopIn(w).review.isStalled).toBe(true)
    w.answer = 'Start a fresh review'
    expect(await devloop($, 'review')).toMatch(/^Review round 1 of 5 started/)
    expect(w.questions.at(-1)).toMatch(/^This change's review has stopped: two rounds in a row closed no finding\./)
    expect(loopIn(w).review.isStalled).toBe(false)
  })

  test('the agent is never asked and starts nothing', async ($, on) => {
    const w = world(on); await stopped($, w, 2)
    const asked = w.questions.length
    const before = w.spawned.length
    w.answer = 'Start a fresh review'
    expect(await devloop($, 'review', { kind: 'sdk' })).toMatch(/^The review cap of 2 rounds is spent/)
    expect(w.questions.length).toBe(asked)
    expect(w.spawned.length).toBe(before)
  })
})
