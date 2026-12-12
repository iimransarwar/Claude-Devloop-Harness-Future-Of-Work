import { describe, expect, test } from 'claude-code/testing'

import { isOpenAt, keptAsks } from '../../hooks/asks'
import { change, edit, prompt, start, stop, world } from '../world'
import type { Dollar, World } from '../world'

// Review finding F7 on specs/request-coverage: a tree that could not be read
// says nothing about whether the change is still open, so it must never start
// the kept messages over. The person decided this on 2026-12-12; it replaces
// the spec's "a failed refresh is kept as before the first edit".

type Ask = { text: string; at: number; isOpen: boolean; isCut: boolean }

const asksOf = (w: World): Ask[] => (w.store['loop:/repo'] as { value?: { asks?: Ask[] } } | undefined)?.value?.asks ?? []
const ask = (text: string, isOpen: boolean): Ask => ({ text, at: 1, isOpen, isCut: false })

async function firstEdit($: Dollar, w: World): Promise<void> {
  w.files['/repo/src/charge.ts'] = 'export const charge = 1'
  await edit($, '/repo/src/charge.ts')
  change(w, 'src/charge.ts')
  expect((await stop($)).block).toBeUndefined()
}

describe('request coverage: a tree that could not be read', () => {
  test('a read tree decides by its changed files; an unread one by the kept messages', async () => {
    const kept = [ask('add a reset link', false), ask('also lock the account', true)]
    // Read: the files decide, whatever is kept.
    expect(isOpenAt(['src/a.ts'], true, [])).toBe(true)
    expect(isOpenAt([], true, kept)).toBe(false)
    // Unread: a change known to be open stays open, and nothing kept from after an edit means none is.
    expect(isOpenAt([], false, kept)).toBe(true)
    expect(isOpenAt(['src/a.ts'], false, [])).toBe(true)
    expect(isOpenAt([], false, [ask('add a reset link', false)])).toBe(false)
    // So the list is added to, not replaced.
    const next = keptAsks(kept, ask('one more thing', isOpenAt([], false, kept)))
    expect(next.map(one => one.text)).toEqual(['add a reset link', 'also lock the account', 'one more thing'])
  })

  test('through the hooks: a prompt that arrives while the tree cannot be read keeps the request', async ($, on) => {
    const w = world(on)
    await start($)
    await prompt($, 'add a reset link')
    await firstEdit($, w)
    await prompt($, 'also lock the account after five tries')
    // The last look saw no changed file, and now git cannot be read at all.
    w.changed = []
    w.tree = 't0'
    await stop($)
    w.isSnapshotBroken = true
    await prompt($, 'one more thing')
    expect(asksOf(w).map(one => one.text)).toEqual(['add a reset link', 'also lock the account after five tries', 'one more thing'])
    // Readable again with nothing changed: the change is over, and the next prompt starts a new set.
    w.isSnapshotBroken = false
    await prompt($, 'rename the helper')
    expect(asksOf(w).map(one => one.text)).toEqual(['rename the helper'])
  })
})
