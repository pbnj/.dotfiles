# shellcheck shell=bash
# vim: set ft=bash

# casks / binaries

brew install --cask 1password     # password manager
brew install --cask 1password-cli # password manager
brew install --cask docker        # containers
brew install --cask firefox       # browser
brew tap abue-ammar/tinycast
brew trust --cask abue-ammar/tinycast/tinycast
brew install --cask abue-ammar/tinycast/tinycast # launcher + hotkeys + clipboard history + hyper key (caps lock)
brew tap stablyai/orca
brew trust --cask stablyai/orca/orca
brew install --cask stablyai/orca/orca # agent development environment (orca.dev); not the plotly `orca` cask
brew install --cask slack         # chat
brew install --cask spotify       # music

# menu bar

brew tap FelixKratz/formulae
brew trust --formula felixkratz/formulae/sketchybar
brew install sketchybar # custom menu bar
brew install --cask font-sketchybar-app-font # app icons for sketchybar spaces

# fonts

brew install --cask font-sf-mono # apple's monospace font (mise run liga:sf-mono adds ligatures)
brew install --cask font-input   # input mono/sans/serif (mise run liga:input-mono adds ligatures)

# essentials

brew install agent-browser     # browser automation cli for ai agents (uses system chrome)
mkdir -p ~/.claude/skills && ln -sfn "$(brew --prefix)/opt/agent-browser/libexec/skills/agent-browser" ~/.claude/skills/agent-browser # its claude code skill
brew install bash              # newer version of bash
brew install bash-completion   # completion for common tools & utilities
brew install coreutils         # core utilities
brew install curl              # curl
brew install ddgr              # duckduckgo cli
brew install direnv            # auto source .env files
brew install docker            # docker cli
brew install fzf               # fuzzy finder
brew install fd                # better find
brew install fontforge         # font editor (mise run liga:* ligaturizes fonts with it)
brew install bat               # cat with syntax highlighting
brew install gh                # github cli
brew install git               # git cli
brew install git-extras        # extra git utils
brew install grep              # newer version of grep
brew install mpv               # media player (streams YouTube via yt-dlp, no ads)
brew install terminal-notifier # macOS notifications from the shell (reminder skill's LaunchAgent)
brew install pre-commit        # git hook manager
brew install tmux-mem-cpu-load # utility for showing mem & cpu load
brew install universal-ctags   # ctags
brew install vim
brew install yt-dlp            # YouTube/media extractor used by mpv

# language/framework specific utilities

brew install gitleaks         # secret scanner
brew install hadolint         # docker linter
brew install helm             # cli for helm
brew install jq               # cli processor for json
brew install kubernetes-cli   # cli for k8s
brew install markdownlint-cli # markdown linter
brew install mako             # markdown linter
brew install nmap             # network mapper
brew install pandoc           # universal document processor
brew install prettier         # formatter
brew install ripgrep          # better grep
brew install shellcheck       # shell/bash linter
brew install shfmt            # shell/bash formatter
brew install slides           # terminal presentation tool
brew install stow             # symlink farm manager
brew install tenv             # terraform/opentofu version manager
brew install tflint           # terraform linter
brew install tmux             # terminal multiplexer
brew install trivy            # security scanner
brew install trufflehog       # secret scanner

# extras

# brew install grex                             # regex generator
# brew install instrumenta/instrumenta/conftest # configuration file tester using opa
# brew install melody                           # regex generator
# brew install vhs                              # terminal gif generator
# brew install watchexec       # file watcher
