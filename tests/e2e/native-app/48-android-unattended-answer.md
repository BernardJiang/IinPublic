# 48 — The node answers with the app closed (two real phones)
covers: SPEC-3.7, owner direction 2026-12-06 (step 3)

The real-phone run of J-AUTO-04 (body shared with `phone-path/27`,
`tests/e2e/journeys/unattended-answer-journey.ts`). Alice answers her own private Talk, then her
app is closed: with BACK up to Android 11, which destroys the Activity and its WebView, and swiped away
from recents on newer versions, where BACK only moves it to the back. The node's process must stay alive. Bob publishes a Talk asking the same question. Alice's node answers
it with no window, and Bob records the match. Alice's app is opened again on the same node (no
force-stop), and the conversation with Bob is there.

Before closing, notifications are turned off for Alice's app on Android's settings page. From Android 13
on that ends the app's process, and Android starts its service again by itself (45 s on the C10,
2026-12-24); the test waits for it. Bob also
publishes a question her chatbot cannot answer: her node keeps it and no alert is shown. With
notifications on again, the alert comes. Then the app's process is crashed: Android starts the node
again, the same question still waits and is not announced twice (75 s). Opening the app removes the
alert (added 2026-12-22, D10).

The first phone named is Alice's. Opt in with `E2E_REAL_ANDROID_JOURNEYS=1` and two
`NATIVE_APP_ANDROID_SERIALS`. Clears both phones' app data.
