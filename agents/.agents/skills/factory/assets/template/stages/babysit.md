# Babysit

Wait for the PR with the script's `pr-wait` command and act on its `state`:

- `ready`: submit `ready`.
- `needs_fix`: read the failing logs. If the failure is caused by the change or
  is a conflict, write what must be fixed and submit `needs_fix`. If it is
  clearly unrelated to the change, rerun it once and wait again.
- `feedback`: judge each comment on its merits. If any needs a code change, list
  them and submit `needs_fix`. Answer questions with a short reply on the PR,
  then wait again with `--ack`. If a comment changes what was agreed in the
  spec, submit `blocked` and ask the user.
- `waiting`: tell the user what it is waiting for and keep waiting.
- `merged`: submit `ready`; the merge stage records it.
- `closed`: submit `blocked`; someone closed the PR on purpose.

End every comment you post with `<!-- factory -->` so it isn't read back as
feedback.
