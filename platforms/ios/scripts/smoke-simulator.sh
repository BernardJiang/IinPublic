#!/bin/bash
set -euo pipefail

if [[ $# -ne 1 || ! "$1" =~ ^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$ ]]; then
    echo "Usage: npm run test:ios:simulator -- <simulator-udid>" >&2
    exit 2
fi

device="$1"
ios_root="$(cd "$(dirname "$0")/.." && pwd)"
app="$ios_root/build-simulator/Build/Products/Debug-iphonesimulator/IinPublic.app"
bundle_id="com.iinpublic.app"
port=18089
base="http://127.0.0.1:$port"

if [[ ! -x "$app/IinPublic" ]]; then
    echo "Build the Debug simulator app first (platforms/mobile/README.md)." >&2
    exit 1
fi

xcrun simctl bootstatus "$device" -b
if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then
    echo "Simulator smoke port $port is already in use." >&2
    exit 1
fi

xcrun simctl install "$device" "$app"
log_dir=$(mktemp -d "${TMPDIR:-/tmp}/iinpublic-ios-smoke.XXXXXXXX")
console="$log_dir/console.log"
SIMCTL_CHILD_IINPUBLIC_LOCAL_PORT="$port" \
SIMCTL_CHILD_IINPUBLIC_HUB_GUN_URL="http://127.0.0.1:1/gun" \
SIMCTL_CHILD_IINPUBLIC_E2E_PORTABLE_CORE=1 \
SIMCTL_CHILD_LOG_LEVEL=info \
    xcrun simctl launch --console --terminate-running-process "$device" "$bundle_id" > "$console" 2>&1 &
launch_pid=$!

cleanup() {
    local status=$?
    xcrun simctl terminate "$device" "$bundle_id" >/dev/null 2>&1 || true
    kill "$launch_pid" 2>/dev/null || true
    wait "$launch_pid" 2>/dev/null || true
    if (( status == 0 )); then
        rm -f "$console"
        rmdir "$log_dir"
    else
        echo "Simulator app console is at $console" >&2
    fi
}
trap cleanup EXIT

# The smoke runner does not POST to the core. A successful request here is the
# WebView proving it can authenticate to the native node during boot.
deadline=$((SECONDS + 45))
until curl --noproxy '*' -fs --max-time 1 "$base/health" >/dev/null &&
    grep -Fq '"method":"POST","url":"/api/core","statusCode":200' "$console"; do
    if (( SECONDS >= deadline )) || ! kill -0 "$launch_pid" 2>/dev/null; then
        echo "The simulator WebView did not connect to the embedded core on $base." >&2
        exit 1
    fi
    sleep 1
done
echo "The simulator WebView connected to the embedded Node core."

project="$app/nodejs-project"
curl --noproxy '*' -fsS --max-time 10 "$base/" | cmp - "$project/dist/web/index.html"
curl --noproxy '*' -fsS --max-time 10 "$base/core-worker.js" | cmp - "$project/dist/web/core-worker.js"
curl --noproxy '*' -fsS --max-time 10 "$base/node_modules/gun/gun.js" | cmp - "$project/node_modules/gun/gun.js"
curl --noproxy '*' -fsS --max-time 10 "$base/node_modules/gun/sea.js" | cmp - "$project/node_modules/gun/sea.js"

curl --noproxy '*' -fsS --max-time 180 "$base/api/test/portable-core" | node -e '
    const fs = require("node:fs");
    const result = JSON.parse(fs.readFileSync(0, "utf8"));
    if (result.runtime !== "embedded-node" || !result.report?.total || result.report.failed !== 0 ||
        !result.jest?.passed || result.jest.failed !== 0) {
        console.error(JSON.stringify(result, null, 2));
        process.exit(1);
    }
    console.log(`iOS embedded Node ${result.node} passed ${result.report.total} core contracts and ${result.jest.passed} portable unit tests. Skipped ${result.jest.skipped} unit tests.`);
'
