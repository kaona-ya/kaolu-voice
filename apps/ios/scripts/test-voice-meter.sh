#!/bin/sh
# Compiles the real KaonaSpeechApp/KaonaVoiceMeter.swift for macOS and checks the level
# that moves the light of the dictation card. Needs the Swift compiler (Mac).
# Usage: sh apps/ios/scripts/test-voice-meter.sh
set -eu
ios="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -swift-version 5 "$ios/KaonaSpeechApp/KaonaVoiceMeter.swift" "$ios/scripts/voice-meter/main.swift" -o "$out/voice-meter"
"$out/voice-meter"
