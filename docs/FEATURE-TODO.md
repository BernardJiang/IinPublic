# New and deferred features TODO

The current lists are [all open work in five categories](TODO.md), [owner actions](OWNER-TODO.md) and this file:
the details of category 4 (features) and category 5 (iOS and other platforms).

## Feature list by status

Regrouped 2026-12-23. These are categories 4 and 5 of [TODO.md](TODO.md), which holds the short list of what
is left. Inside a group the most important or simplest item is first. An item's id leads to its detailed record below. "First ten items" in the records below
means the numbered list of 2026-12-06.

### In progress

- **[Recent-activity figures (OPEN-123)](#feature-open-123) — Owner-prioritized, in progress.** Show a person’s last interaction with me, distinct known responders and latest reply on my Talk, and my recent current answers; persist private, rebuildable indexes in Gun.js.
- **[Adaptive daily whereabouts tracks (OPEN-127)](#feature-open-127) — In progress.** Record private daily tracks as signed device events, sampling sparsely while stationary and with useful resolution while moving; Node.js owns policy and storage, and the map is a read-only projection.
- **[Match-collection outings (OPEN-81)](#feature-open-81) — Promoted; field gate pending.** Complete automated work first; realistic walking and transit qualification still requires physical runs.
- **[Precise-location sharing (DEFERRED-04)](#feature-deferred-04) — In progress.** Offer precise location only through an explicit opt-in.
- **[Broader statistics and aggregation (DEFERRED-14)](#feature-deferred-14) — Convenience pass done 2026-12-16; broader design under [OPEN-128](#feature-open-128).** A Talk's results are one tap on the 📊 count of its row (every type but a Tag); Talks ⋯ → 📊 Statistics shows all my Talks by title, who answered by name, answers per day, most-liked tags and places, all counted on the device (spec §13.5). Still under review: how to summarize hundreds of Talks and peers, and person and own-answer statistics over time.
- **[Tap-only onboarding and intent pairs (DRAFT-OPEN-82)](#feature-draft-open-82) — In progress.** Explore a no-typing first run, buy/sell intent tags, generated starter Talks and invitations.
- **[Editable starter Talks (DEFERRED-13)](#feature-deferred-13) — Done for release 1 (2026-12-15, `a4ec5e6d`).** Ten starter Talks from the e2e scenarios (en + zh) replace the demo bots: the user's own Talks, Broadcast Off, turned on, edited or deleted like any Talk. Left for later: the "Preview my first Talk" experiment below.
- **[Post-coupon reviews and surveys (DRAFT-OPEN-84)](#feature-draft-open-84) — In progress.** Build the minimum coupon flow needed for short feedback Talks, with cadence and privacy controls.
- **[Encrypted migration and two-device sync (WP5)](#feature-wp5) — Partially implemented.** Finish authorized encrypted migration and synchronization, including remaining revocation and erase gates.

### New — not now (waits until the owner starts it)

- **[My trail: replay my day on the map (OPEN-130)](#feature-open-130) — New feature, not now (owner, 2026-12-23).** Play back my own past track with figures along the way, such as Talks exchanged at a place.

### Promoted, not started

- **[Broader public-image graph (DEFERRED-09)](#feature-deferred-09) — Promoted.** Extend the public-image graph beyond existing profile Q&A and contextual credit or reputation.
- **[Linked-device person identifier (DEFERRED-02)](#feature-deferred-02) — Promoted.** Consider a durable person identifier for a cluster of linked devices.
- **[Cross-device aggregation policy (DEFERRED-03)](#feature-deferred-03) — Promoted.** Define how linked devices combine contacts, blocks, conversations, answers, credit and reputation.

### Deferred — connections and reach

- **[BLE discovery and route upgrade (OPEN-23)](#feature-open-23) — Deferred.** Measure BLE discovery, battery and background behavior and its upgrade to a higher-bandwidth connection.
- **[Additional exchange transports and storage (OPEN-119)](#feature-open-119) — Deferred.** Explore BLE transport, Android content-only UDP multicast and storage costs, subject to platform and reliability limits.
- **[BLE Gun data transport (DEFERRED-08)](#feature-deferred-08) — Deferred.** Consider BLE as a Gun data route only after OPEN-23 demonstrates a measured need.
- **[Geographic and topic indexes (DEFERRED-06)](#feature-deferred-06) — Deferred.** Explore DHT indexes after privacy and enumeration review.
- **[Talk bridging through another person (DEFERRED-05)](#feature-deferred-05) — Deferred.** Explore forwarding Talk content through a middle person, beyond existing discovery gossip.
- **[Automatic reach in large crowds (CROWD-REACH)](#feature-crowd-reach) — Deferred proposal.** Explore opt-in rotation across Nearby groups, with bounded resources, progress and privacy controls.
- **[Advanced relay guarantees (DEFERRED-07)](#feature-deferred-07) — Deferred.** Consider stronger relay guarantees, incentives and accounting.

### Deferred — business

- **[Nearby business coupons (DRAFT-OPEN-83)](#feature-draft-open-83) — Draft.** Explore opt-in, targeted business offers with eligibility, frequency limits and anti-spam controls.

### Deferred — identity, support and app proof

- **[Multiple identities on one device (DEFERRED-01)](#feature-deferred-01) — Deferred.** Allow separate personas or profile switching without silently linking identities.
- **[Separate TechSupport authorities (OPEN-28)](#feature-open-28) — Deferred.** Separate root/delegation, support messaging and announcement signing with distinct trust and rotation rules.
- **[Separate device and session keys (WP6)](#feature-wp6) — Future plan.** Introduce device-bound authentication and forward-secret sessions without changing SEA authorship.
- **[Optional service authentication (WP8)](#feature-wp8) — Future plan.** Explore optional device challenges and passkeys without granting the service identity-controller authority.
- **[Enterprise TechSupport custody (DEFERRED-11)](#feature-deferred-11) — Deferred.** Consider stronger key custody, two-person controls, monitoring and audit when justified.
- **[Identity continuity and lifecycle (WP9)](#feature-wp9) — Future plan.** Explore recovery capabilities, social-key rotation, independent personas and related lifecycle choices.
- **[Server-assisted continuity (WP10)](#feature-wp10) — Future plan.** Explore explicitly authorized recovery with narrow authority, controls, and independent security and privacy review.
- **[Official app authentication (WP7)](#feature-wp7) — Future plan; Android path approved.** Complete the separately gated platform attestation and device-bound official-build credentials; preserve offline baseline use.

### iOS and other platforms

- **[iPhone app and coverage (OPEN-21)](#feature-open-21) — Started in the simulator.** Build and qualify the iOS shell with clean-profile automation.
- **[Apple Wi-Fi Aware (OPEN-22)](#feature-open-22) — Deferred until iPhone ↔ iPhone works.** iPhone–Android links without internet, for contacts only.
- **[React Native / Expo (DEFERRED-10)](#feature-deferred-10) — Deferred.** Consider native presentation only with a separate owner, budget and migration plan.

## Recommended feature experiments after stabilization

These are proposals for the next iteration, in suggested order. Keep them out of the
[release candidate](TODO.md#release-plan) and preserve the original priorities above.

1. **Catch up since my last visit** (OPEN-123). Add a filter for Talks with new answers and
   one tap to the latest response. Use local receipt time, deduplicate replays and preserve
   the unread state across restart. Compare time to find a new answer with the current list.
2. **Preview my first Talk** (DEFERRED-13, DRAFT-OPEN-82). Let a newcomer edit a starter,
   preview who can see it and save it privately. Test whether new users can create a Talk
   unaided and correctly predict its audience. Keep Broadcast Off and manual answers by default.
3. **Private day summary** (OPEN-127). Show time covered, gaps and approximate distance only
   for sufficiently accurate segments. The private map now summarizes connected samples using
   fixes with at most 50 m reported error. Distance excludes gaps, blurred fixes and movement
   within overlapping accuracy circles. A timed pause with a visible resume time remains open.

Use bounded reads from private, rebuildable Gun projections for each view. Check recovery,
partial results and large histories before expanding scope. Measure usability in voluntary
tests without uploading personal activity or routes.

## Detailed feature records

On 2026-12-06 the owner directed work through the original first ten numbered items; DEFERRED-12
is complete and the other nine remain active. OPEN-123 remains an owner priority. Older paused,
deferred and draft labels below record the earlier decisions and do
not cancel this direction; dependencies, explicit privacy requirements and acceptance gates still
apply. Plans also contain requirements and acceptance checks for existing behavior.

### Owner-prioritized new feature

<a id="feature-open-127"></a>
- [ ] **OPEN-127 — Adaptive daily whereabouts tracks (owner direction 2026-12-11).** Add the
  familiar walking/running-map view of this device's daily whereabouts as a private projection of
  the signed event log. The GUI or native sensor layer may report raw fixes, but Node.js owns
  validation, adaptive sampling, event creation, exact-point retention and bounded reads. Store
  very few points while the person stays inside the accuracy-aware stationary radius; while moving,
  retain enough points to show a useful walking/running route. Never upload the track, place it in
  another user's graph, or infer that a blurred public location grants consent to precise history.
  The feature is on by default and can be switched off in Settings or by refusing location (owner,
  2026-12-23; before that it was opt-in). Exact coordinates use deletable private GPS sidecars and follow
  the existing 30-day retention rule; immutable signed events keep only time and blurred cells.
  `ix/track` must remain a private, rebuildable, hour-bucketed index with bounded range queries under
  REQ-GRAPH-54. The GUI draws the returned points and labels partial coverage honestly; it does not
  choose what to retain.

  **Implemented slice 2026-12-11:** The device core now creates signed `track` events and a private
  hour-bucketed `ix/track` projection. The sampler rejects fixes less than five seconds apart.
  Within 25 m it waits at least two hours. At 25 m or more it accepts a fix once it clears the
  accuracy threshold or two minutes have passed. This does not guarantee a fix every two minutes.
  After GPS sidecar deletion, reads fall back to the signed event's blurred cell. Rebuild and
  trim restore/remove the track index. Location Settings offers an English/Chinese
  switch (on by default since 1.0.401). While the GUI can observe GPS it forwards
  raw fixes, and the Chatrooms map draws the selected day's Node-provided route as a purple line,
  visibly labels partial reads, and provides a date picker. Settings includes a confirmed action
  that erases precise track sidecars while retaining signed blurred event history.

  **Local checks passed 2026-12-12.** See [verification evidence](completed.md#track-privacy).
  Exact coordinates live in the GPS sidecar only. Disabling tracking hides the map layer.
  A break longer than five minutes splits the route. Pale dots show approximate areas
  after erasure or expiry.

  - [ ] Verify the packaged app on an upgraded profile. Confirm OS permission denial and
    revocation, opt-out, erasure across restart and no track data in outbound traffic.
  - [ ] When phones are available, compare tracking off/on for a stationary period, a known
    walk/run, screen lock and restart. Record sample counts, gaps and battery cost without
    attaching the route. Describe actual coverage. If continuous capture is needed, qualify
    an approved native sensor feed while keeping sampling and storage policy in Node.js.

<a id="feature-open-130"></a>
- [ ] **OPEN-130 — My trail: replay my day on the map (owner, 2026-12-23).** Like a fitness tracker for hiking
  or biking trails, optional, and shown only to the user: their own past track as an animation on the
  map, with statistics along the way.

  **Status:** new feature, not being built now (owner, 2026-12-23).

  **Already there:** the daily track with its times ([OPEN-127](#feature-open-127), on by default since 1.0.401), the
  map line with a date picker, and signed events for Talks and answers that carry the time and, for up
  to 30 days, the exact place.

  - [ ] **Replay.** A marker moves along the day's line. Play, pause and speed belong in the AppBar or on a
    tap of the line or marker: no buttons in the view. Gaps in the recording are shown as gaps, never joined.
  - [ ] **On the way.** Where Talks were exchanged, the map shows how many; matches and answers too. A tap on
    the figure lists them.
  - [ ] **The day in figures.** Distance, time moving, time standing still, average speed, Talks exchanged, matches.
  - [ ] **Node does the work.** It joins track and events by time and place and sends the window a bounded result.
  - [ ] **Private.** Nothing leaves the phone. After 30 days, or after erasing the precise track, only the
    approximate areas can be replayed, and the view says so.
  - [ ] **Checks.** A long day (2,000 points) stays smooth on the slow phones; a real walk or ride with exchanges
    on the way shows the right counts at the right places.

  **Decided (owner, 2026-12-23):** a trip is a whole day. No height or climb for now.

<a id="feature-open-123"></a>
- [ ] **OPEN-123 — Three useful recent-activity figures (owner priority, 2026-12-05).** Start
  with the 80/20 product slice in `docs/FEATURE-TODO.md`, rather than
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

  **Started 2026-12-06:** Author-side outcome records store local receipt time separately from the
  responder's claimed time. Replays preserve the original observation; old unknown times stay
  unknown, and a newer answer gets its own observation. A legacy scan without an identified
  response cannot overwrite an already observed live response. A core read exposes the persisted current
  per-responder records. The Talks list now shows the locally known distinct responder count and
  latest locally observed receipt time for non-tag Talks, labeling missing receipt times. Receipt
  detail reads are capped at 200 people per refresh; unexamined records are explicitly labeled
  incomplete. A
  three-browser survey checked two responder records and the creator's display; it passed, with
  device-core-closed errors logged during teardown. Contacts now shows and sorts by the latest
  locally known message, answer or received Talk, excluding passive encounters when a graph
  snapshot is available; it labels the timestamp as event time, not online time. Its history is
  bounded, so missing older events remain unknown. The Me
  view shows the latest grouped answer's source Talk and answer time and no longer invents current
  timestamps for old records. Focused tests, two-user Contacts and three-user survey journeys
  passed; the latter journeys logged device-core-closed teardown errors. An expandable Me list
  now shows up to 50 current answers by Talk, deduplicated by Talk and ordered by known answer
  time; the three-browser survey journey passed. Outgoing Tags now display the same locally known
  respondent count and observed-time qualifications as other Talks; its focused rendering test
  passed. Follow-on validation covers 205 responders with receipt details capped at 200 and a
  50-answer display limit. Contacts now treats interaction time as unknown while the graph
  snapshot is unavailable rather than sorting by a possibly passive encounter. Answer-history
  refreshes also detect changed display text and reject stale reads from a disconnected graph.
  The two-user Contacts/group and three-user survey Chromium journeys passed again; device-core
  shutdown errors were logged during teardown. The initial 200-record receipt budget is now
  followed by bounded, round-robin pages for unexamined responders across Talks, with partial
  labels until observations are available and cancellation when the graph or request changes.
  Older hosts that lack paging retain the partial results. Broader validation and performance
  qualification remain open: answer-history refresh still walks the graph's full answer index,
  but question, answer-event and Talk reads now run in bounded batches of 16. Receipt batches use the responder IDs
  already read for the counts and fetch at most 100 individual records at a time.

  **Next implementation under REQ-GRAPH-54:** Add a private, rebuildable Gun access path for
  current answers by Talk and answer time. Serve the recent-answer view through a bounded,
  paginated core query rather than reconstructing all question contexts first. Preserve the
  existing question-oriented Me and chatbot consumers; audit each separately instead of silently
  limiting their data. Maintain and repair the new path across answer edits, replay, deletion,
  retraction, restart and retention, with explicit unknown-time and incomplete-source behavior.
  Validate against a full reference reconstruction across repeated questions and different Talks,
  page boundaries, older installations and interrupted rebuilds, and measure reads, writes,
  storage and latency for realistic large histories. Do not mark OPEN-123 complete until its
  other person and Talk figures also meet their correctness and qualification checks.

  **Index/query slice:** New local answers append an event link to a private, day-bucketed
  recent-answer index with 16 keyed shards per day, and `rebuildIndexes` can reconstruct those links from retained answer
  events. A paginated core query filters each candidate against the current per-Talk answer and
  deletion state, so edits and deleted answers do not become extra current rows. Scans stop after
  200 candidate events or 30 day buckets per request, with up to 16 candidate checks in parallel;
  reading and sorting a shard is not itself
  capped at 200 entries. The new format has a separate version and backfills retained events in
  resumable background slices, leaving the previous format intact;
  the recent-answers section switches to the index after backfill completes without missing
  events. A previously backfilled index can be shown while the next background audit revisits retained events to repair missing
  links; a missing index directory restarts backfill, and missing source events keep the existing
  view. The query still explicitly reports partial coverage: trimmed sources and events missing
  from the event directory cannot be reconstructed or verified by that audit. Audit slices group
  writes by shard and skip unchanged links; graph rebuild deduplicates repeated shard-directory
  entries. Retention trimming clears both old and new index links even without a store-wide soul
  listing. Tests
  cover overlapping questions across Talks, edits, deletions, rebuild, paginated stale entries
  and a 1,201-entry single-day node-read bound, a 101-event resumed backfill, and 20 Talks
  compared with the existing history; the three-user
  Chromium survey checked the indexed UI path. Device-core-closed errors appeared at browser
  teardown. The separate question-oriented Me view and other consumers still use the full-history
  read. Large-history performance qualification and other OPEN-123 checks remain open.
  A failed background audit can now be retried on a later Me view refresh; a late failure from a
  disconnected graph cannot restart or interfere with the replacement graph's audit. Focused tests
  cover both cases alongside recent-index and answer-storage regressions; type checking and lint
  passed. This recovery fix does not remove the remaining full-history read or qualify performance.
  Me now reuses its fully loaded question history across ordinary redraws. Answer writes, host
  reset and a request for activity details refresh the view. A 30-second freshness window allows
  the next draw to recover changes from hosts that do not send answer-history signals. Full
  reconstruction still runs on refresh, and filtering and chatbot matching retain their existing
  history scope.

### Paused feature and qualification

<a id="feature-open-81"></a>
- [ ] **OPEN-81 — Match collection outings: prepare Talks, walk through a mall or ride transit,
  collect replies, then review the few people who matter most (started 2026-10-20).** The transport
  is substantially ready (multiple OUT Talks, Nearby v3, delayed mailbox replies, Android offline
  links and background mode), but the product still treats the activity as unrelated broadcasts,
  replies and Contacts. The shipping gate is one continuous, resumable workflow with an honest
  summary and useful ranking. Do not call the use case ready from the 498-person simulation alone:
  physical qualification currently covers four phones, including the native background agent, but
  literal walking/transit qualification is still outstanding. G1–G6 and the finished parts of
  G7/G8 are in `docs/completed.md` (2026-11-24); only the items below remain.
  **Owner direction 2026-12-06:** complete automated work first; keep the physical walking and
  transit gates open for later qualification, rather than treating simulation as a field pass.
  **2026-12-07:** Ranking now builds a per-person/per-Talk lookup once rather than scanning all
  exchanges for each result. The deterministic 498-person test checks question-level must-have
  ordering and duplicate-exchange semantics. Physical qualification remains open.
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
      **2026-12-13 walking attempt, app 1.0.369, not passed:** P30 (author) + Magic V3 carried
      ~1 km on cellular, C10 + M10 at home. Every reply reached the author once, in 6–48 s; the
      outing survived an app restart. Failed: the outing recorded sends only from catch-up resends
      (a Tag Talk sends itself on save without telling it), so the C10 never appeared, 4 of 6
      replies were dropped and the late reply was lost — fixed 67c3dfcc (stage2/98). The map area
      jumped between a 1 km and a 10 km square on fuzzy fixes — fixed 617db958. Evidence:
      `test-results/open81-field-2026-12-13/`. Rerun the walk on a build with both; transit not run.
  - [ ] **G8 — Adoption and abuse edges.** Measure the cold-start case where receivers lack saved
    auto-answers, add actionable pending states, carry the completed starter credit/block-count
    policy into launch review, and treat iOS as unsupported until its native background/discovery
    work is qualified.
### Deferred feature and platform issues

These issues remain deferred until explicitly promoted and their prerequisites are available.

<a id="feature-open-119"></a>
- [ ] **OPEN-119 — Exchange transport and storage beyond OPEN-114 (deferred, new work).** Split out
  of OPEN-114 when it closed (2026-11-25). A BLE transport (link frames are already split to its
  size); UDP multicast for content only, as an optional route on Android Wi-Fi (researched: not on
  web, iOS needs an entitlement, lossy in crowds); local storage as the next cost.
  Remembered local reads: settled 2026-11-25 — the off-by-default `remembersReads` (answered repeat
  reads from Gun's own graph objects, which Gun changes and `.off()` deletes) was replaced on
  2026-11-21 by the RAM node cache (`cacheInRam`, own copies, evicted on any write), on in every
  host; the unused option was removed.

<a id="feature-open-28"></a>
- [ ] **OPEN-28 — Split TechSupport authority by role (deferred).** Introduce a versioned identity
  protocol with separate offline root/delegation authority, support DM/decryption operator keys,
  and a limited announcement signer. Give each role a distinct trust anchor, rotation window, and
  compromise procedure; do not make the online announcement role capable of reading questions,
  issuing delegates, or signing identity continuity. Deliberately deferred by the product owner
  2026-09-22: OPEN-27/29/30 must not depend on this, and it adds real protocol complexity (a new
  versioned identity format, more trust-anchor categories) that isn't worth taking on yet.

<a id="feature-open-21"></a>
- [ ] **OPEN-21 — Add iPhone native-shell coverage.** See [PLAT-1](TODO.md#5-ios-and-other-platforms)
  for simulator progress. Add clean-profile coverage and include physical devices in the central
  matrix when the hardware is available.

<a id="feature-open-22"></a>
- [ ] **OPEN-22 — Prototype and verify Apple Wi-Fi Aware. Deferred until iPhone ↔ iPhone works without internet
  (PLAT-11; owner, 2027-01-01).**
  **Found out 2027-01-01:**
  - Apple: iPhone 12 and later with iOS 26. An app may connect to *paired* devices only; people pair on the screen of both
    phones ([Apple](https://developer.apple.com/documentation/wifiaware/building-peer-to-peer-apps)). So it can serve
    contacts, not strangers and not a chatbot that meets hundreds of people.
  - iPhone ↔ Android: no report of a working data connection found. In
    [Apple's forum](https://developer.apple.com/forums/thread/790195) (posts read up to September 2025) pairing sometimes
    succeeded, but the iPhone did not answer the request for a data path.
  - Android: needs Wi-Fi Aware *pairing* (Android 14, `isAwarePairingSupported()`), which many phones lack. One developer saw
    it on a Galaxy S25, not on Pixel 9 or Xiaomi 14. None of our five test phones has Wi-Fi Aware at all.
  - Two Android phones need no pairing, but there Wi-Fi Direct already does the work. Some phones cannot do both at once.
  - Our `WifiAwareConnectivityProvider.kt` is never started and not finished: each side makes up its own passphrase, and a
    network never becomes an address.
  - Open: whether Apple's free developer account may use it (the `com.apple.developer.wifi-aware` entitlement).

  **Steps:** (1) a small test app that only pairs an iPhone and an Android phone and sends data both ways; stop here if that
  fails. Buy no Android phone before this step. (2) If it works: a menu item on a contact, `⋯` in the top bar, pairs the two
  phones; from then on the app takes this link by itself when it is the best free one, with the same signed greeting as every
  other link. (3) Same-LAN iPhone ↔ Android Gun convergence, which needs no Wi-Fi Aware.
  For strangers the candidate is Bluetooth (OPEN-23): slow, but Talks are small.

<a id="feature-open-23"></a>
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

### Deferred product decision details

These are deliberately outside the execution order above. Promote one to a new `OPEN-nn` issue
only when it receives an owner and product scope.

<a id="feature-deferred-01"></a>
- **DEFERRED-01 — Multiple identities/profile switching on one device.**
<a id="feature-deferred-02"></a>
- **DEFERRED-02 — Durable person identifier for linked-device clusters.**
  A [private grouping draft](architecture/identity-v1-semantics.md#draft-v2-work-for-linked-device-display)
  describes the first desktop-testable slice. A shared durable ID still needs an audience and consent decision.
<a id="feature-deferred-03"></a>
- **DEFERRED-03 — Cross-device aggregation policy** for contacts, blocks, conversations, Q&A,
   credit, and reputation; v1 remains mutual-link/display merge only. The same draft records the proposed
   merge rules and desktop acceptance cases.
<a id="feature-deferred-04"></a>
- **DEFERRED-04 — Precise-location sharing** as an explicit opt-in feature.
  **Started 2026-12-07:** The owner chose a one-time share with a selected contact. A private
  conversation offers a current location snapshot, previews the recipient, coordinates and
  estimated accuracy, and sends only after confirmation. It does not update automatically; the
  recipient can keep or share the message. Canceled, invalid, failed, blocked and changed-context
  paths do not send. Support channels cannot use this action. The two-browser journey exercised
  cancel and recipient delivery; teardown logged device-core-closed errors, including an outbox
  acknowledgement that may retry. Device permission and restart/recovery qualification remain open.
  Focused tests also verify that a denied geolocation request sends nothing and that a fix arriving
  after a conversation change is discarded. Location settings now distinguish automatic blurred
  location from an explicitly sent precise location in English and Chinese. These simulated checks
  do not qualify real device permissions or message recovery.
<a id="feature-deferred-05"></a>
- **DEFERRED-05 — Talk bridging through a middle person.** Discovery gossip and configurable
   mesh forwarding remain v1; content bridging remains v2.
<a id="feature-deferred-06"></a>
- **DEFERRED-06 — Geographic/topic DHT indexes** after privacy and enumeration review.
<a id="feature-deferred-07"></a>
- **DEFERRED-07 — Advanced v2 relay guarantees, incentives, and accounting.**
<a id="feature-deferred-08"></a>
- **DEFERRED-08 — BLE Gun data transport** only after OPEN-23 demonstrates measured need.
<a id="feature-deferred-09"></a>
- **DEFERRED-09 — Broader public-image graph** beyond Me-tab Q&A and contextual
   credit/reputation.
  First proposed slice for desktop review: preview an existing authored Talk link in the
  author's profile, using its existing audience and preserving its authorship. The preview
  should distinguish self-declared profile answers, authored Talks and evidence the viewer
  already has. Only a separate publication action can add a reference to a shared profile. A
  browser fixture should verify that private Q&A, survey respondent identities, and private
  interaction counts stay out of that reference.
<a id="feature-deferred-10"></a>
- **DEFERRED-10 — React Native/Expo product effort.** The measured React DOM pilot was rejected;
    native presentation work requires a separate owner, budget, and migration plan.
<a id="feature-deferred-11"></a>
- **DEFERRED-11 — Enterprise TechSupport custody controls.** Consider HSM/KMS-backed signing,
    hardware tokens, threshold/two-person approval, centralized monitoring, and formal external
    audit only when product scale, staffing, regulation, or measured threat level justifies their
    operating cost. OPEN-27 through OPEN-30 must not depend on these controls.
<a id="feature-deferred-13"></a>
- **DEFERRED-13 — Discoverable, editable starter Talks (owner idea, 2026-12-05).** Make it easier
    to begin with a useful example and edit it into one's own Talk. Expand and improve discovery of
    the existing template library with examples of Pair-tags, Flow, Survey and genuinely branching
    Route Talks. Cover common social, activity, learning, community and practical-exchange needs;
    proposed topics, sources and limitations are in `docs/design/starter-talk-catalog-research.md`.

    **Started 2026-12-06:** Selecting a template now opens the editor with Broadcast Off; the user
    can explicitly turn it on. Starting from scratch retains its existing default. Template picker,
    editor and catalog unit tests (12), type checking, lint and the Chromium picker journey passed.
    The picker now uses keyboard-operable buttons and an accessible dialog with Escape support;
    13 focused unit tests and the Chromium picker journey passed after that change.
    The picker also offers localized type labels and search over examples; the updated picker
    journey and focused tests passed. The catalog still needs the remaining privacy work below.
    The taxi, roommate, pet-sitting and tutoring route drafts now also have Chinese content;
    focused catalog tests check their translated text and unchanged branch structure. The Dating
    draft now also has Chinese text and language metadata, retaining the adult gate, age comparator,
    branching and consistent reciprocal vocabulary. Matching still uses exact text, so matching
    between independently authored English and Chinese drafts is not established. Broader
    localization and cross-language matching remain open.
    Both Chromium customization journeys also passed, including a saved starter verified as
    Broadcast Off in the local Talk record.
    A follow-on stops explicitly Manual responses entering automatic template caches or being saved
    as reusable legacy answers. The background resolver rejects explicit Manual cached templates;
    older templates without a recorded mode remain unchanged. Ordinary Tag checkbox behavior is
    retained. New template copies carry a manual-default marker through graph metadata; manual
    starter answers are kept in history without replacing existing graph reuse rules, including
    after index rebuild. A starter Tag offers a separate answer-reuse checkbox. Automatic replies
    to marked starters currently fail closed: the separate per-Talk auto-response opt-in remains
    to be built. Older clients may ignore the new marker, so mixed-version privacy requires an
    explicit compatibility solution before release. Broader localization, discoverability,
    cross-device acceptance and the remaining opt-in work remain open.

    **Existing behavior:** The app already has 12 editable templates in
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
    or preview creates no answer/contact and sends nothing. A deliberate group send (DEFERRED-12)
    is an explicit audience choice rather than making the Talk public.

    **When promoted:** Provide clear descriptions, previews and editable copies for all four
    shapes; keep the library accessible after the first run and support English/Chinese. Validate
    complete branches and decline paths, localization, copy/edit isolation, manual answer
    persistence, explicit sharing/reuse, and no sends or chatbot learning on preview/cancel. Test
    the journey with people unfamiliar with Talk types and use launch-community feedback before
    treating U.S. activity statistics as local popularity. Work is in progress, not complete.
<a id="feature-deferred-14"></a>
- **DEFERRED-14 — Broader person, Talk and own-answer statistics over time (2026-12-05).**
    OPEN-123 covers the three initial product figures. [OPEN-128](#feature-open-128) reviews the
    broader design. Implementation decisions remain under review.
    Explore further statistics and recent-activity views for people, Talks and the user's answers, with
    explicit time windows and clear meanings for “most recent.” The source audit, example user
    journeys, time/count/privacy contracts and open decisions are in
    `docs/FEATURE-TODO.md`. Existing local tag popularity, person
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

### Integrated detailed plans

The following sections preserve the full source plans and their original approval and status
gates. Their checkboxes are detailed requirements and acceptance criteria, not independent queues.


### Identity and key architecture — retained plan

**Status:** implementation started 2026-08-21. WP0 semantics are accepted in
`docs/architecture/identity-v1-semantics.md`; WP1, WP3, and WP4 are complete. WP2 passed its staged
security-design gate on 2026-08-22. Its reviewed KDF, authenticated envelope, transactional
storage, atomic legacy migration, startup unlock, explicit lock, and set/change GUI are implemented
behind the staged non-production release boundary. The initial lifecycle policy is now explicit;
password removal now returns to password-free v3 with an explicit downgrade warning and verified
transactional handoff. Browser v3 and Android Keystore custody, including migration, conflict,
erase, restart, and reinstall boundaries, are physically verified; other native lifecycle
adapters/benchmarks and the remaining security release matrix remain.
WP5's browser-portable foundation now has a frozen data inventory, signed/encrypted manifests,
verified receiver acknowledgements, receiving-device re-custody, resumable imports, and idempotent
convergence/conflict detection. Data transfer additionally requires matching category-scoped
authorization signatures from both installations, with unilateral signed revocation. Native/app distribution extensions and the remaining WP5 work
onward remain. An encrypted local outbox now queues offline edits and retries identical in-flight
checkpoints until ordered deltas and receiver acknowledgements converge. The architectural sections below describe the
long-term direction; the final section, **Actionable Implementation Plan**, defines the
dependency-ordered delivery plan.

#### Goal

Replace the original **one SEA public/private keypair for everything** design with a layered identity architecture.

Original:

```text
SEA keypair
   ├── user/social identity
   ├── device identity
   ├── network identity
   └── authentication
```

Target:

```text
Social Identity Key
        |
        | authorizes
        v
Device Key(s)
        |
        | authenticates connection
        v
Session Key(s)
```

Keep the system as simple as possible while separating things that have different lifetimes and security requirements.

#### 1. Keep SEA/GUN as the Social Identity Layer

- [ ] Continue using the existing SEA public/private keypair as the primary **pseudonymous social identity**.
- [ ] Define `SEA public key = IinPublic Identity ID`.
- [ ] Do **not** equate an SEA identity with a physical person.
- [ ] Allow one human to create multiple completely independent SEA identities.
- [ ] Ensure independent identities contain no common public identifier that automatically links them.
- [ ] Keep SEA private keys in secure local device storage whenever possible.
- [ ] Never transmit an SEA private key over the network.
- [ ] Use SEA signatures for Talks and identity-management events.

Conceptually:

```text
SEA Identity X
   |
   +-- Talks
   +-- profile
   +-- reputation
   +-- device authorizations
   +-- identity relationships
```

#### 2. Introduce Separate Device Keys

- [ ] Give every IinPublic installation/device its own public/private keypair.
- [ ] Generate the device private key locally.
- [ ] Never send the device private key elsewhere.
- [ ] Use Android Keystore / Apple Keychain or hardware-backed key storage where available.
- [ ] Treat a device key as **device/installation identity**, not social identity.
- [ ] Allow one SEA identity to authorize multiple device keys.

Example:

```text
             SEA Alice
                 |
        +--------+--------+
        |                 |
    iPhone key        Android key
        |                 |
     iPhone            Android
```

#### 3. Define a Simple IinPublic Device Certificate

Do not initially introduce X.509 or a conventional CA.

An IinPublic certificate can simply be a SEA-signed object.

- [ ] Define an `ADD_DEVICE` certificate/event.

Example:

```text
DeviceAuthorization {
    type: "ADD_DEVICE"
    identity: AliceSEApublicKey
    devicePublicKey: B
    capabilities: [
        "SYNC_DATA",
        "REVOKE_DEVICE",
        "ADD_REPLACEMENT_DEVICE",
        "ROTATE_CONTROLLER"
    ]
    issued: ...
    sequence: ...
}
```

Then:

```text
signature =
    SEA.sign(DeviceAuthorization, AliceSEAprivateKey)
```

- [ ] Other peers verify the certificate using the SEA public key they already associate with Alice.
- [ ] A certificate itself is public and may be freely copied.
- [ ] Require the device to separately prove possession of its private key.

Key principle:

```text
Certificate proves:

    Alice authorized B_pub.

Challenge/handshake proves:

    Current peer possesses B_priv.
```

Both are required.

Capabilities must be explicit and least-privileged. A device authorized only for transport or data
sync must not automatically gain authority to replace the identity controller. Granting one device
`ROTATE_CONTROLLER` makes continuity possible after every other device is lost, but also means that
compromise of that device can take over the identity. The Settings flow must explain this tradeoff.

#### 4. Implement New-Phone Pairing

Example flow:

```text
NEW ANDROID                     OLD IPHONE

generate B_priv/B_pub

display QR containing B_pub
       ---------------------->

                              scan QR

                              confirm with user

                              SEA.sign(
                                  ADD_DEVICE(B_pub),
                                  Alice_priv
                              )

       <----------------------
       device certificate
```

- [ ] Generate the new device keypair entirely on the new phone.
- [ ] Transfer only the new **public key** to the old phone.
- [ ] Ask Alice to explicitly authorize the new device.
- [ ] Old phone signs the authorization.
- [ ] Transfer the resulting certificate back to the new phone.
- [ ] Never transfer Alice's existing private key merely to add a device.

Core rule:

> **Private keys don't move between devices; trust moves between public keys using signatures.**

##### 4.1 Migrate historical data to a new phone

After the link is mutually approved, Alice may choose **Move data to this phone**. Linking and data
transfer are separate approvals: linking alone must not copy private data.

```text
NEW ANDROID                         OLD IPHONE

linked and mutually verified

request encrypted migration
       -------------------------->

                                    build local snapshot
                                    encrypt for Android

encrypted snapshot + manifest
       <--------------------------

verify item hashes and counts

signed import acknowledgement
       -------------------------->

                                    send final delta

verify migration complete on both phones
```

- [ ] Transfer all supported history that is actually present on the old phone: profile and Q&A,
      contacts, blocks, Talks, answer memory, conversations/messages, attachments, preferences,
      signed identity events, and sync tombstones.
- [ ] Preserve original record IDs, author public keys, signatures, timestamps, and provenance.
- [ ] Historical content authored by the old phone remains authored by its original public key; do
      not rewrite or re-sign history as if the new phone created it.
- [ ] Encrypt the transfer end to end for the receiving device and authenticate both endpoints.
- [ ] Re-encrypt imported private data for the new phone's local custody after verification.
- [ ] Transfer an initial snapshot, then a final delta so changes made during migration are not
      lost.
- [ ] Make interrupted transfers resumable and idempotent.
- [ ] Compare a signed manifest, per-category counts, and content hashes before declaring success.
- [ ] Never erase or revoke the old phone automatically. Offer those actions only after the new
      phone has acknowledged and locally verified the complete import.
- [ ] State the honest limit: data already pruned, deleted, or never stored on the old phone cannot
      be reconstructed by migration.

##### 4.2 Keep two linked phones synchronized

If Alice keeps both phones, she may separately enable **Sync data with this device** on both. Sync is
bidirectional, encrypted, and limited to explicitly selected data classes.

- [ ] Default eligible shared data to profile/Q&A, contacts, blocks, authored Talks, answer memory,
      conversation history, attachments, and identity-event history.
- [ ] Keep passwords, password-derived keys, SEA/device private keys, local custody secrets, OS
      permissions, device names, connectivity settings, caches, and diagnostics device-local.
- [ ] Treat immutable histories as a signed union, deduplicated by stable record ID/content hash.
- [ ] Propagate authenticated updates and tombstones rather than deleting history silently.
- [ ] Define deterministic conflict handling for mutable data. Preserve both concurrent versions
      when automatic resolution could lose user intent, and show a resolve-conflict action.
- [ ] Queue outgoing changes locally while the other phone is offline and resume when an
      authenticated route becomes available.
- [ ] Do not require a durable central server. Any relay may carry encrypted envelopes but must not
      receive plaintext or the data-encryption key.
- [ ] Show last successful sync, pending item count, errors, **Sync now**, **Pause sync**, and
      per-category controls in Settings.
- [ ] Revoking/unlinking stops future sync and rotates any shared sync authorization/key material.
      It cannot remotely delete data that the other phone already received.

##### 4.3 Replace an old phone after verified migration

When Alice is intentionally replacing a phone:

1. Link and approve the new phone.
2. Migrate and verify all locally available history.
3. Catch up the final delta.
4. If the target continuity model is implemented, make the new phone a recovery-capable controller.
5. Revoke the old device authorization or unlink the old per-installation identity.
6. Erase the old phone only after Alice separately confirms the destructive action on that phone.

The GUI must not describe this as complete until data verification and the chosen identity-control
transition have both succeeded.

#### 5. Authenticate Devices During P2P Connections

- [ ] Do not trust discovery advertisements as authentication.
- [ ] Treat mDNS/BLE/Nearby/etc. as discovery only.
- [ ] Authenticate after discovery.
- [ ] Use a standard authenticated transport/handshake where practical.
- [ ] Consider libp2p + Noise rather than implementing a custom secure transport.
- [ ] Consider libp2p PeerID as the network/device identity.
- [ ] Keep libp2p PeerID separate from SEA social identity.

Potential architecture:

```text
IinPublic
   |
   +-- SEA/GUN
   |      social identity
   |      Talks
   |      signed identity events
   |
   +-- Device identity
   |      per-device key
   |
   +-- libp2p / Noise
          authenticated connection
          encryption
          PeerID
          transport
```

#### 6. Add Challenge/Proof-of-Possession

If not already provided adequately by the transport handshake:

- [ ] Bob generates a cryptographically random nonce.
- [ ] New device signs the nonce with its device private key.
- [ ] Bob verifies it with the certified device public key.

```text
Bob                         Alice Android

random nonce
    ----------------------->

                         Sign(B_priv, nonce)

    <-----------------------
        signature
```

Bob establishes:

```text
Alice SEA key
     |
     | signed certificate
     ↓
Android B_pub
     |
     | verifies challenge
     ↓
current connection
```

Do not design a homemade challenge protocol if Noise/libp2p already provides the necessary authenticated handshake.

#### 7. Distinguish ADD_DEVICE From REPLACE_KEY

These are different operations.

##### ADD_DEVICE

```text
              Alice
             /     \
        iPhone    Android
```

- [ ] Existing devices remain valid.
- [ ] New device becomes another authorized device.

##### REPLACE_KEY

```text
Alice key A
     |
     | signed replacement
     ↓
Alice key B
     |
     ↓
Alice key C
```

- [ ] New key becomes the current continuation.
- [ ] Old key is retired for future operations.
- [ ] Preserve the signed historical chain.

#### 8. Add Device Revocation

- [ ] Define `REVOKE_DEVICE`.
- [ ] Allow Alice to revoke a lost/stolen/sold phone without destroying Alice's social identity.
- [ ] Reject future authentication from revoked device keys.
- [ ] Preserve old Talks/messages signed while the device was authorized.

Example:

```text
Alice
 ├── iPhone       VALID
 ├── Android      REVOKED
 └── Mac          VALID
```

##### 8.1 Losing the original phone

Example:

```text
Alice first created her social identity on iPhone A.
iPhone A later authorized Android B.
iPhone A is now lost; Android B still works.
```

The original public key is immutable. Alice cannot change it, derive its private key, or recreate
that private key from the public key. What Android B can do depends on the authorization model that
was established before the loss.

**Under the current per-installation SEA-link model:**

- Android B has its own SEA identity and can preserve all history previously synchronized to it.
- Android B can publish its own `UNLINK_IDENTITY` / lost-device notice.
- Android B cannot sign new Talks as iPhone A's SEA public key.
- Android B cannot rotate iPhone A's SEA key or recover data that never synchronized from A.
- If A's private key is unavailable, A's public identity becomes permanently read-only. Its old
  signatures and public history remain verifiable.

**Under the target delegated-device model:**

If iPhone A previously issued Android B a verified authorization containing the required recovery
capabilities, Android B may:

1. Publish `REVOKE_DEVICE(iPhoneADeviceKey)`.
2. Stop future authentication and synchronization from the lost phone.
3. Authorize a replacement phone with `ADD_REPLACEMENT_DEVICE`.
4. Publish `REPLACE_KEY` / `ROTATE_CONTROLLER` when the approved policy permits it.
5. Continue from the original public key as the stable historical identity root while peers follow
   the signed controller/authorization chain.

```text
Original social public key
        |
        | previously authorized recovery capability
        v
Android B device key
        |
        +-- revoke lost iPhone A
        +-- authorize replacement phone C
        +-- rotate current controller when permitted
```

- [ ] Define whether one recovery-capable device is sufficient or whether a threshold/offline
      recovery key is required.
- [ ] Let the user see which devices have ordinary sync authority and which have identity-recovery
      authority.
- [ ] Require an explicit warning before granting single-device recovery authority: compromise of
      that device may allow identity takeover.
- [ ] Do not imply that the optional local password can recover the lost iPhone; it protects only
      the installation on which it was set.
- [ ] Preserve the original public key and historical signatures even when the current controller
      changes.

Practical product rule:

> If Alice retains at least one previously authorized recovery-capable device, she can revoke the
> lost phone and continue the original identity through a signed control chain. If she loses every
> recovery-capable device and user-held recovery method, the original public key becomes permanently
> read-only.

#### 9. Separate Physical Device From Identity

A phone is never itself an identity.

If Alice gives an old phone to Charlie:

- [ ] Revoke Alice's device key.
- [ ] Erase Alice's private material from the phone.
- [ ] Charlie generates completely new keys.
- [ ] Do not transfer Alice's private keys to Charlie.

```text
BEFORE

Alice
  |
Device B
  |
Phone


AFTER

Charlie
  |
Device C
  |
same physical Phone
```

#### 10. Model Identity Changes as Signed Events

Instead of mutating identity records, consider an append-only identity-event graph.

Possible events:

```text
CREATE_IDENTITY
ADD_DEVICE
REVOKE_DEVICE
REPLACE_KEY

LINK_IDENTITY
UNLINK_IDENTITY

MERGE_IDENTITY
UNMERGE_IDENTITY

TRANSFER_IDENTITY

RETIRE_IDENTITY
```

- [ ] Every event specifies the relevant public keys.
- [ ] Every event is signed by the key(s) authorized to perform it.
- [ ] Store events in GUN.
- [ ] Preserve old events rather than rewriting history.
- [ ] Use sequence numbers and/or predecessor hashes to prevent ambiguous ordering.

General principle:

> **History is immutable; future control is mutable.**

#### 11. Support Multiple Independent Identities

Alice may intentionally have:

```text
Identity X
    SEA_X keypair

Identity Y
    SEA_Y keypair
```

- [ ] Generate completely independent keys.
- [ ] Do not publicly connect them.
- [ ] Do not reuse common persistent discovery identifiers.
- [ ] Do not use a publicly visible common master key.
- [ ] Treat reputation as belonging to the cryptographic identity rather than the presumed human.

Bob may privately infer that X and Y belong to the same person, but IinPublic should not automatically make that relationship authoritative.

#### 12. Support LINK Without MERGE

Define two separate concepts.

##### LINK

```text
X <------> Y
```

Means:

> "I choose to disclose that I control both identities."

But profiles, Talks and reputations remain separate.

##### MERGE

```text
X ----\
       ---> Z
Y ----/
```

Means:

> "These identities should operate as one identity going forward."

- [ ] Require appropriate signatures from both identities.
- [ ] Preserve old X/Y Talks under their original signatures.
- [ ] Do not rewrite historical content as authored by Z.

#### 13. Support UNLINK / UNMERGE

This conversation identified a legitimate reason for this: ownership/control can change.

Example:

```text
Past:

Alice X <====> Alice Y


Future:

Alice X             Charlie Y
```

- [ ] Allow an existing relationship to end for future operations.
- [ ] Do not attempt to erase the historical cryptographic evidence that X and Y were once linked.
- [ ] Clearly distinguish "formerly linked" from "currently linked."

Important:

> Unmerge can end the relationship, but it cannot restore the original anonymity once other peers learned that X and Y were related.

#### 14. Consider Identity Transfer

If Alice intentionally transfers an identity rather than merely giving away hardware:

```text
Y old key
    |
    | signed TRANSFER
    ↓
Y new key controlled by Charlie
```

- [ ] Never transfer the old private key.
- [ ] Generate a new controller key.
- [ ] Old key signs authorization of the new key.
- [ ] Retire the old key after transfer.
- [ ] Preserve historical attribution.

Thus peers can distinguish:

```text
Identity Y

2025        Alice controlled Y
2026        Alice controlled Y
----------- TRANSFER -----------
2027        Charlie controls Y
```

#### 15. Protect Identity Unlinkability

Because IinPublic uses proximity/discovery mechanisms, metadata can accidentally correlate pseudonyms.

Investigate:

- [ ] Rotating BLE/discovery identifiers.
- [ ] MAC/address privacy implications.
- [ ] IP-address correlation.
- [ ] Device fingerprint leakage.
- [ ] App/version fingerprint leakage.
- [ ] Presence/timing correlation.
- [ ] Location correlation.
- [ ] Whether the same libp2p PeerID should ever be reused across separate SEA identities.

Strong default:

```text
Identity X               Identity Y
    |                         |
different SEA keys       different SEA keys
different device IDs     different device IDs
different discovery IDs  different discovery IDs

       no protocol-level link
```

#### 16. Keep "Official IinPublic App" Authentication Separate

Do not confuse:

```text
"Is this Alice?"
```

with:

```text
"Is this official IinPublic software?"
```

They are separate security questions. A third question is also separate:

```text
"Is this device and operating system trustworthy?"
```

The desired layers are:

```text
User identity
     |
     +-- SEA signatures

Device identity
     |
     +-- device keys / PeerID

Software authenticity
     |
     +-- official release signing identity
     +-- Apple App Attest / Google Play Integrity
     +-- short-lived IinPublic software credential
```

- [ ] Do not make social identity depend on Apple/Google attestation.
- [ ] Allow compatible open-source/community implementations without breaking SEA identity,
      message verification, or baseline interoperability.
- [ ] Let official IinPublic builds prove their publisher/build status in a way that a fork compiled
      from the same open-source repository cannot forge.
- [ ] Do not treat a genuine device verdict as proof that the user is honest, that the device is
      uncompromised, or that content is trustworthy.

##### 16.1 Trust labels

Use precise labels rather than one ambiguous `verified` flag:

- **Official IinPublic — verified:** fresh platform evidence matched an approved IinPublic
  application ID and signing identity, and the credential is bound to the current device key.
- **Official IinPublic beta — verified:** the same, but from an explicitly approved beta/TestFlight
  channel.
- **Officially signed — attestation unavailable:** the installed artifact reports an approved
  signing identity locally, but no fresh remotely verifiable platform evidence is available. This
  is weaker and must not appear to peers as fully verified.
- **Community build:** a compatible build signed by another publisher. It may identify its publisher
  key, but it does not carry IinPublic's official credential.
- **Development build:** debug/development signing or an approved internal development environment.
- **Unverified build:** evidence is missing, expired, malformed, or unsupported. This is not by
  itself proof of malicious behavior.

Community developers can copy the source, protocol, package-like display text, and visual badge.
They cannot obtain **Official IinPublic — verified** without the approved platform signing identity
and a valid credential from the IinPublic software-attestation verifier.

##### 16.2 Official release signing is the first boundary

**Android:**

- [x] Define the official application package name(s). — `com.iinpublic.app`,
      `docs/security/official-build-identifiers.md`, 2026-09-29.
- [x] Pin the SHA-256 digest/lineage of the official Android app-signing certificate, not the upload
      certificate or a developer debug certificate. — pinned in
      `docs/security/official-build-identifiers.md`, extracted from `secrets/android-release.keystore`
      2026-09-29.
- [ ] Sign every official APK/AAB through the controlled release process.
- [ ] Keep signing secrets outside the repository and ordinary developer workstations.
- [ ] Publish the expected package name, signing-certificate digests, release channel, version, and
      artifact hashes in a separately signed official release manifest.
- [ ] Plan signing-key rotation using Android's supported signing lineage and overlapping verifier
      configuration rather than replacing the pin without a signed transition.

Android requires installed APKs to be signed, and Google Play uses the app signing key to sign
distributed APKs. The public certificate fingerprint is therefore an important official-publisher
identifier; the upload key is not the installed-app identity.

**Apple iOS:**

- [ ] Define the official Apple Team ID/App ID prefix and explicit bundle identifier(s).
- [ ] Use Apple Distribution signing for App Store/TestFlight releases.
- [ ] Keep Apple account credentials and distribution signing access restricted and auditable.
- [ ] Register production and beta channels separately even if both are signed by the same team.
- [ ] Publish the expected Team ID, bundle identifier, release channel, version/build number, and
      artifact/store metadata in the official release manifest.

Apple code signing identifies the development team and application bundle, but network peers must
not trust values merely reported by the app itself. Runtime attestation supplies the external proof.

**Current repository baseline (reviewed 2026-08-15):**

- Android namespace/application ID is `com.iinpublic.app` in `android/app/build.gradle`.
- iOS bundle ID is `com.iinpublic.app` in `platforms/ios/IinPublic.xcodeproj/project.pbxproj` and
  `platforms/ios/Info.plist`.
- The iOS project currently has an empty `DEVELOPMENT_TEAM` and development-signing configuration;
  an official Apple Team/App ID and distribution setup have not yet been pinned in the repository.
- The repository does not yet define the approved Android production app-signing certificate
  digest/lineage or an Apple App Attest entitlement/environment.

Before implementation, confirm that `com.iinpublic.app` is the permanent official identifier on
both platforms, then commit the public identifiers/certificate digests and signed-key registry. Keep
only private signing material and service credentials outside the repository.

##### 16.3 Android runtime authentication

For Google Play installations, use the Play Integrity Standard API at security-sensitive moments:

1. The verifier issues a fresh challenge for a specific operation.
2. The Android app hashes a canonical binding containing the challenge, operation, device public
   key, session identifier, and credential request ID into `requestHash`. Do not put private or
   sensitive plaintext into `requestHash`.
3. Google returns an integrity token.
4. The trusted verifier decodes/verifies the token and checks:
   - expected request package name;
   - exact `requestHash` and freshness;
   - `appRecognitionVerdict == PLAY_RECOGNIZED`;
   - expected package name, version policy, and official app-signing certificate digest;
   - only the minimum device-integrity signals required by the chosen policy.
5. The verifier issues a short-lived **Official IinPublic Android** credential bound to the device
   public key and operation/session scope.

The app-recognition verdict answers whether Google Play recognizes the signing certificate and
binary. Licensing/account and device-integrity verdicts are separate signals and must not be
silently treated as social identity or user reputation.

**Official Android builds distributed outside Google Play:** Play Integrity may not return
`PLAY_RECOGNIZED`. If direct/sideloaded official distribution is supported, define a second,
explicitly weaker or alternative proof path:

- Prefer server-verified hardware-backed Android Key Attestation that binds a challenge and a
  device key to the application's package/signing-certificate identity where supported.
- Verify the certificate chain, Google attestation root, hardware security level, and revocation
  status outside the app.
- Otherwise label the build **Officially signed — attestation unavailable** locally and do not send
  peers a full official-runtime credential.

Never let a client assert `official=true` based only on `PackageManager`, an embedded constant, an
APK hash it reports itself, or a copied package name.

##### 16.4 Apple iOS runtime authentication

Use Apple's App Attest service for App Store/TestFlight-capable iOS builds:

1. On each installation, generate a unique App Attest key. Apple keeps the private key protected and
   returns a key identifier used by the app.
2. The verifier issues a fresh, one-time challenge of sufficient entropy.
3. Bind the challenge, operation, device public key, session identifier, and credential request ID
   into the App Attest `clientDataHash`.
4. Send the attestation object to the verifier; never trust validation performed only inside the
   app.
5. The verifier validates the Apple certificate chain and nonce, the RP ID derived from the
   approved App ID prefix/Team ID plus bundle identifier, the production/development environment,
   and the attested public key.
6. For later sensitive requests, validate App Attest assertions and their monotonic counter against
   fresh challenges.
7. Issue a short-lived **Official IinPublic iOS** credential bound to the IinPublic device public
   key.

App Attest is not supported in every environment. Reinstallation, device migration, or restoration
may require a new App Attest key. Unsupported or temporarily unavailable attestation must degrade to
**attestation unavailable**, not `malicious`, and must not destroy or replace the SEA identity.

##### 16.5 IinPublic software-attestation verifier

Platform evidence is designed to be verified outside the potentially modified client. Add a narrow
IinPublic-operated verifier that performs only software-authenticity work; it is not an identity
account, password-reset, data-sync, or social-data service.

After verifying Apple/Google evidence, it signs:

```text
OfficialBuildCredential {
    schemaVersion: ...
    credentialId: ...
    platform: "android" | "ios"
    applicationId: packageName | teamId.bundleId
    releaseChannel: "production" | "beta"
    appVersion: ...
    buildNumber: ...
    signingIdentityHash: ...
    devicePublicKey: ...
    evidenceType: "play-integrity" | "android-key-attestation" | "apple-app-attest"
    evidenceTier: ...
    issuedAt: ...
    expiresAt: ...
    verifierKeyId: ...
    verifierSignature: ...
}
```

- [ ] Bind every credential to the IinPublic device public key; presenting it also requires proof of
      possession during the authenticated session.
- [ ] Make credentials short-lived and operation/session scoped where practical. Do not accept a
      copied credential without a fresh device-key challenge.
- [ ] Publish verifier public keys and a signed verifier-key rotation/revocation chain.
- [ ] Store only the minimum evidence state required for validation, replay defense, App Attest key
      counters, rate limiting, and audit. Never store passwords, SEA private keys, conversations,
      Talks, contacts, profiles, or synchronized history.
- [ ] Do not place raw Apple/Google tokens, stable device serials, account identifiers, or unnecessary
      integrity signals in the peer-visible credential.
- [ ] Define retention and deletion for verifier metadata and document the privacy tradeoff of
      binding attestation to a device public key.
- [ ] If the verifier is unavailable, continue normal open-protocol operation with the correct
      lower-confidence label.

##### 16.6 Peer verification and network policy

A peer that receives an official-build credential verifies:

1. The verifier signature and key status.
2. Credential expiry and expected schema.
3. Device public-key equality with the authenticated device binding.
4. Fresh proof that the peer possesses that device private key.
5. Platform/application/channel policy for the requested operation.

The default network policy remains **Allow compatible builds; show authenticity status**. Users may
optionally require a fresh official-build credential for high-risk actions such as granting identity
continuity authority or private-data synchronization. Ordinary public Talks and SEA signature
verification must remain interoperable with community builds unless a user explicitly chooses a
stricter policy.

Do not:

- add official-build status to social credit or reputation;
- claim an official build proves the person behind it;
- publish platform attestation as part of the user's permanent public profile;
- reuse software-attestation keys as SEA, device-authorization, or session-encryption keys;
- allow a community build to be labeled malicious merely because it is not signed by IinPublic;
- hide that an official build may still contain bugs or run on a compromised device.

##### 16.7 Official platform references

- Android: [Sign your app](https://developer.android.com/studio/publish/app-signing),
  [Play Integrity overview](https://developer.android.com/google/play/integrity/overview),
  [Play Integrity verdicts](https://developer.android.com/google/play/integrity/verdicts), and
  [hardware-backed key attestation](https://developer.android.com/privacy-and-security/security-key-attestation).
- Apple: [Certificates overview](https://developer.apple.com/help/account/certificates/certificates-overview),
  [Establishing your app's integrity](https://developer.apple.com/documentation/DeviceCheck/establishing-your-app-s-integrity),
  and [Validating apps that connect to your server](https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server).

##### 16.8 Implementation plan — Android Key Attestation path (approved 2026-09-29)

Play Integrity and Apple App Attest (§16.3/16.4) both require external account setup (a Google
Cloud project linked to Play Console; an Apple Developer Team ID — `platforms/ios` currently has
an empty `DEVELOPMENT_TEAM`, no iOS distribution exists yet) that wasn't available when this was
built. Android Key Attestation is §16.3's own documented fallback for "official builds
distributed outside Google Play" and needs no new accounts — only Android's built-in hardware
keystore and Google's publicly-documented attestation root certificates
(`docs/security/official-build-identifiers.md`). Built as the first `evidenceType`; Play
Integrity/App Attest remain follow-ups that feed the same verifier/credential/label pipeline once
those accounts exist — nothing here forecloses adding them later.

Deliberate scope decisions, recorded so a future reader doesn't have to re-derive them:

- **Device-key binding reuses the existing SEA public key**, not a separate "device identity" key
  (§16's fuller three-layer model). Presenting a credential over an already-SEA-signed P2P
  handshake (`verifySignedP2PEnvelopeProof`, `src/shared/p2p-runtime.ts`) is inherently proof of
  possession — no new challenge-response layer needed on top. A genuine simplification, not a
  shortcut: it satisfies §16.5's "presenting it also requires proof of possession during the
  authenticated session" using infrastructure that already exists.
- **Verifier signing uses Node's built-in `crypto` (ECDSA P-256), not `gun/sea`** — `SEA.sign`/
  `SEA.verify` are hard-coupled to WebCrypto and documented to fail on the embedded Android
  nodejs-mobile server (`src/shared/portable-ecdsa.ts` header); the verifier is server-only with
  no need to interoperate with SEA identities, so there's no reason to inherit that constraint.
- **New dependency: `asn1js`** (MIT, pure JS, no native bindings) to parse the Key Attestation
  X.509 extension (OID `1.3.6.1.4.1.11129.2.1.17`) and the nested `attestationApplicationId` tag
  `[709]` inside its `AuthorizationList` — see `docs/security/official-build-identifiers.md` for
  the schema, including a correction to an earlier wrong assumption (a separate OID) caught before
  implementation. No existing repo code parses arbitrary X.509 extensions or ASN.1; hand-rolling
  DER parsing for a security-critical verification path is the wrong tradeoff.
- **Full `OfficialBuildCredential` schema per §16.5** is used as specified (`schemaVersion`,
  `credentialId`, `platform`, `applicationId`, `releaseChannel`, `appVersion`, `buildNumber`,
  `signingIdentityHash`, `devicePublicKey`, `evidenceType`, `evidenceTier`, `issuedAt`,
  `expiresAt`, `verifierKeyId`, `verifierSignature`).
- **Server storage stays minimal by design** (§16.5's own constraint) — the verifier holds exactly
  one long-lived signing keypair (not per-user), plus short-lived challenge state for replay
  defense (`BoundedNonceCache`/`P2PRateLimiter`, `src/shared/p2p-abuse-defense.ts`, the same
  pattern already used in `system-routes.ts`). It does not persist per-issued-credential records —
  a presented credential verifies against the verifier's public key + its own embedded
  `expiresAt`, no server-side lookup needed. This is a stateless-per-request architecture (same
  class as JWTs); it was scoped this way specifically so it doesn't need to scale a database with
  user count, and is a plausible candidate for a separate serverless deployment (Cloudflare
  Workers/Lambda) later, decoupled from the stateful Gun relay, precisely because it holds no
  per-user data.

Key custody, verifier route, native bridge, wire-protocol, and UI plumbing follow this codebase's
existing patterns exactly (TechSupport key custody for the vault format, `registerTurnRoutes` for
the route module shape, `NativeCustodyBridge`/`detectNativeCustodyBridge` for the native bridge and
its TS-side detection, and the `publicProfileFoundationReader`/`identityLinkChecker` three-hop
pattern for getting service data into the peer-detail UI) — researched and confirmed against the
live codebase before writing any of this section, not assumed. Full file-by-file plan captured in
this session's planning transcript; implementation proceeds part-by-part with `npm run health`
clean at each step.

#### 17. Session Encryption Should Be Another Layer

Do not use the permanent SEA identity private key as the encryption key for every connection.

Target:

```text
SEA Identity Key
      |
      | authorizes
      ↓
Device Key
      |
      | authenticates
      ↓
Ephemeral Session Keys
      |
      ↓
encrypted P2P traffic
```

- [ ] Use Noise/libp2p or another established protocol to generate ephemeral session keys.
- [ ] Require forward secrecy.
- [ ] Don't invent custom session cryptography.

Consider libsignal later if IinPublic needs sophisticated asynchronous encrypted messaging, offline delivery and Double Ratchet semantics.

#### 18. Recovery Is Intentionally Unavailable in v1

This needs a separate design.

Problem:

```text
Alice loses:
    iPhone
    Android
    all private keys
```

Without some recovery mechanism, nobody can cryptographically prove that a newly generated identity is the old Alice.

IinPublic cannot recover or reset a local identity password and cannot recreate lost private keys.
Support staff, a stage name, a public key, and a linked device are not recovery mechanisms.

Any future recovery feature must remain explicitly optional and user-controlled. It must be designed
separately from password protection and must not weaken the default local-only custody promise.
Possible future research:

- [ ] Recovery seed.
- [ ] Offline backup.
- [ ] Trusted devices.
- [ ] Trusted contacts.
- [ ] Social recovery.
- [ ] Threshold/multi-party recovery.

An IinPublic-operated reset of the local identity password remains impossible because IinPublic does
not hold that password or private key. A separately enrolled optional authentication service may
help authorize a replacement controller, but only when the identity delegated that recovery
authority and registered authenticators before the loss.

Do not solve this casually; recovery can undermine the entire identity security model.

#### 19. Optional IinPublic.com Authentication and TechSupport Assistance

##### 19.1 Feasibility summary

An optional authentication service is technically feasible, but the word **authentication** must be
scoped carefully.

| Capability | Feasibility | Security/product cost |
|---|---|---|
| Verify official Android/iOS builds and issue short-lived credentials | High | Small verifier service; Apple/Google dependency |
| Challenge a known SEA/device key and countersign proof of possession | High | Minimal public-key registry and availability dependency |
| Coordinate device linking, revocation, and sync consent | High | Metadata/privacy and denial-of-service risks |
| Optional passkey-backed IinPublic.com authentication | Medium-high | Creates a real server account record and recovery surface |
| Continue an identity using pre-enrolled recovery authority | Medium | Requires new event-verification rules and strong abuse controls |
| TechSupport-assisted recovery with enrolled factors | Medium | Operator security, auditing, delays, and social-engineering risk |
| Recover the original key or local password after all factors are lost | Impossible | Neither TechSupport nor the server has the missing secret |
| Declare a claimant to be Alice based only on a support conversation | Not trustworthy | Centralized impersonation/social-engineering risk |

The recommended model is **optional and additive**. Users who never enroll continue using IinPublic
entirely through local keys. The service must not become required for SEA signatures, public Talks,
ordinary P2P communication, or community-build interoperability.

##### 19.2 Four service modes

###### Mode 0 — Local-only default

- No IinPublic.com authentication account.
- No email, phone, passkey, or server recovery record.
- Local password remains unresettable.
- Device linking and sync use device-to-device signatures.
- Loss of all authorized keys ends control of the identity.

###### Mode 1 — Verification-only service

The service:

- verifies Apple/Google software-attestation evidence;
- issues `OfficialBuildCredential` records;
- issues fresh challenges and verifies SEA/device proof of possession;
- optionally relays signed pairing/revocation events;
- stores no recovery factors and has no authority to replace an identity controller.

This mode is highly feasible and is the recommended first server capability.

###### Mode 2 — Optional IinPublic.com authentication

The user explicitly creates an authentication relationship with `iinpublic.com` and registers one
or more passkeys/security keys. A passkey is a public-key credential: the authenticator retains the
private key, while the server stores the credential ID/public key and verifies signatures over fresh
server challenges.

This service authenticates access to the optional IinPublic.com relationship; it does not decrypt
the local SEA identity, reset the local identity password, or automatically control the social key.

###### Mode 3 — Optional continuity/recovery authority

The identity signs an enrollment event that gives a specific IinPublic.com recovery key narrowly
defined authority to countersign a future controller replacement after the approved recovery policy
succeeds. Without that prior signed delegation, the server and TechSupport have no recovery power.

Mode 3 is the highest-risk mode and must be separately enabled after Mode 2. Do not hide it behind a
generic **Create account** checkbox.

##### 19.3 Separate server account from SEA identity

Use a random, non-guessable authentication handle rather than stage name, email, or SEA public key
as the login name. An enrolled record may contain only what its selected mode requires:

```text
OptionalAuthEnrollment {
    schemaVersion: ...
    enrollmentId: random opaque identifier
    identityPublicKey: ...
    authorizedDevicePublicKeys: [...]
    webAuthnCredentials: [credentialId, publicKey, signCount, metadata]
    recoveryCodeHashes: [...]                 // only if enabled
    notificationAddresses: [...]              // only if explicitly enabled
    recoveryPolicy: "none" | "device+passkey" | "two-factors" | "support-assisted"
    delegatedServerRecoveryKey: ...            // only Mode 3
    enrolledAt: ...
    identitySignature: ...
    serverCountersignature: ...
}
```

- [ ] Never store the local identity password, SEA/device private keys, recovery seed, decrypted
      data, sync archive, conversations, contacts, Talks, or profile history.
- [ ] Encrypt sensitive server metadata at rest and separate lookup identifiers from public keys
      where practical.
- [ ] Make email/phone optional and use them only for notifications or an explicitly chosen
      recovery factor.
- [ ] Let the user download a signed enrollment receipt that states the exact server authority.
- [ ] Let the user revoke the enrollment/server recovery authority from any still-authorized device.
- [ ] Publish signed server-key rotation and revocation records.

##### 19.4 Enrollment flow

Enrollment must happen while Alice still controls an authorized identity/device key:

1. Settings → **Optional IinPublic.com authentication** explains local-only versus server-assisted
   modes.
2. Alice selects Mode 2 or Mode 3 and the precise recovery policy.
3. The server issues a fresh challenge.
4. Alice's current authorized device signs the canonical enrollment request.
5. Alice registers at least two independent authenticators for recovery-capable enrollment—for
   example, a platform passkey plus a hardware security key or offline saved recovery code.
6. The server verifies the device signature, WebAuthn ceremonies, official-build policy if required,
   and acknowledgement of the privacy/authority warning.
7. The server countersigns the enrollment; the signed receipt is stored both locally and by the
   service.
8. Every linked device is notified of the new server authority at the next authenticated sync.

The server-generated WebAuthn challenges must be random, short-lived, single-use, and checked
exactly on return. Use a reviewed WebAuthn server library rather than implementing attestation and
assertion parsing from scratch.

##### 19.5 Normal authentication

For ordinary optional-service use:

1. The service issues a one-time challenge scoped to the operation.
2. The device signs the challenge with its authorized device key.
3. High-risk operations additionally require a passkey assertion with user verification.
4. The server verifies credential origin/RP ID, challenge, signature, user-verification flags,
   counters where applicable, device authorization, revocation status, and request freshness.
5. The server returns a short-lived, scoped authorization token or signs the requested public
   identity-management event.

Do not use a long-lived bearer token as a substitute for fresh device/passkey proof on recovery,
device addition, sync authorization, or server-authority changes.

##### 19.6 Recovery with TechSupport

TechSupport may guide and audit recovery, but it cannot create cryptographic proof from a
conversation alone.

Recommended flow:

```text
Alice on replacement phone
        |
        | opens built-in TechSupport → Identity access help
        v
TechSupport explains local-password and key-loss limits
        |
        | creates opaque recovery case + fresh server challenge
        v
Alice proves enrolled factors
        |
        +-- surviving authorized device signature, or
        +-- passkey/security key, and
        +-- second approved factor/recovery code when policy requires
        v
Automated verifier validates enrollment and factors
        |
        | optional human review / two-operator approval
        v
Cooling period + notifications to every enrolled channel/device
        |
        v
Server signs scoped controller-replacement authorization
        |
        v
new phone generates its own keys; old device is revoked
```

TechSupport responsibilities:

- explain what can and cannot be recovered;
- help locate enrollment receipts, passkeys, recovery codes, or a surviving device;
- open a case without asking the user to paste passwords, private keys, seeds, or raw recovery
  secrets into chat;
- deliver server-signed challenge/status messages;
- review rate-limit, device-loss, and fraud signals under a documented policy;
- require a second operator for exceptional recovery approval;
- provide a complete signed audit receipt and notify every enrolled channel/device;
- help the user create a new unrelated identity when recovery requirements cannot be satisfied.

TechSupport must not:

- reset or learn the local identity password;
- request the SEA private key, device private key, seed, or full exported custody package;
- accept stage name, profile knowledge, contacts, prior messages, caller voice, or possession of an
  email inbox alone as conclusive cryptographic identity proof;
- sign a controller replacement from the ordinary TechSupport DM or announcement key;
- bypass the enrolled recovery policy because the claimant appears convincing;
- tell a user that unsynchronized local data can be recovered from IinPublic.com.

If Alice has no enrolled factor, no surviving authorized device, and no delegated server recovery
authority, TechSupport must refuse continuity of the original identity. It may help Alice create a
new identity, but must not issue an authoritative **same Alice** statement.

##### 19.7 TechSupport and server key separation

The existing TechSupport design has DM and announcement trust anchors. Neither is appropriate for
authentication or recovery. Add independent roles:

```text
TechSupport DM key
    support conversation only

TechSupport announcement key
    public operational notices only

IinPublic auth-verifier key
    short-lived authentication/build credentials only

IinPublic recovery-authority key
    countersigns pre-delegated controller replacement only

TechSupport operator keys
    scoped case actions; never root recovery signing
```

- [ ] Keep verifier/recovery keys in an HSM or managed KMS with non-exportable signing where
      practical.
- [ ] Require capability-scoped operator credentials, short sessions, phishing-resistant
      authentication, and no shared TechSupport private key for administrative actions.
- [ ] Require two-person approval for manual recovery exceptions and server-recovery-key changes.
- [ ] Log operator, policy version, evidence classes, decision, and signatures in an append-only
      audit/transparency log without recording private user content.
- [ ] Make the client verify that every TechSupport recovery message is both a valid support message
      and contains a separately valid auth-service status/decision signature.
- [ ] Treat compromise of the TechSupport DM system as insufficient to recover or take over an
      identity.

##### 19.8 Recovery policy and abuse controls

- [ ] Recommend at least two independent authenticators for every recovery-enabled enrollment.
- [ ] Issue a high-entropy saved recovery code for offline storage when the user chooses that method;
      store only a throttled one-way verification value and rotate it after use.
- [ ] Rate-limit enrollment lookup, factor verification, support cases, and recovery attempts.
- [ ] Add a cooling period for controller replacement unless a still-authorized device directly
      approves the action.
- [ ] Notify every enrolled device/address when an authenticator is added/removed, recovery begins,
      recovery completes, or server authority changes.
- [ ] Allow a still-authorized device to cancel a pending fraudulent recovery.
- [ ] Revoke old device/session/sync credentials after approved replacement while preserving
      historical signatures.
- [ ] Provide account/enrollment deletion that removes optional service records after required
      security/audit retention, without claiming to erase public signed history.
- [ ] Publish incident response for verifier/recovery-key compromise and fail closed on recovery
      signing while keeping ordinary P2P available.

##### 19.9 Privacy and availability consequences

Optional authentication introduces metadata that the local-only model otherwise avoids. The user
must be told that IinPublic.com may learn that several device keys or passkeys belong to one optional
enrollment, when authentication/recovery occurred, IP/network metadata, and any notification address
the user supplied.

Mitigations:

- keep enrollment optional and disabled by default;
- minimize and expire challenge/session/IP logs;
- separate software-attestation, authentication, recovery, TechSupport case, and social-data stores;
- use opaque enrollment/case identifiers in TechSupport messages;
- never publish the optional authentication handle or notification address to GUN;
- export a user-readable audit history;
- let users revert to local-only mode by revoking server authority while they still control an
  authorized device.

An outage must affect only optional server operations. Existing local identity use, already linked
device sync, public-key verification, and ordinary P2P communication must continue. Recovery may
wait safely; it must never fail open because TechSupport or `iinpublic.com` is unavailable.

##### 19.10 Recommended rollout

1. Ship the section 16 software-attestation verifier first.
2. Add device-key challenges and signed proof-of-possession receipts without account recovery.
3. Add optional passkey authentication for managing attestation/enrollment metadata.
4. Add self-service recovery only for users who pre-enrolled two independent factors and signed a
   narrow server-recovery delegation.
5. Add TechSupport guidance and case status before any manual approval capability.
6. Consider manual/two-operator recovery only after threat modelling, privacy/legal review,
   operational staffing, audit tooling, abuse testing, and an external security review.

This progression is feasible because each stage provides value without making the next stage
mandatory. Stop after step 2 or 3 if IinPublic wants official-build authentication and easier device
management without accepting centralized identity-recovery risk.

##### 19.11 Authentication and recovery references

- [Web Authentication Level 3](https://www.w3.org/TR/webauthn-3/) — public-key credentials,
  relying-party challenges, user consent, and replay resistance.
- [NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html) — authenticator binding,
  account recovery methods, recovery notifications, throttling, and risk-based recovery policy.

---

### Actionable Implementation Plan

Do **not** implement every event type in this document at once. Deliver a safe, understandable
identity-management surface first, then change the underlying key hierarchy in separately
reviewable steps.

#### A. Review Findings and Required v1 Decisions

##### A1. Resolve the current multi-device model before changing cryptography

There are currently two different models in project documentation:

1. This document's target model says one SEA social identity authorizes separate device keys.
2. The implemented Settings flow and technical specification currently give every installation a
   separate SEA identity, then use mutual `LINK_IDENTITY` attestations to say the installations are
   controlled together.

These are not interchangeable. If the SEA private key never moves, another device cannot author a
Talk as that same SEA identity unless verification rules are changed to accept an authorized device
signature. Conversely, two separately linked SEA identities remain two authors, not one identity.

**Recommended v1 decision:** preserve the current per-installation SEA identities and make linking
explicitly mean **"these pseudonymous identities are controlled together"**. Treat the link as a
user assertion, not proof of a legal or physical person. Introduce separate device and session keys
later without silently changing Talk authorship, contact identity, blocks, or reputation.

- [x] Record this as an approved architecture decision.
- [x] Use `LINK_IDENTITY` / `UNLINK_IDENTITY` for the existing per-installation SEA relationship.
- [x] Reserve `ADD_DEVICE` / `REVOKE_DEVICE` for the future model in which a social identity really
      authorizes a subordinate device key.
- [x] Do not label a linked set as a single cryptographic identity until authorship, reputation,
      contacts, blocks, and cluster governance are specified.
- [x] Reconcile this decision with `docs/specs/iinpublic-technical-specifications.md` section 10,
      `docs/TODO.md` item I, and `docs/iinpublic_discovery_design(3).md` before implementation begins.

##### A2. Define what "same human" means in the product

The GUI may use familiar wording such as **Your devices**, but protocol and help text must remain
honest:

- A verified link proves that both private keys approved the relationship.
- It does not prove that both devices belong to one physical or legal person.
- Linking publicly correlates the pseudonymous identities.
- Unlinking ends the relationship for future decisions but cannot make observers forget the past
  link.
- Linking must never silently merge history, reputation, contacts, blocks, or private data.

##### A3. Define the optional-password contract

Users do not need a username or password to install, open, or use IinPublic. Identity creation
remains automatic and local.

An optional password is only a **local identity lock**:

- [x] It encrypts/protects the private identity material on this installation.
- [x] It is never a server login and is never sent to IinPublic, GUN peers, analytics, logs, or crash
      reports.
- [x] IinPublic stores neither the password nor a server-side reset secret.
- [ ] Each installation has its own password setting; linking devices does not synchronize it.
- [ ] A linked device cannot reveal or reset another device's password.
- [x] Setting, changing, or removing the password must not change the SEA public identity.
- [x] Changing or removing protection requires the current password.
- [x] A forgotten password has no reset flow. The only local fallback is to erase this installation
      and create a new identity.
- [ ] Recovery is not implied by a linked device, an email address, a stage name, or the public SEA
      key.

The current transparent custody encryption uses a locally stored random device secret. That protects
against accidental plaintext exposure but is not the same as user password protection. A reviewed
custody-format migration is required; simply concatenating a password with the existing device
secret is not an acceptable design decision.

##### A4. Decide link graph and removal semantics

Mutual pairwise attestations do not automatically define a manageable group. Before the UI claims
that several devices are one group, decide:

- [ ] Whether v1 lists only directly linked identities or computes a transitive connected cluster.
- [ ] Whether an alternative path can keep a device in a cluster after one link is revoked.
- [ ] Who may remove a lost device from a multi-device group.
- [ ] How an offline device learns about a revocation later.
- [ ] Whether removal affects only future grouping or also data-sync authorization.

**Recommended v1 rule:** display and manage direct, mutually verified links only. Do not create
transitive trust or silently publish links among every device in a group. Add cluster governance only
after its authorization and conflict rules are specified.

##### A5. Separate identity continuity, data availability, and password recovery

These are three different promises:

- **Identity continuity:** a surviving authorized device may revoke a lost device and continue the
  original identity through a signed control chain.
- **Data availability:** a surviving device retains only the history that was synchronized to it.
- **Password recovery:** unavailable; one device can never reveal or reset another device's local
  password.

- [ ] Decide whether identity continuity is a required product guarantee or a later target.
- [ ] If required, define recovery capabilities and the one-device versus threshold authorization
      policy before presenting a linked phone as a recovery-capable device.
- [ ] Never use `data synchronized` as proof that the receiving device may control the original
      public identity.
- [ ] Never use `authorized to control identity` as permission to copy private data without a
      separate sync consent.
- [ ] Explain that a synchronized phone improves data availability but cannot reconstruct history
      that never reached it.

##### A6. Define official-build authentication policy

- [ ] Approve the official Android package name, app-signing certificate digest/lineage, and Play
      Integrity project/configuration.
- [ ] Approve the official Apple Team ID/App ID prefix, bundle identifier, App Attest environment,
      and production/beta channel rules.
- [ ] Decide whether directly distributed Android builds are an official supported channel and what
      evidence tier they must satisfy.
- [ ] Approve the privacy/retention policy for the minimal software-attestation verifier.
- [ ] Decide which operations merely display an authenticity badge and which may optionally require
      an official credential.
- [ ] Keep **Allow compatible builds; show authenticity status** as the recommended default.
- [ ] Document that source availability permits forks but possession of IinPublic's platform signing
      identities and verifier key is what distinguishes official releases.

##### A7. Decide whether IinPublic.com may hold optional recovery authority

- [ ] Approve Modes 0–3 from section 19 as distinct opt-in levels.
- [ ] Decide whether the product stops at verification/passkey authentication or permits controller
      recovery.
- [ ] Define the exact signed delegation an identity must publish before the server has any recovery
      authority.
- [ ] Require two independent factors for server-assisted recovery unless a surviving authorized
      device directly approves.
- [ ] Define cooling periods, notifications, cancellation, rate limits, retention, deletion, and
      transparency-log policy.
- [ ] Prohibit TechSupport-only judgment as sufficient proof of identity continuity.
- [ ] Approve independent verifier, recovery, TechSupport DM, announcement, and operator keys.
- [ ] Confirm that local-only operation remains the default and continues during service outages.

#### B. Settings Information Architecture

Add one Settings menu row named **Identity & devices**. It should become the single user-facing home
for identity status, optional protection, and linked-device management. Keep **Erase this device** as
a separate danger-zone row so it cannot be confused with unlinking another device.

```text
Settings
  ├─ Profile
  ├─ Appearance
  ├─ …
  ├─ Identity & devices
  │    ├─ Your identity
  │    ├─ Identity protection
  │    ├─ This device
  │    └─ Linked devices
  ├─ Application authenticity
  ├─ Erase this device
  └─ Storage Inspector
```

The existing **Linked devices** page can be evolved into this section rather than adding a second,
competing device screen.

##### B1. Your identity card

Show:

- Stage name and avatar.
- Short, human-checkable fingerprint derived from the SEA public key.
- **Copy full identity ID** action.
- Status: `Available on this device`, `Locked`, or `Needs attention`.
- Plain-language note: **"This identity is stored on this device. IinPublic does not keep an account
  copy on a server."**

Do not show the private key, raw recovery material, device secret, or full public key by default.

##### B2. Identity protection card

When no password is configured:

```text
Identity password: Not set
IinPublic opens automatically on this device.
[Set identity password]
```

When protection is configured:

```text
Identity password: On
This device asks for your password before using your identity.
[Lock now] [Change password] [Remove password]
```

Do not use **Forgot password?** or **Reset password** labels because no reset exists. An explanatory
link may say **Why can't this password be reset?**

##### B3. Required set-password warning

Before accepting a new password, show this warning prominently and require an unchecked
acknowledgement box:

> IinPublic does not store your password or identity on a recovery server. No one—including
> IinPublic—can recover or reset this password. If you forget it, this device's identity and local
> encrypted data may become permanently inaccessible. A linked device cannot unlock this one. You
> can erase this device and start over, but that will not recover the old identity.

The dialog contains:

- New password.
- Confirm password.
- Show/hide control.
- Local strength guidance without arbitrary composition rules.
- `I understand that this password cannot be recovered or reset` acknowledgement.
- **Set password** disabled until confirmation matches and acknowledgement is checked.
- Cancel, which leaves current custody unchanged.

##### B4. Unlock screen

When a protected identity is locked:

- Show the stage name/avatar and short identity fingerprint so the user knows what is being
  unlocked.
- Provide password, show/hide, **Unlock**, and **Why can't this password be reset?**
- Keep retry feedback local and non-revealing.
- Apply a local increasing delay after repeated failures; do not destroy data automatically.
- Offer **Erase this device and start over** only through the existing typed-confirmation wipe flow.
- Never offer an email, support ticket, administrator override, security question, or remote reset.

##### B5. This device card

Show:

- User-editable device name, for example `Alice's iPhone`.
- Platform/app type and app version.
- `This device` badge.
- Protection state: automatic, password locked, password unlocked, or OS-protected.
- Date identity was created on this installation.
- **Rename device** action.
- **Lock now** when a password is enabled.

Device names are labels, not authenticated hardware claims. Do not publish model, hostname, serial
number, MAC address, or other fingerprinting data merely to populate this screen.

##### B6. Linked devices list

Each directly linked row shows:

- User-chosen device name or stage name.
- Coarse platform glyph (`phone`, `desktop app`, `browser`) without unnecessary fingerprinting.
- Short SEA fingerprint.
- Link state: `Waiting for approval`, `Linked`, `Revocation pending`, `Removed`, `Conflicted`, or
  `Invalid`.
- Linked date and, only if privacy-reviewed, coarse last-seen status.
- Overflow actions: **View identity ID**, **Rename locally**, **Remove link**, and **Report lost or
  stolen**.

Empty state:

```text
No linked devices
Link another device you control. Private keys stay on the device that created them.
[Link a device] [Enter or scan a code]
```

##### B7. Pairing GUI

**Link a device** on device A:

1. Explain that the action connects two pseudonymous identities and may publicly reveal that they
   are controlled together.
2. Require confirmation before generating the payload.
3. Show a real QR code, a copyable code, expiry countdown, cancel, and regenerate action.
4. After device B responds, show B's name, platform, and short fingerprint on A.
5. Require a final **Approve this device** action on A. Do not complete merely because B entered the
   code.
6. Show `Linked` only after both signatures verify.

**Enter or scan a code** on device B:

1. Scan QR, paste, or type the code.
2. Reject malformed, expired, reused, self-link, and already-revoked payloads inline.
3. Show A's name and short fingerprint before B confirms.
4. Explain what is and is not shared.
5. Show `Waiting for approval on <device A>` until mutual verification finishes.

Before final confirmation, show:

> Linking can reveal that these identities are controlled together. Unlinking later stops future
> use of the link, but it cannot erase copies of the earlier signed relationship held by other
> peers.

##### B8. Remove/revoke GUI

Use **Remove link**, not **Delete device**, for a normally available remote device. Confirmation copy:

> Remove the link to <device>? This stops future trust and synchronization through this link. It
> does not erase that device, delete its local data, recall public records, or hide the fact that
> the identities were linked in the past.

For **Report lost or stolen**:

- Explain that IinPublic will publish a signed revocation when a connection is available.
- Mark the device `Revocation pending` until the write is acknowledged locally and observed through
  the supported graph path.
- Stop new sync/authorization immediately on the initiating device.
- Explain that revocation cannot remotely wipe an offline device or destroy its private key.
- Preserve Talks and messages that were validly signed before revocation.

Removing the **current** device is not a row action. The user must use **Erase this device**.

##### B9. Data migration and synchronization GUI

Each linked-device row has a **Data on this device** area, but data transfer remains off until both
devices approve it.

For a newly linked phone, offer two clear choices:

```text
How do you want to use this phone?

[Move my data to this phone]
Copy all supported history currently available on the old phone.

[Keep both phones in sync]
Copy the initial history, then synchronize approved changes both ways.

[Link only]
Record the relationship without copying private data.
```

Migration/sync setup shows the included categories and excludes device-local secrets. Both phones
must confirm the categories before transfer begins.

The progress screen shows:

- Preparing encrypted snapshot.
- Per-category item/byte progress.
- Initial snapshot verified.
- Catching up changes made during transfer.
- Final manifest verified on both devices.
- `Migration complete` or `Devices are in sync` only after acknowledgement.
- Resume, retry, cancel, and storage-insufficient states.

Linked-device row actions after setup:

- **Sync now**.
- **Pause sync** / **Resume sync**.
- **Choose data to sync**.
- **Move remaining data to this phone**.
- **View sync details**, including last success and pending changes.
- **Stop syncing**, which does not automatically unlink the identities.

For planned phone replacement, present an ordered checklist:

```text
1. Link new phone                         Complete
2. Copy and verify historical data        Complete
3. Grant continuity authority             Complete / Not supported
4. Revoke old phone                       Ready
5. Erase old phone                        Must be confirmed on old phone
```

For a lost original phone, the surviving phone shows separate results:

- `Identity control`: available only if it already has recovery capability.
- `Historical data`: available through the last successful sync.
- `Unsynchronized old-phone data`: unavailable and not recoverable by IinPublic.
- `Original phone password`: never available or resettable.

##### B10. Application authenticity GUI

Add a separate Settings row named **Application authenticity**. Do not place the status inside the
user identity card because software publisher and social identity are independent.

Show:

- Status badge from section 16.1.
- Publisher: `IinPublic official`, community publisher fingerprint/name, or `Unknown`.
- Platform and distribution channel: Google Play, official Android direct distribution, App Store,
  TestFlight, development, or unknown.
- Application ID and shortened signing-identity fingerprint.
- App version/build number.
- Evidence type and last successful verification time.
- Credential expiry and **Verify again** action.
- **What this proves** and **What this does not prove** explanations.
- Link to the official release-manifest/fingerprint page.

Recommended copy for a verified build:

> This installation was verified as an official IinPublic build for this device. This verifies the
> application publisher and build channel. It does not verify the identity or trustworthiness of
> the person using it.

Recommended copy for a community build:

> This is a compatible community build, not an official IinPublic release. Its SEA identities and
> signed messages can still be valid. Review the publisher before granting device recovery or data
> synchronization access.

Recommended copy when attestation is unavailable:

> IinPublic could not obtain fresh platform authentication. This can happen on unsupported devices,
> direct installations, development builds, or while Apple/Google/IinPublic verification services
> are unavailable. It does not by itself mean the application is malicious.

On a linked-device row, show only a compact app badge with its freshness. Expanding the badge opens
the evidence details. Never display official-build status as a badge on the person's public profile,
credit, or reputation.

Add an advanced **Build trust policy**:

- `Allow compatible builds; show status` — default.
- `Warn before sensitive sharing with unverified builds` — recommended for sync/recovery grants.
- `Require official builds for data sync and identity recovery` — optional strict mode.

Changing this policy must not invalidate SEA signatures or erase existing local data.

##### B11. Optional IinPublic.com authentication GUI

Add an **Optional IinPublic.com authentication** card beneath Application authenticity or as its own
Settings row. Default state:

```text
IinPublic.com authentication: Off
Your identity is controlled only by keys on your devices.
[Learn about optional authentication]
```

Enrollment presents the four modes with separate consent. Never use a single toggle that silently
grants recovery authority.

For Mode 2, show:

- enrolled passkeys/security keys with user-chosen names;
- last used time and **Remove authenticator**;
- add another passkey/security key;
- signed enrollment receipt and audit history;
- **Disable IinPublic.com authentication**.

For Mode 3, additionally show a prominent **Server-assisted identity continuity: On** warning,
recovery policy, cooling period, notification targets, saved recovery-code status, server recovery
key fingerprint, and **Revoke server recovery authority**.

Required warning:

> This optional service cannot recover your local password or decrypt your device. If you grant
> recovery authority, IinPublic.com may countersign a replacement identity controller only after
> your enrolled recovery policy succeeds. This creates a server trust and metadata relationship
> that local-only users do not have.

TechSupport → **Identity access help** starts with a diagnostic choice:

- Forgot this device's local password.
- Lost a device but still have another linked device.
- Lost every device but enrolled IinPublic.com authentication.
- Lost every device and did not enroll recovery.
- Suspect fraudulent recovery or device addition.

The resulting screen must give the correct outcome immediately. In particular, the first and fourth
choices must not promise a reset. Case status shows automated checks, waiting/cooling period,
operator review, notifications, approved/denied/cancelled, and a signed audit receipt.

#### C. Minimum Data and Event Contract

Freeze canonical serialization and signature verification before wiring the GUI to real state.
Every event includes a schema version, event ID, issuer public key, target public key(s), issued time,
monotonic sequence or predecessor hash, and signature over the canonical payload.

##### C1. Implement only in the approved delivery stage

- [ ] `LINK_IDENTITY_PROPOSED` or equivalent short-lived pairing record.
- [ ] Mutual `LINK_IDENTITY` attestations.
- [ ] `UNLINK_IDENTITY` revocation that supersedes an earlier attestation.
- [ ] Local device metadata record containing only privacy-reviewed display fields.
- [ ] Local password-protection metadata that reveals no password verifier to the network.
- [x] Separate mutual `AUTHORIZE_DATA_SYNC` / `REVOKE_DATA_SYNC` consent or equivalent scoped
      authorization; an identity link alone is insufficient.
- [x] Versioned encrypted sync manifest with source/target device keys, selected data classes,
      snapshot/checkpoint ID, item counts, content hashes, and acknowledgement signatures.
- [ ] Per-record origin/provenance plus update and tombstone events for convergence.
- [ ] Versioned `OfficialBuildCredential` schema, canonical serialization, verifier-key registry,
      expiry, revocation, and device proof-of-possession rules.
- [ ] Separate platform evidence adapters for Play Integrity, Android Key Attestation, and Apple App
      Attest; raw evidence is not a public identity event.
- [ ] Versioned optional-auth enrollment, server-authority delegation/revocation, authenticator
      binding/removal, recovery-request, recovery-cancellation, and controller-replacement schemas.
- [ ] WebAuthn challenge/session records with strict expiry and single-use enforcement.
- [ ] TechSupport recovery-case status envelope containing an opaque case ID and separately signed
      auth-service decision; support messages alone carry no recovery authority.

##### C2. Explicitly defer

- `MERGE_IDENTITY` / `UNMERGE_IDENTITY`.
- `TRANSFER_IDENTITY`.
- Public identity-level aggregation or re-authoring of reputation, contacts, blocks, Talks, or Q&A
  across linked identities. Local encrypted replication under B9/WP5 is separate and preserves the
  original author/provenance.
- Public person-cluster identifier.
- After-the-fact server/email/TechSupport continuity when no recovery authority and factors were
  enrolled before key loss.
- Private-key export or transfer as part of ordinary device linking or data synchronization.
- Remote wipe guarantees.

#### D. Delivery Work Packages

Each work package ends with documentation, unit tests, and user-visible acceptance tests. Do not
start a later package if an earlier decision gate is still open.

##### WP0 — Approve semantics and reconcile specifications

**Outcome:** one authoritative vocabulary and no conflict between the architecture, product spec,
and current implementation.

- [x] Approve A1–A7 through the conservative v1 boundary in
      `docs/architecture/identity-v1-semantics.md`; unprovisioned optional services remain deferred.
- [x] Decide whether v1 links are direct-only (recommended) or transitive.
- [x] Define exactly what linking authorizes: display grouping only, data sync, or both.
- [x] Keep link, data-sync consent, and identity-recovery authority as independently revocable
      capabilities.
- [x] Decide whether one recovery-capable surviving device may continue the original identity.
- [x] Define how an unlink affects pending and completed data transfers.
- [x] Document that the current `identity-links` implementation is `LINK_IDENTITY`, not
      `ADD_DEVICE`.
- [x] Audit the existing recovery-package language. The current browser custody record is wrapped
      by a device-local secret, so documentation must not promise portable recovery unless a tested
      portable format is actually designed.
- [x] Update the technical specification, main TODO, discovery design, and test descriptions to use
      the approved terms.

**Done when:** a reviewer can answer who signs a Talk, what a link proves, what removal does, and
what happens after a forgotten password without consulting application code.

##### WP1 — Identity & devices Settings shell

**Outcome:** users can inspect their identity and manage device labels without changing key
custody.

Likely implementation ownership:

- `src/web/ui/ui-manager.ts` — Settings row and section shell.
- `src/web/ui/linked-devices-dialog.ts` — evolve or replace with the consolidated page.
- `src/web/ui/ui-translations.ts` — all labels, warnings, and errors.
- A small local device-metadata service — privacy-minimized names/status.

- [x] Add **Identity & devices** to the Settings drill-down.
- [x] Add identity, protection-status, current-device, and linked-device cards.
- [x] Add copy fingerprint/ID and rename-current-device actions.
- [x] Preserve **Erase this device** as a separate danger-zone item.
- [x] Provide responsive, keyboard-accessible, screen-reader-labelled states.
- [x] Do not expose private material in DOM attributes, clipboard actions, logs, or Storage
      Inspector.

**Done when:** a password-free user can understand where the identity lives, copy the public ID,
rename the device, and reach linking and erase actions without seeing login terminology.

##### WP2 — Optional local identity password

**Outcome:** a user can opt into local password protection without changing identity or network
behavior.

Likely implementation ownership:

- `src/web/services/web-gun-service.ts` — versioned custody migration and lock/unlock API.
- `src/shared/p2p-runtime.ts` — new custody-format types and invariants.
- New focused Settings/unlock UI modules instead of adding more logic to `ui-manager.ts`.

- [x] Write a short cryptographic design note and obtain security review before implementation.
      The staged-implementation review and remaining release conditions are recorded in
      `docs/security/local-identity-password-custody-review.md`.
- [x] Choose a memory-hard password KDF where platform support and reviewed dependencies permit;
      otherwise document and benchmark the approved fallback and parameters.
- [x] Define a versioned authenticated-encryption envelope and bind metadata as authenticated data.
- [x] Migrate from transparent device-secret custody to password custody atomically: decrypt old,
      write and verify new, then remove old. Roll back safely on any failure. Coordinator recovery,
      production-service integration, and a real-browser migration/reload proof are complete.
- [x] Never persist the plaintext password or decrypted SEA private pair.
- [ ] Keep decrypted private material in memory only while unlocked and clear references on lock,
      logout-equivalent lifecycle events, or process exit as far as the runtime permits. Reload,
      unload/process exit, and explicit lock are implemented. The initial policy deliberately does
      not claim background, minimize, or idle locking; native cleanup adapters remain.
- [x] Add set, unlock, lock-now, change, and remove-password flows with the exact warning in B3.
      Removal includes a separate explicit warning that returning to v1 automatic custody lowers
      local protection.
- [x] Require the current password for change/removal.
- [x] Specify mobile background, desktop minimize/quit, browser refresh, and idle-lock behavior.
      The initial contract locks at unload/quit/reload and explicit lock boundaries, but not on
      background, minimize, or idle signals until platform interruption tests exist.
- [ ] Ensure failed attempts never corrupt or erase the custody record. Wrong unlock/change,
      interrupted legacy cleanup, and record conflicts are covered. The real UI/service path now
      proves a wrong current password leaves custody usable; committed-record read-back failures
      during set/change also prove legacy preservation and v2 rollback. The remaining platform
      fault matrix remains. Removal additionally covers wrong-password,
      incomplete-candidate rollback, verified interruption recovery, and concurrent-tab exclusion.
- [ ] Verify that public identity, Talks, reputation, and links remain unchanged after every custody
      migration. Set/change preserve the SEA public key byte-for-byte in real-browser coverage;
      removal now preserves it through a password-free reload. The broader Talks/reputation/links
      application-state matrix remains.

- [ ] Later replace the browser v1 password-removal target with a reviewed password-free v3 using
      a non-extractable WebCrypto key where reliable and OS Keychain/Keystore custody in native
      shells. Preserve the same warning semantics, identity, and transactional rollback guarantees.
      Browser rollout completed 2026-09-18: the v3 envelope, non-extractable IndexedDB key store,
      CAS guards, transactional copy/verify/delete coordinator, production startup/password-removal
      wiring, erase/reset integration, safe v1 fallback, and real Chromium/WebKit/Firefox
      process-restart proof are implemented and documented in
      `docs/security/password-free-identity-custody-v3.md`. Native providers, physical native
      validation, and external review remain open.

**Done when:** fresh installs still open without a password; protected installs require the correct
password after a defined lock boundary; no reset mechanism exists; and setting/changing/removing a
password preserves the SEA public key byte-for-byte.

##### WP3 — Complete real multi-device linking

**Outcome:** two installations produce mutually verified signed links through the Settings GUI.

Likely implementation ownership:

- `src/shared/identity-linking.ts` — canonical payloads, state machine, verification.
- `src/web/services/web-identity-link-service.ts` — real graph reads/writes and pending state.
- `src/web/app/app.ts` — service lifecycle wiring.
- Identity & devices UI — real QR, scan/enter, approval, pending, and error states.

- [x] Replace the placeholder QR block with a real encoded QR and add camera scanning where the
      platform permits.
- [x] Wire the existing service into the application; remove mock/local-success behavior.
- [x] Require explicit confirmation on both devices and verify both signatures.
- [x] Store pending operations with expiry and single-use replay protection.
- [x] Handle offline, cancellation, expiry, duplicate, self-link, replay, malformed signature, and
      unsupported schema cases.
- [x] Populate device rows from verified state, not an unauthenticated local display list alone.
- [x] Keep passwords, device secrets, SEA private keys, and decrypted private data out of the pairing
      payload.
- [x] State explicitly whether linking authorizes encrypted data transfer; default to **no** until a
      separate consent step succeeds.

**Done when:** two real installations link only after both approvals; either can independently
verify the relationship; a third party cannot forge it; and no private key moves between devices.

##### WP4 — Removal, lost-device response, and convergence

**Outcome:** removing a link has defined local and network effects, including offline behavior.

- [x] Publish and verify signed unlink/revocation events.
- [x] Deny new link trust immediately after local removal; no sync authorization exists yet to
      consume the link.
- [x] Represent pending, graph-acknowledged (`Removed`), conflicted, and invalid revocation states.
- [x] Converge correctly when the remote device was offline and later returns.
- [x] Preserve pre-revocation signed history by publishing revocation at a separate graph root.
- [x] Keep the historical-link privacy warning in the confirmation flow.
- [x] Test device sale: revoke old link, erase old installation, create unrelated new keys.
- [x] Test lost device: surviving device revokes, lost device stays offline, then later reconnects.

**Done when:** the UI never claims that another device was erased; all peers reject future uses that
the approved v1 semantics say are revoked; and valid historical content remains verifiable.

<a id="feature-wp5"></a>
##### WP5 — Encrypted migration and continuous two-device sync

**Outcome:** Alice can migrate all supported locally available history to a new phone or keep two
linked phones synchronized without moving private identity keys or passwords.

Likely implementation ownership:

- New shared sync-manifest and convergence module — canonical records, hashes, checkpoints,
  tombstones, and conflict rules.
- New web sync service — encrypted snapshot/delta transfer, resume, acknowledgement, and key
  rotation.
- Identity & devices UI — consent, category selection, progress, status, conflicts, and stop-sync.
- Existing encrypted handoff/archive work — reuse only after its portability and integrity are
  verified; do not assume the current custody export is cross-device recovery.

- [x] Inventory every supported data category and define whether it is immutable-union,
      mutable-versioned, tombstoned, or device-local.
- [x] Build a versioned export manifest over all locally available selected records.
- [x] Encrypt snapshot and delta payloads specifically for the receiving device.
- [x] Verify sender, receiver, record signatures, per-item hashes, category counts, and final
      manifest before acknowledging success.
- [x] Re-encrypt imported private data under the receiving device's local custody.
- [x] Preserve author identity and provenance; never rewrite history as newly authored.
- [x] Resume safely after app termination, route failure, low battery, or insufficient storage.
- [x] Make repeated imports idempotent and prevent duplicate Talks/messages/attachments.
- [x] After the initial snapshot, exchange ordered deltas until both checkpoints agree.
- [x] Queue offline changes locally and synchronize when both authenticated devices become
      reachable; do not require plaintext or durable private storage on a relay.
- [x] Add deterministic merge behavior and a user conflict screen for ambiguous concurrent edits.
- [ ] Rotate sync authorization/key material after stop-sync, unlink, or device revocation.
- [ ] Keep already received data on each phone unless its local user explicitly deletes it; never
      promise remote deletion.
- [ ] Gate old-phone erase/revocation behind a successful, verified migration acknowledgement.

**Done when:** a replacement phone contains every supported item present on the old phone at the
final checkpoint; two retained phones converge after offline and concurrent changes; passwords and
private keys never cross; and missing/pruned source data is reported rather than silently omitted.

<a id="feature-wp6"></a>
##### WP6 — Separate device and session keys

**Outcome:** transport authentication no longer reuses the SEA identity key.

- [ ] Select the supported transport and authenticated-handshake boundary after the existing
      libp2p/Noise investigation.
- [ ] Generate one non-exported device key per installation.
- [ ] Define SEA-signed device/transport binding records and proof-of-possession requirements.
- [ ] Use ephemeral forward-secret session keys from an established protocol.
- [ ] Bind discovery results to authenticated sessions; never authenticate from advertisements.
- [ ] Migrate without changing visible SEA authorship or link semantics.

**Done when:** a connection proves control of the device key and a valid SEA binding, application
content still verifies under the documented SEA identity rules, and session keys are ephemeral.

<a id="feature-wp7"></a>
##### WP7 — Official Android/iOS application authentication

**Outcome:** official mobile releases can present a fresh, device-bound credential that community
forks cannot forge, without making the official verifier an identity or data server.

Likely implementation ownership:

- Android native shell — Play Integrity request and optional hardware key-attestation adapter.
- iOS native shell — App Attest key lifecycle, attestation, and assertion adapter.
- Narrow verifier service — platform validation, anti-replay state, credential signing, expiry, and
  key rotation.
- Shared protocol — `OfficialBuildCredential` verification and device-key proof binding.
- Settings UI — application-authenticity details and build-trust policy.

- [ ] Provision and securely record official Android package/signing identities and Apple Team/App
      IDs outside the public repository.
- [ ] Publish a signed official-build registry and release manifest with supported key rotation.
- [ ] Implement Play Integrity Standard requests with canonical `requestHash` content binding.
- [ ] Validate Android request details, freshness, `PLAY_RECOGNIZED`, package, version policy, and
      official app-signing certificate digest at the verifier.
- [ ] If direct Android distribution is supported, implement and validate the approved alternative
      hardware-backed evidence tier; otherwise label it honestly as attestation unavailable.
- [ ] Implement App Attest per-installation keys, one-time server challenges, attestation-object
      verification, assertions, and counters.
- [ ] Validate Apple RP ID from the approved Team/App ID prefix and bundle ID, plus the configured
      production/development environment.
- [ ] Issue short-lived credentials bound to the IinPublic device public key and require fresh
      proof-of-possession when presented.
- [ ] Add verifier signing-key rotation/revocation and credential expiry handling.
- [ ] Minimize verifier storage and exclude all user content, SEA private material, passwords, and
      sync archives.
- [ ] Add graceful unsupported/offline/service-unavailable states without blocking baseline P2P.
- [ ] Add separate official, official-beta, community, development, and unverified GUI states.
- [ ] Add optional sensitive-operation policy without changing social credit or ordinary SEA
      signature validity.

**Done when:** an official Android/iOS installation can prove a fresh platform-verified credential
bound to its device key; a fork with copied source/package text cannot produce that credential; a
copied credential fails device proof; and compatible community clients still participate under the
user's configured policy.

<a id="feature-wp8"></a>
##### WP8 — Optional IinPublic.com authentication (Modes 1–2)

**Outcome:** users may opt into passkey-backed service authentication and TechSupport guidance while
the server remains incapable of replacing an identity controller. Local-only users are unaffected.

- [ ] Implement Mode 1 device challenges as an extension of the software-attestation verifier.
- [ ] Add opaque enrollments, WebAuthn/passkey registration and authentication using a reviewed
      server library.
- [ ] Require fresh, single-use server challenges and device signatures for enrollment changes.
- [ ] Add signed enrollment receipts, authenticator management, audit export, and service deletion.
- [ ] Keep Mode 2 authentication incapable of replacing an identity controller.
- [ ] Add TechSupport **Identity access help** that diagnoses available factors and explains outcomes
      without exposing recovery secrets in support chat or approving controller replacement.
- [ ] Test service outage, DM-key compromise, replay, factor removal, passkey loss, verifier-key
      rotation, and enrollment deletion.
- [ ] Complete security and privacy review before production enrollment.

**Done when:** the server can authenticate enrolled passkeys and device keys without learning local
passwords/private keys; it has no controller-replacement authority; TechSupport accurately reports
whether recovery is possible; and disabling or losing the service does not stop local/P2P use.

<a id="feature-wp9"></a>
##### WP9 — Identity continuity and later lifecycle work

Only after WP0–WP8 are stable:

- [ ] Design social-key replacement and rotation.
- [ ] Implement explicit recovery capabilities so an authorized surviving device may revoke a lost
      original phone and, when policy permits, continue the original identity through a signed
      controller chain.
- [ ] Decide whether a single authorized device is sufficient or a threshold/offline recovery key
      is required.
- [ ] Display recovery capability separately from ordinary link and sync status.
- [ ] Design multi-device group governance and transitive membership, if wanted.
- [ ] Design independent personas on one installation.
- [ ] Design portable offline backup/recovery as a separate threat-modelled feature.
- [ ] Evaluate trusted-device, trusted-contact, or threshold recovery separately;
      none is implied by the password feature.
- [ ] Design merge, unmerge, transfer, and retirement.
- [ ] Complete metadata-correlation and app-attestation reviews.

<a id="feature-wp10"></a>
##### WP10 — Optional server-assisted continuity and TechSupport recovery (Mode 3)

Only after WP0–WP9 are stable and externally reviewed:

- [ ] Implement signed server-recovery delegation/revocation events accepted only for identities
      that enrolled them before loss.
- [ ] Keep the recovery authority narrower than ordinary identity control and unusable without a
      valid recovery request satisfying policy.
- [ ] Require the approved two-factor or surviving-device policy, cooling period, notifications,
      cancellation, throttling, and old-device revocation.
- [ ] Add a separate HSM/KMS-backed recovery signing role with rotation and emergency revocation.
- [ ] Add scoped, phishing-resistant TechSupport operator authentication and two-person approval.
- [ ] Make every support-visible recovery decision carry a separate auth-service signature and
      signed audit receipt.
- [ ] Deny continuity when no enrolled policy can be satisfied; offer new-identity setup without an
      authoritative same-person claim.
- [ ] Test operator compromise, TechSupport DM/announcement-key compromise, replay, fraudulent
      recovery cancellation, notification failure, transparency-log failure, server-key rotation,
      and recovery-authority revocation.
- [ ] Complete external security, privacy/legal, and operational reviews before enabling Mode 3.

**Done when:** recovery works only for a pre-delegated identity satisfying its enrolled policy;
TechSupport cannot bypass or unilaterally satisfy that policy; every action is delayed/notified and
auditable; and compromise of ordinary TechSupport messaging cannot take over an identity.

#### E. Required Acceptance Matrix

##### Password-free baseline

- [ ] First run creates an identity without asking for a password.
- [ ] Restart/reload continues normally without password UI.
- [ ] Settings states clearly that no identity password is set.
- [ ] Network requests and persisted graph records contain no password fields.

##### Password protection

- [x] Set-password warning and acknowledgement are mandatory.
- [x] Correct password unlocks; incorrect password does not.
- [x] Restart at the defined lock boundary requires the password.
- [x] Change and remove require the current password.
- [x] Interrupted set/change/remove leaves one valid recoverable local custody record.
- [x] SEA public identity is unchanged across all successful operations.
- [ ] Logs, telemetry, DOM, clipboard, crash reports, and network captures contain no password or
      private key.
- [x] Forgotten-password help never implies that IinPublic support can reset it.
- [ ] Erase-and-start-over produces a different identity and does not claim recovery.

##### Linking

- [x] Real QR and manual code represent the same short-lived payload.
- [x] Invalid, expired, replayed, self, and reused codes fail safely.
- [x] Both devices show the other fingerprint and explicitly approve.
- [x] One-sided or forged attestations never display as `Linked`.
- [ ] Linking works whether either device has a local password or neither does.
- [x] A device password never crosses the link.
- [x] Linking alone does not copy private data.
- [x] The privacy warning appears before signed public correlation.

##### Migration and two-device synchronization

- [ ] Link-only, one-time migration, and continuous sync are separate explicit choices.
- [ ] Both devices approve the selected data categories.
- [ ] Initial migration includes every supported item present on the source at its snapshot and
      final-delta checkpoints.
- [ ] Imported records preserve stable IDs, original author keys, signatures, timestamps, and
      provenance.
- [ ] Messages, Talks, attachments, and other immutable records deduplicate correctly on retry.
- [ ] Mutable concurrent edits either converge deterministically or appear for user resolution;
      neither version is silently discarded.
- [ ] Deletes/tombstones converge according to the approved retention policy.
- [ ] Sync resumes after either phone is offline, restarted, or disconnected mid-transfer.
- [ ] A verified manifest and per-category counts/hashes gate the `Complete` state.
- [ ] The receiving phone reports source data that is unavailable/pruned instead of claiming a
      complete migration.
- [ ] Passwords, password-derived keys, SEA/device private keys, custody secrets, OS permissions,
      caches, and diagnostics never transfer.
- [ ] Stop-sync, unlink, and revocation prevent future synchronization and rotate authorization/key
      material without claiming to delete already received data remotely.
- [ ] Old-phone erase remains a separate deliberate action after migration verification.

##### Removal and lifecycle

- [ ] Either directly linked identity can end its direct link.
- [ ] Offline revocation converges on reconnect.
- [ ] Revoked links cannot authorize new actions covered by the v1 contract.
- [ ] Historical signatures remain verifiable.
- [ ] Removing a link does not pretend to wipe the remote device.
- [ ] Erasing the current device removes local custody and creates a new identity on restart.
- [ ] Reusing a sold device creates keys unrelated to the prior owner.
- [ ] In the current link-only model, losing the original phone correctly reports its SEA identity
      as read-only rather than pretending the linked phone controls it.
- [ ] In the future delegated model, a previously recovery-authorized surviving phone can revoke
      the lost original phone and authorize a replacement through a verifiable signed chain.
- [ ] A surviving phone exposes only data received through its last successful sync; it does not
      claim to reconstruct unsynchronized history.

##### Official application authentication

- [ ] Official Android production credentials require a matching fresh request binding,
      `PLAY_RECOGNIZED`, approved package/version policy, and approved app-signing certificate
      digest.
- [ ] Android upload/debug/community signing certificates never satisfy the official production
      policy.
- [ ] The direct-install Android channel, if supported, satisfies its separately documented
      hardware-backed evidence policy and cannot be confused with Google Play verification.
- [ ] Official iOS credentials require a valid App Attest chain, nonce/challenge binding, approved
      Team/App ID plus bundle ID, expected environment, and valid assertion counter.
- [ ] Replayed, expired, wrong-package, wrong-bundle, wrong-signing-key, wrong-device-key, and copied
      credentials fail closed.
- [ ] Reinstall/device migration creates new platform-attestation state without replacing the SEA
      social identity or silently inheriting an old credential.
- [ ] Service outage or unsupported hardware displays `attestation unavailable` and preserves
      baseline open-protocol operation.
- [ ] A community build can identify its own publisher but cannot display a peer-verifiable official
      IinPublic credential.
- [ ] The peer GUI never presents software authenticity as proof of the human, content, reputation,
      or device safety.
- [ ] Verifier logs/storage contain no passwords, SEA private keys, conversations, contacts, Talks,
      profiles, or synchronization archives.

##### Optional IinPublic.com authentication and TechSupport recovery

- [ ] Local-only is the default; first run and ordinary use never require an IinPublic.com account.
- [ ] Mode 1, Mode 2, and Mode 3 require separate explicit consent and display their authority.
- [ ] WebAuthn registration/authentication validates RP ID/origin, fresh server challenge,
      signature, user-verification policy, and replay state.
- [ ] The server stores credential public keys/IDs but never receives the authenticator private key.
- [ ] Enabling Mode 2 alone gives the server no authority to replace the social controller.
- [ ] Mode 3 controller replacement is accepted only when the original identity signed a prior
      server-recovery delegation and the enrolled recovery policy succeeds.
- [ ] A surviving authorized device can approve/cancel recovery and receives notifications.
- [ ] Recovery events notify every enrolled device/address and produce signed audit receipts.
- [ ] Cooling periods, attempt throttles, one-time recovery-code rotation, and factor-change alerts
      are enforced.
- [ ] TechSupport DM, announcement, or ordinary operator keys cannot sign recovery authorization.
- [ ] Compromise of the TechSupport support channel alone cannot take over an identity.
- [ ] TechSupport never asks for passwords, private keys, seeds, or custody packages in chat.
- [ ] A claimant with no surviving/enrolled factor is denied original-identity continuity regardless
      of operator opinion.
- [ ] Auth-service outage blocks only optional service actions and never ordinary SEA/P2P use.
- [ ] Revoking server authority from an authorized device prevents future server recovery after the
      revocation converges.
- [ ] Enrollment deletion removes optional private records subject to disclosed security/audit
      retention without claiming to erase public signed events.

##### Platforms and accessibility

- [ ] Browser, desktop, Android, and iOS-capable shells follow the same semantics.
- [ ] Keyboard-only and screen-reader flows cover password, QR fallback, approval, and destructive
      confirmations.
- [ ] All new copy is localized at least wherever the current Settings UI is localized.
- [ ] Small screens never hide expiry, warning, cancel, or destructive-action text.

#### F. Core Design Rules

1. **SEA key = pseudonymous application/social identity under the approved v1 contract.**
2. **A linked set is a signed relationship, not proof of a physical person.**
3. **Device key = one installation/device after WP5.**
4. **Session key = one secure communication context.**
5. **No password is required to use IinPublic.**
6. **An optional password protects only this installation and cannot be reset by IinPublic.**
7. **Private keys stay on the device that generated them unless a separate, explicitly approved
   recovery design says otherwise.**
8. **Public keys are related only through verified signed events.**
9. **Discovery is not authentication.**
10. **Different pseudonyms remain unlinkable unless the user explicitly links them.**
11. **Unlinking changes future authorization; it cannot erase historical disclosure.**
12. **Linking, data synchronization, and identity-recovery authority require separate consent and
    can be revoked independently.**
13. **Synchronized history preserves its original authorship and provenance.**
14. **Official-build authentication proves publisher/build status, not human identity or content
    trustworthiness.**
15. **Community builds remain distinguishable and interoperable under the user's trust policy.**
16. **IinPublic.com authentication and recovery are optional, pre-enrolled authorities—not a reset
    for local passwords or missing private keys.**
17. **TechSupport can guide and audit recovery but cannot replace enrolled cryptographic proof.**
18. **Use established cryptographic protocols and reviewed primitives rather than inventing custom
    cryptography.**

The staged target remains:

```text
SEA identity key
      |
      | signs application content and approved identity events
      v
social/pseudonymous identity
      |
      | authorizes a future per-installation binding
      v
device key
      |
      | authenticates an established transport
      v
ephemeral session keys
```

The Settings UI can ship before the final key hierarchy, but its language and state model must not
promise capabilities—single-human proof, password reset, portable recovery, remote wipe, merged
identity, or transitive device trust—that the protocol does not yet provide.

### Draft onboarding and business ideas — retained plan

Last updated: 2026-10-22.

These were **drafts** requested by the product owner. On 2026-12-06 the owner promoted the first
ten feature-list items, including DRAFT-OPEN-82 and DRAFT-OPEN-84, and authorized the minimum
coupon flow needed for DRAFT-OPEN-84. The broader DRAFT-OPEN-83 coupon proposal remains separate.

Scope in this file:

1. Zero-typing onboarding for average/new users.
2. Canonical **intent tag-pairs** (`buy/sell` style).
3. Small-business nearby e-coupons.
4. Follow-up review/survey Talks from customers.

---

#### Draft execution queue (proposed)

<a id="feature-draft-open-82"></a>
- [ ] **DRAFT-OPEN-82 — Zero-typing onboarding with canonical buy/sell tag-pairs.**
  New users should not need to write or edit anything at first launch.
  The app should start with tap-only choices that immediately produce useful matches and talks.
  **Started 2026-12-07:** The shared intent catalog defines 20 stable domain IDs with English and
  Chinese labels, plus a versioned, strictly validated buy/sell selection shape. This is a model
  foundation only: it is not yet stored, transmitted or connected to onboarding or matching.
  - [ ] **G1 — Canonical intent pair model (`BUY` / `SELL`).**
    - Add a shared schema for intent tag-pairs:
      - `intent`: `buy | sell`
      - `domainTag`: canonical tag id (e.g. `coffee_deals`)
      - optional `scope`: `nearby | place`
    - Keep storage and wire format stable and versioned.
    - Preserve compatibility with existing tag/flow/survey talk types.
  - [ ] **G2 — New-user tap-only onboarding.**
    - First-run onboarding presents curated chips only (no text input required).
    - Require selecting at least one `BUY` or `SELL` intent-pair.
    - Auto-save selected starter intent-pairs into user profile/preferences.
    - Offer “skip advanced setup” and return later from Settings.
  - [ ] **G3 — Auto-generated starter Talks from selected intent-pairs.**
    - Create starter Talks automatically from onboarding selections.
    - Use short, standardized prompts so users can answer in one tap.
    - Delay advanced Talk editing until after first successful interaction.
  - [ ] **G4 — Starter catalog (v1 curated list, 20 domains).**
    The launch set should include:
    1) Coffee/Tea deals 2) Lunch specials 3) Bakery/Desserts 4) Haircut/Salon
    5) Nail service 6) Massage/Wellness 7) Fitness class passes 8) Personal training
    9) Language tutoring 10) Math/Science tutoring 11) Device repair
    12) Home cleaning 13) Pet grooming 14) Dog walking/Pet sitting
    15) Event photography 16) Local rides 17) Used books 18) Used electronics
    19) Baby/Kids items 20) Furniture buy/sell
  - [ ] **G5 — Friend-growth prompt after first value moment.**
    - After first match/reply, show a one-tap invite CTA.
    - Message focus: “more relevant nearby matches when friends join.”
    - Add per-user invite cooldown and dismissal memory to avoid spammy UX.
  - [ ] **G6 — Qualification gate.**
    - Deterministic onboarding tests for tap-only path and persistence.
    - Stage1/Stage2 E2E journeys: first-run user reaches first reply without typing.
    - Metrics instrumentation: onboarding completion, first reply time, first match rate.

<a id="feature-draft-open-83"></a>
- [ ] **DRAFT-OPEN-83 — Nearby small-business e-coupons with abuse controls.**
  Allow verified local businesses to send controlled, relevant coupons to nearby users who opted into
  matching `BUY` intent domains.
  - [ ] **G1 — Business profile + eligibility.**
    - Add business account mode/profile metadata.
    - Define eligibility policy (verification tier, trust thresholds, block thresholds).
    - Keep sends disabled until eligibility is satisfied.
  - [ ] **G2 — Coupon payload and delivery policy.**
    - Standard payload: title, offer text, expiry, radius, tag domain, redemption hint.
    - Enforce strict caps (daily sends, per-user frequency, expiry max duration).
    - Deliver only to matching `BUY` users in scope.
  - [ ] **G3 — User controls and anti-spam guarantees.**
    - One-tap mute/hide for a business or domain.
    - Cooldown when user repeatedly ignores sender/domain.
    - Transparent reason on card: “You received this because BUY:<domain> is enabled.”
  - [ ] **G4 — Coupon lifecycle instrumentation.**
    - Track sent, delivered, opened, ignored, redeemed/claimed (if claim exists).
    - Add privacy-preserving aggregate stats for business and system quality.
  - [ ] **G5 — Qualification gate.**
    - Deterministic route/filter tests for domain and radius.
    - E2E tests for cap enforcement, mute/hide behavior, and non-recipient guarantees.
    - Abuse simulation tests (oversend attempts, duplicate sends, blocked business).

<a id="feature-draft-open-84"></a>
- [ ] **DRAFT-OPEN-84 — Post-coupon review/survey Talks.**
  Convert buyer outcomes into structured feedback Talks without long-form typing burden.
  **Owner direction 2026-12-06:** build the minimum coupon flow required for this feature, even
  though the broader coupon proposal (DRAFT-OPEN-83) remains later in the list; do not mark it complete.
  **Started 2026-12-07:** An editable English/Chinese Offer Feedback survey starter asks about value,
  quality and recommendation, each with a skip option. It opens Broadcast Off and uses the existing
  starter manual-answer default. It is a standalone draft: no coupon event triggers it and it does
  not establish a purchase, redemption, completion-time target or business analytics. Catalog and
  picker unit tests (21), type checking, lint and the Chromium picker journey passed. The coupon
  flow, review, cadence, analytics and end-to-end acceptance below remain open.
  - [ ] **G1 — Review Talk template (short form).**
    - Add 1–5 rating + quick sentiment chips + optional short note.
    - Default to one-tap completion; note field remains optional.
  - [ ] **G2 — Survey Talk template (2–3 questions max).**
    - Include standard outcomes (value, quality, recommend intent).
    - Keep completion under ~20 seconds target for average users.
  - [ ] **G3 — Trigger policy and cadence.**
    - Trigger review/survey only when coupon interaction qualifies.
    - Respect cooldown and suppression after repeated skips.
  - [ ] **G4 — Business analytics summary.**
    - Aggregate ratings and survey outcomes per domain/offer window.
    - No raw private identity exposure in business-facing summaries.
  - [ ] **G5 — Qualification gate.**
    - Unit tests for trigger/cooldown logic.
    - E2E path: receive coupon → interact → get review/survey → submit in one-tap flow.

---

#### Product/UX guardrails for this draft

- Keep first-run onboarding **zero typing** by default.
- Treat intent tag-pairs as first-class (`BUY`/`SELL`) rather than generic co-interest tags.
- Never require advanced Talk editor before first successful interaction.
- Prioritize anti-spam controls and user muting before broad coupon rollout.
- Keep all new flows compatible with existing Nearby/Place and Talk delivery semantics.

---

#### Open design questions before promotion into main TODO

- [ ] Should business mode require a separate profile type or just verified metadata on a normal user?
- [ ] What minimum verification is required before the first coupon send?
- [ ] Should coupon sends be limited to Places only, Nearby only, or both at launch?
- [ ] Should redemption be in-app only, or allow external/offline redemption proof?
- [ ] How should invite incentives work without distorting trust/reputation signals?

---

#### Promotion rule

Do not merge this file into `docs/TODO.md` until:

1. The product owner confirms this scope and ordering.
2. Existing active release blockers are not jeopardized.
3. Abuse/rate-limit policy is accepted before enabling broad business sends.

<a id="feature-crowd-reach"></a>
### Automatic reach in large crowds — retained plan

**Status:** Deferred. This is a proposal for later, not current behavior or an approved implementation design.

#### Goal

Allow a user who chooses to do so to reach more eligible people automatically in a large crowd, such as a 10,000-person arena, while preserving Talk audience and privacy settings and keeping per-device work bounded.

Today a Nearby group defaults to at most 498 people. In a pageable crowded area or Place, the user can select **Meet new people** to move to another group; active Talks are then offered to eligible people in that group. Moving between groups is not currently automatic. See [peer concurrency analysis](design/peer-concurrency-analysis.md) and [Nearby design](design/nearby-and-place-chatrooms.md).

#### Decisions and implementation work

- [ ] Define an explicit opt-in for automatic rotation, including when it starts and stops, what audience it covers, and how users can review or cancel it.
- [ ] Define group-rotation conditions, fairness, time and resource budgets, behavior when people enter or leave, and when an incomplete or unreachable group is revisited.
- [ ] Preserve per-Talk audience and privacy rules. Explain that automatic rotation can expose active Talks to more people than the current group.
- [ ] Retain the journal and existing per-peer event and sync structures. Define durable progress, idempotency, retries, and recovery without requiring disk persistence to block delivery unnecessarily.
- [ ] Reuse bounded adaptive delivery concurrency and receiver admission limits; specify backoff, pacing, battery and network constraints, and foreground/background behavior.
- [ ] Provide meaningful progress and failure information, distinguishing discovered, attempted, acknowledged, pending, and unreachable recipients without promising complete coverage.
- [ ] Evaluate privacy-preserving relay-assisted distribution or an opt-in venue feed for larger audiences. Assess access control, consent, abuse resistance, confidentiality, resource costs, and how acknowledgments and the journal remain authoritative.
- [ ] Model and load-test discovery and delivery under crowd churn and many simultaneous senders, then validate practical capacity on real Android devices. Record latency, coverage, battery, CPU, memory, bandwidth, and failure recovery; do not infer production capacity from code limits alone.
- [ ] Decide whether and when to implement based on user benefit, test results, and the cost of the chosen distribution model.

#### Scaling constraint

Rotating groups allows one user to attempt more recipients without connecting to everyone simultaneously. If every attendee sends to every other attendee, however, the total number of directed deliveries grows approximately with the square of the crowd size. Automatic rotation alone does not solve that venue-wide load or guarantee delivery to everyone.

<a id="feature-open-128"></a>
### OPEN-128 — Statistics and aggregation design review

**Open for design review, 2026-12-14.** Baseline is 1.0.378. Design for one user's device with
hundreds of authored and received Talks and hundreds of peer identities, including repeated encounters
and late replies. The review should settle which results are useful, what they count, and how the
device can calculate them without scanning the full exchange history when a screen opens. Reuse
[OPEN-123](#feature-open-123) and the existing Match Collection review under [OPEN-81](#feature-open-81).

#### What already works

- **Talk results.** Per-Talk response and match counts cover Tag, Flow, Survey and Route. The local
  statistics code also has answer distributions, time buckets and survey filters. It currently
  derives summaries from the UI's exchange view. The current Statistics page counts local replies
  and tags from the device's graph. [Aggregation
  code](../src/shared/talk-stats.ts) · [Dashboard data sources](../src/web/ui/local-statistics.ts)
- **People and recent answers.** OPEN-123 ships the last locally known interaction in Contacts,
  distinct known responders and latest observed reply on outgoing Talks, and recent current answers
  in Me. The recent-answer Gun index supports paged reads and backfill. Other Me and statistics
  paths still use broader history reads. Local tag statistics already count distinct liking
  identities and rank shared interests. [Recent-answer index](../src/core/device-graph/recent-answer-index.ts)
  · [Tag statistics](../src/core/tag-stats.ts)
- **Match Collections.** An outing can track people reached, replies and pending exchanges, and
  rank people against selected Talks and must-have questions. The deterministic 498-person model
  covers storage and ranking. The 1.0.378 browser run passed four-type statistics and the late-reply
  collection journey. Eight focused suites passed 51 tests on Dec 14. These checks cover individual
  paths. The combined hundreds-of-Talks and hundreds-of-peers workload still needs qualification.
  [Scale model](../src/test/unit/match-collection-scale.test.ts) · [Four-type journey](../tests/e2e/staged/stage2-two-user/41-stats-aggregation-four-types.md)
  · [Late-reply journey](../tests/e2e/staged/stage2-two-user/98-match-collection-reached-and-late.md)
- **Multi-select counting fixed.** The survey dialog counts each response once per question and
  once per selected option. Option percentages use the number of responses that answered the
  question. The regression tests cover a duplicate selection and one skipped question. Two answers
  in three responses now show 66.7% completion and one skip.
  [Summary calculation](../src/shared/talk-stats.ts#L259) · [Regression test](../src/test/unit/talk-stats.test.ts)

<a id="open-128-enough"></a>
#### Do we record enough, and combine it well? (owner, 2026-12-23)

First reading of the code (1.0.412): much is recorded and little is combined. An event holds when, with whom, where (an approximate area),
the Talk version, the answers given, and whether the chatbot or I gave them; messages, encounters and Place visits are events too. The
screens mostly show totals: people, Talks, matches, tag likes and rank.

- [ ] Write the useful questions first, and check each one: recorded? combined? shown, and where? Start with these:

  | Question | Recorded | Shown today |
  |---|---|---|
  | What is new since I last looked? | Times of all events; when I last looked: to check | No |
  | Whom do I keep meeting, and where? | Encounters and Place visits | Partly, as places and counts |
  | What do we have in common, by subject? | Tag likes, no subjects | A count and a percentage |
  | Which of my Talks works, when and where? | Answers with time and area | Answers and matches per Talk, answers per day |
  | What does my chatbot do for me? | Chatbot or manual, per answer | 🤖 on single rows |
  | Did my tastes change? | Every changed answer is a new event | Only the latest answer |

- [ ] Record something new only when a question needs it and nothing recorded answers it.
- [ ] Each answer gets one place to live: the status line ([UI-15](TODO.md#3-gui-and-layout)), the page of the person, Talk or tag, or Statistics. Not
  a new number on every row.
- [ ] All of it stays on the device, worked out by Node.

#### Proposed collection and presentation

| View | What to present | What to count |
|---|---|---|
| **My Talks** | A sortable results list with known reach, distinct respondents, latest reply, and match counts where applicable. Open a Talk for its revision history and underlying replies. | Count each peer once at the displayed scope. Separate offers, confirmed receipt where the protocol supplies evidence, replies, and delivery still pending. Show `answered / confirmed reached` only if both values use the same known cohort. |
| **Answers and trends** | Show counts and horizontal bars by answer, then a daily or weekly chart for a stated period. Start with 7-day and 30-day filters. Display sample size and scope alongside each result. | Use the latest authorized response for current choices. Show answer edits in an explicitly labeled activity view. Compare only compatible questions and revisions. For Route questions, show reached, answered and skipped when known. For multi-select, each option's denominator is the number of respondents who answered the question. |
| **People and Match Collections** | Show last interaction, matching Talks, unanswered or pending exchanges, and a shortlist with reasons and links to the underlying Talks. Keep the user's ranking criteria visible. | Count interaction events separately from distinct peer identities and Talk–peer pairs. Use current app identities and authorized links for identity resolution. Group by outing when selected, including late replies to its original offers. |
| **Me** | Keep a private, paginated list of current answers and their Talk context, with manual or automatic mode where recorded. | Treat an edit as replacement in the current view and a separate event in retained history. Use the local answer time. |

For one Talk revision with all replies scored, a summary could read **120 confirmed recipients ·
36 answered (30%) · 9 matches (25% of replies)**. When delivery evidence is incomplete, show the known counts
and omit the reply rate. Across Talks or days, calculate distinct people from the union for the
selected scope. Adding per-Talk or daily person counts measures participations, which should have
its own label. Keep new replies, edited replies and new recipients distinguishable in time views.

#### List orders to validate

The first order in each row is the proposed default. Keep user pins and the current Place visible.
Keep the existing discovery eligibility and paging rules when ordering Nearby people for display.

| List | First | Second | Third |
|---|---|---|---|
| Chatrooms · Places | Nearest active | Busiest within the selected area, by current headcount | Recently visited by me |
| Chatrooms · Nearby people | Nearest by approximate distance | Most tags in common | Recently met by me |
| Contacts | Recent interaction with me | Most tags in common | Most distinct matched Talks in the last 30 days |
| Talks | Needs attention, with unanswered incoming Talks and new replies to mine | Latest reply received on my outgoing Talks | Most known respondents on my outgoing Talks |
| Me | Newest current answers | Most distinct Talks answered by my chatbot using the answer in the last 30 days | Most recently changed answers, with earlier choices in history |

- [x] Use the existing private author outcome records for the first My Talks orders, the row and the Results overview. The two orders apply within the outgoing section, even when incoming Talks are visible. Show incomplete or unknown receipt times and label the breakdown when the retained reply details cover a different number of replies.
  Opening Results outside the list filter reads that Talk's outcome index. The [four-type journey](../tests/e2e/staged/stage2-two-user/41-stats-aggregation-four-types.md) checks both entry points.
- [x] Add Needs attention. Unanswered incoming Talks come first in their section. Outgoing Talks with new replies come first in theirs. Opening a Talk's Results counts its replies as seen (owner, 2027-01-01: no button for it); the device keeps a private marker by identity and Talk. A late reply uses its local receipt time, and reply identities distinguish arrivals in the same millisecond.
- [x] Add Place visit and Nearby encounter orders. Place visit order uses the retained visit by Place ID and shows live presence separately. Busiest uses current headcount within 3 km of the public Nearby point. Nearby sorts the current eligible group using retained encounters or shared tags.
- [x] Finish the Contacts and Me orders. Contacts count distinct matched Talks per person from the last 30 days of local exchanges. Me counts distinct Talks that used the current answer by chatbot in the past 30 days. Recent changes follow up to 16 retained predecessor answers to the same Talk revision and question context. The counts link to the relevant Talks.
- [x] Align Results, its drill-downs and the dashboard using the current author-side reply for each respondent. Details require a matching peer, response ID and response version. Results divides the matching details by Talk revision and reports missing coverage. The dashboard combines verified detail across Talks. Surveys keep anonymous navigation, and masked exports suppress small counts. A completed Flow path or a contradictory Route parent selection can establish that a branch was never reached. Other missing branch answers are listed as unanswered.

#### Proposed architecture and review checks

- [x] Record the metric contract for the shipped orders. The rows above identify the counted unit
  and source. Results counts the latest accepted reply per responder and Talk. Reply revisions form
  separate breakdowns, time filters use the recorded response date in the viewer's calendar, and
  review uses local receipt instants. An excluded branch reduces the completion denominator only
  with evidence from the retained reply. Missing identities, revision labels and receipt times
  remain visible as coverage gaps.
- [x] Show delivery coverage for the current revision in Results. Count each retained, eligible
  offer once and confirm it when the local peer log holds the verified acknowledgement for that
  offer's entry. Show a reply rate when the acknowledged offers cover the recorded cohort and every
  current-revision reply belongs to it. Older offers without positions, missing acknowledgements
  and unknown reply revisions leave the rate unavailable.
- [x] Wire the My Talks row to chart, filter, drill-down and export. Answer percentages use the
  number of respondents who answered that question. A multi-select reply can contribute one count
  to each option it chose. Branch completion excludes replies with evidence they could never
  reach that question. Time charts use recorded response dates, while reply ranking and review
  use author-observed receipts. Current results can include an explicitly labeled unknown revision.
- [ ] Specify private, rebuildable Gun projections and bounded queries under
  [REQ-GRAPH-54](specs/iinpublic-technical-specifications.md#318-indexes). Use eligible offers,
  arrivals or acknowledgements where available, versioned answers and existing outcomes as source
  facts. Reuse person, Talk and time access paths where they fit. In the shared device core, replace
  a response's prior contribution when it changes and make replay idempotent. Use stable cursors
  for detail, resumable rebuilds and separate incremental updates for interactive views. Android's
  embedded Node and the browser worker can serve the same query contract. Keep derived data local
  in Gun, without a second datastore or analytics collector. The UI should say when history is
  partial, backfill is running, or a denominator is unavailable. Review small-cohort disclosure
  before broadening sharing or export.
- [x] Qualify a **300-Talk, 500-peer** fixture on desktop. The reference test covers sparse and busy Talks, repeated peers, replay, stale edits, late replies, cleared replies, unknown receipt times, and reopening the outcome index. Separate tests cover a missing index write and rebuilding the most recent Place visit from retained events. The browser fixture checks the dashboard and the Results time filter through the local browser worker. Interactive reads request at most 50 Talk indexes at once, sample up to 200 receipt records, and continue in pages of up to 100.
  One desktop Chromium run displayed the dashboard in 80 ms, verified the details in 944 ms and applied the Results time filter in 6 ms. Browser storage estimates rose by about 0.6 MB during seeding. The in-memory reference run used 533 node reads for the busy Talk, 1,380 for all 300 Talks, and no writes while reading.
- [x] Extend desktop qualification to block, contact pruning and Talk retraction. A local block
  or contact prune excludes that person from Results and Statistics. A Talk retraction removes
  its live results even when the device retains details of past exchanges. Reply-detail retention
  can leave a verified reply without an available breakdown. Results and Statistics label that
  coverage gap. The phone-path answer deletion journey also passed through two embedded nodes.
- [ ] Qualify the statistics and offer coverage on the packaged Android app and agree on
  on-device performance budgets. Backfill older offer positions from retained pair logs where
  possible. The 500-peer desktop fixture checked 100 recipients per request in at most 134 node
  reads, with up to 16 receipt checks in flight and zero writes while reading.

The delivery read uses the private `sync/sent/<talkId>` version map for eligible offers, indexed
log positions under `ix/offer-position/<talkId>`, and locally verified acknowledgements under
`ix/ack/<peer>`. An acknowledgement must match the captured entry number and hash. The query
checks these sources on each page. A revision, decline or eligibility change invalidates an
in-flight cursor. Rates describe tracked offers for the current revision. An acknowledgement
proves that a peer applied the entry and does not indicate that a person opened the Talk. An
acknowledgement available only for a later log entry leaves the earlier offer unconfirmed in this
read path. Delivery evidence stays in the local graph.

The review is complete when the metric contract, first screen and source paths are agreed, the
scale baseline and current correctness gaps are recorded, and implementation work is split into
small follow-ups.

### Talk statistics and aggregation — retained plan

#### Product vision

IinPublic should enable efficient decentralized communication through chatbot automation. Structured Talks should provide reusable information for matching people and aggregating collective interests and answers, without requiring users to manually read every Talk or depend on a central analytics server.

#### Gun.js is the statistics store (owner direction, 2026-12-05)

Build these statistics from the existing Gun.js device graph and **save their persisted state in
Gun.js**. Reuse its people, Talk, answer and event records, and its existing indexes. Where a
figure needs additional persisted derived values or indexes, keep them in the appropriate private
Gun graph namespace and make them rebuildable from graph events and content (§31, REQ-GRAPH-02
and REQ-GRAPH-53). Maintain them when an eligible record changes, is retracted or deleted, and
deduplicate replays; they must survive a normal restart and be repairable without a second source
of truth. Avoid storing a second copy of a source fact just to render a statistic.

This applies to all three initial figures and later aggregation. Do not introduce a separate
database, a parallel analytics datastore or a central statistics service. A temporary in-memory
cache or view is permissible for speed, but it is disposable and cannot be the only persisted
copy of a required statistic. Persisted per-user figures, including those derived from private
answers, stay in the user's authorized local Gun graph; do not publish them to a hub or other
people merely because they are statistics. Sharing remains governed by the existing graph and
identity rules. Existing server-provided supplementary tag counters noted in the audit below are
current behavior, not the source of truth for this new work.

#### First release: three useful figures (owner priority, 2026-12-05)

Prioritize useful everyday answers over completing a general aggregation architecture. The order
below is a product hypothesis, not measured usage; check it with real users and adjust. Reuse
the existing graph and statistics views, keep the presentation simple, and implement no general
analytics framework merely as a prerequisite.

1. **Person — last interaction with me.** In Contacts show the last qualifying Talk, answer or
   message interaction with that person, such as “Answered your Talk · 2 hours ago,” and allow
   sorting by it. This is not the person's last online time; passive presence is not an interaction.
2. **Talk — people who answered and latest answer.** On a Talk I sent, show the number of distinct
   known responders and when the latest answer was received, such as “3 people answered · latest
   yesterday.” Count each responder once across duplicate deliveries and answer changes; label it as
   a local, known count, not everyone in the network. Keep the Talk's version policy explicit.
3. **Me — my most recent answers.** Show the latest current answers in time order, with the Talk,
   answer and when I answered, such as “Walking: weekends · Monday.” Keep private answers on my
   device; do not count an edit or synchronization replay as an additional current answer.

Use the event times already available where they actually represent these meanings; unknown times
remain unknown. Start with the current local data and a simple time display; advanced charts,
arbitrary date ranges, cross-Talk correlations, global rankings and a new aggregation platform are
later possibilities. These three figures are a product scope to build and validate, not a claim
that current bounded projections already meet the definitions. See [OPEN-123](#feature-open-123).

#### Existing implementation audit (2026-12-05)

This is a source-code audit, not a claim that every view or Android background case was tested.
Reuse these capabilities and verify their current behavior before adding another aggregation path.

- `src/core/tag-graph.ts` and `src/core/tag-stats.ts` already build a local person↔tag graph,
  rank tags by distinct people who like them, and rank people by shared liked tags and similarity.
  That is a **people who like a tag** metric, not the distinct-Talks-per-tag metric proposed below.
- `src/shared/talk-stats.ts` contains response summaries, answer distributions, day/week/month
  buckets, peer summaries, response-ranked Talks and cohort masking. `src/web/ui/local-statistics.ts`
  builds a dashboard from local exchanges and also tries to fetch supplementary broadcast-tag
  counters from server endpoints. The two data sources must not be presented as one complete,
  authoritative network-wide dataset; audit coverage and privacy before reuse.
- `src/core/device-graph/sync/graph-host.ts` provides `graph.personHistory`, `graph.talkPeople`
  and `graph.tabSnapshot`, with timestamps and bounded traversal. `graph.personHistory` reads at
  most 200 rows per request and at most 12 index buckets; the tab snapshot bounds person history
  to 50 entries. `graph.talkPeople` uses a sent-version index for some recipient relationships,
  so its `lastWhen` is not necessarily the time a person actually received or answered the Talk.
- `graph.answerHistory` and `src/web/ui/graph-answer-history.ts` provide the user's latest answer
  records. Verify the underlying event history and pagination before claiming a complete timeline
  of every earlier answer or edit. The Talks list already sorts parts of its views by interaction
  or incoming time; audit existing Contacts and Me controls before adding duplicate controls.
- Existing tests include `core-tag-stats.test.ts`, `tag-graph.test.ts`, `talk-stats.test.ts`,
  `local-statistics.test.ts`, `graph-answer-history.test.ts`, and the statistics dashboard and
  survey characterization tests. Actual background, large-history and cross-device coverage for
  the proposed views is still to be assessed.

#### People, Talks, answers and time (owner request, 2026-12-05)

The owner wants statistics on **a person**, **a Talk**, and **my own answers**, with time as a
dimension—for example the most recent person, Talk or answer. The defaults below are proposed
interpretations for product review, not an assertion that they are already implemented. Each view
must let the user see what was counted, which time field was used and the locally visible scope.

| View | Useful questions / proposed measures | Proposed meaning of “most recent” |
|---|---|---|
| Person | Who have I interacted with most recently? How many distinct Talks and answers did we exchange? Which interests do we share? | Latest **qualifying interaction with me** observed on this device; offer an explicit alternative for latest encounter. Do not label an observed interaction as the person's last online time. |
| Talk | Which of my or received Talks has the most responses, distinct responders, matches or recent activity? Which answers were chosen? | Separate sorts for last received, authored/edited and answered activity; label the selected event and distinguish a Talk from a revision. |
| My answers | What did I answer recently, manually or automatically? Which questions have I answered and later changed? | Latest answer event or latest current answer, selectable and explicitly labeled. An older revision/history event is not a separate current answer. |
| Time | What changed in a period? Compare counts or answer distributions across days/weeks/months. | Filter by an explicitly chosen event time and window; show timezone, scope and freshness. |

**First useful journey:** On Contacts, sort by **Most recent interaction** and open a person's
history; on Talks, sort by **Recently received** or **Recently answered** and open its response
breakdown; on Me, sort **My answers** by answer time and open the associated Talk. A compact
date-range control can offer all time, last 24 hours, 7 days, 30 days and custom dates. These are
design proposals; retain existing defaults until the owner approves any UI change. A Talk/person
with no valid qualifying timestamp appears as “Time unknown,” not as just now or 1970.

**Example:** Alice received Talk A on Monday, answered it on Tuesday and exchanged a message with
Bob on Wednesday. At the end of Wednesday, Bob is most recent by *interaction*, Talk A is most
recent by *my answer* on Tuesday, and the answer is shown under Tuesday—not Wednesday's message
time. If she edits that answer Thursday, current-answer view shows the Thursday choice once;
history view may show both answer events if they are retained and available. A replay of Tuesday's
event does not create a new answer or make the interaction recent again.

##### Time, counting and privacy contracts to resolve

- **Event time vs observed time:** Keep a peer-authored event's claimed time separate from the
  device's local receipt/apply time. A signed timestamp proves who signed it, not that their clock
  was correct. Use locally observed time for “recently received/encountered” and the answer's own
  event time for “my answer”; label peer-authored times and handle missing, invalid or implausibly
  future clocks without making them artificially newest. Do not silently rewrite the source event.
  [Google Cloud's event-time discussion](https://docs.cloud.google.com/dataflow/docs/concepts/streaming-pipelines)
  explains late arrivals; no cloud service is required by this design.
- **Windows:** Store instants in UTC; use the user's chosen local timezone for calendar-day/week/
  month display, with half-open `[start, end)` boundaries and a stated week start. “Last 24 hours”
  is a rolling duration, not the same as “today.” Calculate daylight-saving transitions and local
  midnight correctly. Define whether a custom end date is inclusive in the UI and convert it to an
  exclusive boundary internally. Late events update their proper window without counting replay
  as new activity. With P2P/offline peers, show “based on data on this device as of …”; do not
  invent a global completeness watermark or imply other peers have synchronized.
- **Counting units:** A person is a permitted app identity; a Talk is its stable graph Talk ID;
  edits are versions of that Talk (§31). Report distinct respondents separately from response or
  answer events, and count duplicate delivery once. A current-state metric uses the latest valid
  answer per responder/Talk/version under an explicitly chosen revision policy; an activity metric
  counts qualifying events, including edits only when labeled. A Talk shared by multiple people is
  not necessarily multiple Talk identities. Linked-device/person deduplication remains subject to
  the existing identity decision; never infer one human from stage name or network route.
- **Question compatibility:** Compute answer distributions only over compatible question and
  choice schemas and a stated Talk version/context. State whether the denominator is people who
  reached the question, answered it, or all eligible respondents; show unknown/unavailable where
  that denominator cannot be established. Route branches that were not reached are not necessarily
  skipped answers. Multi-select percentages can total more than 100%.
- **Privacy and scope:** Apply authorization, blocks, deletion and visibility before counting.
  The owner may inspect their own private answer history locally; private answers must not leak
  through shared statistics, peer summaries, server counters or exports. Use only data actually
  available and authorized on the device, exclude synthetic demo identities, and label incomplete
  history or a bounded result. Evaluate small-cohort and differencing risks for any shared/exported
  aggregate; an existing threshold is not by itself proof of anonymity. See the [NIST definition
  of aggregation risk](https://csrc.nist.gov/glossary/term/data_aggregation).
- **Ordering and performance:** Sort by the chosen time descending with stable ID tie-breakers and
  cursor pagination; define a separate policy for unknown timestamps. Do not treat a bounded UI
  snapshot as a whole-history total. Prefer exact counts and rebuildable local indexes first;
  consider approximate counting only after measured scale requires it and label any approximation
  and its error. [Apache DataSketches](https://datasketches.apache.org/docs/Architecture/KeyFeatures.html)
  describes that tradeoff; this does not select it as a dependency. Handle delete, retract, edit,
  late arrival, changed authorization and retention/trim by revising derived views rather than
  treating a cached count as authoritative.

##### Decisions and implementation checks

- [ ] Confirm whether “most recent person” defaults to last meaningful interaction or encounter,
  and whether messages, Talk sends, answers, passive presence and blocked/deleted contacts count.
- [ ] Decide which Talk events determine default recency, and whether “my answers” opens latest
  current answers, the full retained event history, or both. Make counts and tie behavior explicit.
- [ ] Verify actual timestamp availability and graph index coverage for each view, including the
  12-bucket / 50-row / 200-row bounds above. Define a safe paginated or rebuildable data source
  where existing projections cannot answer a query completely; label older or trimmed data.
- [ ] Prototype one person, one Talk and one own-answer view using existing graph indexes and
  local derivations; avoid a parallel central data collector. Scope shared/exported aggregates and
  server-derived broadcast counters separately from the owner's local view.
- [ ] Add synthetic, receiver- and sender-checked tests for duplicate deliveries, changed answers,
  revisions, clock skew, unknown times, timezones/DST, window boundaries, late arrivals, deletion,
  filters, private answers, small groups, blocked contacts, more than one index page, retained
  history limits and two devices with different authorized datasets.

#### Later candidate: Most Popular Tags

- [ ] Decide whether a distinct-Talks-per-tag ranking is useful alongside the existing distinct
  people-who-like-a-tag ranking; do not replace one metric with the other under the same label.
- [ ] Reuse existing tag normalization and visibility rules.
- [ ] Count distinct Talk IDs per tag; optionally display distinct participating identities separately when available and permitted. Do not count repeated synchronization events or duplicate tags within one Talk.
- [ ] Allow filtering by available chatroom, geographic scope and time window; start with the current locally available scope.
- [ ] Display tag, Talk count and scope; clicking a tag opens the corresponding filtered Talks.
- [ ] Update counts incrementally as Talks arrive, change or are deleted. Handle reconnects and out-of-order updates.
- [ ] Label results as based on locally available/authorized data, not global network statistics. Avoid exposing private Talks or sensitive small-group aggregates.

#### Second milestone: Reusable aggregation

- [ ] Audit and reuse existing similar-person matching (including existing tag similarity logic, if present).
- [ ] Design a shared client-side aggregation interface for eligible Talks and structured Q&A.
- [ ] Support frequency distributions, answer counts and percentages, common interests, and popular questions across compatible Talks. Do not combine incompatible questions or answer schemas; define denominators and distinguish respondents from responses.
- [ ] Explore using aggregate results to guide chatbot automation, e.g. discover common questions or relevant people without automatically overriding user-defined answers or preferences.
- [ ] Keep calculations deterministic and independent of AI services. Do not introduce a mandatory central collector or relay for Talk data.

#### E2E-first acceptance tests

- [ ] Create three Talks with tags [hiking, cycling], [hiking, diving], [hiking, cycling]. Verify hiking=3, cycling=2, diving=1.
- [ ] Verify repeated tags and duplicate P2P delivery do not inflate counts.
- [ ] Verify edits, deletions, reconnects and late arrivals update results correctly.
- [ ] Verify scope filters and tag-click navigation.
- [ ] Verify unauthorized content is excluded, the owner's private data stays local, shared
  results exclude private data, and incomplete data is labeled.
- [ ] Verify peers with identical eligible Talk datasets converge on identical rankings; peers with different datasets need not agree.
- [ ] Verify existing matching and chatbot behavior remains unchanged.

#### Scope

The additional person, Talk, answer and time views are research and deferred product work; they
are not claimed to be implemented. Existing tag ranking and statistics are described in the audit
above. Validate one useful end-to-end slice before building a large analytics platform.
