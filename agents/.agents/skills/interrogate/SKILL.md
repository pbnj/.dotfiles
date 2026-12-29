---
name: interrogate
description:
  'Use for "interrogate", "adversarial review", "multi-model review", "challenge
  this", "stress test this code", "find blind spots", or "tear this apart".
  Adversaries try to break a change or design, and only findings proven by a run
  survive.'
disable-model-invocation: true
---

# Interrogate

Adversaries try to break a change or a design. A finding survives only when a
run proves it. Report the findings. Do not apply fixes.

## Frame

The scope is what the user names. Otherwise it is the branch diff from its merge
base with the base branch, through the working tree. Restate the intent in your
own words, in one or two sentences, from the user's message, the commits, and
the PR description. Ask the user when the intent is unclear.

## Fan out

Spawn three adversaries as parallel subagents, each with full tools and its own
git worktree (the subagent tool's worktree option, or `git worktree add`). Mix
models so they catch different bugs, for example your strongest model, a
mid-size model, and one from another model family when your harness offers one.
When the scope has uncommitted changes, save them with
`git diff HEAD > /tmp/interrogate.patch` and tell each adversary to `git apply`
it first. Give each adversary the scope, the intent, and this brief:

> Break this change. Prove each finding with a run against the real code, such
> as a failing test, a repro script, or command output that shows the wrong
> behavior. For a design or plan, run a prototype or probe the current tree.
> Keep repros in your own worktree. Report each finding with a title, the exact
> command, the output it printed, and the output the intent requires. Leave out
> anything you did not run. That covers style, naming, structure, and risks that
> need a future change to matter. No findings is a valid result.

## Verify

Verify each finding yourself by rerunning its command against the scope. Keep a
finding when the output shows the failure and the failure breaks the intent.
Drop the rest. Merge findings that share a root cause.

Adversaries find different failures, so the verdict keeps every verified
finding, not one adversary's list. Remove the adversaries' worktrees when you
are done.

## Output

- **Intent**: the restatement.
- **Findings**: for each verified finding, the command, its output, how it
  breaks the intent, and the adversaries that found it. Say "no verified
  findings" when none survive.
- **Dropped**: for each adversary, the count of dropped findings and why.
