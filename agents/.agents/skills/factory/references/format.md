# .factory/ format

```text
.factory/
├── factory.yaml                   settings and workflow      committed
├── project.md                     goals and conventions      committed
├── stages/<name>.md               what to do in each stage   committed
├── checks/<name>.md               what each check looks for  committed
├── workers/<name>/worker.md       who does it                committed
├── automations/<name>/automation.md  saved jobs              committed
├── jobs/<id>/                     state, request, briefs, results   ignored
├── worktrees/<id>/                one checkout per job              ignored
└── dashboard/                     server.json and server.log        ignored
```

The committed files follow Open Factory Spec v0.2.0 and are validated against
its schemas by `factory doctor`. Our additions sit under `x-factory`. Not
supported: nested stages, `extends`, imports, runners, webhooks, scorers and
benchmarks. `secrets`, `mcpServers`, `networkPolicy` and `hooks` pass validation
but are **not enforced**: subagents have the same access as the session. Tell
the user if they rely on one.

`project.md` is optional. Its text goes into every brief under "About this
project".

## Settings: `x-factory` in factory.yaml

| Field                 | Default         | Meaning                                                                                         |
| --------------------- | --------------- | ----------------------------------------------------------------------------------------------- |
| `baseBranch`          | detected        | Branch that jobs start from and PRs target                                                      |
| `branchPrefix`        | `factory/`      | Prefix for job branches                                                                         |
| `maxRework`           | 3               | Times each stage may send work back before the job is blocked. A decision by the user resets it |
| `commands`            | `{}`            | Name → command, shown to every worker                                                           |
| `ship.until`          | `deploy`        | How far a job goes: `pr`, `green`, `merge` or `deploy` (below)                                  |
| `merge.method`        | `squash`        | `squash`, `merge` or `rebase`                                                                   |
| `merge.approval`      | `github_review` | Or `gate`, which needs a `merge_approval` gate                                                  |
| `merge.ignoreChecks`  | `[]`            | Check names that may fail or stay pending                                                       |
| `merge.allowNoChecks` | `false`         | Allow merging when the PR reports no checks                                                     |
| `harnesses`           | `{}`            | Commands for other coding agents; see [Workers and harnesses](#workers-and-harnesses)           |

## Stages: `x-factory` on a stage

| Field              | Meaning                                                             |
| ------------------ | ------------------------------------------------------------------- |
| `commits: true`    | Must end with at least one new commit and nothing uncommitted       |
| `readOnly: true`   | Must leave tracked files and the current commit unchanged           |
| `requires: [a, b]` | Those stages must have passed on the current commit                 |
| `action: ship`     | The PR, merge and deployment stage. See below                       |
| `checks`           | Several workers judge the stage side by side. See [Checks](#checks) |

## Checks

A stage with `checks` is not worked by one agent. Each check gets its own
context, brief, result file and verdict, all on the same commit, and the script
combines them: any `changes_requested` wins, then any `blocked` stops the job,
else `pass`. The combined `<step>.md`, problems first, is what later stages
read.

```yaml
review:
  worker: reviewer # persona and default harness for its checks
  prompt: { file: stages/review.md } # what applies to every check
  x-factory:
    readOnly: true
    checks:
      behavior: { prompt: { file: checks/behavior.md }, worker: verifier }
      quality: { prompt: { file: checks/quality.md } }
      security:
        prompt: { file: checks/security.md }
        by: # each entry is a separate run, here from two models
          - { type: claude-code, model: opus }
          - { type: pi, model: amazon-bedrock/us.amazon.ergo-1.0 }
```

| Field    | Default            | Meaning                                                 |
| -------- | ------------------ | ------------------------------------------------------- |
| `prompt` | required           | `{ file: ... }` with what this check looks for          |
| `worker` | the stage's worker | Whose persona and harness it uses; never the foreman    |
| `by`     | the worker's own   | List of `{ type, model, reasoningLevel }`, one run each |

The template runs `behavior` and `quality`. `checks/security.md` and
`checks/ui.md` are there to list when a project needs them. A check's name uses
lowercase letters, digits, `-` and `_`. Its run id is the name, or with several
runs `<name>-<type>`, numbered if two share a type (`security-pi-1`).

The stage must be `readOnly: true` and handle both `pass` and
`changes_requested`. The list of runs is fixed when the job enters the stage,
and every visit runs all of them again, since a pass only counts for one commit.
A run never sees the others' results from the same visit.

All checks share the job's worktree and run at once. None may edit tracked
files, and one that starts a server must pick a free port.

## Shipping

The stage with `action: ship` takes a job from a reviewed commit to the level it
ships until. `factory new --ship <level>` sets it for one job. The job keeps its
level, so editing `ship.until` doesn't change open jobs.

| Level    | The job is done when       | `shipped` is refused unless               |
| -------- | -------------------------- | ----------------------------------------- |
| `pr`     | the PR is open             | the PR is recorded and at this commit     |
| `green`  | it is ready to merge       | the PR is ready at this commit, or merged |
| `merge`  | the PR is merged           | `factory merge` recorded the merge        |
| `deploy` | it is deployed and healthy | `factory merge` recorded the merge        |

`factory pr` records the PR, and checks `requires` against its commit.
`factory merge` is refused below `merge`. The verdict `merged` doesn't exist:
only the script records a merge. `needs_fix` sends work back before a merge,
`unhealthy` is for after one, and only `shipped` or a decision of yours can end
the job. The stage's text is `stages/ship.md`; its deployment sections matter
only when `ship.until` is `deploy`.

## Transitions and gates

Each entry in `to` lists the events that trigger it. An event is a worker's
verdict (`pass`) or a gate decision (`spec_approval.approve`).

```yaml
to:
  - stage: build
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

## Workers and harnesses

A worker's `harness: { type, model, reasoningLevel }`, in its frontmatter or in
`workerDefaults`, says which coding agent runs it. Model names and reasoning
levels are that harness's own, so a worker with a different `type` from
`workerDefaults` doesn't inherit its model or level. The foreman is the session
itself and must be `claude-code`.

| `type`        | Runs as                                                 |
| ------------- | ------------------------------------------------------- |
| `claude-code` | A subagent of the session (the default)                 |
| `pi`          | `pi`, started by `factory work`; built in               |
| anything else | The command in `x-factory.harnesses`, by `factory work` |

For example, to have Amazon Ergo on pi build, in `workers/builder/worker.md`:

```yaml
harness:
  type: pi
  model: amazon-bedrock/us.amazon.ergo-1.0 # see `pi --list-models`
  reasoningLevel: medium # pi's --thinking
```

Any other agent is a command in `factory.yaml`, with `harness: { type: codex }`
on the worker:

```yaml
x-factory:
  harnesses:
    codex:
      command: [codex, exec, --model, "{model}", "{prompt}"]
```

`command` is a list of arguments and must include `{prompt}`. `{prompt}`,
`{model}` (empty if the worker has none) and `{worktree}` are filled in one
argument at a time, never through a shell. Quote them in a `[...]` list, or YAML
reads the braces as a mapping. The command runs in the job's worktree, and
whatever it prints to stdout is its final message.

`factory work` logs to `jobs/<id>/<step>.<agent>.log`, gives up after an hour
(`--timeout`, in seconds) and kills everything the harness started. `-m`
continues a pi session; other agents start again with the brief and the message.
Token use comes from pi, and so does cost; where pi has no price,
`assets/prices.json` is used. Cost is unknown for custom commands, and for a
model neither has a price for.

These workers get your environment as it is, including credentials, and have the
same access as you do. Each agent's own permission settings are the only limit.
The command comes from the committed `factory.yaml`, so review changes to it as
you would `commands`.

## Recipes

**Gate before the PR.** Add the `pr_approval` gate above to `review`. Replace
its `pass` transition with `pr_approval.approve` → `ship`, and add
`pr_approval.reject` → `build`.

**Approve merges here instead of on GitHub.** Set `merge.approval: gate`. On
`ship`, add a `merge_approval` gate with `opensOn: [ready]`, and the transitions
`merge_approval.approve` → `ship` and `merge_approval.reject` → `build` with
`rework: true`. `ready` is accepted only for a recorded PR that is green. A new
commit always needs a new approval.

```yaml
ship:
  gates:
    merge_approval:
      prompt: Merge this PR?
      outputs: "'approve' or 'reject' with what to change."
      x-factory: { opensOn: [ready] }
    # remediation stays as it is
  to:
    - stage: ship
      when: The user approved the merge.
      x-factory: { events: [merge_approval.approve] }
    - stage: build
      when: The user rejected the merge.
      x-factory: { events: [merge_approval.reject], rework: true }
    # the other transitions stay as they are
```

**Stop at a green PR.** Set `ship.until: green`. With `github_review`, green
includes a person's approval.

**No deployment.** Set `ship.until: merge`.

**Skip the spec gate for small changes.** Add a `ready_small` verdict to `spec`
with a direct transition to `build`, and define "small" in `stages/spec.md` by
what the change may touch, not by how confident the planner feels.

**Add a specialist.** Add a check to `review`, with its prompt in `checks/`,
such as `security: { prompt: { file: checks/security.md } }`. Give it a `worker`
of its own if it needs a different persona.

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
