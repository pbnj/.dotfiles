# Spec

Read the request, then the code it touches. Write a spec with these sections:

- **Problem**: what is wrong or missing, and for whom.
- **Change**: the behavior after this work.
- **Acceptance criteria**: a numbered list. Each one must be checkable by
  running something, because that is how the change will be checked.
- **Approach**: the files to change and how, including data or API changes.
- **Out of scope**: what a reader might expect but will not get.
- **Risks**: how this could break production, and how it would be rolled back.
- **Assumptions**: every choice you made that the request did not settle.

Match the length to the change; a one-line fix needs a few lines. The user reads
this to decide whether to spend the work, so put surprises where they'll see
them.

If the user rejected an earlier version, start from it and say what you changed.

Use `ready` when it can be built. Use `blocked` only for a question whose answer
would change the design and that the code cannot answer.
