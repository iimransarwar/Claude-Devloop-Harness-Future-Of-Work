import { describe, expect, test } from 'claude-code/testing'

import { parseReview, reviewPrompt, settleRound } from '../../hooks/findings'
import { change, devloop, edit, prompt, start, stop, world } from '../world'
import type { Dollar, World } from '../world'

// specs/request-coverage: with no spec, the reviewer is given what the person
// asked for and checks the change against it. One test per criterion, named
// by its number; features.json runs each by that name.

type Ask = { text: string; at: number; isOpen: boolean; isCut: boolean }
type Found = { id: string; file: string; line: number; route: string; status: string; isBlocking: boolean; problem: string }

/** The messages devloop kept with the change. */
const asksOf = (w: World): Ask[] => (w.store['loop:/repo'] as { value?: { asks?: Ask[] } } | undefined)?.value?.asks ?? []
const findingsOf = (w: World): Found[] => (w.store['loop:/repo'] as { value?: { findings?: Found[] } } | undefined)?.value?.findings ?? []

/** A reviewer agent's turn ends with this answer. */
const answer = ($: Dollar, agentId: string, text: string) =>
  $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: `t-${agentId}`, agentId, reason: 'answer' })

const CHARGE = ['import x', 'export function charge(cents: number) {', '  return Math.floor(cents)', '}'].join('\n')

/** The first edit of a change, verified at its stop: a prompt after this arrives after the first edit. */
async function firstEdit($: Dollar, w: World): Promise<void> {
  w.files['/repo/src/charge.ts'] = CHARGE
  await edit($, '/repo/src/charge.ts')
  change(w, 'src/charge.ts')
  expect((await stop($)).block).toBeUndefined()
}

/** The kept messages as the reviewer cites them: the file `REQUEST`. */
const REQUEST = ['[message 1, before the first edit]', 'add a reset link', 'and lock the account after five tries'].join('\n')

const settle = (text: string, tier: 'low' | 'medium' | 'high') =>
  settleRound({ round: 1, tier, prior: [], answers: [{ name: 'general', parsed: parseReview(text) }], files: { REQUEST, 'src/charge.ts': CHARGE } })

describe('request coverage', () => {
  test('1: a prompt is kept with the change as the words the person typed', async ($, on) => {
    const w = world(on)
    await start($)
    await prompt($, 'add a reset link <system-reminder>hook text nobody typed</system-reminder>')
    await prompt($, '<task-notification>a background task ended</task-notification>')
    const asks = asksOf(w)
    expect(asks.map(one => one.text)).toEqual(['add a reset link'])
    expect(asks[0]?.isOpen).toBe(false)
    expect(asks[0]?.isCut).toBe(false)
  })

  test('2: before the first edit only the latest five prompts are kept', async ($, on) => {
    const w = world(on)
    await start($)
    for (const text of ['first ask', 'second ask', 'third ask', 'fourth ask', 'fifth ask', 'sixth ask']) {
      await prompt($, text)
    }
    expect(asksOf(w).map(one => one.text)).toEqual(['second ask', 'third ask', 'fourth ask', 'fifth ask', 'sixth ask'])
    expect(asksOf(w).every(one => !one.isOpen)).toBe(true)
  })

  test('3: after the first edit each prompt is added and marked so, the latest twenty at most', async ($, on) => {
    const w = world(on)
    await start($)
    await prompt($, 'add a reset link')
    await firstEdit($, w)
    await prompt($, 'also lock the account after five tries')
    expect(asksOf(w).map(one => [one.text, one.isOpen])).toEqual([['add a reset link', false], ['also lock the account after five tries', true]])
    for (let i = 1; i <= 20; i += 1) {
      await prompt($, `later message ${i}`)
    }
    const asks = asksOf(w)
    expect(asks[0]?.text).toBe('add a reset link')
    expect(asks.filter(one => one.isOpen).length).toBe(20)
    expect(asks.some(one => one.text === 'also lock the account after five tries')).toBe(false)
    expect(asks[asks.length - 1]?.text).toBe('later message 20')
  })

  test('4: pasted text is kept up to 4,000 characters and says when it was cut', async ($, on) => {
    const w = world(on)
    await start($)
    await prompt($, `review this\n<pasted_content id="7">${'p'.repeat(5000)}</pasted_content id="7">`)
    await prompt($, 'and this <pasted_content id="8">a short paste</pasted_content>')
    const [long, short] = asksOf(w)
    expect(long?.text.startsWith('review this')).toBe(true)
    expect(long?.text).toContain('p'.repeat(4000))
    expect(long?.text).not.toContain('p'.repeat(4001))
    expect(long?.text).toContain('[pasted text cut: 4000 of 5000 characters kept]')
    expect(long?.isCut).toBe(true)
    expect(short?.text.startsWith('and this')).toBe(true)
    expect(short?.text).toContain('[pasted text]')
    expect(short?.text).toContain('a short paste')
    expect(short?.isCut).toBe(false)
  })

  test('5: with no spec the reviewer is given the kept messages, line by line; with a spec it is not', async ($, on) => {
    const w = world(on)
    await start($)
    await prompt($, 'add a reset link\nand lock the account after five tries')
    await firstEdit($, w)
    await prompt($, 'yes, five tries')
    expect(await devloop($, 'review')).toMatch(/round 1 of 2 started/)
    const said = w.spawned[0]?.prompt ?? ''
    expect(said).toMatch(/against what the person asked for/)
    expect(said).toContain('1| [message 1, before the first edit]')
    expect(said).toContain('2| add a reset link')
    expect(said).toContain('3| and lock the account after five tries')
    expect(said).toContain('4| [message 2, after the first edit]')
    expect(said).toContain('5| yes, five tries')
    expect(said).toContain('`REQUEST:<line>`')
    // The pure prompt, both ways: a spec is the requirement, so the messages are left out.
    const facts = {
      brief: 'Review the change.', reviewMd: null, base: 'b0', diff: null, tier: 'medium', changed: ['src/charge.ts'], checks: [], round: 1, maxRounds: 2, open: [], nextId: 1,
      asks: [{ text: 'add a reset link', at: 1, isOpen: false, isCut: false }],
    }
    expect(reviewPrompt({ ...facts, spec: null } as never)).toContain('2| add a reset link')
    expect(reviewPrompt({ ...facts, spec: 'login' } as never)).not.toContain('add a reset link')
  })

  test('6: a finding that quotes the kept messages is a decision for the person and blocks at every tier', async () => {
    const quoted = 'F1 | medium | REQUEST:3 | lock the account after five tries | no lockout anywhere | searched src/ for lock | fix\nVERDICT: FAIL'
    for (const tier of ['low', 'medium', 'high'] as const) {
      const settled = settle(quoted, tier)
      const made = settled.findings[0]
      expect(made?.file).toBe('REQUEST')
      expect(made?.line).toBe(3)
      expect(made?.route).toBe('decision')
      expect(made?.status).toBe('open')
      expect(made?.isBlocking).toBe(true)
      expect(made?.problem).toBe('asked for, not in the change: no lockout anywhere')
      expect(settled.isPassing).toBe(false)
    }
    // Words the person never wrote give a finding no such standing.
    const invented = settle('F1 | medium | REQUEST:3 | add two-factor sign-in | missing | searched src/\nVERDICT: FAIL', 'medium')
    expect(invented.findings[0]?.status).toBe('note')
    expect(invented.findings[0]?.problem).not.toContain('asked for, not in the change')
    expect(invented.isPassing).toBe(true)
  })

  test('7: through the hooks, a missing requirement reaches the person as a decision, with no restatement', async ($, on) => {
    const w = world(on)
    await start($)
    await prompt($, 'add a reset link\nand lock the account after five tries')
    await firstEdit($, w)
    expect(await devloop($, 'review')).toMatch(/round 1 of 2 started/)
    // The settled round asks the person about the finding (specs/elicitation): they leave it for later.
    w.answer = 'Not now'
    await answer($, 'agent-1', 'F1 | high | REQUEST:3 | lock the account after five tries | no lockout anywhere | searched src/ for lock\nVERDICT: FAIL')
    expect(w.questions.some(one => /^F1 awaits your decision before this change ships:/.test(one))).toBe(true)
    // The quote is read from the kept messages, so the answer is not sent back to be restated.
    expect(w.spawned.length).toBe(1)
    expect(findingsOf(w)[0]?.route).toBe('decision')
    expect(findingsOf(w)[0]?.problem).toBe('asked for, not in the change: no lockout anywhere')
    expect(await devloop($, 'status')).toMatch(/\[ \] Independent review: F1 awaits a person's decision/)
    w.answer = 'Resolve'
    expect(await devloop($, 'findings resolve F1 not needed for now')).toMatch(/F1 is resolved: not needed for now[\s\S]*the review round passes/)
  })

  test('8: a new change starts with none of the last change\'s messages', async ($, on) => {
    const w = world(on)
    await start($)
    await prompt($, 'add a reset link')
    await firstEdit($, w)
    await prompt($, 'also lock the account after five tries')
    expect(asksOf(w).length).toBe(2)
    // The change shipped: nothing differs from the base any more. The next prompt looks at the tree itself, with no stop between.
    w.changed = []
    w.tree = 't0'
    await prompt($, 'rename the helper')
    expect(asksOf(w).map(one => [one.text, one.isOpen])).toEqual([['rename the helper', false]])
  })
})
