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
import { followupsFor } from './coord'
import { audit, personsCommand } from './journal'
import { learnedNow } from './learner'
import { budgetText, dueOffers, offersOf, withAnswer } from './offers'
import type { Offer, OfferFacts, OfferKind, Offers } from './offers'
import { firstLine } from './records'
import type { Actor } from './records'
import { loopOf, policyInForce, save, specDir } from './state'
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

/**
 * Starts a turn of the builder's own with this text once the session is
 * idle: a person's command or yes started it, so at its stop it counts as a
 * person's turn. `consent` names that act, which a submit from the hook
 * holding it needs; such a submit resolves as it is queued, and the engine
 * refuses one without it. Resolves whether the turn was queued; the mark is
 * taken back if it was not, and the caller keeps the text another way.
 */
export async function startTurn($: Engine, text: string, consent: string): Promise<boolean> {
  session.markPersonTurn(true)
  const isQueued = await $.prompt.submit({ text, consent: consent.slice(0, 4096) }).then(() => true, () => false)
  if (!isQueued) {
    session.markPersonTurn(false)
  }

  return isQueued
}

/** Who an offer's own audit lines name: the person, through an offer. */
const OFFER_ACTOR: Actor = { kind: 'person', name: 'offer' }

const keyOf = (root: string): string => `offers:${root}`

/** The repository's offers record as kept (`offers:<root>`). */
export async function offersNow($: Engine, root: string): Promise<Offers> {
  return offersOf(await $.store.get(keyOf(root)).catch(() => undefined))
}

/** Changes the offers record. */
export async function saveOffers($: Engine, root: string, change: (offers: Offers) => Offers): Promise<Offers> {
  const next = change(await offersNow($, root))
  await $.store.set(keyOf(root), next)

  return next
}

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
  const watches = (await followupsFor($, at.root).catch(() => null))?.watches ?? []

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

/** What a yes did: the turn text it hands the builder, if any, and whether it left an action running that ends the safe point. */
type Done = { text: string | null; isStarted: boolean }

const NOTHING: Done = { text: null, isStarted: false }

/** Runs the person's /devloop command an offer stands for; the first line of its answer is toasted. */
async function asPerson($: Engine, args: string, turnId: string | null): Promise<CommandRunResult> {
  const said = await command($, personsCommand(args), turnId)
  const line = firstLine(said.text ?? '', 200)
  if (line !== '') {
    $.ui.toast(`devloop: ${line}`, { timeoutMs: 12_000 })
  }

  return said
}

/**
 * An offer whose dialog is its command's: the command runs as the person's,
 * and the event keeps `yes` when the command acted and `no` otherwise
 * (declined, or refused before asking).
 */
async function byCommand($: Engine, at: Place, offer: Offer, turnId: string | null): Promise<Done> {
  switch (offer.kind) {
    case 'promote': {
      const id = offer.data.id
      await asPerson($, `rules promote ${id}`, turnId)
      const isYes = (await learnedNow($, at.root)).rules.some(one => one.id === id && one.status === 'promoted')
      await keep($, at.root, offer.kind, offer.key, isYes)

      return NOTHING
    }
    default:
      await keep($, at.root, offer.kind, offer.key, false)

      return NOTHING
  }
}

/** What the yes of an offer with its own dialog does, once its answer is kept. */
async function onYes($: Engine, at: Place, offer: Offer): Promise<Done> {
  switch (offer.kind) {
    case 'budget': {
      const usd = offer.data.raised
      // Over the policy's cap for this session, as /devloop budget sets it.
      await audit($, at.root, 'budget-set', OFFER_ACTOR, `$${usd.toFixed(2)}`, null, `an estimate-based cap for this session, twice the $${offer.data.cap.toFixed(2)} reached`)
      await save($, at.root, before => ({ ...before, budgetUsd: usd, isOverBudget: false }))

      return { text: budgetText(usd), isStarted: false }
    }
    default:
      return NOTHING
  }
}

/** Asks one offer and does what the answer says; anything but its yes, a closed dialog or one that failed is a no. */
async function askOne($: Engine, at: Place, offer: Offer, turnId: string | null): Promise<Done> {
  if (offer.dialog === 'command') {
    return byCommand($, at, offer, turnId)
  }
  const picked = await $.ui.ask(offer.question, offer.options).catch(() => null)
  const isYes = picked === offer.yes
  // Kept before the action runs: an action that fails is not asked again.
  await keep($, at.root, offer.kind, offer.key, isYes)
  if (!isYes) {
    return NOTHING
  }

  return onYes($, at, offer).catch((error: unknown) => {
    $.ui.toast(`devloop: ${firstLine(String((error as Error | undefined)?.message ?? error), 200)}`, { timeoutMs: 12_000 })

    return NOTHING
  })
}

/**
 * Asks the offers due at a safe point, in order, the facts read again after
 * each answer; each kind at most once here. At a person's prompt every due
 * offer is asked and the turn texts of the yes answers are returned, for that
 * prompt's context. At a turn's end and at an idle event the first yes with
 * a turn text starts a turn with it (with `elicitation.start` off it is
 * appended to the session instead) and ends the safe point, as does an
 * action left running: what was not asked is still due at the next one.
 * Resolves the turn texts kept for a prompt and how many offers were asked.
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
    let done: Done
    try {
      done = await askOne($, at, offer, ways.turnId)
    } finally {
      inFlight.delete(event)
    }
    if (done.text !== null) {
      if (point === 'prompt') {
        texts.push(done.text)
      } else if (cfg.elicitation.start === 'on' && (await startTurn($, done.text, `Picked "${offer.yes}" for: ${offer.question}`))) {
        return result()
      } else {
        // With elicitation.start off, or a turn the engine would not queue, the builder reads it at its next turn.
        await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: done.text }] } }).catch(() => undefined)
      }
    }
    if (done.isStarted) {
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
