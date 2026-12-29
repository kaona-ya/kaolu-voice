#!/bin/sh
# Compiles the real KaonaSpeechApp/KaonaClosingRule.swift for macOS and checks why the app is said to have closed, and
# what the log says of it. Needs the Swift compiler (Mac).
# Usage: sh apps/ios/scripts/test-closing-log.sh
set -eu
ios="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -swift-version 5 "$ios/KaonaSpeechApp/KaonaClosingRule.swift" "$ios/scripts/closing-log/main.swift" -o "$out/closing-log"
"$out/closing-log"
