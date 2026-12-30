# Security

Take each way data or a caller enters through the diff and follow it to what it
can reach. Look for missing or wrong authentication and authorization, one user
or tenant reaching another's data, injection into queries, commands, paths or
HTML, requests to addresses an attacker picks, secrets in code or logs, unsafe
defaults, and new dependencies you can't account for.

A blocking finding names who can do what that they shouldn't, and how. Say what
you traced and found safe, and what you couldn't trace. Test only what runs
here, never a shared or production system.

If this is a revert, check that no security fix outside this job is undone with
it.
