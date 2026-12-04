// The audit of 0.17.2 (a full run of the plugin, and a real agent driven
// against a throwaway repository): what it found the guard and the briefing
// got wrong.

import { describe, expect, test } from 'claude-code/testing'

import { DEFAULTS } from '../hooks/config'
import type { Config } from '../hooks/config'
import { briefing, isHandoffStale } from '../hooks/context'
import type { BriefFacts } from '../hooks/context'
import { judgeCall, statelessLoop } from '../hooks/enforce'
import type { CallFacts } from '../hooks/enforce'
import { landsOnDefault, readUnsaved, shipsOf, whereOf } from '../hooks/rules'
import type { Where } from '../hooks/rules'
import { bash, CONFIG, start, world } from './world'

const ENFORCE: Config = { ...DEFAULTS, mode: 'enforce' }
const facts = (where: Where): CallFacts => ({ cfg: ENFORCE, isOptedIn: true, where, loop: statelessLoop('idle'), realOf: () => [], readText: () => null })
const rulesOf = (where: Where, command: string): string[] => judgeCall({ tool: 'Bash', input: { command } }, facts(where)).map(one => one.rule)

describe('rm -rf of a folder in the repository that holds work git cannot bring back', () => {
  test('the listing (git status -z, never quoted): untracked and changed files are kept, a deletion alone is not', () => {
    expect(readUnsaved('?? src/new.ts\0 M src/a.ts\0A  src/b.ts\0 D src/gone.ts\0D  src/gone2.ts\0')).toEqual(['src/new.ts', 'src/a.ts', 'src/b.ts'])
    // A name with a space, a quote, a backslash or a newline is read as it is (review F5: the plain listing quotes it).
    expect(readUnsaved('?? src/my notes.md\0?? src/say "hi".md\0 M src/a\\b.ts\0?? src/two\nlines.md\0')).toEqual(['src/my notes.md', 'src/say "hi".md', 'src/a\\b.ts', 'src/two\nlines.md'])
  })

  test('refused when the folder holds untracked or changed files, named; allowed when it holds none', () => {
    const lost = whereOf('/repo', '/repo', { unsaved: { src: ['src/new.ts', 'src/a.ts'] } })
    expect(rulesOf(lost, 'rm -rf src')).toContain('destructive')
    expect(judgeCall({ tool: 'Bash', input: { command: 'rm -rf src' } }, facts(lost)).find(one => one.rule === 'destructive')?.reason).toMatch(/2 files git cannot bring back.*src\/new\.ts.*git stash push --include-untracked/)
    // Nothing there that git cannot restore (or ignored output, which git does not list): as before, allowed.
    expect(rulesOf(whereOf('/repo', '/repo', { unsaved: { src: [] } }), 'rm -rf src')).not.toContain('destructive')
    expect(rulesOf(whereOf('/repo', '/repo', { unsaved: { dist: [] } }), 'rm -rf dist')).not.toContain('destructive')
  })

  test('in a session: the guard lists what git cannot bring back under the folder and refuses', async ($, on) => {
    const w = world(on, { ...CONFIG, mode: 'enforce' })
    await start($)
    w.outputs['#unsaved'] = '?? src/my notes.md\0'
    expect((await bash($, 'rm -rf src')).deny).toMatch(/files? git cannot bring back.*src\/my notes\.md/)
    w.outputs['#unsaved'] = ''
    expect((await bash($, 'rm -rf src')).deny).toBeUndefined()
  })
})

describe('a fast-forward of the default branch to its own upstream ships nothing', () => {
  const lands = (command: string, branch = 'main') => shipsOf(command).filter(one => landsOnDefault(one, branch, 'main')).map(one => one.kind)

  test('git merge --ff-only of origin/main (or @{u}) on main lands nothing that is not on the remote already', () => {
    expect(lands('git merge --ff-only origin/main')).toEqual([])
    expect(lands('git merge --ff-only @{u}')).toEqual([])
    expect(lands('git merge --ff-only refs/remotes/origin/main')).toEqual([])
  })

  test('every other merge on main still ships: one that may make a merge commit (C2.1 F2), another source, or a source not known before it runs', () => {
    expect(lands('git merge origin/main')).toEqual(['merge'])
    expect(lands('git merge --ff-only --no-ff origin/main')).toEqual(['merge'])
    expect(lands('git merge --ff-only feature')).toEqual(['merge'])
    expect(lands('git merge --ff-only origin/feature')).toEqual(['merge'])
    expect(lands('git merge --ff-only origin/main feature')).toEqual(['merge'])
    expect(lands('git merge --ff-only FETCH_HEAD')).toEqual(['merge'])
    expect(lands('git merge --ff-only')).toEqual(['merge'])
    expect(lands('git merge --ff-only "$x"')).toEqual(['merge'])
    // Off the default branch a merge ships nothing, as before.
    expect(lands('git merge feature', 'feature-2')).toEqual([])
  })
})

describe('the cold-start briefing leaves out a handoff from before the change or older than three days', () => {
  const DAY = 24 * 60 * 60 * 1000
  const NOW = Date.parse('2026-12-04T10:00:00Z')
  const BASE: BriefFacts = { handoffTail: ['Objective: devloop 0.5.0'], phase: 'idle', spec: null, ready: [], failing: [], lastFailure: null, decisions: [], questions: [] }

  test('stale: written over three days ago, or before the open change began', () => {
    expect(isHandoffStale('## Handoff 2026-11-27T10:28:02Z (written by the builder)\nObjective: x', NOW, null)).toBe(true)
    expect(isHandoffStale(`## Handoff ${new Date(NOW - DAY).toISOString()} (facts only)\n`, NOW, null)).toBe(false)
    expect(isHandoffStale(`## Handoff ${new Date(NOW - DAY).toISOString()} (facts only)\n`, NOW, NOW - DAY / 2)).toBe(true)
    // No date to read: not judged stale.
    expect(isHandoffStale('Objective: x', NOW, null)).toBe(false)
  })

  test('a stale handoff is named by its date, not repeated', () => {
    const text = briefing({ ...BASE, handoffTail: [], staleHandoff: '2026-11-27' })
    expect(text).toContain('The last handoff (2026-11-27) is from before this change or over three days old, so it is not repeated here: /devloop handoff show prints it. Read the last few commits before you start.')
    expect(text).not.toContain('Objective: devloop 0.5.0')
    expect(briefing(BASE)).toContain('The end of the last handoff:\nObjective: devloop 0.5.0')
  })
})
