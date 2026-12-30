# Verify deployment

Confirm that the merge commit is running and healthy. These checks were chosen
for this project during `/factory init`.

## Is it deployed?

TODO(init): how to tell that the merge commit is live, and how long that takes.

## Is it healthy?

TODO(init): the commands, URLs or queries to check, and what a good result is.

## How long to watch

TODO(init): for example, 15 minutes after the rollout finishes.

## Deciding

Compare with the period before the deploy, so an old problem isn't blamed on
this change. Exercise the changed behavior itself if that is safe in production.

- `healthy`: it is deployed and every check passed for the whole watch period.
- `unhealthy`: a check got worse after the deploy, or the deploy failed. Give
  the evidence and recommend `revert` or `fix_forward`. Reverting is usually
  safer unless the change included something a revert can't undo.
- `waiting`: the rollout or watch period isn't over.
- `blocked`: you can't reach the checks. Never call it healthy without evidence.
