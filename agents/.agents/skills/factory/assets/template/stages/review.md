# Review

The change is `git diff <base commit>...HEAD` in the worktree, using the base
commit given below. Read enough of the surrounding code to judge it. Leave
tracked files as you found them: other checks are reading the same worktree, so
if you start a server, pick a free port.

For each finding give the file and line or the steps to see it, a concrete case
where it goes wrong, and a severity: **blocking** (wrong, unsafe, or misses the
spec) or **note**. Leave out style preferences the repository does not enforce.

If this is a revert, don't judge it against the spec: what counts is that the
behavior from before the merge is back, and that only this job's change is
undone.

On a later round, first confirm that each earlier finding in your subject is
fixed.

Use `changes_requested` if anything is blocking, otherwise `pass`.
