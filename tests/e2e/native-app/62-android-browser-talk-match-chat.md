# 62 — A real Android phone and a browser exchange Talks and messages

covers: SPEC-3.6, SPEC-19.4 (J-TALK-07)

A real Android WebView and a desktop Chromium browser use the same local test hub. Each takes a
turn creating and broadcasting a Talk. The other answers, both open the resulting direct chat, and
each sends a message that appears once on the other screen. The third case makes the browser offer
the connection with unresolvable `.local` host candidates and verifies that the phone answers in
time. `phone-path/24` covers the same pairing with a host phone node.

Use a test device whose app data may be cleared. The spec requires an explicit serial and resets
that one phone before each case. It uses the native Playwright config’s local hub and web server.

```sh
npm run build:embedded
E2E_REAL_ANDROID_BROWSER_TALK=1 NATIVE_APP_ANDROID_SERIAL='approved-test-phone-serial' \
  npx playwright test --config tests/e2e/native-app/playwright.config.ts 62-android-browser-talk-match-chat
```
