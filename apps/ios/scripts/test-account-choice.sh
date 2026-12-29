#!/bin/sh
# Compiles the real Shared/KaonaIdClient.swift for macOS with in-memory stand-ins (scripts/account-choice) and
# checks what is exchanged with the Kaolu Account before and after an answer. Needs the Swift compiler (Mac).
# Usage: sh apps/ios/scripts/test-account-choice.sh
set -eu
ios="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -parse-as-library -emit-module -emit-library -static -module-name UIKit \
  -emit-module-path "$out/UIKit.swiftmodule" -o "$out/libUIKit.a" "$ios/scripts/account-choice/UIKit.swift"
swiftc -swift-version 5 -suppress-warnings -D KAONA_MAIN_APP -I "$out" -L "$out" -lUIKit \
  "$ios/Shared/KaonaIdClient.swift" "$ios/Shared/KaonaSyncRules.swift" "$ios/scripts/account-choice/Stubs.swift" "$ios/scripts/account-choice/main.swift" \
  -o "$out/account-choice"
"$out/account-choice"
