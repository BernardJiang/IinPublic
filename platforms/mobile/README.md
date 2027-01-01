# IinPublic Mobile (Android + iOS via nodejs-mobile)

Both mobile apps embed a real Node runtime (via
[nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile)) that runs the
**same** embedded local node as desktop (`dist/server/node-app/embedded-node.js`).

```
┌─────────────────────────── device ───────────────────────────┐
│  WebView (system)            nodejs-mobile (embedded Node)     │
│  ┌─────────────────┐         ┌──────────────────────────────┐ │
│  │ reused web SPA  │  HTTP/  │ embedded-node → src/server    │ │
│  │ (dist/web)      │ ◄─────► │  · Gun peer + radisk on-device│ │
│  │ UI only         │  ws://  │  · dials hub: discovery only  │ │
│  └─────────────────┘ 127.0.0.1│  · serves dist/web           │ │
│                              └──────────────┬───────────────┘ │
└──────────────────────────────────────────────│───────────────┘
                                                │ discovery/signaling
                                        ┌───────▼────────┐
                                        │  public hub    │
                                        └───────┬────────┘
                                                │ direct P2P (Gun mesh)
                                        ┌───────▼────────┐
                                        │   other peers  │
                                        └────────────────┘
```

Key property: the **Node process is the peer**, the WebView is UI-only. So
WKWebView's limited WebRTC does not block P2P — the mesh/transport lives in Node.

## Shared Node project — `nodejs-project/`

`main.js` is the nodejs-mobile entry. At build time both platforms stage:
- `platforms/mobile/nodejs-project/` (this dir — `main.js` + `package.json`, whose one real
  dependency is `gun`; see below for why), and
- `dist/embedded-mobile/server` (ONE bundled file, not the whole `dist/server` tree) + `dist/web`

into the app's bundle/assets. Build those first from the repo root:

```bash
npm run mobile:stage   # = build:web + build:server + build:embedded-mobile
```

**Why the server half is a single bundled file, not the raw `dist/server` tree:**
`NodeBridge.kt`'s `unpackIfNeeded` copies staged assets out of the read-only APK into the app's
writable sandbox ONE FILE AT A TIME via the Android `AssetManager` — `MainActivity.kt`'s own
comment already documents this costing 30–45 seconds on first launch. The unbundled
`dist/server` tree plus a separate `npm install` of express/gun/socket.io/helmet/cors/
bonjour-service/uuid and their transitive dependencies is 1000+ small files; collapsing the
server's own `require()` graph into one file (`scripts/build-embedded-mobile.js`, esbuild)
removes nearly all of that count, and also removes the per-*launch* (not just first-launch) cost
of Node's CommonJS resolver walking many small files on the mobile filesystem. Verify a change
to that script with `npm run smoke:embedded-node-mobile` — it boots the actual bundled artifact
in the same layout (`node_modules/gun` staged as a sibling, data dir == install dir) a real
device would and asserts `/health`, `/`, `/core-worker.js`, and both `gun.js`/`sea.js` (the two files
the browser Worker `importScripts()`) all serve correctly. `gun` stays a real dependency here —
not bundled away — because those last two are static HTTP file responses to the browser's own
Worker, not a server-side `require()`; bundling the *server's* code can never eliminate them (see
that script's header comment for the full detail, including why `Gun.serve`'s own `__dirname`
-based fallback for this stops working once bundled, and why the explicit
`express.static('/node_modules/gun', …)` route in `http-bootstrap.ts` is what actually serves it
here).

## Android

Native sources live in `android/` (extended in this change):
- `MainActivity.kt` — WKWebView equivalent; waits for the node port, loads UI.
- `NodeForegroundService.kt` — foreground service hosting the embedded node.
- `NodeBridge.kt` — libnode JNI wrapper.
- `android/app/src/main/CMakeLists.txt` + `cpp/native-lib.cpp` — CMake/JNI
  shim that calls `node::Start()`.

**Wire-up (corrected 2026-06 against the upstream docs — there is no Gradle
dependency coordinate for nodejs-mobile):**
1. Download the release ZIP from
   [nodejs-mobile/nodejs-mobile/releases](https://github.com/nodejs-mobile/nodejs-mobile/releases).
2. Copy `include/` → `android/app/libnode/include`, and
   `lib/{arm64-v8a,armeabi-v7a,x86_64}/libnode.so` →
   `android/app/libnode/lib/<abi>/`.
3. Keep `android/app/libnode/` local: it is ignored by git because it is a
   large third-party binary payload.
4. **Node 24 (owner 2026-12-07) and 16 KB pages (Google Play, 2026-11-10).**
   Do not use an upstream release ZIP: the newest is v18.20.4 (end of life,
   4 KB aligned). `libnode.so` for all three ABIs and `include/node` are
   **Node v24.23.0** from the community port (upstream PR #151, continued in
   `heylogin/nodejs-mobile` `main` at 4e2bc4eba, which carries the 16 KB
   alignment). It is built from source by that branch's own `Build` workflow in
   the fork `BernardJiang/nodejs-mobile-1`, branch `develop` (the community
   commit plus one line, `workflow_dispatch`), run 47762131841, ~2 h. To rebuild:
   `gh workflow run Build --repo BernardJiang/nodejs-mobile-1 --ref develop`, then
   `gh run download <run> --repo BernardJiang/nodejs-mobile-1 -n nodejs-mobile-android`
   and copy `bin/<abi>/libnode.so` → `lib/<abi>/` and `include/node` → `include/node`.
   The iOS jobs of that workflow fail (iOS is not shipped). The JNI shim already
   builds with `-std=c++20`, which the Node 24 headers need. The embedded bundle
   still targets `node18` syntax, which runs unchanged on 24.
   `npm run check:android-16kb` checks a built APK; `npm run release` runs the
   same check on the signed .aab and .apk.

```bash
npm run mobile:stage
npm run android:build   # gradle stages nodejs-project + dist/embedded-mobile into assets
```

## iOS simulator

The app and its interface tests require iOS 18 or later. Development and testing happen on the
latest iOS; iOS 18 gets one interface test run before a release. Xcode target sources live in
`platforms/ios/IinPublic/`:
- `AppDelegate.swift`, `ViewController.swift` (WKWebView), `NodeRunner.swift`
  (nodejs-mobile bootstrap). The shared project runs from the read-only app bundle, and the
  local Gun store lives under Application Support in the simulator's app container.
- The main WebView frame at the app's loopback URL authenticates to the Node device core
  through a native WebKit message handler.
- `platforms/ios/Info.plist` contains the loopback and foreground location settings.
- The app opens its WebView in a single UIKit scene. Xcode 27 builds require the
  [scene-based life cycle](https://developer.apple.com/documentation/uikit/transitioning-to-the-uikit-scene-based-life-cycle).
- The WebView ends at UIKit's docked keyboard guide. The Talk editor sizes to the remaining
  space and restores its scroll position after rotation if the focused input was offscreen.
- `platforms/ios/IinPublic.xcodeproj`, `project.yml`, and
  `NodeMobile-Bridging-Header.h` define the app target.

**Wire-up (corrected 2026-06 — there is no `nodejs-mobile-cocoapods` npm
package; see the detailed comment in `platforms/ios/Podfile`):** either vendor
[NodeMobile.podspec](https://github.com/JaneaSystems/nodejs-mobile/blob/mobile-master/NodeMobile.podspec)
from the nodejs-mobile repo and reference it via `:podspec =>`, or skip
CocoaPods and manually embed `NodeMobile.framework` (from the release ZIP's
`Release-universal/` path) as an Xcode "Embedded Binaries" entry, per
[the official iOS getting-started guide](https://nodejs-mobile.github.io/docs/guide/guide-ios/getting-started/).
The checked-in Xcode project expects
`platforms/ios/Frameworks/NodeMobile.xcframework`; that directory is ignored by
git because it is a large third-party binary. If you keep the nodejs-mobile
release under `third_party/nodejs-mobile-v18.20.4/`, run:

```bash
cd platforms/ios
./scripts/copy-xcframework.sh
```

The existing NodeMobile 18.20.4 framework provides arm64 and x86_64 simulator slices
for this implementation milestone. On builds without WebAssembly, the embedded node uses
`node-fetch` for HTTP requests. The mobile bundle uses libp2p Noise's JavaScript backend,
and supplies the event and promise APIs the attachment service needs on Node 18.
Track a maintained iOS runtime separately before qualifying a release.
Build the shared bundle and the ad-hoc signed Debug simulator app from the repo root. Signing
gives the simulator app its own Keychain access group.
[Apple's Keychain access group documentation](https://developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps)

```bash
npm run mobile:stage
npm --prefix platforms/mobile/nodejs-project ci --omit=dev --no-audit --no-fund
node scripts/patch-gun-radix.js platforms/mobile/nodejs-project
xcodebuild -project platforms/ios/IinPublic.xcodeproj -scheme IinPublic \
  -destination 'generic/platform=iOS Simulator' -configuration Debug \
  -derivedDataPath platforms/ios/build-simulator CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=- build
```

Use a dedicated iPhone simulator with an installed runtime. The smoke command installs and
launches the app, checks the web and Gun assets on loopback, confirms the WebView connects
to the Node device core, and runs Android's portable core contract and unit suites through the
embedded Node process. It terminates the app after the check and keeps the console log on failure.

```bash
xcrun simctl list devices available
npm run test:ios:simulator -- <simulator-udid>
```

### Native interface tests

Run the shared Xcode scheme on a dedicated simulator after staging the bundle above. The runner
adds a sample photo and a text document to the simulator's local Files provider.

```bash
npm run test:ios:ui -- <simulator-udid>
npm run test:ios:ui -- <simulator-udid> --large-text
```

The suite covers tab accessibility, keyboard and rotation, the Files and Photos pickers,
and the system share sheet. A Talk page can share an `iinpublic://talk/<id>` reference.
On warm or cold launch, the receiving app opens the Talk if it already has access in its
local graph. The larger-text run temporarily changes the simulator's system text size
and restores it on exit. The resize test uses Windowed Apps on iPad.

The launch screen and app icon use the project's existing artwork. Regenerate the iOS assets
with `node scripts/gen-app-icons.mjs --ios`.

For the two-peer exchange, use two dedicated iPhone simulators. The runner starts a local
relay for discovery and signaling and installs the app on both simulators. Each WebView authors
and broadcasts a unique Talk. The runner checks the direct graph's sent record and the other
peer's received Talk body. It stops both apps and the relay before relaunching each app on its
original loopback port and checking its Keychain identity and both Talk bodies.

```bash
npm run test:ios:exchange -- <first-simulator-udid> <second-simulator-udid>
```

The app keeps the test Talks in the simulator profiles. The runner reports the local directory
with app and relay logs and the final evidence.
For the native chat file check, add `--native-media` before the simulator IDs. The test
matches the two peers, attaches a sample text file from the chat composer, checks that
both peers display the same attachment, and verifies its bytes are available on both peers.

### Mobile Safari journeys

The Safari runner uses Apple's `safaridriver` with each simulator's UDID and
`safari:useSimulator`. On the Mac mini, Safari 27.2's driver accepted the iOS 26.5
simulators and rejected the iOS 27.3 destination. The mixed run uses Mobile Safari on
iOS 26.5 and the IinPublic app on iOS 27.3.
[WebKit's simulator WebDriver documentation](https://webkit.org/blog/9395/webdriver-is-coming-to-safari-in-ios-13/)

```bash
npm run test:ios:safari -- --safari-native <safari-simulator-udid> <native-simulator-udid>
npm run test:ios:safari -- --safari-native-restart <safari-simulator-udid> <native-simulator-udid>
npm run test:ios:safari -- --safari-slow <safari-simulator-udid>
DISABLE_HMR=true npm run build:web -- --output-path "$PWD/dist/ios-safari-turn"
IINPUBLIC_SAFARI_WEB_ROOT="$PWD/dist/ios-safari-turn" \
  npm run test:ios:safari -- --safari-turn <first-safari-udid> <second-safari-udid>
```

The mixed and TURN runs start fresh Safari identities, create and exchange Talks in both
directions, answer for a match, and verify both peers can send directed messages. They check
that Send stays available, including during a delayed local save, and that messages arrive
once, in order. The mixed run also stops the relay and checks that the native app restores
its Keychain identity and both Talks after relaunch. Safari reopens the page in the same
automation session with a fresh Gun worker while a static server keeps the original origin.
It checks the same identity and both Talks in IndexedDB. The slow-hub run verifies Safari
starts, edits a Contacts filter, and opens Me while the relay holds the Places request.

The `--safari-native-restart` run opens regular Safari with `simctl openurl`. After the exchange,
it stops both peers and the relay. It checks the native app's stored identity and both Talks after
relaunch, then stops the app again before rebooting Safari's simulator. A loopback static server
keeps Safari's original origin. The runner requires a new Gun worker and compares the original
identity and both Talk bodies with the records restored from local storage.
Add `--check-chat-latency` after the simulator IDs to fail the run if any message takes more than
two seconds to arrive. The runner checks this after both restart checks and saves their results
and the measured delivery times in `result.json`.
