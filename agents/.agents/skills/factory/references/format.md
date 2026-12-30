# .factory/ format

```text
.factory/
├── factory.yaml                   settings and workflow      committed
├── stages/<name>.md               what to do in each stage   committed
├── workers/<name>/worker.md       who does it                committed
├── automations/<name>/automation.md  saved jobs              committed
├── jobs/<id>/                     state, request, briefs, results   ignored
├── worktrees/<id>/                one checkout per job              ignored
└── dashboard/                     page made by `factory visualize`  ignored
```

The committed files follow Open Factory Spec v0.2.0 and are validated against
its schemas by `factory doctor`. Our additions sit under `x-factory`. Not
supported: nested stages, `extends`, imports, runners, webhooks, scorers and
benchmarks. `secrets`, `mcpServers`, `networkPolicy` and `hooks` pass validation
but are **not enforced**: subagents have the same access as the session. Tell
the user if they rely on one.

## Settings: `x-factory` in factory.yaml

| Field                 | Default         | Meaning                                                                                         |
| --------------------- | --------------- | ----------------------------------------------------------------------------------------------- |
| `baseBranch`          | detected        | Branch that jobs start from and PRs target                                                      |
| `branchPrefix`        | `factory/`      | Prefix for job branches                                                                         |
| `maxRework`           | 3               | Times each stage may send work back before the job is blocked. A decision by the user resets it |
| `commands`            | `{}`            | Name → command, shown to every worker                                                           |
| `merge.method`        | `squash`        | `squash`, `merge` or `rebase`                                                                   |
| `merge.approval`      | `github_review` | Or `gate`, which needs a `merge_approval` gate                                                  |
| `merge.ignoreChecks`  | `[]`            | Check names that may fail or stay pending                                                       |
| `merge.allowNoChecks` | `false`         | Allow merging when the PR reports no checks                                                     |

## Stages: `x-factory` on a stage

| Field              | Meaning                                                               |
| ------------------ | --------------------------------------------------------------------- |
| `commits: true`    | Must end with at least one new commit and nothing uncommitted         |
| `readOnly: true`   | Must leave tracked files and the current commit unchanged             |
| `requires: [a, b]` | Those stages must have passed on the current commit                   |
| `action: open_pr`  | Must submit `--pr`, and the PR must match the job's branch and commit |
| `action: merge`    | Only `factory merge` can report `merged`                              |

## Transitions and gates

Each entry in `to` lists the events that trigger it. An event is a worker's
verdict (`pass`) or a gate decision (`spec_approval.approve`).

```yaml
to:
  - stage: implement
    when: At least one finding must be fixed. # for people and agents
    x-factory:
      events: [changes_requested] # what the script follows
      rework: true # counts toward maxRework
      freshBranch: true # after a merge: new branch, new PR
```

`to: <stage>` alone means the single verdict `done`. `blocked` and `waiting` are
always available, so don't define them.

A gate opens on a verdict and offers choices. Every choice needs a transition,
and `reject` always carries a message. The default choices are `approve` and
`reject`.

```yaml
gates:
  pr_approval:
    prompt: OK to push this and open a PR?
    outputs: "'approve' or 'reject' with what to change."
    x-factory:
      opensOn: [pass]
      choices: [approve, reject]
```

An approval covers the exact result file and commit that were shown. If either
changes, the script refuses it and the user has to be asked again.

## Recipes

**Gate before the PR.** Add the `pr_approval` gate above to `verify`. Replace
its `pass` transition with `pr_approval.approve` → `pr`, and add
`pr_approval.reject` → `implement`.

**Approve merges here instead of on GitHub.** Set `merge.approval: gate`. On
`babysit`, add a `merge_approval` gate with `opensOn: [ready]`. Replace its
`ready` transition with `merge_approval.approve` → `merge`, and add
`merge_approval.reject` → `implement`. A new commit always needs a new approval.

**Stop at a green PR.** Remove `merge`, `verify_deploy` and `revert`, and point
`babysit`'s `ready` at `end`. With `github_review`, `ready` still waits for a
person's approval.

**No deployment.** Remove `verify_deploy` and `revert`, delete their stage
files, and point `merge`'s `merged` at `end`.

**Skip the spec gate for small changes.** Add a `ready_small` verdict to `spec`
with a direct transition to `implement`, and define "small" in `stages/spec.md`
by what the change may touch, not by how confident the planner feels.

**Add a specialist.** Create `workers/security/worker.md` (`workerRole: custom`)
and a `security_review` stage with `readOnly: true` between `review` and
`verify`. Add it to `requires` on `pr`.

**Different model for a worker.** In its frontmatter:
`harness: { model: claude-sonnet-5-6 }`.

## Automations

The body is the request. `triggers` is required by the spec, but nothing fires
on its own yet; `/factory run <name>` starts it by hand. Cron times are UTC. Set
`stage` to start somewhere other than the beginning.

```markdown
---
displayName: Weekly dependency updates
triggers:
  - provider: schedule
    event: cron_fired
    schedule: { cron: "0 15 * * 1" }
---

Update dependencies with available patch and minor releases. Skip majors and
list them in the spec.
```
