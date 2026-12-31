#!/usr/bin/env bash

# Author: Peter Benjamin
# Description: Quote selected/copied text into a tmux pane's prompt, matching
#              Rex's quote_reply: strip trailing whitespace and the common
#              leading indentation, prefix each line with "> ", and leave a
#              blank line before and after the quote. The source is the active
#              selection (stdin mode, used from copy-mode) or the newest tmux
#              paste buffer (buffer mode, used by the prefix binding).
# Dependencies: tmux, awk
# Usage: quote-reply.sh stdin|buffer PANE CURSOR_X

set -euo pipefail

mode=${1:-}
pane=${2:?target pane required}
cursor_x=${3:-0}

case "${mode}" in
stdin) selection=$(cat) ;;
buffer) selection=$(tmux save-buffer - 2>/dev/null) ;;
*) exit 2 ;;
esac

# Match the normalisation in Rex's quote(): CRLF and CR both become LF.
selection=${selection//$'\r\n'/$'\n'}
selection=${selection//$'\r'/$'\n'}

if ! quoted=$(printf '%s\n' "${selection}" | awk '
  {
    line = $0
    sub(/[[:space:]]+$/, "", line)
    # Skip blank lines at the start, as Rex does.
    if (line == "" && count == 0) next
    lines[count++] = line
    if (line != "") {
      match(line, /^ */)
      width = RLENGTH
      if (indent == "" || width < indent) indent = width
    }
  }
  END {
    while (count > 0 && lines[count - 1] == "") count--
    if (count == 0) exit 1
    for (i = 0; i < count; i++) {
      if (lines[i] == "") print ">"
      else printf "> %s\n", substr(lines[i], indent + 1)
    }
  }
'); then
  exit 0
fi

# Rex's cursor_after_text(): its prompt is at most two columns wide, and its
# cursor column is 1-based. tmux's cursor_x is 0-based, so text starts at 3.
prefix=
if [[ ${cursor_x} =~ ^[0-9]+$ ]] && ((cursor_x > 2)); then
  prefix=$'\n\n'
fi

buffer="quote-reply-$$"
trap 'tmux delete-buffer -b "${buffer}" 2>/dev/null || true' EXIT

# Keep the quote and its surrounding line breaks as separate paste events:
# Claude Code folds a long paste's trailing newlines into its paste
# placeholder. -p uses bracketed paste whenever the program requested it.
paste_part() {
  printf '%s' "$1" | tmux load-buffer -b "${buffer}" -
  tmux paste-buffer -p -d -b "${buffer}" -t "${pane}"
}

[[ -z ${prefix} ]] || paste_part "${prefix}"
paste_part "${quoted}"
paste_part $'\n\n'

# vim:sts=2:ts=2:sw=2:et