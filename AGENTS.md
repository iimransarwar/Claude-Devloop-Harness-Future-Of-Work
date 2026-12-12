# Agent notes

Keep this file under 200 lines. It holds only what cannot be worked out from
the code: delete a line the day the code makes it obvious.

## Checks
The verify commands live in devloop.json; run them before you say work is done.

## Things the code will not tell you
- (a place where the code is misleading, a decision made outside the repository)
- Never `git reset --hard`, `rm -rf` or other destructive commands from the
  agent shell, and don't run hook scripts against real state. To keep a
  release point, create the branch and stop; ask the person before moving
  HEAD or the working tree.

## Corrected twice
- (anything a person has had to correct twice goes here, one line each)
- Run a verify command from devloop.json (e.g. `claude plugin test .`) whole:
  no `| tail`, `| head`, `| grep` or `2>&1 | tail`, and don't chain
  `git status`/`git diff --stat | tail` after it on one line. If the output
  is long, read the saved output file the refusal names.

## Where to look
- specs/        one folder per change with a spec: SPEC.md and features.json
- REVIEW.md     what the reviewer is told to look for

## Starting cold
The harness keeps the handoff: the agent writes it with the devloop_handoff
tool, and a fresh session's first prompt is briefed from it. A person reads it
with /devloop handoff show.
