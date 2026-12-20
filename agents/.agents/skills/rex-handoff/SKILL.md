---
name: rex-handoff
description:
  Hand work off to a new coding agent (Claude Code, Codex or pi) in a new Rex
  tab. Use whenever the user asks to hand off, hand over, pass, or give a task,
  thread, ticket or PR to a new or another agent, Claude session, or Rex tab
  ("hand off to a new claude agent in a rex tab", "spin up an agent for this",
  "give this to another agent"). Never start `claude`, `codex` or `pi` directly
  in a Rex tab for a handoff; use this skill's script.
---

# Handoff

Start the agent with `scripts/handoff` in this skill's directory. It opens a new
Rex tab and starts the agent as `claude --model sonnet PROMPT`, `codex PROMPT`
or `pi PROMPT`.

## Steps

1. Gather the context the new agent needs: read the Slack thread, ticket, PR or
   whatever is being handed off, so the prompt reflects its current state.
2. Write the prompt to a new file in a fresh directory, e.g.
   `/tmp/handoff/<label>.md`. Include:
   - the link(s) to the source (thread, ticket, PR), so the agent can re-read
     them
   - a short summary of what's happened so far and what's still open
   - what the user wants the agent to do, if they said. If they didn't, tell the
     agent to ask the user before taking any action.
   - a line telling the agent to confirm with the user before outward-facing or
     hard-to-reverse actions (posting in Slack, changing tickets, pushing,
     changing infrastructure).
3. Run it:

   ```bash
   <skill-dir>/scripts/handoff [-a claude|codex|pi] [-m MODEL] [-C DIR] LABEL /tmp/handoff/LABEL.md
   ```

   - `LABEL` names the tab: a ticket key or a short slug (`abc-123`).
   - `-C DIR` sets the working directory (default: the current one). Use the
     repo's directory when the work is in a repo.
   - `-m MODEL` only when the user asks for a specific model (e.g. `-m opus`).
     Claude defaults to `sonnet`; Codex and pi use their own defaults.
   - `-a codex` or `-a pi` only when the user asks for that agent. Other agents
     aren't supported; say so rather than starting them another way.

4. Confirm it started: find the tab's block with
   `rex window inspect <window-id> --json` and read the screen with
   `rex capture -b <block-id>`. The agent should show the prompt and be working.
   If the tab closed or shows an error, report the output.
5. Tell the user the tab name, what the agent was told, and where the prompt
   file is.
