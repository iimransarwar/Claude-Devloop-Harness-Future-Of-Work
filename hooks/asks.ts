// What the person asked for, kept with the change (specs/request-coverage):
// a prompt as an `Ask`, the list within its limits, and the list as the
// `REQUEST` file a reviewer cites. Pure: no `$`.

import type { Ask } from '../types'

import { ownWords } from './grounding'

/** The most of a prompt's typed words that is kept. */
export const ASK_OWN_CHARS = 12_000
/** The most of a prompt's pasted text that is kept, all its pastes together. */
export const ASK_PASTE_CHARS = 4_000
/** How many prompts from before the first edit are kept: the latest. */
export const ASKS_BEFORE = 5
/** How many prompts from after the first edit are kept: the latest. */
export const ASKS_AFTER = 20

/** A paste as Claude Code wraps it; the closing tag may repeat the attributes. */
const PASTE = /<pasted_content\b[^>]*>([\s\S]*?)<\/pasted_content\b[^>]*>/gi

/**
 * A prompt as it is kept: the words the person typed, then any pasted text
 * under its marker line, each cut at its limit with a line that says so.
 * Tagged blocks nobody typed (a system reminder, a task notification) are
 * left out. Null when nothing of the person's is left.
 */
export function askOf(text: string, at: number, isOpen: boolean): Ask | null {
  const pasted = [...text.matchAll(PASTE)].map(one => (one[1] ?? '').trim()).filter(one => one !== '').join('\n')
  const words = ownWords(text.replace(PASTE, ' '))
  if (words === '' && pasted === '') {
    return null
  }
  const isWordsCut = words.length > ASK_OWN_CHARS
  const isPasteCut = pasted.length > ASK_PASTE_CHARS
  const lines = [
    ...(words === '' ? [] : [isWordsCut ? words.slice(0, ASK_OWN_CHARS) : words]),
    ...(isWordsCut ? [`[message cut: ${ASK_OWN_CHARS} of ${words.length} characters kept]`] : []),
    ...(pasted === '' ? [] : [isPasteCut ? `[pasted text cut: ${ASK_PASTE_CHARS} of ${pasted.length} characters kept]` : '[pasted text]', pasted.slice(0, ASK_PASTE_CHARS)]),
  ]

  return { text: lines.join('\n'), at, isOpen, isCut: isWordsCut || isPasteCut }
}

/**
 * Whether a prompt arrives with a change open. A tree that was read decides
 * by its changed files. One that could not be read says nothing either way,
 * so a change known to be open (files last seen changed, or a message kept
 * from after an edit) stays open: a failed read never starts the kept
 * messages over (review finding F7).
 */
export const isOpenAt = (changed: readonly string[], isTreeRead: boolean, kept: readonly Ask[]): boolean =>
  changed.length > 0 || (!isTreeRead && kept.some(one => one.isOpen))

/**
 * The kept list with one more message. Before the first edit the latest
 * `ASKS_BEFORE` are kept, and a message that arrives with no change open
 * after one had been starts the list over: the last change is gone. After
 * the first edit those from before stay, and the latest `ASKS_AFTER` from
 * after are kept.
 */
export function keptAsks(before: readonly Ask[], ask: Ask): Ask[] {
  if (!ask.isOpen) {
    return before.every(one => !one.isOpen) ? [...before, ask].slice(-ASKS_BEFORE) : [ask]
  }

  return [...before.filter(one => !one.isOpen), ...[...before.filter(one => one.isOpen), ask].slice(-ASKS_AFTER)]
}

/**
 * The kept messages as the file a reviewer cites as `REQUEST:<line>`: a
 * header line for each message, then every line of its text, with nothing
 * between messages. Every line counts, from 1. Empty with no message.
 */
export function requestFile(asks: readonly Ask[]): string {
  return asks
    .flatMap((one, index) => [`[message ${index + 1}, ${one.isOpen ? 'after' : 'before'} the first edit]`, ...one.text.split('\n')])
    .join('\n')
}
