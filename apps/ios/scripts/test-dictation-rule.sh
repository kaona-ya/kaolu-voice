#!/bin/sh
# Compiles the real KaonaSpeechKeyboard/KaonaDictationRule.swift for macOS and checks what becomes of a dictation: written, kept
# or forgotten, as on Android. Needs the Swift compiler (Mac).
# Usage: sh apps/ios/scripts/test-dictation-rule.sh
set -eu
ios="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -swift-version 5 "$ios/KaonaSpeechKeyboard/KaonaDictationRule.swift" "$ios/scripts/dictation-rule/main.swift" -o "$out/dictation-rule"
"$out/dictation-rule"
