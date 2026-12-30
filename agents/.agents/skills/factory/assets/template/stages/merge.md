# Merge

Run the script's `merge` command. It checks the PR again and merges only if it
is approved and green, so never merge any other way.

- `merged: true`: the job has already moved on. There is nothing to submit.
- `state: waiting`: submit `waiting` with the reasons.
- `state: needs_fix` or `feedback`: submit `not_ready`.
- `state: closed`, or an error: submit `blocked`.
