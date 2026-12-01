// The spec as pure functions: reading features.json, what refuses an
// approval, which acceptance criteria no feature covers, and which features
// are ready to build. Nothing here touches `$`.

import type { Loop } from '../types'

/**
 * One feature as the person approved it. `passes`, if the file has one, is
 * ignored: a feature's status is the harness's own record (DESIGN 4.4).
 */
export type Feature = {
  id: string
  description: string
  check: string
  /** Features that must pass on the current tree before this one is checked. */
  dependsOn: string[]
  /** The numbered acceptance criteria of SPEC.md this feature covers. */
  criteria: number[]
  /** The checklist items (`<list>/<item>`) this feature keeps as criteria (D2): its check is what proves each. */
  checklist: string[]
}

const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0

/** A checklist item named as a criterion: `<list>/<item>` (D2). */
const isItemRef = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(v)

/** The features a list names; an entry without a string id and check is left out (`specProblems` names it). */
export function parseFeatures(text: string): Feature[] {
  try {
    const raw: unknown = JSON.parse(text)
    if (!Array.isArray(raw)) {
      return []
    }

    return raw.flatMap(one => {
      const f = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>

      return typeof f.id === 'string' && typeof f.check === 'string'
        ? [{
            id: f.id,
            description: typeof f.description === 'string' ? f.description : '',
            check: f.check,
            dependsOn: Array.isArray(f.dependsOn) ? f.dependsOn.filter((d): d is string => typeof d === 'string') : [],
            criteria: Array.isArray(f.criteria) ? f.criteria.filter(isWhole) : [],
            checklist: [...new Set([...(Array.isArray(f.checklist) ? f.checklist.filter(isItemRef) : []), ...(Array.isArray(f.criteria) ? f.criteria.filter(isItemRef) : [])])],
          }]
        : []
    })
  } catch {
    return []
  }
}

/** Lines of the template /devloop spec writes, which a finished spec has replaced. */
const PLACEHOLDERS = ['1. (criterion)', '(What should be true for the user when this is done']

/** The marker a spec carries while a question is open. */
const CLARIFY = /\[NEEDS CLARIFICATION/i

/**
 * Why a spec cannot be approved as it stands, one line each: the template's
 * placeholder, a feature list that is not a list, an entry with no id,
 * duplicate ids, a feature without a check, a dependency on no feature or a
 * cycle, criteria that are not numbers, an open `[NEEDS CLARIFICATION]`, and
 * what `designProblems` finds. Empty when it can be approved.
 */
export function specProblems(featuresText: string, specText: string): string[] {
  const out: string[] = []
  let raw: unknown
  try {
    raw = JSON.parse(featuresText)
  } catch {
    return ['features.json is not valid JSON']
  }
  if (!Array.isArray(raw)) {
    return ['features.json must be a JSON list of features']
  }
  const entries = raw.map(one => (typeof one === 'object' && one !== null && !Array.isArray(one) ? one as Record<string, unknown> : {}))
  if (entries.length === 0 || entries.some(one => one.id === 'example') || PLACEHOLDERS.some(line => specText.includes(line))) {
    out.push('the spec still holds the template\'s placeholder: each acceptance criterion needs a real entry in features.json with a "check" command')
  }
  const ids: string[] = []
  entries.forEach((one, i) => {
    if (typeof one.id !== 'string' || one.id.trim() === '') {
      out.push(`features.json entry ${i + 1} has no "id"`)

      return
    }
    ids.push(one.id)
    if (typeof one.check !== 'string' || one.check.trim() === '') {
      out.push(`feature "${one.id}" has no "check" command`)
    }
    if (one.criteria !== undefined && (!Array.isArray(one.criteria) || !one.criteria.every(v => isWhole(v) || isItemRef(v)))) {
      out.push(`feature "${one.id}": "criteria" must be a list of acceptance-criterion numbers, like [1, 3] (or checklist items, like "login-form/LF-01")`)
    }
    if (one.checklist !== undefined && (!Array.isArray(one.checklist) || !one.checklist.every(isItemRef))) {
      out.push(`feature "${one.id}": "checklist" must be a list of checklist items, like ["login-form/LF-01"]`)
    }
    if (one.dependsOn !== undefined && (!Array.isArray(one.dependsOn) || !one.dependsOn.every(d => typeof d === 'string'))) {
      out.push(`feature "${one.id}": "dependsOn" must be a list of feature ids`)
    }
  })
  const repeated = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))]
  if (repeated.length > 0) {
    out.push(`features.json repeats ${repeated.map(id => `"${id}"`).join(', ')}; each id must be unique`)
  }
  const features = parseFeatures(featuresText)
  for (const one of features) {
    const unknown = one.dependsOn.filter(dep => dep === one.id || !ids.includes(dep))
    if (unknown.length > 0) {
      out.push(`feature "${one.id}" depends on ${unknown.map(id => `"${id}"`).join(', ')}, which is ${unknown.includes(one.id) ? 'itself or ' : ''}no feature in the list`)
    }
  }
  const cycle = cycleOf(features)
  if (cycle !== null) {
    out.push(`the features depend on each other in a circle: ${cycle.join(' → ')}`)
  }
  const open = specText.split('\n').filter(line => CLARIFY.test(line)).length
  if (open > 0) {
    out.push(`SPEC.md still has ${open} [NEEDS CLARIFICATION] marker${open === 1 ? '' : 's'}: answer each question in the spec first`)
  }
  out.push(...designProblems(specText))
  out.push(...stackProblems(specText))

  return out
}

/** A dependency cycle among the features, as the ids around it, or null. */
function cycleOf(features: readonly Feature[]): string[] | null {
  const deps = new Map(features.map(one => [one.id, one.dependsOn]))
  const state = new Map<string, 'visiting' | 'done'>()
  const path: string[] = []
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 'done') {
      return null
    }
    if (state.get(id) === 'visiting') {
      return [...path.slice(path.indexOf(id)), id]
    }
    state.set(id, 'visiting')
    path.push(id)
    for (const dep of deps.get(id) ?? []) {
      if (dep !== id && deps.has(dep)) {
        const found = visit(dep)
        if (found !== null) {
          return found
        }
      }
    }
    path.pop()
    state.set(id, 'done')

    return null
  }
  for (const one of features) {
    const found = visit(one.id)
    if (found !== null) {
      return found
    }
  }

  return null
}

/**
 * The numbered acceptance criteria of SPEC.md: the `1.` or `1)` items under
 * a heading named "Acceptance criteria", up to the next heading.
 */
export function criteriaOf(specText: string): number[] {
  const out: number[] = []
  let isIn = false
  for (const line of specText.split('\n')) {
    if (/^\s{0,3}#/.test(line)) {
      isIn = /^\s{0,3}#+\s*acceptance criteria\b/i.test(line)
      continue
    }
    const item = isIn ? /^\s{0,3}(\d+)[.)]\s+\S/.exec(line) : null
    if (item !== null) {
      out.push(Number(item[1]))
    }
  }

  return [...new Set(out)]
}

/**
 * The criteria a feature covers: its `criteria` list, or failing that the
 * criteria its description names as `criterion 3` or `AC3`. Only those
 * spellings count, so a number in the prose is never read as a criterion.
 */
export function coveredBy(feature: Feature): number[] {
  if (feature.criteria.length > 0) {
    return feature.criteria
  }

  return [...feature.description.matchAll(/\b(?:criterion|AC)\s*#?\s*(\d+)\b/gi)].map(one => Number(one[1]))
}

/** The numbered acceptance criteria no feature covers. */
export function unmappedCriteria(specText: string, features: readonly Feature[]): number[] {
  const covered = new Set(features.flatMap(coveredBy))

  return criteriaOf(specText).filter(n => !covered.has(n))
}

/** What the fingerprint covers: SPEC.md and each feature's id, description, check, dependencies and criteria. */
export const fingerprintInput = (specText: string, features: readonly Feature[]): string =>
  JSON.stringify([specText, features.map(f => [f.id, f.description, f.check, f.dependsOn, f.criteria, ...(f.checklist.length > 0 ? [f.checklist] : [])])])

/** The dependencies of a feature that do not pass on the tree as it stands. */
export function missingDeps(loop: Loop, id: string): string[] {
  return (loop.dependsOn[id] ?? []).filter(dep => {
    const one = loop.features[dep]

    return one === undefined || !one.passes || one.tree !== loop.tree
  })
}

/** The approved features in dependency order (D2): a feature after what it depends on; otherwise as approved. */
export function dependencyOrder(loop: Pick<Loop, 'features' | 'dependsOn'>): string[] {
  const ids = Object.keys(loop.features)
  const out: string[] = []
  const seen = new Set<string>()
  const visit = (id: string, path: readonly string[]): void => {
    if (seen.has(id) || path.includes(id) || !ids.includes(id)) {
      return
    }
    for (const dep of loop.dependsOn[id] ?? []) {
      visit(dep, [...path, id])
    }
    seen.add(id)
    out.push(id)
  }
  for (const id of ids) {
    visit(id, [])
  }

  return out
}

/** Features ready to build, in dependency order: not passing on this tree, every dependency passing on it. */
export function readyFeatures(loop: Loop): string[] {
  return dependencyOrder(loop).filter(id => {
    const one = loop.features[id]

    return one !== undefined && !(one.passes && one.tree === loop.tree) && missingDeps(loop, id).length === 0
  })
}

// ---------------------------------------------------------------- the design a spec carries (0.12)

/** How much a spec covers, as its `Kind: … · Size: …` line says. */
export type SpecSize = 'full' | 'standard' | 'lite'

/** The size the spec's header line names; null while it is the template's or the spec has none (an older spec). */
export function sizeOf(specText: string): SpecSize | null {
  const size = /^\s*Kind:.*\bSize:\s*(full|standard|lite)\b/im.exec(specText)?.[1]

  return size === undefined ? null : size.toLowerCase() as SpecSize
}

/**
 * One part of the `## Design` section, as the template writes it. `isRequired`
 * parts cannot be left out of a full spec, even with a reason; `needsDiagram`
 * parts of a full spec hold at least one mermaid diagram.
 */
export type DesignPart = { heading: string; placeholder: string; isRequired: boolean; needsDiagram: boolean }

/** The parts of the Design section, in the order the template writes them. */
export const DESIGN_PARTS: readonly DesignPart[] = [
  {
    heading: 'Approaches',
    placeholder: '(The two or three ways this could be built, what each would cost and risk, which one the person picked, and why the others lost.)',
    isRequired: true,
    needsDiagram: false,
  },
  {
    heading: 'Architecture',
    placeholder: '(The parts this change adds or touches, what each one is responsible for, and where the boundaries between them sit. Draw it.)',
    isRequired: true,
    needsDiagram: true,
  },
  {
    heading: 'Data model',
    placeholder: '(Each record or entity: its fields with their types and rules, its keys, and how it relates to the others. Draw it when there is more than one.)',
    isRequired: false,
    needsDiagram: false,
  },
  {
    heading: 'Behaviour',
    placeholder: '(How the main flows run: the states a record moves through and what moves it, and the order of calls between parts or systems. Draw it.)',
    isRequired: true,
    needsDiagram: true,
  },
  {
    heading: 'Interfaces',
    placeholder: '(Every route, function, command, message or file that another part, system or test relies on: its name, inputs, outputs and errors, exactly as the tests call it.)',
    isRequired: false,
    needsDiagram: false,
  },
  {
    heading: 'Screens',
    placeholder: '(Each screen, page or printed output a person sees: a text sketch of its layout, with its fields, buttons and messages named as the tests name them.)',
    isRequired: false,
    needsDiagram: false,
  },
  {
    heading: 'Failure and edge cases',
    placeholder: '(What can go wrong or arrive unexpected: bad input, a duplicate, a timeout, a half-finished step, a missing permission. For each, what the system does and what the person is told.)',
    isRequired: false,
    needsDiagram: false,
  },
  {
    heading: 'Security and performance',
    placeholder: '(Who may do what, how data is protected in storage and on the way, and every limit on size, time or load, given as numbers.)',
    isRequired: false,
    needsDiagram: false,
  },
  {
    heading: 'Glossary',
    placeholder: '(Each term from the domain that the spec uses, with the one meaning it has here.)',
    isRequired: false,
    needsDiagram: false,
  },
]

/** The line the template writes under `## Design`, telling each size what to do with the section. */
export const DESIGN_INTRO = '(How this will be built, for a builder who has only this folder. Full: fill every part below. Standard: fill the parts this change touches and write "Unchanged" under the others. Lite: replace the whole section, parts and all, with one line: "None: <why>". Diagrams are mermaid blocks; keep each one small enough to take in at a glance.)'

/** The line the template writes under `## Notes for the reviewer` for the first-reader check. */
/** The Stack section's instructions, as the template writes them. */
export const STACK_INTRO = 'Each dependency this change adds, pins, upgrades or newly relies on (a library, framework, runtime, build or test tool, CI action, image, service SDK), checked on the web in this session, never from memory, as references/stack.md in the devloop:spec skill says; or the whole section as one line: "None: <why>". What might fail later goes under Risks and assumptions, the trade-offs between choices under Approaches.'

/** The template's example row of the Stack table: approval is refused while it is left in. */
export const STACK_ROW = '| (name) | (the version the change uses) | (latest stable, and its date) | (none, or each advisory ID and the version that fixes it) | (what it meets, and the ranges it supports) | (maintained, deprecated, or end of life and when) | (kept, changed, and who decided) | (the links read, YYYY-MM-DD) |'

/** The template's do-and-don't line of the Stack section: approval is refused while it is left in. */
export const STACK_DO_LINE = '- (name): do (the recommended way to do what this change does); don\'t (what its documentation warns against) (link)'

/** The Stack section as the template writes it. */
export const STACK_SECTION = [
  STACK_INTRO,
  '',
  '| Dependency | Version | Latest stable | Advisories | Works with | Support | Decision | Sources, checked |',
  '|---|---|---|---|---|---|---|---|',
  STACK_ROW,
  '',
  'Do and don\'t, for these versions, from each one\'s own documentation:',
  STACK_DO_LINE,
].join('\n')

/**
 * The Stack section's problems (approval refuses each): the template's row
 * left in, a section with neither rows nor "None: <why>", and each row that
 * links no source or gives no date it was checked. A spec with no Stack
 * section (written before 0.14.2) has none.
 */
export function stackProblems(specText: string): string[] {
  const section = sectionOf(linesOf(specText), 'Stack')
  if (section === null) {
    return []
  }
  if (holds(specText, STACK_ROW)) {
    return ['the Stack section still holds the template\'s row: one row per dependency the change adds, pins, upgrades or newly relies on, checked on the web, or one line, "None: <why>"']
  }
  const texts = section.filter(line => !line.isFenced).map(line => line.text.trim())
  if (texts.some(text => /^none\b\s*:\s*\S/i.test(text))) {
    return []
  }
  const doLine = holds(specText, STACK_DO_LINE) ? ['the Stack section\'s do and don\'t line still holds the template\'s text: for each dependency, the recommended way and what its documentation warns against, with the link'] : []
  // The table's rows: every line in a table but its header (the line above the |---| separator) and the separator.
  const rows = texts.filter((text, i) => text.startsWith('|') && !/^\|[\s:|-]+\|?$/.test(text) && !/^\|[\s:|-]+\|?$/.test(texts[i + 1] ?? ''))
  if (rows.length === 0) {
    return ['the Stack section lists no dependency: give a row for each one the change adds, pins, upgrades or newly relies on, or one line, "None: <why>"', ...doLine]
  }
  const out: string[] = [...doLine]
  for (const row of rows) {
    const name = row.split('|')[1]?.trim() || '(unnamed)'
    if (!/https?:\/\/\S+/.test(row)) {
      out.push(`the Stack row for "${name}" cites no source: link the page each fact came from`)
    }
    if (!/\b\d{4}-\d{2}-\d{2}\b/.test(row)) {
      out.push(`the Stack row for "${name}" gives no date it was checked (YYYY-MM-DD)`)
    }
  }

  return out
}

export const FIRST_READER_LINE = '- First-reader check: (what a reader new to this spec still had to guess, and how each guess was settled)'

/** The words that open a diagram of each kind mermaid draws. */
const DIAGRAM_KINDS = new Set([
  'flowchart', 'graph', 'sequenceDiagram', 'classDiagram', 'stateDiagram', 'stateDiagram-v2', 'erDiagram', 'journey', 'gantt', 'pie',
  'quadrantChart', 'requirementDiagram', 'gitGraph', 'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment', 'mindmap',
  'timeline', 'sankey-beta', 'xychart-beta', 'block-beta', 'packet-beta', 'architecture-beta', 'kanban', 'radar-beta', 'treemap-beta',
])

type Line = { text: string; n: number; isFenced: boolean }

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const CLOSING_FENCE = /^\s{0,3}(`{3,}|~{3,})\s*$/

/** The run of backticks or tildes a line opens a fenced block with, or null. */
const fenceOf = (text: string): string | null => FENCE.exec(text)?.[1] ?? null

/** Whether a line closes a block opened with `fence`: the same character, at least as many, and nothing after. */
function closes(text: string, fence: string): boolean {
  const run = CLOSING_FENCE.exec(text)?.[1]

  return run !== undefined && run.charAt(0) === fence.charAt(0) && run.length >= fence.length
}

/** The spec's lines, numbered from 1, each saying whether it sits inside a fenced block (the fence lines count as inside). */
function linesOf(specText: string): Line[] {
  let fence: string | null = null

  return specText.split('\n').map((text, i) => {
    if (fence === null) {
      fence = fenceOf(text)

      return { text, n: i + 1, isFenced: fence !== null }
    }
    if (closes(text, fence)) {
      fence = null
    }

    return { text, n: i + 1, isFenced: true }
  })
}

/** The lines under the `## <name>` heading, up to the next heading of level one or two; null when the spec has no such heading. */
function sectionOf(lines: readonly Line[], name: string): Line[] | null {
  const heading = new RegExp(`^\\s{0,3}##\\s+${name}\\s*$`, 'i')
  const start = lines.findIndex(line => !line.isFenced && heading.test(line.text))
  if (start === -1) {
    return null
  }
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(line => !line.isFenced && /^\s{0,3}#{1,2}\s/.test(line.text))

  return end === -1 ? rest : rest.slice(0, end)
}

/** Each `### <heading>` part of a section, by its heading as written, with the lines under it. */
function partsOf(section: readonly Line[]): Map<string, Line[]> {
  const parts = new Map<string, Line[]>()
  let current: Line[] | null = null
  for (const line of section) {
    const heading = line.isFenced ? undefined : /^\s{0,3}###\s+(.+?)\s*#*\s*$/.exec(line.text)?.[1]
    if (heading !== undefined) {
      current = []
      parts.set(heading, current)
    } else if (current !== null) {
      current.push(line)
    }
  }

  return parts
}

/** A mermaid block: where it opens, its body, and whether it is closed. */
type Diagram = { n: number; body: string[]; isClosed: boolean }

/** The mermaid blocks among some lines. */
function diagramsIn(lines: readonly Line[]): Diagram[] {
  const out: Diagram[] = []
  let current: { diagram: Diagram; fence: string } | null = null
  for (const line of lines) {
    if (current === null) {
      const fence = /^\s{0,3}(`{3,}|~{3,})\s*mermaid\b/i.exec(line.text)?.[1]
      if (fence !== undefined) {
        const diagram: Diagram = { n: line.n, body: [], isClosed: false }
        current = { diagram, fence }
        out.push(diagram)
      }
      continue
    }
    if (closes(line.text, current.fence)) {
      current.diagram.isClosed = true
      current = null
    } else {
      current.diagram.body.push(line.text)
    }
  }

  return out
}

/** The word a diagram opens with, past blank lines, `%%` comments and a `---` settings block; null for an empty diagram. */
function kindOf(body: readonly string[]): string | null {
  let isInSettings = false
  for (const raw of body) {
    const text = raw.trim()
    if (isInSettings) {
      isInSettings = text !== '---'
      continue
    }
    if (text === '' || text.startsWith('%%')) {
      continue
    }
    if (text === '---') {
      isInSettings = true
      continue
    }

    return /^([A-Za-z0-9-]+)/.exec(text)?.[1] ?? text
  }

  return null
}

/**
 * Why the spec's mermaid diagrams would not draw, one line each: a block
 * never closed, an empty one, or one that does not open with a kind of
 * diagram mermaid knows. A first check only: a diagram that passes it can
 * still hold a mistake further down, so the skill asks for a preview.
 */
export function diagramProblems(specText: string): string[] {
  return diagramsIn(linesOf(specText)).flatMap(diagram => {
    if (!diagram.isClosed) {
      return [`the mermaid diagram at line ${diagram.n} of SPEC.md is never closed: end it with a fence line`]
    }
    const kind = kindOf(diagram.body)
    if (kind === null) {
      return [`the mermaid diagram at line ${diagram.n} of SPEC.md is empty`]
    }

    return DIAGRAM_KINDS.has(kind) ? [] : [`the mermaid diagram at line ${diagram.n} of SPEC.md opens with "${clipWord(kind)}", which is no kind of diagram mermaid draws (flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram, C4Context, ...)`]
  })
}

const clipWord = (word: string): string => (word.length > 40 ? `${word.slice(0, 40)}…` : word)

/** Text the template wrote and the writer has not replaced: matched on its opening words, so a half-edited line still counts. */
const holds = (specText: string, template: string): boolean => specText.includes(template.slice(0, 60))

/** A part left out with no reason given. */
const isBareNone = (text: string): boolean => /^(none|n\/a|na|-|tbd|todo)\.?$/i.test(text)

/** A part a full spec leaves out, with or without a reason. */
const isLeftOut = (text: string): boolean => /^(none|n\/a|not needed|not applicable)\b/i.test(text)

/**
 * Why the spec's design refuses an approval, one line each. Any size: the
 * template's Design or first-reader text left in place, and a diagram that
 * would not draw. A full spec whose Design section is there must also have
 * every part, none empty or left out without a reason; Approaches,
 * Architecture and Behaviour cannot be left out, and Architecture and
 * Behaviour each hold a diagram. A spec with no Design section at all (one
 * written before the section existed) is not refused here: `designNotes`
 * says so in the approval dialog.
 */
export function designProblems(specText: string): string[] {
  const out: string[] = []
  if (holds(specText, DESIGN_INTRO)) {
    out.push('the Design section still holds the template\'s instructions: replace them with the design (full or standard), or the whole section with one line, "None: <why>" (lite)')
  }
  for (const part of DESIGN_PARTS) {
    if (holds(specText, part.placeholder)) {
      out.push(`the Design section's "${part.heading}" part still holds the template's text`)
    }
  }
  if (holds(specText, FIRST_READER_LINE)) {
    out.push('Notes for the reviewer still holds the template\'s first-reader line: run the first-reader check (the devloop:spec-reader agent) and write down what it asked and how each question was settled')
  }
  out.push(...diagramProblems(specText))
  const lines = linesOf(specText)
  const design = sectionOf(lines, 'Design')
  if (sizeOf(specText) !== 'full' || design === null) {
    return out
  }
  const parts = partsOf(design)
  const find = (heading: string): Line[] | undefined =>
    [...parts.entries()].find(([written]) => written.toLowerCase() === heading.toLowerCase())?.[1]
  for (const part of DESIGN_PARTS) {
    const body = find(part.heading)
    if (body === undefined) {
      out.push(`a full spec's Design section needs a "### ${part.heading}" part`)
      continue
    }
    const text = body.filter(line => !line.isFenced).map(line => line.text.trim()).filter(line => line !== '').join(' ')
    const hasDiagram = diagramsIn(body).length > 0
    // A sketch in a fenced block (a screen, a table of fields) is content too.
    const hasBlock = body.some(line => line.isFenced && !FENCE.test(line.text) && line.text.trim() !== '')
    if (text === '' && !hasBlock) {
      out.push(`the Design section's "${part.heading}" part is empty`)
    } else if (isBareNone(text) && !hasBlock) {
      out.push(`the Design section's "${part.heading}" part is left out without a reason: write "None: <why>"`)
    } else if (part.isRequired && isLeftOut(text) && !hasBlock) {
      out.push(`a full spec cannot leave out the Design section's "${part.heading}" part`)
    } else if (part.needsDiagram && !hasDiagram) {
      out.push(`the Design section's "${part.heading}" part needs a mermaid diagram: a full spec draws its architecture and its main flow`)
    }
  }

  return out
}

/** How much a wrong guess would cost, as the writer ranked it. */
export type Impact = 'high' | 'medium' | 'low'

/** A guess the spec makes, marked where it is made as `[ASSUMED high: …]` (or medium, low, or unranked). */
export type Assumption = { impact: Impact | null; text: string }

/** The guesses the spec marks, in the order they appear, a marker that wraps across lines read whole; text in fenced blocks is left out. */
export function assumptionsOf(specText: string): Assumption[] {
  const prose = linesOf(specText).filter(line => !line.isFenced).map(line => line.text).join('\n')

  return [...prose.matchAll(/\[ASSUMED(?:\s+(high|medium|low))?\s*:\s*([^\]]+)\]/gi)]
    .map(found => ({ impact: (found[1]?.toLowerCase() ?? null) as Impact | null, text: (found[2] ?? '').replace(/\s+/g, ' ').trim() }))
}

/**
 * What the person should know before approving, though none of it refuses
 * the approval: a full spec with no Design section, a full or standard spec
 * with no first-reader check written down, and the guesses the spec makes,
 * high-impact ones word for word.
 */
export function designNotes(specText: string): string[] {
  const size = sizeOf(specText)
  const lines = linesOf(specText)
  const out: string[] = []
  if (size === 'full' && sectionOf(lines, 'Design') === null) {
    out.push('SPEC.md has no Design section (it was written before devloop 0.12, or the section was removed): a builder gets no architecture, data model, flows or diagrams from it.')
  }
  if ((size === 'full' || size === 'standard') && !lines.some(line => !line.isFenced && /first-reader check\s*:/i.test(line.text))) {
    out.push('No first-reader check is written under Notes for the reviewer: nobody new to the spec has read it for guesses.')
  }
  const guesses = assumptionsOf(specText)
  if (guesses.length > 0) {
    const count = (impact: Impact | null): number => guesses.filter(one => one.impact === impact).length
    const high = guesses.filter(one => one.impact === 'high').map(one => `"${one.text}"`)
    const rest = [
      high.length > 0 ? `high impact: ${high.join('; ')}` : '',
      count('medium') > 0 ? `medium: ${count('medium')}` : '',
      count('low') > 0 ? `low: ${count('low')}` : '',
      count(null) > 0 ? `unranked: ${count(null)}` : '',
    ].filter(one => one !== '')
    out.push(`Assumptions the spec makes (${guesses.length}): ${rest.join('; ')}.`)
  }

  return out
}
