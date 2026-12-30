# Ship

Take the job's branch as far as the level in your brief, and stop when you reach
it, even though later sections follow:

| Level    | Stop when                                      |
| -------- | ---------------------------------------------- |
| `pr`     | the PR is open and recorded (section 1)        |
| `green`  | the PR is ready for a person to merge it (2)   |
| `merge`  | the PR is merged (3)                           |
| `deploy` | the change is deployed and healthy (section 4) |

Then write your result and submit `shipped`. The script checks that the level
was reached, so a refusal says what is still missing.

Your brief says what is already done. Carry on from there.

## 1. Open the PR

1. Push the job's branch to origin. Never force-push.
2. If the job has no open PR, create one against the base branch, ready for
   review. Use the repository's PR template if it has one. Say what changed and
   why, how it was verified, and the risks. Include the ticket key if there is
   one. If a PR is already open, update its description where it is out of date.
3. Record it with `factory pr <job> --pr <number>`. Run it again after pushing
   new commits.

## 2. Get it green

Wait for the PR with `factory pr-wait <job>` and act on its `state`:

- `ready`: go on. If `ready` is one of your verdicts, the level is `merge` or
  `deploy` and your brief doesn't say the merge was approved, submit `ready` to
  ask the user.
- `needs_fix`: read the failing logs. If the failure is caused by the change or
  is a conflict, write what must be fixed and submit `needs_fix`. If it is
  clearly unrelated to the change, rerun it once and wait again.
- `feedback`: judge each comment on its merits. If any needs a code change, list
  them and submit `needs_fix`. Answer questions with a short reply on the PR,
  then wait again with `--ack`. If a comment changes what was agreed in the
  spec, submit `blocked` and ask the user.
- `waiting`: tell the user what it is waiting for and keep waiting.
- `merged`: someone merged it. At `merge` or `deploy`, run `factory merge` to
  record it.
- `closed`: submit `blocked`; someone closed the PR on purpose.

End every comment you post with `<!-- factory -->` so it isn't read back as
feedback.

## 3. Merge

Run `factory merge <job>`. It checks the PR again and merges only if it is
approved and green, so never merge any other way.

- `merged: true`: the merge is recorded. Go on.
- `state: waiting`: submit `waiting` with the reasons.
- `state: needs_fix` or `feedback`: go back to section 2.
- `state: closed`, or an error: submit `blocked`.

## 4. Verify the deployment

Confirm that the merge commit is running and healthy. These checks were chosen
for this project during `/factory init`.

### Is it deployed?

TODO(init): how to tell that the merge commit is live, and how long that takes.

### Is it healthy?

TODO(init): the commands, URLs or queries to check, and what a good result is.

### How long to watch

TODO(init): for example, 15 minutes after the rollout finishes.

### Deciding

Compare with the period before the deploy, so an old problem isn't blamed on
this change. Exercise the changed behavior itself if that is safe in production.

- `shipped`: it is deployed and every check passed for the whole watch period.
- `unhealthy`: a check got worse after the deploy, or the deploy failed. Give
  the evidence and recommend `revert` or `fix_forward`. Reverting is usually
  safer unless the change included something a revert can't undo.
- `waiting`: the rollout or watch period isn't over.
- `blocked`: you can't reach the checks, or they were never filled in. Never
  call it healthy without evidence.
