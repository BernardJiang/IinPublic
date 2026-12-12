# 48 — The node answers with the app closed (two real phones)
covers: SPEC-3.7, owner direction 2026-12-06 (step 3)

The real-phone run of J-AUTO-04 (body shared with `phone-path/27`,
`tests/e2e/journeys/unattended-answer-journey.ts`). Alice answers her own private Talk, then her
app is closed with BACK, which destroys the Activity and its WebView on Android 11 and older. The
node's process must stay alive. Bob publishes a Talk asking the same question. Alice's node answers
it with no window, and Bob records the match. Alice's app is opened again on the same node (no
force-stop), and the conversation with Bob is there.

Name an Android ≤ 11 phone first. Opt in with `E2E_REAL_ANDROID_JOURNEYS=1` and two
`NATIVE_APP_ANDROID_SERIALS`. Clears both phones' app data.
