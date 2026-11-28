# Work modes: devloop knows what kind of work is under way

Date: 2026-11-29. Status: draft for approval.

## Why

devloop has two modes, and only a person moves between them: small fix,
and building a devloop spec. Every other kind of work is "small-fix mode".
A field report from a planned feature build (9 tasks, five builders in
worktrees, 163 files) showed the cost: the header said "small fix" for the
whole build, the review went stale at every merge, and the checks and
review were the ones meant for a one-line fix.

Real development has more kinds of work than two, and each wants different
rails: a bug fix wants a test that reproduces the bug, a refactor wants the
tests left alone, a hotfix wants a small diff and a fast review, a spike
must never ship. The person wants devloop to recognise the kind of work
from what they ask and what is being built, suggest the right mode, and
switch only when they agree.

## The two rules

1. **A person approves every switch.** devloop suggests; the person picks
   Switch, Keep, or (for a mode that only adds rails) "Switch by itself
   next time".
2. **devloop never loosens by itself.** A mode with fewer rails than the
   current one (a spike, docs) is always a person's choice, never learned.
   The base branch's `devloop.json` still sets the floor every mode builds
   on: a mode adds rails to it or, with approval, relaxes the ones the
   policy marks as relaxable.

## The modes

Each mode is defined by: what it is for, the signals that suggest it, what
devloop does differently in it, and when it is done.

### Small fix
- **For:** a typo, a config value, a one-function change.
- **Signals:** a short prompt naming one thing; a diff under the fast-review
  limits (3 files, 60 lines); no plan, no spec.
- **Rails:** today's defaults: the fast checks at each stop, the one fast
  critic for medium risk, the gate.
- **Done:** the gate is green.
- **Suggests leaving:** when the diff passes the blast-radius limits, or the
  person describes a bug, a feature or a plan.

### Bug fix
- **For:** something that worked, or should work, and does not.
- **Signals:** "bug", "fix", "broken", "crash", "error", "regression",
  "doesn't work", a stack trace or an issue link in the prompt; a branch
  named `fix/` or `bugfix/`.
- **Rails:**
  - Reproduce first: the agent is asked for a failing test (or a repro
    script) before the fix. The gate gains a row "a check failed before
    the fix and passes after it", proved by running it on the base tree.
  - The reproducing test is kept as a regression check for the branch.
  - The reviewer's brief asks whether the root cause, not the symptom, was
    fixed, and whether the same fault sits elsewhere.
- **Done:** the reproducing check passes, every other check passes, the
  review passes.

### Feature build
- **For:** new behaviour built from a plan, often by several agents.
- **Signals:** a plan file read or written (markdown under `plans`, with
  `- [ ]` tasks or `### Task N` headings); "add", "build", "implement",
  "support"; a branch named `feat/` or `feature/`; agents running in
  worktrees; a diff past the blast-radius limits.
- **Rails:**
  - The header shows the plan's progress: `Feature "<plan>" · 4/9 tasks`.
  - Edits while tasks remain do not make the review stale; the row reads
    `review: after the plan (4/9)`.
  - The whole-change review starts by itself when every task is done.
  - Settings the plan carries apply (see "Settings a plan carries").
- **Done:** all tasks done, the gate green.

### Spec build
- **For:** work with acceptance criteria a person approved (today's
  `/devloop spec` and `/devloop approve`).
- **Signals:** an approved spec; a person asking to "spec out" or "write
  requirements" first suggests it.
- **Rails:** unchanged: features with their own checks, tests locked after
  approval, the review when every feature passes.
- **Done:** every feature passes, the review passes.

### Refactor
- **For:** changing structure without changing behaviour.
- **Signals:** "refactor", "clean up", "rename", "extract", "move",
  "simplify", "restructure"; a branch named `refactor/`.
- **Rails:**
  - Tests are locked as in a spec build: an edit to a test file is refused
    unless a person allows it, since a refactor that needs its tests
    changed has changed behaviour.
  - The full test profile runs before shipping, not only the targeted one.
  - The reviewer is asked to look for behaviour changes and for changed
    public interfaces (exported names, routes, schemas).
- **Done:** every check passes unchanged, the review finds no behaviour
  change.

### Hotfix
- **For:** an urgent fix to something already released.
- **Signals:** "hotfix", "urgent", "prod is down", "outage", "incident",
  "rollback"; a branch named `hotfix/` or cut from a release tag.
- **Rails:**
  - Risk is high whatever the paths.
  - The diff is kept small: past 5 files or 150 lines, devloop says the fix
    has grown beyond a hotfix and suggests bug fix mode.
  - One review round on the fast model, so it is quick, and the review
    asks what would roll it back.
  - At close, a reminder to bring the fix to the default branch if it went
    to a release branch.
- **Done:** checks pass, one review passes.

### Dependency upgrade
- **For:** bumping libraries, the runtime or the toolchain.
- **Signals:** "upgrade", "bump", "update dependencies", "renovate",
  "dependabot"; a diff that is mostly manifests and lockfiles.
- **Rails:**
  - The full test profile runs, since an upgrade can break anything.
  - The reviewer reads the changelogs named in the diff's versions for
    breaking changes, as far as they are in the repository.
  - New dependencies (not upgrades) are flagged for a person.
- **Done:** the full profile passes, the review passes.

### Migration
- **For:** a change to stored data or its schema.
- **Signals:** "migrate", "migration", "schema", "backfill", "column";
  files under `migrations/` or matching the policy's migration globs.
- **Rails:**
  - Risk is high.
  - The gate gains a row: a rollback (a down migration, or a written
    rollback step in the change) exists.
  - The reviewer checks for data loss, locking on large tables and the
    order of deploy steps.
- **Done:** checks pass, the rollback row is met, the review passes.

### Docs
- **For:** documentation only.
- **Signals:** "docs", "README", "document"; every changed file is
  markdown or under `docs/`.
- **Rails:** fewer: no test run at each stop (nothing they test changed),
  a fast review. Because this relaxes rails, devloop only suggests it when
  every changed file is documentation, and leaves it at once (suggesting
  the right mode) when a code file changes.
- **Done:** the review passes.

### Spike
- **For:** a throwaway experiment to learn something.
- **Signals:** "spike", "prototype", "try out", "experiment", "proof of
  concept", "quick hack"; a branch named `spike/`.
- **Rails:** looser while working (no review, fast checks only, observe
  mode for the guards), and never shippable: a push to the default branch
  or a pull request into it is refused in this mode, whatever the gate
  says. Only a person switches into it.
- **Done:** it is not done; it ends when a person closes it, and the next
  mode (usually feature or spec build) starts from what was learned.

### Reverse engineer
- **For:** understanding how an existing system, app or feature works, from
  its code, its behaviour or a repository studied from outside, and then
  building your own version of it from the concepts, never from its code.
- **Signals:** "reverse engineer", "how does X work", "figure out how",
  "study this repo", "borrow the feature", "replicate", "decompile"; a
  repository URL to study; the agent reading files outside the repository
  (a checkout made to study).
- **Two phases, each its own rails:**
  1. **Investigate.** Product code is read-only: an edit outside the
     investigation notes is refused (observe mode: noted). The agent turns
     the request into a checklist of questions, each naming the evidence
     its answer needs, and keeps a finding ledger
     (`.devloop/investigations/<name>.md`): every conclusion is marked
     *observed* (seen in code, output or a run, with where), *inferred*
     (reasoned from observations, with which) or *unknown* (with the
     search that failed to find it, bounded: "searched src/ for X"). The
     studied material stays outside the repository or in a reference
     folder the guards treat as read-only.
  2. **Rebuild.** Starts when a person approves the ledger (one dialog:
     the questions answered, partial and open). The agent builds its own
     implementation; each behaviour it set out to match gets a parity
     check: the same inputs give the same observed outputs (taken from the
     original's documented behaviour, a recording, or a run the person
     allows).
- **The clean-room rule:** added lines are compared with the studied
  material. A run of more than a few consecutive lines that matches it
  (ignoring whitespace) is a gate row ("copied from the studied source:
  <file>:<lines>"), so concepts are borrowed and code is not.
- **Done:** every checklist question is answered or explicitly left open
  with its reason, the parity checks pass, the clean-room row is met, the
  review passes.
- **The person's call:** that they may study the target (its licence,
  terms or ownership). devloop asks once, at the switch, and records the
  answer; it cannot check it.

### Release
- **For:** cutting a version.
- **Signals:** "release", "cut a version", "tag", "changelog", "bump the
  version"; a branch named `release/`.
- **Rails:** the full profile and every regression check; the gate gains a
  row that the version and changelog were changed together. Pushing the
  tag stays a person's (as every production action is).
- **Done:** the gate green; the tag is the person's.

## How devloop chooses

### Signals and scores
At each prompt and each stop devloop scores every mode from cheap signals,
with no command run for it:

| Signal | Read from |
| --- | --- |
| the person's words | the prompt (their own text only, not relayed messages) |
| the branch name | the snapshot devloop already takes |
| what changed | the changed-file list: docs only, manifests only, migrations, tests only |
| size | the diff size against the blast-radius limits |
| a plan or spec | files the agent read or wrote; the loop's own spec state |
| agents | running subagents and their worktrees |

Each signal adds a weight to the modes it points at; the person's words
weigh most, then a plan or spec, then the branch, then the files. The mode
with the highest score wins if it clears a threshold and beats the next by
a margin; otherwise nothing is suggested.

### The model, when the signals are unclear
When two modes score close, or the person's prompt is long and the words
alone do not decide, devloop asks a fast model once: the prompt (the
person's words only), the branch, the changed-file kinds and the modes'
one-line definitions, answering one mode name and a one-line reason. At
most once per change unless the person's intent changes, and never more
than `modes.modelCalls` times a session (default 10). Without a model, the
scores decide.

### Suggesting a switch
- A suggestion is a dialog at the person's next prompt, never mid-turn:
  `This looks like a bug fix (you wrote "crashes on save"; branch fix/save).
  Bug fix mode asks for a test that reproduces it first. Switch?` with
  Switch, Keep "<current>", and for a mode that only adds rails, "Switch
  by itself next time".
- A suggestion declined is not made again in that change unless a stronger
  signal arrives (a new prompt naming it, or the files changing kind).
- The agent sees the current mode and its rails in its context, and is
  told when a suggestion is pending; it never switches the mode itself.
- A person can switch at any time: `/devloop mode <name>`, or
  `/devloop mode` for the list with the current one marked and why.

### Learning
devloop records each suggestion and the answer. After the same kind of
signal led to the same accepted switch three times, it offers to make that
switch automatic for this repository (a rail-adding mode only). A declined
suggestion counts against its signal's weight for this repository.

## Ideas borrowed from REA

Studied: github.com/morluto/rea (an MCP server for reverse engineering
apps and binaries), its README, its investigation skill, its
reconstruction-coverage and CI-audit guides. Concepts only; devloop builds
each in its own way.

| Concept there | What devloop does with it | Where |
| --- | --- | --- |
| Every conclusion is an observation, an inference or an unknown, and cites its evidence | The finding ledger's three marks; the reviewer's findings carry the mark too, and an inferred-only finding cannot block by itself (it routes to the person, as an unverified one does today) | reverse engineer mode; the reviewer, every mode |
| A request becomes a checklist of questions, each marked answered, partial or unresolved before finishing | The investigation checklist; the bug fix mode's root-cause question uses the same form | reverse engineer, bug fix |
| Unknowns are kept, resolved or reopened, never dropped | Open unknowns are listed at the gate; a resolved one that new evidence contradicts reopens | reverse engineer |
| Bounded negative search: "not found" says where it looked | The reviewer contract and the ledger require the search's bounds with any "absent" claim | every mode |
| A reconstruction is verified against the original on many cases | Parity checks: a check kind that compares outputs on a set of cases and names how many matched | reverse engineer; refactor can use it for before and after |
| A passing summary cannot turn an inference into proof | A check that ran no tests, or a parity check with no cases, is "not checked", never a pass | every mode |
| A missing required test or report must not turn green | devloop names a verify check whose test count is zero or whose output lacks its own success line | every mode |
| Observed behaviour is kept apart from design choices when building | The rebuild phase's notes keep "the original does" apart from "we chose" | reverse engineer |

### Using REA's tools

REA is MIT-licensed, and the person is happy to use its tools with credit.
Two facts shape how:

- What REA bundles is not all MIT: some of its third-party parts (pwndbg,
  pwntools, binwalk, Frida, parts of Ghidra) are GPL or LGPL. Copying REA
  into devloop (Apache-2.0) would bring those in, so devloop does not
  vendor it.
- REA is a Node program with native engines; devloop's hooks run without
  Node, so its code would not run inside devloop anyway.

So devloop uses REA as a tool beside it:

- In reverse engineer mode, devloop looks for REA's MCP tools in the
  session's tool list. Present, the agent is told to investigate with them,
  and each observed entry in the ledger cites the REA Evidence ID it rests
  on. Absent, the person is offered the setup command (`npx rea-agents
  setup`, run from outside the project), which stays the person's to run.
- `/devloop doctor` reports whether REA is connected when the mode is in use.
- A small, self-contained piece of REA's own MIT code may be vendored later
  if one proves useful, with its licence text kept beside it; never its
  bundled GPL or LGPL parts.

Credit for REA's concepts and any code taken from it is in `NOTICE`.

## Settings a plan carries

A plan may hold one fenced block, read while it is the plan in use:

````
```devloop
verify: [{ "run": "tool/repro/run.sh all", "from": "Task 5" }]
high: ["lib/vault/keys/**", "lib/vault/session/**"]
base: 8c080bb9
maxReviewRounds: 3
```
````

Rails that tighten (an added check, a high-risk path, more review rounds)
apply at once; anything that loosens (a review base other than the
branch's, fewer rounds, a check removed) is proposed for the person's yes,
unless the base commit carries devloop's own record of a passing review.

## Carrying forward

When a change closes, each setting a mode or plan added is weighed: a
check that caught a real failure, or a high-risk path that drew a finding,
is proposed for `devloop.json`; one that never helped is not; a rule a
person overrode every time is proposed for removal, as their call. This
uses the learning loop that already writes lessons.

## Policy

`devloop.json` gains one field, `modes`:

```json
"modes": {
  "auto": "suggest",
  "plans": ["docs/**/plans/*.md", "plans/*.md", "PLAN.md"],
  "migrations": ["**/migrations/**"],
  "modelCalls": 10,
  "relaxable": ["docs", "spike"],
  "references": ["reference/**"]
}
```

`references` names folders of studied material (read-only to the guards,
and the source the clean-room row compares with). `auto` is `suggest` (the
default), `off` (only `/devloop mode` switches), or
`apply` (rail-adding switches apply by themselves; rail-removing ones are
still asked). A mode not in `relaxable` is never suggested.

## Non-goals

- Running checks per worktree (parked: needs each worktree's own
  dependencies).
- Modes a repository defines for itself (a later step, once these have been
  used).
- Changing who merges or tags: still a person.

## Building it

In three releases, so each can be used before the next:
1. **0.9.0:** the mode model, the signals and scores, suggestions with
   approval, `/devloop mode`, and the rails of small fix, bug fix, feature
   build, spec build and refactor.
2. **0.9.1:** hotfix, dependency upgrade, migration, docs, spike, release,
   reverse engineer (with the ledger, parity checks and the clean-room row),
   and the borrowed rules that apply to every mode.
3. **0.9.2:** the model for unclear signals, plan-carried settings, learning
   and carrying forward.

Checks for each: plugin tests, validate, smoke at the environmental
baseline.
