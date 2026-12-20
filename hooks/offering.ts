// The offers asked (specs/elicitation): at a safe point devloop asks the
// person, in a dialog, what it used to tell them to type, and on their yes
// runs the key they hold, by the same code the typed command runs. This is
// the only place an offer's dialog opens; hooks/offers.ts decides what is
// due and how it is worded, and the keys stay in their commands.

import type { CommandRunResult } from 'claude-code'

import type { Loop } from '../types'
import { EMPTY_LEARNED } from './autolearn'
import { command } from './commands'
import type { Config } from './config'
import { followKey, followupsIn } from './followup'
import { audit, personsCommand } from './journal'
import { handProposals, learnedNow } from './learner'
import { acceptedText, budgetText, dueOffers, proposalsText, settledText, specSlug, verifyFailedText, withAnswer } from './offers'
import type { Offer, OfferFacts, OfferKind } from './offers'
import { firstLine } from './records'
import type { Actor } from './records'
import { resolveFinding } from './review'
import { acceptTests, loopOf, offersNow, policyInForce, save, saveOffers, specDir } from './state'
import type { Engine, Place } from './state'

/**
 * Where an offer is asked: a person's prompt, the end of a main-loop turn
 * devloop did not block, or an event while no turn runs (a review round
 * settled, the proposer answered, a watched pull request merged).
 */
export type SafePoint = 'prompt' | 'stop' | 'idle'

/** What a safe point knows of the turn. */
export type Ways = {
  /** The main loop's turn running now, as a command is told it; null while idle. */
  turnId: string | null
  /** The branch checked out as the safe point read it; left out, the one the loop limit's record names. */
  branch?: string | null
}

/**
 * The session's main loop as the module's registration keeps it: whether a
 * turn runs, and the mark that makes the next stop a person's turn.
 */
const session = { isIdle: (): boolean => false, markPersonTurn: (_isOn: boolean): void => undefined }

/** Binds the main loop's state, once, where the module registers its hooks. */
export function bindSession(isIdle: () => boolean, markPersonTurn: (isOn: boolean) => void): void {
  session.isIdle = isIdle
  session.markPersonTurn = markPersonTurn
}

/** Adds a text to the session for the builder's next turn; it starts no turn. */
async function appendText($: Engine, text: string): Promise<void> {
  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } }).catch(() => undefined)
}

/**
 * Starts a turn of the builder's own with this text: a person's command or
 * yes started it, so at its stop it counts as a person's turn. The engine
 * refuses a submit from the hook that is running, so a zero-delay timer
 * submits it once the hook has answered, and the prompt starts as soon as
 * the session is idle. No `consent` is sent: the turn is devloop's message to
 * the builder. A submit that is refused takes the mark back and leaves the
 * text in the session, for the builder's next turn.
 */
export function startTurn($: Engine, text: string): void {
  session.markPersonTurn(true)
  const instead = (): void => {
    session.markPersonTurn(false)
    void appendText($, text)
  }
  try {
    $.clock.after(0, () => {
      void $.prompt.submit({ text }).catch(instead)
    })
  } catch {
    instead()
  }
}

/** Hands the builder a turn text outside a person's prompt: a turn started with it, or with `elicitation.start` off a row in the session. */
async function handOver($: Engine, cfg: Config, text: string): Promise<void> {
  if (cfg.elicitation.start === 'on') {
    startTurn($, text)
  } else {
    await appendText($, text)
  }
}

/** Who an offer's own audit lines name: the person, through an offer. */
const OFFER_ACTOR: Actor = { kind: 'person', name: 'offer' }

/** Keeps an event's answer; a failure to keep it is logged, and the safe point still asks the event only once. */
async function keep($: Engine, root: string, kind: OfferKind, key: string, isYes: boolean): Promise<void> {
  const now = await $.clock.now().catch(() => 0)
  await saveOffers($, root, offers => withAnswer(offers, kind, key, isYes ? 'yes' : 'no', now)).catch((error: unknown) => {
    $.ui.log(`devloop: the answer to an offer could not be kept: ${String(error)}`, { to: 'debug' })
  })
}

/** The events being asked or acted on now: a safe point that comes meanwhile leaves them alone. */
const inFlight = new Set<string>()

const eventOf = (one: { kind: string; key: string }): string => `${one.kind}\n${one.key}`

/** SPEC.md and features.json of the spec being written, as they are now. */
async function specFilesOf($: Engine, at: Place, loop: Loop): Promise<{ text: string; features: string }> {
  const dir = specDir(at, loop)
  const read = async (file: string): Promise<string> => ((await $.fs.exists(`${dir}/${file}`).catch(() => false)) ? await $.fs.read(`${dir}/${file}`).catch(() => '') : '')

  return { text: await read('SPEC.md'), features: await read('features.json') }
}

/** What a safe point reads: the loop, the offers, learning and follow-up stores, and in the spec phase the spec's two files. It runs no check and no git command. */
async function factsNow($: Engine, at: Place, cfg: Config, branch: string | null | undefined): Promise<OfferFacts> {
  const loop = await loopOf($)
  const offers = await offersNow($, at.root)
  const watches = followupsIn(await $.store.get(followKey(at.root)).catch(() => undefined)).watches

  return {
    loop,
    cfg,
    offers,
    branch: branch === undefined ? loop.limit.branch : branch,
    learned: await learnedNow($, at.root).catch(() => EMPTY_LEARNED),
    watch: watches[watches.length - 1] ?? null,
    spec: loop.phase === 'spec' && loop.spec !== null ? await specFilesOf($, at, loop) : null,
    hasEvalTasks: offers.model !== null && (await $.fs.exists(`${at.root}/evals/tasks`).catch(() => false)),
  }
}

/**
 * What a yes did: the turn text it hands the builder, if any, and the action
 * it left running (it ends the safe point; its event stays in flight until it
 * settles, and it never rejects).
 */
type Done = { text: string | null; running: Promise<void> | null }

const NOTHING: Done = { text: null, running: null }

/** An action's failure, said in one line. */
function toastFailure($: Engine, error: unknown): void {
  $.ui.toast(`devloop: ${firstLine(String((error as Error | undefined)?.message ?? error), 200)}`, { timeoutMs: 12_000 })
}

/** Runs the person's /devloop command an offer stands for; the first line of its answer is toasted. */
async function asPerson($: Engine, args: string, turnId: string | null): Promise<CommandRunResult> {
  const said = await command($, personsCommand(args), turnId)
  const line = firstLine(said.text ?? '', 200)
  if (line !== '') {
    $.ui.toast(`devloop: ${line}`, { timeoutMs: 12_000 })
  }

  return said
}

/** A command's context as one turn text, its lines joined by a blank line; null when it has none. */
const contextOf = (said: CommandRunResult): string | null => ((said.context ?? []).length === 0 ? null : (said.context ?? []).join('\n\n'))

/**
 * An action that runs checks (approve, verify, eval). At a person's prompt it
 * is awaited and its turn text goes with that prompt; at a turn's end or an
 * idle event it is started and not awaited, so it holds no turn, and its turn
 * text is handed over when it ends.
 */
async function startedOr($: Engine, cfg: Config, point: SafePoint, work: () => Promise<string | null>): Promise<Done> {
  if (point === 'prompt') {
    return { text: await work(), running: null }
  }
  const running = work()
    .then(async text => {
      if (text !== null) {
        await handOver($, cfg, text)
      }
    })
    .catch((error: unknown) => toastFailure($, error))

  return { text: null, running }
}

/**
 * An offer whose dialog is its command's: the command runs as the person's,
 * and the event keeps `yes` when the command acted and `no` otherwise
 * (declined, refused before asking, or failed).
 */
async function byCommand($: Engine, at: Place, cfg: Config, point: SafePoint, offer: Offer, turnId: string | null): Promise<Done> {
  switch (offer.kind) {
    case 'approve': {
      $.ui.toast(`devloop: the spec "${offer.data.name}" looks ready; running its checks before asking you to approve.`, { timeoutMs: 12_000 })

      return startedOr($, cfg, point, async () => {
        let isYes = false
        try {
          const said = await asPerson($, 'approve', turnId)
          isYes = (await loopOf($)).phase === 'build'

          return isYes ? contextOf(said) : null
        } finally {
          await keep($, at.root, offer.kind, offer.key, isYes)
        }
      })
    }
    case 'promote': {
      const id = offer.data.id
      let isYes = false
      try {
        await asPerson($, `rules promote ${id}`, turnId)
        isYes = (await learnedNow($, at.root)).rules.some(one => one.id === id && one.status === 'promoted')
      } finally {
        await keep($, at.root, offer.kind, offer.key, isYes)
      }

      return NOTHING
    }
    default:
      await keep($, at.root, offer.kind, offer.key, false)

      return NOTHING
  }
}

/**
 * Whether a text typed under Other is a yes: for `decisions` it is the
 * person's note, for `open-spec` the spec's name (an empty slug is a no);
 * anywhere else it has no meaning and is a no.
 */
function isTypedYes(offer: Offer, typed: string): boolean {
  switch (offer.kind) {
    case 'decisions':
      return typed.trim() !== ''
    case 'open-spec':
      return specSlug(typed) !== ''
    default:
      return false
  }
}

/** What the yes of an offer with its own dialog does, once its answer is kept. `typed`: the text typed under Other, if that was the answer. */
async function onYes($: Engine, at: Place, cfg: Config, point: SafePoint, offer: Offer, typed: string | null, turnId: string | null): Promise<Done> {
  switch (offer.kind) {
    case 'budget': {
      const usd = offer.data.raised
      // Over the policy's cap for this session, as /devloop budget sets it.
      await audit($, at.root, 'budget-set', OFFER_ACTOR, `$${usd.toFixed(2)}`, null, `an estimate-based cap for this session, twice the $${offer.data.cap.toFixed(2)} reached`)
      await save($, at.root, before => ({ ...before, budgetUsd: usd, isOverBudget: false }))

      return { text: budgetText(usd), running: null }
    }
    case 'continue':
      return { text: contextOf(await asPerson($, `continue ${offer.data.n}`, turnId)), running: null }
    case 'verify':
      return startedOr($, cfg, point, async () => {
        const said = (await asPerson($, 'verify', turnId)).text ?? ''

        return said.startsWith('Verification failed') ? verifyFailedText(said) : null
      })
    case 'decisions': {
      const note = typed === null ? 'accepted as it is' : typed.trim().slice(0, 300)
      const ids = offer.data.ids
      const open = (await loopOf($)).findings.filter(one => ids.includes(one.id) && one.status === 'open' && one.route === 'decision').map(one => one.id)
      if (open.length === 0) {
        $.ui.toast('devloop: No finding is waiting for your decision.', { timeoutMs: 12_000 })

        return NOTHING
      }
      const settled: string[] = []
      for (const id of open) {
        if (/ is resolved/.test(await resolveFinding($, at, id, note))) {
          settled.push(id)
          await audit($, at.root, 'finding-resolved', OFFER_ACTOR, id, (await loopOf($)).tree, firstLine(note, 200))
        }
      }

      return settled.length === 0 ? NOTHING : { text: settledText(settled, note), running: null }
    }
    case 'tests': {
      // What is accepted is the content at the moment of the yes, hashed now, of the files the dialog counted.
      const accepted = await acceptTests($, at, cfg, offer.data.files)
      if (accepted.length === 0) {
        $.ui.toast('devloop: No approved test file has changed.', { timeoutMs: 12_000 })

        return NOTHING
      }
      await audit($, at.root, 'tests-accepted', OFFER_ACTOR, accepted.join(', '), (await loopOf($)).tree)
      $.ui.toast(`devloop: ${acceptedText(accepted)}`, { timeoutMs: 12_000 })

      return NOTHING
    }
    case 'open-spec': {
      const name = typed === null ? offer.data.name : specSlug(typed)

      return { text: contextOf(await asPerson($, `spec ${name}`, turnId)), running: null }
    }
    case 'review':
      await asPerson($, 'review', turnId)

      return NOTHING
    case 'done':
      // Its own dialogs follow (the gate's, the attestation): a no to them keeps this yes, and the typed command remains.
      await asPerson($, 'done', turnId)

      return NOTHING
    case 'eval':
      // Its own confirmation, with the projected cost, follows.
      return startedOr($, cfg, point, async () => {
        await asPerson($, 'eval', turnId)

        return null
      })
    case 'proposals': {
      const marked = await handProposals($, at.root, offer.data.ids, await $.clock.now().catch(() => 0))
      if (marked.length === 0) {
        return NOTHING
      }
      await audit($, at.root, 'proposals-handed', OFFER_ACTOR, marked.join(', '), (await loopOf($)).tree)
      // Each line exactly as the dialog showed it: the person approved that text.
      const lines = offer.data.lines.filter((_, n) => marked.includes(offer.data.ids[n] ?? ''))

      return { text: proposalsText(lines), running: null }
    }
    default:
      return NOTHING
  }
}

/** Asks one offer and does what the answer says; anything but its yes (or a typed text that is one), a closed dialog or one that failed is a no. */
async function askOne($: Engine, at: Place, cfg: Config, point: SafePoint, offer: Offer, turnId: string | null): Promise<Done> {
  if (offer.dialog === 'command') {
    return byCommand($, at, cfg, point, offer, turnId)
  }
  const picked = await $.ui.ask(offer.question, offer.options).catch(() => null)
  const typed = typeof picked === 'string' && !offer.options.includes(picked) ? picked : null
  const isYes = picked === offer.yes || (typed !== null && isTypedYes(offer, typed))
  // Kept before the action runs: an action that fails is not asked again.
  await keep($, at.root, offer.kind, offer.key, isYes)
  if (!isYes) {
    return NOTHING
  }

  return onYes($, at, cfg, point, offer, typed, turnId).catch((error: unknown) => {
    toastFailure($, error)

    return NOTHING
  })
}

/**
 * Asks the offers due at a safe point, in order, the facts read again after
 * each answer; each kind at most once here. At a person's prompt every due
 * offer is asked and every action awaited, and the turn texts of the yes
 * answers are returned, for that prompt's context. At a turn's end and at an
 * idle event the first yes with a turn text starts a turn with it (with
 * `elicitation.start` off it is appended to the session instead) and ends the
 * safe point, as does an action left running: what was not asked is still
 * due at the next one. Resolves the turn texts kept for a prompt and how many
 * offers were asked.
 */
export async function offerAt($: Engine, at: Place, cfg: Config, point: SafePoint, ways: Ways): Promise<{ texts: string[]; asked: number }> {
  const texts: string[] = []
  const kinds = new Set<OfferKind>()
  const result = (): { texts: string[]; asked: number } => ({ texts, asked: kinds.size })
  if (cfg.elicitation.offers !== 'on') {
    return result()
  }
  for (;;) {
    const facts = await factsNow($, at, cfg, ways.branch)
    const offer = dueOffers(facts).find(one => !kinds.has(one.kind) && !inFlight.has(eventOf(one)))
    if (offer === undefined) {
      return result()
    }
    kinds.add(offer.kind)
    const event = eventOf(offer)
    inFlight.add(event)
    let done: Done = NOTHING
    try {
      done = await askOne($, at, cfg, point, offer, ways.turnId)
    } finally {
      const running = done.running
      if (running === null) {
        inFlight.delete(event)
      } else {
        void running.then(() => inFlight.delete(event))
      }
    }
    if (done.text !== null) {
      if (point === 'prompt') {
        texts.push(done.text)
      } else if (cfg.elicitation.start === 'on') {
        startTurn($, done.text)

        return result()
      } else {
        // With elicitation.start off the builder reads it at its next turn.
        await appendText($, done.text)
      }
    }
    if (done.running !== null) {
      return result()
    }
  }
}

/**
 * An event while idle: a review round settled, the proposer answered, or a
 * watched pull request merged. With no turn running the offers due are asked
 * now, as at a turn's end; while one runs nothing is asked: its stop asks.
 * `cfg`: the policy in force, when the caller has it.
 */
export async function offerIdle($: Engine, at: Place, cfg?: Config): Promise<void> {
  if (!session.isIdle()) {
    return
  }
  const policy = cfg ?? (await policyInForce($, at).catch(() => null))?.cfg
  if (policy !== undefined) {
    await offerAt($, at, policy, 'idle', { turnId: null })
  }
}
