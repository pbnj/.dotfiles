#!/usr/bin/env bash

# Author: Peter Benjamin
# Description: Split the current tmux pane like Rex's best-fit split: along its
#              longer side in pixels, then even out the affected split. Splits
#              right when the pane's size can't be read.
# Dependencies: tmux
# Usage: auto-balanced-split.sh PANE WIDTH HEIGHT CELL_WIDTH CELL_HEIGHT CWD

set -euo pipefail

pane=${1:?pane id required}
width=${2:-0}
height=${3:-0}
cell_width=${4:-0}
cell_height=${5:-0}
cwd=${6:-${HOME}}

# Rex's best_fit() uses the focused block's pixel dimensions. Terminal cells
# are usually taller than they are wide, so comparing character dimensions
# directly gives the wrong split near the square boundary.
direction=-h
if [[ ${width} =~ ^[0-9]+$ && ${height} =~ ^[0-9]+$ &&
  ${cell_width} =~ ^[0-9]+$ && ${cell_height} =~ ^[0-9]+$ ]] &&
  ((cell_width > 0 && cell_height > 0 && height * cell_height > width * cell_width)); then
  direction=-v
fi

new_pane=$(tmux split-window "${direction}" -P -F '#{pane_id}' -t "${pane}" -c "${cwd}")
tmux select-layout -E -t "${new_pane}"

# vim:sts=2:ts=2:sw=2:et