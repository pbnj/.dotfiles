---
name: adversarial-review
description: >-
  Adversarial code review using cross-model approach. Spawns reviewers on a
  model from a different family than yours, through a headless agent CLI, to
  challenge work from distinct critical lenses. Produces a synthesized verdict
  with findings and lead judgment. Triggers: "adversarial review".
---

# Adversarial Review

Spawn reviewers on the **opposite model** to challenge work. Reviewers attack
from distinct lenses grounded in the repo's principles. The deliverable is a
synthesized verdict — do NOT make changes.

**Hard constraint:** Reviewers MUST run on a model from a different family than
yours (Claude reviews GPT's work and the other way around), through a headless
agent CLI. Do NOT use your own subagents or any internal delegation mechanism as
reviewers unless they can run that other model — otherwise they run on your own
model, which defeats the purpose.

## Step 1 — Load Principles

Read the repo's agent instruction files (`AGENTS.md`, `CLAUDE.md` or similar),
and any principles or style docs they link. These govern reviewer judgments. If
there are none, judge against correctness, simplicity and the stated intent.

## Step 2 — Determine Scope and Intent

Identify what to review from context (recent diffs, referenced plans, user
message).

Determine the **intent** — what the author is trying to achieve. This is
critical: reviewers challenge whether the work _achieves the intent well_, not
whether the intent is correct. State the intent explicitly before proceeding.

Assess change size:

| Size   | Threshold               | Reviewers                            |
| ------ | ----------------------- | ------------------------------------ |
| Small  | < 50 lines, 1-2 files   | 1 (Skeptic)                          |
| Medium | 50-200 lines, 3-5 files | 2 (Skeptic + Architect)              |
| Large  | 200+ lines or 5+ files  | 3 (Skeptic + Architect + Minimalist) |

Read `references/reviewer-lenses.md` for lens definitions.

## Step 3 — Detect Model and Spawn Reviewers

Create a temp directory for reviewer output:

```sh
REVIEW_DIR=$(mktemp -d /tmp/adversarial-review.XXXXXX)
```

Pick a headless CLI that can run the other model family. Check with
`command -v`, in this order: `pi` (any provider's models; list them with
`pi --list-models`), then `codex` for a GPT reviewer or `claude` for a Claude
reviewer. If none can reach another family, stop and tell the user; never fall
back to your own model.

Write each prompt to a file first, so it reaches the CLI as an argument and
never as shell code. For example, with pi:

```sh
pi -p --no-session --model amazon-bedrock/global.openai.gpt-6.2-sol \
  --exclude-tools edit,write,codemode \
  "$(cat "$REVIEW_DIR/skeptic.prompt.md")" > "$REVIEW_DIR/skeptic.md" 2>"$REVIEW_DIR/skeptic.err"
```

Other CLIs:
`codex exec --skip-git-repo-check -o "$REVIEW_DIR/skeptic.md" "$(cat …)"`, or
`claude -p "$(cat …)" > "$REVIEW_DIR/skeptic.md"`.

Reviewers are read-only: remove the CLI's file-editing tools where it allows
that (pi's `--exclude-tools`, codex's default sandbox), and the prompt says not
to change files. If the model above is unavailable, pick another from the other
family and say which one you used.

Start every reviewer at once, in the background, with a 10 minute timeout, then
wait for all of them to exit.

Name each output file after the lens: `skeptic.md`, `architect.md`,
`minimalist.md`.

Build each reviewer's prompt using the template in
`references/reviewer-prompt.md`.

## Step 4 — Verify and Synthesize Verdict

Before reading reviewer output, log which CLI was used and confirm the output
files exist:

```sh
echo "reviewer_cli=<cli> model=<model used>"
ls "$REVIEW_DIR"/*.md
```

If any output file is missing or empty, note the failure in the verdict — do not
silently skip a reviewer.

Read each reviewer's output file from `$REVIEW_DIR/`. Deduplicate overlapping
findings. Produce a single verdict using the format in
`references/verdict-format.md`.

## Step 5 — Render Judgment

After synthesizing the reviewers, apply your own judgment. Using the stated
intent and the repo's principles as your frame, state which findings you would
accept and which you would reject — and why. Reviewers are adversarial by
design; not every finding warrants action. Call out false positives, overreach,
and findings that mistake style for substance.

Append the Lead Judgment section to the verdict (see
`references/verdict-format.md`).
