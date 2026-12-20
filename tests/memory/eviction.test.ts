// The memory's eviction when it is full of repeats (review finding F1 on
// specs/memory): what is new is still taken in, and a person's lesson still
// outlives everything else.

import { describe, expect, test } from 'claude-code/testing'

import { EMPTY_MEMORY, MEMORY_ITEMS, remember } from '../../hooks/memory'
import type { Memory, MemoryItem } from '../../hooks/memory'

const D1 = Date.UTC(2026, 10, 1, 12)

const item = (key: string, count: number, at: number, person?: true): MemoryItem => ({
  kind: person === true ? 'lesson' : 'verify-fail', key, count, first: at, last: at, times: [at], details: ['a line'], ...(person === true ? { person } : {}),
})

const full = (make: (i: number) => MemoryItem): Memory => ({ ...EMPTY_MEMORY, items: Array.from({ length: MEMORY_ITEMS }, (_, i) => make(i)) })

describe('memory eviction', () => {
  test('a memory full of items seen twice or more still takes in a new one, and the least seen, oldest of the others goes', () => {
    // Item 0 is the oldest of those seen twice; every other was seen three times.
    const memory = full(i => item(`check ${i}`, i === 0 ? 2 : 3, D1 + i * 1000))
    const after = remember(memory, { at: D1 + 5_000_000, kind: 'verify-fail', key: 'a new check', detail: 'it failed' })
    const keys = after.items.map(one => one.key)
    expect(keys).toHaveLength(MEMORY_ITEMS)
    expect(keys).toContain('a new check')
    expect(keys).not.toContain('check 0')
    expect(keys).toContain('check 1')
  })

  test('the next new one takes the place of the last new one, never of a repeat', () => {
    const memory = full(i => item(`check ${i}`, 3, D1 + i * 1000))
    const once = remember(memory, { at: D1 + 5_000_000, kind: 'verify-fail', key: 'first new', detail: 'it failed' })
    const twice = remember(once, { at: D1 + 6_000_000, kind: 'verify-fail', key: 'second new', detail: 'it failed' })
    const keys = twice.items.map(one => one.key)
    expect(keys).toHaveLength(MEMORY_ITEMS)
    expect(keys).toContain('second new')
    expect(keys).not.toContain('first new')
    // One repeat went for the first new one; no other did for the second.
    expect(keys.filter(key => key.startsWith('check ')).length).toBe(MEMORY_ITEMS - 1)
  })

  test('a new item goes when everything else is a person\'s lesson: a person\'s lesson is never the one while another remains', () => {
    const memory = full(i => item(`lesson ${i}`, 2, D1 + i * 1000, true))
    const after = remember(memory, { at: D1 + 5_000_000, kind: 'verify-fail', key: 'a new check', detail: 'it failed' })
    const keys = after.items.map(one => one.key)
    expect(keys).toHaveLength(MEMORY_ITEMS)
    expect(keys).not.toContain('a new check')
    expect(keys).toContain('lesson 0')
  })
})
