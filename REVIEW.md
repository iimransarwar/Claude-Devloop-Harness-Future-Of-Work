# Review instructions

The harness hands the reviewer this file as the base branch has it, so a
change cannot rewrite its own review. The building agent cannot edit it.

Report only what would make you block the merge:
- behaviour that does not meet the spec or its acceptance checks
- a bug, a missing error path, or a case the tests do not cover and should
- a test that was weakened, deleted or made to pass without the behaviour
- a security problem: unvalidated input, a secret in code, a wider permission
- a change outside what the spec asked for

Do not report style, naming or formatting. Open every file you cite and
confirm the problem is there before you write it down.
