---
name: swarm
description:
  "Fan out N parallel workers, drain them, and return one report. Use for
  /swarm, 'swarm this', or parallel coverage, races, gauntlets, and exploration."
disable-model-invocation: true
---

# Swarm

## Start

Before launching anything, open a task list with one entry per phase, in your
harness's todo tool if it has one, otherwise in your reply.

1. Frame
2. Fan out
3. Aggregate
4. Report

## Phase A: Frame

1. State the done predicate and the artifact or report the swarm must return.
2. Choose the shape. Partition into slices, race N workers on identical briefs,
   or mix both. For a race or mixed shape, declare `first pass`, `rank all`, or
   `best-of` before spawning.
3. Pick the worker model. Workers inherit your model unless the job is clearly
   lighter or heavier: a small, fast model for mechanical search and extraction,
   a mid-size model for most reading and review, your strongest model for hard
   reasoning. Use the model names your harness's subagent tool accepts. For a
   model race, name each arm's model up front.
4. Give each worker its own writable output when it writes. When workers verify
   or measure commits, each brief names the exact SHAs. A measurement brief also
   names the method (sample count, what one sample is, order). The worker
   records both in its result.

## Phase B: Fan out

Spawn all N workers at once, as parallel subagents with full tools and the step
3 model. Give each worker that edits files its own git worktree, so no two
workers share a tree: use the subagent tool's worktree option if it has one,
otherwise create one per worker with `git worktree add` and tell the worker to
work there. If your harness can't run subagents in parallel, run them one after
another and say so.

When a worker must start from another branch or commit, its brief names it and
tells the worker to check it out first.

Every brief stands alone. Include the goal, scope, exact slice or race arm, how
to verify, and what to report. Reports use `PASS`, `ISSUES`, or `BLOCKED` with
evidence. A worker that can prove a defect reports `ISSUES` and lists every
issue it can prove, not only the first.

If a worker drops out, proceed with N-1 and note it.

## Phase C: Aggregate

Read the terminal results. Drop a result that does not record the SHAs and
method its brief names, and respawn that worker once. After a second miss,
record a gap. A gap does not count as a pass. For coverage, every required slice
needs a result. For a race, apply the selection rule declared up front. Use
first pass, rank all, or best-of. Do not paste raw worker dumps.

## Phase D: Report

Return one consolidated in-chat report with a result table, issue one-liners,
gaps or dropouts, and the race rule when used.
