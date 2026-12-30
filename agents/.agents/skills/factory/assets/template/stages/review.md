# Review

Review `git diff <base commit>...HEAD` in the worktree, using the base commit
given below. Read enough of the surrounding code to judge it.

Check that it does what the spec says and nothing else, that it is correct on
edge cases and failures, that access checks and untrusted input are handled,
that tests would catch a regression, and that it can be rolled back.

For each finding give the file and line, a concrete case where it goes wrong,
and a severity: **blocking** (wrong, unsafe, or misses the spec) or **note**.
Leave out style preferences the repository does not enforce.

On a later round, first confirm that each earlier finding is fixed.

Use `changes_requested` if anything is blocking, otherwise `pass`.
