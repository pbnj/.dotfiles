---
name: reminder
description:
  Personal reminders and follow-ups across sessions, kept in
  ~/.agents/REMINDERS.md. Subcommands are add, list, delete, done, snooze and
  check; check reads linked Slack, GitHub or Linear threads and drafts nudges.
  Use for "remind me to …", "follow up with X tomorrow", "nudge Julien if no
  reply", "track this thread", "what reminders are due", "delete/remove that
  reminder", "mark done", "snooze", "check my follow-ups", and after sending a
  message that expects a reply.
argument-hint:
  "[add|list|delete|done|snooze|check] … — or just: <when> <what> [link]"
---

# /reminder

Arguments: `$ARGUMENTS`

The arguments select a subcommand:

- No arguments: `list`.
- First word is `add`, `list`, `ls`, `delete`, `rm`, `remove`, `done`, `snooze`
  or `check`: run that subcommand.
- Anything else: `add` with the whole argument string, so
  `/reminder tomorrow 10am nudge Julien <url>` works.

## Store

The store is `~/.agents/REMINDERS.md` (override: `$REMINDERS_FILE`). The user
also edits it by hand, so preserve anything you don't understand and touch only
the lines you mean to.

```text
## Open
- [ ] due:2026-12-12 Nudge Julien re SSO rollout if no reply [Slack](https://…/p1765…) (added:2026-12-11)
- [ ] due:2026-12-12T14:00 Export PQC doc as PDF before AWS meeting [Doc](https://…) (added:2026-12-11)

## Done
- [x] due:2026-12-10 Get Sam's review on ADR-12 [GitHub](https://…) (added:2026-12-08) done:2026-12-10 — approved
```

Rules for every line:

- One item per line, and `due:` comes first.
- `due:YYYY-MM-DD` means any time that day. Use `due:YYYY-MM-DDTHH:MM` (local
  time) when the user gives a time or the item is tied to a meeting or deadline.
- Links are markdown links.
- `(added:…)` is set once and never changed.
- `## Open` stays sorted by due date and time; a date-only item sorts before
  timed items on the same day.

The statusline, a SessionStart hook and the notification LaunchAgent all parse
`due:`, so never change its format.

**Notifications.** The LaunchAgent `com.pbnj.reminders-notify` runs
`~/.agents/skills/reminder/scripts/reminders-notify.sh` every minute and sends
macOS notifications through terminal-notifier. Timed items notify at their time;
date-only items notify at 09:00. Each item notifies once, and snoozing makes it
eligible again.

## Subcommands

### add `<when> <what> [link]`

1. **When.** Resolve the date or time to local `YYYY-MM-DD` or
   `YYYY-MM-DDTHH:MM`. Today and the current time are in your context; run
   `date` if you need the exact time.
   - "tomorrow" on a Friday means Monday.
   - "in 2h" and "at 3pm" give a timed item.
   - A bare weekday means its next occurrence.
   - With no date given, default to the next business day, date only.
   - "before `<meeting>`" means look up the meeting with Google Calendar
     `search_events`, set the time 30 minutes before it starts, and name the
     meeting in the text.
2. **What.** Write a short imperative ("Nudge Julien re SSO rollout if no
   reply"). Keep the user's meaning and drop the date words.
3. **Link.** Turn any URL into a markdown link labelled by source: `[Slack]`,
   `[GitHub]`, `[Linear]`, `[Jira]`, `[Doc]`, otherwise `[Link]`. If there's no
   URL but the item clearly refers to something from this session (a message
   just sent, a PR just opened), link that.
4. Insert the line in order under `## Open`, then reply with just that line. Ask
   a question only if the date is truly ambiguous. With no text at all, ask what
   to be reminded of and when, in one line.

### list

- Show open items numbered 1..N in file order, grouped as **Overdue / Today /
  Upcoming**. A timed item is overdue once its time passes.
- Give each item one line: number, due (relative, e.g. "today 12:30", "Mon"),
  text, link.
- Those numbers are what `delete`, `done` and `snooze` take.
- `list all` also shows the last 10 Done items.

### delete `<n|text>` (aliases: rm, remove)

Removes a reminder entirely, with no Done record. Use it for mistakes and
reminders that no longer matter; use `done` for completed ones.

- Match by list number or a case-insensitive substring of the text. Several
  targets are allowed (`delete 2 4`).
- If a substring matches more than one item, show the matches and ask which one.
- Otherwise delete it, then reply with the line that was removed so it can be
  restored.

### done `<n|text>` [outcome]

Change `[ ]` to `[x]`, append `done:<today>` plus an optional one-line outcome,
and move the line to the top of `## Done`.

### snooze `<n|text>` `<when>`

Rewrite only `due:`, resolving `<when>` as in `add`, then re-sort.

### check

For every due or overdue item, gather evidence first, then report. Do all reads
before asking anything.

- **Slack link**: read the thread with your Slack tool (see "Slack access"
  below). Look for replies after the user's message, especially from the person
  named in the item.
- **GitHub PR/issue**: `gh pr view` / `gh issue view` (state, reviews,
  comments).
- **Linear/Jira**: the matching MCP get-issue and comments tools.
- **No link, or a plain task** such as "export the PDF": just remind the user.

Classify each item:

- **Answered**: summarize the reply in 1–2 lines and propose `done`.
- **No response**: draft a short nudge to post in the original thread.
- **Partial/blocked**: summarize and propose a new due date.

Present one compact table, then ask in one question which actions to take: send
the nudges, mark items done, or snooze. After a nudge is sent, snooze that item
to the next business day (or the cadence the user asked for) and append
`nudged:<date>`.

## Slack access

Use the first of these that works:

1. **A Slack MCP server**, if your harness has one connected: its read-thread
   tool to read, its send-message tool (as a thread reply) to send, and its
   draft tool, if it has one, to draft.
2. **The [agent-slack](https://github.com/stablyai/agent-slack) CLI**, if
   `command -v agent-slack` finds it. Run `agent-slack --help` for its commands;
   reading a thread is `agent-slack message list <permalink>`.

If neither is available, say so, skip the Slack reads, and give the user the
nudge text to post themselves.

## Auto-tracking

After a Slack message is sent (by you, or reported by a hook), if the message
asks someone for something, `add` a follow-up yourself without asking, then
report it in one line. Skip FYIs, thank-yous, replies that close a loop, and
threads an open item already tracks.

## Outward actions

A nudge posts to Slack or GitHub under the user's name.

- Never send one without explicit approval for that specific message in this
  conversation.
- Send it as a reply in the original thread with your Slack tool.
- If the user says "just draft it", save it as a Slack draft in that thread so
  it waits there for them. If your Slack tool can't make drafts, give the user
  the text to paste.

Keep nudges brief, warm and specific, with no guilt-tripping, e.g. "Hi Julien —
bumping this in case it got buried: any thoughts on X? Happy to hop on a quick
call if easier." On the second or later nudge, offer an alternative such as a
call, someone else to ask, or a default decision with a deadline.
