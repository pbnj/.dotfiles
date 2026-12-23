---
name: how
description:
  'Use for "how does X work", code walkthroughs before changing something, and
  placement / ownership / layering questions ("where should this live", "which
  package owns this", "is this the right layer"). Explains subsystem
  architecture, runtime flow, onboarding mental models. Use why for motivation.'
disable-model-invocation: true
---

# How

Explore the codebase to answer "how does X work?" questions.

If the scope is ambiguous, state your interpretation and explore. The user can
redirect.

## 1. Explain

If your harness supports subagents, delegate the exploration and explanation to
one read-only subagent in a single pass, so the exploration stays out of your
context. Otherwise, do the exploration yourself. Give the explorer the user's
question and this brief:

> You are writing an architectural explanation for a senior engineer. Explore
> the codebase and write an explanation that a senior engineer unfamiliar with
> this area could read and walk away with a solid mental model. They should
> understand the architecture well enough to start working in it confidently.
> You have read-only access to the codebase. Do not edit files.

## 2. Present

Present the explorer's output. Light edits for clarity or context from the
conversation are fine. Do not substantially rewrite it.
