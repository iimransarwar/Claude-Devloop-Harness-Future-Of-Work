# elicitation
Kind: change to existing behaviour · Size: full
Related specs: memory, request-coverage

## Intent
A person who has decided something does not have to type again to make
devloop act on it. A `/devloop` command that hands the builder something to do
starts the builder's turn by itself, and where devloop used to tell the person
to type a command (approve the spec, settle a finding, raise the cap, start a
review, close the change) it asks them in a dialog and runs the next step on
their yes. Every typed command still works.

## Context
- **A command's answer.** `answerCommand` in `hooks/register.tsx` calls
  `command($, e, turnId)` (`hooks/commands.ts`) and returns its
  `{ text, context? }`. `text` is shown to the person; `context` is attached
  to the conversation but starts no turn, so the person types "go". Eight
  answers carry context today: `spec` (`startSpec`), `approve`, `allow` (two
  shapes), `questions close`, `continue` (`hooks/rounds.ts`), `learn` (two
  shapes) and `prune` (`hooks/learning.ts`). `findings resolve` carries none.
- **`turnId`.** `register.tsx` keeps the main loop's running turn in
  `turnId` (`turn.start` sets it, the main `turn.complete` clears it);
  `isIdle = () => turnId === null`. `command` already receives it (`allow`
  says "this turn" or "the next turn" from it).
- **Starting a turn.** `$.prompt.submit({ text })` starts a turn of the
  builder's own once the session is idle; it is used, never awaited, in
  `hooks/review.ts` (fix hand-back), `hooks/background.ts` (a background check
  failed) and `hooks/coord.ts` (a pull request's checks). The `prompt.submit`
  hook returns early for a prompt whose origin is not `composer`, `bridge` or
  `sdk`, so such a turn is not a person's turn (`live.isPersonTurn` stays
  false) and gets none of devloop's prompt context. The engine refuses the
  call from a `command.run` hook and from a `classic.Stop` hook, with or
  without `consent` in the test host (`prompt.submit: called from a
  command.run hook, it would wait on the turn this hook is holding; submit
  from a later event`); a call from a timer's callback (`$.clock.after`,
  as `hooks/coord.ts` sets one for its polls) is outside any hook and is
  taken. Both were tried against the test host on 2026-12-20.
- **Dialogs.** `$.ui.ask(question, options)` asks the person and answers the
  label they picked or the text they typed under Other; `confirm($, question,
  yes, no)` in `hooks/journal.ts` wraps it (anything but `yes`, or a dialog
  that fails, is a no). Every person's key already confirms this way inside
  its command. One dialog is already opened by the harness itself:
  `askPending` in `hooks/work.ts` asks about a proposed work mode at a
  person's prompt and at a turn's end (`classic.Stop`), with the option that
  removes checks never first.
- **A person's command run for them.** `personsCommand(text)` in
  `register.tsx` builds a `/devloop` command with a composer origin for a
  pane button's press ("typed by the person, whose hand the press is").
- **Where a person is told to type today** (each stays as the fallback):
  `hooks/gate.ts` (`awaiting a person: /devloop approve`, `not run: /devloop
  review`, the tests row), `hooks/work.ts` `decideMode` (`Spec mode starts
  when a person runs /devloop spec <name>`), `hooks/review.ts` (the decisions
  toast and hand-back text), `hooks/learner.ts` (`proposals waiting:
  /devloop learn`, `/devloop rules promote <id>`), `hooks/state.ts`
  `markError` (`/devloop verify retries`), `register.tsx` `checkBudget`
  (`/devloop budget <usd> raises it`) and the model-change toast (`Run
  /devloop eval`), `hooks/limits.ts` (`/devloop continue`), the status
  report in `commands.ts` (`/devloop done closes the change once it is
  merged`), and `skills/spec/SKILL.md` steps 1 and 12.
- **State the offers read.** The loop (`loop:<root>`: `phase`, `spec`,
  `findings`, `review`, `verify`, `limit`, `budgetUsd`, `isOverBudget`,
  `testHashes`, `evidence`, `exemptionsUsed`), `learning:<root>`
  (`hooks/autolearn.ts`: `proposals`, `rules` with `isTold`),
  `followups:<root>` (`hooks/coord.ts`: `watches` with `ended: 'merged'`),
  `model:<root>` (the model last seen, set at `session.start`).
- **Tests unchanged since approval.** `testsRow` in `hooks/gate.ts` is met
  when no approved test file's hash differs (`evidence.testsChanged`, from
  `evidenceOf` in `hooks/evidence.ts`) or a glob in `loop.exemptionsUsed`
  covers each one. An exemption is recorded only for an edit made while
  `/devloop allow` was in force, so tests the build changed without one can
  never be accepted afterwards (seen while building spec `memory`).
- **Policy.** `hooks/config.ts`: one parser per key, `DEFAULTS`, an error
  line and a safe value when a key is malformed (`library` falls to `off`).
- **Audit.** `AUDIT_ACTIONS` in `hooks/records.ts` and the `action` enum in
  `schemas/audit-event@1.json` list every action; a new one goes in both.
- **Tests.** `claude plugin test .` runs every `*.test.ts` (about 35 s; no
  single-file run). `tests/world.ts`: `w.questions` and `w.offered` keep
  each dialog's question and options, `w.answer` is what the person answers
  and `w.onAsk` runs before each answer is read, `w.submitted` keeps each
  `$.prompt.submit` text (a person's `prompt($)` included), `w.contexts`
  each prompt's attached context, `w.toasts`, `w.store`. A test's session is
  idle unless it calls `$.turn.start`. A timer runs only in a test that
  takes the kit's mock clock (`mock.clock(on, { now })` with `world(on,
  config, { isClockMocked: true })`, as `tests/d2.test.ts` does) and moves
  it with `clock.advance(ms)`; in any other test `$.clock.after` sets
  nothing and its callback never runs.

## Stack
None: the change adds no dependency and relies on no new engine call; it uses `$.ui.ask`, `$.prompt.submit`, `$.clock.after`, `$.session.append`, `$.store` and `$.fs.exists`, which the plugin already calls.

## Constraints
- A person holds the keys (DESIGN principle 3): nothing in this change lets
  an agent, a subagent, a peer session or a schedule approve, exempt, accept
  or close anything. Every offer is a dialog only the person at the session
  can answer, and a dialog that fails or is closed is a no.
- An option that relaxes a guard or spends the person's say is never the
  first option, so Enter never picks it: `Not now` comes first for
  `budget`, `continue`, `decisions`, `tests` and `proposals`. The yes comes
  first for `verify`, `open-spec`, `review`, `done` and `eval`, which relax
  nothing: each starts something whose own guards and dialogs still hold.
  `approve` and `promote` keep their commands' dialogs as they are.
- The question of a dialog is written by the harness. Words an agent wrote
  (a proposed spec's reason, a finding's problem, a proposal's text) appear
  in it only as named, quoted data, cut to the lengths given below.
- Nothing a proposer, a reviewer or a subagent wrote reaches the builder
  unless a person approved that exact text in a dialog that showed it whole.
- No new tool and no change to an existing tool's schema: the tool list is
  part of the prompt cache's prefix.
- Every typed command keeps its behaviour, its refusals for a non-person and
  its own confirmation. Every toast and gate note that names a command stays
  as it is.
- A session with no person at it (a dialog cannot open) behaves as today:
  no offer is asked twice for one event, and nothing is decided for them.
- An offer holds a turn's end for its dialog and for a quick change of
  state, never for checks: at a turn's end and at an idle event the
  `approve`, `verify` and `eval` actions are started and not awaited.
- Both halves can be switched off in `devloop.json`.

## Out of scope
- Offers for `/devloop mode`, `/devloop base`, `/devloop library`,
  `/devloop cache`, `/devloop eval adopt`, `/devloop rules drop` and
  `/devloop regressions retire`: they stay typed.
- Closing a change that is green but not known to be merged: devloop learns
  of a merge only from a pull request it watches (`followUp.ci`).
- A dialog that turns a decision finding into work for the builder ("have it
  fixed"): the person says so in the chat.
- Changing how any command decides, what the gate requires or what a review
  reads.
- Audit findings #4, #5, #6, #7, #8, #10, #13 and #15 of the learning audit:
  they are the next spec, `learning-loop`.

## Acceptance criteria
1. A person's `/devloop approve` that approves the spec while no turn is
   running starts one turn whose text is the approval's context (`The person
   approved the spec "<name>". Build it one failing feature at a time, …`),
   and the command's answer no longer carries that context.
2. The same holds for every other `/devloop` command a person types whose
   answer carries context for the builder: `spec <name>`, `questions close`,
   `allow`, `continue`, `learn`, `prune` and `findings resolve`, which
   gains the context `The person settled <ids> as decided: "<note>". …`.
3. A command typed while a turn is running, a command that did not come from
   a person, and any command while `elicitation.start` is `"off"` start no
   turn: the context stays on the command's answer.
4. At a safe point in the spec phase, when nothing blocks approval and this
   spec text has not been offered before, devloop runs the approval for the
   person: its own dialog (`Approve` / `Not yet`) opens, and on `Approve`
   the spec is approved and the build is handed to the builder.
5. When the builder proposes spec mode with the `devloop_mode` tool, the
   person is asked at the next safe point whether to open a spec with the
   suggested name; on `Open the spec` the spec phase opens under that name
   and the spec is handed to the builder.
6. When a review round leaves findings that wait on a person, the person is
   asked whether to accept them; on `Accept as they are` each is resolved
   with the note `accepted as it is`, and a note typed under Other resolves
   them with that note; the builder is told what was decided.
7. A trial rule that reached `promoteHits` is offered for promotion through
   the promotion's own dialog, and waiting proposals are offered to be
   handed to the builder, whose turn then carries each proposal's whole
   text; a proposal nobody approved still reaches no turn.
8. After the stop gate could not run, the person is asked whether to run the
   checks; on `Run the checks` they run as `/devloop verify` runs them and
   the Verification row follows their result.
9. When the session's cost cap is reached, the person is asked whether to
   raise it to twice the cap; on `Raise the cap` the cap is doubled, work is
   no longer refused, and the builder is told to carry on.
10. At the loop limit the person is asked whether to allow more failed
    rounds, and on `Allow <n> more` the rounds are allowed and the builder
    told; with `autoReview` off, a verified change not yet reviewed is
    offered a review round, and `Start the review` starts it.
11. When a watched pull request of the open change has ended as merged, the
    person is asked whether to close the change; on `Close the change` it
    closes as `/devloop done` closes it.
12. After the model changed, in a repository with eval tasks, the person is
    asked whether to run the eval suite; either answer settles that change of
    model.
13. Approved test files the build changed can be accepted by a person, in a
    dialog devloop opens or with `/devloop tests accept`: the row `Tests
    unchanged since approval` is then met and names them as accepted, until
    one of them changes again.
14. An offer answered with anything but its yes is not asked again for the
    same event and is asked again for a new one; offers due together are
    asked one after another in a fixed order.
15. No offer is asked at a stop the gate blocks, at the turn end of a
    subagent that settled no review round and was not the proposer, or
    while `elicitation.offers` is `"off"`; in each case the toast or gate
    note still names the command to type.

## Design

### Approaches
1. **Start the turn from the command's answer; derive offers from state
   (chosen).** `answerCommand` submits a person's command context as a turn.
   A pure function lists the offers that are due from the loop and the three
   stores it reads, a small record remembers which events were answered, and
   one runner asks them at the safe points and calls the same code a typed
   command calls. Cost: one new pure module, one runner, hooks at three
   places. Risk: a dialog opened while the person is not looking.
2. **A queue of pending offers written where each event happens.** Each of
   the twelve places pushes an offer; the runner pops. It lost because the
   queue can outlive its event (a finding resolved by hand, a cap raised by
   command) and every such path would need to clean it, whereas a derived
   list is true by construction.
3. **A new builder tool, `devloop_ask`, through which the builder asks.** It
   lost because it changes the tool list (the cache prefix), and because the
   builder would word the question for a key the person holds.
4. **Only start turns after commands; keep every message that names a
   command.** The smallest version worth shipping, and criteria 1 to 3 are
   exactly it. It lost as the whole change because the person still types
   twelve different commands they are told about.

The reverse of the key choice (devloop decides by itself and tells the
person afterwards) is ruled out by principle 3.

### Architecture
```mermaid
flowchart TD
  P[person] -->|types a command| AC[answerCommand in register.tsx]
  AC --> CMD[command in commands.ts]
  CMD -->|text and context| AC
  AC -->|context, no turn running| SUB[a timer's prompt.submit starts a turn]
  P -->|answers a dialog| RUN[offer runner in offering.ts]
  SP[safe points: prompt, turn end, idle event] --> RUN
  RUN --> DUE[dueOffers in offers.ts, pure]
  DUE --> ST[(loop, learning, followups, offers stores)]
  RUN -->|yes| CMD
  RUN -->|turn text at turn end or idle| SUB
  RUN -->|turn text at a prompt| CTX[that prompt's context]
  RUN -->|answer kept| ST
```
- **`hooks/offers.ts` (new, pure, no `$`).** The offer kinds and their
  order, the `offers:<root>` record and its helpers, each offer's key,
  question, options and turn text, `dueOffers(facts)`, the spec name read
  from a reason.
- **`hooks/offering.ts` (new, uses `$`).** Gathers the facts, asks the due
  offers at a safe point, records each answer, runs the yes (by calling the
  command's own function as the person's command, or the action directly),
  and hands back the turn text.
- **`hooks/register.tsx`.** `answerCommand` starts the turn for a person's
  command context; the `prompt.submit` hook, the `classic.Stop` hook and the
  agents' `turn.complete` branch call the runner; `session.start` records a
  changed model for the eval offer; a turn devloop starts counts as a
  person's turn at its stop.
- **`hooks/commands.ts`.** `findings resolve` answers with context;
  `/devloop tests accept` is new; the help text lists it.
- **`hooks/work.ts`.** `decideMode` records a proposed spec.
- **`hooks/gate.ts`, `hooks/evidence.ts`.** Accepted tests in the tests row.
- **`hooks/config.ts`.** The `elicitation` key.
- **`skills/spec/SKILL.md`.** Step 1, where no spec phase is open: `call
  the devloop_mode tool with mode "spec" and a reason that starts with a
  short name and a colon; the person is asked in a dialog whether to open
  it. If they decline, or the tool says to suggest the command, ask them to
  run /devloop spec <name>, and wait.` Step 12's last paragraph: `Then stop.
  The person is asked in a dialog whether to approve; /devloop approve does
  the same by hand. Building starts only after the person approves.` The
  error table's two rows that name those commands say the same.
- The boundary: `offers.ts` decides what is due and how it is worded;
  `offering.ts` is the only place that opens an offer's dialog; the keys
  themselves stay where they are (`approve`, `continueCommand`,
  `resolveFinding`, `done`, the budget case, `startSpec`, `rulesCommand`,
  `evalCommand`).

### Data model
`offers:<root>` in `$.store`:

| Field | Type | Rule |
|---|---|---|
| `shape` | `'offers-1'` | any other shape reads as empty |
| `answered` | `{ kind, key, answer: 'yes' \| 'no', at }[]` | newest last, at most 200; an event is the pair `kind` and `key` |
| `openSpec` | `{ name: string; why: string; at: number } \| null` | the builder's proposal of spec mode; cleared when answered, and when a spec opens |
| `model` | `{ from: string; to: string; at: number } \| null` | set at `session.start` when the model differs from `model:<root>`; cleared when answered |

Additions to existing records:

| Record | Field | Rule |
|---|---|---|
| `Loop` | `testsAccepted?: Record<string, string>` | approved test file to the content hash a person accepted; emptied at approval and when the change closes |
| `Evidence` (the loop's, not the portable record) | `testsAccepted?: string[]` | the changed files whose hash now equals the accepted one, sorted |
| `Proposal` | `handedAt?: number` | when a person handed it to the builder |
| `Config` | `elicitation: { start: 'on' \| 'off'; offers: 'on' \| 'off' }` | default `on`, `on` |

Each offer's event key (the text after the kind):

| Kind | Key |
|---|---|
| `budget` | the cap, two decimals |
| `continue` | `<branch>:<failed rounds>` |
| `verify` | `<loop.tree>:<first 40 characters of verify.failed>` |
| `decisions` | `<loop.review.round>:<ids, sorted, joined by a comma>` |
| `tests` | the first 12 characters of the digest of the uncovered files, sorted, each with the hash accepted for it before or `-` |
| `approve` | the first 12 characters of the digest of `SPEC.md`, a newline and `features.json` |
| `open-spec` | the suggested name |
| `review` | `<loop.tree>:manual` |
| `done` | the pull request's number |
| `promote` | the rule's id |
| `proposals` | the offered ids, joined by a comma |
| `eval` | `<from>><to>` (a second change before an answer keeps the first `from` and takes the new `to`) |

### Behaviour
**A command's context (criteria 1 to 3).** After `command` answers, when the
command came from a person (`isFromPerson`), `turnId` is null,
`elicitation.start` is `on` and the answer has context, `answerCommand`
starts a turn with `text`, the context lines joined by a blank line, and
returns the answer without `context`. Otherwise the answer is returned as
it is.

**Starting a turn.** One function, `startTurn($, text)` in
`hooks/offering.ts`, used by `answerCommand` and by the offer runner at
safe points 2 and 3. It marks the turn as a person's (`live.isPersonTurn =
true`) and sets a timer, `$.clock.after(0, …)`, whose callback calls
`$.prompt.submit({ text })` without awaiting it. The engine refuses that
call from the hook itself (Context); the timer fires once the hook has
answered, outside any hook, and the prompt then starts a turn as soon as
the session is idle. If the submit rejects, the mark is taken back and the
text is appended to the session (`$.session.append`), so it reaches the
builder at the next turn. The call sends no `consent`: the turn is
devloop's message to the builder, as a fix hand-back is, and gains no
standing in the engine's permission checks from the person's yes.

```mermaid
sequenceDiagram
  participant P as Person
  participant H as devloop hooks
  participant B as Builder
  P->>H: /devloop approve
  H->>P: dialog Approve or Not yet
  P->>H: Approve
  H->>P: answer text, spec approved
  H->>B: a timer's prompt.submit with the approval context
  B->>H: turn ends, Stop
  H->>P: next due offer, if any
```

**Safe points.** The runner is called at three places and nowhere else:
1. *A person's prompt* (the `prompt.submit` hook, beside `askPending`).
   Every due offer is asked, in order, and every action is awaited. A yes
   that has turn text adds that text to this prompt's context, each as its
   own entry in the order answered, whatever `elicitation.start` says (the
   person started this turn); no other turn is started.
2. *The end of a turn* (`classic.Stop` for the main loop): every stop that
   devloop does not block and does not skip as a turn no person started
   (the keep-warm guarantee), whether or not `stop_hook_active` is set, so
   the stop that ends a fix round counts. A turn devloop started counts as
   a person's. The runner is called last, on every path of the stop
   handler that answers without a block: after `checkBudget`, the
   verification, a review it starts and `reachLimit` have written what
   they write, so the facts it reads are that stop's. Due offers are asked
   in order; the first yes that has turn text starts a turn with it and
   ends the sequence, as does a started `approve`. The offers after it are
   not asked and not recorded: they are still due at the next safe point.
3. *An event while idle*, exactly three: `finishReview` settled a round
   (passed, failed or stopped), `finishProposer` read a proposer's answer,
   a follow-up poll ended a watch as merged. When `turnId` is null every
   due offer is asked as in 2; otherwise nothing is asked until the turn's
   end. No other subagent's turn end, and no shadow reviewer's, calls the
   runner.

At every safe point the facts are read again after each answer, so an offer
an earlier yes made untrue (the cap raised, the findings resolved) is not
asked.

With `elicitation.start` `off`, turn text at safe points 2 and 3 is
appended to the session (`$.session.append`) and starts no turn.

**One offer.**
```mermaid
stateDiagram-v2
  [*] --> Due: its facts hold and the event has no answer
  Due --> Asked: a safe point
  Asked --> Yes: the yes label, or for some kinds a typed text
  Asked --> No: any other answer, closed, or the dialog failed
  Yes --> Done: the action ran, answer kept as yes
  No --> Done: answer kept as no
  Done --> Due: a new event of the kind
  Done --> [*]
```
The answer is kept before the action runs, so an action that fails is not
asked again; its first line is toasted. An offer whose dialog is its
command's keeps `yes` when the command acted and `no` otherwise, whether the
person said no or the command refused before asking (an approval with a
refused check, a spec that changed meanwhile): every fix to such a refusal
changes the event's key. A yes stays a yes when a later dialog of the same
command is declined (`done`'s gate question, `eval`'s cost question): the
typed command remains.

**The offers**, in the order they are asked (`OFFER_ORDER`). "Own dialog"
means the offer opens the dialog below; "the command's dialog" means the
offer runs the person's command and that command's confirmation is the
dialog, its no label being the offer's no.

| Kind | Due when | Dialog | Yes does | Turn text |
|---|---|---|---|---|
| `budget` | `loop.isOverBudget`; the cap is `loop.budgetUsd ?? cfg.budgetUsd`, as `checkBudget` reads it | own | `loop.budgetUsd` set to twice the cap (it overrides the policy's for the session, as `/devloop budget` does), `isOverBudget` false, audited `budget-set` | yes |
| `continue` | `isAtLimit` on this branch and `loop.failedRounds > 0` | own | as `/devloop continue` | the command's context |
| `verify` | `loop.verify.status === 'error'` (what `markError` writes) | own | the `verify` command run as the person's (`personsCommand('verify')`); if it errors again the event is the same and is not asked again | only when the checks fail |
| `decisions` | a finding with `status: 'open'` and `route: 'decision'`, and `loop.review.status !== 'running'` | own | each such finding still open at the answer is resolved by `resolveFinding` (no second dialog), audited `finding-resolved` | yes, naming those resolved; none when none was left |
| `tests` | phase `build`, evidence read on this tree, an approved test file changed that no exemption and no acceptance covers | own | hashes accepted, audited `tests-accepted` | none |
| `approve` | phase `spec`, `specProblems` empty | the command's (`Approve` / `Not yet`) | as `/devloop approve` | the command's context |
| `open-spec` | `offers.openSpec` set and phase `idle` | own | as `/devloop spec <name>` | the command's context |
| `review` | `cfg.autoReview === false`, `tierFor(loop, cfg) !== 'none'`, `loop.verify.status === 'pass'` with `loop.verify.tree === loop.tree`, `loop.review.status === 'none'`, neither `isCapSpent` nor `isStallSpent`, not `isAtLimit` on this branch | own | as a person's `/devloop review` | none |
| `done` | a change is open (`tierFor(loop, cfg) !== 'none'` or `loop.phase !== 'idle'`) and the newest watch in `followups:<root>` has `ended: 'merged'`, the current branch as its `branch`, and an `endedAt` not before `loop.tally.startedAt` when that is set | own | as `/devloop done` (its own dialogs follow) | none |
| `promote` | the first rule in `learning:<root>` with `status: 'trial'` and `isTold` whose id is not among `cfg.rules` | the command's (`Promote it` / `Keep it on trial`) | as `/devloop rules promote <id>` | none |
| `proposals` | proposals in `learning:<root>` with a file, a text of at most 300 characters and no `handedAt`: the oldest five (a sixth is a new event, asked at the next safe point) | own | `handedAt` set on each offered, audited `proposals-handed` | yes |
| `eval` | `offers.model` set and `<root>/evals/tasks` exists | own | as `/devloop eval` (its own confirmation, with the projected cost, follows) | none |

`approve` first toasts `devloop: the spec "<name>" looks ready; running its
checks before asking you to approve.` At a turn's end and at an idle event
the approval (its checks, its dialog and what follows) is started and not
awaited, so it holds no turn, and an approval there starts the build turn as
a typed `/devloop approve` does (criterion 1); at a person's prompt it is
awaited before the prompt goes on. `verify` and `eval` follow the same rule.
Every other action is awaited wherever it is asked.

A review whose rounds are spent or that stalled is not offered: a person
starts a fresh cycle with `/devloop review`, whose dialog exists. [ASSUMED low: only the `autoReview` off case is offered a review; the spent and stalled cases keep the typed command, because their dialog already exists and a fresh cycle is rarely the right next step.]

**A proposed spec.** `decideMode('spec', reason)` in phase `idle` with
`elicitation.offers` on writes `offers.openSpec = { name, why, at }`
(replacing one already there) and answers with the proposed text
(Interfaces); in any other phase it answers as today. `openSpec` is cleared
when its offer is answered and whenever a spec opens. `startSpec` asks
nothing of its own in phase `idle`, so the offer is one dialog; a name that
already has a folder is reopened as a typed `/devloop spec <name>` reopens
it. `name` is the reason's leading
`<name>:` when it matches `^[a-z0-9][a-z0-9-]{0,47}:\s`, otherwise the
reason's first three words slugged as `/devloop spec` slugs a name; `why` is
the reason without that prefix, cut to 200 characters. [ASSUMED low: the suggested spec name comes from a leading "<name>:" in the builder's reason, otherwise from its first three words.]

**Accepted tests.** The offer is due from the names in `loop.evidence`
when `evidence.tree === loop.tree` (the status report, a person's prompt and
a stop each refresh it); it hashes nothing. On a yes, and in `/devloop tests
accept`, the hashes are read then (`testHashesOf`): every approved file
whose hash differs from the approved one, that no exemption covers and whose
hash is not the one already accepted, is uncovered, and for each
`loop.testsAccepted[file]` is set to that hash. What is accepted is the
content at the moment of the yes; the evidence is refreshed at once, so the
row follows.
`evidenceOf` lists under `testsAccepted` every changed file whose current
hash equals the accepted one. `testsRow` counts a changed file as covered
when an exemption glob matches it or `evidence.testsAccepted` names it. A
file that changes again no longer equals its accepted hash and is uncovered
again.

### Interfaces
**Policy** (`devloop.json`, parsed in `hooks/config.ts`):
`"elicitation": { "start": "on" | "off", "offers": "on" | "off" }`. A
missing key or field takes `on` (`{}` is both on). A value that is not an
object gives the error `elicitation: expected { "start": "on" | "off",
"offers": "on" | "off" }; using "off"` and both `off`. A field that is
neither `"on"` nor `"off"` gives `elicitation.<field>: expected "on" or
"off"; using "off"` and that field `off`. Another field gives
`elicitation.<name>: unknown field` (`unknownKeys`). A valid key adds no
`devloop.json:` line to the status report.

**Store**: `offers:<root>` as in the data model.

**Command**: `/devloop tests accept`.
- Not from a person (checked first, whatever has changed): `Changed tests are accepted by a person, from the prompt.`
- Nothing to accept: `No approved test file has changed.`
- Otherwise it confirms with the `tests` offer's question and options, then
  answers `Accepted: <files, joined by ", ">. The row "Tests unchanged since
  approval" counts them while they stay as they are.` or `Not accepted.`
  A declined command records no answered event.
- Any other word after `tests`: `Use /devloop tests accept.`

**`findings resolve`** answers with `context` on success:
`The person settled <ids, joined by ", "> as decided: "<note>". They no
longer block the change. Carry on with what waited on them; if nothing did,
say where the change stands in a line or two.` (`<note>` cut to 300
characters, its first line only.)

**`devloop_mode` with mode `spec`** (no spec open, offers on) answers:
`Proposed: the person is asked whether to open a spec named "<name>". Until
they answer, work under the current mode. Start the reason with a short name
and a colon to suggest another name.` With a spec open, with offers off, or
when the same name was already answered no, it answers as today.

**Gate row** `Tests unchanged since approval`, when every changed file is
covered: `no approved test changed`, then `; changed under a person's
exemption: <files>` and `; accepted by a person after the change: <files>`
for the parts that apply, then the new-files part as today.

**Audit actions** (new, in `AUDIT_ACTIONS` and the schema's enum):
`tests-accepted` (subject: the files, joined by `, `, cut to the field's
length) and `proposals-handed` (subject: the ids). An offer's audit
lines carry the actor `{ kind: 'person', name: 'offer' }`; a typed command's
its usual actor. Other yes answers are audited by the action they run, as
today.

**Pure module `hooks/offers.ts`** exports at least `OFFER_ORDER`,
`NOT_NOW`, `EMPTY_OFFERS`, `offersOf(stored)`, `isAnswered(offers, kind,
key)`, `withAnswer(offers, kind, key, answer, at)`, `specNameOf(reason)` and
`dueOffers(facts)`, which answers the due offers in `OFFER_ORDER`, each as
`{ kind, key, question, options, yes }`. The tests reach all of this through
the hooks; the names inside the two new modules are the builder's to shape.

### Screens
`NOT_NOW` is `Not now`. Options are listed in the order offered; the first
is what Enter picks. `[s]` marks a plural `s`, written only when the count is
not one. Money is written with two decimals.

| Kind | Question | Options |
|---|---|---|
| `budget` | `The session's cost cap of $<cap> is reached (an estimate). Raise it to $<twice the cap>? The guards refuse work past the cap.` | `Not now`, `Raise the cap` |
| `continue` | `The loop limit is reached: <failed> failed round[s] on <branch, or "this detached head"> without a person. Allow <n> more?` | `Not now`, `Allow <n> more` |
| `verify` | `The stop gate could not run (<verify.failed, first 120 characters>), so this change is not verified. Run the checks now?` | `Run the checks`, `Not now` |
| `decisions` | `<ids> await[s] your decision before this change ships:`, then one line per finding, at most five, `  <id> <file>:<line> <problem, first 160 characters>`, then `Accept them as they are? A note typed under Other is recorded as your decision instead.` | `Not now`, `Accept as they are` |
| `tests` | `The build changed <n> test file[s] you approved: <names, joined by ", ", at most eight, then " and <m> more">. Accept what changed? Read the test diff first.` | `Not now`, `Accept the changes` |
| `open-spec` | `The builder proposes a spec before this work: <why>. Open a spec named "<name>"? Until you approve it, only its folder and test files change. Another name can be typed under Other.` | `Open the spec`, `Not now` |
| `review` | `This change is verified but not reviewed on this tree, and "autoReview" is off. Start a review round?` | `Start the review`, `Not now` |
| `done` | `Pull request #<pr> is merged. Close the change?` | `Close the change`, `Not now` |
| `proposals` | `devloop's proposer suggests <n> change[s] from failures that repeated:`, then one line per proposal, `  <id> \| <kind> \| <file> \| <text>`, then `Hand them to the builder to apply? They are the proposer's words: read them first.` | `Not now`, `Hand them to the builder` |
| `eval` | `The model changed (<from> to <to>). Run the eval suite now, so what the old model needed can be pruned?` | `Run the evals`, `Not now` |

A typed text under Other counts as a yes only for `decisions` (the text,
first 300 characters, is the note) and `open-spec` (the text, slugged as
`startSpec` slugs a name, is the name; an empty slug is a no).

Words another agent wrote (`<why>`, a finding's `<file>` and `<problem>`, a
proposal's `<kind>`, `<file>` and `<text>`) are made one line before they
are placed: control characters removed, every run of white space (a newline
included) one space, then cut to 200, 120, 160, 40, 120 and 300 characters.
So none of them can start a line of its own in a dialog or in a turn's text,
and a proposal's text handed to the builder is, character for character, the
line the person was shown.

Turn texts devloop writes itself:
- `budget`: `The person raised this session's cost cap to about $<new cap>.
  Carry on with what the cap stopped; if it stopped nothing, say so in one
  line.`
- `decisions`: the `findings resolve` context above.
- `verify`, when the checks fail: `The checks the person ran again failed.`,
  a newline, and the verify answer's text.
- `proposals`: `The person approved these proposals from devloop's
  proposer, each shown to them in full. Apply each as written and nothing
  else:`, one line per proposal as the dialog showed it without its two
  leading spaces, then `A file that is
  a person's to edit (devloop.json, REVIEW.md, .claude/, evals/, git hooks or
  config) is not yours: give the person the exact text for it instead.`

Toasts: every offer whose yes runs a command toasts `devloop: ` and the
first line of that command's answer (for example `devloop: Verification
passed: npm test`, `devloop: Review round 1 of 2 started …`).

### Failure and edge cases
- **The dialog cannot open or is closed** (a headless run, a dismissed
  dialog, an engine error): the answer is kept as no. Nothing is decided,
  and the typed command remains.
- **The yes action fails or refuses** (the approval finds a refused check,
  `continue` finds the limit off, the store write fails): its answer's first
  line is toasted; the event stays answered and is not asked again.
- **The event ends before the person answers** (the finding was resolved by
  command, the cap raised): the action runs as its command would and says so
  (`No finding is waiting for your decision.`); nothing else happens.
- **A command typed mid-turn**: no turn is started; its context is attached
  as today.
- **Two offers with turn text due at a turn's end**: the first yes starts
  its turn and the rest wait for that turn's end.
- **The builder proposes a spec twice with the same name** after a no: it
  is not asked again; the tool answers as today (`Spec mode starts when a
  person runs /devloop spec <name>: suggest that to them instead.`).
- **`Other` typed where it has no meaning**: a no.
- **A proposal longer than 300 characters, or with no file**: not offered;
  `/devloop learn` still lists it.
- **A reload of the same session**: the answered list is in the store, so
  nothing is asked again.
- **`elicitation` malformed**: both halves off, with the error line in
  `/devloop doctor` as other policy errors are shown.
- **An existing test that reads a command's `context`** (the commands of
  criteria 1 and 2; known today: `tests/autolearn.test.ts` near lines 244
  and 459 and `tests/c2.test.ts` near line 229 read `learn`'s, and the whole
  suite's run names any other) no longer finds it in the answer when it
  types the command as a person with no turn running: the build moves each
  such test to the mock clock and asserts the same text on the started turn
  (`w.submitted`), and names each in its report.
- **A session with no working timer**: none is known; the engine's clock is
  the one the follow-up polls already use. In a test without the mock
  clock the timer never fires, so the text reaches nobody: a test that
  cares takes the mock clock.

### Security and performance
- Who may answer: only the person at the session, through `$.ui.ask`. An
  agent cannot call it for them, and the runner is reached from hooks only,
  never from a tool or a command an agent can run.
- Whose words: the dialog's own sentences are the harness's. A reason, a
  finding's problem and a proposal's text are another agent's words and are
  labelled as such and cut (200, 160 and 300 characters). A proposal's text
  reaches the builder only after a person's yes on a dialog that showed all
  of it. [ASSUMED high: a proposal the person approves in the dialog, having been shown its whole text, is handed to the builder as written; until now no proposer text reached the builder at all.]
- Whose key: [ASSUMED high: a dialog devloop opens by itself and a person answers counts as that person's key under principle 3, so approving a spec, raising the cost cap, allowing more failed rounds, accepting findings and accepting changed tests no longer need a typed command first.]
- Spend: [ASSUMED high: after a person's deciding command or yes, the builder's turn starts by itself and spends tokens without a further prompt; `"elicitation": { "start": "off" }` turns that off.]
- A turn is started from a zero-delay timer, not from the hook: the person chose this on 2026-12-20, after the build found the engine refuses a submit from a command's or a stop's hook. Tried against the test host: a timer set in a command's hook and one set in a stop's hook each start the turn once the clock moves.
- [ASSUMED medium: in a real session a zero-delay `$.clock.after` set in a command's or a stop's hook fires after that hook has answered, as it does under the test kit's mock clock.]
- [ASSUMED medium: `$.ui.ask` may be opened from a hook that runs while the session is idle (a review settling, a proposer finishing).]
- [ASSUMED medium: the approval's checks may run unasked, in the background, once per spec text, when the spec has no template text left.]
- [ASSUMED low: the cap is raised to twice its value; another amount is typed with `/devloop budget <usd>`.]
- Limits: at most 200 answered events kept; at most five findings and five
  proposals per dialog; eight file names in the tests dialog. A safe point
  reads the loop, three store keys and, in the spec phase, the two spec
  files; it runs no check and no git command of its own. The tests offer
  reads the hashes the stop's evidence already holds and hashes files only
  on a yes.

### Glossary
- **Offer**: a dialog devloop opens by itself, for one event, that runs a
  person's key on their yes.
- **Event**: one occurrence an offer is about, named by its kind and key.
- **Safe point**: a person's prompt, the end of a person's or a started
  turn, or an event while no turn runs.
- **Started turn**: a turn devloop starts, from a zero-delay timer's
  `$.prompt.submit`, after a person's command or yes; at its end it is
  treated as a person's turn.
- **Turn text**: what a started turn's prompt says.
- **Own dialog / the command's dialog**: whether the offer words the dialog
  or reuses the confirmation its command already asks.

## Risks and assumptions
- The three high-impact assumptions are marked under Security and
  performance: a dialog counts as the person's key, an approved proposal's
  text reaches the builder, and a turn starts without a further prompt.
- Dialog fatigue: a person who answers quickly could approve something they
  did not read. The relaxing option is never first, each event is asked
  once, and both halves can be switched off; the residual risk is recorded
  as the next entry (A35) in `docs/RESIDUAL-RISK.md`, written as A33 and
  A34 are, and in `hooks/residual.ts` as `A dialog devloop opens can be
  answered by habit: a quick yes decides what was not read
  (specs/elicitation)`.
- The engine calls are assumed to behave from these hooks as they do from
  the ones that already use them (the medium assumptions). The test
  kit stands in for the engine, so criteria 1 and 4 also need one look in a
  real session (Notes for the reviewer).
- A started turn spends tokens. A person who wanted to stop after deciding
  can interrupt it, or switch `elicitation.start` off.
- An offer at a person's prompt delays that prompt by its dialog, and for
  `verify` and `approve` by the checks they run on a yes.
- Existing tests that read a command's `context` change with criterion 2;
  none is weakened: the same text is asserted on the started turn.

## Notes for the reviewer
- The paths that matter: `hooks/offers.ts` and `hooks/offering.ts` (new),
  `answerCommand`, the `prompt.submit`, `classic.Stop` and agents'
  `turn.complete` hooks in `hooks/register.tsx`, `decideMode` in
  `hooks/work.ts`, `testsRow` in `hooks/gate.ts`, `evidenceOf` in
  `hooks/evidence.ts`, the `findings` and `tests` commands in
  `hooks/commands.ts`, the `elicitation` parser in `hooks/config.ts`.
- What would make this wrong: an offer reachable from an agent's tool call
  or command; a relaxing option listed first; proposer, reviewer or
  subagent text in a turn without a person's yes on that text; a typed
  command whose behaviour or refusal changed; a toast or gate note that no
  longer names its command; an offer asked twice for one event; a stop held
  by a check an offer started.
- Not decided by a command, for a person to look at once in a real session:
  after `/devloop approve` answered `Approve`, the build turn starts with
  no typing; after the builder finishes a spec, the approval dialog opens
  by itself. `skills/spec/SKILL.md` steps 1 and 12 name the dialogs.
- Not covered by a test, stated in the design: the `verify` offer when the
  checks fail; a note or a name typed under Other (`decisions`,
  `open-spec`); an idle proposer run or follow-up poll opening its offer
  (the tests reach the same offers at a prompt).
- Criteria 3, 10 and 15 each have two features, because each needs two
  policies and a test has one.
- First-reader check: 24 guesses (7 high); 3 more points it found answered by the code. None needed the person. Settled in the spec: which subagent turn ends may ask (only a settled review round and the proposer); what is awaited at a stop (dialogs and quick changes) and what is started and not awaited (`approve`, `verify`, `eval`); where in the stop handler the runner is called and that facts are read again after each answer; the hashes the tests offer reads and when; a proposed spec's phase, replacement and clearing; other agents' words made one line and cut; a refused approval kept as a no because any fix changes the key; the cap, the review and done conditions and the decisions key named by their fields; the policy's errors by field; the first option of each dialog; the risk entry's and the skill's wording.
