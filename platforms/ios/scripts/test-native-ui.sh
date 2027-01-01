#!/bin/bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 || ! "$1" =~ ^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$ ||
      ( $# -eq 2 && "$2" != "--large-text" ) ]]; then
    echo "Usage: npm run test:ios:ui -- <simulator-udid> [--large-text]" >&2
    exit 2
fi

device="$1"
ios_root="$(cd "$(dirname "$0")/.." && pwd)"
artifacts="$(mktemp -d "${TMPDIR:-/tmp}/iinpublic-ios-ui.XXXXXXXX")"
xcrun simctl bootstatus "$device" -b
xcrun simctl location "$device" set 37.3349,-122.0090
args=()
previous_size=""
if [[ "${2:-}" == "--large-text" ]]; then
    previous_size="$(xcrun simctl ui "$device" content_size)"
    xcrun simctl ui "$device" content_size accessibility-medium
    args+=(
        -only-testing:IinPublicUITests/NativeGUITests/testLaunchAndTabAccessibility
        -only-testing:IinPublicUITests/NativeGUITests/testTabBarAndEditorAfterIPadWindowResize
    )
else
    if ! xcrun simctl get_app_container "$device" com.apple.DocumentsApp data >/dev/null 2>&1; then
        xcrun simctl launch "$device" com.apple.DocumentsApp >/dev/null
    fi
    local_files="$(xcrun simctl get_app_container "$device" com.apple.DocumentsApp groups |
        awk -F '\t' '$1 == "group.com.apple.FileProvider.LocalStorage" { print $2 }')"
    if [[ ! -d "$local_files/File Provider Storage" ]]; then
        echo "Files local storage has not initialized on this simulator." >&2
        exit 1
    fi
    fixture="$local_files/File Provider Storage/IinPublicUITestAttachment.txt"
    if [[ ! -e "$fixture" ]]; then
        printf '%s\n' 'IinPublic native Talk attachment test.' > "$fixture"
    fi
    xcrun simctl addmedia "$device" "$ios_root/Assets.xcassets/LaunchLogo.imageset/LaunchLogo@3x.png"
fi

# Simulator launchd supplies the same offline configuration to XCTest and to a cold URL launch.
port_seed="$(printf '%s' "$device" | cksum | cut -d ' ' -f 1)"
port=$((20000 + port_seed % 20000))
setting_keys=(IINPUBLIC_LOCAL_PORT IINPUBLIC_HUB_GUN_URL IINPUBLIC_LAN_DISCOVERY_ENABLED)
setting_values=("$port" 'http://127.0.0.1:1/gun' 0)
previous_values=()
for key in "${setting_keys[@]}"; do
    previous_values+=("$(xcrun simctl spawn "$device" launchctl getenv "$key")")
done
restore_simulator() {
    for index in "${!setting_keys[@]}"; do
        if [[ -n "${previous_values[$index]}" ]]; then
            xcrun simctl spawn "$device" launchctl setenv "${setting_keys[$index]}" "${previous_values[$index]}" || true
        else
            xcrun simctl spawn "$device" launchctl unsetenv "${setting_keys[$index]}" || true
        fi
    done
    if [[ -n "$previous_size" ]]; then
        xcrun simctl ui "$device" content_size "$previous_size"
    fi
}
trap restore_simulator EXIT
for index in "${!setting_keys[@]}"; do
    xcrun simctl spawn "$device" launchctl setenv "${setting_keys[$index]}" "${setting_values[$index]}"
done

echo "Native GUI test evidence: $artifacts"
xcodebuild -project "$ios_root/IinPublic.xcodeproj" -scheme IinPublic \
    -destination "id=$device" -configuration Debug \
    -derivedDataPath "$ios_root/build-simulator-ui/$device" -parallel-testing-enabled NO \
    -resultBundlePath "$artifacts/IinPublic.xcresult" CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=- \
    "${args[@]+${args[@]}}" test
