# devloop

**Let the agent build. Keep the say over what ships.**

devloop is a Claude Code plugin that turns an AI coding agent into a
disciplined teammate. The agent writes the code. devloop decides when the
work is actually done, keeps the agent away from what it should not touch,
has the work checked by someone other than the agent that wrote it, and
leaves the merge to you.

<p align="center">
  <img src="docs/images/change-loop.svg" width="420" alt="One change, top to bottom: you ask; the agent edits inside the harness guard; when it stops the harness runs the fast checks, starts the slow ones in the background, and hands a failure back with its failing tests named; when the change is done one independent read-only reviewer reads it; the agent pushes its branch; the gate checks every check, the review and the diff; the push goes through and you merge. Six failed rounds on one branch stop the agent.">
</p>

## Why devloop

- **Done means verified.** Your own test commands run every time the agent
  stops. A failure goes straight back to the agent with the failing tests
  named, quoted from the runner's own output (pytest, Jest, Vitest, go,
  Gradle, Maven, bun, TAP). "It should work now" is not an answer.
- **Watch it work.** The Dev loop panel shows every check as it runs: how
  many tests passed and failed so far, the failing ones by name, the latest
  lines it printed. One click runs every check again. Another starts a fresh
  review.
- **Slow suites never hold you up.** Mark a long suite as a background check.
  It starts when the agent stops, runs with no time limit, and only shipping
  waits for it.
- **The agent never grades itself.** When the change is done, a separate
  reviewer, in a fresh context and with read-only access, reads it before it
  can ship. One review per change, not one per step.
- **Guardrails, not babysitting.** Secret files, your policy, locked tests,
  destructive commands and production deploys are off limits. devloop reads
  a shell command the way bash does (quoting, wildcards, links, folders
  reached through a symlink), so a clever spelling does not slip past, and a
  command that would lose work git cannot bring back is refused with a safer
  one named. The agent is told why, and you are not asked to approve every
  step.
- **Specs it cannot quietly rewrite.** For bigger work you approve a spec
  with a check for each requirement. The checks lock, and a feature counts as
  done only when the harness has run its check.
- **Specs an agent can build from.** A spec carries its design: the ways
  considered and the pick, the architecture, data model, states and flows as
  diagrams, every interface the tests call, screen sketches, failure cases,
  limits as numbers and a glossary. Every dependency it relies on is checked
  on the web (latest version, advisories, end of life), never from memory.
  Each guess is marked and ranked, and a fresh agent reads the spec for
  anything a builder would still have to guess before you see it.
- **It knows when to stop.** Capped fix and review rounds, and a hard stop
  after repeated failures, so a stuck agent reports back instead of burning
  a day.
- **It picks up where it left off.** A new session starts from a short
  briefing: where the change stands, what failed last, what needs you, and
  the agent's own handoff when it is recent.
- **It learns your project.** Repeated mistakes become proposed rules that
  run on trial first. You promote the ones that earn it.
- **Specs you can reuse.** Every finished spec is saved to your own library,
  so later work, in this project or another, starts from it.
- **Cheap to run.** devloop's own text never changes mid-session, so it
  never breaks Claude's prompt cache, and what it adds per prompt is a few
  hundred tokens.
- **Checks before it answers.** Ask a question about the state of things and
  the agent is pushed to look at the source, not answer from memory.

## Why install it: devloop vs Claude Code alone

| | Claude Code alone | With devloop |
| --- | --- | --- |
| **Done means tested** | Claude says "done" and you find out later | Your tests run every time it stops; a failure goes straight back with the failing tests named |
| **A second pair of eyes** | Claude reviews its own work, if you ask | A separate read-only reviewer, which never saw the conversation, reads every change before it ships |
| **Guardrails that hold** | Only your permission prompts stand in the way | Secret files, work git cannot bring back, force-pushes and production commands are refused in code, with a safer command named |
| **You decide what ships** | It can push whatever you approve | It pushes a branch and opens a pull request; nothing lands until the checks and the review pass, and merging is yours |
| **The rules can't be loosened by the work** | Instructions live in the chat and can drift | The policy is read from your default branch, so a change cannot relax its own rules |
| **Bigger work follows a plan** | Claude can quietly change a test until it passes | You approve a spec; its tests lock, and a feature counts only when its own check passes |
| **Finished features stay finished** | A later change can break one unnoticed | Every approved feature's check keeps running whenever a later change ships |
| **The right checks for the work** | One way of working for everything | A bug fix must first reproduce the bug in a test; a refactor locks the tests; a migration needs a rollback; an experiment never ships to the default branch |
| **Risky files get a harder look** | Every change is treated the same | Risky paths raise the change's tier, and specialist reviewers you name (security on auth code, say) join the review |
| **Secrets stay out of pushes** | Whatever is in the diff goes | Added lines are scanned for credentials before a push, and commands that reach hosts you have not listed are refused |
| **It stops when stuck** | It keeps trying until you notice | 2 tries at a failing check, 2 review rounds, and a full stop after 6 failures on the branch until you say continue |
| **It asks instead of guessing** | Guesses about the code or your intent | Questions of fact send it to the source; questions only you can settle are recorded for you, and the work goes on |
| **You can see what's happening** | Scrolling the chat | A panel with each check running live, the review and the gate, and one click to re-run checks or start a review |
| **It picks up where it left off** | A new session starts cold | A new session gets a short briefing; when the context fills, the agent writes a handoff first |
| **It gets better at your project** | The same mistakes, every session | Repeated failures become proposed rules that run on trial first, and you keep the ones that earn it; finished specs are saved for reuse |
| **It works outside the chat too** | Nothing checks a push made by hand | An optional pre-push git hook and CI run the same gate |
| **See what the cache saves you** (optional cache-guard) | Nothing shows what caching saved or what a miss cost | A status line shows this session's cost with and without the cache, and reports name each cache miss, its cause and its cost |
| **No surprise full-price rebuilds** (optional cache-guard) | A model switch or a `/compact` on a big, cold session quietly re-reads it all at full price | It warns before the moves that throw a warm cache away, and can keep the cache warm while you step away |
| **No running out mid-task** (optional cache-guard) | You find out when the usage limit hits | A pace forecast says when your 5-hour limit will run out, early enough to `/compact` or write a handoff first |

**Seen while building devloop with devloop:**
- The reviewer caught 2 real bugs its author had missed: a call site left out of a fix, and file names with spaces slipping past the `rm -rf` guard.
- It refused the author's own write to a `.env` file.
- Driven by a real agent in a throwaway repository, it refused a secret read, `rm -rf .`, a push to `main`, and a branch push while the checks failed, and handed a failing check back at the stop.

The guards are a strong tripwire, not a sandbox: [what it cannot do](docs/RESIDUAL-RISK.md)
lists what they do not catch.

**When it is not worth it:** quick questions, throwaway scripts, or folders
that are not git repositories. There devloop only adds setup, waits at
stops and reviews.

## Requirements

| You need | For |
| --- | --- |
| [Claude Code](https://code.claude.com), kept up to date | Everything. devloop is a Claude Code plugin. |
| Node 18 or later on your `PATH` | The hooks and the `devloop` command line. |
| git | Reading the policy from your default branch, diffs and the push gate. |
| Python 3.8 or later | Only the optional cache-guard. |
| bun | Only to rebuild `dist/devloop.mjs` from source. |
| bash 4 or later | Only for devloop's own smoke test (on macOS, `brew install bash`). |

## Install

This repository is its own plugin marketplace, named `devloop`, holding one
plugin, also named `devloop`. Add the marketplace, then install the plugin.

### From inside Claude Code

Run these at the Claude Code prompt **one at a time**. A slash command takes
a single line, so pasting both together fails.

1. Add the marketplace:

   ```
   /plugin marketplace add iimransarwar/Claude-Devloop-Harness-Future-Of-Work
   ```

2. When that finishes, install the plugin:

   ```
   /plugin install devloop@devloop
   ```

3. Restart Claude Code so the hooks load.

### From the terminal

```bash
claude plugin marketplace add iimransarwar/Claude-Devloop-Harness-Future-Of-Work
claude plugin install devloop@devloop
```

Or in one step, which adds the marketplace for you if it is not there yet:

```bash
claude plugin install devloop --marketplace iimransarwar/Claude-Devloop-Harness-Future-Of-Work
```

### For a whole team

Install at project scope. The marketplace and the plugin are then declared
in the repository's `.claude/settings.json`, so everyone who opens the
project in Claude Code gets devloop:

```bash
claude plugin marketplace add iimransarwar/Claude-Devloop-Harness-Future-Of-Work --scope project
claude plugin install devloop@devloop --scope project
```

Commit `.claude/settings.json`.

### From a local clone

Use this to try changes to devloop itself:

```bash
git clone https://github.com/iimransarwar/Claude-Devloop-Harness-Future-Of-Work.git
claude plugin marketplace add ./Claude-Devloop-Harness-Future-Of-Work
claude plugin install devloop@devloop
```

### Check, update, remove

```bash
claude plugin list                          # devloop@devloop shows as enabled
claude plugin marketplace update devloop    # fetch the latest from GitHub
claude plugin update devloop@devloop        # then restart Claude Code
claude plugin uninstall devloop@devloop
```

## Set up a project

devloop does nothing to a repository until it opts in. Until then only the
secrets guard and the setup are live.

1. In your project, type `/devloop`. In a repository that is not set up it
   starts a short guided setup. Press Enter to take the recommended answer.
   - How strict? `Watch only (recommended)` or `Block from the start`.
   - What runs your tests? The commands it found in `package.json`,
     `pyproject.toml`, `go.mod` or `Cargo.toml`, `None for now`, or type your
     own. When it finds none: `I'll add it later`.
   - Who approves risky merges? `Just me (recommended)` or `Two people`.
   - Only when Python 3.8 or later is found and cache-guard is not
     installed: add cache-guard? `Yes, everything (recommended)`, `Yes, but
     keep normal replies` or `Not now`.

   Dismissing a question cancels and writes nothing. At the end it says in
   plain words what it will do and which files it added: `devloop.json`,
   `REVIEW.md`, `evals/README.md` and, if there is no `CLAUDE.md`, an
   `AGENTS.md`. It never overwrites a file that exists. `/devloop init` runs
   the same setup.
2. Commit `devloop.json` to your main branch. The policy is always read from
   there, so a change cannot loosen its own rules.
3. Run `/devloop doctor` to see what is in force.
4. When you are happy with what it reports, change `"mode": "observe"` to
   `"mode": "enforce"`. In observe mode devloop only records what it would
   have stopped. Reading a secret file is refused in either mode.

Setup's first question is your mode (Light, Standard or Thorough; Enter keeps
Standard). If the folder is not a git repository, setup names the git repository inside it
when there is one and writes nothing. Otherwise it offers to create one here
with `git init` (the recommended answer: it adds a `.git` folder and changes no
file), to set up without git, or to cancel.

## Everyday use

Just ask the agent for what you want. devloop works in the background.

| Command | When |
| --- | --- |
| `/devloop` | See where the current change stands and what is left. |
| `/devloop spec <name>` | Start a spec for bigger work. |
| `/devloop approve` | Approve the spec. Its checks lock. |
| `/devloop verify` | Run every check again now, the background ones once the others pass. The panel's Run checks does the same. |
| `/devloop review` | Ask for an independent review now. Once a review's rounds are spent, it offers a fresh one. |
| `/devloop findings` | What the review left for you to decide. `resolve all <note>` settles them. |
| `/devloop mode` | Choose your mode: Light, Standard or Thorough, how much time devloop spends. It stays until you change it. |
| `/devloop done` | Close the change after you have read it. |
| `/devloop continue` | Let the agent keep going after the loop limit stopped it. |
| `/devloop learn` | See the rules devloop has proposed from repeated failures. |
| `/devloop library` | See the specs saved for reuse across your projects. |
| `/devloop hooks install` | Add a pre-push git hook that refuses a push that is not green. |
| `/devloop settings` | Change devloop's settings in a popup. |
| `/devloop doctor` | Check the setup. |
| `/devloop help` | Every command. |

Every action is also in the `/` menu as `/devloop-<action>`. If a command
fails, it shows the real error.

The agent may push a branch and open a pull request. Merging is yours.

## The Dev loop panel

<p align="center">
  <img src="docs/images/dev-loop-panel.svg" width="640" alt="The Dev loop panel on its Tests tab: two checks passed; a slow end-to-end suite runs in the background, showing 46 tests passed and 1 failed so far as its output marked them, the failing test named, and its latest lines; a Run checks button runs every check again with one click.">
</p>

Everything devloop knows about the change, in one place. Typing any
`/devloop` command opens it, including in VS Code's narrow Claude panel, and
Escape closes it. A new session opens it by itself only where it docks beside
the chat as a sidebar; set `"openPanelAtStart": false` in `devloop.json` to
never open it unasked.

| Tab | What you see |
| --- | --- |
| Gate | Every row between this change and shipping, met or not. Press a row for its detail. |
| Tests | Each check: passed, failed (its failing tests named, its log), or running live with what it has printed so far. **Run checks** runs every one again. |
| Review | Where the review stands and its summary. **Review** asks for one, or a fresh cycle once the rounds are spent. |
| Features | For a spec build, each feature and whether its check passes on the code as it is now. |
| Findings | What the review found, and what waits for your decision. |
| Activity | What happened recently, failed rounds, and the audit trail. |
| Metrics | How changes went: changes closed, first-pass review rate, verification failures, refusals by rule, cost per change and cache hit rate. |

A button press returns at once and its command keeps running, so the panel
keeps updating while the checks run. Press it again mid-run and it says so
instead of starting a second copy.

While a change is under way, a colored bar above the prompt shows the phase,
tests, review, the gate and the risk. Tests, review and the gate are buttons
that open the panel on their tab.

## How it works

Every change goes the same way: guarded while the agent works, checked when
it stops, reviewed before it ships, merged by a person.

- **Small fix.** No spec. The guards and the stop check apply, and high-risk
  paths cannot be edited.
- **Spec, then build.** While a spec is written only the spec and its tests
  can change. Once you approve it they lock, and the agent builds one feature
  at a time against its check.
- **Review.** When the change is done, a separate read-only `reviewer`
  agent, which never saw the conversation, reads it and ends with PASS or
  FAIL. Findings only you can settle wait for you in the panel.
- **Gate.** Before a push lands, the gate wants the full checks and the
  background ones passing on the code as it is, the review passed where the
  risk calls for one, and no credentials in the added lines.
- **Ready.** You read it, merge it, and close it with `/devloop done`.

**One review per change.** The agent asks for a review once, when the whole
change is done (or a push finds none). If it fails, the fix gets one
re-check. Reviews never run at every stop. When it ends you get one summary:
the result, what was fixed, what needs you, and the tests.

**Slow tests in the background.** Mark a long suite `"background": true` in
`devloop.json`. It starts when the agent stops, runs with no time limit, and
its result counts only for the exact code it ran on. Nothing waits on it
except shipping. The Tests tab shows it working as it runs, and a failed one
runs again with Run checks (or `/devloop verify`). A re-run you start counts
no round against the agent and does not interrupt it.

**Risk tiers.** A change is as risky as its riskiest file. It is `high` if
it touches a file in `tiers.high`, a protected file or an instruction file,
`low` if every file is in `tiers.low` and no test changed, and `medium`
otherwise. A change larger than `blastRadius` moves up a tier. Medium and
high changes need the independent review to ship.

**Limits.** By default the agent gets 2 tries to fix a failing check
(`maxFixRounds`) and 2 review rounds (`maxReviewRounds`): one review and
one check of the fix. After 6 failed rounds on one branch
(`loop.failedRounds`) it stops until you run `/devloop continue`.

<p align="center">
  <img src="docs/images/spec-flow.svg" width="420" alt="The spec flow: you start a spec; the agent interviews you and writes the spec with its design and one check per feature; every dependency it relies on is checked on the web; a fresh read-only reader lists every place a builder would still have to guess; the harness runs every check and flags one that already passes; you approve and the spec and tests lock; the agent builds one feature at a time and the harness runs that feature's check; when all pass the change goes through the normal loop.">
</p>

## Where the rules hold

The same policy is enforced in more than one place, so a missing piece does
not fail open: the plugin's hooks module inside the session, classic Claude
Code hooks that run `dist/devloop.mjs` if the module is not running, and, if
you want them, a pre-push git hook and CI. Every one of them judges with the
same code, against the policy on your default branch.

<p align="center">
  <img src="docs/images/architecture.svg" width="640" alt="Where devloop's rules hold. Inside the Claude Code session, the devloop hooks module judges every tool call the agent makes, runs the checks when it stops, holds the gate and starts one independent review by fresh read-only reviewer agents; classic hooks running node dist/devloop.mjs hold the same rules if the module is not running. Both use one policy core, the rules and a real shell reader, which reads devloop.json from the default branch. The module keeps its state outside the repository: check logs, handoffs and the audit trail. Outside the session, an optional pre-push git hook and CI run the same core.">
</p>

## Your mode: Light, Standard, Thorough

The mode is yours: how much time devloop spends on the work. Setup asks for it
first, and `/devloop mode` changes it. It stays across changes and sessions
until you change it, and the agent can never change it.

| Mode | What devloop does |
| --- | --- |
| Light | No checks when Claude stops and no review. Every guardrail still holds (secret files, protected files, risky commands). A push to a branch other than the default, or a pull request, goes through; anything that lands on the default branch still needs a green gate. |
| Standard | Your tests at each stop and one review, as the kind of work sets them. The default. |
| Thorough | Every test runs at each stop, background checks included; the change counts as high risk, so it gets the full review and every specialist, never the fast critic; up to 3 review rounds. |

A spec build takes Thorough but not Light: its checks are the ones you
approved, and Light applies once the spec closes. An audit and a reverse
engineer's investigation keep their own checks; your mode applies once they
end. Light needs `"light"` in `modes.relaxable`, which the default has.

Changing the mode in the middle of a change is not instant. devloop first
lists what the switch does to the work under way: the checks at stops, the
review, the risk, the round limit (Thorough gives a review whose rounds are
spent one more round), and what can leave unchecked under Light. The switch
happens only if you confirm. A switch toward Light offers Keep first, so Enter
keeps the checks. With nothing changed yet, the switch is made at once.

## Kinds of work

devloop works out what kind of work is under way and adds the checks that
kind of work needs. This is the agent's to decide as the work changes, not a
setting of yours: the bar above the prompt and `/devloop mode` show it as
"Work: Bug fix", say. Tell the agent in the chat if it is wrong.

| Mode | For | What devloop does differently |
| --- | --- | --- |
| Small fix | A typo, a config value, a one-function change. The default. | The usual checks at each stop, and a fast review for medium risk. |
| Bug fix | Something that should work and does not. | A test must reproduce the bug first: it fails before the fix and passes after. The reviewer asks whether the root cause was fixed. |
| Feature build | New behaviour built from a plan. | Tracks progress from the plan's tasks. The review waits until every task is done. |
| Spec build | Work with acceptance criteria you approved (`/devloop spec`). | Each feature has its own check, and the tests lock once you approve. |
| Refactor | New structure, the same behaviour. | Test files are locked, every test runs, and the reviewer looks for behaviour and interface changes. |
| Hotfix | An urgent fix to something already released. | Always high risk. Past 5 files or 150 lines devloop suggests bug fix mode. The review asks what would roll it back. |
| Dependency upgrade | Bumping libraries, the runtime or the toolchain. | Every test runs. The reviewer looks for breaking changes, and a new dependency is flagged for you. |
| Migration | A change to stored data or its schema. | Always high risk. A rollback must exist, and the reviewer checks for data loss and locking. |
| Docs | Documentation only. | No review needed. Ends by itself, back to small fix, once a code file changes. |
| Spike | A throwaway experiment to learn something. | No review while working, and it can never ship to the default branch. |
| Release | Cutting a version. | Every test runs. The version and the changelog must change together. Tagging stays yours. |
| Reverse engineer | Understand how something works, then build your own version from the concepts. | First investigate: product code is read-only and findings go in a ledger. You approve the rebuild (`/devloop mode rebuild`), which needs parity checks. Code copied from the studied source shows as a gate row. |
| Audit | A read-only review, audit or investigation whose result is a report. | The agent changes no files and reports each finding with its evidence. Ends by itself, back to small fix, once the session changes a file. |

**Main and side kinds.** A change has one main kind of work and can have
side kinds, such as "Small fix + Docs" or "Bug fix + Refactor". The checks of
every mode in force apply, and the strictest wins: a refactor beside a bug
fix still locks the tests. A side mode never removes a check. When you close
the change with `/devloop done`, the first side mode becomes the next
change's main mode.

**How the kind of work changes.** The agent decides, from what you asked.
devloop's own signals (your words, the branch name, a plan in use, and the
files this session changed) only give the agent a hint. Keywords alone never
switch it. When the agent's choice only adds checks, it takes effect at once
and you see a notice. That covers moving off small fix, and adding a side kind
while work is under way. Any other choice asks you at the end of the agent's
turn: leaving a kind of work that has its own checks, reverse engineering, or
Docs or Spike, which remove checks (that question says what they remove, and
Enter keeps what you have). Docs and an audit end by themselves when the
session changes a file they don't cover. Set `modes.auto` to `"suggest"` to
be asked about every choice the agent makes, or to `"off"` to keep the kind
of work as it is.

## A policy in a few lines

```json
{
  "mode": "enforce",
  "defaultBranch": "main",
  "verify": [
    "npm run -s typecheck",
    { "run": "npm test -s", "profile": "fast" },
    { "run": "npm run -s e2e", "profile": "full", "when": ["src/**", "e2e/**"] }
  ],
  "forbidden": [{ "pattern": "\\bpsql\\b.*prod", "why": "the production database is a person's" }],
  "network": { "allow": ["registry.npmjs.org", "github.com"] },
  "reviewers": [{ "name": "security", "when": ["**/auth/**"], "mode": "blocking" }]
}
```

`fast` checks run every time the agent stops. `full` checks run before
anything ships. `when` limits a check to the files it covers.

## Outside Claude Code

`dist/devloop.mjs` is the policy core as one dependency-free Node file. Run
it from the plugin's folder against any repository with a `devloop.json`:

```bash
node dist/devloop.mjs gate                   # everything between this change and shipping
node dist/devloop.mjs verify --profile fast  # just the checks
node dist/devloop.mjs doctor                 # policy errors and lints
node dist/devloop.mjs check-command 'git push --force'   # what the guards would say
```

Each takes `--json`. It exits 0 when green, 1 when not, and 2 on a usage or
policy error. [docs/examples/devloop-gate.yml](docs/examples/devloop-gate.yml)
runs the gate in GitHub Actions.

## Optional: cache-guard

A status line that shows what Claude's prompt cache is saving you, warnings
before moves that throw a warm cache away, and cost reports. Bundled, off by
default, needs Python 3.8 or later. Turn it on with `/devloop cache install`.
The `--all` choice (and `Yes, everything` in setup) also keeps the cache warm
while you are away: about one ping an hour, which uses a little quota. It
stops after 12 hours or when you are back, and your Mac must stay awake.

## What is in this repository

| Path | What |
| --- | --- |
| `hooks/` | The harness: guards, the stop check, background checks, the gate, review, the panel, the ledger. |
| `cli/`, `dist/devloop.mjs` | The command line, and its committed build. |
| `agents/` | The read-only `reviewer`, the `learner` that proposes rules, and the `spec-reader` that reads a spec for guesses. |
| `skills/spec/` | The skill that interviews you and writes a spec, with its design. |
| `output-styles/` | `Lean`, an optional short-reply output style. |
| `schemas/` | JSON schemas for the records devloop writes. |
| `cache-guard/` | The bundled cache-guard. |
| `docs/` | The reference, the design, the known limits and the diagrams. |
| `tests/` | Unit, integration and smoke tests. |

## Developing devloop

From the repository root, with `bash` (4 or later for the smoke test), `git`, `node` and `bun` installed:

```bash
tsc -p . --noUnusedLocals --noUnusedParameters
claude plugin validate .
claude plugin test .
bash tests/smoke.sh
```

After changing `hooks/` or `cli/`, rebuild with `bash scripts/build.sh` and
commit `dist/devloop.mjs`. The smoke test fails if the committed build
differs from its sources.

**Releasing.** Bump `version` in `.claude-plugin/plugin.json` and
`HARNESS_VERSION` in `hooks/records.ts` together for every release, then
rebuild. Claude Code updates an installed plugin only when that version
changes: with the same number, `claude plugin update devloop@devloop` says
it is already at the latest version and keeps the old code.

## Learn more

- [The full reference](docs/REFERENCE.md): every command, policy field and
  guard, and how each works.
- [The design](docs/DESIGN.md): why it works the way it does.
- [What it cannot do](docs/RESIDUAL-RISK.md): the known limits, written down.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
