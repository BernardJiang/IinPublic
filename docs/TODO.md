# IinPublic TODO

Last reconciled: 2026-11-30.

This file contains the current execution focus plus explicitly deferred open work. Completed
implementation history is in
`docs/completed.md`; product requirements and design decisions are authoritative in
`docs/specs/iinpublic-technical-specifications.md`. The separate
`docs/IinPublic Identity & Key Architecture TODO.md` is a design specification and keeps its own
implementation plan. The separate `docs/architecture/architecture-improvements-todo.md` records
the proposed design and dependency-ordered work for reliability, boundaries and release evidence.

Actions that require the product owner, physical handling, privileged host changes, credentials or
an outside reviewer are mirrored in `docs/OWNER-TODO.md`. This file remains the canonical issue
record.

The current product priority is **bug fixes and improvements to the website and Android app**.
Pause new features and broad architecture work. Work on the shared web runtime, browser behavior,
Android shell, and website↔Android interoperability only where they address a verified defect,
reliability, performance, privacy, or release-readiness issue. The order below, not the numeric
issue ID, defines execution priority. Do not start paused or deferred work unless it directly
blocks this maintenance focus or the product owner explicitly promotes it.
Run the Android availability preflight before physical-device work. When an issue is completed,
move its outcome and verification evidence to `docs/completed.md`, remove it here, and do not reuse
its ID.

## Current status (2026-11-29)

- **Release:** 1.0.286 is live — deployed to iinpublic.com, tagged `release-v1` (32974e1c), and in
  Google Play Closed testing (Alpha) awaiting review. The website offers the release APK beside the
  Play .aab. The owner's later directions authorized committing and pushing the promoted architecture
  work; tag, deploy, Play or APK upload remain separately gated.
- **Architecture follow-on complete:** device core (OPEN-91), device graph (OPEN-106), signed event
  chain, trimming and the four tabs from the log (OPEN-108..110) remain closed. OPEN-104's host-owned
  effects, live views, runtime decomposition and final qualification are complete; new product
  features remain frozen under the maintenance-first direction.
- **Next release, website APK (OPEN-115):** use Play's signed universal APK via `npm run release:website-apk` after the bundle upload.
- **Health:** `test:all` runs ~21.5 min (~400 Playwright cases + ~3,600 Jest tests); two clean runs
  in a row 2026-11-29/30 after fixing three dev.codex-merge regressions. Phone path 52.8 → ~9 min
  (3 shards). Wave 1 is paced by light alone (~685 s); wave 3 by the phone path (~525 s). Debug 1.0.293 smoke passed on P30 + C10; 1.0.292 four-phone settling was 17–30 s.
- **Recommended order:** continue OPEN-121 speed; watch OPEN-99.

## Active maintenance queue — website and Android first

- [ ] **Android unattended node, Talk and IPFS services (existing D10; clarified 2026-12-05).**
  Implement the authoritative requirements `docs/specs/iinpublic-technical-specifications.md`
  §10.4 (REQ-MOBILE-BG-01–08), §6.1a, §25.4 and §31.1 D10. This is completion of existing
  product direction, not an optional new feature. After the user starts the app,
  the Android service and embedded Node/Gun should support automatic Talk exchange and saved-answer
  chatbot processing when the app is off-screen or the screen is off. Eligible new peers should
  receive the user's Broadcast On Talks without a tap; replies should be collected and persisted.
  Notify the user only when an incoming question still needs their answer. The persistent Android
  foreground-service status notification remains separate from actionable notifications. Respect
  existing room, audience, block, consent and auto-answer settings; do not claim uninterrupted
  delivery across Android force-stop, reboot, network loss or vendor power restrictions. The
  implementation boundaries and sequence are in `docs/architecture/android-unattended-talk-design.md`.
  The Android IPFS/Helia content service must also support its permitted pin, fetch and queued
  transfer responsibilities without a runnable Activity or WebView (§10.4, REQ-MOBILE-BG-02).
  - [x] Integrate the current device-graph chatbot and versioned answer history instead of assuming
    the legacy mailbox agent handles graph Talks. The legacy snapshot now sends an array, tolerates
    old malformed rules and rejects incomplete saved templates; focused tests cover these fixes.
    Legacy mailbox processing also stops after a changed session policy and separates journals by
    user and SEA key. **2026-12-06:** the native policy snapshot now names its SEA public key and
    an increasing revision; the node refuses a snapshot for another key (and stops the running
    session) or a lower revision for the same identity, Android refuses to store a stale one, and
    the page's `logout()` first sends a disabled snapshot (that method has no UI caller today;
    Erase already wipes the agent). Tests: `background-talk-agent-service` (3 new),
    `BackgroundAgentSnapshotTest` (JVM, 4), stage1/00 (page sends key + revision). Not on a phone
    yet. **Done 2026-12-06:** the host-owned graph session is the node's `PeerHost` (steps 1–4);
    with no window it answers graph Talks with the device-graph chatbot (`graph.chatbot`).
  - [ ] Move or provide host-owned peer discovery, eligible-peer catch-up, Talk delivery, reply
    ingestion and retry scheduling so they work without a runnable WebView. Preserve at-least-once
    delivery, deduplication, current room scope and sharing controls across restart and reconnect.
    An encrypted host graph inbox and capture-before-ack primitive now have isolated filesystem
    tests; they are not yet wired to a production graph owner or Android transport.
    Fresh Android installs now default Nearby to `always`; saved off/while-open choices remain
    unchanged. This enables discovery only and does not implement the service-owned graph links;
    the current native checkpoint also expires after 20 minutes without a page refresh. Renew it
    only from a valid service-owned session, and stop rather than advertising a stale room.
    **WebRTC without a page (owner chose option 1, 2026-12-06):** werift 0.24.4 (pure TS, MIT,
    last Node-18 line) plus `src/node-app/werift-webrtc.ts` runs the page's unchanged
    `P2PConversationSession` in Node; two sessions connect and carry 200 KB frames
    (`node-webrtc-session.test.ts`), werift ↔ Chromium works both ways, and the node18 bundle runs
    on Node 18.20.4. **GUI as the node's client (owner 2026-12-06, step 1 done):** one `PeerHost`
    (mesh + links + Nearby) runs in the node behind the `peerHost` capability, the page drives it
    as `RemotePeerHost`; a browser runs the same `PeerHost` in its page. Phone-path passes in that
    mode, including phone ↔ browser (13). **Step 3 done:** with no window polling for 30 s,
    the node takes queued Talks itself (window's intake policy, block check, graph chatbot) and
    answers; the window finishes its part on return (phone-path 27, J-AUTO-04). **Step 4 done
    (1.0.310, four phones):** delivery as before, 0 lost; J-AUTO-04 passes on real phones
    (native-app/48). Idle CPU is up (C10 383 s / 15 min vs 174–279): **OPEN-124**, idle Nearby
    swaps every 30 s each opened a new WebRTC link; idle gossip now backs off (2026-12-06), phone
    re-measure pending (docs/testing/android-transport-measurements.md). The `unattended-answered` note is kept in
    the device core and survives a node restart (phone-path 27, 2026-12-06); undecided arrivals are
    caught up (`graph.undecided`). A node restarted with no window resumes from Keystore
    custody (`peer.resume`, checked on the C10 after `am crash`, 1.0.313). See the design doc's
    "The GUI as the node's client".
  - [ ] Persist actionable unanswered-question state and notify only for work requiring the user;
    auto-answered Talks, answers, duplicates, rejected content and generic envelope arrivals must
    not generate that alert. Recognized auto-answered legacy Talks, responses and discarded/blocked
    legacy envelopes are now suppressed; unclassified mailbox arrivals still use the generic
    fallback. A failed live chatbot submission now surfaces the question. Keep notification
    permission and service-status behavior explicit. **2026-12-06, graph Talks:** with no window,
    a Talk the node's chatbot cannot answer (or chatbot off) is counted as waiting for the user
    (`GET /api/peer/waiting`, loopback, counts only; cleared when a window is back); Android's
    watcher asks every minute while the app is not in front and posts "A question needs your
    answer" once per new one (`MailboxWatcherTest`, phone-path 27). Answered, declined and duplicate
    Talks do not count. Not on a phone yet.
  - [ ] Implement and qualify the service-owned IPFS/Helia lifecycle and attachment availability
    in the background, retaining lazy initialization when no content work or availability needs it.
    Respect encryption, pinning, retraction and best-effort peer availability rules in §25.4.
    **2026-12-07 (1.0.318):** Helia runs in the node (`content-node-service.ts`, store and pins on
    its disk, lazy unless something is pinned); the phone's page stores, fetches and unpins through
    it and keeps the crypto. Unit tests: `node-content-service` (3). Real phones (1.0.321): native-app/49
    passes P30→C10 and FRD→M10, Bob fetches Alice's file 1.6–1.8 s after her app closed (mDNS, no
    multicast lock needed on these; libp2p 3 does not dial discovered peers, so the service does).
    Open: the DM DataChannel attachment request is still served by the page only.
  - [ ] Add deterministic host and integration tests for saved/unknown/partial answers, peer join,
    sleeping/closed WebView, duplicate and offline retry, process recreation, policy changes and
    disabled notifications. Reintroduce current-architecture Android screen-off and process-death
    qualification with receiver-side assertions; document device/version/latency and untested
    force-stop, reboot and real-world battery restrictions. Do not reset physical devices without
    the established availability preflight.

- [ ] **OPEN-123 — Three useful recent-activity figures (owner priority, 2026-12-05).** Start
  with the 80/20 product slice in `docs/design/iinpublic_talk_aggregation_todo.md`, rather than
  waiting for a complete aggregation architecture: (1) a person's last interaction with me;
  (2) on a Talk I sent, distinct known respondents and time of the latest received answer; and
  (3) my most recent current answers with their Talk and answer time. Build from the existing
  Gun.js device graph and save persisted figures or rebuildable indexes in Gun.js; do not add a
  separate database or analytics datastore. Reuse current graph and statistics paths, show only
  data the device knows, keep my private answers and derived statistics local, and distinguish
  an interaction with me from someone's last online time. Do not count duplicate deliveries or
  answer edits as extra people/current answers. Check actual timestamp and revision coverage and
  show unknown or incomplete data honestly. This ordering is a hypothesis to validate with users,
  not an asserted usage ranking. Keep advanced charts, arbitrary time-range analysis and general
  aggregation infrastructure in DEFERRED-14 until useful evidence justifies them.

- [ ] **Architecture reliability follow-on (2026-11-29).** Implement and qualify the promoted
  baseline, durable recovery, internal delivery-state and selective boundary work in
  `docs/architecture/architecture-improvements-todo.md` A–D. Starting baseline at `fe650875`
  found journal command-ID collisions in browser tests; the light phase had 48 failures and the
  overall baseline stopped before phone-path completion. Full-input command IDs and recovery fixes
  are implemented; focused tests, worker lease recovery, embedded-node restart and a two-device
  stopped-receiver journey pass. The complete post-change suite failed in several phases; two
  introduced failures passed on individual reruns after a compatibility fix. Keep the item open
  until the remaining failures, mixed-version and remaining physical gates have evidence.
  Follow-on work adds per-command concurrency protection, fair batch recovery and duplicate-envelope
  receiver coverage; a further full-suite run is in progress with isolated, retained reports.
  OPEN-103 migration and OPEN-12 runner provisioning remain separately gated.
  On 2026-12-03 a Nearby start/stop race was fixed and focused checks passed. A full run on
  the preceding version of that fix passed type, lint, 4,137 unit tests and phone-path (34 passed,
  two skipped), but light, stage-5 and heavy staged failed; the final failing-start cleanup was
  checked separately. See the architecture backlog and `test-logs/run-20261203-204248-63327.7SrO4E/`.
  A subsequent full dirty-tree run passed on 2026-12-03, including those browser phases and
  phone-path; see `test-logs/run-20261203-215930-95490.8qwG49/` and the architecture backlog
  for skips, teardown warning and remaining compatibility/physical qualification.
  The follow-on audit fixed a reproduced orphan-intent claim after partial journal writes;
  focused real-host checks, opt-in mixed-version journeys and a full dirty-tree run passed.
  A later aggregate-only diagnostic addition passed focused host and mixed-version checks; it
  was not included in that full run. See `test-logs/run-20261203-224710-14190.xCZgHY/` and the
  architecture backlog for limits.
  On 2026-12-04 a reproduced cross-page Nearby stop-recovery gap was fixed for a still-live
  owning page. Shared/dedicated worker, embedded-node and real Nearby phone-path checks passed,
  followed by a passing full dirty-tree suite; see
  `test-logs/run-20261204-134027-81175.kRQ7LK/` and the architecture backlog for remaining limits.

- [ ] **OPEN-121 follow-on — Comprehensive end-to-end qualification (2026-11-29).** Extend the
  existing test-speed and coverage work below; this is not a claim that the earlier journeys are
  absent. Use isolated test hubs, reuse shared journeys where practical, assert the outcome on the
  receiving device or user, and update `docs/testing/journey-coverage.md` with the actual route,
  version and evidence. Capture failures and exact run commands; skipped cases are not passes.
  Run Android availability preflight and name devices before any physical test that resets data.
  - [ ] **Baseline and artifact identity.** Run the full suite on the current merged commit, record
    its timing, failures and skips, and guard phone-path runs against stale `dist/` artifacts. The
    guard must identify the source/build mismatch or require a rebuild, including dirty worktrees;
    do not treat a commit hash alone as proof the build matches modified sources.
  - [ ] **Recovery and durability.** Add a real-Android stopped-app and stopped-node receiver DM
    journey (J-CHAT-02); exercise a sender killed during a burst, restart with an unacknowledged
    durable intent, and Wi-Fi/cellular/offline transitions during delivery. Check eventual delivery
    once on the receiver and persistence on the sender. Existing phone-path/16 and /18 cover the
    simulated route; they do not establish stopped-app behavior on physical Android.
  - [ ] **Cross-platform and compatibility.** Test a phone-created Place discovered by a browser
    (J-PLACE-06), and phone↔browser Talk, match and DM in both directions. Exercise a current peer
    with an older peer lacking DM acknowledgements, including mailbox fallback and deduplication;
    identify and retain the actual old build or a faithful protocol fixture.
  - [ ] **Existing journey gaps.** Add phone-path and, where meaningful, physical coverage for
    linked-device handoff/unlink (J-LINK-01), sync-before-erase (J-ERASE-01), deal conversations
    (J-DEAL-01), DM notification navigation (J-DM-02), and Place refusal/error cases
    (J-PLACE-08..12). Preserve existing data except in explicitly named destructive test sandboxes.
  - [ ] **Browser and failure matrix.** Run first start, Talk/match and chat on WebKit; add selected
    slow/unavailable-hub scenarios, permission denial and reconnect. Record platform prerequisites
    and skips; browser WebKit is not native iPhone qualification.
  - [ ] **Repeatability and throughput.** Replace waits with observable conditions in the slowest
    journeys, track flakes and rebalance shards from measured runs. Require two clean full runs
    toward the existing 15–17 minute target and retain reports, timing, and failure artifacts.
    Physical walking/transit and unplugged battery work remain separate owner gates (OPEN-81/76).
  - **Progress 2026-11-29 (Claude, uncommitted at the time of writing).**
    - Baseline on merged `fe650875`: test:all 22m40s, light 49 failed / 308 passed, heavy-staged 6
      failed, isolated 1 failed, phone-path 2 of 3 shards blocked by another checkout's nodes on
      18188/18220. Causes bisected to the dev.codex merge: `c353f9b7` (durable Talk fanout: second
      broadcast swallowed as a replay or "command id reused"), `f7382f05` (journaled Nearby
      start/stop: stop never ran on close, stale stops replayed), `a64a2c5c` (Nearby row showed the
      exchange log's "Unknown" over the card name). Fixed: Talk fanout and Nearby off the journal,
      `personRowName`. All 73 tests of the 49 failing files pass after the fixes.
    - Found by the new journeys: the hub's graph relay lost every write on a memory-only Gun, so two
      phones of one person never linked (fixed, `graph-relay-routes.ts`).
    - Artifact guard: `scripts/source-fingerprint.cjs` stamps a content hash of the build inputs into
      `build-id.json`; the phone path refuses a stale `dist/` (`artifact-guard.ts`).
    - New: phone-path 21 (J-DM-02), 22 (J-DEAL-01), 23 (J-LINK-01, J-ERASE-01), 24 (phone ↔
      browser both ways), 25 (mixed versions: v1.0.286 DM stand-in); browser-matrix/04 (WebKit both
      roles vs Chromium; WebKit ↔ WebKit opt-in, cannot connect on one host without TURN);
      native-app/45 (stopped receiver, killed sender, Wi-Fi off) and the web viewer in native-app/33,
      written, **not yet run** (the Honor FCP was not connected).
    - Phone path speed: 52.8 min one at a time → 10.0 min (`scripts/run-phone-path.mjs`, 3 shards;
      J-ROOM-03 450 → 110 s; starter tags 210 → 67 s).
    - Full runs after the fixes: run 2 19m14s (one load flake, stage1/83, passes alone; phone path
      blocked by another checkout's suite on 18180+ — `TEST_ALL_PHONE_PATH_PORT_OFFSET` added), run 3
      **clean, 21m34s** (phone path 521 s; light 678 s is the critical path, still above the 15–17 min
      target).
  - **Progress 2026-11-30 (Claude).**
    - Second clean full run: run 4 **21m27s**, all phases green (run 3 21m34s) — two clean runs in
      a row. Then heavy-staged moved behind the talk matrix (behind stage5 that lane ran 697 s,
      longer than light; run 5: matrix 383 + heavy 275, light 685). Five phone-path shards were
      tried and reverted: slower (613 s against 525) and mass's hub stopped answering. Light (~680 s, ~81 test-min on 8 workers)
      is the floor; most of it is creating users (456 × ~3.8 s ≈ 38 test-min). Fixed sleeps in the
      slowest light files are negative checks ("no conversation forms") worth ~1 s of wall time.
    - Real old build: `phone-path/25` with `PHONE_PATH_LEGACY_ROOT=<v1.0.286 checkout, built>` runs
      Bob's phone node and page from v1.0.286 against the current hub: passed (DMs both ways, each
      shown once, also after the old app restarts).
    - New `phone-path/26`: the sender's node is killed (SIGKILL) 3.5 s after a burst to a stopped
      receiver; after both restart each message arrives once. Runs by default since the DM outbox
      (2026-12-01); it was opt-in before.
    - Slow hub (400 ms per call) on 21–26: 21, 22, 24, 25 pass. 23 failed: Unlink kept its confirm
      dialog open until the revocation was published through the hub — fixed, the tap now closes
      it and shows "pending" at once, and focus stays in the page after the later redraw
      (`linked-devices-dialog.ts`, unit tests; stage1/71 caught the focus loss in run 5).
    - **Found 2026-11-30, fixed 2026-12-01 — a DM shown as sent could be lost by a crash:**
      1. Killed 1.2 s after a burst, the sender kept 1 of 5 messages it had on screen: a burst
         takes ~3 s to store (each save waits for the one before; the node's disk gathers writes
         for 1 s). `PHONE_PATH_KILL_AFTER_MS=1200` on `phone-path/26` reproduces it.
      2. Slow hub, killed 3.5 s after: the sender kept all 5, the receiver never got any (2 of 4
         runs). Under load (test:all run 5) the sender kept only 2 of 5 even at 3.5 s. Nothing durable says a message is undelivered until the mailbox journal entry,
         which is written only after the recipient's key lookup and encryption
         (`core/mailbox-delivery.ts` → `DurableMailboxTransport.postEnvelope`); the per-message
         delivery state is in memory.
      Fix (2026-12-01): **DM outbox** (`core/dm-outbox.ts`, `web/services/dm-outbox-hooks.ts`). The
      "still to deliver" record (wire + plaintext) is stored in the same `graph.recordMessages`
      write as the message, under `mine/dm-outbox` (never sent to the hub). It is cleared once the
      other app acks or the mailbox stored it, and re-sent at start and every minute until then
      (quietly: no repeated "delivery failed" toast). A message shows as sent or queued only once
      it is stored on the sender's phone. Second cause found on the way: each save waited ~1.5 s
      for the graph-tab refresh and held the next save behind it (3 s per save); the refresh now
      runs on its own (`conversation-projection-effects.ts`). Results: `phone-path/26` passes at
      3.5 s (five stored by ~2.9 s), on the slow hub 2 of 2, full phone path 33/33 (558 s).
      Left as is: a save still waits ~1.5 s for storage to confirm (the node's 1 s disk delay plus
      the trip), so a kill 1.2 s after a burst keeps 1 of 5 — those never showed as delivered.
      Shortening the delay would slow the starter exchange (owner 2026-11-30: keep it).
    - **Hub out of memory, fixed:** runs 5 and 6 lost `mass/05` (its hub stopped answering). The
      hub hit its 8 GB heap: when mass/05 seeds users mass/04 made on the same hub, Gun receives
      puts without a state and prints `chain not yet supported for …` with its whole chain context
      (the full graph, ~9,000 lines) — 1,981 times in seconds, held in memory as unwritten pipe
      output. A console guard keeps one line per 10 s (`server/bootstrap/gun-console-guard.ts`,
      unit test); mass/04 → 05 now peaks at 206 MB (was 6–8 GB). Open: why those puts carry no
      state after `clear-database` on a memory-only hub.
    - Run 7 with all of the above: **clean, 21m28s** (light 681 s, phone path 526 s, mass 357 s).
    - Real phones, P30 + C10 on 1.0.293 debug: `native-app/33` passes (the web viewer now opens
      the hub on 127.0.0.1: on the LAN address Chromium gives plain http no WebCrypto and the page
      stayed blank). `native-app/45`: the stopped receiver passes; the sender killed after 5
      messages fails like `phone-path/26` (receiver had 1 of 5 after 4 min); Wi-Fi-off not reached.
    - `native-app/45` on P30 + C10 with the outbox: 1.0.294 — the force-stopped sender had stored 4
      of 5 and the outbox sent all 4 again (A had 1 of 5 on 1.0.293), but one resend was refused by
      the mailbox journal: its first copy was journaled before the kill, and a new encryption is
      other input ("domain command id reused with different input"), so with the receiver offline
      it would fail every minute. Fixed: an envelope id already journaled counts as stored
      (`durable-mailbox-transport.ts`, unit test). The spec now checks the messages the sender kept
      (a force-stop at once can catch one before it is stored). **1.0.295: all 3 parts pass**
      (kept 2 of 5, both arrived once; Wi-Fi-off passes).
    - **J-PLACE-08..12 on phones (2026-12-01):** new `native-app/46-android-place-refusals`
      passes 4/4 on P30 + C10 (3.0 min; runs in the phone sweep after 33). Finding: a running app
      fetches the Place catalogue only at start, after its own create and when a new Place shows
      up, so an expired Place stays in its list and map until the app reopens (spec §4.2 says only
      live Places are listed and drawn). Owner (2026-12-01): refetch every 10 min — done
      (`CONFIG.PLACE_CATALOGUE_REFRESH_MS`, `?e2e_place_catalogue_ms=`); 46 checks a running app.
  - **Progress 2026-12-03 (Claude) — start-up and test speed.** A new web user's start had grown
    1.0 → 2.5 s unnoticed (`initialSyncComplete`): (1) the core's fresh-device shortcut ended at the
    first request, now `core.capabilities`, so every start-up snapshot read an empty store for
    ~1.5 s; it now stays fresh through the probe and `domain.pending` on a host that sees outside
    writes (`storeTouched`, the web worker; the phone node keeps the old rule). Codex's 2026-11-30
    note said this broke a stage-5 Nearby case; with it, stage 5 passed 6/6 and 14+15 passed alone
    (one earlier 14/15 failure ran beside another spec's load). (2) Start awaited the support
    greeting's encrypted save (~0.7 s); not awaited now. New user start ~0.3 s idle. (3) The hub's
    public user read waited 600 + 500 ms in a row (missing profile, then age verification); the
    age read now runs beside the others (1.1 → 0.6 s, also for peers resolving keys). (4) A rename
    is sent to the API beside its Gun write, with the stored keys. Test side: `waitForAppReady`
    polls every ≤200 ms, `bootstrapUser` lost its fixed 300/100 ms waits. Per user 5.0 → 2.4 s;
    light 756 → 580 s, 89 → 67 test-min, 360/360 passed; phone path 34 passed. Guards:
    `responsiveness/06-startup-budget` (median start ≤ 2.0 s new, ≤ 2.5 s returning) and over-budget
    lines for the `⏱ bootstrap` steps in `test-timing-report.mjs`. **Open:** a reopen within ~1 s
    of a first start still takes ~1.8 s (records not yet on disk wait out not-found reads);
    stage2/97 failed once under light load (16/16 alone at 8 workers).
  - **Fixed 2026-12-03 (Claude) — Erase this device left the person's data on a phone.** The
    erase cleared the WebView's storage and the keystore, but a phone (or desktop app) keeps the
    person's records in the embedded node's store, so the next identity on that phone listed the
    previous person's Talks (phone-path/23 now checks it; it failed before the fix). Now one wipe:
    the node's former e2e-only `resetForTesting` is `wipe()`, which the page calls through
    `POST /api/core/erase` (shell secret) before it clears anything; it also makes the background
    agent forget the keys and journal. A node that does not confirm fails the erase. Real phone:
    native-app/18 adds a Talk before the erase and checks it is gone after (PH-1, 2026-12-04).
  - **Fixed 2026-12-04 (Claude) — a phone stayed off its Wi-Fi for a minute after Wi-Fi came
    back** (native-app/12 "Wi-Fi disconnect/reconnect" failed often on PH-1 since
    2026-11-09). Not the app's sockets: a fresh TCP connect from the node to the hub also timed out
    (new token-only `GET /api/debug/hub-reach`). Logcat: with Wi-Fi off the phone moved to LTE;
    on Wi-Fi on, the app's offline Nearby started a Wi-Fi Direct peer scan within 0.5 s, and the
    one radio ran no Wi-Fi scan at all until the app's P2P client was removed ~70 s later (Wi-Fi
    rejoined 2 s after). `WifiDirectGroupController` now waits 15 s after a Wi-Fi turn-on before a
    discovery round (`STA_REJOIN_GRACE_MS`, `WifiDirectRejoinGraceTest`) and stops the last peer
    scan when discovery stops. After: 6/6 passed (before: 2 of the last 6 runs failed).
  - **Fixed 2026-12-04 (Claude) — offline Wi-Fi Direct groups broke every 15 minutes, and a
    phone could not open a graph link to a neighbor offline** (native-app/30 offline failed in
    every recent sweep; it was blamed on PH-1 or on the missing FCP). Two bugs:
    1. Group name and passphrase came from the 15-minute rendezvous token, so on every :00/:15/
       :30/:45 each phone saw its own working group as stale, left it and re-formed one (~25 s; a
       Talk sent then was lost). Credentials now follow the room scope and the UTC day
       (`deriveOfflineGroupCredentials`, `offlineGroupAge`); a group keeps yesterday's name across
       the day change (host flag TXT `h=2` / BLE bit 5; a fallback joiner that fails with today's
       credentials tries yesterday's). Owner decision 2026-12-04.
    2. Offline, a neighbor's encryption key (epub) came only from the hub or the group owner's Gun;
       when the owner never had someone's user record, a graph link to them never opened ("no keys
       yet") and Talks to them waited forever. The signed protocol-manifest summary now carries the
       sender's epub (`neighborEpub`); older releases ignore it.
    Real phones, spec 30 offline with 4 phones (M10, P30, C10, PH-1): on 1.0.306 the group held
    across 03:45 UTC (0 stale exits, 3 of 3 before) but C10 -> PH-1 failed on the keys bug; on
    1.0.307 3 of 4 runs passed, one across 04:30 UTC with the Talks sent after it, and the
    failure was not either bug: the M10 had Bluetooth off, so it did not hear that the C10 hosted,
    and it formed a second group (spec 30 now turns Bluetooth on). Online, all 5 phones passed.
  - [ ] **A phone with Bluetooth off can form a second offline group** (seen 2026-12-04, M10): with
    no BLE beacon it sees only bare Wi-Fi Direct owners, misses the host's record, elects itself,
    and the two owners never hear each other (DNS-SD is unreliable), so `planOwnerConflict` never
    runs. Users can have Bluetooth off.
    **Fixed 2026-12-05 (Claude, e2249144):** before hosting or waiting on an elected peer, a phone
    tries a visible Wi-Fi Direct owner with the room's credentials (only a room group accepts them;
    a refused owner is cooled down after yesterday's credentials, then the election proceeds). Unit
    tests for host, wait and refused-owner paths. Real phones, 1.0.308 debug, spec 30 offline with
    `E2E_NEARBY_BLUETOOTH_OFF_SERIALS=<M10>` (M10 + C10 + PH-1): 2/2 passed, one group each time.
    In both runs the Bluetooth-off M10 hosted first and the C10, which had elected the PH-1 over
    BLE while the PH-1 had already joined the M10, joined the visible owner 15 s later through the
    new path (before: it waited). The "Bluetooth-off phone joins instead of hosting" order did not
    occur on the phones; it is covered by the unit test only. Two owners that both already have
    clients now merge too (9ecb84c7): the owner that keeps hosting yields to a rival still there
    after a minute (a rival that cannot hear us never leaves); unit tests only, not reproduced on
    phones. Owners that see each other only as bare sightings (no record on either side) still
    cannot tell which group is the room's.
  - Phone path on the dev.codex merge + e2249144/9ecb84c7 (2026-12-06): 35 passed, 2 opt-in
    mixed-version skips, shards 614/732/641 s (was ~525 s; Codex added phone-path/21 recovery
    cases). The 2026-12-02 flakes (auto-exchange found no starter tag; offline-message direct
    reconnect) did not recur; watch, do not chase.
  - Not fixed, by decision (2026-12-05): a reopen within ~1 s of a new user's first start takes
    ~1.8 s (0.4 s after a 3 s pause). `connectExchangeLog`'s snapshots read `local/…` souls that
    truly do not exist yet; each miss waits out `missWaitMs` (1.5 s, `core/graph-store.ts`), the
    guard against cold-IndexedDB false misses (stage1/94). Shortening it risks a false "empty"
    over stored data; not worth it for a case people rarely hit.
  - Not reproduced (2026-12-05): the hub's "chain not yet supported" flood (2026-11-30). mass/04 →
    05 and the whole mass folder (6/6) on one memory-only hub printed none
    (`E2E_HUB_STDOUT=1` shows the hub's console). The console guard stays.

- [ ] **OPEN-121 — Faster tests with more coverage (owner, 2026-11-26).** Baseline (test:all
  2026-11-25): 23.5 min wall; 419 browser results = 128 test-minutes. The critical path is the
  "light" phase (stages 1–3 + responsiveness, 252 files): 85 test-minutes on 6 workers = 16.1 min,
  while this Mac has 14 cores / 64 GB (`scale_down_only 6` never scales up). Phone path: 3 shards,
  5.1 / 5.1 / 8.6 min. Android: release smoke 2.6 min; the full sweep records no step times.
  Steps, each proven by test:all runs (owner allowed runs for this work):
  1. **Measure.** A per-spec timing table in test:all from its blob reports; step times in the
     Android sweeps.
  2. **Quick speed wins.** Light-phase workers 6 vs 8 vs 10 (two runs each); split the longest
     files (stage5/14 6.3 min, stage3/00 matrix 6.3, stage5 starter-tags 4.9, mass/06 4.6,
     stage4/05 taxi 3.6) and start long files first; rebalance phone-path shards by measured time.
     Target ~15–17 min, green twice.
  3. **Fewer fixed sleeps.** Specs and helpers hold 741 `afterSync()` (0.2 s), 145 `afterLoad()`
     (0.3 s), 264 `afterAction()` (0.1 s), 86 `waitForTimeout` (226 s) and 57 raw sleeps (161 s):
     ~10 test-minutes counting each once, more inside loops (`helpers/talks-matching-flow.ts`
     alone has 26). Replace with condition waits in the 20 slowest files; a lint rule
     against new `waitForTimeout` in specs.
  4. **Coverage.** Bring `docs/testing/journey-coverage.md` up to date (no rows for starter tags /
     tags in common, auto exchange, row gestures, linked devices, Deals, map tab, DM
     responsiveness; some "—" already covered, e.g. `native-app/38`). Fill, cheapest first: real
     phone J-ANS-01, J-SUPPORT-01, ~~J-PLACE-08..12~~ (`native-app/46`), full J-PROFILE-01; phone path J-NEARBY-02..05,
     J-START-04, J-CHAT-02; web J-PLACE-02..06, J-ANS-01, J-CHAT-04. More portable core contracts
     on the phone's Node (5 of 280 candidates). A few key journeys on WebKit (iPhone stand-in).
     Release smoke pairs the oldest and newest Android (FRD 7 + C10 14).
  5. **Android sweep.** Step times; run independent phone pairs in parallel; track flaky specs.
  **Progress 2026-11-26:** step 1 done: test:all prints a per-phase / per-spec timing table
  against the previous run (`scripts/test-timing-report.mjs`, saved to `test-logs/timing-*.json`);
  Android sweeps keep their step and spec times in `test-logs/android-sweeps/` (test:all used to
  delete them with `blob-report/`). Step 2: light 8 workers on 14+ cores (10 failed one cross-user
  deal wait under load; that wait is now 30 s like the spec's other cross-user waits), the 6-min
  talk matrix in its own wave-1 lane (it started ~6 min into light and ran alone at its end),
  phone-path shard times refreshed. Runs: 21m14s (8 workers), 19m23s (10, one failure), 18m38s
  (lanes; Jest `system-routes` 404, its 3rd test:all one-off, now reports who answered), 18m25s all
  green. Wave 1 is now paced by stage5 → heavy (6.1 + 4.6 min) and wave 3 by `mass/06`. Step 3
  began: 7 sleeps before waiting calls left `helpers/talks-matching-flow.ts` (~1 test-minute);
  next the slowest files' own waits. Step 4 began: `journey-coverage.md` brought up to date.
  **Where a test's time goes (2026-11-26, timed `bootstrapUser` steps):** fixed sleeps written in
  specs total only ~6 of 127 test-minutes; creating users is the big cost: 449 users per run ×
  ~3.8 s (open app 1.9 s + rename and hub check 1.6 s + place 0.3 s) ≈ 29 test-minutes. Of the app's
  ~2.5 s start, **~1.5 s is the device core answering its first snapshots from an empty store**: the
  core has a fresh-device shortcut (empty answers, no reads), but the first request the app sends,
  `deviceGraph.setLocation` (memory only), ends it, so every start-up snapshot reads Gun for missing
  records. **Fixed 2026-11-26:** the worker host ends freshness on any Gun put (`Gun.on('opt')` →
  `root.on('put')`, like Gun's lib/erase.js; `createCoreHandler({ storeTouched })`), so the shortcut
  survives `setLocation` and `collection.eraseRetired` safely. Start-up 2.59 → ~1.0 s; test:all
  127.8 → 117.7 test-minutes, 18m44s → 17m31s, all e2e green. stage3/24 had its own bootstrap that
  typed the new name without waiting for the app: with the faster start the name landed while the
  user was still being made and was lost. The spec now waits for app ready; the app race (a rename
  typed in the first second or two of a new user's first start was lost). **Fixed 2026-11-29:**
  register handlers before identity adoption renders Settings; a browser regression holds room
  initialization open, changes the name and checks it again after reload.
  **Nearby test flake fixed 2026-11-29:** the last asynchronous graph-owed update could start the
  warm-link timer after the test advanced its clock. Apply that update before advancing time;
  the formerly flaky case passed 12 consecutive runs.
  **Eight-user scroll test repaired 2026-11-29:** its retired Global-room query returned zero and
  timed out after 90 s even with all seven peers visible. It now checks the current Nearby rows and
  scroll container; two consecutive runs passed in 1.6 min total. The broader speed and coverage
  plan and full-suite timing target remain open.
  This is a product start-up gain too: every new web user's first start. Also: `pinStableE2eLocation`
  awaits a full Nearby tick, whose announce swaps wait 15 s per gone neighbour (`SWAP_TIMEOUT_MS`);
  harmless when specs clear the hub between tests, 29 s when they do not.
  **Coverage 2026-11-26:** the two newest product paths now run on the phone route:
  `phone-path/14` auto exchange (J-AUTO-01..03, the shared journey) and `phone-path/15` starter tags
  (J-TAGS-01: both Contacts show the true 15 tags in common, 6–13 s after deciding); each 3/3
  alone and green inside test:all (18m44s, phone path 362 s beside mass 364 s).
  **Coverage 2026-11-28:** the four remaining gaps from the list. Journeys written once in
  `tests/e2e/journeys/` and run on more than one route:
  - Web: `stage2/99` runs the Place journey (J-PLACE-01..07: another browser finds and enters the
    Place, the hub lists both, the empty Place stays listed for a user who opens the app later);
    `journeys/place-journey.ts` is shared with `phone-path/01`. 38 s.
    `stage2/99-delete-answer-journey` (J-ANS-01..03) and `stage2/99-talk-match-chat-journey`
    (J-TALK-01..03, J-CHAT-01, J-CHAT-04 with the slow-save check) run the phone-path/real-phone
    journey bodies unchanged in two browsers; both 3/3, ~25 s each. Every listed web gap is filled.
  - Phone path: `phone-path/19` the Nearby ring on three phone nodes (J-NEARBY-01/02, each Talk
    ~4.5 s); `phone-path/20` finger swipes on Talks rows checked on the author's side (J-ROW-01: the
    Like is decided as a match and both get the conversation, a Pass sends nothing; 3/3, 40 s);
    `phone-path/06` now also verifies the TechSupport greeting's signature (J-SUPPORT-01).
  - Real phones: `native-app/44` on P30 + C10 (debug 1.0.293), 2.4 min: signed greeting on each
    phone, rename seen by the other phone, delete an answer (the author withdraws the
    conversation), finger swipes through CDP touch on the WebView. Passed.
  Found on the way: a toast over the top Talks row takes the finger's touch, so a swipe there does
  nothing until it fades (the journey waits it out, as a person would).

- [ ] **OPEN-99 — PH-1 Bluetooth crash loop during the walk (2026-10-31).** From 13:08:45 the
  stack aborted every ~4 s (`startup_timer_expired`, then the Bluetooth HAL) until a reboot; no
  crash in the 30 minutes after it. Storage was fine (72% free). IinPublic's involvement is
  unknown: the planned force-stop test was not run before the reboot. Treat as an observation
  unless it recurs with a BLE-using Always mode.
  **2026-11-25 (debug 1.0.289, PH-1 back on USB):** no Bluetooth abort on the PH-1 in 3 × native-app/43
  on four phones and a 30-min screen-off soak (crash buffer empty, 146k logcat lines). The soak did
  not load its radio much: offline, the PH-1 advertised once and stopped; only the P30 advertised
  throughout, restarting its advertiser 26 times in 31 min (a new payload per id rotation). New
  evidence: the C10's own Bluetooth stack (`com.android.bluetooth`) aborted 6 times 11-16..11-24
  on vendor-HAL assertions (`LE_CREATE_CONNECTION_CANCEL` ×2, `LE_ENERGY_INFO`,
  `LE_SET_EXTENDED_ADVERTISING_ENABLE` ×2 — "is the HAL sending commands, but not handling the
  events"). IinPublic opens no LE connections; whether its advertiser restarts reach those HALs is
  unproven. Possible hardening: change the advertised data in place (`AdvertisingSet
  .setAdvertisingData`, API 26+) instead of stop/start per rotation.
  **Hardening (debug 1.0.291):** on Android 8+ the presence beacon is one advertising
  set (`BlePresenceAdvertisingSet.kt`, loaded by name for Android 7's verifier) whose data is
  replaced in place; a refused update starts it over; Android 7 keeps the old path. Same air
  format (legacy, non-connectable, ~250 ms, medium power). Phones, offline 20 min: P30 and PH-1
  each 1 advertise start and 2 in-place updates (two 15-min id rotations), each saw the other's
  current id within 3 s and both earlier ids; no Bluetooth crash. Diagnostics now report
  `bleAdvertise.updates` / `inPlace`. The C10 and FRD start no beacon offline, by design: the C10
  had no Nearby-devices permission after the spec's data reset, and the FRD (Android 7) cannot join
  a group by credential, which the beacon requires. Keep OPEN-99 open as an observation; close it if
  no PH-1/C10 Bluetooth abort appears in later runs.
  **2026-11-26 (debug 1.0.292):** no Bluetooth abort on the C10 or PH-1 (crash buffers cleared
  before, empty after) across native-app/43 on P30, C10, FRD and PH-1, after a P30 + C10 release
  smoke.
  **2026-11-29 inspection:** C10 crash buffer contains a Bluetooth stack abort on 2026-11-28 at
  21:07:48, the same vendor HAL `LE_SET_EXTENDED_ADVERTISING_ENABLE` assertion. The circumstances
  and IinPublic's involvement are unknown; the PH-1 buffer contained no Bluetooth abort in the
  inspected entries. Continue monitoring rather than close this observation.
  **2026-11-30 inspection:** another C10 Bluetooth stack abort at 10:22:06 (`Done waiting for debug
  information after HCI timeout (LE_CREATE_CONNECTION_CANCEL)`); IinPublic 1.0.293 installed, not
  running at inspection, so whether it ran at 10:22 is unknown. P30 and FRD crash buffers: none.

## Paused implementation and field qualification — track, but do not start new features

OPEN-103 and OPEN-81's remaining adoption work are paused under the maintenance-only
direction. Fix an existing privacy or correctness defect if it is verified; otherwise leave their
remaining implementation scope parked. OPEN-76/77 remain open release or evidence tasks, not
active feature development.

- [ ] **OPEN-103 — OPEN-91 follow-on: sharing-policy compatibility migration and legacy audiences.**
  Complete the deferred P2 scope: migrate historical graph copies, review legacy shared roots and
  audiences, and enforce sharing settings consistently at the compatibility boundary without
  reopening hub-visible private relationships.

- [ ] **OPEN-81 — Match collection outings: prepare Talks, walk through a mall or ride transit,
  collect replies, then review the few people who matter most (started 2026-10-20).** The transport
  is substantially ready (multiple OUT Talks, Nearby v3, delayed mailbox replies, Android offline
  links and background mode), but the product still treats the activity as unrelated broadcasts,
  replies and Contacts. The shipping gate is one continuous, resumable workflow with an honest
  summary and useful ranking. Do not call the use case ready from the 498-person simulation alone:
  physical qualification currently covers four phones, including the native background agent, but
  literal walking/transit qualification is still outstanding. G1–G6 and the finished parts of
  G7/G8 are in `docs/completed.md` (2026-11-24); only the items below remain.
  - [ ] **G7 — Qualification gate.** Add a deterministic 498-person model for ranking and storage,
    a 10–20 simulated-client outing, and physical Android runs for walking movement, subway/no-GPS,
    Wi-Fi ↔ cellular ↔ offline transitions, screen-off, restart, delayed replies and repeated
    encounters. Keep the existing four-phone test, but do not use it as the crowd-scale claim.
    - [ ] Carried field gate: literal walking movement, a transit/subway route with genuine no-GPS,
      physical repeated encounters and broader vendor battery behavior. Fixed coordinates, radio
      toggles and simulated reconnects do not qualify those real-world conditions.
      **2026-10-31 walking attempt, app 1.0.207, not passed:** P30 + PH-1 carried, FRD-L04 left at
      home. `walk-out` matched both peers within seconds; both encounters stayed in one outing
      with no duplicates, and the outing survived an app restart. Limits: the owner ended the
      outing mid-run (13:08:08) and it was reopened by editing its record over USB; `walk-return`
      took 10 minutes; journey-bob's `walk-late` reply never arrived, with the PH-1 rebooted and
      its app opened by hand during that step; distance walked and GPS loss were not recorded.
      See OPEN-99; OPEN-95, OPEN-96 (closed 2026-11-11 on phone journeys, no walk), OPEN-97, OPEN-98, OPEN-100 and OPEN-102 are complete. Rerun after OPEN-96. Transit remains not run.
  - [ ] **G8 — Adoption and abuse edges.** Measure the cold-start case where receivers lack saved
    auto-answers, add actionable pending states, carry the completed starter credit/block-count
    policy into launch review, and treat iOS as unsupported until its native background/discovery
    work is qualified.
- [ ] **OPEN-76 — Physical transport, radio and battery measurements (carried over from OPEN-40
  G2.5 and its P1 discovery item on 2026-10-20).** The 2026-10-18/20 rounds
  (`docs/testing/android-transport-measurements.md`) cover hub, LAN, offline Wi-Fi Direct, mobile
  data, isolated BLE, duplicate accounting, provider duty counters, and online↔offline Talk exchange
  with concurrent Wi-Fi STA + Wi-Fi Direct on three supported phones. The only remaining gate is the
  owner's long unplugged battery run; Android's USB-attached battery model cannot substitute for it.
  Also carried from OPEN-72: on a phone, writing the incoming cluster (~0.8 s) and
  `cacheReceivedTalk` (~0.6 s) dominate accepting a Talk, and the mesh ACK wait
  (`DEFAULT_MESH_ACK_TIMEOUT_MS`, 3 s) is shorter than a phone's ~3.7 s round trip, so a slow
  receiver gets one redundant re-flood (deduplicated). Tune with the measurements, not before.
  Automatable parts A–D are done (`docs/completed.md`, 2026-11-24).
  - [ ] **Owner overnight run, 2026-10-31 23:17 to 2026-11-01 10:11 (11 h 54 min, 1.0.217): not a
    pass.** No active hour was run (screen on 3 to 4 min per phone). P30 gave no result: Huawei
    scheduled power off (about 00:30, back about 08:00), so the app was gone by morning. PH-1: 89%
    to 83%, same process alive, awake 12.5%, app CPU about 3 min, Bluetooth scanning for the whole
    run, gauge unreliable (bad battery). FRD: 91% to 50% (3.4% an hour, about 1,200 mAh), same
    process alive, awake 63%, app CPU 2 h 27 min, wake locks only about 12 min, about 23,000
    wakeups, led by GPIO23 (12,857) and Wi-Fi receive; deep Doze only about 58 min. Node on the FRD
    kept polling all night while PH-1 stayed asleep. How much of the FRD drain is the app is
    unproven: it needs a control night with the app stopped. Rerun on P30 with the schedule off,
    and on the FCP. Also seen: bursts of Gun `chain not yet supported` dumps in the Node log (about 5 to
    7 MB on FRD and PH-1 at the 10:12 wake-up). Likely cause, not reproduced:
    `sweepTransientSignalGraph` deletes `p2p-signal` parent nodes that open chains still hold, so
    gun.js line 642 replays their links with no state. A delegate-invite lookup that finds nothing
    now answers 204 instead of a logged 404.
  - [ ] **Owner daytime run, 2026-11-01 about 10:52 to 17:22 (6.5 h, 1.0.217): not a pass.** No
    active hour again (screen on 3 to 9 min), and the FRD app was not stopped, so no control. C10:
    63% to 55% (1.2% an hour), app alive until 17:23:06. P30: 89% to 82% (1.1% an hour), but the app
    only ran about 15 min, so that is close to a no-app figure; last log 11:04:46, cause unknown, no
    crash record. PH-1: 92% to 80% (1.8% an hour), alive. FRD: 47% to 20% (4.2% an hour), alive,
    awake about 63% again. FRD also lost charge on the USB hub, so it needs a wall charger.
    **Crash found and fixed (source only, not on a phone yet):** C10 Node exited with status 7 on
    `send ENETUNREACH 224.0.0.251:5353`: bonjour-service throws mDNS send errors unless given an
    error callback. `LanGunDiscovery` now passes one. The error reaches logcat (tag `nodejs`) but
    not `node-stdio.log`, and Android then delayed the service restart by over an hour.
  - [ ] **Owner action:** perform the long unplugged battery run after the automated harness is
    ready; procedure and acceptance evidence are tracked in `docs/OWNER-TODO.md`.
- [ ] **OPEN-77 — Protocol release key custody (operator action, carried over from OPEN-40 on
  2026-10-20).** Place the K3 and K4 vault/passphrase pairs in separate durable offline backups,
  verify restoration, and remove the working copies from the development machine when the release
  ceremony no longer needs them. K3 signed M3 and is spent; K4 signs M4, which must commit a newly
  generated K5. Do not call custody production-ready merely because the local encrypted files exist.

OPEN-13 and the website/Android portion of OPEN-06 were completed on physical Android hardware on
2026-09-20; evidence is in `docs/completed.md`.

All other standalone Android and Mac↔Android matrix work is complete: logical device selection,
directional browser/app pairs, multi-phone convergence, background/foreground, force-stop/restart,
Wi-Fi interruption, offline resynchronization, and Android Keystore custody are archived in
`docs/completed.md`.

## Deferred open issues — not in the current execution queue

The following IDs remain open for traceability, but website/Android work takes precedence. Do not
start them unless they become a direct blocker or are explicitly promoted.

### Android distribution channels

- [ ] **OPEN-119 — Exchange transport and storage beyond OPEN-114 (deferred, new work).** Split out
  of OPEN-114 when it closed (2026-11-25). A BLE transport (link frames are already split to its
  size); UDP multicast for content only, as an optional route on Android Wi-Fi (researched: not on
  web, iOS needs an entitlement, lossy in crowds); local storage as the next cost.
  Remembered local reads: settled 2026-11-25 — the off-by-default `remembersReads` (answered repeat
  reads from Gun's own graph objects, which Gun changes and `.off()` deletes) was replaced on
  2026-11-21 by the RAM node cache (`cacheInRam`, own copies, evicted on any write), on in every
  host; the unused option was removed.

- [ ] **OPEN-115 — Website APK and Play install cannot replace each other (deferred).** Since
  2026-11-24 every release offers the signed `.apk` on iinpublic.com beside the Play `.aab`. Both
  use `applicationId "com.iinpublic.app"`, but the website copy is signed with
  `secrets/android-release.keystore` and the Play copy with Google's managed app-signing key, so a
  phone with one installed rejects the other (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`) until it is
  uninstalled, which loses that phone's local identity, keys and contacts unless it was linked to
  another device first. Options (`docs/guides/DEPLOY_PRODUCTION.md`, "Android distribution channel
  strategy"): a separate `applicationId` for the website build (plan A), a guided device-link
  migration before switching (plan B), or uploading our own key to Play so both copies share one
  certificate. Deferred by the product owner 2026-11-24.
  **2026-11-25 owner decision: the website offers Play's own signed universal APK** (same
  certificate as the Play install). Done locally: `npm run release` no longer publishes our APK;
  `npm run release:website-apk -- <universal.apk> [--dry-run]` checks the Play signing certificate
  (`PLAY_APP_SIGNING_CERT_SHA256`), package, version and 16 KB alignment, then publishes it
  (`docs/guides/DEPLOY_PRODUCTION.md`). Checked on this Mac with the debug APK (wrong cert and
  wrong version refused, dry run passes).
  2026-11-26: the Play app signing certificate's SHA-256 (from Play's `deployment_cert.der`,
  `secrets/certificates/`, RSA 4096, `75:18:82:C3:…:F3:C0`; ours is `6b35ab4b…`) is built into the
  script, and with no path it takes `~/Downloads/<versionCode>.apk`. Dry run on Play's real 1.0.286 "Signed, universal APK" passes. It found two fixes:
  Play adds a v3.2 hybrid post-quantum (ML-DSA) signer for SDK 37+ that apksigner cannot read on a
  JDK before 24 (the script then verifies up to SDK 36 and says so), and a "Source Stamp Signer"
  line that is not an app signer. Left: after the next release's `.aab` upload, download the universal APK
  and run `npm run release:website-apk`; the 1.0.286 website APK (our key) moves once by device link (plan B).

### TechSupport identity protocol

- [ ] **OPEN-28 — Split TechSupport authority by role (deferred).** Introduce a versioned identity
  protocol with separate offline root/delegation authority, support DM/decryption operator keys,
  and a limited announcement signer. Give each role a distinct trust anchor, rotation window, and
  compromise procedure; do not make the online announcement role capable of reading questions,
  issuing delegates, or signing identity continuity. Deliberately deferred by the product owner
  2026-09-22: OPEN-27/29/30 must not depend on this, and it adds real protocol complexity (a new
  versioned identity format, more trust-anchor categories) that isn't worth taking on yet.

### Other desktop platforms

- [ ] **OPEN-07 — Sign the Windows release artifacts (deferred).** Select a trusted code-signing
  identity, sign the NSIS installer and installed executable, and verify the signature in the
  Windows installed-release gate.

- [ ] **OPEN-10 — Unblock Ubuntu Playwright WebKit (deferred).** The `ubuntu-test` owner must install
  Playwright's missing system dependencies (`libavif16`/`playwright install-deps`, as appropriate)
  with sudo; then run `npm run test:e2e:ubuntu:webkit` and retain the returned report. The SSH test
  user intentionally has no passwordless sudo.

### CI infrastructure

- [ ] **OPEN-12 — Connect native jobs to real CI runners (deferred).** Register and harden the Mac
  mini, Windows, and Ubuntu hosts as CI runners for their native-app jobs. Jobs must perform
  availability checks before installation or tests and retain platform artifacts on failure.
  Android-targeted X3 acceptance should run locally first; CI scheduling is not a prerequisite for
  OPEN-13.

### iOS, nearby transports, certification, and external review

Do not start these until the required iPhone/nearby-transport hardware, owner access, or external
review capacity is available and the issue is promoted after the website/Android queue.

- [ ] **OPEN-26 — Complete other-platform custody adapters and review (deferred).** The iOS
  Keychain adapter (`AppleCustodyBridge.swift`) compiles since 2026-11-25 (a type error in `read`
  fixed) and passes `npm run check:apple-custody` (iOS type-check + the real handler against the
  macOS Keychain, 13 checks). Still to do: run it in an iOS shell (OPEN-21), select reviewed
  credential-store providers for Windows/Linux, and obtain the external custody security review.
  The website and Android custody boundary is complete under OPEN-06.

- [ ] **OPEN-21 — Add iPhone native-shell coverage (deferred).** Build an iOS shell, add
  clean-profile and automation support, and include it in the central matrix when suitable
  hardware is available.

- [ ] **OPEN-22 — Prototype and verify Apple Wi-Fi Aware (deferred).** On supported physical
  devices, test discovery and data paths in both iPhone→Android and Android→iPhone directions,
  plus same-LAN iOS↔Android Gun convergence.

- [ ] **OPEN-23 — Prototype BLE discovery and route upgrade (deferred).** Measure throughput,
  battery use, background behavior, and upgrade to a high-bandwidth route. Do not select BLE as a
  Gun data transport until measurements demonstrate a product need.
  **Android measurements 2026-11-25 (debug 1.0.291, C10 Android 14 + PH-1 Android 10, offline):**
  discovery from a cold launch: beacons on 15–25 s after launch (app start), each phone saw the
  other 0–9 s after both beacons were on (one 26 s), 3 runs. Background: with Nearby "while the
  app is open" (the default) the screen going off stops discovery by design (beacons 1–2 % of
  30 min); with "Always" both beacons ran the whole 30 min screen-off (C10 211 scan results, saw
  the PH-1 2 s before the end; the PH-1's page last saw the C10 179 s before the end although its
  radio counted 1,341 results — one sample, maybe the WebView throttled while the screen was off).
  Battery (C10 on USB, `batterystats` estimate, 30 min screen-off): the app 4.4 mAh with the beacon
  off, 3.3 mAh with it on all the time — mostly the node's wakelock; the beacon's own cost is below
  the estimate's noise (~7–9 mAh/h ≈ 0.2 %/h of 5000 mAh). A real drain number needs an unplugged
  run. Route upgrade: native-app/30 offline (`E2E_NEARBY_OFFLINE_WIFI_DIRECT=1`, 2 phones) passed —
  found over BLE only, the PH-1 hosted a Wi-Fi Direct group, the C10 joined by credential, Talks in
  3.2–5.5 s (p50 4.3 s), background delivery OK. Not measured: BLE data throughput (no BLE data
  transport; DEFERRED-08), iPhone.

- [ ] **OPEN-24 — Maintain the physical-device certification matrix (deferred).** Keep at least two
  iPhones, two Android devices, and one desktop node across supported OS ranges. Cover foreground,
  background, locked-screen, normal Wi-Fi, isolated LAN, no-Internet, cellular-NAT, and mixed
  routes; record latency, throughput, battery drain, reconnect time, and forwarding bytes.
  `npm run verify:devices` validates the inventory schema; the physical run inventory is currently
  empty.

- [ ] **OPEN-25 — Complete the external transport security review (deferred).** Review cellular
  peer forwarding and BLE discovery/data transport before either is enabled by default. Track any
  remediation as new ordered issues.

## Deferred product decisions

These are deliberately outside the execution order above. Promote one to a new `OPEN-nn` issue
only when it receives an owner and product scope.

1. **DEFERRED-01 — Multiple identities/profile switching on one device.**
2. **DEFERRED-02 — Durable person identifier for linked-device clusters.**
3. **DEFERRED-03 — Cross-device aggregation policy** for contacts, blocks, conversations, Q&A,
   credit, and reputation; v1 remains mutual-link/display merge only.
4. **DEFERRED-04 — Precise-location sharing** as an explicit opt-in feature.
5. **DEFERRED-05 — Talk bridging through a middle person.** Discovery gossip and configurable
   mesh forwarding remain v1; content bridging remains v2.
6. **DEFERRED-06 — Geographic/topic DHT indexes** after privacy and enumeration review.
7. **DEFERRED-07 — Advanced v2 relay guarantees, incentives, and accounting.**
8. **DEFERRED-08 — BLE Gun data transport** only after OPEN-23 demonstrates measured need.
9. **DEFERRED-09 — Broader public-image graph** beyond Me-tab Q&A and contextual
   credit/reputation.
10. **DEFERRED-10 — React Native/Expo product effort.** The measured React DOM pilot was rejected;
    native presentation work requires a separate owner, budget, and migration plan.
11. **DEFERRED-11 — Enterprise TechSupport custody controls.** Consider HSM/KMS-backed signing,
    hardware tokens, threshold/two-person approval, centralized monitoring, and formal external
    audit only when product scale, staffing, regulation, or measured threat level justifies their
    operating cost. OPEN-27 through OPEN-30 must not depend on these controls.
12. **DEFERRED-12 — Deliberate Talk sending to contact groups (owner idea, 2026-12-05).** Explore
    repurposing the Contacts-tab Broadcast action as **Send Talk to group**: select a Talk and a
    specific group of contacts for an explicit send, especially for a Talk whose automatic
    Broadcast is Off. Public Broadcast On Talks already go automatically to eligible Nearby/Place
    recipients (§6.1a), so a second public-broadcast control is potentially confusing. Here
    “manual” means the user deliberately chooses the Talk and audience; it does not change the
    separate Auto/Manual answer-privacy setting.

    **Existing behavior:** Contacts already offers a group-and-Talk picker; groups come from
    contact relationship labels, custom labels and All. The selector currently includes both
    public and Broadcast Off created/copied Talks that have not expired, excludes blocked contacts
    from the resolved audience, and sends the selected Talk to that group. See
    `src/web/ui/broadcast-controller.ts`, `src/shared/contact-groups.ts` and
    `src/core/broadcast-selection.ts`. Group sends are already documented in spec §6.1b; this
    proposal is an enhancement and clarification of that path, not a new implementation from zero.

    **Explore before promotion:** Decide whether the picker should show only Broadcast Off Talks,
    default to them while permitting an explicit public-Talk send to contacts outside the automatic
    audience, or offer both with clear labels. Decide whether to support multiple groups or
    individual exclusions, how membership changes after confirmation affect the recipient set,
    and how a deliberate resend or an edited Talk should behave. Distinguish private **audience**
    selection from answer privacy and from group chat; do not silently make the Talk public.
    Review per-recipient encryption, blocked contacts, deduplication, retraction and delivery
    status, including contacts outside the active room and unavailable peers. Follow the current
    direct-link/offline rules (§31.9); do not promise mailbox or offline delivery without a
    separate approved design. Align any background processing with REQ-MOBILE-BG-01–08.

    **Acceptance when promoted:** The user can see the selected Talk and intended recipients
    before confirming; the explicit send targets only eligible selected contacts, with no change
    to the Talk's Broadcast On/Off state or automatic public exchange. Preserve contact-group
    membership privacy, block and audience rules, and report actual outcomes without implying
    delivery to unreachable peers. Test public and Broadcast Off Talks, overlapping groups,
    excluded/blocked contacts, repeats and edits, and verify results on recipients as well as the
    sender. Do not implement or alter the current control until this deferred feature is promoted.
13. **DEFERRED-13 — Discoverable, editable starter Talks (owner idea, 2026-12-05).** Make it easier
    to begin with a useful example and edit it into one's own Talk. Expand and improve discovery of
    the existing template library with examples of Pair-tags, Flow, Survey and genuinely branching
    Route Talks. Cover common social, activity, learning, community and practical-exchange needs;
    proposed topics, sources and limitations are in `docs/design/starter-talk-catalog-research.md`.

    **Existing behavior:** The app already has 11 editable templates in
    `src/web/ui/talk-templates.ts`, accessible through Talks → Create talk → Start from a template,
    plus separate starter tags and practice-contact Talks. The editor's Public checkbox currently
    defaults on, and a starter-tag Like can teach the chatbot. The conditional empty-list shelf may
    be hard to rediscover; evaluate and improve the existing entry points instead of adding a
    competing library or presenting practice bots as real people.

    **Owner's manual default:** A new Talk copied from a starter starts with Broadcast Off, and
    answers saved through the starter experience start manual/not reusable by the chatbot. Each
    respondent answers manually unless that respondent explicitly opts into auto-answering this
    Talk. Sharing, automatic response and future answer reuse require separate explicit opt-ins;
    none silently changes the others or global settings. Clarify how this interacts with the
    current Tag Like behavior before implementation;
    do not silently change existing starter tags, previously saved Talks or answer rules. A draft
    or preview creates no answer/contact and sends nothing. A deliberate group send, if later
    supported by DEFERRED-12, is an explicit audience choice rather than making the Talk public.

    **When promoted:** Provide clear descriptions, previews and editable copies for all four
    shapes; keep the library accessible after the first run and support English/Chinese. Validate
    complete branches and decline paths, localization, copy/edit isolation, manual answer
    persistence, explicit sharing/reuse, and no sends or chatbot learning on preview/cancel. Test
    the journey with people unfamiliar with Talk types and use launch-community feedback before
    treating U.S. activity statistics as local popularity. Deferred; no implementation is implied.
14. **DEFERRED-14 — Broader person, Talk and own-answer statistics over time (2026-12-05).**
    The three initial product figures are promoted as OPEN-123; keep broader analytics deferred.
    Explore further statistics and recent-activity views for people, Talks and the user's answers, with
    explicit time windows and clear meanings for “most recent.” The source audit, example user
    journeys, time/count/privacy contracts and open decisions are in
    `docs/design/iinpublic_talk_aggregation_todo.md`. Existing local tag popularity, person
    similarity, Talk statistics and graph-history projections must be audited and reused. All
    persisted statistics and indexes belong in the existing Gun.js graph, without a separate
    database or central analytics store; a count
    of people who like a tag is not the same metric as a count of Talks containing it.

    **Before promotion:** Confirm which interaction, Talk and answer events define recency; define
    revision and distinct-respondent counts, observed versus peer-claimed time, local timezone and
    late-event behavior. Keep private answers local, apply current authorization and block rules,
    show locally available scope and incomplete history, and never imply a complete global view.
    Check graph index/pagination limits and validate with synthetic multi-peer tests before using
    an aggregate for chatbot decisions. This is research/deferred work, not a request to build a
    central collector or a claim that the proposed views already exist.

## Verification rules

1. Put E2E specs in the lowest stage with enough users and add a companion `.md` explanation.
2. Assert durable state or stable UI signals, not transient toasts.
3. If a test exposes a product bug, fix the product rather than weakening the assertion.
4. Check platform availability before installation, build, or test work.
5. Move completed work to `docs/completed.md` immediately and retain its validation evidence.

## Nightly jobs

- `npm run health`
- `npm run test:e2e:parallel`
- `npm run test:e2e:heavy`
- `npm run test:e2e:mesh`
