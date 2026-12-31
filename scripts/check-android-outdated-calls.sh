#!/usr/bin/env bash
# No code in the app file, ours or a library's, calls the screen-edge functions that Google Play reports as outdated
# (PLAY-2): "Your app uses deprecated APIs or parameters for edge-to-edge". For a file built with R8 (a release), which
# drops what nobody calls.
#   scripts/check-android-outdated-calls.sh <file.aab|file.apk> ...
set -euo pipefail
[ $# -gt 0 ] || { echo "usage: $0 <file.aab|file.apk> ..." >&2; exit 2; }
bad=0
for file in "$@"; do
  # The names of all called methods stand in the dex files as plain text.
  names="$(unzip -p "$file" '*.dex' 2>/dev/null | LC_ALL=C grep -aoE 'setContentView|set(StatusBar|NavigationBar|NavigationBarDivider)Color' | sort -u)" || true
  # Every app with a window calls setContentView: without it, the file was not read.
  grep -q setContentView <<<"$names" || { echo "[outdated-calls] $file: no app code found" >&2; exit 2; }
  found="$(grep -v setContentView <<<"$names" | tr '\n' ' ' || true)"
  if [ -n "$found" ]; then echo "[outdated-calls] $file calls: $found" >&2; bad=1; else echo "[outdated-calls] $file: none"; fi
done
exit $bad
