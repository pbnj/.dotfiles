# Verify

Take the acceptance criteria from the approved spec one at a time. For each, run
the real thing (the command, endpoint, page or job) and record what you did and
what happened. Passing unit tests support a criterion but do not replace using
the change. Then run the full test suite.

If something can't be exercised here, say so and describe the closest check you
could do. Do not report it as working.

Leave tracked files as you found them. Use `fail` if any criterion fails or was
not demonstrated, otherwise `pass`. If the environment itself stops you, use
`blocked`.
