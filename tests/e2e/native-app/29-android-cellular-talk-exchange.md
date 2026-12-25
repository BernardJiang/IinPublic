# Test: Real cellular phone ↔ Wi-Fi phone through the public hub
covers: SPEC-3.4, SPEC-19.4

**File:** 29-android-cellular-talk-exchange.spec.ts
**Gate:** `E2E_REAL_ANDROID_CELLULAR=1`, `NATIVE_APP_ANDROID_CELLULAR=<serial with SIM>`, `NATIVE_APP_ANDROID_WIFI_PEER=<serial>`
**Both on mobile data:** `E2E_CELLULAR_PEER_TOO=1` (the peer needs a SIM too; its Wi-Fi is turned off and back on)
**Repeats:** `E2E_CELLULAR_REPEATS=1` goes on after the DMs: the other phone's screen locked, the SIM phone to Wi-Fi and back to mobile data, and its app restarted, with timed messages after each (OPEN-126)
**Hub:** `NATIVE_APP_CELLULAR_HUB` (default `https://www.iinpublic.com/gun` — production)

## What this test does (in plain English)

1. Wakes both phones, turns Wi-Fi OFF on the SIM phone and confirms its default network is cellular.
2. Resets both apps and boots them against the public hub; pings the hub from the SIM phone's shell.
3. Both phones join a private, run-unique room (never Global — this runs against production).
4. The Wi-Fi phone authors and broadcasts a tag Talk; the cellular phone must receive it.
5. The cellular phone authors and broadcasts a tag Talk; the Wi-Fi phone must receive it.
6. The cellular phone answers the Wi-Fi phone's Talk with a match; both phones must get the conversation.
7. Each phone sends a DM; the other must see it (direct P2P transport across carrier NAT).
8. Both go on to another private room, the second phone 3 s after the first; they must be linked there and a new Talk must
   arrive (BUG-2). Once by default; `E2E_CELLULAR_ROOM_CHANGES=5` does it five times, to measure.
9. `afterAll` turns Wi-Fi back on.

## First run (2026-10-07, 1.0.120)

HONOR FCP-AN10 on Mint/T-Mobile LTE ↔ PH-1 on Wi-Fi: Talks ~450 ms each way, match ~570 ms,
DMs ~5 s each way. 1 passed (1.5 m).

## SIM matrix (2026-10-17, 1.0.156) — 5 of 5 passed

| Cellular phone | Peer | Talk → cell | Talk → peer | Match | DM cell → peer | DM peer → cell |
|---|---|---|---|---|---|---|
| HONOR FCP (Android 16, Mint) | C10 on Wi-Fi | 11.1 s | 14.5 s | 0.6 s | 8.1 s | 1.9 s |
| P30 (Android 10, AT&T) | C10 on Wi-Fi | 14.4 s | 14.4 s | 0.6 s | 8.2 s | 1.9 s |
| PH-1 (Android 10, AT&T) | C10 on Wi-Fi | 14.5 s | 14.5 s | 0.6 s | 8.2 s | 2.0 s |
| P30 (AT&T) | PH-1, also on AT&T data | 14.5 s | 14.5 s | 0.6 s | 8.1 s | 3.0 s |
| HONOR FCP (Mint) | PH-1, also on AT&T data | 14.5 s | 11.2 s | 0.6 s | 7.7 s | 3.0 s |

The first P30/PH-1 runs failed in the test, not the app: Android 10 prints
`NetworkAgentInfo{ ni{…}  network{N}`, which the "on mobile data only" check did not match.
Talk delivery was ~11–14.5 s each way versus ~450 ms on 1.0.120 — fixed in 1.0.158, below.

## Slow Talks fixed (2026-10-17, 1.0.158)

Two fixed waits, both found on the host phone-path journey 02 (same ~10 s as the phones):

- **The receiver (app bug):** on a phone's first incoming Talk, the encrypted incoming-Talk store
  did not exist yet, and every `getPrivate()` of a missing key waited 4 s for a pre-1.0.124 copy
  on the peered graph that cannot exist (that key was born local-only). Twice per first Talk:
  ~8.7 s. The store now reads local-only, and `getPrivate()` skips that probe entirely for an
  identity created on this device. Unit tests in client-incoming-talk-mirror and
  web-gun-service-private-boundary.
- **The sender (test bug):** `clickBroadcastUntilBulkAck` probed `127.0.0.1:8080+slot/health`,
  which phone-path, native and public-hub runs never serve, and waited out 10 s each broadcast.

| Cellular phone | Peer | Talk → cell | Talk → peer | Match |
|---|---|---|---|---|
| HONOR FCP (Mint) | C10 on Wi-Fi | 0.35 s | 0.35 s | 0.6 s |
| P30 (AT&T) | C10 on Wi-Fi | 0.34 s | 0.63 s | 0.6 s |
| P30 (AT&T) | PH-1, also on AT&T data | 1.26 s | 1.15 s | 0.6 s |
| HONOR FCP (Mint) | PH-1, also on AT&T data | 0.53 s | 0.40 s | 0.6 s |

PH-1 → Honor FRD (Android 7, Wi-Fi) stopped at the pre-check: the PH-1's shell ping to the hub
over AT&T got no reply (network, before the app was involved); it passed on 1.0.157.

## Slow DMs fixed (2026-10-17, 1.0.160, OPEN-66)

`E2E_CELLULAR_DM_TRACE=1` logs where each DM spends its time on both phones. The WebRTC hop
itself took 0.1–0.5 s; the rest was two lookups of the other user's public record (~1.7 s each
over mobile data): the sender's pub before every send and the receiver's epub before every
decrypt. Both keys never change, so the DM transport now caches them (filled when the
conversation opens), and the receiver decrypts while the local Gun write runs instead of after
it. Unit tests in direct-p2p-conversation-transport.

| Cellular phone | Peer | DM cell → peer | DM peer → cell |
|---|---|---|---|
| P30 (AT&T), 1.0.159 | C10 on Wi-Fi | 4.04 s | 1.97 s |
| P30 (AT&T), 1.0.160 | C10 on Wi-Fi | 0.20 s | 0.14 s |
| P30 (AT&T), 1.0.158 | PH-1, also on AT&T data | 5.11 s | 2.99 s |
| P30 (AT&T), 1.0.160 | PH-1, also on AT&T data | 0.16 s | 0.16 s |

## Both phones on mobile data after the node took over the links (2026-12-09, 1.0.339–1.0.344)

P30 and PH-1 SIMs (AT&T) are active again, so both phones can be on mobile data. Since D10 the
phone's node (werift) makes the WebRTC links, not the WebView. One phone on mobile data passes
(Talks 40 ms, match 0.7 s, DMs 6–7 s). Both on mobile data: 9 of 12 runs passed, but the first Talk
took 2–94 s, and 3 runs never delivered it. The spec's room check was fixed first (the node's mesh
has no room id to read), and failure logs are now written as files.

Found with a new per-attempt timeout line (`[p2p] <link> connect attempt timed out …`: ICE servers,
candidate types each way, signals sent and received, and the time of each description step):

- **TURN relay ports ran out (fixed, 1.0.344).** werift uses only the first TURN address, tries
  UDP first, and never releases an allocation on close: each failed attempt held a relay port for
  10 minutes. The production relay has 64 ports and logged "no available ports" 2,441 times in 6
  hours. TURN over TCP is now listed first, and the server frees a TCP allocation on close: 59 → 2–5
  ports in use during runs.
- **Attempts cut off while checking (fixed, 1.0.343).** werift's answer comes 2–6 s into an
  attempt (it gathers every candidate first), so ICE was still checking at the 10 s timeout. An
  attempt still checking with both descriptions applied now gets 15 s more, once.
- **Open then, rechecked on 2026-12-24 (see the end):** with relay candidates on both sides, the answer in and the extra time given, ICE
  can stay `checking` to the end: relay ↔ relay pairs through our coturn do not connect from werift
  (in October the WebView's WebRTC connected the same two phones in ~1 s). Each phone also keeps
  dialling unreachable public-hub Nearby people every 10–20 s.

## The first Talk waited for fixed timers (2026-12-24, 1.0.434–1.0.436)

P30 and PH-1, both on mobile data (AT&T), not connected before the room, both kept out of Nearby:

| Build | First Talk | Next Talk |
|---|---|---|
| 1.0.434 | 17.0, 17.1, 17.0 s | 1.6–1.9 s |
| 1.0.435 (a Talk goes out when the link opens) | 8.2, 7.5, 5.8 s | 1.5–1.7 s |
| 1.0.436 (a lost link signal is sent again) | 6.9, 8.0, 7.4, 5.8, 5.1 s | 1.6–1.9 s |

The link itself: both relay addresses known after 1.5–4 s, path found after 4–5 s, channel open after 6–8 s, version check
another 0.6–1.4 s. A ping to the hub takes 170–280 ms. Runs in which the phones met in Nearby first look faster: do not
compare them. On a hub outside this network the phones now stay out of Nearby, and the test stops if one does not.

## Going on to the next room together (2026-12-24, 1.0.440–1.0.443)

P30 and PH-1, both on mobile data. "Linked" counts from the moment the second phone sets off; its move alone takes 3–4 s.

| Build | Linked | The Talk then took |
|---|---|---|
| 1.0.440 (link closed and built again) | 8.7, 8.9, 8.8, 11.8, 8.5 s | 11.4, 2.8, 2.8, 3.0, 2.8 s |
| 1.0.441 (link kept; the old room's list ignored) | 4.2, 3.9, 3.0, 3.5, 3.8 s | 15.9, 2.8, 2.5, 16.7, 16.4 s |
| 1.0.442 (a new Talk does not wait for the 15 s retry) | 3.8, 3.9, 3.6, 4.1, 3.5, 3.5, 3.3, 6.7, 3.4, 3.7 s | 2.8–4.8 s |
| 1.0.443 (the greeting over the kept link is understood) | 3.2, 3.4, 3.7, 3.9, 4.1, 3.1, 3.7, 3.5, 4.4, 3.2 s | 2.6–5.3 s |

## A message just after a switch (2026-12-24, 1.0.443–1.0.446)

`E2E_CELLULAR_REPEATS=1`; the P30 moves between Wi-Fi and mobile data and both write at once.

| Build | To the P30: on Wi-Fi again / on mobile data again | From the P30: Wi-Fi / mobile data |
|---|---|---|
| 1.0.443 | 10.4 / 6.0 s | 1.2 / 1.9 s |
| 1.0.444 (the node asks for its mail again; the sender gives up on a dead link) | 3.9, 3.3, 3.0 / 1.2, 1.2, 0.9 s | 1.6, 1.4, 2.0 / 2.1, 1.8, 1.0 s |
| 1.0.445 (the same; one run) | 6.0 / 0.7 s | 1.1 / 1.0 s |
| 1.0.446 (asks every second while the network settles) | 7.8, 3.1, 2.9, 4.0, 3.6 / 0.9, 0.9, 1.2, 1.2, 1.0 s | 2.1, 1.0, 2.9, 1.6, 1.9 / 1.2, 2.4, 1.6, 3.5, 1.9 s |

The node logs `[mailbox] the hub answered the wait at try N`: mostly try 2 or 3, 0.5–1.5 s after the break. In the 7.8 s
run it was try 6 after 8.7 s, because the P30 had no network in between (a request to the hub failed within 5 ms).

On mobile data the P30 goes through the relay and the PH-1 reaches it directly (log line `path: my relay, their prflx`,
1.0.445).
