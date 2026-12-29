#!/bin/sh
# Compiles the real KaonaSpeechApp/KaonaSoundHandover.swift for macOS with a stand-in for the sound of iOS
# (scripts/sound-handover) and checks that the app never lets go of the sound that keeps it awake. Needs the Swift compiler (Mac).
# Usage: sh apps/ios/scripts/test-sound-handover.sh
set -eu
ios="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -swift-version 5 "$ios/KaonaSpeechApp/KaonaSoundHandover.swift" "$ios/scripts/sound-handover/main.swift" -o "$out/sound-handover"
"$out/sound-handover"
