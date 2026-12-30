#!/bin/sh
set -eu

repo_root="$(cd "$(dirname "$0")/../../.." && pwd)"
project="$repo_root/platforms/mobile/nodejs-project"
dist="$repo_root/dist"
destination="${CONFIGURATION_BUILD_DIR:?}/${UNLOCALIZED_RESOURCES_FOLDER_PATH:?}/nodejs-project"

for required in "$project/main.js" "$project/package.json" \
    "$project/node_modules/gun/gun.js" "$project/node_modules/gun/sea.js" \
    "$dist/embedded-mobile/server/node-app/embedded-node.js" \
    "$dist/web/index.html" "$dist/web/core-worker.js"; do
    if [ ! -f "$required" ]; then
        echo "error: Missing $required. Stage the shared mobile bundle and its dependencies first (platforms/mobile/README.md)." >&2
        exit 1
    fi
done

mkdir -p "$destination/dist/server" "$destination/dist/web" "$destination/public" "$destination/node_modules"
cp "$project/main.js" "$project/package.json" "$destination/"
rsync -a --delete "$project/node_modules/" "$destination/node_modules/"
rsync -a --delete --delete-excluded --exclude='*.map' "$dist/embedded-mobile/server/" "$destination/dist/server/"
rsync -a --delete --delete-excluded --exclude='*.map' "$dist/web/" "$destination/dist/web/"
rsync -a --delete --delete-excluded --exclude='/downloads/' "$repo_root/public/" "$destination/public/"

if [ "${CONFIGURATION:-}" = Debug ] && [ "${PLATFORM_NAME:-}" = iphonesimulator ]; then
    mkdir -p "$destination/device-tests"
    cp "$dist/device-tests/portable-jest-node.cjs" "$destination/device-tests/"
    cp "$repo_root/platforms/ios/tests/simulator-exchange.js" "$destination/device-tests/"
else
    rm -f "$destination/device-tests/portable-jest-node.cjs" "$destination/device-tests/simulator-exchange.js"
fi
