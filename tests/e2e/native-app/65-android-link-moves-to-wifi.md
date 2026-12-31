# Native app 65 — Coming home in the middle of an exchange (two phones)
covers: SPEC-29.6, REQ-CONN-02, REQ-CONN-06

**File:** 65-android-link-moves-to-wifi.spec.ts
**Gate:** `E2E_REAL_ANDROID_LINK_MOVES=1`, `NATIVE_APP_ANDROID_CELLULAR=<serial with a SIM>`, `NATIVE_APP_ANDROID_WIFI_PEER=<serial>`

FEAT-15 (owner, 2026-12-31): if two phones can reach each other over mobile data and over Wi-Fi, Talks go over Wi-Fi by themselves.

## What this test does (in plain English)

1. Both apps start empty and meet in Nearby; the hub is reached over the USB cable.
2. The first phone's Wi-Fi goes off. Both phones send each other Talks all the time, now over the first one's mobile data.
3. Its Wi-Fi goes on again. Within 30 seconds the link must run directly over the Wi-Fi network.
4. The Talks go on for 40 seconds more. Every Talk must arrive on both sides, the link must still be on Wi-Fi, and what was sent after the move must have gone over Wi-Fi.

## What phones do when they join a Wi-Fi network

Android keeps mobile data for about 30 seconds, so the link moves as it is, without a break (checked in `native-app/64`). A Huawei P30 ends mobile data 0.6 seconds after it has joined. Often it then leaves its Wi-Fi once
more, for 1 to 9 seconds, and joins again. Nothing can go through meanwhile, and a new link may be needed. So this test does not ask for the same link; it reports whether it was, and the longest pause.

## Measured (2026-12-31, four runs with the PH-1 and three with the P30 as the first phone)

1.0.530: on the Wi-Fi 0.6 to 1.0 s after joining it with the PH-1 (the same link), 0.7 to 3.5 s with the P30 (a new link); longest pause 2.3 and 5.6 s. All Talks arrived; 5 KB at most went over mobile data afterwards.
After leaving the Wi-Fi in step 2 the PH-1 had its link over mobile data in 2.3, 2.9, 5.6 and once 15.1 s (not explained yet), the P30 in 4.6 s. Before BUG-52 was fixed it took the PH-1 27 to 53 s.
