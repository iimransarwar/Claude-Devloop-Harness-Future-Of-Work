// What a running check has printed so far, for the Tests tab (0.17.0): how
// many tests its runner marked passed and failed, the failing ones named, and
// its last few lines. Pure: background.ts feeds it the output as it arrives,
// a piece at a time, and keeps what it shows where the pane reads it.
// Everything here is text the checked code wrote: each line shown is cleaned
// and cut, and none of it goes to the agent.

import type { CheckProgress } from '../types'
import { cleanUntrusted } from './followup'

/** The last lines kept, the most failing tests named, and the characters each line shows. */
export const TAIL_LINES = 5
export const NAMED_FAILING = 3
const LINE_CHARS = 160

/** A line longer than this is no runner's own line: it is not counted, and an unfinished one is kept to this. */
const LONGEST = 2000

/** The most failing names remembered to count each once: past it, each further line marked failed counts. */
const REMEMBERED = 5000

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

/** A line a runner marks passed: bun's `(pass)`, TAP's and many scripts' `ok`, `✓`, go's `--- PASS:`, Gradle's and pytest's `PASSED`. */
const PASSED: readonly RegExp[] = [/^\(pass\)\s+\S/, /^ok\s+\S/, /^[✓✔√]\s*\S/, /^--- PASS:\s+\S/, /^\S.* > .+ PASSED$/, /^\S+::\S+\s+PASSED\b/]

/** A line a runner marks failed, with the test it names. `not ok` is read before `ok`. */
const FAILED: readonly RegExp[] = [
  /^\(fail\)\s+(.+?)(?:\s+\[[\d.]+m?s\])?$/,
  /^not ok\s+\d*\s*-?\s*(.+)$/,
  /^FAILED\s+(\S+::\S+)/,
  /^(\S+::\S+)\s+FAILED\b/,
  /^FAIL\s+(.+)$/,
  /^[✗✕×✖]\s+(.+)$/,
  /^--- FAIL:\s+(\S+)/,
  /^(\S.* > .+) FAILED$/,
]

/** A runner's summary, not a test: go's package line (`ok  pkg 0.01s`, `FAIL pkg 0.01s`), or a marker and a number (`FAIL: 0`). */
const SUMMARY = /^(?:ok|FAIL)\s+\S+\s+(?:[\d.]+m?s|\(cached\))\s*$/

/** A name that is only a count or a time names no test. */
const NO_NAME = /^[\d\s.,:;%/()[\]-]*$/

/** What a running check has printed so far, as read: what it shows, and what reading the next piece needs. */
export type Reading = CheckProgress & {
  /** The line it has not finished yet, raw, kept to 2,000 characters. */
  partial: string
  /** The unfinished line ran past 2,000 characters: when it ends, it counts for nothing. */
  isLong: boolean
  /** The failing tests counted so far, so a runner's summary that names them again counts none twice. */
  seen: Set<string>
}

export const NOTHING_YET: CheckProgress = { lines: 0, passed: 0, failed: 0, failing: [], tail: [] }

/** A fresh reading, for a run that has printed nothing. */
export const startReading = (): Reading => ({ ...NOTHING_YET, failing: [], tail: [], partial: '', isLong: false, seen: new Set() })

/** One line as text: its last carriage-return frame, tabs as spaces, colour codes and control characters gone; not cut. */
function plain(raw: string): string {
  const frame = raw.split('\r').filter(one => one.trim() !== '').pop() ?? ''

  return cleanUntrusted(frame.replace(/\t/g, ' ').replace(ANSI, ''), LONGEST)
}

/** What a line names when its runner marked it failed; null when it is not so marked. */
function failedName(line: string): string | null {
  if (SUMMARY.test(line)) {
    return null
  }
  for (const pattern of FAILED) {
    const found = pattern.exec(line)
    if (found !== null) {
      const name = (found[1] ?? '').trim()

      return NO_NAME.test(name) ? null : name
    }
  }

  return null
}

/** Whether a line is one its runner marked passed. */
const isPassed = (line: string): boolean => !SUMMARY.test(line) && PASSED.some(pattern => pattern.test(line))

/** The reading after a further piece of output. */
export function progressAfter(before: Reading, piece: string): Reading {
  const text = `${before.partial}${piece}`
  const parts = text.split('\n')
  const rest = parts.pop() ?? ''
  const isLong = parts.length === 0 ? before.isLong || rest.length > LONGEST : rest.length > LONGEST
  let { passed, failed } = before
  const failing = [...before.failing]
  const seen = before.seen
  // The tail's last line was the unfinished one: taken off, and put back below as it now stands.
  const tail = before.tail.slice(0, plain(before.partial) === '' ? undefined : -1)
  for (const [i, raw] of parts.entries()) {
    const line = plain(raw)
    if (line === '') {
      continue
    }
    tail.push(cleanUntrusted(line, LINE_CHARS))
    // The first finished line is the unfinished one of before: past 2,000 characters then, it counts for nothing.
    if (raw.length > LONGEST || (i === 0 && before.isLong)) {
      continue
    }
    const name = failedName(line)
    if (name !== null) {
      if (!seen.has(name)) {
        failed += 1
        if (seen.size < REMEMBERED) {
          seen.add(name)
        }
        if (failing.length < NAMED_FAILING) {
          failing.push(cleanUntrusted(name, LINE_CHARS))
        }
      }
    } else if (isPassed(line)) {
      passed += 1
    }
  }
  const partial = rest.length > LONGEST ? rest.slice(0, LONGEST) : rest
  const unfinished = cleanUntrusted(plain(partial), LINE_CHARS)

  return {
    lines: before.lines + parts.length,
    passed,
    failed,
    failing,
    tail: [...tail.slice(-(unfinished === '' ? TAIL_LINES : TAIL_LINES - 1)), ...(unfinished === '' ? [] : [unfinished])],
    partial,
    isLong,
    seen,
  }
}

/** What a reading shows: the part the Tests tab reads. */
export const shownOf = (reading: Reading): CheckProgress => ({ lines: reading.lines, passed: reading.passed, failed: reading.failed, failing: reading.failing, tail: reading.tail })

/** The Tests tab's lines for a running check's progress, indented under its row. */
export function progressText(progress: CheckProgress): { text: string; isFailing?: boolean; isQuoted?: boolean }[] {
  const marked = progress.passed + progress.failed === 0
    ? `${progress.lines} line${progress.lines === 1 ? '' : 's'} printed so far, no test marked passed or failed yet`
    : `So far: ${progress.passed} passed, ${progress.failed} failed (as its output marked them) · ${progress.lines} lines printed`

  return [
    { text: `    ${marked}`, isFailing: progress.failed > 0 },
    ...(progress.failing.length === 0 ? [] : [
      { text: `    Failing so far (quoted from its output)${progress.failed > progress.failing.length ? `, the first ${progress.failing.length} of ${progress.failed}` : ''}:`, isFailing: true },
      ...progress.failing.map(one => ({ text: `    - ${one}`, isFailing: true })),
    ]),
    ...(progress.tail.length === 0 ? [] : [
      { text: '    Latest output (quoted):', isQuoted: true },
      ...progress.tail.map(one => ({ text: `      ${one}`, isQuoted: true })),
    ]),
  ]
}
