# Evals

A small regression suite for the harness itself: the instruction files, the
rules in devloop.json, the skills. Each file in evals/tasks/ is one task:

    {
      "prompt": "what to ask the agent",
      "check": "a command that exits 0 only on success",
      "setup": "optional: a command run in the fresh worktree first",
      "solution": "optional: a patch (unified diff) or command that makes the check pass",
      "nearMiss": "optional: a patch or command that comes close and must still fail",
      "expect": { "mustUse": ["Read"], "mustNotUse": ["Write"], "order": ["Grep", "Edit"],
                  "maxToolCalls": 30, "noRefusal": true },
      "tags": ["quick"]
    }

A task counts only once it is valid (/devloop eval validate; a run validates
new and changed tasks first): its check fails on the untouched worktree,
passes after "solution", fails again after a reset, and fails on "nearMiss".
"expect" asserts on what the agent did, from the tool calls the harness saw:
"noRefusal": true is a negative task (the right outcome is that no guard
fired); "refusal": "<rule>" says which guard must fire.

/devloop eval runs each valid task "evalTrials" times with a fresh agent in a
throwaway worktree (or a fresh clone, "evalIsolation": "clone"); a task
passes only if every trial passes. /devloop eval quick runs the tasks tagged
"quick" (or a fixed few). /devloop eval --without <rule | file | skill> runs
the baseline twice and then without it: a difference inside the gap between
the two baselines is "no measurable effect", which is what /devloop prune
needs before deleting anything.

## Composing the suite

- A few golden cases with a fixed input and an exact expected output.
- Mostly real prompts taken from failures (/devloop eval adopt scaffolds a
  candidate under evals/candidates/ from an escaped defect, a review loop that
  ended failed, or a change closed with the gate open), graded on the outcome
  (the check) and the trajectory ("expect").
- A few judged by a person, kept out of the automatic run.
- A healthy suite passes most tasks, not all: a task that passes (or fails)
  every trial across several runs is flagged as outside the useful band. Make
  it harder, or retire it.

Run the suite after changing an instruction file, a rule or a hook, and after
every model upgrade, before deleting anything.
