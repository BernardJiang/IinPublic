# Native app 45 — DMs survive a stopped app, a killed sender and a lost network (two real phones)
covers: SPEC-19.4

Two phones match and chat (the shared talk-match-chat journey). Then, in order:

1. **Stopped receiver (J-CHAT-02).** Phone A is force-stopped, which takes the WebView and the
   node's foreground service down together. B writes; A stays off 20 s (past the sender's 5 s ack
   wait, so the mailbox carries it). A starts again on the same data and shows the message exactly
   once, still once 8 s later. B, force-stopped and started again, still shows it.
2. **Sender killed during a burst.** B sends five messages and is force-stopped at once. B starts
   again; every message B kept reaches A once (sent again by the DM outbox), and B shows each once.
   A message not yet stored at the force-stop (a save takes ~1.5 s) is gone on both sides; it never
   showed as delivered. 2026-11-30 on 1.0.293 (no outbox): A got 1 of 5. 2026-12-01 on 1.0.294:
   B kept 4, all 4 reached A.
3. **Receiver's Wi-Fi off during delivery.** `svc wifi disable` on A (adb stays up over USB); B
   writes; after 20 s Wi-Fi comes back and A shows the message once. Whether it already arrived
   with Wi-Fi off (Bluetooth or cellular) is recorded, not failed. Skipped where the phone denies
   `svc wifi` (EMUI on the FRD).

Clears both phones' app data.

    E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
      npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/45-android-dm-recovery.spec.ts
