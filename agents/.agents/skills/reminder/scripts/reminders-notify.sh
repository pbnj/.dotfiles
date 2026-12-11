#!/bin/bash
# Send a macOS notification for each open reminder in ~/.agents/REMINDERS.md that has
# come due. Runs every minute from the LaunchAgent com.pbnj.reminders-notify.
#   due:YYYY-MM-DDTHH:MM  notifies at that time.
#   due:YYYY-MM-DD        notifies at $REMINDERS_DAY_HOUR (default 09:00) that day.
# Each (due, text) pair notifies once. Snoozing changes due: and makes the item eligible again.
set -euo pipefail
f="${REMINDERS_FILE:-$HOME/.agents/REMINDERS.md}"
state="${REMINDERS_STATE:-$HOME/.local/state/reminders/notified}"
day_hour="${REMINDERS_DAY_HOUR:-09:00}"
notifier="${TERMINAL_NOTIFIER:-/opt/homebrew/bin/terminal-notifier}"
[[ -f $f && -x $notifier ]] || exit 0
mkdir -p "$(dirname "$state")"; touch "$state"

today=$(date +%F) now=$(date +%FT%H:%M)

# Emit "key<TAB>when<TAB>text<TAB>url" for each open item that is due now.
due_items=$(awk -v t="$today" -v n="$now" -v dh="$day_hour" '
  /^## Done/ {exit}
  /^- \[ \] / && match($0, /due:[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2})?/) {
    d = substr($0, RSTART+4, RLENGTH-4); day = substr(d, 1, 10); timed = length(d) > 10
    fire = timed ? (d <= n) : (day < t || (day == t && substr(n, 12) >= dh))
    if (!fire) next
    line = $0; sub(/^- \[ \] /, "", line)
    key = line; sub(/ *\(added:[^)]*\).*$/, "", key)          # due + text identify the item
    text = line; sub(/^due:[^ ]+ */, "", text)
    url = ""; if (match(text, /\]\(https?:[^)]+\)/)) url = substr(text, RSTART+2, RLENGTH-3)
    gsub(/ *\[[^]]*\]\([^)]*\)/, "", text)                    # drop markdown links
    sub(/ *\(added:[^)]*\).*$/, "", text)                     # drop metadata tail
    if (day < t) when = "overdue since " day
    else if (timed && d < n) when = "overdue since " substr(d, 12)
    else when = timed ? "due " substr(d, 12) : "due today"
    gsub(/\t/, " ", text)
    print key "\t" when "\t" text "\t" url }' "$f")

new_state=""
while IFS=$'\t' read -r key when text url; do
  [[ -z $key ]] && continue
  new_state+="$key"$'\n'
  grep -qxF -- "$key" "$state" && continue
  args=(-title "⏰ Reminder · $when" -message "$text" -sound default
        -group "reminder-$(printf %s "$key" | shasum | cut -c1-12)")
  [[ -n $url ]] && args+=(-open "$url")
  "$notifier" "${args[@]}" >/dev/null 2>&1 || echo "$(date +%FT%T) notify failed: $key" >&2
done <<<"$due_items"

# Keep only keys still due, so the state file stays small. Done, deleted and
# snoozed items fall out of it.
printf %s "$new_state" > "$state.tmp" && mv "$state.tmp" "$state"
