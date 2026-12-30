# Setting up a factory

The goal is a `.factory/` that works the way this user and this team work. The
repository shows how the code is built. Only the user can tell you what it is
for, what they care about and what they would never want an agent to do. So look
first, then interview.

If `.factory/factory.yaml` exists, don't start over. Run `factory doctor`, ask
what the user wants to change, redo only that part of the interview, and use
`format.md`.

## 1. Look

Find out what you can without asking:

- what the project does and who uses it
- setup, test, lint and run commands (README, agent instructions, CI config,
  task runner, package manifest)
- conventions in use: commit messages, branch names, PR size and template, how
  tests are laid out, what reviewers comment on in recent merged PRs
- the default branch, allowed merge methods, required reviews and checks, and
  whether other people review PRs here
- how it deploys (CI workflows, Argo CD, Terraform, a package release), or that
  it doesn't
- where its health shows: endpoints, dashboards, monitors
- the ticket tracker, from branch names, commits and PR titles
- which other coding agents are installed (`pi`, `codex`, `gemini`, `opencode`)

Then tell the user in a few lines what you found, so they can correct it before
you build on it. Say what is a guess.

## 2. Interview

This is a conversation, not a form.

- Say at the start what you will cover, and that "use your judgment for the
  rest" ends it at any point.
- Ask open questions in plain chat, one at a time, and wait for the answer. Use
  the question tool only for real choices, such as the ones under "How it should
  run", with your recommendation first.
- Bring what you found: "Your last ten PRs are all under 300 lines. Is that a
  rule?" is better than "How big should PRs be?"
- Follow up when an answer is vague, surprising or conflicts with the
  repository. "Good tests" means nothing until you know what a bad one looked
  like. Ask for a recent example.
- Skip what is already settled, and stop when the answers no longer change what
  you would build. Eight to twelve questions is typical; a small personal
  project needs fewer.

### Goals

- What is this project for, who depends on it, and what happens to them when it
  breaks?
- What do they want from a factory: speed, fewer interruptions, better quality,
  clearing a backlog? If two of these conflict, which one wins?
- What kinds of work will they give it first? Ask for two or three real examples
  or tickets. What should it not be given?
- What would make them say, a month from now, that it was worth it? What would
  make them switch it off?

### Quality and conventions

- What does a change they are proud of look like here? What about one they had
  to send back? Ask to see a PR of each.
- Which conventions matter but aren't written down: naming, structure, error
  handling, dependencies, comments, commits?
- What has to be tested, and how do they convince themselves that something
  works?
- What do reviewers here always catch? What do agents usually get wrong?

### Limits

- What must never be touched, or only with their say-so: data migrations, auth,
  billing, public APIs, infrastructure, certain directories?
- Which decisions do they want to make themselves, and which are only noise?
- Are there secrets, customer data or compliance rules a worker could run into?

### The team

- Who else works here, and what do they expect to see before, in and after a PR?
- Who may approve what? Where do people want to hear about it?

### How it should run

Use the question tool here, with a recommendation based on the answers so far.

1. **Workflow.** Default: spec → build → review → ship. Should any stage be
   added or dropped?
2. **How far `ship` goes.** This sets `x-factory.ship.until`. Explain what the
   user still does by hand at each level:
   - `pr`: open the PR and stop
   - `green`: also fix failing checks and review comments until it is ready to
     merge; a person merges
   - `merge`: also merge it once it is approved and green
   - `deploy`: also confirm that it is live and healthy, and offer to revert or
     fix forward if it isn't

   Recommend less for a first factory, or where a mistake is expensive. It is
   easy to raise later, and one job can differ: "/factory ABC-123, but stop at
   the PR".

3. **Merge approval**, only for `merge` and `deploy`. Default: a person approves
   on GitHub. GitHub doesn't let authors approve their own PRs, so if nobody
   else reviews here, recommend a `merge_approval` gate.
4. **Deployment and health**, only for `deploy`. Propose concrete checks from
   what you found, and ask how long to watch and what "unhealthy" means here.
5. **Gates.** Default: only the spec needs approval. Base any others on what
   they said under Limits.
6. **What `review` checks.** Ask with a multiple-choice question that allows
   several answers:
   - Behavior: run the change and prove that it does what the spec promised.
     Recommend it always; the others only read the code.
   - Quality: correctness, tests, readability, the conventions above
   - UI/UX: use the interface; look at states, accessibility, consistency
   - Security: auth, injection, secrets, data exposure

   The tool adds "Other" itself; use it for things like performance, migrations
   or docs. Recommend what fits what they told you, and don't add checks nobody
   asked for: each one costs time and money on every round. Then ask what each
   chosen check should look for in this project.

7. **Who does the work.** Which agent and model should run each stage and each
   check? Every check runs on its own, at the same time as the others, and
   doesn't see their results. Workers are subagents of this session by default
   and can also run in another coding agent. Offer the ones that are installed.
   For example:
   - quality: Claude Sonnet
   - security: Claude Opus and Amazon Ergo in pi, both. Two different models
     catch different mistakes; if either finds a blocking problem, the change
     goes back.

   For pi, take exact model names from `pi --list-models <search>`; never guess
   one.

8. **Automations.** Any recurring work to define now? They are started by hand
   with `/factory run <name>`. Nothing runs on a schedule yet, so say so.

### Play it back

Before writing anything, summarize what you understood: goals, conventions, hard
limits, the flow on one line with its gates, how far `ship` goes, and who does
each stage and check. List what you assumed where they didn't say. Ask what is
wrong or missing, and fix it until they agree.

## 3. Build

1. Run `factory init`. It copies the standard template and fills in the
   repository.
2. Write `.factory/project.md` from the interview. Every worker reads it in
   every stage, so keep it under a page: only what changes how someone would do
   the work. Use the user's own words for goals and limits, and write
   conventions as things a reviewer could check. Link to documents instead of
   copying them, and don't repeat the repository's agent instructions. It is
   committed, so leave out anything private: secrets, names of customers, and
   remarks about people.
3. Edit the other files to match the answers, using the recipes in `format.md`.
   Set `x-factory.commands` to commands you have checked exist. Add
   `integrations: [{ type: linear }]` or `jira` if there is a tracker.
4. Put guidance for a single stage in that stage's file: what each check should
   look for goes in `checks/<name>.md`, and what applies to all of them in
   `stages/review.md`.
5. A limit in `project.md` is an instruction, not a lock. If the user needs one
   enforced, use a gate, and tell them which limits nothing enforces.
6. For `deploy`, replace every `TODO(init)` in `stages/ship.md` with real
   checks. Try each one now if it is read-only.
7. For each worker in another coding agent, offer to send it a one-line prompt
   to prove that the model and login work. It may cost a little.
8. Run `factory doctor` until `ok` is true, and deal with its warnings.

## 4. Hand over

Show the final flow on one line with gates marked and where `ship` stops. Ask
the user to read `project.md`, since every worker acts on it. Give one example
command to try, using a real piece of work they mentioned.

Definitions are meant to be committed; jobs and worktrees are already ignored.
Don't commit unless the user asks. Mention that workers get their own checkout,
so files that aren't in git, such as `.env`, won't be there unless the setup
command creates them.
