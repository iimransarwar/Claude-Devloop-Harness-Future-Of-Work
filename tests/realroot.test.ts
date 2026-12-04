// A repository reached through a link (macOS: /var and /tmp lead to
// /private/var and /private/tmp): a path the file system gives by its real
// spelling is still the repository's, and judged as such. Each enforcement
// point gives `Where` the root's real place (`realRoot`) beside the root as
// the session spells it.

import { describe, expect, test } from 'claude-code/testing'

import { DEFAULTS } from '../hooks/config'
import type { Config } from '../hooks/config'
import { judgeCall, statelessLoop } from '../hooks/enforce'
import type { CallFacts } from '../hooks/enforce'
import { place, whereOf } from '../hooks/rules'
import type { Placed, Where } from '../hooks/rules'
import { bash, change, CONFIG, edit, start, stop, world } from './world'

const ROOT = '/var/folders/x/T/w/repo'
const REAL = '/private/var/folders/x/T/w/repo'
const CFG: Config = { ...DEFAULTS, secrets: [...DEFAULTS.secrets, 'config/secrets/**'] }
const linked = whereOf(ROOT, ROOT, { realRoot: REAL })

/** Where a path leads as the command line's reader says: `src/keys` is a link to `config/secrets`, and the root's real place is REAL. */
const realOf = (path: Placed, where: Where): Placed[] => {
  if (path.abs === null) {
    return []
  }
  const real = path.abs.replace(ROOT, REAL).replace(`${REAL}/src/keys/`, `${REAL}/config/secrets/`)

  return real === path.abs ? [] : [place(real, null, where)]
}
const facts = (where: Where): CallFacts => ({ cfg: CFG, isOptedIn: true, where, loop: statelessLoop('idle'), realOf: path => realOf(path, where), readText: () => null })
const rulesOf = (where: Where, tool: string, input: Record<string, unknown>): string[] => judgeCall({ tool, input }, facts(where)).map(one => one.rule)

describe('a repository whose path runs through a link', () => {
  test('a path under the root\'s real place is placed in the repository', () => {
    expect(place(`${REAL}/config/secrets/token.txt`, null, linked).rel).toBe('config/secrets/token.txt')
    expect(place(REAL, null, linked).rel).toBe('')
    // Under the root as spelled, as before; and outside both, outside.
    expect(place(`${ROOT}/src/a.ts`, null, linked).rel).toBe('src/a.ts')
    expect(place('/private/var/folders/x/T/w/other/a.ts', null, linked).rel).toBeNull()
  })

  test('a read through a link into the secrets folder is refused, the link followed to the real place', () => {
    expect(rulesOf(linked, 'Read', { file_path: `${ROOT}/src/keys/token.txt` })).toContain('secret')
  })

  test('a command that moves to the real place of the secrets folder and reads it is refused', () => {
    expect(rulesOf(linked, 'Bash', { command: `cd ${REAL}/config && cat secrets/token.txt` })).toContain('secret')
    expect(rulesOf(linked, 'Bash', { command: `cd -P ${REAL}/config/secrets; cat token.txt` })).toContain('secret')
  })

  test('rm -rf of the repository, or of a temporary folder holding it, by its real place is refused', () => {
    const tmp = whereOf('/tmp/w/repo', '/tmp/w/repo', { realRoot: '/private/tmp/w/repo' })
    expect(rulesOf(tmp, 'Bash', { command: 'rm -rf /private/tmp/w/repo' })).toContain('destructive')
    expect(rulesOf(tmp, 'Bash', { command: 'rm -rf /private/tmp/w' })).toContain('destructive')
    // A temporary folder that does not hold it is still a tidy-up.
    expect(rulesOf(tmp, 'Bash', { command: 'rm -rf /private/tmp/elsewhere' })).not.toContain('destructive')
  })
})

describe('the session\'s guard, the root spelled through a link', () => {
  test('a command that moves into the secrets folder by a link to the root and names a file not there yet is refused', async ($, on) => {
    const w = world(on, { ...CONFIG, secrets: [...DEFAULTS.secrets, 'config/secrets/**'] })
    w.links['/alias'] = '/repo'
    w.files['/repo/config/secrets/token.txt'] = 'not a real token'
    await start($)
    // The file is not there, nor its folder: where it would land is found from the nearest place that is, its links followed.
    expect((await bash($, 'cd /alias/config/secrets && cat env.d/token.txt')).deny).toMatch(/secret/)
    expect((await bash($, 'cd /alias/config/secrets && cat token.txt')).deny).toMatch(/secret/)
  })

  test('a push from the root\'s real spelling is a push from the repository: the gate judges it (review F4)', async ($, on) => {
    const w = world(on); await start($)
    w.files['/repo/src/a.ts'] = 'export const a = 1'; await edit($, '/repo/src/a.ts'); change(w, 'src/a.ts'); await stop($)
    // The repository's folder is a link: its real place holds what it holds.
    w.links['/repo'] = '/real/repo'
    w.files['/real/repo/src/a.ts'] = 'export const a = 1'
    expect((await bash($, 'cd /real/repo && git push -u origin feature')).deny).toMatch(/Review round 1 of 2 started/)
  })
})
