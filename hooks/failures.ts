// Which tests a failed check names (0.16.0): read from the check's own
// output first, which says exactly what this run failed; then, as a fallback
// for a quiet runner (`gradlew -q` prints only a count), from the JUnit XML
// reports written since the check started. Pure, but for the report script's
// text: state.ts runs it. Everything here is text the checked code wrote, so
// each line is cleaned and cut, and the reader is told it is quoted.

import type { CheckRecord } from '../types'
import { cleanUntrusted } from './followup'

/** The most failing tests a record names, and the most characters each line takes. */
export const MAX_FAILURES = 3
export const FAILURE_CHARS = 200

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

/** A line longer than this is no runner's failure line, and is not matched (the patterns would take quadratic time on it). */
const LONGEST = 2000

/** Jest's section headers that are not tests. */
const JEST_HEADERS = /^(?:console|deprecation warning|validation warning|validation error)\b/i

/** One line as a record keeps it: colour codes and control characters gone, cut to its length. */
const clean = (text: string): string => cleanUntrusted(text.replace(ANSI, ''), FAILURE_CHARS)

/** The first `max` distinct non-empty lines. */
function firstOf(found: readonly string[], max = MAX_FAILURES): string[] {
  return [...new Set(found.map(clean).filter(one => one !== ''))].slice(0, max)
}

/**
 * The failing tests a runner's own output names, in the order printed:
 * Gradle (`Class > method FAILED` and the line under it), Maven's failure
 * list, pytest's `FAILED`, go's `--- FAIL:`, Jest's `●`, Vitest's `FAIL`,
 * bun's `(fail)` and TAP's `not ok`. At most three, each cleaned.
 */
export function failedTestsIn(output: string): string[] {
  // Bounded work on any output: its first and last megabyte, and no line longer than 2,000 characters (a runner's own line is short).
  const text = output.length > 2_000_000 ? `${output.slice(0, 1_000_000)}\n${output.slice(-1_000_000)}` : output
  const lines = text.replace(ANSI, '').split('\n').map(line => (line.length > LONGEST ? '' : line))
  const found: string[] = []
  for (let i = 0; i < lines.length && found.length < MAX_FAILURES * 4; i += 1) {
    const line = lines[i] ?? ''
    const gradle = /^\s*(\S.*?) > (.+?) FAILED\s*$/.exec(line)
    if (gradle !== null) {
      const next = lines.slice(i + 1).find(one => one.trim() !== '')
      const detail = next !== undefined && /^\s+\S/.test(next) ? `: ${next.trim()}` : ''
      found.push(`${gradle[1]} > ${gradle[2]}${detail}`)
      continue
    }
    const maven = /^\[ERROR\]\s+([\w$.]+\.[\w$]+):(\d+)\s+(.*)$/.exec(line)
    if (maven !== null) {
      found.push(`${maven[1]}:${maven[2]} ${maven[3]}`)
      continue
    }
    const pytest = /^FAILED\s+(\S+::\S+)(?:\s+-\s+(.*))?$/.exec(line)
    if (pytest !== null) {
      found.push(pytest[2] === undefined ? pytest[1] ?? '' : `${pytest[1]}: ${pytest[2]}`)
      continue
    }
    const jest = /^\s*●\s+(.+?)\s*$/.exec(line)
    const named = /^\s*--- FAIL: (\S+)/.exec(line)
      ?? (jest !== null && !JEST_HEADERS.test(jest[1] ?? '') ? jest : null)
      ?? /^\s*FAIL\s+(\S+\s+>\s+.+?)\s*$/.exec(line)
      ?? /^\(fail\)\s+(.+?)(?:\s+\[[\d.]+m?s\])?\s*$/.exec(line)
      ?? /^not ok \d+\s+-\s+(.+?)\s*$/.exec(line)
    if (named !== null) {
      found.push(named[1] ?? '')
    }
  }

  return firstOf(found)
}

/** The five plain XML entities and numeric character references; nothing a DTD declares is expanded. */
function unescape(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (whole, hex: string) => fromCode(Number.parseInt(hex, 16), whole))
    .replace(/&#(\d{1,7});/g, (whole, dec: string) => fromCode(Number.parseInt(dec, 10), whole))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&amp;/g, '&')
}

const fromCode = (code: number, whole: string): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole)

/** An attribute's value, unescaped; '' when absent. */
const attr = (attrs: string, name: string): string => unescape(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(attrs)?.[1] ?? new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`).exec(attrs)?.[1] ?? '')

/**
 * The failing and erroring test cases of JUnit XML reports, in file order:
 * `class.name: <the first line of the message>`, with the first stack frame
 * in the test's own class when there is one. Read with patterns, never an
 * XML parser, so no entity a report declares is expanded. At most three.
 */
export function failedTestsInReports(files: readonly { path: string; text: string }[]): string[] {
  const found: string[] = []
  for (const file of files) {
    for (const one of file.text.slice(0, 262_144).matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const body = one[2] ?? ''
      const failure = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(body)
      if (failure === null) {
        continue
      }
      const cls = attr(one[1] ?? '', 'classname')
      const name = attr(one[1] ?? '', 'name')
      const text = unescape(failure[3] ?? '')
      const message = (attr(failure[2] ?? '', 'message') || text).split('\n').map(line => line.trim()).find(line => line !== '') ?? ''
      const simple = cls.split('.').pop() ?? cls
      const frame = text.split('\n').map(line => line.trim()).find(line => /^at\s/.test(line) && simple !== '' && line.includes(simple))
      found.push(`${cls === '' ? '' : `${cls}.`}${name}${message === '' ? '' : `: ${message}`}${frame === undefined ? '' : ` (${frame})`}`)
      if (found.length >= MAX_FAILURES * 4) {
        return firstOf(found)
      }
    }
  }

  return firstOf(found)
}

/** The marker the report script puts before each file it prints. */
const MARK = '@@devloop-report '

/** The report script's output as files: each marker line names one, its text follows. */
export function splitReports(stream: string): { path: string; text: string }[] {
  return stream.split(`\n${MARK}`).map((part, i) => (i === 0 ? part.replace(new RegExp(`^${MARK}`), '') : part)).filter(part => part.trim() !== '').map(part => {
    const end = part.indexOf('\n')

    return end === -1 ? { path: part.trim(), text: '' } : { path: part.slice(0, end).trim(), text: part.slice(end + 1) }
  })
}

/** `touch -t`'s stamp for a time, in UTC (the script runs touch with TZ=UTC0: no repeated daylight-saving hour), one second before it: CCYYMMDDhhmm.SS. */
export function stampOf(at: number): string {
  const d = new Date(at - 1000)
  const two = (n: number): string => String(n).padStart(2, '0')

  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}.${two(d.getUTCSeconds())}`
}

// The JUnit XML reports written since a check started ($1, a UTC touch -t
// stamp): regular files only (find does not follow links), inside the
// repository, dependency and tool folders left out, 2 MB in all. Each path is
// handed to head by find itself, never split from a list. It only reads; the
// stamp file is the system's temporary one.
export const TEST_REPORTS = `
# devloop:test-reports
stamp=$(mktemp 2>/dev/null) || exit 0
if TZ=UTC0 touch -t "$1" "$stamp" 2>/dev/null; then
  find . -maxdepth 8 '(' -name node_modules -o -name .git -o -name vendor -o -name .venv -o -name venv -o -name .gradle -o -name .tox -o -name __pycache__ ')' -prune -o -type f '(' -name 'TEST-*.xml' -o -name '*junit*.xml' ')' -newer "$stamp" -exec sh -c 'for file; do echo "@@devloop-report $file"; head -c 262144 -- "$file"; echo; done' devloop '{}' + 2>/dev/null | head -c 2000000
fi
rm -f -- "$stamp"
`

/** The failing tests as the agent and the person read them: labelled as quoted from the check's output or a report file. */
export function failuresText(failures: CheckRecord['failures'] | null | undefined, indent = ''): string {
  if (failures === null || failures === undefined || failures.tests.length === 0) {
    return ''
  }
  const from = failures.from === 'output' ? 'quoted from its output' : 'quoted from a JUnit report file written while it ran; another run may have written it'

  return [`${indent}Failing tests (${from}):`, ...failures.tests.map(one => `${indent}- ${one}`)].join('\n')
}
