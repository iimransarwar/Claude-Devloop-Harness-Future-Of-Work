// What a repository has seen, kept past the ledger's 300 entries
// (specs/memory): one item per kind, key and whether a person typed it, for
// the kinds /devloop learn groups and for a handoff's dead ends; the eviction
// past 1,000 items; and the memory as ledger entries, so the repeats are
// computed as they always were. Pure: no `$`; hooks/state.ts reads and writes
// `memory:<root>`.

import { groupOf, weightOf } from './ledger'
import type { Entry } from './ledger'
import { firstLine } from './records'

/** One remembered kind and key: its occurrences, their newest times and first lines. */
export type MemoryItem = {
  kind: string
  key: string
  /** Occurrences, 1 or more: one call to record is one. */
  count: number
  first: number
  last: number
  /** The newest `MEMORY_TIMES` occurrence times, oldest first. */
  times: number[]
  /** The newest `MEMORY_DETAILS` distinct first lines, oldest first. */
  details: string[]
  /** Set on the item that holds a person's `/devloop lesson` occurrences, and only there. */
  person?: true
}

/** `memory:<root>` as stored. */
export type Memory = { shape: 'memory-1'; items: MemoryItem[] }

export const EMPTY_MEMORY: Memory = { shape: 'memory-1', items: [] }

/** Items kept, at most. */
export const MEMORY_ITEMS = 1000
/** Occurrence times kept per item. */
export const MEMORY_TIMES = 50
/** Distinct first lines kept per item. */
export const MEMORY_DETAILS = 3
/** The memory source's length, at most. */
export const RECALL_CHARS = 1000

const isItem = (one: unknown): one is MemoryItem => {
  const item = one as Partial<MemoryItem> | null

  return typeof item === 'object' && item !== null && typeof item.kind === 'string' && typeof item.key === 'string' && typeof item.count === 'number'
    && typeof item.first === 'number' && typeof item.last === 'number' && Array.isArray(item.times) && Array.isArray(item.details)
}

/** The stored memory, or null for nothing or another shape; an item that does not read is left out. */
export function memoryOf(stored: unknown): Memory | null {
  const one = stored as Partial<Memory> | null | undefined
  if (one === undefined || one === null || typeof one !== 'object' || one.shape !== 'memory-1' || !Array.isArray(one.items)) {
    return null
  }
  const items = one.items.filter(isItem)

  return { shape: 'memory-1', items: items.length === one.items.length ? one.items : items }
}

/** Whether an entry of this kind is remembered: a kind learn groups, or a handoff's dead end. */
export const isRemembered = (kind: string, key: string): boolean => kind === 'dead-end' || groupOf({ at: 0, kind, key, detail: '' }) !== null

/** The newest distinct first lines with one more: a line already there moves to the newest place; an empty one changes nothing. */
function withDetail(details: readonly string[], line: string): string[] {
  return line === '' ? [...details] : [...details.filter(one => one !== line), line].slice(-MEMORY_DETAILS)
}

/**
 * One item goes while there are more than `MEMORY_ITEMS`: among the items
 * not marked `person` (all of them when every one is), the lowest count;
 * among those, the oldest `last`; among those, the one remembered first.
 */
function evicted(items: readonly MemoryItem[]): MemoryItem[] {
  let kept = [...items]
  while (kept.length > MEMORY_ITEMS) {
    const hasOthers = kept.some(one => one.person !== true)
    let gone = -1
    kept.forEach((one, i) => {
      if (hasOthers && one.person === true) {
        return
      }
      const worst = kept[gone]
      if (worst === undefined || one.count < worst.count || (one.count === worst.count && one.last < worst.last)) {
        gone = i
      }
    })
    kept = kept.filter((_, i) => i !== gone)
  }

  return kept
}

/**
 * The memory with one occurrence folded in, and at most `MEMORY_ITEMS`
 * items: the item of its kind, key and person counts it, or a new one is
 * made. The same memory when the kind is not remembered.
 */
export function remember(memory: Memory, one: { at: number; kind: string; key: string; detail: string; person?: true }): Memory {
  if (!isRemembered(one.kind, one.key)) {
    return memory
  }
  const isPerson = one.person === true
  const person = isPerson ? { person: true as const } : {}
  const line = firstLine(one.detail, 300)
  const found = memory.items.findIndex(item => item.kind === one.kind && item.key === one.key && (item.person === true) === isPerson)
  const was = memory.items[found]
  if (was !== undefined) {
    const next: MemoryItem = {
      kind: was.kind, key: was.key, count: was.count + 1, first: was.first, last: one.at, times: [...was.times, one.at].slice(-MEMORY_TIMES), details: withDetail(was.details, line), ...person,
    }

    return { shape: 'memory-1', items: evicted(memory.items.map((item, i) => (i === found ? next : item))) }
  }
  const made: MemoryItem = { kind: one.kind, key: one.key, count: 1, first: one.at, last: one.at, times: [one.at], details: withDetail([], line), ...person }

  return { shape: 'memory-1', items: evicted([...memory.items, made]) }
}

/**
 * The memory made from a ledger, for a repository with none stored: each
 * entry of a remembered kind folded in, in order, one with a `count` as that
 * many occurrences at its time, none marked `person` (the ledger does not
 * say who typed a lesson).
 */
export function seedMemory(entries: readonly Entry[]): Memory {
  let memory = EMPTY_MEMORY
  for (const entry of entries) {
    for (let n = weightOf(entry); n > 0; n -= 1) {
      memory = remember(memory, { at: entry.at, kind: entry.kind, key: entry.key, detail: entry.detail })
    }
  }

  return memory
}

/**
 * The memory as ledger entries, oldest first, for the repeats: for each item
 * of a kind learn groups, one entry per kept time, and one more at `first`
 * standing for the occurrences whose times are not kept. The newest entries
 * carry the kept first lines in order; every older one the oldest kept.
 */
export function memoryEntries(memory: Memory): Entry[] {
  const all = memory.items.flatMap(item => {
    if (groupOf({ at: 0, kind: item.kind, key: item.key, detail: '' }) === null) {
      return []
    }
    const extra = item.count - item.times.length
    const bare: { at: number; count?: number }[] = [...(extra > 0 ? [{ at: item.first, count: extra }] : []), ...item.times.map(at => ({ at }))]

    return bare.map((one, i): Entry => {
      const fromNewest = bare.length - 1 - i
      const detail = (fromNewest < item.details.length ? item.details[item.details.length - 1 - fromNewest] : item.details[0]) ?? ''

      return { at: one.at, kind: item.kind, key: item.key, detail, ...(one.count === undefined ? {} : { count: one.count }) }
    })
  })

  return all.sort((a, b) => a.at - b.at)
}
