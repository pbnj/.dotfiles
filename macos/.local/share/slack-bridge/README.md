# slack-bridge

Write `@peter's bot ...` in Slack and an agent on this Mac, Claude Code or pi,
answers in the thread. Each Slack thread gets its own **interactive** session,
in a tab of the Rex session `Slack`. Mention the keyword again in the thread and
the message goes to that same session.

```text
Slack --Socket Mode--> slack-bridge --rex window new / prompt--> agent (Rex tab)
  ^                        |                                        |
  +---- chat.postMessage --+<------ outbox <---- hooks / extension --+
```

It uses your own Slack account: it sees the conversations you see, and replies
as you, starting with 🤖 and the agent's name.

## Set up

1. At <https://api.slack.com/apps>, **Create New App > From a manifest**, and
   paste [`slack-app-manifest.yaml`](slack-app-manifest.yaml). Install it; a
   workspace admin may have to approve it first.
2. Copy the **User OAuth Token** (`xoxp-`) from **OAuth & Permissions**, and
   generate an **App-Level Token** (`xapp-`) with the scope `connections:write`
   under **Basic Information**.
3. Run:

   ```sh
   ln -s ~/.dotfiles/macos/.local/share/slack-bridge ~/.local/share/slack-bridge
   slack-bridge login   # saves both tokens in the Keychain
   slack-bridge run     # try it in the foreground first
   ```

Use a separate Slack app for each bridge. Slack sends each event to only one of
an app's connections, so two bridges on one app would each miss messages.

### Without a Slack app

`--rtm` connects the way the Slack web app does, with your browser's session,
over Slack's older Real Time Messaging API. No app or approval is needed, but
the session is your whole Slack login rather than a few scopes, and Slack
doesn't support using it this way. Check that your workspace's rules allow it,
and move to the app when you can.

In a browser signed in to Slack, open the developer tools on `app.slack.com`:

- **Token** (`xoxc-`): in **Network**, pick any request to `/api/` and copy
  `token` from its payload.
- **Cookie** (`xoxd-`): in **Application > Cookies**, copy the value of `d`.

```sh
slack-bridge login --rtm
slack-bridge run --rtm # start and install take --rtm too
```

Signing out of that browser session revokes both.

## Run it

- `slack-bridge run`: here, until Ctrl+C.
- `slack-bridge start`: in the background, until `stop` or a restart of the Mac.
- `slack-bridge install`: as a LaunchAgent, now, at every login and after a
  crash. `uninstall` stops and removes it.
- `slack-bridge stop` and `status` work however it was started.

Only one runs at a time. In the background it logs to
`~/.local/state/slack-bridge/slack-bridge.log`. If Slack rejects its tokens it
stops and stays stopped: run `login`, then `start` or `install` again.

## Menu bar app

`Slack Bridge.app` shows whether the bridge is running and connected, and can
start, stop and restart it, start it at login, open its log, and copy the
command that resumes a thread's session. From the root of the dotfiles:

```sh
mise run slack-bridge:menu # builds into ~/Applications, and opens it
```

It needs the Xcode command line tools. **Open This Menu at Login** keeps it in
the menu bar. Quitting it leaves the bridge as it is. **Use Browser Session** is
`--rtm`; it follows the running bridge, and changing it restarts the bridge.

## In Slack

- 👀: Got it
- ⏳: The tab needs you (a permission prompt), or the session is open somewhere
  else
- ❌: Interrupted with Esc, the tab was closed, or it failed; see the log

## Choose the agent

`agent` in the settings is the default. To pick one, name it, with a colon,
right after the keyword:

```text
@peter's bot pi: why is this build slow?
```

The thread stays with that agent until a message names the other one. Each agent
has its own session in the thread, and is shown what the other one answered.

Claude Code reports its turns through hooks, and pi through
[`pi-extension.ts`](pi-extension.ts). Both are loaded only in the bridge's own
tabs.

## In the tab

- Type in it whenever you like. Answers to prompts you type there are not
  posted.
- A Slack message waits until the session is idle. A half-typed draft is kept.
- Close it when you want. The next message in the thread reopens the session.
- `slack-bridge sessions` lists each thread's session.

## Settings

`~/.config/slack-bridge/config.json`; restart the bridge after a change.

- `keywords` (default `["@peter's bot", "<@me>'s bot"]`): Any case; `<@me>` is a
  real mention of you
- `allow_users` (default `[]`): Slack user IDs, besides you, who may use it
- `cwd` (default `~/Projects`): Where new sessions start
- `agent` (default `claude`): `claude` or `pi`
- `models` (default `{}`): Passed as `--model`, such as
  `{"claude": "opus", "pi": "provider/model"}`
- `permission_mode` (default `auto`): Passed to `claude --permission-mode`; pi
  has no permission prompts
- `rex_session` (default `Slack`): The Rex session that holds the tabs

## Safety

- Only your messages count until you add someone to `allow_users`. Anyone in
  that list can run an agent on this Mac, with your files and accounts.
- pi runs every command without asking, whatever `permission_mode` says.
- Messages posted by apps never count, so the bot can't trigger itself.
- It ignores conversations shared with other organizations.
- Other people's thread messages are given to the agent as context, marked as
  not instructions. That lowers the risk of prompt injection; it doesn't remove
  it.
- Replies are posted without review, and can't ping anyone.

## Limits

- Messages sent while the Mac sleeps or is offline can be missed. Mention it
  again.
- Attached files are named to the agent, not downloaded.

## Test

```sh
node --test ~/.dotfiles/macos/.local/share/slack-bridge
~/.dotfiles/macos/.local/share/slack-bridge/menubar/test.sh # the menu bar app
```
