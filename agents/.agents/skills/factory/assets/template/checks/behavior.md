# Behavior

Take the acceptance criteria from the approved spec one at a time. For each, run
the real thing (the command, endpoint, page or job) and record what you did and
what happened. Passing unit tests support a criterion but do not replace using
the change. Then run the full test suite.

If something can't be exercised here, say so and describe the closest check you
could do. Do not report it as working.

If this is a revert, the criterion is that the behavior from before the merge is
back, not the spec's acceptance criteria.

A criterion that fails or was not demonstrated is blocking. If the environment
itself stops you, use `blocked`.
