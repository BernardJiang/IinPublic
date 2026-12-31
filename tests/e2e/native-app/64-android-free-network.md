# Native app 64 — Two phones beside each other use their Wi-Fi, not mobile data (two phones)
covers: SPEC-29.6, REQ-CONN-02

**File:** 64-android-free-network.spec.ts
**Gate:** `E2E_REAL_ANDROID_FREE_NETWORK=1`, `NATIVE_APP_ANDROID_CELLULAR=<serial with a SIM>`, `NATIVE_APP_ANDROID_WIFI_PEER=<serial>`

FEAT-15 (owner, 2026-12-31): if two phones can reach each other over mobile data and over Wi-Fi, Talks go over Wi-Fi by themselves.

## What this test does (in plain English)

1. Both phones are on one Wi-Fi network. The first one, which has a SIM, is made to believe that this network has no internet: the address where Android asks is set to one that never answers. Android then sends
   everything over mobile data, also what is meant for the other phone beside it.
2. Both apps start empty, with a hub reached over the USB cable, and meet in Nearby.
3. It waits until the map behind the Nearby list is loaded: that comes from the internet and may use mobile data.
4. Each phone sends the other 10 Talks. All must arrive.
5. By Android's own count for our app, the Talks went over Wi-Fi, and mobile data carried less than a quarter of that.
6. The first phone's settings and its Wi-Fi are put back. Android pauses a network it found without internet; then the test taps it in Settings, as a user would.

The first phone must use Google's check for internet. Huawei phones use their own, so there the network stays good.

## Measured (2026-12-31, PH-1 with mobile data beside a P30)

| 20 Talks | Path | Wi-Fi | Mobile data |
|---|---|---|---|
| 1.0.527 | out over the internet and back (`host/srflx`) | 0.5 KB | 386 KB |
| 1.0.528, two runs | direct (`host/host`) | 397 and 392 KB | 2.8 and 1.6 KB |
