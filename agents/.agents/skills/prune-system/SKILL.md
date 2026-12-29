---
name: prune-system
description:
  Reclaim disk space on this Mac. Measures with mo (Mole), then prunes
  package-manager caches (brew, npm, go, cargo/rust, uv, mise, pipenv
  virtualenvs), container runtimes and their VMs (docker, podman, colima, lima,
  orbstack), temp dirs, build output (target, node_modules, .terraform), Xcode
  DerivedData, ~/.cache, old tool versions, and finished git worktrees. Use when
  the user asks to prune, clean up, free space, or reclaim disk, or says the
  disk is full.
---

# Prune system

Work in three phases: measure, preview, then delete. Ask before anything that is
not a cache. Report the space freed per step.

## 1. Measure

- Measure with Mole's `mo analyze --json <dir>`, never plain `mo analyze`:
  without `--json` it opens an interactive TUI. It lists the directory's
  entries, largest first. Print them readably with:
  `mo analyze --json <dir> | jq -r '.entries[] | "\(.size / 1048576 | floor)M\t\(.path)"' | head -20`
- Start with `~` for top-level home usage, then drill into `~/.cache`,
  `~/.local`, `~/Library/Caches` and `~/Library/Developer`, one call each. Fall
  back to `du -sh` if `mo` is missing (`brew install mole`).
- Note the free space before and after: `df -h /System/Volumes/Data`.
- Look outside `~` before pruning anything. Caches are often a small share of
  the disk. Size these too:
  - `/private/tmp` and the per-user temp dir, `$(getconf DARWIN_USER_TEMP_DIR)`
    (`.../T/`), plus its sibling `.../X/`. See "Temp dirs" in section 3.
  - `/Applications`, `/opt`, `/Library` and `/private/var`.
  - Container VM disks. See "Containers" in section 2.
- Give each `du` a `timeout` and run separate trees in parallel. The temp dir
  can hold hundreds of thousands of entries, so size it in the background.
- Compare the total found with the used space from `df`. If a large part is
  missing, say so and give the user a `sudo du -xsh` command for the unreadable
  places (`.Spotlight-V100`, `.fseventsd`, other users' homes). Do not guess.

### Work from the target

If the user gives a target (for example "50% used"), convert it to GB to free.
Clear the safe caches, and if they cannot reach it, say so early and present the
largest items from section 3 as one sized list to approve. If the whole list
still falls short, say that too.

## 2. Caches (safe to clear; re-downloaded on demand)

Preview first where the tool supports it, then run the real command.

| Target             | Measure                                                                                                       | Preview                       | Prune                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Homebrew           | `du -sh "$(brew --cache)"`                                                                                    | `brew cleanup -n --prune=all` | `brew cleanup --prune=all`                                                                                               |
| npm                | `du -sh ~/.npm`                                                                                               | (none)                        | `npm cache clean --force` (leaves about 2G; that is normal)                                                              |
| Go modules         | `du -sh "$(go env GOMODCACHE)"`                                                                               | (none)                        | `go clean -modcache`                                                                                                     |
| Go build           | `du -sh "$(go env GOCACHE)"`                                                                                  | (none)                        | `go clean -cache`                                                                                                        |
| Rust registry      | `du -sh ~/.cargo/registry`                                                                                    | (none)                        | `rm -rf ~/.cargo/registry/cache ~/.cargo/registry/src` (re-extracted on build)                                           |
| uv                 | `uv cache dir` then `du -sh`                                                                                  | `uv cache prune --dry-run`    | `uv cache prune` (or `uv cache clean` for everything)                                                                    |
| mise               | `du -sh ~/.local/share/mise ~/Library/Caches/mise`                                                            | `mise prune --dry-run`        | `mise prune --yes` (plain `mise prune` fails without a TTY); `mise cache prune`                                          |
| Containers         | See "Containers" below                                                                                        |                               | See "Containers" below                                                                                                   |
| Poetry             | `du -sh ~/Library/Caches/pypoetry`                                                                            | (none)                        | `rm -rf ~/Library/Caches/pypoetry/{cache,artifacts}`. Never delete `virtualenvs` there: those are live envs              |
| Yarn               | `du -sh ~/Library/Caches/Yarn`                                                                                | (none)                        | `yarn cache clean`, or `rm -rf ~/Library/Caches/Yarn/*` if `yarn` is missing                                             |
| npx                | `du -sh ~/.npm/_npx`                                                                                          | (none)                        | Delete each `~/.npm/_npx/*/` that `pgrep -f <dir>` shows is not in use                                                   |
| Playwright         | `du -sh ~/Library/Caches/ms-playwright`                                                                       | (none)                        | `rm -rf ~/Library/Caches/ms-playwright` (browsers re-download with `playwright install`)                                 |
| Old tool versions  | See "Old tool versions" below                                                                                 |                               | See "Old tool versions" below                                                                                            |
| pipenv virtualenvs | `du -sh ~/.local/share/virtualenvs`                                                                           | (see section 3)               | Orphans only by default (see section 3); all envs only if asked. Rebuild a live one with `pipenv install` in its project |
| Xcode              | `du -sh ~/Library/Developer/Xcode/DerivedData`                                                                |                               | Delete DerivedData (rebuilt automatically)                                                                               |
| Browser caches     | `du -sh ~/Library/Caches/{BraveSoftware,Firefox,Google,Mozilla,com.apple.Safari,Microsoft\ Edge} 2>/dev/null` | (none)                        | See "Browser caches" below                                                                                               |
| ~/.cache           | `mo analyze --json ~/.cache`                                                                                  |                               | List the largest entries and ask before deleting any                                                                     |

Notes:

- `brew prune` is not a Homebrew command. Use `brew cleanup`.
- `uv cache clean` waits for running `uv` processes and then gives up. Run it in
  the background with `UV_LOCK_TIMEOUT=540`. Do not use `--force`: it can break
  the running process.

### Containers

Check for every runtime, not just Docker. A VM-based runtime keeps its data in a
disk image that can grow by tens of GB in a day.

1. Find what is installed and running. A stopped or uninstalled runtime can
   still own a large disk, so check the data dirs as well as the CLIs:

   ```bash
   for c in docker podman colima limactl orb nerdctl container; do command -v $c; done
   docker context ls; podman machine list; colima list; limactl list
   du -sh ~/.local/share/containers ~/.colima ~/.lima ~/.orbstack \
     ~/Library/Containers/com.docker.docker \
     ~/Library/Group\ Containers/*.dev.orbstack \
     ~/Library/Application\ Support/com.apple.container \
     ~/Library/Caches/{lima,colima} 2>/dev/null
   ```

   Use `du`, not `ls -l`: disk images are sparse, so `ls` shows the maximum
   size. `docker` may point at Colima, OrbStack or Podman; the context says
   which, so do not count or prune the same engine twice.

2. Measure and prune each running engine. Ask before the `-a` form, which
   removes every image no container uses.

   | Runtime                            | Measure                                 | Prune                                                                       |
   | ---------------------------------- | --------------------------------------- | --------------------------------------------------------------------------- |
   | Docker (Desktop, Colima, OrbStack) | `docker system df`                      | `docker builder prune`, `docker image prune` (dangling), then `-a` if asked |
   | Podman                             | `podman system df`                      | `podman image prune` (dangling), then `-a` if asked                         |
   | Lima, Colima downloads             | `du -sh ~/Library/Caches/{lima,colima}` | `limactl prune`, `colima prune` (VM images re-download)                     |

   Never pass `--volumes` or prune volumes without asking: they hold data such
   as databases.

3. Check that the host got the space back. Pruning frees space inside the VM,
   but the disk image may not shrink. Compare `du` on the image before and
   after. If it did not shrink, trim it: `podman machine ssh sudo fstrim -av`,
   `colima ssh -- sudo fstrim -av` or `limactl shell <vm> sudo fstrim -av`.
4. If the image is still far larger than its contents, offer to recreate the VM
   (`podman machine rm`, `colima delete`, `limactl delete`). This permanently
   deletes every image, container and volume in it, so list them and ask first.
5. Data with no matching CLI is orphaned. Confirm, then delete it.
6. Report runtimes that are installed but stopped, with their disk size. Do not
   start one just to prune it without asking.

### Old tool versions

Keep the version in use and anything a project pins.

- **Claude Code** (`~/.local/share/claude/versions`): keep `claude --version`
  and any version a running `claude` process has open (`lsof -p <pid>`).
- **Copilot** (`~/.copilot/pkg/*`, `~/Library/Caches/copilot/pkg/*`): keep the
  newest in each dir. Skip if `copilot` is running.
- **rustup**: `rustup toolchain list`. Keep `stable`, the default, and any
  channel named in a `rust-toolchain*` file. Remove with
  `rustup toolchain uninstall`.
- **uv Python**: `uv python list --only-installed`. Keep the highest patch of
  each minor version and any in use. Remove with `uv python uninstall`. Existing
  venvs built on a removed version stop working, so ask first.

### Browser caches

Only the cache under `~/Library/Caches` is cleared. Never touch
`~/Library/Application Support/<browser>` or a Firefox profile in
`~/Library/Application Support/Firefox`: those hold history, cookies, logins and
extensions.

1. Check whether each browser is running:
   `pgrep -x "Brave Browser" "Google Chrome" firefox "Microsoft Edge" Safari`. A
   running browser rewrites its cache as you delete it, and may misbehave. Ask
   the user to quit it, or skip that browser and say so.
2. Delete only the cache contents:
   - Chromium browsers (Brave, Chrome, Edge): `rm -rf` the `Cache` and
     `Code Cache` dirs in each profile, e.g.
     `~/Library/Caches/BraveSoftware/Brave-Browser/*/{Cache,"Code Cache"}`,
     `~/Library/Caches/Google/Chrome/*/{Cache,"Code Cache"}`,
     `~/Library/Caches/Microsoft\ Edge/*/{Cache,"Code Cache"}`.
   - Firefox:
     `rm -rf ~/Library/Caches/Firefox/Profiles/*/{cache2,startupCache,thumbnails}`.
     Leave `safebrowsing` and `settings`.
   - Safari: `~/Library/Caches/com.apple.Safari` is protected by macOS privacy
     controls and is usually small. Skip it unless it is large, and then tell
     the user to use Safari > Settings > Advanced > Show features for web
     developers, then Develop > Empty Caches.
3. With the browser closed, also delete its `code_sign_clone.*` dirs under
   `$(dirname "$(getconf DARWIN_USER_TEMP_DIR)")/X/<bundle id>.code_sign_clone/`.
   Zoom and other apps leave them too. They are copy-on-write clones of the app,
   so `du` overstates them (18G shown, 3G freed): report the change in `df`.
4. Report the space freed per browser. Pages load slower until the cache
   refills.

## 3. Build output and project dirs (ask first)

- Find `target/`, `node_modules/`, `.venv/` and `.terraform/` under
  `~/Projects`, `~/worktrees` and `~/orca/workspaces` with
  `mo analyze --json ~/Projects` (then drill into the largest repos) or
  `find ~/Projects -maxdepth 4 -name node_modules -prune`.
- Show sizes and the owning repo. Delete only on confirmation. Prefer
  `cargo clean` and `npm prune` where those tools apply.
- `.terraform/` holds downloaded providers and modules, often 500M to 1G each.
  Skip it while `terraform` or `tofu` is running. Check for a local
  `.terraform/terraform.tfstate`: it records the backend and selected workspace,
  so tell the user the repo needs `terraform init` (and `workspace select`)
  again.

### Temp dirs

Agents and test suites leave work here, and macOS does not reliably clear it.

1. Size `/private/tmp` and `T=$(getconf DARWIN_USER_TEMP_DIR)`. Group entries by
   name prefix and count them: many small dirs can add up to tens of GB.
2. Random-named `tmp????????` dirs (Python `mkdtemp`) can go in bulk once the
   user approves, if they are over 24 hours old and not open:

   ```bash
   T=$(getconf DARWIN_USER_TEMP_DIR); W=$(mktemp -d)
   lsof -nP -u "$USER" 2>/dev/null > "$W/lsof"; wc -l < "$W/lsof"  # 0 means lsof failed: stop
   { echo __none__; grep -oE '/T/tmp[a-z0-9_]{8}' "$W/lsof" | sed 's#^/T/##' | sort -u; } > "$W/inuse"
   find "$T" -mindepth 1 -maxdepth 1 -type d -user "$USER" -name 'tmp????????' -mmin +1440 \
     | sed 's#.*/##' | grep -E '^tmp[a-z0-9_]{8}$' | grep -vxFf "$W/inuse" > "$W/del"
   wc -l < "$W/del"
   # after approval, in the background:
   (cd "$T" && tr '\n' '\0' < "$W/del" | nice xargs -0 -P4 -n500 rm -rf)
   ```

3. Named dirs (`sec1234.AbC`, `svm7`, `tmp.XXXXXXXXXX`) are usually someone's
   work. List them with size and date, and ask about each one. Before deleting,
   check for:
   - open files and running processes: `lsof` and `pgrep -fl <dir>`
   - files written in the last hour:
     `find <dir> -type f -mmin -60 ! -path '*/.git/index'` (`git status`
     rewrites the index, so your own checks would otherwise look like live work)
   - git repos inside with uncommitted, stashed or unpushed work:
     `git log --oneline --branches HEAD --not --remotes`

   If any check hits, report it and wait. Offer `git bundle` for unpushed
   commits.

4. If thousands of new dirs appear each day, find the source: sample their
   contents, then search the repos for a matching `mkdtemp` call. Report it,
   since fixing the leak matters more than deleting the output again.

### Trash (`~/.Trash`)

Emptying the Trash is permanent, and the Trash holds user files, not caches.
List what is in it before asking.

1. Size it and list the largest items: `du -sh ~/.Trash` then
   `du -sh ~/.Trash/* ~/.Trash/.[!.]* 2>/dev/null | sort -h | tail`.
2. Show the list and ask for confirmation. Skip this when the user asked to
   empty the Trash.
3. Empty it through Finder so locked items and items on external volumes are
   handled: `osascript -e 'tell application "Finder" to empty trash'`. If Finder
   times out (`-1712`), it may still be working: check
   `osascript -e 'tell application "Finder" to count items of trash'` before
   retrying. If Finder is unavailable, fall back to
   `rm -rf ~/.Trash/* ~/.Trash/.[!.]*`. That needs Full Disk Access for the
   terminal, and it does not touch `/Volumes/*/.Trashes`.
4. Report the space freed.

### Rust build output (`cargo clean`)

`target/` is build output: untracked, rebuilt by the next `cargo build`, so it
is safe to clear even in a worktree with uncommitted changes or unpushed
commits. The only cost is a slow first rebuild.

One active repo can hold close to 20G, so always include this in the sized list.

1. Find every Cargo `target/` under `~/Projects`, worktrees included. Worktrees
   sit at `<owner>/<repo>/.worktrees/<name>/`, deeper than a shallow `find`
   reaches, so do not cap the depth:
   `find ~/Projects -type d -name target -prune -exec test -f '{}/../Cargo.toml' \; -print`
2. Size each with `du -sh` and report the total.
3. Run `cargo clean --manifest-path <dir>/Cargo.toml` for each (where `<dir>` is
   the parent of `target/`). If `cargo` is missing or fails (for example a
   toolchain in `rust-toolchain.toml` that is not installed), fall back to
   `rm -rf <dir>/target`.
4. Report the space freed per repo.

### Pipenv virtualenvs (`~/.local/share/virtualenvs`)

Each env has a `.project` file holding the project path it was made for.

1. Flag orphans: an env is an orphan when its `.project` path no longer exists
   (often `/tmp` probes or deleted worktrees). Loop over
   `~/.local/share/virtualenvs/*/`, read `.project`, and test `[ ! -e "$p" ]`.
2. Show orphan count and size. On confirmation, `rm -rf` the orphan dirs only.
3. Live envs (project exists) are not caches. Remove them only if the user asks
   for all of them. A removed env is rebuilt with `pipenv install` in its
   project, using `Pipfile.lock`.
4. Do not use `pipenv --rm` for orphans: it needs the project to still exist.

## 4. Git worktrees (ask first; never force)

Worktrees live under `<repo>/.worktrees/`, `<repo>/.claude/worktrees/`,
`~/worktrees/` and `~/orca/workspaces/<repo>/`. `git worktree list` on the main
repo shows them all, wherever they are. Never remove one an agent is working in
(`orca worktree ps` for Orca); remove Orca ones with
`orca worktree rm --worktree path:<path>` so Orca's own records stay right.

1. List them: `git -C <repo> worktree list --porcelain`, and size each with
   `du -sh`.
2. For each candidate, check safety:
   - `git -C <wt> status --porcelain` must be empty (no uncommitted changes).
   - Its branch has been merged or pushed: `git -C <repo> branch -vv` should
     show no `[ahead N]`, and `gh pr view <branch> --json state` should show
     MERGED or CLOSED.
3. Show the list of safe-to-remove worktrees with sizes. Ask for confirmation.
4. Remove with `git -C <repo> worktree remove <path>` (no `--force`). Then
   `git -C <repo> worktree prune`.
5. Never delete a worktree that has uncommitted changes or unpushed commits.
   Report it and skip it.

## 5. Report

Give before and after `df -h /System/Volumes/Data` and a short per-step table of
space freed. Name anything skipped and why. When running a prune script, write
its full output to a file and read that: piping it through `tail` loses the
results table, and a second run shows nothing freed.
