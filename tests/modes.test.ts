// Work modes (docs/superpowers/specs/2026-11-29-adaptive-mode-design.md):
// the signals, the suggestion, the rails, the gate rows, and the switch a
// person approves.
import { describe, expect, test } from 'claude-code/testing'

import { DEFAULTS, parseConfig } from '../hooks/config'
import { modeRows, tierFor } from '../hooks/gate'
import {
  copiedRuns, depthNamed, depthSwitchEffects, isPlanCheckDue, modeNamed, modesOf, modeWriteRefusal, ownWork, promoted, reproductionAfter, planSettings, ranNoTests, readPlan, referenceLines, scoreModes, signalsOf, suggestMode, withRails, workOf,
} from '../hooks/modes'
import type { Signals } from '../hooks/modes'
import { classify } from '../hooks/output'
import { FRESH } from '../hooks/state'
import type { Loop, Work } from '../types'
import { change, CONFIG, devloop, edit, prompt, start, stop, world } from './world'
import type { Dollar, World } from './world'

/** The kind of work as an approved choice of the agent's: proposed through devloop_mode, and approved at the next prompt where it is asked. */
const kindOf = async ($: Dollar, w: World, mode: string, as?: 'side'): Promise<void> => {
  const said = String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode, reason: 'the work calls for it', ...(as === undefined ? {} : { as }) })).result)
  if (/^Proposed/.test(said)) {
    w.answer = as === 'side' ? 'Add alongside' : 'Switch'
    await prompt($, 'go on')
  }
}
const depthIn = (w: World): string | undefined => (w.store['loop:/repo'] as { value: Loop }).value.depth

const quiet: Signals = { words: '', branch: 'main', changed: [], lines: 0, plan: null, isSpec: false, isClean: false }
const best = (s: Partial<Signals>, current: Work['mode'] = 'small-fix') => suggestMode(current, scoreModes(signalsOf({ ...quiet, ...s }, DEFAULTS)), {}, DEFAULTS)
const work = (w: Partial<Work>): Work => ({ ...workOf(FRESH), ...w })
const loopWith = (w: Partial<Work>, more: Partial<Loop> = {}): Loop => ({ ...FRESH, work: work(w), changed: ['src/a.ts'], tree: 't1', ...more })

const ON = { ...CONFIG, modes: { ...DEFAULTS.modes, auto: 'suggest' } }
const workIn = (w: World): Work | undefined => (w.store['loop:/repo'] as { value: Loop }).value.work

describe('signals and suggestions', () => {
  test('the person\'s words point at a mode, with the reason quoted', () => {
    expect(best({ words: 'the app crashes on save' })).toMatchObject({ mode: 'bug-fix', why: 'you wrote "crashes"' })
    expect(best({ words: 'refactor the session store into its own module' })?.mode).toBe('refactor')
    expect(best({ words: 'prod is down, we need a hotfix now' })?.mode).toBe('hotfix')
    expect(best({ words: 'study this repo and borrow the features we can use' })?.mode).toBe('reverse')
    expect(best({ words: 'bump the dependencies to their latest versions' })?.mode).toBe('deps')
    expect(best({ words: 'go on' })).toBeNull()
  })
  test('a plan, the branch and the files weigh too', () => {
    expect(best({ plan: { path: 'docs/plans/x.md', total: 9 } })).toMatchObject({ mode: 'feature', why: 'plan docs/plans/x.md (9 tasks)' })
    expect(best({ branch: 'fix/save', words: 'look at the save flow' })).toBeNull()
    expect(best({ branch: 'fix/save', changed: ['src/a.ts'], words: 'it is broken when saving' })?.why).toContain('branch fix/save')
    expect(best({ changed: ['package.json', 'package-lock.json'] })?.mode).toBe('deps')
    expect(best({ changed: ['db/migrations/0042_add_col.sql'] })?.mode).toBe('migration')
  })
  test('nothing is suggested away from a spec, to the current mode, or to a declined mode until it weighs twice as much', () => {
    expect(best({ words: 'the app crashes' }, 'spec')).toBeNull()
    expect(best({ words: 'the app crashes' }, 'bug-fix')).toBeNull()
    const scored = scoreModes(signalsOf({ ...quiet, words: 'the app crashes' }, DEFAULTS))
    expect(suggestMode('small-fix', scored, { 'bug-fix': 4 }, DEFAULTS)).toBeNull()
    expect(suggestMode('small-fix', scored, { 'bug-fix': 2 }, DEFAULTS)?.mode).toBe('bug-fix')
  })
  test('a rail-removing mode is suggested only where modes.relaxable allows it', () => {
    expect(best({ changed: ['README.md', 'docs/a.md'], words: 'update the docs' })?.mode).toBe('docs')
    const strict = parseConfig(JSON.stringify({ modes: { relaxable: [] } })).cfg
    expect(suggestMode('small-fix', scoreModes(signalsOf({ ...quiet, changed: ['README.md'], words: 'update the docs' }, strict)), {}, strict)).toBeNull()
  })
  test('a mode is typed by its name or a spelling of it', () => {
    expect(['bug', 'Bug Fix', 'feature', 'refactor', 'reverse-engineer', 're', 'deps', 'nope'].map(modeNamed)).toEqual(['bug-fix', 'bug-fix', 'feature', 'refactor', 'reverse', 'reverse', 'deps', null])
  })
  test('the modes policy is read strictly', () => {
    const { cfg, errors } = parseConfig(JSON.stringify({ modes: { auto: 'sometimes', plans: 'x', relaxable: ['docs', 'refactor'], modelCalls: 500, other: 1 } }))
    expect(cfg.modes).toEqual(DEFAULTS.modes)
    expect(errors).toEqual([
      'modes.other: unknown field',
      'modes.auto: expected "suggest", "apply" or "off"; using "apply"',
      'modes.modelCalls: expected a whole number from 0 to 100; using 10',
      'modes.relaxable: expected a list of "docs", "spike" and "light"; using all three',
      'modes.plans: expected a list of globs; using the default',
    ])
  })
})

describe('plans', () => {
  test('checkbox tasks, or Task headings done once their boxes are ticked', () => {
    expect(readPlan('# P\n- [x] one\n- [ ] two\n- [x] three')).toMatchObject({ total: 3, done: 2 })
    const headed = '### Task 1: stub\n- [x] a\n### Task 2: build\n- [x] b\n- [ ] c\n### Task 3: ship\n'
    expect(readPlan(headed)).toMatchObject({ total: 3, done: 1 })
    expect(readPlan('- [ ] only one')).toBeNull()
  })
  test('the devloop block carries checks, high paths, rounds and a base; a line that does not read is left out', () => {
    const text = 'x\n```devloop\nverify: [{ "run": "tool/run.sh all", "from": "Task 2" }, "npm run e2e"]\nhigh: ["lib/keys/**"]\nmaxReviewRounds: 3\nbase: 8c080bb9\nnonsense\n```\n'
    expect(planSettings(text)).toEqual({ verify: [{ run: 'tool/run.sh all', from: 'Task 2' }, { run: 'npm run e2e', from: null }], high: ['lib/keys/**'], maxReviewRounds: 3, base: '8c080bb9' })
    const plan = readPlan('### Task 1: a\n- [x] x\n### Task 2: b\n- [ ] y\n')
    expect(plan !== null && isPlanCheckDue({ from: 'Task 2' }, plan)).toBe(false)
    expect(plan !== null && isPlanCheckDue({ from: 'Task 1' }, plan)).toBe(true)
  })
  test('the rails only tighten the policy: every test, the plan\'s due checks, high paths and more rounds', () => {
    expect(withRails(DEFAULTS, { mode: 'refactor', plan: null }).testing.scope).toBe('full')
    const plan = { tasks: [{ title: 'Task 1: a', isDone: true }, { title: 'Task 2: b', isDone: false }], settings: { verify: [{ run: 'one', from: 'Task 1' }, { run: 'two', from: 'Task 2' }], high: ['lib/keys/**'], maxReviewRounds: 4, base: null } }
    const cfg = withRails(DEFAULTS, { mode: 'feature', plan })
    expect(cfg.verify.map(one => one.run)).toEqual(['one'])
    expect(cfg.tiers.high).toContain('lib/keys/**')
    expect(cfg.maxReviewRounds).toBe(4)
    expect(withRails({ ...DEFAULTS, maxReviewRounds: 5 }, { mode: 'feature', plan: { ...plan, settings: { ...plan.settings, maxReviewRounds: 1 } } }).maxReviewRounds).toBe(5)
    expect(withRails(DEFAULTS, { mode: 'small-fix', plan })).toBe(DEFAULTS)
  })
})

describe('rails on writes, risk and the gate', () => {
  test('refactor locks test files; reverse engineering keeps product code read-only while investigating', () => {
    expect(modeWriteRefusal({ mode: 'refactor', phase: null }, 'tests/a.test.ts', DEFAULTS)?.rule).toBe('mode-rails')
    expect(modeWriteRefusal({ mode: 'refactor', phase: null }, 'src/a.ts', DEFAULTS)).toBeNull()
    expect(modeWriteRefusal({ mode: 'reverse', phase: 'investigate' }, 'src/a.ts', DEFAULTS)?.reason).toMatch(/read-only until a person approves the ledger/)
    expect(modeWriteRefusal({ mode: 'reverse', phase: 'investigate' }, '.devloop/investigations/search.md', DEFAULTS)).toBeNull()
    expect(modeWriteRefusal({ mode: 'reverse', phase: 'rebuild' }, 'src/a.ts', DEFAULTS)).toBeNull()
  })
  test('a hotfix or a migration is high risk whatever its paths', () => {
    expect(tierFor({ ...FRESH, changed: ['docs/a.md'] }, DEFAULTS)).toBe('low')
    expect(tierFor({ ...FRESH, changed: ['docs/a.md'], work: work({ mode: 'hotfix' }) }, DEFAULTS)).toBe('high')
    expect(tierFor({ ...FRESH, changed: [], work: work({ mode: 'hotfix' }) }, DEFAULTS)).toBe('none')
  })
  test('each mode names what it needs before shipping', () => {
    expect(modeRows(loopWith({ mode: 'bug-fix' }))[0]).toMatchObject({ label: 'Bug reproduced, then fixed', isMet: false })
    expect(modeRows(loopWith({ mode: 'bug-fix', reproduced: 'npm test' }, { verify: { ...FRESH.verify, passedOn: { 'npm test': 't1' } } }))[0]?.isMet).toBe(true)
    expect(modeRows(loopWith({ mode: 'migration' }, { changed: ['db/migrations/0042_up.sql'] }))[0]?.isMet).toBe(false)
    expect(modeRows(loopWith({ mode: 'migration' }, { changed: ['db/migrations/0042_up.sql', 'db/migrations/0042_down.sql'] }))[0]?.isMet).toBe(true)
    expect(modeRows(loopWith({ mode: 'release' }, { changed: ['package.json'] }))[0]).toMatchObject({ isMet: false, note: 'still to change: the changelog' })
    expect(modeRows(loopWith({ mode: 'spike' }))[0]?.isMet).toBe(false)
    expect(modeRows(loopWith({ mode: 'small-fix' }))).toEqual([])
  })
  test('the clean-room row: a run of lines from the studied source is named, short or common lines are not', () => {
    const ref = referenceLines(['function rank(items) {\n  const scored = items.map(item => score(item))\n  scored.sort((a, b) => b.value - a.value)\n  const top = scored.slice(0, limit)\n  return top.map(one => one.item)\n  // done here\n  const unused = top.filter(one => one.value > 0)\n  log.debug("ranked", top.length)\n}'])
    const lines = ['  const scored = items.map(item => score(item))', '  scored.sort((a, b) => b.value - a.value)', '  const top = scored.slice(0, limit)', '  return top.map(one => one.item)', '  const unused = top.filter(one => one.value > 0)', '  log.debug("ranked", top.length)']
    expect(copiedRuns(lines.map((text, n) => ({ file: 'src/rank.ts', line: n + 1, text })), ref)).toEqual([{ file: 'src/rank.ts', from: 1, to: 6 }])
    expect(copiedRuns(lines.slice(0, 3).map((text, n) => ({ file: 'src/rank.ts', line: n + 1, text })), ref)).toEqual([])
    const copied = { ...FRESH.evidence, tree: 't1', copied: [{ file: 'src/rank.ts', from: 1, to: 6 }], compared: 1 }
    expect(modeRows(loopWith({ mode: 'reverse', phase: 'rebuild' }, { evidence: copied }))[1]).toMatchObject({ isMet: false, note: 'src/rank.ts:1-6 match the studied material: write it from the concept instead' })
  })
  test('a check that ran no tests is not checked, never a pass', () => {
    expect(['Ran 0 tests in 0.001s', 'No tests found, exiting with code 0', 'collected 0 items', '12 passing'].map(ranNoTests)).toEqual([true, true, true, false])
    expect(classify(0, 'Ran 0 tests')).toBe('no-tests')
    expect(classify(0, '12 passing')).toBe('pass')
  })
})

describe('through the hooks', () => {
  test('a person\'s words are a hint to the agent, never a switch or a dialog; the agent decides', async ($, on) => {
    const w = world(on, ON)
    await start($)
    await prompt($, 'the login page crashes when I click save')
    expect(w.questions).toHaveLength(0)
    expect(workIn(w)?.mode).toBe('small-fix')
    const said = (w.contexts[w.contexts.length - 1] ?? []).join('\n')
    expect(said).toMatch(/signals point at bug fix \(you wrote "crashes"\); they read words and files, not meaning/)
    // Under "suggest" the agent's choice is asked of the person.
    w.answer = 'Switch'
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'bug-fix', reason: 'saving crashes' })).result)).toMatch(/^Proposed/)
    await prompt($, 'go on')
    expect(workIn(w)).toMatchObject({ mode: 'bug-fix', isPinned: true })
  })
  test('naming modes is no request for one: "bug fix + refactor" switches nothing by itself (field report)', async ($, on) => {
    const w = world(on, CONFIG)
    await start($)
    await prompt($, 'Yes this is what i need really - A main mode plus side modes, for example "Small fix + Docs" or "Bug fix + Refactor".')
    expect(workIn(w)?.mode).toBe('small-fix')
    expect(w.questions).toHaveLength(0)
  })
  test('the kind of work is the agent\'s: /devloop mode names only the person\'s modes, and the agent changes neither', async ($, on) => {
    const w = world(on, ON)
    await start($)
    expect(await devloop($, 'mode refactor', { kind: 'plugin', name: 'x' })).toMatch(/The mode is the person's alone/)
    expect(await devloop($, 'mode refactor')).toMatch(/^"refactor" is not a mode\. The modes are Light, Standard and Thorough/)
    await kindOf($, w, 'refactor')
    expect(await devloop($, 'mode list')).toMatch(/^Mode: Standard\.[\s\S]*\nWork: Refactor/)
    change(w, 'tests/a.test.ts')
    expect((await edit($, '/repo/tests/a.test.ts')).deny ?? '').toMatch(/Refactor mode locks the tests/)
  })

  test('a shell write meets the same rails as a file tool (refactor locks tests)', async ($, on) => {
    const w = world(on, ON)
    await start($)
    await kindOf($, w, 'refactor')
    change(w, 'tests/a.test.ts')
    const ran = await $.tool.call({ tool: 'Bash', command: "sed -i 's/1/2/' tests/a.test.ts" })
    expect(String(ran.deny ?? (ran as { text?: string }).text ?? '')).toMatch(/Refactor mode locks the tests/)
  })
})

describe('fixes from the review of 0.9.0', () => {
  test('a go run with passing packages and untested ones is a pass; a run of nothing is not', () => {
    expect(ranNoTests('ok  \tex/a\t0.01s\n?   \tex/b\t[no test files]')).toBe(false)
    expect(ranNoTests('?   \tex/b\t[no test files]')).toBe(true)
    expect(ranNoTests('No tests found for project a\nTests: 12 passed, 12 total')).toBe(false)
  })
  test('the clean-room row is never met when nothing was compared', () => {
    const none = { ...FRESH.evidence, tree: 't1', copied: [], compared: 0 }
    expect(modeRows(loopWith({ mode: 'reverse', phase: 'rebuild' }, { evidence: none }))[1]).toMatchObject({ isMet: false, note: expect.stringMatching(/^nothing to compare with/) })
    const read = { ...none, compared: 12 }
    expect(modeRows(loopWith({ mode: 'reverse', phase: 'rebuild' }, { evidence: read }))[1]).toMatchObject({ isMet: true, note: 'no run of lines matches the 12 studied files' })
  })
  test('a stored mode adds no rows and no floor while a spec is open', () => {
    expect(modeRows(loopWith({ mode: 'spike' }, { phase: 'build' }))).toEqual([])
    expect(tierFor({ ...FRESH, phase: 'build', changed: ['docs/a.md'], work: work({ mode: 'hotfix' }) }, DEFAULTS)).toBe('low')
  })
  test('under modes.auto "apply" a switch by itself happens only from small fix, never away from rails', async ($, on) => {
    const w = world(on, { ...CONFIG, modes: { ...DEFAULTS.modes, auto: 'apply' } })
    await start($)
    await kindOf($, w, 'refactor')
    await prompt($, 'add support for exporting albums, then implement the new feature')
    expect(workIn(w)?.mode).toBe('refactor')
  })
  test('a declined permission drops the proposal: it is not asked at every prompt', async ($, on) => {
    const w = world(on, ON)
    await start($)
    let asked = 0
    w.onAsk = () => {
      asked += 1
      w.answer = asked === 1 ? 'Switch' : 'No'
    }
    await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'reverse', reason: 'study the repo' })
    await prompt($, 'go on')
    await prompt($, 'go on')
    expect(workIn(w)?.mode).toBe('small-fix')
    expect(w.questions.filter(one => /reverse engineer work/.test(one))).toHaveLength(1)
  })
})

describe('a read-only audit (field report: an audit was labelled small fix, then feature build)', () => {
  const branch = Array.from({ length: 213 }, (_, i) => `src/f${i}.ts`)
  test('the request\'s words and a clean session point at an audit, whatever the branch already holds', () => {
    expect(best({ words: 'run three read-only subagents to audit the encryption, deletion and erase', isClean: true })).toMatchObject({ mode: 'audit', isWorded: true })
    // Once this session has changed something, an audit no longer fits.
    expect(best({ words: 'audit the encryption', changed: ['src/a.ts'], lines: 4 })).toBeNull()
  })
  test('running agents are no signal, and a big change alone never switches by itself', () => {
    // A big change alone scores under the threshold; with a plan it is suggested, but never as the person's words.
    expect(best({ changed: branch, lines: 32266 })).toBeNull()
    expect(best({ changed: branch, lines: 32266, plan: { path: 'docs/plans/x.md', total: 4 } })).toMatchObject({ mode: 'feature', isWorded: false })
    expect(signalsOf({ ...quiet, words: 'audit it' }, DEFAULTS).some(one => /agents/.test(one.why))).toBe(false)
  })
  test('the modes weigh this session\'s own work: what the branch held at the start is not it', () => {
    const start = { session: 's1', tree: 't0', changed: branch, lines: 32266, touched: [] }
    const at = { changed: branch, size: { files: 213, lines: 32266 }, tree: 't0' }
    expect(ownWork(at, { start })).toEqual({ changed: [], lines: 0, isClean: true })
    expect(ownWork({ ...at, changed: [...branch, 'src/new.ts'], tree: 't1', size: { files: 214, lines: 32270 } }, { start })).toEqual({ changed: ['src/new.ts'], lines: 4, isClean: false })
    expect(ownWork({ ...at, tree: 't2' }, { start: { ...start, touched: ['src/f3.ts'] } })).toMatchObject({ changed: ['src/f3.ts'], isClean: false })
  })
  test('through the hooks: a branch of 213 files and an audit request hint at an audit, which ends once a file changes', async ($, on) => {
    const w = world(on, CONFIG)
    for (const file of branch) {
      change(w, file)
    }
    await start($)
    await prompt($, 'audit the photo vault\'s encryption with three read-only subagents')
    expect((w.contexts[w.contexts.length - 1] ?? []).join('\n')).toMatch(/signals point at audit/)
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'a read-only review' })).result)).toMatch(/^Mode: Audit/)
    expect(w.questions).toHaveLength(0)
    change(w, 'src/fix.ts')
    await edit($, '/repo/src/fix.ts')
    await prompt($, 'now fix the first finding')
    expect(workIn(w)).toMatchObject({ mode: 'small-fix', reason: 'the audit changed a file, so it is a change now' })
  })
  test('the first prompt says the mode, the branch\'s size beside the session\'s, and how to propose another', async ($, on) => {
    const w = world(on, ON)
    for (const file of branch.slice(0, 30)) {
      change(w, file)
    }
    await start($)
    await prompt($, 'go on')
    const said = (w.contexts[w.contexts.length - 1] ?? []).join('\n')
    expect(said).toMatch(/Mode: Small fix \(the default; the branch differs from its base in 30 files, this session has changed 0\)/)
    expect(said).toMatch(/devloop_mode tool/)
  })
  test('the agent\'s choice: rail-adding ones at once with a toast; leaving a mode with rails is asked', async ($, on) => {
    const w = world(on, CONFIG)
    await start($)
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'the request is a read-only review' })).result)).toMatch(/^Mode: Audit\..*The person was told/)
    expect(w.toasts.some(one => /mode: small fix -> audit \(the agent decided: the request is a read-only review\)/.test(one))).toBe(true)
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'spec', reason: 'x' })).result)).toMatch(/^Proposed: the person is asked whether to open a spec named "x"\./)
    // The person leaves the proposed spec unopened at the next prompt (specs/elicitation); every other dialog gets the answer set for it.
    w.onAsk = () => {
      if (/^The builder proposes a spec before this work:/.test(w.questions[w.questions.length - 1] ?? '')) {
        w.answer = 'Not now'
      }
    }
    await kindOf($, w, 'refactor')
    w.answer = 'Keep refactor'
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'feature', reason: 'new behaviour', as: 'main' })).result)).toMatch(/^Proposed/)
    await prompt($, 'go on')
    expect(w.questions.some(one => /feature build work \(the agent proposed it: new behaviour\)/.test(one))).toBe(true)
    expect(workIn(w)?.mode).toBe('refactor')
  })
})

describe('fixes from the review of 0.9.1', () => {
  test('a person\'s audit after a change holds until a later change', async ($, on) => {
    const w = world(on, ON)
    await start($)
    change(w, 'src/a.ts')
    await edit($, '/repo/src/a.ts')
    await stop($)
    await kindOf($, w, 'audit')
    await prompt($, 'now look over what you did')
    expect(workIn(w)?.mode).toBe('audit')
    change(w, 'src/b.ts')
    await edit($, '/repo/src/b.ts')
    await prompt($, 'go on')
    expect(workIn(w)?.mode).toBe('small-fix')
  })
  test('a hotfix is measured by this session\'s work, not the branch', async ($, on) => {
    const w = world(on, ON)
    for (let i = 0; i < 30; i += 1) {
      change(w, `src/f${i}.ts`)
    }
    await start($)
    await kindOf($, w, 'hotfix')
    await prompt($, 'go on')
    expect(workIn(w)?.pending).toBeNull()
  })
  test('devloop_mode: not again after a person kept the mode, not under modes.auto "off", not from a subagent', async ($, on) => {
    const w = world(on, ON)
    await start($)
    await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'read-only' })
    w.answer = 'Keep small fix'
    await prompt($, 'go on')
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'read-only' })).result)).toMatch(/not asked again/)
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'refactor', reason: 'x', agentId: 'a1' })).result)).toMatch(/^Only the main session/)
  })
  test('devloop_mode under modes.auto "off" leaves switching to a person', async ($, on) => {
    world(on, { ...CONFIG, modes: { ...DEFAULTS.modes, auto: 'off' } })
    await start($)
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'read-only' })).result)).toMatch(/modes.auto to "off"/)
  })
})

test('by default ("apply") the agent\'s rail-adding choice is made without a dialog', async ($, on) => {
  expect(DEFAULTS.modes.auto).toBe('apply')
  const w = world(on, CONFIG)
  await start($)
  await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'bug-fix', reason: 'saving crashes' })
  expect(workIn(w)).toMatchObject({ mode: 'bug-fix', isPinned: false })
  expect(w.questions).toHaveLength(0)
})

test('a proposal the agent makes is asked at the end of its turn, and the agent hears the switch with the next prompt', async ($, on) => {
  const w = world(on, ON)
  await start($)
  await prompt($, 'go on')
  w.answer = 'Switch'
  change(w, 'package.json')
  await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'deps', reason: 'only manifests changed' })
  await stop($)
  expect(w.questions.some(one => /dependency upgrade work \(the agent proposed it: only manifests changed\)/.test(one))).toBe(true)
  expect(workIn(w)?.mode).toBe('deps')
  await prompt($, 'go on')
  expect((w.contexts[w.contexts.length - 1] ?? []).join('\n')).toMatch(/Mode: Dependency upgrade/)
})

test('docs is not offered while this session has changed code (the work under way finishes in its own mode)', () => {
  expect(best({ words: 'also update the readme', changed: ['hooks/a.ts', 'README.md'], lines: 40 })).toBeNull()
  expect(best({ words: 'also update the readme', changed: ['README.md'], lines: 4 })?.mode).toBe('docs')
})

describe('side modes (a main mode plus side modes: "Bug fix + Refactor")', () => {
  test('the rails join, strictest wins: a refactor beside a bug fix locks tests and runs them all; a hotfix beside adds its floor', () => {
    const both = work({ mode: 'bug-fix', also: ['refactor'] })
    expect(withRails(DEFAULTS, both).testing.scope).toBe('full')
    expect(modeWriteRefusal(both, 'tests/a.test.ts', DEFAULTS)?.rule).toBe('mode-rails')
    expect(tierFor({ ...FRESH, phase: 'idle', changed: ['docs/a.md'], work: work({ mode: 'docs', also: ['hotfix'] }) }, DEFAULTS)).toBe('high')
    expect(modeRows(loopWith({ mode: 'bug-fix', also: ['release'] })).map(one => one.label)).toEqual(['Bug reproduced, then fixed', 'Version and changelog together'])
  })
  test('beside work under way the agent\'s new mode joins as a side mode; the row names both', async ($, on) => {
    const w = world(on, CONFIG)
    await start($)
    await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'bug-fix', reason: 'saving crashes' })
    change(w, 'src/a.ts')
    await edit($, '/repo/src/a.ts')
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'refactor', reason: 'the fix needs the store split' })).result)).toMatch(/^Mode: Bug fix \+ Refactor\./)
    expect(workIn(w)).toMatchObject({ mode: 'bug-fix', also: ['refactor'] })
    expect(await devloop($, 'mode list')).toMatch(/\nWork: Bug fix \+ Refactor/)
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'x', as: 'side' })).result)).toMatch(/cannot sit beside/)
  })
  test('closing the change carries a side kind of work on as the next main one; the person\'s mode stays as it was', async ($, on) => {
    const w = world(on, CONFIG)
    await start($)
    await kindOf($, w, 'refactor', 'side')
    await devloop($, 'mode thorough')
    await devloop($, 'done')
    expect(workIn(w)).toMatchObject({ mode: 'refactor', also: [] })
    expect(depthIn(w)).toBe('thorough')
  })
})

describe('fixes from the review of 0.10.0', () => {
  test('docs or spike beside another mode is the person\'s choice, and only where modes.relaxable lists it', async ($, on) => {
    const w = world(on, { ...CONFIG, modes: { ...DEFAULTS.modes, relaxable: ['docs'] } })
    await start($)
    await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'bug-fix', reason: 'saving crashes' })
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'spike', reason: 'try it', as: 'side' })).result)).toMatch(/modes.relaxable does not allow it/)
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'docs', reason: 'the readme', as: 'side' })).result)).toMatch(/^Proposed/)
    expect(workIn(w)).toMatchObject({ mode: 'bug-fix', also: [] })
  })
  test('the agent never drops side modes by itself: a main-only mode with sides is asked', async ($, on) => {
    const w = world(on, CONFIG)
    await start($)
    await kindOf($, w, 'hotfix', 'side')
    expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'review it' })).result)).toMatch(/^Proposed/)
    expect(workIn(w)?.also).toEqual(['hotfix'])
  })
  test('a bug fix kept as a side keeps its reproduction across a main switch', () => {
    expect(reproductionAfter({ also: ['bug-fix'], reproduced: 'npm test' }, 'refactor')).toBe('npm test')
    expect(reproductionAfter({ also: [], reproduced: 'npm test' }, 'refactor')).toBeNull()
    expect(reproductionAfter({ also: ['bug-fix'], reproduced: 'npm test' }, 'bug-fix')).toBeNull()
  })
  test('beside a bug fix, a refactor lets a new test file be written, and still locks the ones there', () => {
    const both = work({ mode: 'refactor', also: ['bug-fix'] })
    expect(modeWriteRefusal(both, 'tests/new.test.ts', DEFAULTS, true)).toBeNull()
    expect(modeWriteRefusal(both, 'tests/old.test.ts', DEFAULTS, false)?.rule).toBe('mode-rails')
    expect(modeWriteRefusal(work({ mode: 'refactor' }), 'tests/new.test.ts', DEFAULTS, true)?.rule).toBe('mode-rails')
  })
  test('closing says which mode carries on, and a feature carried on keeps its plan', async ($, on) => {
    const w = world(on, CONFIG)
    await start($)
    await kindOf($, w, 'refactor', 'side')
    expect(await devloop($, 'done')).toMatch(/The side mode carries on: the next change is refactor/)
    expect(promoted(work({ mode: 'bug-fix', also: ['feature'], plan: { path: 'p.md', hash: 'h', done: 1, total: 3, tasks: [], settings: null } }))?.plan?.path).toBe('p.md')
  })
  test('a proposal from a turn that changed nothing is asked at that turn\'s stop', async ($, on) => {
    const w = world(on, ON)
    await start($)
    await prompt($, 'go on')
    await stop($)
    w.answer = 'Switch'
    await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'audit', reason: 'read-only' })
    await stop($)
    expect(workIn(w)?.mode).toBe('audit')
  })
})

// ---------------------------------------------------------------- the person's mode: Light, Standard, Thorough (0.14)

describe('the person\'s mode: Light, Standard, Thorough', () => {
  const verifyWith = { ...DEFAULTS, verify: [{ run: 'npm test', profile: 'fast' as const, when: null }, { run: 'npm run e2e', profile: 'fast' as const, when: null, background: true as const }] }
  const LIGHT = 'Light: no checks at stops, no review; guardrails stay'
  const STANDARD = 'Standard: devloop\'s usual checks and one review'
  const THOROUGH = 'Thorough: every test, the full review, up to 3 rounds'

  test('pure: Thorough tightens every setting that sets how much time is spent; Standard and Light change none of them', () => {
    const thorough = withRails(verifyWith, work({ mode: 'bug-fix', also: ['thorough'] }))
    expect(thorough.verify).toEqual([{ run: 'npm test', profile: 'fast', when: null }, { run: 'npm run e2e', profile: 'fast', when: null }])
    expect(thorough.stopTimeoutSec).toBe(verifyWith.verifyTimeoutSec)
    expect(thorough.fastReview).toMatchObject({ maxFiles: 0, maxLines: 0 })
    expect(thorough.maxReviewRounds).toBe(3)
    expect(thorough.testing.scope).toBe('full')
    expect(tierFor({ ...loopWith({ mode: 'small-fix' }), depth: 'thorough' }, DEFAULTS)).toBe('high')
    expect(withRails(verifyWith, work({ mode: 'small-fix', also: ['light'] }))).toEqual(verifyWith)
  })

  test('pure: the mode joins the kind of work; a spec build takes only Thorough; an audit or a reverse engineer takes neither', () => {
    expect(modesOf(workOf({ ...FRESH, work: work({ mode: 'bug-fix' }), depth: 'thorough' }))).toEqual(['bug-fix', 'thorough'])
    expect(modesOf(workOf({ ...FRESH, phase: 'build', depth: 'thorough' }))).toEqual(['spec', 'thorough'])
    expect(modesOf(workOf({ ...FRESH, phase: 'build', depth: 'light' }))).toEqual(['spec'])
    expect(modesOf(workOf({ ...FRESH, work: work({ mode: 'audit' }), depth: 'thorough' }))).toEqual(['audit'])
    // A mode stored among the side modes by 0.13 is not read.
    expect(modesOf(workOf({ ...FRESH, work: work({ mode: 'bug-fix', also: ['quick' as never, 'light'] }) }))).toEqual(['bug-fix', 'quick'])
    expect(depthNamed(LIGHT)).toBe('light')
    expect(depthNamed('quick')).toBe('light')
    expect(depthNamed('refactor')).toBeNull()
  })

  test('pure: Light shows one gate row, always met, saying what it skipped', () => {
    expect(modeRows({ ...loopWith({ mode: 'small-fix' }), depth: 'light' })).toEqual([
      { label: 'Light mode', isMet: true, note: 'no checks ran at stops and no review: a branch push or a pull request goes through; the default branch still needs a green gate' },
    ])
  })

  test('/devloop mode on its own is the menu; the choice is kept on the loop and stays when the change closes', async ($, on) => {
    const w = world(on); await start($)
    w.answer = THOROUGH
    expect(await devloop($, 'mode')).toMatch(/^Mode: Thorough\./)
    expect(w.questions.at(-1)).toMatch(/^How much time should devloop spend on this project's work\? Now: Standard\. It stays until you change it\./)
    expect(w.offered.at(-1)).toEqual([LIGHT, STANDARD, THOROUGH])
    expect(depthIn(w)).toBe('thorough')
    await devloop($, 'done')
    expect(depthIn(w)).toBe('thorough')
    expect(await devloop($, 'mode light')).toMatch(/^Mode: Light\./)
    expect(await devloop($, 'mode light')).toMatch(/^The mode is already Light\./)
    w.answer = STANDARD
    expect(await devloop($, 'mode')).toMatch(/^Mode: Standard\./)
    expect(depthIn(w)).toBe('standard')
  })

  test('the agent reads the mode and can never change it, not even to Thorough', async ($, on) => {
    const w = world(on); await start($)
    const asked = w.questions.length
    expect(await devloop($, 'mode', { kind: 'sdk' })).toMatch(/^Mode: Standard\.[\s\S]*Only the person changes it, with \/devloop mode\./)
    expect(w.questions.length).toBe(asked)
    expect(await devloop($, 'mode thorough', { kind: 'sdk' })).toMatch(/The mode is the person's alone/)
    for (const mode of ['thorough', 'light']) {
      expect(String((await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode, reason: 'x' })).result)).toMatch(/The mode \(Light, Standard or Thorough\) is the person's alone/)
    }
    expect(depthIn(w)).toBeUndefined()
  })

  test('Light is refused where modes.relaxable leaves it out; "quick" there still reads as Light', async ($, on) => {
    world(on, { ...CONFIG, modes: { ...DEFAULTS.modes, relaxable: ['docs', 'spike'] } }); await start($)
    expect(await devloop($, 'mode light')).toMatch(/modes\.relaxable does not allow it/)
    expect(parseConfig(JSON.stringify({ modes: { relaxable: ['quick'] } })).cfg.modes.relaxable).toEqual(['light'])
  })

  test('in a spec build Thorough applies and Light waits for the spec to close', async ($, on) => {
    world(on); await start($)
    await devloop($, 'spec login')
    expect(await devloop($, 'mode light')).toMatch(/^Mode: Light \(a spec build runs on the checks you approved, so it applies once the spec closes\)\./)
    expect(await devloop($, 'mode thorough')).toMatch(/^Mode: Thorough\./)
    expect(await devloop($, 'mode list')).toMatch(/\nWork: Spec build/)
  })

  test('a proposed kind of work that removes checks says what it removes, and Keep is the first answer, so Enter keeps the checks', async ($, on) => {
    const w = world(on, ON); await start($)
    await $.tool.call({ tool: 'mcp__devloop__devloop_mode', mode: 'spike', reason: 'the person wants to try an idea' })
    w.answer = 'Keep small fix'
    await stop($)
    expect(w.questions.at(-1)).toMatch(/Spike mode removes checks: no review while working, and never shippable to the default branch\. Switch to it\?/)
    expect(w.offered.at(-1)).toEqual(['Keep small fix', 'Switch'])
    expect(workIn(w)?.mode).toBe('small-fix')
  })

  test('Light: a stop runs no checks and starts no review, and a branch push goes without the gate; the default branch is still judged', async ($, on) => {
    const w = world(on); await start($)
    await devloop($, 'mode light')
    await edit($, '/repo/src/a.ts')
    change(w, 'src/a.ts')
    w.exits['npm test'] = 1
    const stopped = await stop($)
    expect((stopped as { block?: string }).block).toBeUndefined()
    expect(w.ran).toEqual([])
    expect(w.spawned).toEqual([])
    expect((await $.tool.call({ tool: 'Bash', command: 'git push -u origin feature' }) as { deny?: string }).deny).toBeUndefined()
    expect((await $.tool.call({ tool: 'Bash', command: 'git push origin feature:refs/heads/main' }) as { deny?: string }).deny).toBeDefined()
  })

  test('pure: when a change closes, a mode stored among the side modes never becomes the next main mode', () => {
    expect(promoted(work({ mode: 'bug-fix', also: ['thorough', 'refactor'] }))).toMatchObject({ mode: 'refactor', also: [] })
    expect(promoted(work({ mode: 'bug-fix', also: ['light'] }))).toBeUndefined()
  })
})

describe('a mid-change switch of the person\'s mode says what it does first, and waits for the person', () => {
  const base = { tierFrom: 'medium' as const, tierTo: 'medium' as const, roundsFrom: 2, roundsTo: 2, round: 0, isCycleOpen: false, isRunning: false, stopWaitSec: 600, approversTo: 'merge once the gate is green', defaultBranch: 'main' }

  test('pure: Standard to Thorough names every test, the risk and the round limit, and the round a spent review gets back', () => {
    const text = depthSwitchEffects({ ...base, from: 'standard', to: 'thorough', tierTo: 'high', roundsTo: 3, round: 2, isCycleOpen: true, approversTo: 'one person other than the author approves and merges' }).join('\n')
    expect(text).toContain('The next stop runs every test, background checks included, and waits for them (up to 600s).')
    expect(text).toContain('Risk goes from medium to high: the full review, never the fast critic; one person other than the author approves and merges.')
    expect(text).toContain('Review rounds allowed: 3 (was 2); this change has used 2, so 1 more can run.')
  })

  test('pure: to Light says what stops, what still holds, and what can leave unchecked', () => {
    const text = depthSwitchEffects({ ...base, from: 'standard', to: 'light', round: 1, isRunning: true }).join('\n')
    expect(text).toContain('No checks run when Claude stops, and no background checks start.')
    expect(text).toContain('No review round starts by itself (round 1, running now, still gives its verdict); /devloop review still starts one.')
    expect(text).toContain('A push to a branch other than main, or a pull request, goes out unchecked; anything that lands on main still needs a green gate.')
  })

  test('pure: Thorough back to Standard after its third round leaves the review spent', () => {
    const text = depthSwitchEffects({ ...base, from: 'thorough', to: 'standard', tierFrom: 'high', roundsFrom: 3, round: 3, isCycleOpen: true }).join('\n')
    expect(text).toContain('Risk goes back from high to medium.')
    expect(text).toContain('Review rounds allowed: 2 (was 3); this change has used 3, so its review counts as spent and a person reads the change.')
    expect(text).toContain('Background checks go back to running after the stop')
  })

  test('pure: from Light, what went out under it is said', () => {
    expect(depthSwitchEffects({ ...base, from: 'light', to: 'standard' }).join('\n')).toContain('The next stop checks the code as it is now; branch pushes or pull requests made under Light have already gone out unchecked.')
  })

  test('with a change under way the switch is asked, with its effects; Keep leaves the mode, Switch sets it', async ($, on) => {
    const w = world(on); await start($)
    await edit($, '/repo/src/a.ts')
    change(w, 'src/a.ts')
    await stop($)
    w.answer = 'Keep Standard'
    expect(await devloop($, 'mode thorough')).toBe('The mode stays Standard.')
    expect(w.questions.at(-1)).toMatch(/^Switch from Standard to Thorough in the middle of this change\?\n- The next stop runs every test/)
    expect(w.offered.at(-1)).toEqual(['Switch to Thorough', 'Keep Standard'])
    expect(depthIn(w)).toBeUndefined()
    w.answer = 'Switch to Thorough'
    expect(await devloop($, 'mode thorough')).toMatch(/^Mode: Thorough\./)
    expect(depthIn(w)).toBe('thorough')
  })

  test('a switch that removes checks offers Keep first, so Enter keeps them', async ($, on) => {
    const w = world(on); await start($)
    await edit($, '/repo/src/a.ts')
    change(w, 'src/a.ts')
    await stop($)
    w.answer = 'Keep Standard'
    await devloop($, 'mode light')
    expect(w.offered.at(-1)).toEqual(['Keep Standard', 'Switch to Light'])
    expect(depthIn(w)).toBeUndefined()
  })

  test('a mode that waits for the work to end (Light in a spec build) is set without the question', async ($, on) => {
    const w = world(on); await start($)
    await devloop($, 'spec login')
    change(w, 'specs/login/SPEC.md')
    await stop($)
    const asked = w.questions.length
    expect(await devloop($, 'mode light')).toMatch(/^Mode: Light \(a spec build runs on the checks you approved, so it applies once the spec closes\)\./)
    expect(w.questions.length).toBe(asked)
  })

  test('with nothing under way the switch is made at once, as before', async ($, on) => {
    const w = world(on); await start($)
    const asked = w.questions.length
    expect(await devloop($, 'mode thorough')).toMatch(/^Mode: Thorough\./)
    expect(w.questions.length).toBe(asked)
  })
})

