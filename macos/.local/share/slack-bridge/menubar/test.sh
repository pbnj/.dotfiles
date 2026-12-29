#!/bin/bash
# Test the menu bar app's logic. It doesn't touch the real bridge.

set -euo pipefail

src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
swiftc -swift-version 5 "$src/Bridge.swift" "$src/tests/main.swift" -o "$tmp/test"
"$tmp/test"
