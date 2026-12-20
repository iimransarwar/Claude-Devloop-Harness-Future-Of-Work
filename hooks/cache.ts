// The cache-health meter (DESIGN 4.7, C1): from each main-loop turn's usage
// as the API counted it, the hit rate per session and per change, and a miss
// with its probable cause. Pure: no `$`. Causes are inferred, never known:
// the engine reports token counts, not why a prefix was written again.

/** One meter: the API's counts summed over turns. */
export type Meter = { turns: number; input: number; cacheRead: number; cacheCreation: number; output: number }

export const EMPTY_METER: Meter = { turns: 0, input: 0, cacheRead: 0, cacheCreation: 0, output: 0 }

/** The part of a turn's usage the meter reads (ModelUsage plus the model, as TurnUsage carries it). */
export type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  model: string
}

/** Why a turn wrote a large prefix again, as the harness infers it. `first-turn` is the thread's first write, no miss. */
export type MissCause = 'first-turn' | 'idle-gap' | 'model-change' | 'compaction' | 'devloop-change' | 'unknown'

export type Miss = { at: number; tokens: number; cause: MissCause; detail: string }

/** A cause a miss is counted under: every one but the thread's first write. */
export type CountedCause = Exclude<MissCause, 'first-turn'>

/** One cause's misses across sessions; `isTold` once the person heard its advice. */
export type CauseCount = { count: number; tokens: number; last: number; isTold?: true }

/** What the meter keeps between turns. */
export type CacheState = {
  /** The session the `session` meter counts; another id starts it over. */
  sessionId: string | null
  session: Meter
  /** The change in progress; started over at /devloop done. */
  change: Meter
  /** When the last main-loop response ended, its model, and devloop's own prefix (section and tools) then. */
  last: { at: number; model: string; prefix: string } | null
  /** A compaction since the last turn. */
  isCompacted: boolean
  /** The last misses, newest last. */
  misses: Miss[]
  /** Misses per inferred cause, all sessions (specs/learning-loop); absent means none. */
  causes?: Partial<Record<CountedCause, CauseCount>>
  /** The longest pause after which a turn was still served from the cache, and when; absent means nothing learned. */
  warm?: { gapMinutes: number; at: number }
}

export const EMPTY_CACHE: CacheState = { sessionId: null, session: EMPTY_METER, change: EMPTY_METER, last: null, isCompacted: false, misses: [] }

/** The two cache lifetimes the API offers, in minutes. */
export const LIFETIMES = [5, 60] as const

/** A cause's misses at which the person is told its advice, once. */
export const ADVISE_AT = 3

/** The harness's advice for each cause, in the order `dueAdvice` reads them. */
export const CAUSE_ADVICE: Record<CountedCause, string> = {
  'idle-gap': 'Pauses outlived the cache: hand off before a long pause (/devloop handoff), or raise "cache.ttlMinutes" if this account\'s cache lasts longer.',
  'compaction': 'The conversation was compacted: a handoff and a fresh session before the context fills costs less.',
  'model-change': 'The model changed inside a thread: change models between threads.',
  'devloop-change': 'devloop\'s own prefix changed inside a thread: a bug in devloop; file it.',
  'unknown': 'None of the causes the harness can see.',
}

const LONGEST = Math.max(...LIFETIMES)

/**
 * The cache's lifetime in minutes: the policy's `ttlMinutes`, raised by a
 * learned one (the smallest lifetime the API offers that covers the longest
 * pause still served), never lowered.
 */
export function lifetimeOf(state: CacheState, ttlMinutes: number): number {
  if (state.warm === undefined) {
    return ttlMinutes
  }
  const { gapMinutes } = state.warm

  return Math.max(ttlMinutes, LIFETIMES.find(one => one >= gapMinutes) ?? LONGEST)
}

/**
 * The cause whose advice the person is due, in `CAUSE_ADVICE`'s order: at
 * `ADVISE_AT` misses or more and not told yet. `devloop-change` has its own
 * toast and `unknown` no advice to act on, so neither is told.
 */
export function dueAdvice(state: CacheState): CountedCause | null {
  const causes = state.causes ?? {}
  const due = (Object.keys(CAUSE_ADVICE) as CountedCause[])
    .filter(cause => cause !== 'devloop-change' && cause !== 'unknown')
    .find(cause => {
      const one = causes[cause]

      return one !== undefined && one.count >= ADVISE_AT && one.isTold !== true
    })

  return due ?? null
}

const add = (meter: Meter, usage: Usage): Meter => ({
  turns: meter.turns + 1,
  input: meter.input + usage.input_tokens,
  cacheRead: meter.cacheRead + usage.cache_read_input_tokens,
  cacheCreation: meter.cacheCreation + usage.cache_creation_input_tokens,
  output: meter.output + usage.output_tokens,
})

/** The share of input tokens the cache served, 0 to 1; null before any input. */
export function hitRate(meter: Meter): number | null {
  const all = meter.input + meter.cacheRead + meter.cacheCreation

  return all === 0 ? null : meter.cacheRead / all
}

export type TurnFacts = {
  usage: Usage
  /** When the turn ended, and how long it ran: it began at `at - durationMs`. */
  at: number
  durationMs: number
  sessionId: string | null
  /** A hash of devloop's own part of the prefix this turn: its section and its tools. */
  prefix: string
  missTokens: number
  ttlMinutes: number
}

/**
 * The probable cause of a turn that wrote more than the miss threshold, in
 * order: the thread's first turn (no miss); devloop's own prefix changed (a
 * bug: the section and tools are fixed for a thread); the model changed; a
 * compaction; an idle gap past the cache's lifetime (`lifetimeOf`); a gap
 * past the policy's lifetime but inside a learned one, which shows the
 * learned one wrong (`meterTurn` forgets it); otherwise unknown.
 */
export function missCause(state: CacheState, facts: TurnFacts): { cause: MissCause; detail: string } {
  const { last } = state
  const isNewSession = state.sessionId !== facts.sessionId
  if (last === null || isNewSession) {
    return { cause: 'first-turn', detail: 'the first turn of this thread writes its prefix' }
  }
  if (last.prefix !== facts.prefix) {
    return { cause: 'devloop-change', detail: 'devloop\'s system-prompt section or tool list differs from the previous turn\'s' }
  }
  if (last.model !== facts.usage.model) {
    return { cause: 'model-change', detail: `the model changed (${last.model} to ${facts.usage.model})` }
  }
  if (state.isCompacted) {
    return { cause: 'compaction', detail: 'the conversation was compacted since the last turn' }
  }
  const gap = facts.at - facts.durationMs - last.at
  const lifetime = lifetimeOf(state, facts.ttlMinutes)
  if (gap > lifetime * 60_000) {
    return { cause: 'idle-gap', detail: `${Math.round(gap / 60_000)} minutes passed since the last response, past the cache's ${lifetime}-minute lifetime` }
  }
  if (state.warm !== undefined && gap > facts.ttlMinutes * 60_000) {
    return { cause: 'idle-gap', detail: `${Math.round(gap / 60_000)} minutes passed since the last response; the cache had lasted a ${state.warm.gapMinutes}-minute pause here before, and that is forgotten` }
  }

  return { cause: 'unknown', detail: 'none of the causes the harness can see' }
}

/**
 * What a turn teaches about the cache's lifetime: the pause it was still
 * served after, when that is past the policy's lifetime and inside the
 * longest the API offers, and the turn wrote at most `missTokens` and read
 * more. Past the longest, something else kept the cache warm: nothing.
 */
function warmAfter(state: CacheState, facts: TurnFacts): CacheState['warm'] {
  const { last } = state
  if (last === null || state.sessionId !== facts.sessionId) {
    return state.warm
  }
  const gap = facts.at - facts.durationMs - last.at
  const isServed = facts.usage.cache_creation_input_tokens <= facts.missTokens && facts.usage.cache_read_input_tokens > facts.missTokens
  if (!isServed || gap <= facts.ttlMinutes * 60_000 || gap > LONGEST * 60_000) {
    return state.warm
  }

  return { gapMinutes: Math.max(state.warm?.gapMinutes ?? 0, Math.floor(gap / 60_000)), at: facts.at }
}

/** Folds one main-loop turn into the meter; `miss` is set when the turn wrote past the threshold (never on the first turn). */
export function meterTurn(state: CacheState, facts: TurnFacts): { state: CacheState; miss: Miss | null } {
  const isNewSession = state.sessionId !== facts.sessionId
  const base = isNewSession ? { ...state, sessionId: facts.sessionId, session: EMPTY_METER } : state
  const written = facts.usage.cache_creation_input_tokens
  let miss: Miss | null = null
  let isForgotten = false
  if (written > facts.missTokens) {
    const { cause, detail } = missCause(state, facts)
    if (cause !== 'first-turn') {
      miss = { at: facts.at, tokens: written, cause, detail }
      // A re-write inside the learned lifetime, with no other cause: the lifetime was wrong.
      isForgotten = cause === 'idle-gap' && state.warm !== undefined && state.last !== null
        && facts.at - facts.durationMs - state.last.at <= lifetimeOf(state, facts.ttlMinutes) * 60_000
    }
  }
  const causes = miss === null ? base.causes : counted(base.causes, miss)
  const next: CacheState = {
    ...base,
    session: add(base.session, facts.usage),
    change: add(base.change, facts.usage),
    last: { at: facts.at, model: facts.usage.model, prefix: facts.prefix },
    isCompacted: false,
    misses: miss === null ? base.misses : [...base.misses, miss].slice(-20),
    ...(causes === undefined ? {} : { causes }),
  }
  const warm = isForgotten ? undefined : warmAfter(state, facts)
  if (warm === undefined) {
    delete next.warm
  } else {
    next.warm = warm
  }

  return { state: next, miss }
}

/** The causes' counts with one more miss. */
function counted(causes: CacheState['causes'], miss: Miss): CacheState['causes'] {
  if (miss.cause === 'first-turn') {
    return causes
  }
  const before = causes?.[miss.cause]

  return { ...causes, [miss.cause]: { ...before, count: (before?.count ?? 0) + 1, tokens: (before?.tokens ?? 0) + miss.tokens, last: miss.at } }
}

const percent = (rate: number | null): string => (rate === null ? 'no input yet' : `${Math.round(rate * 100)}% served from cache`)

const meterLine = (label: string, meter: Meter): string =>
  `${label}: ${meter.turns} turn${meter.turns === 1 ? '' : 's'}, ${meter.input + meter.cacheRead + meter.cacheCreation} input tokens (${meter.cacheRead} read from cache, ${meter.cacheCreation} written to it), ${percent(hitRate(meter))}`

/** Each cause's misses, most first (the advice table's order between equals), with its advice. */
function causeLines(state: CacheState): string[] {
  const causes = state.causes ?? {}
  const counts = (Object.keys(CAUSE_ADVICE) as CountedCause[])
    .flatMap(cause => {
      const one = causes[cause]

      return one === undefined || one.count === 0 ? [] : [{ cause, ...one }]
    })
    .sort((a, b) => b.count - a.count)

  return counts.length === 0
    ? []
    : ['  misses by inferred cause, all sessions:', ...counts.map(one => `    ${one.cause}: ${one.count}, ${one.tokens} tokens re-written. ${CAUSE_ADVICE[one.cause]}`)]
}

/** The meter as /devloop metrics and the status tool's detail show it, `ttlMinutes` the policy's. Causes are labelled inferred. */
export function cacheReport(state: CacheState, ttlMinutes: number): string[] {
  const lifetime = lifetimeOf(state, ttlMinutes)

  return [
    'Prompt cache (token counts as the API reported them):',
    `  ${meterLine('this session', state.session)}`,
    `  ${meterLine('this change', state.change)}`,
    ...(state.misses.length === 0
      ? ['  no cache misses recorded']
      : [`  cache misses (cause inferred, not known): ${state.misses.slice(-5).map(one => `${one.tokens} tokens re-written, ${one.cause}: ${one.detail}`).join('; ')}`]),
    ...causeLines(state),
    ...(state.warm === undefined || lifetime <= ttlMinutes
      ? []
      : [`  the cache's lifetime here: ${lifetime} minutes (learned: still read after a ${state.warm.gapMinutes}-minute pause; "cache.ttlMinutes" says ${ttlMinutes})`]),
  ]
}
