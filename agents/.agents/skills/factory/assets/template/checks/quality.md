# Quality

Read the diff. Check that it does what the spec says and nothing else, that it
is correct on edge cases and failures, that access checks and untrusted input
are handled, that tests would catch a regression, and that it can be rolled
back.

Then check that the next person can live with it: it follows the patterns around
it, and adds no duplication or abstraction the change doesn't need. Those are
notes unless they will cause a bug.
