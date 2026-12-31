# Install everything: brew bundle (from this directory)

# casks / binaries

cask "1password" # password manager
cask "1password-cli" # password manager
cask "firefox" # browser
cask "ghostty" # terminal
tap "abue-ammar/tinycast"
cask "abue-ammar/tinycast/tinycast", trusted: true # launcher + hotkeys + clipboard history + hyper key (caps lock)
tap "stablyai/orca"
cask "stablyai/orca/orca", trusted: true # agent development environment (orca.dev); not the plotly `orca` cask
cask "podman-desktop" # podman gui
cask "slack" # chat
cask "spotify" # music

# fonts

cask "font-sf-mono" # apple's monospace font

# essentials

brew "agent-browser", # browser automation cli for ai agents (uses system chrome)
     # link its claude code skill
     postinstall: 'mkdir -p ~/.claude/skills && ln -sfn "$(brew --prefix)/opt/agent-browser/libexec/skills/agent-browser" ~/.claude/skills/agent-browser'
brew "bash" # newer version of bash
brew "bash-completion" # completion for common tools & utilities
brew "coreutils" # core utilities
brew "curl" # curl
brew "direnv" # auto source .env files
brew "fzf" # fuzzy finder
brew "fd" # better find
brew "bat" # cat with syntax highlighting
brew "gh" # github cli
brew "git" # git cli
brew "git-extras" # extra git utils
brew "mpv" # media player (streams YouTube via yt-dlp, no ads)
brew "pre-commit" # git hook manager
brew "vim"
brew "yt-dlp" # YouTube/media extractor used by mpv

# language/framework specific utilities

brew "bun" # javascript/typescript runtime (runs the factory skill)
brew "gitleaks" # secret scanner
brew "hadolint" # docker linter
brew "helm" # cli for helm
brew "jq" # cli processor for json
brew "kubernetes-cli" # cli for k8s
brew "markdownlint-cli" # markdown linter
brew "mako" # markdown linter
brew "nmap" # network mapper
brew "pandoc" # universal document processor
brew "podman" # containers (first time: podman machine init --now)
brew "prettier" # formatter
brew "ripgrep" # better grep
brew "shellcheck" # shell/bash linter
brew "shfmt" # shell/bash formatter
brew "stow" # symlink farm manager
brew "tenv" # terraform/opentofu version manager
brew "tmux" # terminal multiplexer
brew "trivy" # security scanner
brew "trufflehog" # secret scanner

# extras

# brew "instrumenta/instrumenta/conftest" # configuration file tester using opa
# brew "vhs" # terminal gif generator
