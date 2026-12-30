# Build

Build the approved spec in the worktree.

1. Run the setup command if one is listed, and check that tests pass before you
   start.
2. Make the change with tests that fail without it.
3. Run the listed checks. Fix what you broke; report failures that were already
   there.
4. Commit everything on the job's branch, following the repository's commit
   conventions. Do not push.

If you were sent back, fix every point raised. If you think a point is wrong,
say why in your result instead of ignoring it. If the PR conflicts with the base
branch, merge the base branch in and resolve it here.

## Reverting

When your brief says `remediation.revert`, don't build the spec. Revert the
merge commit listed under "Already merged" (the latest one) with `git revert`.
Add `-m 1` if it is a true merge commit. Resolve conflicts so that only this
job's change is undone, run the listed checks, and commit.

In your result, name anything a revert does not undo, such as a migration that
already ran, data already written, or messages already sent.

For this change, "correct" means the behavior from before the merge is back.
State that at the top of your result so the reviewer judges it that way instead
of against the original spec.
