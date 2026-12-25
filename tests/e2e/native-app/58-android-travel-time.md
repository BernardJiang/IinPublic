# Test: How long a message and a Talk travel between two real phones
covers: SPEC-19.4

**File:** 58-android-travel-time.spec.ts
**Gate:** `E2E_REAL_ANDROID_MEASURE=1`, `NATIVE_APP_ANDROID_SERIALS=<a>,<b>`, `E2E_TRAVEL_MODE=wifi|wifi-direct|cellular|mixed`
**Size:** `E2E_TRAVEL_MESSAGES` (20), `E2E_TRAVEL_TALKS` (10), `E2E_TRAVEL_AFTER_PAUSE` (2), all per direction

A measurement, not part of any gate. It clears the IinPublic data on both phones.

## What this test does (in plain English)

1. Puts the phones on the network to measure:
   - `wifi`: both on one Wi-Fi network, with a local hub;
   - `wifi-direct`: no hub, the phones make a Wi-Fi Direct group. They stay on their Wi-Fi network too, so the app is
     started with the debug option `wifi_direct_only`, which lets them reach each other through the group and nothing else;
   - `cellular`: both on mobile data (both need a SIM), through the public hub;
   - `mixed`: the first phone named on mobile data, the other on Wi-Fi, through the public hub.
   On the public hub the phones meet in a private room of this run and stay out of Nearby, where real people are.
2. One phone sends a Talk, the other answers it with a match, and both open the conversation.
3. They write to each other in turn. A message's time runs from the tap on Send on one phone until its text is in the
   conversation on the other phone's screen.
4. A few messages follow after 15 s of silence, when a phone's radio may have gone to sleep.
5. They send each other Talks. A Talk's time runs from sending it until its row is on the other phone's Talks list.
6. It pings the network under the app, and reads from each phone's log whether they reached each other directly or through
   the relay server.

Each phone notes the times by its own clock. The difference between the clocks is read over USB, before and after; its
largest possible error is in the results (`clockErrorMs`), and it cancels in the figures for both directions together.

Wi-Fi, the screen timeout and Huawei's "turn Wi-Fi on again" setting are put back at the end.

It fails when anything did not arrive, or when most packets did not go over the radio that was to be measured.

Results go to `test-results/android-measurements/travel-<mode>-<time>.json` and are summarised in
`docs/testing/android-transport-measurements.md`.
