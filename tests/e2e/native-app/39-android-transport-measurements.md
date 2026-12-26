# 39 — Transport measurements on real phones
covers: SPEC-5.2, SPEC-19.4

A measurement run, not a pass/fail gate: it records numbers for one transport mode on every phone
named in `NATIVE_APP_ANDROID_SERIALS` (2–5 phones). It clears the IinPublic app data on those
phones. It covers the transport part of OPEN-40-G2.5, the physical discovery-timer gate, and
OPEN-70's per-contact connection cost.

## What one run does

1. **Discovery.** Launches every phone, then moves them all into the same Nearby room at the same
   moment, and times how long until the hub lists everyone, every phone lists everyone, (LAN mode)
   every phone sees the others over LAN discovery, and every pair has a live link with a
   confirmed encrypted session. In offline mode it times the Wi-Fi Direct group instead.
2. **Connection cost.** For every pair, opens a fresh WebRTC connection several times and records
   how long each took and which candidate types were used (local network, server-reflexive,
   relay).
3. **Broadcast loop.** Each phone in turn sends one Talk to every other phone, first one at a time
   (the Nearby v3 delivery model), then to all at once, and records the time per contact and until
   everyone has it.
4. **Background.** The phone with the newest Android goes to the background for a few minutes, gets
   a Talk, and the harness queries that exact Talk in the receiver’s graph through its loopback node.
   The harness checks Android’s focused window around the measurement. It reports successful and
   failed node reads, and records when the Talk is first seen in the foreground if the background
   probe could not confirm it. Both timings start when the sender begins sending.
5. **Idle window.** With Android's battery accounting reset and charging hidden, the phones idle in
   Nearby for a few minutes; the run records the app's estimated power, CPU time, network bytes
   and wakelocks, how often each phone's discovery state changed, native and commanded provider
   duty/start counters, mesh wire bytes, duplicate frames, and accepted/duplicate Talk bodies.

## Modes

| `E2E_MEASURE_MODE` | Network |
|---|---|
| `hub-lan` (default) | local hub reachable, LAN discovery on |
| `hub-only` | local hub reachable, LAN discovery off |
| `wifi-direct` | hub unreachable, LAN discovery off: the phones must form a Wi-Fi Direct group |
| `ble-only` | hub unreachable, LAN and Wi-Fi Direct off: BLE discovery evidence only |
| `mixed-nearby` | one phone retains hub access over Wi-Fi STA while offline phones join it over Wi-Fi Direct |
| `cellular` | public hub in a private run-unique room; phones in `E2E_MEASURE_CELLULAR_SERIALS` use mobile data |

Knobs: `E2E_MEASURE_RECONNECTS` (5), `E2E_MEASURE_BACKGROUND_MIN` (5), `E2E_MEASURE_IDLE_MIN` (15).
`E2E_MEASURE_ONLINE_SERIAL` selects the hub-connected phone in `mixed-nearby`. Debug builds also
accept `E2E_DISCOVERY_SCAN_MS`, `E2E_DISCOVERY_OFFLINE_BASE_MS`,
`E2E_DISCOVERY_OFFLINE_MAX_MS`, `E2E_DISCOVERY_OFFLINE_NO_BLE_MAX_MS`,
`E2E_DISCOVERY_ONLINE_BASE_MS`, and `E2E_DISCOVERY_ONLINE_MAX_MS`; each is bounded to 1 s–30 min
and changes only that launched measurement process.

Diagnostics:

- `E2E_MEASURE_SCREEN_OFF=1` idles with the screens off (a phone in a pocket);
  `E2E_MEASURE_SCREEN_OFF_SERIALS=<s1>,…` turns off only those phones' screens. Others are left
  alone, so they sleep on their own screen timeout.
- `E2E_MEASURE_SCREEN_ON_SERIALS=<s1>,…` keeps those phones awake and unlocked for the whole run
  (a 24 h screen timeout, the phone's own put back at the end; `svc power stayon` holds only
  while plugged in, and the idle window reports the phones unplugged), and they never go screen-off. The M10 needs this: its
  WebView is WebView Dev (the built-in 158 crashed in `libhwui`), and its "lock screen and clean up
  apps" force-stops WebView Dev on lock, killing the app and its node (owner 2026-12-12: run the
  M10 screen-on, the C10 screen-off overnight).
- `E2E_MEASURE_PROFILE=1` also records, for 60 s of the idle window: a CPU profile of each phone's
  embedded node with its requests by route and Gun writes by record shape
  (`GET /api/debug/runtime-window`, loopback-only, debug builds), a CPU profile and main-thread
  timings of the WebView page over CDP (skipped on Android 7, whose WebView drops the page), and
  `top` per process and per thread. Profiles are saved as `.cpuprofile` next to the results.

## Output

`test-results/android-measurements/<mode>-<time>.json`, summarised in
`docs/testing/android-transport-measurements.md`.

The battery figure is Android's model estimate for the app while the phones stay on USB, not a
measured drain.

## Found by this spec

- 2026-10-18: after a reconnect, a pair could stay "connected" while unable to exchange anything:
  the previous channel's encrypted handshake finished after the reset and the two phones derived
  different sessions. Four of six pairs never delivered a Talk. Fixed in 1.0.166
  (`p2p-webrtc-session.ts`; unit test `p2p-session-handshake-race.test.ts`).
