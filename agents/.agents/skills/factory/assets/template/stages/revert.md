# Revert

Revert the merge commit listed under "Already merged" (the latest one) with
`git revert`. Add `-m 1` if it is a true merge commit. Resolve conflicts so that
only this job's change is undone, run the listed checks, and commit.

In your result, name anything a revert does not undo, such as a migration that
already ran, data already written, or messages already sent.

For this change, "correct" means the behavior from before the merge is back.
State that at the top of your result so the reviewer and verifier judge it that
way instead of against the original spec.
