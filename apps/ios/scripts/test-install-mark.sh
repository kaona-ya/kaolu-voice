#!/bin/sh
# Compiles the real KaonaSpeechApp/KaonaInstallMark.swift and Shared/KaonaSyncRules.swift for macOS with a stand-in for the keychain
# (scripts/install-mark) and checks what the first launch keeps and clears. Needs the Swift compiler (Mac).
# Usage: sh apps/ios/scripts/test-install-mark.sh
set -eu
ios="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -swift-version 5 "$ios/KaonaSpeechApp/KaonaInstallMark.swift" "$ios/Shared/KaonaSyncRules.swift" "$ios/scripts/install-mark/main.swift" -o "$out/install-mark"
"$out/install-mark"
