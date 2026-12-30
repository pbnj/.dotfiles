-- vim:ft=lua:sts=2:ts=2:sw=2:et:
-- Rex config: https://www.superlogical.com/rex/docs/customize/config.md
-- Check with `rex config check`; apply with `rex config reload`.

-- ctrl+b is a sequence prefix, like tmux's. Once it starts a sequence it no
-- longer reaches the terminal, so press it twice to send one to tmux running
-- inside Rex.
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })

-- Drop the client's defaults, so the keys go to the focused terminal.
rex.unbind("cmd+shift+c")
rex.unbind("cmd+shift+d")
rex.unbind("cmd+r")

-- The bash for commands that load the profile. Rex's server PATH lacks
-- /opt/homebrew/bin, so a bare "bash" is macOS's bash 3.2, which rejects
-- bash 4+ syntax in the profile (e.g. `complete -o nosort`).
local BASH = "/opt/homebrew/bin/bash"

-- fai: pick a project with fai (utils/.local/bin/fai) in a floating layer,
-- like a tmux popup. fai opens each pick in a new Rex window named after its
-- repo (a best-fit split of that window's tiled blocks when it's already
-- open, never this layer), and the layer closes once fai exits.
-- bash -li loads the login and interactive profile, so fai and the agents it
-- starts have the usual PATH and environment. An
-- optional url is passed to fai, which picks a GitHub URL's repo (any other
-- URL leaves the pick to you) and types the link into the agent's prompt; the
-- browser hotkey (macos/.local/share/fai-send) runs this with the frontmost
-- tab's URL, and the text highlighted on the page if any. Optional text
-- (that, or right-click → Send to fai… on a selection) goes to fai as
-- FAI_TEXT, shown under the picker and pasted into the agent's prompt, below
-- the URL when there is one. Either way FAI_PICK keeps the picker open even on a unique match,
-- so TAB can still choose the agent before Enter. Both reach bash as
-- arguments, never as shell code.
rex.action({
  name = "fai",
  title = "Open fai",
  category = "Agents",
  keywords = "claude cloud copilot pi repo clone picker",
  args = { url = "string?", text = "string?" },
  run = function(_, args)
    local url = args and args.url or ""
    local text = args and args.text or ""
    local command = { BASH, "-lic", "fai", "bash" }
    if text ~= "" and url ~= "" then
      -- Both (Hyper+A with text highlighted on the page): fai types the
      -- URL into the agent's prompt, then the text below it.
      command = {
        BASH,
        "-lic",
        'FAI_PICK=1 FAI_TEXT="$1" fai "$2"',
        "bash",
        text,
        url,
      }
    elseif text ~= "" then
      command = { BASH, "-lic", 'FAI_PICK=1 FAI_TEXT="$1" fai', "bash", text }
    elseif url ~= "" then
      command = { BASH, "-lic", 'FAI_PICK=1 fai "$@"', "bash", url }
    end
    local _, err = rex.session.new_layer({
      bounds = { 0.1, 0.1, 0.8, 0.8 },
      focus = true,
      layout = rex.layout.block({
        flavor = "com.superlogical.terminal.shell",
        label = "fai",
        -- shell = "none": bash -lic already loads the profile; without it,
        -- Rex would run the command through the login shell too, loading
        -- the profile twice and delaying the picker by ~0.2s.
        options = { shell = "none", command = command },
      }),
    })
    if err ~= nil then
      error(err, 0)
    end
    return true
  end,
})

-- ctrl+b f: fai with no URL. ctrl+b ctrl+f works too, for when ctrl is still
-- held.
rex.bind("ctrl+b>f", "fai")
rex.bind("ctrl+b>ctrl+f", "fai")

-- ctrl+b g: grep every file under ~/Projects in a floating layer, with CTRL-T
-- in the picker toggling to a GitHub code search (see
-- utils/.local/bin/fzf-projects-grep). ENTER on a local hit starts an agent
-- in a new window with the hit's path:line in its prompt. bash -l puts ~/.local/bin on PATH and
-- loads the fzf options. ctrl+b ctrl+g works too, for when ctrl is still held.
rex.action({
  name = "grep_projects",
  title = "Grep Projects (Local or GitHub)",
  category = "Search",
  keywords = "ripgrep rg code search find text github",
  run = function()
    rex.session.new_layer({
      bounds = { 0.1, 0.1, 0.8, 0.8 },
      focus = true,
      layout = rex.layout.block({
        flavor = "com.superlogical.terminal.shell",
        label = "grep",
        options = {
          shell = "none",
          command = { BASH, "-lc", "fzf-projects-grep" },
        },
      }),
    })
    return true
  end,
})
rex.bind("ctrl+b>g", "grep_projects")
rex.bind("ctrl+b>ctrl+g", "grep_projects")

-- ctrl+b y: yt (~/.local/bin/yt) in a floating layer: your subscriptions
-- feed, or search results for a query (rex do youtube --args '{"query":"…"}'). The
-- picks play in their own mpv window, and the layer closes once yt exits.
-- bash -l puts ~/.local/bin on PATH. ctrl+b ctrl+y works too, for when ctrl
-- is still held.
rex.action({
  name = "youtube",
  title = "YouTube: Watch Videos",
  category = "Media",
  keywords = "yt youtube video watch mpv yt-dlp subscriptions search",
  args = { query = "string?" },
  run = function(_, args)
    local command = { BASH, "-lc", "yt" }
    if args and args.query and args.query ~= "" then
      command = { BASH, "-lc", 'yt "$@"', "bash", args.query }
    end
    local _, err = rex.session.new_layer({
      bounds = { 0.1, 0.1, 0.8, 0.8 },
      focus = true,
      layout = rex.layout.block({
        flavor = "com.superlogical.terminal.shell",
        label = "yt",
        options = { shell = "none", command = command },
      }),
    })
    if err ~= nil then
      error(err, 0)
    end
    return true
  end,
})
rex.bind("ctrl+b>y", "youtube")
rex.bind("ctrl+b>ctrl+y", "youtube")

-- ctrl+b s: fuzzy-search the scrollback of every block in a floating layer,
-- and jump to the chosen line (see utils/.local/bin/fzf-rex-grep). ctrl+b
-- ctrl+s works too, for when ctrl is still held.
local function grep_scrollback()
  rex.session.new_layer({
    bounds = { 0.1, 0.1, 0.8, 0.8 },
    focus = true,
    layout = rex.layout.block({
      flavor = "com.superlogical.terminal.shell",
      label = "scrollback",
      options = { shell = "none", command = { BASH, "-lc", "fzf-rex-grep" } },
    }),
  })
  return true
end
rex.bind("ctrl+b>s", grep_scrollback)
rex.bind("ctrl+b>ctrl+s", grep_scrollback)

-- ctrl+b u: pick URL(s) from the focused block's scrollback with fzf in a
-- floating layer, and view each in a best-fit split of that block: Linear issues
-- with linear issue view, GitHub PRs, issues and repos with gh, Jira issues and
-- Confluence pages with twg; a URL with no viewer opens in terminal-browser, CTRL-B opens the browser,
-- and CTRL-/ toggles a preview (see utils/.local/bin/fzf-urls). The layer's
-- own block is a new one, so the focused block is passed as an argument.
-- ctrl+b ctrl+u works too, for when ctrl is still held. An optional flag
-- narrows the list (e.g. "--pr", for GitHub: Open PR in Browser below);
-- with one, a single match opens without the picker.
local function url_picker(flag)
  return function(ctx)
    rex.session.new_layer({
      bounds = { 0.1, 0.1, 0.8, 0.8 },
      focus = true,
      layout = rex.layout.block({
        flavor = "com.superlogical.terminal.shell",
        label = "urls",
        options = {
          shell = "none",
          command = {
            BASH,
            "-lc",
            'fzf-urls $1 "$0"',
            ctx.block_id or "",
            flag or "",
          },
        },
      }),
    })
    return true
  end
end
local pick_urls = url_picker()
rex.bind("ctrl+b>u", pick_urls)
rex.bind("ctrl+b>ctrl+u", pick_urls)

-- ctrl+b t: a floating scratch shell in the focused block's working
-- directory. The terminal's pwd is what the shell last reported with OSC 7;
-- bash doesn't report it by default, so fall back to the foreground process's
-- cwd. With neither (e.g. a non-terminal block), the shell starts in $HOME.
local function block_cwd(ctx)
  if not ctx.block_id then
    return nil
  end
  local ok, pwd = pcall(rex.block.call, "com.superlogical.terminal", "pwd", {
    session_id = ctx.session_id,
    block_id = ctx.block_id,
  })
  local dir = ok and pwd and (pwd.pwd or pwd.path or pwd.cwd)
  if dir and dir ~= "" then
    return dir
  end
  local ok2, proc =
    pcall(rex.block.call, "com.superlogical.terminal", "process", {
      session_id = ctx.session_id,
      block_id = ctx.block_id,
    })
  if ok2 and proc and proc.foreground and proc.foreground.cwd then
    return proc.foreground.cwd
  end
  return nil
end

-- The best-fit direction to split the focused block: along its longer side in
-- pixels, "horizontal" (beside it) when it is at least as wide as it is tall,
-- else "vertical" (below it). Beside it when its size can't be read. The
-- shell scripts use utils/.local/bin/rex-best-fit, the same rule.
local function best_fit(ctx)
  if not ctx.block_id then
    return "horizontal"
  end
  local ok, size = pcall(rex.block.call, "com.superlogical.terminal", "size", {
    session_id = ctx.session_id,
    block_id = ctx.block_id,
  })
  if
    ok
    and size
    and size.columns
    and size.rows
    and size.cell_width_px
    and size.cell_height_px
    and size.rows * size.cell_height_px > size.columns * size.cell_width_px
  then
    return "vertical"
  end
  return "horizontal"
end

local function scratch(ctx)
  rex.session.new_layer({
    bounds = { 0.1, 0.1, 0.8, 0.8 },
    focus = true,
    layout = rex.layout.block({
      flavor = "com.superlogical.terminal.shell",
      label = "scratch",
      options = { cwd = block_cwd(ctx) },
    }),
  })
  return true
end
-- Also in the command palette. ctrl+b ctrl+t works too, for when ctrl is
-- still held. (It was cmd+shift+enter, which the app already binds.)
rex.action({
  name = "scratch",
  title = "Scratch Shell",
  category = "Terminal",
  keywords = "popup floating layer temporary terminal",
  run = scratch,
})
rex.bind("ctrl+b>t", "scratch")
rex.bind("ctrl+b>ctrl+t", "scratch")

-- A program (a coding agent, or $EDITOR) in the focused block's working
-- directory, opened where `where` says:
--   split   a best-fit split of the focused block (best_fit: beside it, or
--           below it when it is taller than wide)
--   window  a new window (tab), labelled `label`
--   float   a floating layer, like a tmux popup
-- bash -lic loads the profile so the program has the usual PATH; shell =
-- "none" keeps Rex from loading it a second time. The program and its
-- arguments reach bash as arguments, never as shell code.
local function program_open(where, label, ...)
  local command = { BASH, "-lic", 'exec "$@"', "bash" }
  for _, arg in ipairs({ ... }) do
    command[#command + 1] = arg
  end
  return function(ctx)
    local layout = rex.layout.block({
      flavor = "com.superlogical.terminal.shell",
      label = label,
      options = {
        shell = "none",
        cwd = block_cwd(ctx),
        command = command,
      },
    })
    local _, err
    if where == "window" then
      _, err = rex.session.new_window({
        session_id = ctx.session_id,
        window_label = label,
        focus = true,
        layout = layout,
      })
    elseif where == "float" then
      _, err = rex.session.new_layer({
        bounds = { 0.1, 0.1, 0.8, 0.8 },
        focus = true,
        layout = layout,
      })
    else
      _, err = rex.session.new_split({
        session_id = ctx.session_id,
        anchor_id = ctx.block_id,
        direction = best_fit(ctx),
        side = "after",
        ratio = 0.5,
        focus = true,
        layout = layout,
      })
    end
    if err ~= nil then
      error(err, 0)
    end
    return true
  end
end

-- A coding agent in the focused block's working directory, picked with fzf
-- in the new window, split or floating layer. Esc closes it without starting
-- one. ctrl+b a or Hyper+Enter opens it in a split (ctrl+b ctrl+a for when
-- ctrl is still held). Rex has no hyper modifier, so Hyper is written as
-- Tinycast's, ctrl+alt+cmd.
local AGENT_PICKER = [[agent=$(printf '%s\n' claude pi copilot |
  fzf --reverse --no-multi --prompt='agent> ') || exit 0
exec "$agent"]]
for _, a in ipairs({
  {
    where = "window",
    name = "agent_window",
    title = "New Window",
    keywords = "tab",
  },
  {
    where = "split",
    name = "agent_split",
    title = "Split Window",
    keywords = "split pane",
  },
  {
    where = "float",
    name = "agent_float",
    title = "Floating Window",
    keywords = "floating layer popup",
  },
}) do
  rex.action({
    name = a.name,
    title = "Open Agent in " .. a.title,
    category = "Agents",
    keywords = "claude code anthropic pi copilot github cli coding agent picker fzf cwd here "
      .. a.keywords,
    run = program_open(a.where, "agent", "bash", "-c", AGENT_PICKER),
  })
end
rex.bind("ctrl+b>a", "agent_split")
rex.bind("ctrl+b>ctrl+a", "agent_split")
rex.bind("ctrl+alt+cmd+enter", "agent_split")

-- $EDITOR (from the login profile) in the focused block's directory. It is
-- left unquoted so an EDITOR with arguments, such as "code -w", still works.
rex.action({
  name = "editor_cwd",
  title = "Open Editor in Current Directory",
  category = "Editor",
  keywords = "editor EDITOR vim nvim edit files cwd split here",
  run = program_open("split", "editor", "bash", "-c", "exec ${EDITOR:-vi} ."),
})

-- ctrl+b b: terminal-browser in a best-fit split of the focused block, in its
-- working directory, so a relative path to an html file resolves there. An
-- optional url (a URL, a localhost port, or an html file) opens in it, e.g.
-- `rex do terminal_browser url=localhost:3000`; without one it opens
-- its start page. The url reaches terminal-browser as an argument, never as
-- shell code. (ctrl+b ctrl+b stays the literal ctrl+b for tmux.)
rex.action({
  name = "terminal_browser",
  title = "Open Terminal Browser in Split Pane",
  category = "Browser",
  keywords = "terminal-browser web browser url localhost html preview split pane",
  args = { url = "string?" },
  run = function(ctx, args)
    local url = args and args.url
    if url and url ~= "" then
      return program_open(
        "split",
        "browser",
        "rex-terminal-browser",
        "open",
        url
      )(ctx)
    end
    return program_open("split", "browser", "rex-terminal-browser", "open")(ctx)
  end,
})
rex.bind("ctrl+b>b", "terminal_browser")

-- The same, but asks for the url first, for the command palette, which can't
-- pass one. Cancelling, or leaving it empty, opens nothing.
rex.action({
  name = "terminal_browser_url",
  title = "Open Terminal Browser at URL…",
  category = "Browser",
  keywords = "terminal-browser web browser url address go to localhost html split pane",
  args = { url = "string?" },
  run = function(ctx, args)
    local url, why = args and args.url, nil
    if not url or url == "" then
      url, why = rex.ui.input({
        title = "Open URL in Terminal Browser",
        placeholder = "URL, localhost:3000, or an html file",
        confirm = "Open",
      })
    end
    if url == nil then
      if why ~= "cancelled" then
        rex.log("warn", "terminal browser url: " .. tostring(why))
      end
      return
    end
    url = url:match("^%s*(.-)%s*$")
    if url == "" then
      return
    end
    return program_open("split", "browser", "rex-terminal-browser", "open", url)(
      ctx
    )
  end,
})

-- A pane that runs script (bash -lc) in cwd, then waits for a key and
-- closes, so its output stays readable once it finishes (or fails, e.g.
-- when there's no PR). A script that exits 130, stopped by the user (Esc),
-- closes it at once. Any further arguments reach the script as $0, $1, …,
-- never as shell code.
local function watch_pane(label, script, cwd, ...)
  local command = {
    BASH,
    "-lc",
    script .. "; (($? == 130)) || read -rsn1 -p 'Press any key to close'",
  }
  for _, arg in ipairs({ ... }) do
    command[#command + 1] = arg
  end
  return rex.layout.block({
    flavor = "com.superlogical.terminal.shell",
    label = label,
    options = { shell = "none", cwd = cwd, command = command },
  })
end

-- The focused block's branch's PR, watched in a best-fit split, in that
-- block's working directory: its comments, reviews and inline review
-- comments, then its CI checks and Scalr plans (or, once merged, applies) at
-- the bottom, redrawn as they change
-- (utils/.local/bin/gh-pr-watch). Without a PR on the branch,
-- the split takes focus to pick one of the repo's open PRs with fzf, then
-- hands focus back to the focused block, which is passed to it.
rex.action({
  name = "gh_pr_watch_split",
  title = "GitHub: Watch PR in Split Pane",
  category = "GitHub",
  keywords = "github pull request ci checks actions comments reviews feedback watch pane worktree",
  run = function(ctx)
    local _, err = rex.session.new_split({
      session_id = ctx.session_id,
      anchor_id = ctx.block_id,
      direction = best_fit(ctx),
      side = "after",
      ratio = 0.67, -- the anchor keeps 67%; the watch split gets 33%
      focus = false,
      layout = watch_pane(
        "gh-pr",
        "gh-pr-watch '" .. (ctx.block_id or "") .. "'",
        block_cwd(ctx)
      ),
    })
    if err ~= nil then
      error(err, 0)
    end
    return true
  end,
})
rex.bind("ctrl+b>w", "gh_pr_watch_split")
rex.bind("ctrl+b>ctrl+w", "gh_pr_watch_split")

-- Git in the focused block's working directory, in a floating layer.
-- Command palette only, no keys.
--   git_status    git status
--   git_diff      git diff (unstaged changes), always paged with less; q
--                 closes the layer
--   git_pull      git pull
--   git_checkout  pick a local or remote branch with fzf and check it out
--                 (utils/.local/bin/git-fzf-checkout; ALT-F fetches, ALT-D
--                 deletes); Esc closes the layer at once
-- All but git_diff wait for a key once git is done, so its output stays
-- readable (see watch_pane).
for _, a in ipairs({
  {
    name = "git_status",
    title = "Git Status",
    keywords = "git status changes modified staged untracked working tree",
    script = "git status",
    bounds = { 0.2, 0.2, 0.6, 0.6 },
  },
  {
    name = "git_diff",
    title = "Git Diff",
    keywords = "git diff changes patch unstaged working tree",
    -- less without -F, so even a short diff stays up until q
    command = { BASH, "-lc", "GIT_PAGER='less -R' git diff" },
    bounds = { 0.1, 0.1, 0.8, 0.8 },
  },
  {
    name = "git_pull",
    title = "Git Pull",
    keywords = "git pull fetch update sync upstream remote",
    script = "git pull",
    bounds = { 0.2, 0.2, 0.6, 0.6 },
  },
  {
    name = "git_checkout",
    title = "Git Checkout Branch",
    keywords = "git checkout switch branch fzf picker remote",
    script = "git-fzf-checkout",
    bounds = { 0.1, 0.1, 0.8, 0.8 },
  },
}) do
  rex.action({
    name = a.name,
    title = a.title,
    category = "Git",
    keywords = a.keywords,
    run = function(ctx)
      local label, cwd = a.name:gsub("_", "-"), block_cwd(ctx)
      local layout
      if a.command then
        layout = rex.layout.block({
          flavor = "com.superlogical.terminal.shell",
          label = label,
          options = { shell = "none", cwd = cwd, command = a.command },
        })
      else
        layout = watch_pane(label, a.script, cwd)
      end
      local _, err = rex.session.new_layer({
        bounds = a.bounds,
        focus = true,
        layout = layout,
      })
      if err ~= nil then
        error(err, 0)
      end
      return true
    end,
  })
end

-- More terminal-browser, command palette only, no keys.
--   terminal_browser_window   terminal-browser in a new window
--   terminal_browser_float    terminal-browser in a floating layer
--   terminal_browser_new_tab  a new tab in the browser of the focused window,
--                             or a new browser in a split when it has none
-- Each takes an optional url, as terminal_browser does.
for _, a in ipairs({
  { where = "window", title = "New Window", keywords = "tab" },
  { where = "float", title = "Floating Window", keywords = "layer popup" },
}) do
  rex.action({
    name = "terminal_browser_" .. a.where,
    title = "Open Terminal Browser in " .. a.title,
    category = "Browser",
    keywords = "terminal-browser web browser url localhost html preview "
      .. a.keywords,
    args = { url = "string?" },
    run = function(ctx, args)
      local url = args and args.url
      if url == "" then
        url = nil
      end
      return program_open(
        a.where,
        "browser",
        "rex-terminal-browser",
        "open",
        url
      )(ctx)
    end,
  })
end

rex.action({
  name = "terminal_browser_new_tab",
  title = "Terminal Browser: New Tab",
  category = "Browser",
  keywords = "terminal-browser web browser url localhost html preview",
  args = { url = "string?" },
  run = function(ctx, args)
    local command = { BASH, "-lc", 'rex-terminal-browser new-tab "$@"', "bash" }
    if args and args.url and args.url ~= "" then
      command[#command + 1] = args.url
    end
    -- REX_BLOCK tells terminal-browser which window to look in, and the cwd
    -- resolves a relative path to an html file.
    local result, err = rex.exec(command, {
      cwd = block_cwd(ctx),
      env = { REX_BLOCK = ctx.block_id or "" },
      timeout = 20,
    })
    if result == nil then
      error(err, 0)
    end
    if not result.ok then
      error("terminal-browser new-tab: " .. result.stderr, 0)
    end
    return true
  end,
})

-- terminal-browser's housekeeping, in a floating layer that waits for a key
-- (see watch_pane). clear-browsing-data asks before it clears.
for _, a in ipairs({
  {
    name = "ls",
    title = "List Browsers and Tabs",
    keywords = "ls list running tabs",
    script = "terminal-browser ls --all",
  },
  {
    name = "clear_data",
    title = "Clear Browsing Data",
    keywords = "clear cookies cache site data sign out",
    script = "terminal-browser clear-browsing-data",
  },
  {
    name = "upgrade",
    title = "Upgrade",
    keywords = "upgrade update latest version",
    script = "terminal-browser upgrade",
  },
  {
    name = "shutdown",
    title = "Shut Down (Close All Browsers)",
    keywords = "shutdown quit stop kill daemon close",
    script = "terminal-browser shutdown",
  },
}) do
  rex.action({
    name = "terminal_browser_" .. a.name,
    title = "Terminal Browser: " .. a.title,
    category = "Browser",
    keywords = "terminal-browser web browser " .. a.keywords,
    run = function()
      local _, err = rex.session.new_layer({
        bounds = { 0.2, 0.2, 0.6, 0.6 },
        focus = true,
        layout = watch_pane("terminal-browser", a.script),
      })
      if err ~= nil then
        error(err, 0)
      end
      return true
    end,
  })
end

-- Homebrew in a floating layer. Command palette only, no keys.
--   brew_upgrade  brew upgrade (brew updates itself first), then brew cleanup
--                 --prune=all, which removes old versions and the whole
--                 download cache
--   brew_search   search formulae and casks by name and description as you
--                 type (an empty query lists what's installed); ENTER
--                 uninstalls the picks marked [✓] and installs the rest,
--                 CTRL-T shows only installed ones
--                 (utils/.local/bin/fzf-brew-search)
-- brew_search takes an optional starting query (rex do brew_search --args
-- '{"query":"…"}'), which reaches bash as an argument, never as shell code.
-- Each waits for a key once brew is done, so its output stays readable; Esc
-- in the picker closes the layer at once (see watch_pane).
for _, a in ipairs({
  {
    name = "brew_upgrade",
    title = "Homebrew: Upgrade Packages",
    keywords = "brew homebrew upgrade update outdated formulae casks packages cleanup prune cache",
    script = "brew upgrade && brew cleanup --prune=all",
  },
  {
    name = "brew_search",
    title = "Homebrew: Search Packages",
    keywords = "brew homebrew search find description formula cask package install uninstall remove delete fzf picker",
    script = 'fzf-brew-search "$0"',
  },
}) do
  rex.action({
    name = a.name,
    title = a.title,
    category = "Homebrew",
    keywords = a.keywords,
    args = { query = "string?" },
    run = function(_, args)
      local _, err = rex.session.new_layer({
        bounds = { 0.1, 0.1, 0.8, 0.8 },
        focus = true,
        -- The query is the script's $0 (brew_upgrade ignores it).
        layout = watch_pane(
          (a.name:gsub("_", "-")),
          a.script,
          nil,
          (args and args.query) or ""
        ),
      })
      if err ~= nil then
        error(err, 0)
      end
      return true
    end,
  })
end

-- Send to Agent: pick work items with fzf in a floating layer and send each
-- in turn to fai, which picks a directory and starts an agent there with the
-- item's URL in its prompt. bash -li, as for fai, so the agents get the usual
-- PATH and environment.
--   linear_agent  open Linear tasks, filtered by team, assignee and status
--                 with ALT-T, ALT-A and ALT-S (utils/.local/bin/linear-agent)
--   gh_agent      PRs that need your attention (gh attention), filtered by
--                 section, repo and author with ALT-S, ALT-R and ALT-A
--                 (utils/.local/bin/gh-attention-agent)
local function agent_picker(label, script)
  return function()
    local _, err = rex.session.new_layer({
      bounds = { 0.05, 0.05, 0.9, 0.9 },
      focus = true,
      layout = rex.layout.block({
        flavor = "com.superlogical.terminal.shell",
        label = label,
        options = { shell = "none", command = { BASH, "-lic", script } },
      }),
    })
    if err ~= nil then
      error(err, 0)
    end
    return true
  end
end

rex.action({
  name = "linear_agent",
  title = "Linear: Send Task to Agent",
  category = "Linear",
  keywords = "linear ticket task bug issue fai claude agent repo team assignee status",
  run = agent_picker("linear", "linear-agent"),
})

-- linear_cycle  my Linear tasks in my teams' active cycles, filtered by
--               status with ALT-S (utils/.local/bin/linear-cycle)
rex.action({
  name = "linear_cycle",
  title = "Linear: View My Tasks in Floating Window",
  category = "Linear",
  keywords = "linear my tasks issues tickets assigned me cycle sprint current active status fai claude agent",
  run = agent_picker("linear-cycle", "linear-cycle"),
})

-- linear_search  Linear tasks across the workspace whose text matches the
--                query, searched as you type (utils/.local/bin/linear-search)
rex.action({
  name = "linear_search",
  title = "Linear: Search Tasks in Floating Window",
  category = "Linear",
  keywords = "linear search find query text tasks issues tickets full-text fai claude agent",
  run = agent_picker("linear-search", "linear-search"),
})

rex.action({
  name = "gh_agent",
  title = "GitHub: Send Attention to Agent",
  category = "GitHub",
  keywords = "github pull request pr review failing ci approved feedback attention fai claude agent",
  run = agent_picker("gh-attention", "gh-attention-agent"),
})

-- ctrl+b v …: view an issue or page from the focused block's scrollback in a
-- best-fit split of it, picked with fzf-urls and a flag (see pick_urls): a
-- single match opens without the picker, and CTRL-B opens the browser instead.
--   l  a Linear issue, from issue URLs and IDs (fzf-urls --linear)
--   j  a Jira issue, from browse URLs and issue keys (fzf-urls --jira)
--   c  a Confluence page or blog post (fzf-urls --confluence)
for _, a in ipairs({
  {
    key = "l",
    name = "linear_view_split",
    title = "Linear: View Task in Split Pane",
    category = "Linear",
    keywords = "linear ticket task bug issue show read scrollback url",
    flag = "--linear",
  },
  {
    key = "j",
    name = "jira_view_split",
    title = "View Jira Issue in Split Pane",
    category = "Atlassian",
    keywords = "jira atlassian twg ticket work item issue show read scrollback url",
    flag = "--jira",
  },
  {
    key = "c",
    name = "confluence_view_split",
    title = "View Confluence Page in Split Pane",
    category = "Atlassian",
    keywords = "confluence atlassian twg wiki page doc blog show read scrollback url",
    flag = "--confluence",
  },
}) do
  rex.action({
    name = a.name,
    title = a.title,
    category = a.category,
    keywords = a.keywords,
    run = url_picker(a.flag),
  })
  rex.bind("ctrl+b>v>" .. a.key, a.name)
end

-- ctrl+b o …: open something in a browser. u, r, p and c fuzzy-pick
-- from the focused block's scrollback (fzf-urls with a flag, see pick_urls) and
-- open in terminal-browser, with CTRL-B for the browser; f and l pick from the block's git repo.
--   u  any URL, each listed once (fzf-urls --url)
--   r  a GitHub repo, from any GitHub URL or reference (fzf-urls --repo)
--   p  a GitHub PR, from PR URLs and references (fzf-urls --pr)
--   c  a PR's checks tab (fzf-urls --checks)
--   f  a fuzzy-picked file, as a permalink (utils/.local/bin/fzf-gh-browse)
--   l  a fuzzy-picked line, as a permalink

local function gh_pick(mode, terminal_browser)
  return function(ctx)
    local command = { BASH, "-lc", 'fzf-gh-browse "$@"', "bash" }
    if terminal_browser then
      command[#command + 1] = "--terminal-browser"
      command[#command + 1] = ctx.block_id or ""
    end
    command[#command + 1] = mode
    rex.session.new_layer({
      bounds = { 0.1, 0.1, 0.8, 0.8 },
      focus = true,
      layout = rex.layout.block({
        flavor = "com.superlogical.terminal.shell",
        label = "gh-" .. mode,
        options = {
          shell = "none",
          cwd = block_cwd(ctx),
          command = command,
        },
      }),
    })
    return true
  end
end

-- Each one is an action too, so it's listed in the command palette (with its
-- keys) as well as bound. The palette groups them under their category, and
-- its search also matches their keywords (e.g. "ci" finds the checks tab).
for _, a in ipairs({
  {
    key = "u",
    name = "open_url",
    title = "Open URL in Browser",
    category = "Browser",
    keywords = "url link http web",
    run = url_picker("--url"),
  },
  {
    key = "r",
    name = "gh_open_repo",
    title = "GitHub: Open Repo in Browser",
    category = "GitHub",
    keywords = "github repository browse",
    run = url_picker("--repo"),
  },
  {
    key = "p",
    name = "gh_open_pr",
    title = "GitHub: Open PR in Browser",
    category = "GitHub",
    keywords = "github pull request review",
    run = url_picker("--pr"),
  },
  {
    key = "c",
    name = "gh_open_checks",
    title = "GitHub: Open PR Checks in Browser",
    category = "GitHub",
    keywords = "github ci actions build status failing",
    run = url_picker("--checks"),
  },
  {
    key = "f",
    name = "gh_open_file",
    title = "GitHub: Open File in Browser (Permalink)",
    category = "GitHub",
    keywords = "source link share",
    run = gh_pick("files"),
  },
  {
    key = "l",
    name = "gh_open_line",
    title = "GitHub: Open Line in Browser (Permalink)",
    category = "GitHub",
    keywords = "source link share blame",
    run = gh_pick("lines"),
  },
}) do
  rex.action({
    name = a.name,
    title = a.title,
    category = a.category,
    keywords = a.keywords,
    run = a.run,
  })
  rex.bind("ctrl+b>o>" .. a.key, a.name)
end

-- The Linear and GitHub views and opens above, in terminal-browser in a
-- best-fit split of the focused block. Command palette only, no keys.
for _, a in ipairs({
  {
    name = "linear_view_terminal_browser",
    title = "Linear: View Task",
    category = "Linear",
    keywords = "linear ticket task bug issue show read scrollback url",
    run = url_picker("--terminal-browser --linear"),
  },
  {
    name = "gh_terminal_browser_repo",
    title = "GitHub: Open Repo",
    category = "GitHub",
    keywords = "github repository browse",
    run = url_picker("--terminal-browser --repo"),
  },
  {
    name = "gh_terminal_browser_pr",
    title = "GitHub: Open PR",
    category = "GitHub",
    keywords = "github pull request review",
    run = url_picker("--terminal-browser --pr"),
  },
  {
    name = "gh_terminal_browser_checks",
    title = "GitHub: Open PR Checks",
    category = "GitHub",
    keywords = "github ci actions build status failing",
    run = url_picker("--terminal-browser --checks"),
  },
  {
    name = "gh_terminal_browser_file",
    title = "GitHub: Open File (Permalink)",
    category = "GitHub",
    keywords = "source link",
    run = gh_pick("files", true),
  },
  {
    name = "gh_terminal_browser_line",
    title = "GitHub: Open Line (Permalink)",
    category = "GitHub",
    keywords = "source link blame",
    run = gh_pick("lines", true),
  },
}) do
  rex.action({
    name = a.name,
    title = a.title .. " in Terminal Browser",
    category = a.category,
    keywords = "terminal-browser split pane " .. a.keywords,
    run = a.run,
  })
end

-- A Linear issue by ID in terminal-browser in a best-fit split, e.g.
-- `rex do linear_open_terminal_browser id=ENG-123`; without an id (the command
-- palette) it asks for one. The id reaches linear as an argument, never as
-- shell code.
rex.action({
  name = "linear_open_terminal_browser",
  title = "Linear: Open Task by ID in Terminal Browser",
  category = "Linear",
  keywords = "linear ticket task bug issue terminal-browser url split pane",
  args = { id = "string?" },
  run = function(ctx, args)
    local id, why = args and args.id, nil
    if not id or id == "" then
      id, why = rex.ui.input({
        title = "Open Linear Task in Terminal Browser",
        placeholder = "ENG-123",
        confirm = "Open",
      })
    end
    if id == nil then
      if why ~= "cancelled" then
        rex.log("warn", "linear terminal browser: " .. tostring(why))
      end
      return
    end
    id = id:match("^%s*(.-)%s*$")
    if id == "" then
      return
    end
    -- The pane closes with the browser; an unknown id stays on screen.
    local script = 'url=$(linear issue url "$1") && rex-terminal-browser open "$url"'
      .. " || read -rsn1 -p 'Press any key to close'"
    return program_open("split", "browser", BASH, "-c", script, "bash", id)(ctx)
  end,
})

-- ctrl+b l: go back to the block focused before this one, switching windows
-- if needed, like tmux's last-window (prefix+l) but for panes too. Pressing it
-- again comes back, so it toggles between the two. ctrl+b ctrl+l works too,
-- for when ctrl is still held.
--
-- Config can't handle events, so last-focus.lua records each session's focus
-- history, from keys, the mouse and the API alike, in a `rex do --all` beside
-- the server. It's started here unless it's already running; after editing
-- it, kill it (pkill -f last-focus.lua) and reload the config.
local last_focus_script = os.getenv("HOME") .. "/.config/rex/last-focus.lua"
local last_focus_dir = (
  os.getenv("XDG_STATE_HOME") or (os.getenv("HOME") .. "/.local/state")
) .. "/rex/last-focus"

-- rex isn't on the server's PATH (it's inside the app), so the launcher runs
-- its parent's binary: the server's own rex, which also keeps the watcher's
-- version in step with the server's. REX_SERVER, set in the server's
-- environment, points it at this server. The script's path reaches bash as
-- an argument, so the pgrep pattern in bash's own command line never matches
-- bash itself.
rex.exec.start({
  "bash",
  "-c",
  'pgrep -qf "rex do --all $1" || exec "$(ps -o comm= -p "$PPID")" do --all "$1"',
  "bash",
  last_focus_script,
}, { detach = true, stdout = false, stderr = false })

local function focus(ctx, block)
  rex.session.focus_block({
    session_id = ctx.session_id,
    block_id = block.block_id,
  })
  -- Focusing on the server doesn't move the app's view, so ask the app to
  -- show the block's window too.
  pcall(
    rex.client.queue,
    "session.select",
    { session_id = ctx.session_id, window_id = block.window_id }
  )
end

rex.action({
  name = "last_pane",
  title = "Go to Last Pane/Window",
  category = "Navigation",
  keywords = "previous recent back toggle tmux last-window last-pane jump",
  run = function(ctx)
    local f =
      io.open(last_focus_dir .. "/" .. ctx.session_id:gsub("[^%w%-]", "_"))
    if not f then
      return
    end
    local blocks = rex.session.list_blocks({ session_id = ctx.session_id })
    local placed = {}
    for _, b in ipairs((blocks and blocks.blocks) or {}) do
      if b.placement == "placed" then
        placed[b.block_id] = b
      end
    end
    -- The most recent block that isn't this one and is still open.
    for id in f:lines() do
      if id ~= ctx.block_id and placed[id] then
        f:close()
        focus(ctx, placed[id])
        return
      end
    end
    f:close()
  end,
})
rex.bind("ctrl+b>l", "last_pane")
rex.bind("ctrl+b>ctrl+l", "last_pane")

-- ctrl+b [: enter copy mode in the focused pane, as in tmux. ctrl+b ctrl+[
-- works too, for when ctrl is still held.
rex.bind("ctrl+b>[", "pane.copy_mode.enter")
rex.bind("ctrl+b>ctrl+[", "pane.copy_mode.enter")

-- ctrl+b q: quote reply. Pastes the selected text into the focused block's
-- prompt as a Markdown quote ("> " before each line), with a blank line before
-- the cursor, and before the quote if the cursor's line has text. Nothing is
-- submitted. ctrl+b ctrl+q works too, for when ctrl is still held.
-- Lua can't read the selection, so this copies it (pane.copy) and reads the
-- clipboard. A program that handles the mouse itself, such as Claude Code in
-- fullscreen, has its own selection that Rex can't see; those copy on select,
-- so the clipboard already holds the text. With nothing selected, it quotes
-- whatever was last copied.
local function quote(text)
  local lines, indent = {}, nil
  for line in (text:gsub("\r\n?", "\n") .. "\n"):gmatch("(.-)\n") do
    line = line:gsub("%s+$", "")
    -- Skip blank lines at the start.
    if line ~= "" or #lines > 0 then
      lines[#lines + 1] = line
    end
    if line ~= "" then
      local width = #line:match("^ *")
      indent = math.min(indent or width, width)
    end
  end
  while lines[#lines] == "" do
    lines[#lines] = nil
  end
  if #lines == 0 then
    return nil
  end
  for i, line in ipairs(lines) do
    lines[i] = line == "" and ">" or "> " .. line:sub(indent + 1)
  end
  return table.concat(lines, "\n")
end

-- Without bracketed paste each newline would submit a line, and a shell would
-- read "> word" as a redirect that truncates a file.
local function bracketed_paste(ctx)
  local result = rex.block.call("com.superlogical.terminal", "modes", {
    session_id = ctx.session_id,
    block_id = ctx.block_id,
  })
  for _, mode in ipairs((result and result.modes) or {}) do
    if mode.name == "bracketed_paste" then
      return mode.set
    end
  end
  return false
end

-- Whether there's text before the cursor on its line, judged by the column: an
-- agent's prompt or indent ("❯ ", "› ", "  ") is at most two columns wide.
local function cursor_after_text(ctx)
  local result, err = rex.call("com.superlogical.terminal.format", {
    session_id = ctx.session_id,
    block_id = ctx.block_id,
    args = { format = "vt", extra_cursor = true },
  })
  if err ~= nil then
    error(err, 0)
  end
  local column
  for found in result.content:gmatch("\27%[%d+;(%d+)H") do
    column = tonumber(found)
  end
  return (column or 1) > 3
end

-- The Rex app to copy from: the one that ran the action, else (for `rex do`,
-- where that is the CLI) the first app attached to the session.
local function app_client(ctx)
  local result = rex.call("client.list", {})
  local found
  for _, client in ipairs((result and result.clients) or {}) do
    if client.info and client.info.kind == "app" then
      if client.client_id == ctx.client_id then
        return client.client_id
      end
      for _, session_id in ipairs(client.session_ids or {}) do
        if session_id == ctx.session_id then
          found = found or client.client_id
        end
      end
    end
  end
  return found
end

rex.action({
  name = "quote_reply",
  title = "Quote Reply",
  description = "Paste the selected text into the prompt as a Markdown quote",
  category = "Agents",
  keywords = "quote reply selection selected text markdown blockquote cite",
  run = function(ctx)
    if not ctx.block_id then
      error("no focused block", 0)
    end
    if not bracketed_paste(ctx) then
      error("the focused program doesn't support bracketed paste", 0)
    end
    local client_id = app_client(ctx)
    if client_id then
      -- client.perform waits for the copy; rex.client.queue would run it only
      -- after this function returns.
      local _, err = rex.call("client.perform", {
        client_id = client_id,
        session_id = ctx.session_id,
        block_id = ctx.block_id,
        action = "pane.copy",
        timeout_ms = 2000,
      })
      if err ~= nil then
        error(err, 0)
      end
    end
    -- The server may have no locale, and pbpaste needs one to print UTF-8.
    local clip, err = rex.exec(
      { "/usr/bin/pbpaste" },
      { env = { LC_ALL = "en_US.UTF-8" }, timeout = 2 }
    )
    if clip == nil then
      error(err, 0)
    end
    local text = quote(clip.stdout)
    if not text then
      error("nothing selected or copied to quote", 0)
    end
    -- The line breaks are pasted on their own: Claude Code folds a long paste
    -- into a "[Pasted text]" placeholder, trailing newlines included.
    local parts = { text, "\n\n" }
    if cursor_after_text(ctx) then
      table.insert(parts, 1, "\n\n")
    end
    for _, part in ipairs(parts) do
      local _, paste_err = rex.call("block.event", {
        session_id = ctx.session_id,
        block_id = ctx.block_id,
        event = { type = "paste", payload = { text = part } },
      })
      if paste_err ~= nil then
        error(paste_err, 0)
      end
    end
    return true
  end,
})
rex.bind("ctrl+b>q", "quote_reply")
rex.bind("ctrl+b>ctrl+q", "quote_reply")

-- ctrl+b ?: list every binding (rex keymap) in a floating layer, paged with
-- less; q closes it. Rex has no "?" key name, so it's bound as shift+/.
-- Bindings to a Lua function show as client.key.forward.
rex.action({
  name = "show_keymap",
  title = "Show Keybindings",
  category = "Help",
  keywords = "keys keymap shortcuts bindings cheat sheet which-key",
  run = function()
    rex.session.new_layer({
      bounds = { 0.1, 0.1, 0.8, 0.8 },
      focus = true,
      layout = rex.layout.block({
        flavor = "com.superlogical.terminal.shell",
        label = "keymap",
        options = {
          shell = "none",
          command = { BASH, "-lc", "rex keymap --color always | less -R" },
        },
      }),
    })
    return true
  end,
})
rex.bind("ctrl+b>shift+/", "show_keymap")

-- Omnigent. ctrl+b m is a prefix for these; each is in the command palette
-- under Agents too.
--   r  run an agent              p  run an agent with a first prompt
--   b  background task           s  resume a past conversation
--   a  attach to a live session  e  export a session transcript
--   h  host status               w  open the web UI
--   u  usage and costs           l  list agents
--   i  list your hosts           o  run an agent on a host
-- The server is the configured one (`omnigent config set server=URL`), else a
-- local one already running: `omnigent config server` prints it. run --agent
-- and resume ignore that default and need --server, so commands that start
-- in a terminal go through OMNI_WITH_SERVER. bash -lic loads the profile so
-- omnigent and the harnesses it spawns have the usual PATH; every value
-- reaches bash as an argument, never as shell code.
local OMNIGENT = os.getenv("HOME") .. "/.local/bin/omnigent"
-- utils/.local/bin/omni-agents: the agents `run --agent` can start, built-ins
-- and the ones installed with `omnigent agent add`. It sets its own PATH.
local OMNI_AGENTS = os.getenv("HOME") .. "/.local/bin/omni-agents"
local OMNI_WITH_SERVER = "server=$(omnigent config server) && cmd=$1 && shift"
  .. ' && exec omnigent "$cmd" --server "$server" "$@"'

-- omnigent SUBCOMMAND ARGS... --server SERVER in a new window, in the focused
-- block's working directory.
local function omni_window(ctx, label, ...)
  local command = { BASH, "-lic", OMNI_WITH_SERVER, "bash" }
  for _, arg in ipairs({ ... }) do
    command[#command + 1] = arg
  end
  local _, err = rex.session.new_window({
    session_id = ctx.session_id,
    window_label = label,
    focus = true,
    layout = rex.layout.block({
      flavor = "com.superlogical.terminal.shell",
      label = label,
      options = { shell = "none", cwd = block_cwd(ctx), command = command },
    }),
  })
  if err ~= nil then
    error(err, 0)
  end
  return true
end

-- A shell script in a floating layer, with the list ARGS as "$1"...; the
-- layer closes when it exits, so scripts that print end in less or a keypress.
local function omni_float(ctx, label, script, args)
  local command = { BASH, "-lc", script, "bash" }
  for _, arg in ipairs(args) do
    command[#command + 1] = arg
  end
  local _, err = rex.session.new_layer({
    bounds = { 0.1, 0.1, 0.8, 0.8 },
    focus = true,
    layout = rex.layout.block({
      flavor = "com.superlogical.terminal.shell",
      label = label,
      options = { shell = "none", cwd = block_cwd(ctx), command = command },
    }),
  })
  if err ~= nil then
    error(err, 0)
  end
  return true
end

-- omnigent's output paged in a float. FORCE_COLOR keeps rich's colors
-- through the pipe.
local function omni_paged(label, ...)
  local args = { ... }
  return function(ctx)
    return omni_float(
      ctx,
      label,
      'FORCE_COLOR=1 omnigent "$@" 2>&1 | less -RS',
      args
    )
  end
end

-- The palette answer, or nil when there's none (logged unless cancelled).
local function answered(what, value, why)
  if value == nil and why ~= "cancelled" then
    rex.log("warn", what .. ": " .. tostring(why))
  end
  return value
end

-- Pick an agent; returns its name and id, or nil.
local function pick_omni_agent(title)
  local r, err = rex.exec({ OMNI_AGENTS, "--tsv" }, { timeout = 20 })
  if r == nil then
    error(err, 0)
  end
  if not r.ok then
    error("omni-agents: " .. r.stderr, 0)
  end
  local items, ids = {}, {}
  for line in r.stdout:gmatch("[^\n]+") do
    local name, harness, source, id =
      line:match("^([^\t]+)\t([^\t]*)\t([^\t]*)\t([^\t]*)")
    if name and not ids[name] then
      ids[name] = id
      items[#items + 1] = {
        id = name,
        subtitle = harness,
        detail = source == "user" and "yours" or "built-in",
        icon = source == "user" and "person" or "package",
      }
    end
  end
  local name, why = rex.ui.pick({
    title = title,
    placeholder = "Filter agents",
    items = items,
  })
  name = answered("omnigent agent", name, why)
  return name, name and ids[name]
end

-- An agent name from args, else picked; returns name and id (id is nil when
-- the name came from args).
local function omni_agent_arg(args, title)
  if args and args.agent and args.agent ~= "" then
    return args.agent
  end
  return pick_omni_agent(title)
end

-- Pick one of this host's sessions (omnigent host status), newest first;
-- returns its id, or nil.
local function pick_omni_session(title)
  local r, err = rex.exec(
    { OMNIGENT, "host", "status", "--sessions", "--json" },
    { timeout = 20 }
  )
  if r == nil then
    error(err, 0)
  end
  if not r.ok then
    error("omnigent host status: " .. r.stderr, 0)
  end
  local status, derr = rex.json.decode(r.stdout)
  if status == nil then
    error("omnigent host status: " .. derr, 0)
  end
  local sessions = {}
  for _, daemon in ipairs(status.daemons or {}) do
    for _, s in ipairs(daemon.sessions or {}) do
      if not s.archived then
        sessions[#sessions + 1] = s
      end
    end
  end
  table.sort(sessions, function(a, b)
    return (a.updated_at or 0) > (b.updated_at or 0)
  end)
  local items = {}
  for _, s in ipairs(sessions) do
    items[#items + 1] = {
      id = s.id,
      title = (s.title and s.title ~= "") and s.title or s.id,
      subtitle = (s.agent_name or s.harness or "?")
        .. " · "
        .. (s.workspace or ""),
      detail = s.status,
      icon = "terminal",
    }
  end
  local id, why = rex.ui.pick({
    title = title,
    placeholder = "Filter sessions",
    items = items,
  })
  return answered("omnigent session", id, why)
end

-- utils/.local/bin/omni-hosts: the hosts you own on the server, online first.
local OMNI_HOSTS = os.getenv("HOME") .. "/.local/bin/omni-hosts"

-- Pick one of your online hosts; returns its id and whether it's this
-- machine, or nil.
local function pick_omni_host(title)
  local r, err = rex.exec({ OMNI_HOSTS, "--tsv" }, { timeout = 20 })
  if r == nil then
    error(err, 0)
  end
  if not r.ok then
    error("omni-hosts: " .. r.stderr, 0)
  end
  local items, this, names = {}, {}, {}
  for line in r.stdout:gmatch("[^\n]+") do
    local id, name, status, here, sandbox =
      line:match("^([^\t]+)\t([^\t]*)\t([^\t]*)\t([^\t]*)\t([^\t]*)")
    if id and status == "online" then
      this[id] = here == "this"
      names[id] = name
      items[#items + 1] = {
        id = id,
        title = name .. (here == "this" and " (this machine)" or ""),
        subtitle = id .. (sandbox ~= "-" and (" · " .. sandbox) or ""),
        icon = here == "this" and "terminal" or "server",
      }
    end
  end
  local id, why = rex.ui.pick({
    title = title,
    placeholder = "Filter hosts",
    items = items,
  })
  id = answered("omnigent host", id, why)
  return id, id and this[id], id and names[id]
end

-- Default workspace per Omnigent host name, used when the workspace prompt
-- is left empty. The server's host record carries no home directory.
local OMNI_HOST_WORKSPACES = {
  -- rex host sandbox-twingate; its Omnigent host runs as user omnigent, which
  -- can't read /home/ubuntu (mode 750).
  ["ip-10-3-1-167"] = "/home/omnigent",
}

-- A prompt from args, else asked for.
local function omni_prompt_arg(args, title)
  if args and args.prompt and args.prompt ~= "" then
    return args.prompt
  end
  local text, why = rex.ui.input({
    title = title,
    placeholder = "What should it do?",
    confirm = "Send",
  })
  if text ~= nil and text:match("^%s*$") then
    return nil
  end
  return answered("omnigent prompt", text, why)
end

for _, a in ipairs({
  {
    key = "r",
    name = "omni_run_agent",
    title = "Omnigent: Run Agent…",
    keywords = "omni agent run start session harness polly debby",
    args = { agent = "string?" },
    run = function(ctx, args)
      local agent = omni_agent_arg(args, "Run Omnigent agent")
      if agent then
        return omni_window(ctx, "omni:" .. agent, "run", "--agent", agent)
      end
    end,
  },
  {
    key = "p",
    name = "omni_run_prompt",
    title = "Omnigent: Run Agent with Prompt…",
    keywords = "omni agent run start prompt message ask review",
    args = { agent = "string?", prompt = "string?" },
    run = function(ctx, args)
      local agent = omni_agent_arg(args, "Run Omnigent agent with a prompt")
      local prompt = agent and omni_prompt_arg(args, "Prompt for " .. agent)
      if prompt then
        return omni_window(
          ctx,
          "omni:" .. agent,
          "run",
          "--agent",
          agent,
          "-p",
          prompt
        )
      end
    end,
  },
  {
    -- session create needs the agent's id; with agent= from args it's looked
    -- up by name. The float shows the new session's id; a key closes it.
    key = "b",
    name = "omni_background",
    title = "Omnigent: Background Task…",
    keywords = "omni agent session create queue headless task fire forget",
    args = { agent = "string?", prompt = "string?" },
    run = function(ctx, args)
      local agent, id = omni_agent_arg(args, "Background task: agent")
      local prompt = agent and omni_prompt_arg(args, "Task for " .. agent)
      if not prompt then
        return
      end
      local script = 'omnigent session create --agent-id "$1" -m "$2"; '
        .. 'echo; read -rsn1 -p "Press any key to close"'
      if id == nil then
        script = "id=$(omni-agents --tsv"
          .. ' | awk -F"\\t" -v n="$1" \'$1 == n { print $4; exit }\') || exit; '
          .. '[ -n "$id" ] || { echo "No agent named $1"; read -rsn1; exit 1; }; '
          .. 'omnigent session create --agent-id "$id" -m "$2"; '
          .. 'echo; read -rsn1 -p "Press any key to close"'
        id = agent
      end
      return omni_float(ctx, "omni:" .. agent, script, { id, prompt })
    end,
  },
  {
    key = "s",
    name = "omni_resume",
    title = "Omnigent: Resume Conversation…",
    keywords = "omni resume conversation history continue past",
    run = function(ctx)
      return omni_window(ctx, "omni:resume", "resume")
    end,
  },
  {
    key = "a",
    name = "omni_attach",
    title = "Omnigent: Attach to Session…",
    keywords = "omni attach join live session running",
    run = function(ctx)
      local id = pick_omni_session("Attach to Omnigent session")
      if id then
        return omni_window(ctx, "omni:attach", "attach", id)
      end
    end,
  },
  {
    -- Written to ~/Downloads and revealed in Finder.
    key = "e",
    name = "omni_export",
    title = "Omnigent: Export Session…",
    keywords = "omni export session transcript jsonl save",
    run = function()
      local id = pick_omni_session("Export Omnigent session")
      if not id then
        return
      end
      local path = os.getenv("HOME") .. "/Downloads/" .. id .. ".jsonl"
      local r, err = rex.exec(
        { OMNIGENT, "session", "export", "--id", id, "--output", path },
        { timeout = 25 }
      )
      if r == nil then
        error(err, 0)
      end
      if not r.ok then
        error("omnigent session export: " .. r.stderr, 0)
      end
      rex.exec({ "/usr/bin/open", "-R", path })
      return { output = path }
    end,
  },
  {
    key = "h",
    name = "omni_host_status",
    title = "Omnigent: Host Status",
    keywords = "omni host daemon runner sessions status health",
    run = omni_paged("omni:host", "host", "status", "--sessions"),
  },
  {
    key = "w",
    name = "omni_web_ui",
    title = "Omnigent: Open Web UI",
    keywords = "omni web ui browser server dashboard",
    run = function()
      local r, err = rex.exec(
        { OMNIGENT, "config", "server" },
        { timeout = 15 }
      )
      if r == nil then
        error(err, 0)
      end
      if not r.ok then
        error("omnigent config server: " .. r.stderr, 0)
      end
      local url = r.stdout:match("^%s*(.-)%s*$")
      rex.exec({ "/usr/bin/open", url })
      return { output = url }
    end,
  },
  {
    key = "u",
    name = "omni_usage",
    title = "Omnigent: Usage & Costs",
    keywords = "omni usage cost spend tokens billing",
    run = omni_paged("omni:usage", "usage"),
  },
  {
    key = "l",
    name = "omni_list_agents",
    title = "Omnigent: List Agents",
    keywords = "omni agents list catalog installed",
    run = function(ctx)
      return omni_float(
        ctx,
        "omni agents",
        '"$1" 2>&1 | less -S',
        { OMNI_AGENTS }
      )
    end,
  },
  {
    key = "i",
    name = "omni_list_hosts",
    title = "Omnigent: List Hosts",
    keywords = "omni hosts machines remote sandbox list inventory",
    run = function(ctx)
      return omni_float(
        ctx,
        "omni hosts",
        '"$1" 2>&1 | less -S',
        { OMNI_HOSTS }
      )
    end,
  },
  {
    -- session create --host-id needs a workspace that's an absolute path on
    -- that host; for this machine it starts as the focused block's directory.
    -- The float shows the new session's id; a key closes it.
    key = "o",
    name = "omni_run_on_host",
    title = "Omnigent: Run Agent on Host…",
    keywords = "omni remote host machine sandbox session create placement",
    run = function(ctx)
      local host, here, host_name = pick_omni_host("Run on Omnigent host")
      if not host then
        return
      end
      local agent, agent_id = pick_omni_agent("Agent to run on the host")
      if not agent then
        return
      end
      local default = here and (block_cwd(ctx) or os.getenv("HOME"))
        or OMNI_HOST_WORKSPACES[host_name]
      local workspace, why = rex.ui.input({
        title = "Workspace on the host (absolute path)",
        placeholder = default or "/home/you/project",
        value = default,
        confirm = "Use this workspace",
      })
      workspace = answered("omnigent workspace", workspace, why)
      if not workspace then
        return
      end
      workspace = workspace:match("^%s*(.-)%s*$")
      if workspace == "" and default then
        workspace = default
      end
      if not workspace:match("^/") then
        error(
          "Workspace must be an absolute path on the host (e.g. /home/you/project), got: "
            .. (workspace == "" and "(empty)" or workspace),
          0
        )
      end
      local prompt = omni_prompt_arg(nil, "Task for " .. agent)
      if not prompt then
        return
      end
      -- Create the session, then attach. On this machine, `resume` opens
      -- native sessions in their TUI (`omnigent claude`/`pi`), else the
      -- generic `attach` REPL. On another host the CLI can't attach (native
      -- harnesses run in tmux there and the CLI needs its socket), so open
      -- the session in the web UI. On any failure the window stays open on
      -- the error until a key is pressed.
      local label = "omni:" .. agent
      local _, err = rex.session.new_window({
        session_id = ctx.session_id,
        window_label = label,
        focus = true,
        layout = rex.layout.block({
          flavor = "com.superlogical.terminal.shell",
          label = label,
          options = {
            shell = "none",
            cwd = block_cwd(ctx),
            command = {
              BASH,
              "-lic",
              [=[
server=$(omnigent config server)
if ! id=$(omnigent session create --server "$server" --host-id "$1" \
    --workspace "$2" --agent-id "$3" -m "$4" | tail -n1) || [[ -z "$id" ]]; then
  echo; read -rsn1 -p "Session create failed. Press any key to close"; exit 1
fi
url="${server%/}/c/$id"
echo "Session $id created: $url"
if [[ "$5" != local ]]; then
  rex open "$url" && exit 0
elif omnigent resume "$id" --server "$server" ||
  omnigent attach "$id" --server "$server"; then
  exit 0
fi
echo; read -rsn1 -p "Attach failed; open $url instead. Press any key to close"
]=],
              "bash",
              host,
              workspace,
              agent_id,
              prompt,
              here and "local" or "remote",
            },
          },
        }),
      })
      if err ~= nil then
        error(err, 0)
      end
      return true
    end,
  },
}) do
  rex.action({
    name = a.name,
    title = a.title,
    category = "Agents",
    keywords = "omnigent " .. a.keywords,
    args = a.args,
    run = a.run,
  })
  rex.bind("ctrl+b>m>" .. a.key, a.name)
end
