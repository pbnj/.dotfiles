#!/bin/bash
# Build "Slack Bridge.app" into ~/Applications and open it.
#
# Usage: ./build.sh

set -euo pipefail

src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app="$HOME/Applications/Slack Bridge.app"
name=SlackBridgeMenu

# Built aside, so a failed build leaves the installed app alone.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
new="$tmp/app"
mkdir -p "$new/Contents/MacOS"
swiftc -O -swift-version 5 "$src/Bridge.swift" "$src/main.swift" \
	-o "$new/Contents/MacOS/$name"

cat >"$new/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>com.pbnj.slack-bridge-menu</string>
  <key>CFBundleName</key><string>Slack Bridge</string>
  <key>CFBundleExecutable</key><string>$name</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$new"

pkill -x "$name" && sleep 1
mkdir -p "$HOME/Applications"
rm -rf "$app"
mv "$new" "$app"
open "$app"
echo "Built and opened $app"
