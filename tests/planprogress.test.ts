import { describe, expect, test } from 'claude-code/testing'

import type { Loop } from '../types'
import { DEFAULTS } from '../hooks/config'
import type { Config } from '../hooks/config'
import { FRESH } from '../hooks/fresh'
import { commitOf, isPlanCheckDue, planProgress, readPlan, withCommits } from '../hooks/modes'
import { barParts } from '../hooks/statusbar'

import { change, devloop, edit, start, stop, world } from './world'
import type { World } from './world'

const PLAN = [
  '# Vault journal plan',
  '### Task 1: Journal model',
  '- [ ] **Step 1: Write the test**',
  '- [ ] **Step 2: Commit**',
  '```bash',
  'git add lib/journal.dart',
  'git commit -m "feat(vault): journal entry model"',
  '```',
  '### Task 2: Journal store',
  '- [x] **Step 1: Write the store**',
  '```bash',
  "git commit -m 'feat(vault): journal store'",
  '```',
  '### Task 3: Journal screen',
  '- [ ] **Step 1: Commit**',
  '```bash',
  'git commit -m "$(cat <<\'EOF\'',
  'feat(vault): journal screen',
  '',
  'Longer body.',
  'EOF',
  ')"',
  '```',
  '### Task 4: Docs',
  '- [ ] Write the docs',
].join('\n')

const loopOf = (w: World): Loop => (w.store['loop:/repo'] as { value: Loop }).value

describe('a plan task is built when its commit is on the branch, ticked or not', () => {
  test('the commit a task writes: -m with double or single quotes, a heredoc, the last one, or none', () => {
    expect(commitOf(['git commit -m "feat: a"'])).toBe('feat: a')
    expect(commitOf(["  git commit -am 'fix: b'"])).toBe('fix: b')
    expect(commitOf(['git commit -m "$(cat <<\'EOF\'', '', 'feat: c', 'body', 'EOF', ')"'])).toBe('feat: c')
    expect(commitOf(['git commit -m "first"', 'git commit -m "second"'])).toBe('second')
    expect(commitOf(['git add .', 'npm test'])).toBeNull()
  })

  test('a plan reads each task\'s commit; the branch\'s subjects mark tasks built and count them done', () => {
    const plan = readPlan(PLAN)!
    expect(plan.tasks.map(one => one.commit)).toEqual(['feat(vault): journal entry model', 'feat(vault): journal store', 'feat(vault): journal screen', null])
    expect(plan.done).toBe(1)
    const built = withCommits(plan, new Set(['feat(vault): journal entry model', 'feat(vault): journal screen', 'chore: unrelated']))
    expect(built.done).toBe(3)
    expect(built.tasks.map(one => one.isCommitted)).toEqual([true, false, true, false])
    expect(planProgress(built)).toBe('3/4 tasks done (2 by their commit on the branch, boxes not ticked)')
    expect(planProgress(plan)).toBe('1/4 tasks done')
  })

  test('a plan check from a task applies once the task\'s commit is on the branch', () => {
    const plan = withCommits(readPlan(PLAN)!, new Set(['feat(vault): journal entry model']))
    expect(isPlanCheckDue({ from: 'Task 1' }, plan)).toBe(true)
    expect(isPlanCheckDue({ from: 'Task 3' }, plan)).toBe(false)
  })

  test('a task once built by its commit stays built when the base moves past that commit', () => {
    const built = withCommits(readPlan(PLAN)!, new Set(['feat(vault): journal entry model']))
    const later = withCommits(built, new Set(['feat(vault): journal screen']))
    expect(later.tasks.map(one => one.isCommitted)).toEqual([true, false, true, false])
    expect(later.done).toBe(3)
  })

  test('at a stop, the commits on the branch move the plan\'s progress on the bar', async ($, on) => {
    const w = world(on); await start($)
    w.files['/repo/docs/superpowers/plans/vault.md'] = PLAN
    await edit($, '/repo/docs/superpowers/plans/vault.md')
    expect(loopOf(w).work?.plan?.done).toBe(1)
    w.outputs['#plan-commits'] = 'feat(vault): journal screen\nfeat(vault): journal entry model\n'
    change(w, 'lib/journal.dart')
    await stop($)
    expect(loopOf(w).work?.plan?.done).toBe(3)
    expect(w.scriptArgs['plan-commits']).toEqual(['b0'])
  })

  test('a Commit step that gives its message as a code span: **Step N: Commit** `msg`, or **Commit:** `msg`', () => {
    const subject = 'SIS-00000xx feat(vault): the Notes page by date, with a calendar view and search [skip ci]'
    expect(commitOf([`- [x] **Step 5: Commit** \`${subject}\``])).toBe(subject)
    expect(commitOf(['- [ ] **Commit:** `fix: b`'])).toBe('fix: b')
    expect(commitOf(['- [ ] **Step 3: Commit** `git commit -m "feat: c"`'])).toBe('feat: c')
    // Prose that names a file to commit is no message.
    expect(commitOf(['Then commit `lib/journal.dart` with the rest.'])).toBeNull()
    const plan = readPlan(['### Task 1: Notes page', `- [ ] **Step 5: Commit** \`${subject}\``, '### Task 2: Note page', '- [ ] **Step 3: Commit** `feat: note page`'].join('\n'))!
    expect(withCommits(plan, new Set([subject])).done).toBe(1)
  })

  test('a plan an earlier devloop stored, with no commit read for any task, is read again for them at the next stop', async ($, on) => {
    const w = world(on)
    const tasks = readPlan(PLAN)!.tasks.map(({ commit: _commit, ...one }) => one)
    const plan = { path: 'docs/superpowers/plans/vault.md', hash: 'old', done: 1, total: 4, tasks, settings: null }
    w.store['loop:/repo'] = { shape: 'loop-13', value: { ...FRESH, root: '/repo', sessionId: 's1', work: { ...FRESH.work, mode: 'feature', isPinned: true, reason: 'a plan', at: 0, plan, declined: {}, pending: null } } }
    w.files['/repo/docs/superpowers/plans/vault.md'] = PLAN
    await start($)
    w.outputs['#plan-commits'] = 'feat(vault): journal screen\nfeat(vault): journal entry model\n'
    change(w, 'lib/journal.dart')
    await stop($)
    expect(loopOf(w).work?.plan?.done).toBe(3)
  })
})

describe('the bar does not read as nothing built or nothing tested', () => {
  const cfg: Config = { ...DEFAULTS, verify: [{ run: 'npm test', profile: 'full', when: null }] }

  test('after an edit, the tests part says how long ago they last passed', () => {
    const loop = { ...FRESH, changed: ['src/a.ts'], isDirty: true, verify: { ...FRESH.verify, status: 'pass', at: 1000 } } as Loop
    expect(barParts(loop, cfg, [], 1000 + 3 * 3_600_000)?.tests).toEqual({ text: 'not run since the last change (passed 3h 0m ago)', color: 'warning' })
  })

  test('a feature build\'s review waits for the end of the plan, said as such', () => {
    const plan = { path: 'docs/plans/x.md', hash: 'h', done: 11, total: 14, tasks: [], settings: null }
    const loop = { ...FRESH, changed: ['src/a.ts'], tree: 't', work: { ...FRESH.work, mode: 'feature', isPinned: false, reason: '', at: 0, plan, declined: {}, pending: null } } as unknown as Loop
    expect(barParts(loop, cfg, [])?.review).toEqual({ text: 'at the end of the plan (11/14 tasks)', color: 'subtle' })
  })
})

describe('/devloop base: a person measures the change from a commit the branch holds', () => {
  test('shown to anyone, with the plan\'s base named; moved only by a person; audited; reset undoes it', async ($, on) => {
    const w = world(on); await start($)
    change(w, 'src/a.ts')
    await stop($)
    expect(await devloop($, 'base')).toContain('The change is measured from b0')
    expect(await devloop($, 'base abc123', { kind: 'sdk' })).toContain('The base is a person\'s to move')
    w.outputs['#check-base'] = 'no\n'
    expect(await devloop($, 'base nope')).toContain('nope is not a commit this branch holds')
    const full = 'c'.repeat(40)
    w.outputs['#check-base'] = `${full}\n`
    w.base = full
    w.answer = 'Keep the base'
    expect(await devloop($, 'base cccc')).toContain('The base stays where it was.')
    expect(loopOf(w).base).toBeNull()
    w.answer = 'Measure from there'
    expect(await devloop($, 'base cccc')).toContain(`The change is now measured from ${full.slice(0, 10)}`)
    expect(w.questions.some(q => q.includes('Commits before it leave this change'))).toBe(true)
    expect(loopOf(w).base).toBe(full)
    expect(JSON.stringify(w.store)).toContain('base-set')
    w.base = 'b0'
    expect(await devloop($, 'base reset')).toContain('measured from where')
    expect(loopOf(w).base).toBeNull()
  })

  test('a commit older than where the branch left the default branch is not kept', async ($, on) => {
    const w = world(on); await start($)
    change(w, 'src/a.ts')
    await stop($)
    w.outputs['#check-base'] = `${'d'.repeat(40)}\n`
    w.answer = 'Measure from there'
    expect(await devloop($, 'base dddd')).toContain('is older than where')
    expect(loopOf(w).base).toBeNull()
  })
})
