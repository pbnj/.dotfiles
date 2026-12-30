# Setting up a factory

The goal is a `.factory/` that fits this project. Look first, then ask only what
the repository can't tell you.

## 1. Look

If `.factory/factory.yaml` exists, don't start over: run `factory doctor`, ask
what the user wants to change, and use `format.md`.

Otherwise find out:

- setup, test, lint and run commands (README, agent instructions, CI config,
  task runner, package manifest)
- the default branch, the merge methods the repository allows, whether reviews
  and checks are required, and whether other people review PRs here
- how it deploys (CI workflows, Argo CD, Terraform, a package release), or that
  it doesn't
- where its health shows: endpoints, dashboards, monitors
- the ticket tracker, from branch names, commits and PR titles

## 2. Ask

Ask in one or two rounds with the question tool. Lead with what you found, and
make the default the first option. Skip anything already settled.

1. **Workflow.** Default: spec → implement → review → verify → PR → babysit →
   merge → verify deploy. Which stages should be added or dropped?
2. **Gates.** Default: only the spec needs `/factory approve`. Alternatives: no
   gates before the PR, or an extra gate before the PR opens.
3. **Merge approval.** Default: a person approves the PR on GitHub, then the
   factory merges. GitHub doesn't let authors approve their own PRs, so if
   nobody else reviews here, recommend a `merge_approval` gate. The user may
   also want the factory to stop at a green PR and never merge.
4. **Deployment and health.** Propose concrete checks from what you found and
   ask how long to watch. If nothing deploys, drop the stage.
5. **Workers.** Only if the user wants specialists (security, migrations, docs)
   or different models for some workers.
6. **Automations.** Any recurring work to define now? They are started by hand
   with `/factory run <name>`. Nothing runs on a schedule yet, so say so.

## 3. Build

1. Run `factory init`. It copies the standard template and fills in the
   repository.
2. Edit the files to match the answers, using the recipes in `format.md`. Set
   `x-factory.commands` to commands you have checked exist. Add
   `integrations: [{ type: linear }]` or `jira` if there is a tracker.
3. Replace every `TODO(init)` in `stages/verify_deploy.md` with real checks, or
   remove the stage. Try each check now if it is read-only.
4. Add project knowledge that isn't written down elsewhere to the relevant
   worker or stage file. Don't repeat the repository's agent instructions.
5. Run `factory doctor` until `ok` is true, and deal with its warnings.

## 4. Hand over

Show the final flow on one line with gates marked, name the files worth reading,
and give one example command to try. Definitions are meant to be committed; jobs
and worktrees are already ignored. Don't commit unless the user asks. Mention
that workers get their own checkout, so files that aren't in git, such as
`.env`, won't be there unless the setup command creates them.
