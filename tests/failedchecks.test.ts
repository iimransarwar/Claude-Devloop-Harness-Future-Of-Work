// A failed check names its failing tests, a person re-runs a failed background
// check on unchanged code, and the bar counts what failed (0.16.0; Fable's
// review of the plan: A, B and D, no automatic retry).

import { describe, expect, test } from 'claude-code/testing'

import { whenSettled } from '../hooks/background'
import { failedTestsIn } from '../hooks/failures'
import type { Loop } from '../types'
import { change, CONFIG, devloop, start, stop, world } from './world'
import type { Dollar, World } from './world'

const SLOW = 'bash tests/run-all.sh'
const BG = { ...CONFIG, autoReview: false, verify: ['npm test', { run: SLOW, background: true }] }
const loopIn = (w: World): Loop => (w.store['loop:/repo'] as { value: Loop }).value
const stopOn = async ($: Dollar, w: World) => { w.files['/repo/src/a.ts'] = 'export const a = 1'; change(w, 'src/a.ts'); return stop($) }
const finish = async (w: World, n: number, code: number, output: string) => { w.now += 60_000; w.spawns[n]?.finish(code, output); await whenSettled() }

const REPORT = '@@devloop-report ./app/build/test-results/testFullDebugUnitTest/TEST-x.xml\n<testsuite><testcase name="applyStops" classname="com.wize.CategoryUpdateTest"><failure message="java.lang.AssertionError: expected true">java.lang.AssertionError\n\tat com.wize.CategoryUpdateTest.applyStops(CategoryUpdateTest.kt:330)</failure></testcase></testsuite>\n'

describe('A: a failed check names its failing tests, quoted', () => {
  test('from its own output: the record, the woken agent, the toast and the gate row carry it', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    await finish(w, 0, 1, 'CategoryUpdateTest > applyStops FAILED\n    java.lang.AssertionError at CategoryUpdateTest.kt:330\n\n4484 tests completed, 1 failed')
    expect(loopIn(w).verify.runs[SLOW]?.failures).toEqual({ from: 'output', tests: ['CategoryUpdateTest > applyStops: java.lang.AssertionError at CategoryUpdateTest.kt:330'] })
    expect(w.submitted.at(-1)).toContain('Failing tests (quoted from its output):\n- CategoryUpdateTest > applyStops: java.lang.AssertionError at CategoryUpdateTest.kt:330')
    expect(w.toasts.at(-1)).toContain(', first failing test (quoted): "CategoryUpdateTest > applyStops')
    expect(await devloop($, 'status')).toContain('first failing test (quoted): "CategoryUpdateTest > applyStops')
  })

  test('a quiet runner (gradlew -q): from the JUnit reports written since it started', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    w.outputs['#test-reports'] = REPORT
    await finish(w, 0, 1, '4484 tests completed, 1 failed\n\nFAILURE: Build failed with an exception.')
    expect(loopIn(w).verify.runs[SLOW]?.failures).toEqual({ from: 'report', tests: ['com.wize.CategoryUpdateTest.applyStops: java.lang.AssertionError: expected true (at com.wize.CategoryUpdateTest.applyStops(CategoryUpdateTest.kt:330))'] })
    expect(w.scriptArgs['test-reports']?.[0]).toMatch(/^\d{12}\.\d{2}$/)
    expect(w.submitted.at(-1)).toContain('Failing tests (quoted from a JUnit report file written while it ran; another run may have written it):')
  })

  test('a foreground failure names them in what the agent reads, and never in the fingerprint', async ($, on) => {
    const w = world(on); await start($)
    w.exits['npm test'] = 1; w.outputs['npm test'] = '(fail) reset > sends one email [1.20ms]\nexpected 1 to be 2'
    change(w, 'src/a.ts')
    await stop($)
    expect(loopIn(w).verify.runs['npm test']?.failures).toEqual({ from: 'output', tests: ['reset > sends one email'] })
    const named = loopIn(w).verify.fingerprint
    expect(await devloop($, 'verify')).toContain('Failing tests (quoted from its output):\n- reset > sends one email')
    // The same output with no runner line to name: the fingerprint is the same, so naming changed nothing in it.
    w.outputs['npm test'] = 'reset > sends one email [1.20ms]\nexpected 1 to be 2'
    await devloop($, 'verify')
    expect(loopIn(w).verify.runs['npm test']?.failures).toBeUndefined()
    expect(named).not.toBeNull()
    expect(loopIn(w).verify.fingerprint === named).toBe(false)
  })

  test('the report fallback is not read while another background check runs beside the failed one', async ($, on) => {
    const two = { ...BG, verify: ['npm test', { run: SLOW, background: true }, { run: 'bash tests/e2e.sh', background: true }] }
    const w = world(on, two); await start($); await stopOn($, w)
    w.outputs['#test-reports'] = REPORT
    await finish(w, 0, 1, 'quiet failure')
    expect(loopIn(w).verify.runs[SLOW]?.failures).toBeUndefined()
  })

  test('the patterns take bounded time on a huge single line, and Jest\'s Console header is no test', () => {
    const started = Date.now()
    expect(failedTestsIn(`${'a > '.repeat(500_000)}\n● ${' '.repeat(500_000)}b`)).toEqual([])
    expect(Date.now() - started).toBeLessThan(2000)
    expect(failedTestsIn('  ● Console\n\n    console.log\n  ● reset › sends one email')).toEqual(['reset › sends one email'])
  })
})

describe('B: a person re-runs a failed background check on the same code', () => {
  test('/devloop verify from a person starts it again; the agent cannot; a repeat failure counts no further round and wakes no one', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    await finish(w, 0, 1, '(fail) flaky timing test')
    expect(loopIn(w).limit.failed).toBe(1)
    const woken = w.submitted.length
    // The tree is unchanged: a stop starts nothing.
    await stop($)
    expect(w.spawns.length).toBe(1)
    // The agent's /devloop verify re-rolls nothing.
    expect(await devloop($, 'verify', { kind: 'sdk' })).not.toContain('Running again in the background')
    expect(w.spawns.length).toBe(1)
    // A person's does.
    expect(await devloop($, 'verify')).toContain(`Running again in the background (the Tests tab shows each as it runs): ${SLOW}`)
    expect(w.spawns.length).toBe(2)
    await finish(w, 1, 1, '(fail) flaky timing test')
    expect(loopIn(w).limit.failed).toBe(1)
    expect(w.submitted.length).toBe(woken)
    expect(w.toasts.at(-1)).toContain('failed again on this tree')
    // Passing on the re-run clears the row.
    expect(await devloop($, 'verify')).toContain('Running again in the background')
    await finish(w, 2, 0, 'all passed')
    expect(loopIn(w).verify.passedOn[SLOW]).toBe(loopIn(w).tree)
    // A person's run is every check again, a passed one included (0.17.0: one click runs the tests).
    expect(await devloop($, 'verify')).toContain('Running again in the background')
    expect(w.spawns.length).toBe(4)
  })
})

describe('B: a person\'s run leaves a check still running to finish', () => {
  test('of two background checks, the one still running is left to finish; the one that ended starts again', async ($, on) => {
    const two = { ...BG, verify: ['npm test', { run: SLOW, background: true }, { run: 'bash tests/e2e.sh', background: true }] }
    const w = world(on, two); await start($); await stopOn($, w)
    expect(w.spawns.map(one => one.command)).toEqual([SLOW, 'bash tests/e2e.sh'])
    await finish(w, 0, 1, '(fail) one')
    // The second has no result yet and is still running: a re-run starts the first alone, and says the second runs on.
    const said = await devloop($, 'verify')
    expect(said).toContain(`Running again in the background (the Tests tab shows each as it runs): ${SLOW}`)
    expect(said).toContain('Already running in the background on this code, left to finish: bash tests/e2e.sh')
    expect(w.spawns.map(one => one.command)).toEqual([SLOW, 'bash tests/e2e.sh', SLOW])
  })
})

describe('D: the bar counts what failed', () => {
  test('one background check failing beside a passed one reads as such, not "tests failing"', async ($, on) => {
    const w = world(on, BG); await start($); await stopOn($, w)
    await finish(w, 0, 1, '(fail) one')
    const row = JSON.stringify(await (await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false } } as never)).findAll({ type: 'Text' }))
    expect(row).toContain('✗ 1 check failing, 1 passed')
  })
})
