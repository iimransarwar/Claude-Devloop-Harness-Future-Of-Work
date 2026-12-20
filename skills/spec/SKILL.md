---
name: spec
description: Interview the person and write a devloop spec (SPEC.md and features.json) an agent can build from alone - design, diagrams, interfaces and ranked assumptions included - with every acceptance criterion a check that fails now. Use when /devloop spec has opened a spec, or the person wants to spec out, scope or design a change before it is built.
---

# Write a spec with the person

You fill `specs/<name>/SPEC.md` and `specs/<name>/features.json` with the
person, then hand the spec to them for approval. You do not build anything.

The aim is a spec folder an agent can build from on its first attempt,
with nobody to ask. Every decision the builder cannot make alone is written
down, and every behaviour has a check that fails now. More words are not the
aim: a decision written twice, or code written out in full, is weight the
builder has to carry and keep in step.

The spec phase is opened by the person's `/devloop spec <name>`. While it is
open, only the spec folder and test files can change. The harness refuses
approval while:
- the template's text is left anywhere, including under Design and in the
  first-reader line;
- a `[NEEDS CLARIFICATION: …]` marker remains;
- a mermaid diagram would not draw;
- a full spec is missing a Design part, or its Architecture or Behaviour has
  no diagram.

It lists criteria no feature covers, and shows the person every
`[ASSUMED …]` guess before they approve.

Read these when you reach them:
- `references/stack.md` at step 3: how to check each dependency on the web,
  when to push back, and where the findings, risks and trade-offs go.
- `references/questions.md` at step 4: the questions for each kind and size
  of work, and how to tell a fact from a decision.
- `references/design.md` at step 6, before you write the Design section:
  what each part holds, which diagram fits which situation, and how deep to
  go for each size.
- `references/example.md` at step 7, or whenever you are unsure what a
  finished spec and its features look like.

## Steps

1. **Confirm the spec phase is open.** Call the `devloop_status` tool and
   check that it reports the spec phase and the spec's name. If it reports
   another phase, or no spec, call the `devloop_mode` tool with mode "spec"
   and a reason that starts with a short name and a colon; the person is
   asked in a dialog whether to open it. If they decline, or the tool says
   to suggest the command, ask them to run `/devloop spec <name>`, and wait.
   Then read the template the harness wrote, `specs/<name>/SPEC.md`, with
   `Read`.

2. **Read the earlier specs before you ask anything.** List them with
   `Glob` on `specs/*/SPEC.md`, leaving out the one you are writing. For
   each, read the intent and the acceptance criteria. Pick the one to three
   closest to the new work (the same area of the code, the same kind of
   work, shared files) and read each in full, with its `features.json`.
   Then search the spec library, the approved specs saved from this project
   and others: call the `devloop_library` tool with a few words for the new
   work (the area, the kind of change, the behaviour). For each entry close
   to the new work, read the `SPEC.md` and `features.json` in the folder it
   names. Tell the person which earlier specs you used,
   naming each one's project, and what you took from each: a scope line, a
   criterion, a check, a diagram, a risk. Write their names on the `Related specs:` line, with
   the project for one from another project (`<project>/<name>`). If there
   are none, write `Related specs: none` and say so.

3. **Find the facts yourself.** Learn from the repository everything it can
   tell you, with `Grep`, `Glob` and `Read`:
   - the files and modules the change touches;
   - the patterns the code already uses for this kind of thing;
   - the data it already stores, and the names it already uses;
   - the test framework, and the verify commands under `verify` in
     `devloop.json`.

   Find how one test is run on its own (the test script in `package.json`,
   `pyproject.toml`, a `Makefile`, the CI config), then run one existing
   test that way with `Bash` and check it passes. When the work depends on
   something outside the repository (another system's API, a standard, a
   library's current version), look it up and note where the answer came
   from. Then check the stack, as `references/stack.md` says: for each
   dependency the change adds, pins, upgrades or newly relies on, the latest
   stable version, known vulnerabilities, what it must work with, how long
   it is supported, and its do's and don'ts, each looked up on the web
   (`WebSearch`, `WebFetch`) or in the registry, never from memory. Push
   back on a weak choice with the evidence before you go on. Write the
   result under `## Stack`, and what you found about the code under
   `## Context`.
   From here on, sort everything into facts (the code or a document says
   so: state them, do not ask) and decisions (only the person can make
   them: ask).

4. **Choose the kind and size, then confirm it with one question**
   (`AskUserQuestion` where the session has it):

   | Kind | Size | Rounds | Design section |
   | - | - | - | - |
   | New feature | full | 3 | every part; Architecture and Behaviour drawn |
   | Integration (another system, an API, data across a boundary) | full | 3 | every part; a sequence diagram for each exchange |
   | Change to existing behaviour | standard | 2 | the parts the change touches; the rest "Unchanged" |
   | Bug fix | standard | 2 | Approaches (the ways to fix it) and Behaviour (before and after); the rest "Unchanged" |
   | Small task (refactor with no behaviour change, config, chore) | lite | 1 | one line: "None: <why>" |

   Write the answer on the `Kind: … · Size: …` line. Open
   `references/questions.md` at the section for that kind and size.

5. **Interview until the spec is ready to write.** Each round is one
   `AskUserQuestion` call that groups a few questions from
   `references/questions.md`. Before each round, leave out what the person
   already told you and what step 3 found: ask only about the gaps, and
   only decisions. After each round, write the answers into the spec before
   the next round.

   Between rounds, judge readiness. Rate each of these as settled, partly
   settled or open:
   - **outcome:** what is true for whom when this is done;
   - **edges:** what is in, and what is deliberately out;
   - **limits:** what the change must respect (data, security, speed,
     compatibility);
   - **proof:** how anyone will tell it is done;
   - **today:** how the existing system works where the change lands (skip
     for a new project).

   Aim the next round at the weakest one. Stop asking when none is open and
   at most one is partly settled, even if rounds are left. Say the ratings
   to the person in one line when you stop.

   For a full spec, test the scope twice before you write:
   - **the reverse:** would the opposite of the key choice work, and if
     not, why not?
   - **the smallest version:** what is the least that would still be worth
     shipping?

   Put any answer that changes the scope to the person.

   When the person does not know an answer that changes what gets built,
   write `[NEEDS CLARIFICATION: <the question>]` where the answer belongs
   and go on. When the answer is yours to propose (the person said "you
   decide", or a sensible engineer would settle it), decide it and mark it
   where you use it as `[ASSUMED high: …]`, `[ASSUMED medium: …]` or
   `[ASSUMED low: …]`, by what a wrong guess would cost. Never present a
   guess as something the person said.

6. **Agree the approach before you write the design.** For a full or
   standard spec, work out two or three real ways to build it, grounded in
   what the repository already does. Drop any that conflict with the
   constraints. For each one left, say in a few lines how it would work,
   what it costs and what it risks, and which you recommend and why. Ask
   the person to pick (one `AskUserQuestion`). If there is truly only one
   sensible way, say so and say why the others do not fit. The pick, and why
   the others lost, go under Design › Approaches.

7. **Write `SPEC.md`** with `Edit`. Read `references/design.md` first, then
   fill every section of the template:
   - Intent, Context, Constraints and Out of scope.
   - Acceptance criteria.
   - Design: the parts, as deep as the size asks, with the diagrams it
     calls for.
   - Risks and assumptions.
   - Notes for the reviewer.

   A lite spec may give Context, Constraints and Risks one line each, and
   Design one line. Replace every placeholder line in parentheses, and the
   instruction line under Design.

   Keep the spec consistent with itself:
   - each name is spelt the same in the criteria, the Design, the diagrams
     and the tests;
   - each state in a state diagram has a criterion that reaches it;
   - each interface a test calls is under Interfaces.

   Check the acceptance criteria:
   - numbered (`1.`), one behaviour each, decided yes or no by a tester who
     cannot ask you;
   - within the count for the size: full 5 to 15, standard 3 to 8, lite 1
     to 3;
   - for a bug fix, criterion 1 is the reproduction: the failing case, as a
     test;
   - a criterion no command can decide (a look, a person's judgment) ends
     with `(checked by a person)` and is listed under Notes for the
     reviewer.

8. **Write `features.json`** with `Write`. Replace the `example` entry. Give
   every criterion not checked by a person at least one feature:
   - an `id` and a `description`;
   - a `check` command that exits 0 only when the criterion holds;
   - the criterion numbers in `criteria`.

   Use `dependsOn` only when one feature cannot pass before another does.
   Order the features so that following `dependsOn` builds the parts in the
   order the Architecture suggests. Check the file is valid JSON by reading
   it back with `Read`.

9. **Write the tests the checks run, then confirm each check fails for the
   right reason.** Put the tests where the repository keeps its tests, in
   its test framework, using the names the Interfaces part fixes. Run every
   `check` with `Bash` and read the output.
   - A right failure says the behaviour is missing: an assertion fails, an
     expected value is absent, a route answers 404.
   - A wrong failure is a typo, a syntax error, an import of a file that
     does not exist yet, a command not found, or a test the runner never
     found.

   Fix wrong failures until each check fails only because the behaviour is
   not built.

10. **Run the first-reader check** (full and standard). Start the
    `devloop:spec-reader` agent with the `Agent` tool, giving it only the
    spec folder's path: it has not seen this conversation, and that is the
    point. It answers with a ranked list of the places it would have to
    guess. Sort each guess:
    - **the repository answers it:** write the answer into the spec;
    - **a sensible engineer could settle it** without changing what gets
      built: settle it, and mark it where it lands as
      `[ASSUMED medium: …]` or `[ASSUMED low: …]`;
    - **only the person can answer it:** collect these.

    Put the person's questions in one `AskUserQuestion` round, most
    important first, and write the answers in. Then replace the
    first-reader line under Notes for the reviewer with what it asked and
    how each guess was settled, for example
    `- First-reader check: 6 guesses; 3 answered from the code, 2 settled as assumptions, 1 answered by the person (criterion 4)`.
    If it reports more than ten high-impact guesses, the spec is not ready:
    go back to step 5. For a lite spec, write
    `- First-reader check: not run (lite).`

11. **Check the spec yourself before you hand it over.** Use `Grep` on the
    spec folder for `NEEDS CLARIFICATION`, for the template's placeholder
    lines and for `First-reader check: (`, and confirm each of these:
    - every section is filled (lite: Context, Constraints, Risks and Design
      may be one line);
    - every criterion is binary, and the count is within the size's range;
    - every criterion is covered by a feature or marked
      `(checked by a person)`;
    - every check was run in step 9 and fails for the right reason;
    - every mermaid diagram opens with its kind (`flowchart`,
      `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, …) and is closed.
      If the session can draw mermaid (a preview, an artifact, a mermaid
      command), draw each one once to be sure;
    - the names in the diagrams, the Interfaces and the tests agree;
    - every `## Stack` row links its sources and gives the date checked, its
      do's and don'ts are written, and each weak choice the person kept is
      under Risks and assumptions;
    - no `[NEEDS CLARIFICATION: …]` marker is left, unless the person chose
      to leave it for now (approval stays refused while one remains).

12. **Hand the spec to the person.** Show the result of step 11 in a few
    lines:
    - the kind and size;
    - the number of criteria and features;
    - the diagrams drawn;
    - the criteria checked by a person;
    - every `[ASSUMED high: …]` guess, word for word;
    - any question still open.

    Then stop. The person is asked in a dialog whether to approve;
    `/devloop approve` does the same by hand. Building starts only after the
    person approves.

## Error recovery

| What happens | What to do |
| - | - |
| `devloop_status` shows no spec phase | No spec is open. Call the `devloop_mode` tool with mode "spec" and a reason that starts with a short name and a colon; the person is asked in a dialog whether to open it. If they decline, or the tool says to suggest the command, ask them to run `/devloop spec <name>`, and wait. Only the person opens the phase. |
| An edit is refused with `spec-first` | The file is neither in the spec folder nor a test file. Put test helpers under the test folder; leave other changes to the build, and note them under Context. |
| A check passes before anything is built | The check does not test the new behaviour (it is vacuous). Make the test assert what the criterion says, run it again, and confirm it fails. |
| A check fails for the wrong reason | Read the output. Fix the typo, the path or the command in the test or the check, not by building the feature. Run it again and confirm the failure names the missing behaviour. |
| The person does not know an answer | If it changes what gets built, write `[NEEDS CLARIFICATION: <the question>]`, offer to record it with `devloop_question` so it is not lost, and go on. If you can sensibly propose one, propose it and mark it `[ASSUMED high: …]` until they confirm. |
| Approval refuses a Design part | A full spec needs every part: fill it, or write `None: <why>` where the part truly does not apply (Approaches, Architecture and Behaviour always apply). |
| Approval refuses a diagram | Its first line must name its kind, and the block must be closed by a fence line. Fix that, then draw it once if the session can. |
| The first-reader agent is not available | Read the spec yourself as someone who has not seen the conversation, list your guesses in the same ranked shape, sort them as step 10 says, and write `First-reader check: read by the writer, agent unavailable` with the counts. |
| No earlier specs exist | Write `Related specs: none`, say so in one line, and rely on step 3. |
| No test framework is set up | Tell the person. Either they set one up as its own small change first, or the checks use plain commands that need none (a script under the test folder that exits 1 while the behaviour is missing). Do not add a framework in the spec phase. |
| The person wants to start building | Explain that the spec and tests are locked only at approval. Once the spec is finished, the person is asked in a dialog whether to approve; `/devloop approve` does the same by hand. Building starts only after the person approves. |
