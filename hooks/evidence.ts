// What the harness proves about the tree beside the checks, by reading git:
// credential shapes in the lines the change adds, the test files' content
// against what was approved, and files as the base branch has them.
// tests/smoke.sh runs these scripts against real git.

import type { EngineInterface } from 'claude-code'

import type { Evidence, Loop } from '../types'
import type { Config } from './config'
import { instructionGlobs, matches, matchesAny } from './rules'
import { hiddenOf } from './inject'
import { copiedRuns, hasMode, referenceLines } from './modes'
import { addedLines, scanCredentials } from './scan'
import { ADDED_LINES, BASE_FILE } from './scripts'

type Engine = EngineInterface
/** Where the repository is: the folder git runs in. */
type At = { root: string }

/** Runs one of the harness's own git scripts in the repository; null when it could not run. */
async function git($: Engine, at: At, script: string, args: readonly string[], timeoutMs = 30_000): Promise<{ code: number; out: string } | null> {
  const ran = await $.process.run(['bash', '-c', script, 'devloop', ...args], { cwd: at.root, timeoutMs }).catch(() => null)

  return ran === null ? null : { code: ran.exitCode, out: ran.stdout }
}


const TEST_FILES = `
# devloop:test-files
git -c core.quotePath=false ls-files -co --exclude-standard 2>/dev/null | head -20000
`

const TEST_HASHES = `
# devloop:test-hashes
for f in "$@"; do
  if [ -f "$f" ]; then echo "$(git hash-object -- "$f") $f"; fi
done
`


/**
 * The content hash of every file matching the policy's `tests`, tracked or
 * new (ignored files left out), by path; null when git cannot say.
 */
export async function testHashesOf($: Engine, at: At, cfg: Config): Promise<Record<string, string> | null> {
  const listed = await git($, at, TEST_FILES, [])
  if (listed === null || listed.code !== 0) {
    return null
  }
  const files = listed.out.split('\n').filter(file => file !== '' && matchesAny(file, cfg.tests))
  const out: Record<string, string> = {}
  for (let i = 0; i < files.length; i += 200) {
    const hashed = await git($, at, TEST_HASHES, files.slice(i, i + 200), 60_000)
    if (hashed === null) {
      return null
    }
    for (const line of hashed.out.split('\n')) {
      const cut = line.indexOf(' ')
      if (cut > 0) {
        out[line.slice(cut + 1)] = line.slice(0, cut)
      }
    }
  }

  return out
}

/** A file as the base branch has it; null when the base has none (or there is no base). */
export async function baseFile($: Engine, at: At, base: string | null, path: string): Promise<string | null> {
  if (base === null) {
    return null
  }
  const ran = await git($, at, BASE_FILE, [base, path])

  return ran === null || ran.code !== 0 ? null : ran.out
}

/** The studied material's files, by `modes.references`: tracked, untracked or ignored (a studied checkout is often ignored), at most 400. */
const REFERENCE_FILES = `
# devloop:reference-files
git -c core.quotePath=false ls-files -co -- "$@" 2>/dev/null | head -401
`

/**
 * Added lines that match the studied material, as runs (hooks/modes.ts
 * `copiedRuns`). The material is read up to 4 MB; files the change itself
 * adds under a reference folder are not compared with themselves.
 */
async function copiedFrom($: Engine, at: At, cfg: Config, added: readonly { file: string; line: number; text: string }[]): Promise<{ runs: { file: string; from: number; to: number }[]; compared: number; isCapped: boolean }> {
  const specs = cfg.modes.references.map(one => `:(glob)${one}`)
  const ran = specs.length === 0 ? null : await git($, at, REFERENCE_FILES, specs)
  const listed = ran === null || ran.code !== 0 ? [] : ran.out.split('\n').map(one => one.trim()).filter(one => one !== '')
  const isCapped = listed.length > 400
  const files = listed.slice(0, 400)
  const texts: string[] = []
  let size = 0
  for (const file of files) {
    const text = await $.fs.read(`${at.root}/${file}`).catch(() => null)
    if (text === null || text.includes('\u0000')) {
      continue
    }
    size += text.length
    if (size > 4_000_000) {
      break
    }
    texts.push(text)
  }
  const isReference = (file: string): boolean => matchesAny(file, cfg.modes.references)

  return { runs: copiedRuns(added.filter(one => !isReference(one.file)), referenceLines(texts)), compared: texts.length, isCapped }
}

/**
 * Proves what the gate's evidence rows need on the tree as it stands: no
 * credential shapes in the added lines, and which approved tests changed or
 * are new. A scan that cannot run leaves `tree` null, so the row stays unmet.
 */
export async function evidenceOf($: Engine, at: At, cfg: Config, loop: Loop, snap: { tree: string | null; base: string | null }): Promise<Evidence> {
  const none = { tree: null, credentials: [], testsChanged: [], testsAdded: [], hidden: [] }
  if (snap.tree === null) {
    return none
  }
  const diff = await git($, at, ADDED_LINES, [snap.base ?? 'HEAD'], 60_000)
  if (diff === null || diff.code !== 0) {
    return none
  }
  const added = addedLines(diff.out)
  const credentials = scanCredentials(added)
  // Reverse engineer mode: runs of added lines that match the studied material (the clean-room row).
  const clean = hasMode(loop.work, 'reverse') ? await copiedFrom($, at, cfg, added) : undefined
  const copied = clean?.runs
  // Changed instruction files are read whole: an invisible or bidirectional character anywhere in one keeps the gate shut (C1).
  const hidden: Evidence['hidden'] = []
  for (const file of loop.changed.filter(one => matchesAny(one, instructionGlobs(cfg))).slice(0, 40)) {
    const text = await $.fs.read(`${at.root}/${file}`).catch(() => null)
    if (text !== null) {
      hidden.push(...hiddenOf(file, text).map(one => ({ file: one.file, line: one.line, kind: one.kind })))
    }
  }
  if (loop.phase !== 'build' || loop.testHashes === null) {
    return { tree: snap.tree, credentials, testsChanged: [], testsAdded: [], hidden, ...(clean === undefined ? {} : { copied, compared: clean.compared, isReferenceCapped: clean.isCapped }) }
  }
  const approved = loop.testHashes
  const now = await testHashesOf($, at, cfg)
  if (now === null) {
    return { ...none, credentials, hidden }
  }
  const testsChanged = Object.keys(approved).filter(file => now[file] !== approved[file]).sort()
  const accepted = loop.testsAccepted ?? {}
  // A changed file a person accepted counts while its content is still what they accepted (specs/elicitation).
  const testsAccepted = testsChanged.filter(file => file in accepted && accepted[file] === (now[file] ?? ''))

  return {
    tree: snap.tree,
    credentials,
    hidden,
    ...(clean === undefined ? {} : { copied, compared: clean.compared, isReferenceCapped: clean.isCapped }),
    testsChanged,
    testsAdded: Object.keys(now).filter(file => !(file in approved)).sort(),
    ...(testsAccepted.length === 0 ? {} : { testsAccepted }),
  }
}

/**
 * The approved test files a person may accept now (specs/elicitation): each
 * whose content differs from what was approved, that no exemption a call
 * used covers, and whose content is not already the one accepted, with its
 * hash ('' for a file that is gone). Pure, from the hashes as read now.
 */
export function acceptableTests(loop: Pick<Loop, 'testHashes' | 'exemptionsUsed' | 'testsAccepted'>, now: Readonly<Record<string, string>>): Record<string, string> {
  const approved = loop.testHashes ?? {}
  const accepted = loop.testsAccepted ?? {}

  return Object.fromEntries(
    Object.keys(approved)
      .sort()
      .map(file => [file, now[file] ?? ''] as const)
      .filter(([file, hash]) => hash !== approved[file] && !loop.exemptionsUsed.some(glob => matches(file, glob)) && !(file in accepted && accepted[file] === hash)),
  )
}
