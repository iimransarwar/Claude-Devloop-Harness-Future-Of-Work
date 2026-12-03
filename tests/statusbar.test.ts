import { expect, test } from 'claude-code/testing'

import type { Loop } from '../types'
import { DEFAULTS } from '../hooks/config'
import type { Config, Step } from '../hooks/config'
import { FRESH } from '../hooks/fresh'
import type { Check } from '../hooks/gate'
import { barParts, reviewDetail, testsDetail } from '../hooks/statusbar'

import { change, devloop, start, stop, until, world } from './world'

const step = (run: string): Step => ({ run, profile: 'full', when: null })
const CHANGED = ['src/a.ts']
const PASSING = { ...FRESH.verify, status: 'pass' as const }

test('no row when idle with no change', () => {
  expect(barParts({ ...FRESH, phase: 'idle', changed: [] } as Loop, DEFAULTS, [])).toBeNull()
})
test('small fix, tests passed in green, review not run dim, gate counts, risk colored', () => {
  const checks: Check[] = [{ label: 'a', isMet: true, note: '' }, { label: 'b', isMet: false, note: '' }]
  const p = barParts({ ...FRESH, phase: 'idle', changed: ['hooks/gate.ts', 'devloop.json'], verify: PASSING } as Loop, { ...DEFAULTS, verify: [step('npm test')] }, checks)!
  expect(p.phase).toBe('Small fix')
  expect(p.tests).toEqual({ text: '✓ passed', color: 'success' })
  expect(p.review).toEqual({ text: 'not run', color: 'subtle' })
  expect(p.gate).toEqual({ met: 1, total: 2 })
  expect(p.risk).toEqual({ text: 'high', color: 'error' })
})
test('a pass on an older tree is not shown as passed', () => {
  const p = barParts({ ...FRESH, changed: CHANGED, isDirty: true, verify: PASSING } as Loop, { ...DEFAULTS, verify: [step('npm test')] }, [])!
  expect(p.tests).toEqual({ text: 'not run since the last change', color: 'warning' })
})
test('no test command reads not set, not "not run"', () => {
  const p = barParts({ ...FRESH, changed: CHANGED } as Loop, { ...DEFAULTS, verify: [] }, [])!
  expect(p.tests).toEqual({ text: 'not set', color: 'subtle' })
})
test('failing tests are red; build phase shows features', () => {
  const p = barParts({ ...FRESH, phase: 'build', spec: 'login', changed: CHANGED, verify: { ...FRESH.verify, status: 'fail' } } as Loop, { ...DEFAULTS, verify: [step('npm test')] }, [])!
  expect(p.tests.color).toBe('error')
  expect(p.phase).toMatch(/^Building "login" · \d+\/\d+ features$/)
})
test('low risk hides review', () => {
  expect(barParts({ ...FRESH, changed: ['README.md'] } as Loop, { ...DEFAULTS, verify: [step('x')] }, [])!.review).toBeNull()
})
test('the status bar shows a background run, then its result', () => {
  const cfg = { ...DEFAULTS, verify: [{ run: 'slow', profile: 'fast', when: null, background: true }] } as Config
  const at = { ...FRESH, tree: 't1', tier: 'medium', changed: ['src/a.ts'], verify: { ...FRESH.verify, status: 'pass', tree: 't1' } } as Loop
  const failed = { tree: 't1', outcome: 'fail', at: 0, durationMs: 1, lines: 'x', isOlderTree: false, saved: null } as const
  const running = { ...at, background: { slow: { tree: 't1', startedAt: 0 } } }
  expect(barParts(running, cfg, [], 12 * 60_000)?.tests).toEqual({ text: 'running 12m…', color: 'warning' })
  expect(barParts(running, cfg, [])?.tests).toEqual({ text: 'running…', color: 'warning' })
  expect(barParts({ ...at, verify: { ...at.verify, runs: { slow: failed } } }, cfg, [])?.tests).toEqual({ text: '✗ 1 check failing', color: 'error' })
  expect(barParts({ ...at, verify: { ...at.verify, passedOn: { slow: 't1' } } }, cfg, [])?.tests).toEqual({ text: '✓ passed', color: 'success' })
})
test('the bar says what the gate says: a background check that could not run, a foreground failure first, nothing on record after an edit', () => {
  const cfg = { ...DEFAULTS, verify: [step('unit'), { run: 'slow', profile: 'fast', when: null, background: true }] } as Config
  const at = { ...FRESH, tree: 't1', tier: 'medium', changed: ['src/a.ts'], verify: { ...FRESH.verify, status: 'pass', tree: 't1' } } as Loop
  const could = { tree: 't1', outcome: 'not-found', at: 0, durationMs: 1, lines: 'x', isOlderTree: false, saved: null } as const
  expect(barParts({ ...at, verify: { ...at.verify, runs: { slow: could } } }, cfg, [])?.tests).toEqual({ text: '! could not run', color: 'error' })
  const running = { ...at, background: { slow: { tree: 't1', startedAt: 0 } } }
  expect(barParts({ ...running, verify: { ...running.verify, status: 'fail', failed: 'unit' } }, cfg, [], 60_000)?.tests).toEqual({ text: '✗ failing', color: 'error' })
  expect(barParts({ ...running, isDirty: true }, cfg, [], 60_000)?.tests).toEqual({ text: 'not run since the last change', color: 'warning' })
})
test('the pinned status line is no longer set (no doubled devloop:)', async ($, on) => {
  const w = world(on); await start($); await devloop($, 'status')
  expect(w.statusLines.some(line => line?.includes('devloop:') === true)).toBe(false)
  expect(w.statusLines.length === 0 || w.statusLines[w.statusLines.length - 1] === undefined).toBe(true)
})
test('the AbovePrompt row shows the phase and passing tests', async ($, on) => {
  const w = world(on); await start($)
  change(w, 'src/a.ts')
  await stop($)
  await devloop($, 'verify')
  const ui = await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false } } as never)
  const text = JSON.stringify(await ui.findAll({ type: 'Text' }))
  expect(text).toContain('Small fix')
  expect(text).toContain('✓ passed')
})

test('both panes open with a transparent background', async ($, on) => {
  const w = world(on); await start($); w.openArgs.length = 0
  await devloop($, ''); await devloop($, 'settings')
  expect(w.openArgs.map(a => a.backgroundColor)).toEqual(['transparent', 'transparent'])
})
test('the Dev loop pane uses no dimColor', async ($, on) => {
  world(on); await start($)
  const ui = await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'Pane', requestId: 'devloop', props: { title: 'Dev loop', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {}, id: 'devloop', plugin: 'devloop' } } as never)
  expect((await ui.findAll({ type: 'Text' })).some(t => t.props.dimColor === true)).toBe(false)
})

// ---------------------------------------------------------------- the row's buttons and the detail tabs

const PANE_PROPS = { title: 'Dev loop', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {}, id: 'devloop', plugin: 'devloop' }

test('pressing tests on the row opens the pane on Tests: the failing check, what it printed and where its log is', async ($, on) => {
  const w = world(on); await start($)
  w.exits['npm test'] = 1; w.outputs['npm test'] = 'FAIL src/a.test.ts\nexpected 1, got 2'
  change(w, 'src/a.ts')
  await stop($)
  w.opened.length = 0
  await (await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false } } as never)).press({ key: 'bar-tests' })
  expect(w.opened).toContain('devloop')
  const text = JSON.stringify(await (await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'Pane', requestId: 'devloop', props: PANE_PROPS } as never)).findAll({ type: 'Text' }))
  expect(text).toContain('✗ npm test: fail')
  expect(text).toContain('expected 1, got 2')
  expect(text).toContain('Log: ')
  expect(text).toContain('checks/')
})

test('pressing the gate opens Gate, and its Verification row opens Tests', async ($, on) => {
  const w = world(on); await start($)
  w.exits['npm test'] = 1
  change(w, 'src/a.ts')
  await stop($)
  await (await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false } } as never)).press({ key: 'bar-gate' })
  const ui = await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'Pane', requestId: 'devloop', props: PANE_PROPS } as never)
  expect(JSON.stringify(await ui.findAll({ type: 'Text' }))).toContain('Press a row to read its detail.')
  await ui.press({ key: 'gate-tests' })
  expect(JSON.stringify(await ui.findAll({ type: 'Text' }))).toContain('✗ npm test: fail')
})

test('the Review detail lists a finding with its quote, evidence and the resolve command', () => {
  const cfg: Config = { ...DEFAULTS, verify: [step('npm test')] }
  const finding = { id: 'F1', reviewer: 'general', severity: 'high' as const, file: 'src/a.ts', line: 3, quote: 'return x', problem: 'x can be null', evidence: 'called with null at b.ts:9', isPreExisting: false, route: 'decision' as const, status: 'open' as const, isBlocking: true, round: 2, seen: 1, note: null }
  const loop = { ...FRESH, changed: CHANGED, tree: 't', findings: [finding, { ...finding, id: 'F2', status: 'resolved' as const }], review: { ...FRESH.review, round: 2, status: 'fail' as const, summary: 'Review done: all 2 rounds used.', cycle: { ...FRESH.review.cycle, ended: 'cap' as const } } } as Loop
  const text = reviewDetail(loop, cfg, []).map(line => line.text).join('\n')
  expect(text).toContain('Round 2 of 2 · rounds spent: a person reads the change')
  expect(text).toContain('F1 high blocking · src/a.ts:3 · yours to decide')
  expect(text).toContain('Quoted: return x')
  expect(text).toContain('Evidence: called with null at b.ts:9')
  expect(text).toContain('/devloop findings resolve all <note>')
  expect(text).toContain('Settled: F2 resolved')
  expect(text).toContain('Review done: all 2 rounds used.')
})

test('the Tests detail names a check not run on this tree and its last run', () => {
  const cfg: Config = { ...DEFAULTS, verify: [step('npm test')] }
  const loop = { ...FRESH, changed: CHANGED, tree: 'now', verify: { ...PASSING, status: 'fail' as const, runs: { 'npm test': { tree: 'before', outcome: 'fail' as const, at: 1, durationMs: 1000, lines: 'boom', isOlderTree: false, saved: '/s/checks/x.log' } } } } as Loop
  const text = testsDetail(loop, cfg, 0).map(line => line.text).join('\n')
  expect(text).toContain('· npm test: not run')
  expect(text).toContain('Last run, on an earlier tree: fail')
  expect(text).toContain('Log: /s/checks/x.log')
})

test('no verify commands: the Tests detail says where to set them', () => {
  expect(testsDetail({ ...FRESH, changed: CHANGED } as Loop, { ...DEFAULTS, verify: [] }, 0)[0]?.text).toContain('devloop.json "verify"')
})

test('the pane buttons answer as /devloop does: Verify runs the checks and its answer is logged to the person', async ($, on) => {
  const w = world(on); await start($)
  change(w, 'src/a.ts')
  await stop($)
  w.logs.length = 0
  const ui = await $.ui.mount({ plugin: 'devloop', surface: 'terminal', component: 'Pane', requestId: 'devloop', props: PANE_PROPS } as never)
  // A press ends at once and its command runs on (0.17.1): the answer is logged when the command ends.
  const passes = () => w.logs.filter(line => line.includes('Verification passed: npm test')).length
  await ui.press({ key: 'verify' })
  expect(await until(() => passes() === 1, () => ui.findAll({ type: 'Text' }))).toBe(true)
  await ui.press({ key: 'tab-tests' })
  await ui.press({ key: 'tests-verify' })
  expect(await until(() => passes() === 2, () => ui.findAll({ type: 'Text' }))).toBe(true)
})
