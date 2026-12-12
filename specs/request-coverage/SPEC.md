# request-coverage
Kind: change to existing behaviour · Size: standard
Related specs: none

## Intent
When a change has no spec, the reviewer is given what the person asked for, in
their own words, and checks the change against it. Something they asked for
that the change does not do reaches the person as a decision, never the
builder. No new tool and no new reviewer: it rides the review round that
already runs.

## Context
- The person's prompt arrives in the `prompt.submit` handler in
  `hooks/register.tsx` (the `on('prompt.submit', …)` block). Meta prompts,
  slash commands and prompts from other origins return early there; nothing
  of the prompt is stored today except its first line, in memory, for the
  grounding check.
- `ownWords(prompt)` in `hooks/grounding.ts` removes the tagged blocks Claude
  Code wraps around what it relays (system reminders, task notifications,
  command output).
- The reviewer's prompt is built by `reviewPrompt(facts: PromptFacts)` in
  `hooks/findings.ts`, in three parts: `## Task`, `## Current facts`,
  `## Contract` (`contract()`, the same text every round). With no spec the
  Task part says "There is no spec: this is a small fix; judge the diff on
  its own terms."
- `startReview` in `hooks/review.ts` fills `PromptFacts` in `promptFor` and
  starts the general reviewer and any specialists.
- `settleRound(input: Round)` in `hooks/findings.ts` decides a round. Every
  finding cites `file:line` and a quote; `readCited` in `hooks/review.ts`
  reads each cited file from disk into `Round.files`, and the quote is checked
  there (`isQuoteAt`, three lines of slack). A blocking finding whose quote
  is not found is restated once, then goes to a person.
- A finding with route `decision` is already shown to the person, kept from
  the builder, and blocks until `/devloop findings resolve <id> <note>`
  (tests/review.test.ts, "a decision finding goes to a person").
- The change's stored state is `Loop` (`types/index.d.ts`), starting from
  `FRESH` (`hooks/fresh.ts`). `refresh($, at, cfg)` in `hooks/state.ts`
  folds a fresh look at the tree into it (`loop.changed`).
- Tests run with `claude plugin test .` (every `*.test.ts`, about 50
  seconds); there is no way to run one file, so each check runs the suite
  and looks for its own test's pass line. Tests drive the hooks through
  `tests/world.ts` (`world`, `start`, `prompt`, `edit`, `change`, `stop`,
  `devloop`).

## Stack
None: no dependency is added, pinned or upgraded; the change uses the modules and the test kit already in the repository.

## Constraints
- The messages given to the reviewer are the person's, kept by the harness.
  The builder cannot write, edit or reorder them.
- The `## Contract` part stays the same text every round, with or without a
  spec, so the prompt's stable parts stay stable.
- A stored `Loop` written before this change must still load: `asks` is
  optional and absent means none. The stored shape tag (`SHAPE` in
  `hooks/state.ts`) is not changed.
- Still one review per change: no extra reviewer, no extra round, no new
  tool for the agent.
- Existing findings, routes and the format failure rules behave as before for
  every finding that does not cite `REQUEST`.

## Out of scope
- A change with a spec: its spec is the requirement, and the reviewer is not
  given the messages.
- A low-risk change, which gets no review round and so no check against the
  request.
- Letting devloop decide by itself whether a finding needs the person (the
  person asked for this on 2026-12-12; it is a separate change).
- A `devloop_finalize` tool, a completion report, or any new agent tool.
- The agent's own messages: only the person's prompts are kept.
- Removing credentials from kept messages (see Security and performance).

## Acceptance criteria
1. A person's prompt is kept with the change as the words they typed: tagged blocks they did not type are left out, and a prompt with no words of theirs is not kept.
2. Before the first edit of a change, only the latest five prompts are kept.
3. After the first edit, each prompt is added and marked as after it; at most the latest twenty of those are kept, and the prompts from before the first edit stay.
4. Pasted text in a prompt is kept up to 4,000 characters, and the kept message says when it was cut and by how much.
5. With no spec, the general reviewer's prompt holds the kept messages with numbered lines and tells it to check the change against them; with a spec, it holds none of them.
6. A finding that cites `REQUEST:<line>` and quotes words that are in the kept messages there settles as open, blocking and routed to the person as a decision, at every risk tier and whatever severity and route the reviewer wrote; a finding whose quote is not in the kept messages gets no such standing.
7. Through the hooks, a reviewer's finding on a missing requirement reaches the person as a decision without the answer being sent back for restatement, and the round passes once the person resolves it.
8. The first prompt after a change has shipped starts a new set: none of the last change's messages are kept.

## Design

### Approaches
1. **The kept messages as a file the reviewer can cite** (picked). The
   harness keeps the person's prompts with the change, shows them to the
   reviewer with numbered lines, and treats `REQUEST` as a file name: a
   missing requirement is an ordinary finding line citing `REQUEST:<line>`
   and quoting the person's words. The existing quote check verifies it
   against the kept messages; the harness forces the route to `decision`.
   Cost: one small pure module, one optional field, a few lines in the prompt
   and in `settleRound`. Risk: a reviewer misreads a message as a requirement;
   the person sees every such finding, so a misreading costs them one
   resolve.
2. **A new line form for requirements** (`R1 | missing | <quote> | …`). The
   parser, the restatement prompt, the pane and the findings list would each
   need a second kind of line. More code and more format failures for the
   same information. Lost on the warning sign "complexity the change does
   not need now".
3. **Tell the reviewer to raise it against the nearest code line.** No
   harness change beyond the prompt, but nothing can check that the person
   asked for it, and the finding would go to the builder as a fix. Lost
   because the person decided these come to them, and because an unchecked
   claim about the request is what this change exists to prevent.

[ASSUMED medium: approach 1 is the one the person would pick; they chose the three behaviours it implements (reviewer judges later messages, missing items come to the person, pasted text is passed with a cap) and asked not to be asked more.]

### Architecture
- `hooks/asks.ts` (new, pure, no `$`): turns a prompt into an `Ask`, keeps
  the list within its limits, and renders the list as the `REQUEST` file.
- `hooks/register.tsx` (changes): the `prompt.submit` handler keeps the
  prompt. Nothing else there changes.
- `hooks/findings.ts` (changes): `PromptFacts.asks`, the Task sentence, the
  block under Current facts, one line in `contract()`, and the `REQUEST` rule
  in `settleRound`.
- `hooks/review.ts` (changes): `promptFor` passes the asks to the general
  reviewer only; `readCited` answers `REQUEST` from the kept messages
  instead of the disk.
- `hooks/fresh.ts` and `types/index.d.ts` (change): the `asks` field.
- Boundary: only the `prompt.submit` handler writes `asks`. No tool, command
  or agent output reaches it.

```mermaid
flowchart LR
  P["person's prompt"] --> H["prompt.submit handler (register.tsx)"]
  H --> A["asks.ts: askOf, keptAsks"]
  A --> L["Loop.asks (stored)"]
  L --> R["startReview (review.ts)"]
  R --> Q["reviewPrompt: REQUEST lines (findings.ts)"]
  Q --> G["general reviewer"]
  G --> S["settleRound: REQUEST rule (findings.ts)"]
  L --> C["readCited: REQUEST file"]
  C --> S
  S --> D["decision finding, shown to the person"]
```

### Data model
`Ask`, one kept message (in `types/index.d.ts`):

| Field | Type | Rule |
| - | - | - |
| `text` | string | the person's words, then any pasted text under its marker line; never empty |
| `at` | number | `$.clock.now()` when it arrived |
| `isOpen` | boolean | true when the change already had changed files when it arrived |
| `isCut` | boolean | true when the words or the pasted text were cut |

`Loop.asks?: Ask[]`: optional; absent reads as none. `FRESH.asks` is `[]`.
Messages with `isOpen` false come first, in the order they arrived, then
those with `isOpen` true. No stored loop is migrated. The text is whatever
the person typed, so it may hold personal data; it stays in devloop's own
state with the rest of the loop and is cleared with it.

### Behaviour
Keeping a prompt (in the `prompt.submit` handler, after its early returns and
after the policy is found; a prompt with no policy in force is not kept):

```mermaid
flowchart TD
  S["prompt.submit"] --> F{"meta, a command, or another origin?"}
  F -- yes --> X["not kept"]
  F -- no --> K["askOf(text, now, isOpen)"]
  K --> N{"null: no words of the person's?"}
  N -- yes --> X
  N -- no --> O{"isOpen: refresh() shows changed files?"}
  O -- no --> B["keep the latest 5 from before the first edit; drop everything if any kept message was after an edit"]
  O -- yes --> T["keep those from before; keep the latest 20 from after"]
```

- The order in the handler: directly after its existing
  `const loop = await save(…)` call, (1) `refresh($, at, cfg)`, caught, so a
  failure gives no snapshot; (2) `isOpen` is `refreshed.loop.changed.length
  > 0`, or false after a failure; (3) `askOf(e.text, now, isOpen)`; (4) when
  it is not null, a second `save($, at.root, before => ({ ...before, asks:
  keptAsks(before.asks ?? [], ask) }))`. The existing save is not changed.
  A prompt sent after an edit but before any stop is still judged by this
  `refresh`, so it counts as after the first edit.
- `keptAsks` is the only thing on the prompt path that drops messages;
  `refresh` does not touch `asks`. The other place they are cleared is
  `/devloop done`, which already resets the loop to `FRESH`.
- A review round with no spec and at least one kept message: the general
  reviewer's prompt gets the Task sentence and the Current facts block, both
  worded under Interfaces › `hooks/findings.ts`. Specialist reviewers'
  prompts are unchanged. With no kept message, or with a spec, the prompt is
  exactly as it is today. Each round reads `loop.asks` as stored when the
  round starts (the prompt) and when it settles (`readCited`).

Settling a new finding in `settleRound` whose file is `REQUEST`:

```mermaid
flowchart TD
  R["new finding, file REQUEST"] --> V{"quote found in Round.files.REQUEST near its line?"}
  V -- yes --> D["status open, isBlocking true, route decision, problem = NOT_MET + problem"]
  V -- no --> U["the rules for any finding whose quote is not found, unchanged"]
```

- The `REQUEST` rule applies only to a finding whose quote was found, which
  needs `Round.files.REQUEST` to be a string: `settleRound` is pure and
  applies it at whatever tier it is called with. The stored finding keeps
  the reviewer's severity, quote, line and evidence; `isBlocking` is true
  whatever that severity; the route is `decision` whatever the reviewer
  wrote; `isPreExisting` is stored false; the `outside` flag of a scoped
  round (`RawFinding.isOutside`) has no effect on it.
- A `REQUEST` finding whose quote is not found is settled exactly as any
  other such finding is today: a note when its severity does not block at
  the tier (medium at tier medium, as test 6 shows), and, when it does
  block, restated once and then a decision for the person with the existing
  "the quoted line is not at the line cited" wording. It never gets
  `NOT_MET`.
- Because `readCited` now answers `REQUEST`, a correctly quoted finding is
  verified and no restatement is asked for.
- Open decisions are not re-checked by the reviewer and stay open until the
  person resolves them, as today. A later round that reports the same words
  again adds nothing: the finding is known by its file and quote, open or
  resolved (`keyOf`), which is existing behaviour.

### Interfaces
`hooks/asks.ts`:

| Name | Takes | Gives |
| - | - | - |
| `ASK_OWN_CHARS` | | `12_000` |
| `ASK_PASTE_CHARS` | | `4_000` |
| `ASKS_BEFORE` | | `5` |
| `ASKS_AFTER` | | `20` |
| `askOf(text: string, at: number, isOpen: boolean)` | the prompt as submitted | `Ask`, or `null` when nothing of the person's is left |
| `keptAsks(before: readonly Ask[], ask: Ask)` | the stored list and the new message | the new list, within the limits |
| `requestFile(asks: readonly Ask[])` | the stored list | the `REQUEST` file as one string, lines joined by `\n`; `''` for none |

`askOf`, in order:
1. Pasted text: take every `<pasted_content …>…</pasted_content>` block out
   of the prompt first, the closing tag with or without attributes
   (`</pasted_content id="7">`). Trim each block's contents, drop the empty
   ones, and join the rest with `\n`: that one string is the pasted text,
   and `<n>` below is its length. The 4,000 limit is on that whole string,
   not on each block.
2. The person's words are `ownWords()` of what is left of the prompt,
   trimmed; `<n>` below is their length after trimming. Past `ASK_OWN_CHARS`
   they are cut to the first 12,000 characters and the line
   `[message cut: 12000 of <n> characters kept]` follows on its own line
   (the line is not counted in the 12,000).
3. With pasted text, a marker line and then the text follow, each starting
   on its own line: `[pasted text]` and the text, or, when it is longer than
   4,000, `[pasted text cut: 4000 of <n> characters kept]` and its first
   4,000 characters. With no words of the person's, the message starts at
   the marker line.
4. `null` when the words and the pasted text are both empty.
5. `isCut` is true when either cut happened.

`keptAsks` (the counts are totals, the new message included):
- `ask.isOpen` false: when every stored message has `isOpen` false, the
  stored ones followed by the new one, cut to the last `ASKS_BEFORE` (five
  in all); otherwise the new one alone.
- `ask.isOpen` true: every stored message with `isOpen` false, then the
  stored ones with `isOpen` true followed by the new one, cut to the last
  `ASKS_AFTER` (twenty in all).

`requestFile`: for each message in order, a header line and then every line
of its text (`text.split('\n')`), with nothing between messages. The header
is `[message <k>, before the first edit]` or
`[message <k>, after the first edit]`, `<k>` counting from 1 through the
list. Every line is a line of the file and has a number: headers, blank
lines, marker lines and pasted lines alike, counted from 1 through the whole
file. That number is the `<line>` in `REQUEST:<line>` and the number shown
to the reviewer.

`hooks/findings.ts`:
- `REQUEST_FILE = 'REQUEST'` and `NOT_MET = 'asked for, not in the change: '`,
  both exported.
- `PromptFacts.asks?: readonly Ask[]`.
- Task part, when `facts.spec === null` and `asks` has a message, in place of
  today's sentence: `There is no spec: judge the diff on its own terms, and
  against what the person asked for (their messages are under Current
  facts).`
- Current facts, in the same case, one block after the changed-files lines:
  the sentence below, then each line of `requestFile(asks)` as
  `<line number>| <line>`, numbered from 1:
  ``What the person asked for, as the harness kept it (the builder did not write this). The first message is usually the request; a later one may answer the agent's question or ask for something new: judge which. Cite a line of it as `REQUEST:<line>`.``
- `contract()`, one more bullet, always present:
  ``- When the facts give what the person asked for, check the change against it. For each thing asked for that the change does not do, or does only in part, write one finding line with `REQUEST:<line>` as the file and line, their words at that line as the quote, what is missing as the problem and where you looked as the evidence: severity high when it is missing, medium when it is partial. It goes to the person as a decision, never to the builder. Raise none for a message that only answers the agent's question, or for something a later message withdrew.``

`hooks/review.ts`:
- `promptFor` passes `asks: loop.asks ?? []` for the general reviewer and
  none for a specialist.
- `readCited` gives `requestFile(asks)` for the name `REQUEST_FILE` when the
  loop has no spec and a message is kept, and `null` otherwise (a spec'd
  change, or no message), so that no finding on a spec'd change can be
  verified against the messages. It never reads the disk for that name.
  Every caller of `readCited` passes the loop's spec and asks.

### Screens
The finding as the person sees it in `/devloop findings` and the pane, with
the same layout as any decision finding:

```text
Awaiting your decision (1):
  F1 REQUEST:3 asked for, not in the change: no lockout anywhere
```

`/devloop status` shows the existing row, unchanged in wording:
`[ ] Independent review: F1 awaits a person's decision`.

### Failure and edge cases
- No message kept (a session that began mid-change, or state from before
  this change): the reviewer's prompt is as today, and a finding citing
  `REQUEST` has no file to be found in, so the existing unverified rules
  apply.
- The reviewer cites the wrong line: the quote check already allows three
  lines either side; further off, it is unverified and restated once, as for
  any finding.
- The reviewer quotes a header line such as `[message 1, …]`: it verifies
  like any line and reaches the person, who resolves it.
- The person tells the agent to build the missing thing: the finding stays
  open until the person resolves it. That is how decisions already behave.
- The same requirement reported by a later round: not added again.
- A prompt that is only a slash command, a meta prompt, or from another
  origin: the handler has already returned; not kept.
- A repository that tracks a root file named `REQUEST`: findings on that
  file are read as findings on the request. [ASSUMED low: no repository this
  runs on has such a file.]
- `refresh` fails at the prompt: the prompt is kept as before the first edit
  (`isOpen` false) and the handler goes on; keeping a message never blocks
  or fails a prompt.
- The change's edits are undone by hand, so no file differs from the base,
  and a prompt arrives: it starts a new set, as after a shipped change.
  [ASSUMED low: a change with nothing left in it is over; the harness has no
  other sign of an abandoned change.]
- A specialist reviewer, or any reviewer on a spec'd change, cites `REQUEST`
  anyway: there is no such file for it, so the existing unverified rules
  apply.

### Security and performance
- Only the person's prompts are kept, only by the harness, and only the
  general reviewer of the same session is given them. No new tool exposes
  them to the builder.
- Kept text is not scanned for credentials. [ASSUMED medium: this is
  acceptable because the same text is already in Claude Code's own
  transcript on the same machine and already goes to the same model
  provider; devloop's state adds no new reader.]
- Limits: 12,000 characters of typed words and 4,000 of pasted text per
  message; 5 messages from before the first edit and 20 from after. The
  block in the prompt is therefore at most about 25 × 16,000 characters, and
  in ordinary use a few hundred. [ASSUMED low: 12,000, 5 and 20 are guesses;
  the person chose only that pasted text is cut.]
- One `refresh` (a look at the tree) is added to each kept prompt. [ASSUMED
  low: its cost is acceptable; a stop already does the same.]

### Glossary
- **kept message (ask):** one prompt of the person's as the harness stored
  it with the change.
- **first edit:** the moment the change first has changed files, as
  `refresh` reports them; not a particular tool call.
- **the request:** all the kept messages together, as the reviewer cites
  them under the file name `REQUEST`.
- **decision:** a finding with route `decision`: shown to the person, kept
  from the builder, open until the person resolves it.

## Risks and assumptions
- [ASSUMED medium: pasted text reaches the `prompt.submit` handler inside `<pasted_content …>` tags, as it appears to the model. If the event carries a paste untagged, it counts as typed words and falls under the 12,000-character limit instead of the 4,000 one.]
- [ASSUMED medium: "comes to me as a decision" means every verified finding on the request blocks until the person resolves it, at every risk tier, including one the reviewer rated medium or low.]
- [ASSUMED medium: keeping the five latest prompts from before the first edit is enough to hold the original request; a longer back-and-forth before any edit loses its earliest messages.]
- A reviewer may read an answer or a passing remark as a requirement. The person sees each such finding and resolves it; the builder is never sent on it.
- A low-risk change (documentation only) is never checked against the request, because it gets no review round.
- The reviewer's Contract text grows by one bullet for every review, spec or not.

## Notes for the reviewer
- The paths that matter: `hooks/asks.ts`, the `prompt.submit` handler in `hooks/register.tsx`, `reviewPrompt`, `contract` and `settleRound` in `hooks/findings.ts`, `promptFor` and `readCited` in `hooks/review.ts`, `hooks/fresh.ts`, `types/index.d.ts`, and `tests/request-coverage/requestcoverage.test.ts`.
- No criterion is checked by a person.
- What would make this wrong: the builder being able to write or change the kept messages; a finding on the request going to the builder as a fix; a spec'd change or a specialist reviewer being given the messages; the Contract text differing between rounds; a stored loop from before this change failing to load; any finding that does not cite `REQUEST` settling differently than before.
- The wording test 7 expects (`F1 awaits a person's decision`, `F1 is resolved: <note>`, `the review round passes`) is today's, pinned by tests/review.test.ts ("a decision finding goes to a person, not the builder"); this change does not alter it.
- First-reader check: 12 guesses; 4 answered from the code (what an unverified finding becomes, what clears the loop at `/devloop done`, the existing status and resolve wording, where the handler's early returns are), 7 settled by writing the rule down (the totals in `keptAsks`, the handler's order and its second save, the `askOf` counts and cuts, the `REQUEST` line numbering, the stored finding's fields, no `REQUEST` file for a spec'd change, which section holds the prompt's wording), 1 settled as an assumption (edits undone by hand start a new set). None needed the person.
