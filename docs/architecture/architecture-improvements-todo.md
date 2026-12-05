# IinPublic architecture improvements TODO

Last planned: 2026-11-29.

## Purpose and boundaries

This is a design and implementation backlog for reliability and maintainability of existing
website and Android behavior. OPEN-104's host-owned effects, live views and qualification are
complete; this plan builds on that work rather than reopening it. `docs/TODO.md` remains the
canonical execution queue and `docs/specs/iinpublic-technical-specifications.md` remains the
product authority. The identity/key design and its independent plan remain in
`docs/IinPublic Identity & Key Architecture TODO.md`.

Order work by dependencies below. Do not introduce product features or change privacy, delivery,
or compatibility semantics without an explicit decision. OPEN-103 and OPEN-12 are existing
deferred items: their inclusion here describes design preparation, not approval to implement or
deploy them. External key custody, physical field checks and third-party review still require the
owner or appropriate reviewers. Record findings and completion evidence in the canonical TODO and
`docs/completed.md`; do not call an untested risk a confirmed defect.

## Implementation in progress (2026-11-29)

- On 2026-12-04, a two-page test reproduced a Nearby recovery gap: after one page's stop failed,
  a second page wanting Nearby running could abandon the stop intent, leaving the first page's
  runtime uncleaned. The lifecycle now exposes its pending local stops, and the owning live page's
  recovery drain retries them independently of the journal. It also retries cleanup after a
  canceled start fails late or identity becomes unavailable; a new start waits for cleanup.
  This does not establish global ordering for conflicting pages or recover an in-memory runtime
  after its page is gone. The existing stale-stop abandonment behavior is unchanged.
- Thirty focused unit tests, type and lint passed. Two actual browser pages using the shared worker
  and elected dedicated worker each passed the conflicting-state test with simulated runtime
  effects. An embedded-node host passed the corresponding two-adapter simulation, and a separate
  real Nearby phone-path journey passed with an injected stop failure and peer rediscovery. These
  are host phone-like nodes, not physical-phone measurements. Logs are
  `/tmp/iinpublic-cross-page-final-workers-20261204.log` and
  `/tmp/iinpublic-cross-page-final-phone-20261204.log`.
- Full `npm run test:all` on the dirty tree based on `3df2e3da` passed in 28m02s: type, lint,
  4,148 unit tests (15 skipped), light (353 passed, 22 skipped), stage-5, matrix, heavy staged,
  mesh, cross-browser, isolated, mass and phone-path (35 passed, two mixed-version skips). Jest
  reported a worker requiring forced exit. Logs and reports are in
  `test-logs/run-20261204-134027-81175.kRQ7LK/`. The earlier run
  `test-logs/run-20261204-133524-77423.wx3c0V/` was intentionally interrupted before completion.

- On 2026-12-03, a focused test reproduced a partial-write bug: if intent writes succeeded but
  the command record failed, a later shorter command using the same ID could make an extra old
  intent claimable. Claims now require the committed ID/index and matching canonical effect
  payload; a failed write batch settles before the command lane accepts another attempt. This
  also blocks dispatch of an overwritten mismatched payload. Inert orphan records remain on disk,
  and old hosts do not enforce the new checks. A late, uncertain storage write may still overwrite
  a valid intent and prevent its recovery; this fix does not guarantee availability or repair.
- Focused kernel and adapter tests passed 52 cases; the real Radisk restart integration passed both
  the prior partial-write test and the new shorter-command/orphan test. Shared and dedicated worker
  restart tests passed both cases. The embedded-node recovery journey and two opt-in mixed-version
  journeys passed using current dirty build `b47a401c` plus the kernel change and the previously
  built `fe650875` legacy test artifact (`/tmp/iinpublic-kernel-phone-20261203.log`). This covers
  the tested upgrade/downgrade and peer exchange, not old-host enforcement of the new check.
- Full `npm run test:all` on that dirty tree passed in 27m25s: type, lint, 4,142 unit tests
  (15 skipped), light (351 passed, 22 skipped), stage-5, matrix, heavy staged, mesh,
  cross-browser, isolated, mass and phone-path (34 passed, two mixed-version skips). Jest reported
  a worker requiring forced exit. Logs and reports are in
  `test-logs/run-20261203-224710-14190.xCZgHY/`. The test build was local and is not release
  provenance or physical-device qualification. That run preceded the diagnostic addition below.
- Aggregate diagnostics now count uncommitted and mismatched records within the bounded scan
  without returning identifiers or payloads. A normal in-progress write can temporarily appear
  uncommitted, and older hosts omit the new field. Focused kernel, adapter and Radisk tests passed
  54 cases, type checking and lint passed, and both worker modes passed restart and diagnostic
  checks. Embedded-node recovery and the same two mixed-version journeys passed again on the
  final code (`/tmp/iinpublic-domain-diagnostics-phone.log`). The additional diagnostic change
  has not had a separate full-suite run.

- Full `npm run test:all` on 2026-12-03, on the dirty tree based on `70b1d729` including the
  Nearby lifecycle and browser-test follow-ups, passed in 26m54s. Type and lint passed; Jest
  passed 4,138 tests with 15 skipped and reported a worker needing forced exit. Light passed
  349 with 22 skipped, stage-5 passed six, matrix passed one, heavy staged passed 12, and mesh,
  cross-browser, isolated and mass passed. Phone-path passed 34 with two mixed-version skips.
  Logs and reports are in `test-logs/run-20261203-215930-95490.8qwG49/`. This is a passing
  local dirty-tree run, not immutable artifact provenance or physical-device qualification.
  The preceding browser signed-chain and participant-name failures did not recur; their causes
  remain unproven. Three isolated repeats each of the signed-chain and taxi cases passed.
- The localized conversation fixture now observes its completed render before asynchronous live
  conversation loading replaces it. The Dealmaker positive and buyer-regression halves share one
  test because the latter needs the former's live pages; broadcast failures are no longer swallowed.
  The taxi journey has a larger overall budget for its four sequential bootstraps while retaining
  its bounded match checks. The combined Dealmaker, settings and 20-user cases passed focused
  headless checks and the full run.

- On 2026-12-03, a focused lifecycle reproduction showed that a stop during an in-flight
  Nearby start could return a stale runtime and leave startup effects active after the stop.
  Concurrent starts now share the in-flight start, and a stale or identity-changed completion
  is cleaned up after any earlier stop. A failing start also waits for an in-flight stop before
  cleaning up again. The lifecycle, Nearby wrapper and durable-action suites passed 23 tests;
  type checking and lint passed. This does not establish cross-page desired-state ordering.
- A full `npm run test:all` on a dirty tree based on `70b1d729`, with the successful-start
  race fix but before the follow-up failing-start cleanup, ran for 31 minutes. Type, lint,
  4,137 unit tests (15 skipped), matrix, mesh, cross-browser, isolated, mass and phone-path
  passed; phone-path had 34 passes and two skips. Jest reported a worker requiring forced exit.
  Light failed settings greeting and browser signed-chain tamper detection; stage-5 failed a
  participant-name setup timeout; heavy staged failed two matching timeouts and a test that
  referenced a prior test's page after the worker restarted. Logs and reports are in
  `test-logs/run-20261203-204248-63327.7SrO4E/`. This is not a green full run, and it did not
  test the final failing-start follow-up. Investigate failures and repeat qualification.

- Full hybrid run at `b3a51695`: type, lint, 4,133 unit tests (15 skipped), all browser,
  cross-browser and mass phases passed. Phone-path had 32 passes, two skips and two failures:
  automatic-exchange setup found no starter tag, and the offline-message journey delivered and
  acknowledged the mailbox message but failed to re-establish direct WebRTC within six attempts.
  The automatic-exchange journey and its preceding phone/browser journey passed three paired
  reruns; the failure snapshot contained a Talk from that preceding journey, suggesting reset
  isolation needs investigation. The offline-message journey passed in an isolated rerun. These
  reruns do not make the full run green or establish either root cause. Evidence is in
  `test-logs/run-20261202-123805-24579.RNe2oD/`, `/tmp/iinpublic-phone-reset-sequence.log`, and
  `/tmp/iinpublic-hybrid-offline-rerun.log`. Fix and qualify test isolation and direct reconnect.

- Full run on `50b0f1c1` was interrupted after both worker-owner cases failed in their shared
  recovery helper, which still assumed effects wait for the capability probe. The helper was
  updated for parallel execution; shared-worker, elected-worker and embedded-node versions then
  passed individually. Other phases of the interrupted run do not form a full qualification.

- The post-merge hybrid starts Talk offers and Nearby effects in parallel with journal writes.
  New intents use the existing lease and state fields, with an additive atomic initial-lease core
  capability and a versioned command namespace. A new broadcast gets its own command; a retry
  retains its original intent. On older cores without that capability the effects run directly.
  Nearby reconciles replay against the current page's desired state and abandons a superseded
  stop rather than switching off a surviving page. Journal failures are reported to diagnostics;
  a process killed before persistence can still have performed an unrecorded effect.
- Focused hybrid checks passed for parallel execution, atomic reservation, old-core fallback,
  repeated broadcasts, stalled writes, stale Nearby stops and identity mismatch. Talk and Nearby
  owner replacement passed in SharedWorker and elected dedicated Worker; the embedded-node
  starter-tag and leave journeys passed in about 1.1 and 1.3 minutes respectively. These timings
  are not physical-phone measurements. The complete Jest run passed 4,133 tests with 15 skips;
  Jest reported a worker requiring forced exit. Physical-device and full combined qualification
  remain open.
- Pre-hybrid Talk and Nearby intents remain in the journal and are deliberately excluded from
  automatic hybrid replay. They have not been deleted or silently acknowledged; a safe migration
  and retention policy, including mixed-version coordination, remains open. The hybrid's Nearby
  desired state is currently reconstructed per page, not a persisted globally ordered state;
  concurrent pages with conflicting desired states need further qualification.

- Merge baseline: Talk delivery and Nearby lifecycle run directly, as in `dev.claude`, while the
  existing core event log, domain journal and mailbox journal remain. Historical `mesh.deliver`
  and `nearby.apply` intents were left intact and not drained by that baseline. The later hybrid
  activates new versioned adapters but does not automatically replay or delete those older intents.

- Full suite at `ce983530`: type, lint, all 4,101 unit tests (15 skipped), qualification
  evidence and every browser/mass phase passed. Phone-path had 26 passes, two opt-in mixed-version
  skips and one failure: automatic exchange timed out waiting for a starter-tag marker during
  setup. The same built journey passed once in isolation and then three consecutive repeats;
  this does not establish its root cause or make the full run green. Logs are in
  `test-logs/run-20261202-074958-86121.JG7A0r/` and `/tmp/iinpublic-auto-exchange-repeat-ce983530.log`.
  Investigate the intermittent starter-tag setup and rerun qualification on a clean commit.

- On `d36e69b3`, the complete Jest run passed 4,101 tests (15 skipped), and all 14
  qualification-evidence tests passed. Jest reported a worker that required forced exit. A real
  dedicated-worker Talk owner-replacement journey also passed with capability invalidation.
  These separate checks do not replace a full run on the final commit.

- A core-owner reset now also invalidates durable capability caches, even when the requester's
  identity stays the same. A focused old-to-new host test verifies that the replacement is
  reprobed and a Talk is journaled instead of using the old host's unsupported fallback.
- The `43501884` full run completed every browser and phone-path phase successfully, including
  27 phone-path passes and two opt-in mixed-version skips. Type and lint passed; the runner's
  qualification command failed on the nested-lock test before Jest could start. The isolated
  lock-test fix passed separately. Logs are in `test-logs/run-20261202-071744-68656.52SwDt/`.
  This is not a green full-suite qualification run and tested an earlier commit.

- Nearby start, stop and refresh owner-replacement journeys passed with both SharedWorker and
  elected dedicated Worker. After each real effect and held success receipt, the surviving tab
  reclaimed the original intent after a test-shortened lease, applied and acknowledged it, and
  rediscovered the peer. Stop replay also verified the survivor changed from running to stopped
  before restart. Dedicated-worker runs observed the host reset. Mixed-version combinations
  remain open.

- Real Talk recovery after an owner tab closes passed with SharedWorker and elected dedicated
  Worker. The test holds the success receipt after a real offer, shortens the lease, and checks
  the surviving tab reclaims and acknowledges the original intent while the receiver shows one
  copy. The dedicated-worker run exposed a missing graph identity after core replacement; host
  resets now restart graph links and discard stale polling results. Focused bridge and facade
  tests, type checking and lint passed. Mixed versions remain open.
- The full run on `43501884` exposed a test-only lock collision: the phone-port preflight test
  launched a nested runner in the active runner's workspace. Its isolated temporary workspace
  fix passed while the outer runner held its lock. That full run is not a qualification pass;
  its remaining phases continued on the original commit.

- The full run at `24c8a814` passed type, lint, 4,098 unit tests (15 skipped), light
  (349 passed, 22 skipped), stage-5, matrix, heavy staged, mesh, cross-browser, isolated and
  mass. Its phone shards did not start: another checkout's phone-path servers occupied the
  fixed ports. Logs are in `test-logs/run-20261201-213613-99766.jc0kqs/`; this is not a clean
  full-suite result. The runner now offsets phone shard ports with the main run offset by default
  (or `TEST_ALL_PHONE_PATH_PORT_OFFSET` when explicitly set), validates the full phone port
  plan and checks it during preflight. Port-plan and occupied-port tests passed, as did an
  isolated phone-path journey on the new offset while the other checkout used the old band.
- Cross-tab real-mailbox recovery passed in both browser worker modes after the first sender tab
  closed between hub acceptance and its held success receipt. A surviving tab reclaimed the same
  intent after a test-shortened lease, retried the envelope and the restarted receiver
  acknowledged it and showed one copy. The dedicated-worker run also observed the owner-reset
  notification.
- Real Nearby start recovery after a lost success receipt passed on SharedWorker, dedicated
  Worker/Web Locks and embedded-node hosts. Each test observed the original intent reclaimed,
  another real start and eventual acknowledgment, then verified the peer was visible again.
  These focused runs used separately built web assets; they do not cover owner replacement
  during the effect or all mixed-version combinations.
- Nearby stop recovery had a separate failure: the lifecycle discarded its runtime before a
  failed stop, so replay could acknowledge a no-op. Failed stops now retain their runtime,
  overlapping stop attempts share one operation, and replacement waits for cleanup. A focused
  kernel test reproduced the loss before the fix; 21 lifecycle and adapter tests, type checking
  and lint passed. Real Nearby journeys on SharedWorker, dedicated Worker/Web Locks and
  embedded-node hosts each injected a failed stop, observed a retry of the original intent and
  confirmed the peer reappeared after restart. The host tests used separately built web assets.
- The real Nearby refresh lost-receipt journey also passed on SharedWorker and dedicated Worker
  with Web Locks. In each, the first replay was forced to fail; the original intent was reclaimed
  again and acknowledged after a real successful refresh, with the peer still visible. The
  embedded-node journey passed again using the same test helper. Dedicated-worker owner
  replacement and real start/stop effects are not covered by these tests.
- A kernel-backed test reproduced a Nearby recovery bug: replay called the lifecycle's
  error-containing refresh method, so a failed or unavailable refresh could be acknowledged as
  complete. Replays now execute the real refresh through the same serialized queue as ordinary
  refreshes and keep the original intent retryable when the runtime, identity or effect fails.
  Focused lifecycle and adapter tests, type checking and lint passed. An embedded-node Nearby
  journey also dropped a real refresh receipt, injected a failed replay, then verified the same
  intent was reclaimed again and acknowledged only after a successful refresh; the peer remained
  on the Nearby list. The test used a separately built web bundle and host phone-like nodes.
- A full run at `9602fb18` stopped without a final report. Its matrix and stage-5 phases had
  passed; other phases were still in progress when output ended. Logs are in
  `test-logs/run-20261201-175742-33277.URvusA/`. It does not establish a full-suite result.
- The two-browser direct Talk journey was run with a lost success receipt in both SharedWorker
  and dedicated Worker/Web Locks modes. Each run verified the same intent was reclaimed, a real
  offer was attempted again, and the receiver retained one matching Talk cluster. The tests ran
  on separate ports while the `9602fb18` full suite was active; their resource load may have
  affected that run's timing. The same assertion passed on an embedded-node phone journey after
  correcting an initial test checkout that served a development page; Nearby real-effect
  recovery remains open.
- The browser hard-crash/lost-mailbox-receipt journey also passed with SharedWorker disabled:
  it asserts a dedicated Worker and Web Locks are present, observes a real accepted envelope
  retried after a lost success receipt, and verifies receiver acknowledgment and one copy after
  restart. This exercises the dedicated host with one sender page; owner replacement during the
  real-mailbox journey and real Nearby side effects remain separate coverage gaps.
- The full suite at `1aa6d4fd` passed type, lint, 4,092 unit tests (15 skipped), light
  (349 passed, 22 skipped), stage-5, matrix, mesh, cross-browser, isolated, mass and
  phone-path (27 passed, two opt-in mixed-version skips). The patched mass server emitted the
  bounded warning and remained around 220 MB at the former crash point. Heavy staged passed 12
  and failed one taxi case when startup reconciliation moved a test-selected legacy room back
  to Nearby. The shared taxi room helper now waits for the initial-sync milestone; that case
  passed in a targeted rerun. Logs and reports are in
  `test-logs/run-20261201-172121-20442.RqgapD/`; the complete run is not green. The targeted
  taxi and browser-recovery follow-ups ran concurrently with the phone shards on separate ports,
  so their resource load is a possible timing influence on those shards.
- A SharedWorker sender's browser hard-crash journey now also drops a success receipt after real
  mailbox acceptance, verifies that the same envelope is retried and stored, and checks its
  acknowledgment and single-copy messages after the recipient restarts. The focused journey
  passed; the dedicated-worker follow-up is recorded above.
- The repeated mass-server OOM was reproduced on a single test server after the route-exchange,
  heavy-user and layout-tour sequence. A 512 MB-capped run with V8 allocation sampling showed
  Gun's unsupported-chain diagnostic formatting the full cyclic message and internal graph;
  most sampled allocations came from Node's object formatter. The existing install-time Gun
  patch now replaces that diagnostic with one bounded warning, without changing Gun's existing
  behavior of ignoring the unsupported update. The same three-case sequence passed under the
  512 MB cap, emitted the warning, and was observed around 216 MB RSS during the prior growth
  point. The source of the unsupported update and a clean full-suite rerun remain open.
- The full suite at `31e4d6dd` passed type, lint, 4,092 unit tests (15 skipped), light
  (349 passed, 22 skipped), stage-5, matrix, heavy staged, mesh, cross-browser, isolated,
  and phone-path (27 passed, two opt-in mixed-version skips). Mass failed its layout tour
  after the hub exited. Its identified server process grew from about 190 MB to 8.8 GB during
  the heavy-contact workload and aborted in V8 out-of-memory handling. Logs are in
  `test-logs/run-20261201-163638-4682.Oorpvb/`; the full suite is not green. An independent
  512 MB-limited hub handled 500 seeded users and four rounds of 500 profile reads at about
  180 MB RSS, so those reads alone do not reproduce the crash.
- On the embedded-node phone path, an actual encrypted offline DM now loses its first success
  receipt after the hub accepts it. The sender retries the same envelope and the restarted
  receiver shows one message; a subsequent replay also remains deduplicated. This focused test
  passed in 1.7 minutes. It covers a real mailbox and receiver, not the browser-worker host or
  an OS-level storage failure.
- The full suite at `0d74eb85` ran in 30 minutes. Type, lint and 4,091 unit tests passed
  (15 skipped); stage-5, matrix, heavy staged, mesh, cross-browser, isolated and phone-path
  phases passed. Phone-path had 27 passes and two opt-in mixed-version skips. Light passed
  348, skipped 22 and failed one deal-confirmation assertion; mass passed three and failed
  a layout tour after its test server became unreachable. Logs and reports are retained in
  `test-logs/run-20261201-160254-91026.HrI2U6/`. This is not a clean full-suite result.
  A Node out-of-memory abort was recorded at approximately the time the server became
  unreachable, but its identity as that server was not established. A subsequent isolated
  run of the heavy-user stress case followed by the layout tour passed both in 2.2 minutes;
  the run does not explain the full-run failure.
- Concurrent conversation metadata updates could each read a stale confirmation list and then
  overwrite one another inside the otherwise serialized private repository. Confirmation sets
  now merge inside the write queue, and the caller receives the persisted set. A focused test
  reproduced the loss before the fix and covers concurrent, stale and malformed updates; existing
  peer-authentication merge tests, type checking and lint passed. The failed two-user scenario
  passed on a separate build with the fix, but this does not prove the race caused that failure.
- The remaining staged taxi failure was traced to its test entering a legacy area room before
  late startup reconciliation. That reconciliation intentionally migrates legacy rooms to Nearby.
  The test now waits for the initial-sync milestone and verifies the intended Talk actually
  arrives before answering it; the focused scenario passed in 42 seconds. This is one targeted
  rerun, not a replacement for the full qualification suite.
- The starting contract and failure-injection inventory is in `durable-effect-contracts.md`.
  A full baseline was started at `fe650875`; its unit phase passed 4,034 tests with 15 skips,
  but the light browser phase failed 48 tests and logs include command-ID reuse in Talk and mailbox
  delivery. The baseline stopped before all phone-path shards finished, so it is not a complete
  full-suite result. Logs are retained in `/var/folders/mv/kx3k49sn3k13ykvv0q77rs540000gn/T/tmp.0goKLQ6fpj`
  on the test host; earlier reports were copied to `/tmp/iinpublic-reports.MSv9gA`.
- The working implementation changes capability discovery, command IDs and retry handling; it
  serializes lease claims with receipts, adds aggregate-only diagnostics and an active-page recovery
  timer, and keeps Nearby replay pending until its identity is ready. It also distinguishes local
  journal acceptance from mailbox endpoint storage. Shared/dedicated browser-worker lease recovery,
  the embedded-node restart journey and a previously failing two-user broadcast case passed.
  Existing stopped-node and burst phone-path journeys passed on the preceding equivalent adapter
  build. `native-app/45` passed on P30 + C10 after force-stopping the receiver (2.6 min), including
  on the final compatibility-fix build; the hub held an envelope and the restarted receiver showed
  the message once. Endpoint acceptance alone does not prove peer receipt, and a passing full suite
  and mixed-version tests remain required.
- OPEN-103 design inventory is in `legacy-sharing-migration-design.md`; no legacy migration is
  authorized. Runner and artifact-provenance design is in `build-and-qualification-provenance.md`;
  OPEN-12 provisioning and release actions remain deferred.
- The first post-change full-suite attempt exposed a possible throughput regression: all six
  stage-5 multi-user cases failed (they passed on the baseline), and logs include durable receipt
  timeouts. The run was stopped after those failures; logs are in
  `/var/folders/mv/kx3k49sn3k13ykvv0q77rs540000gn/T/tmp.ZsrSQk9TtR`. The kernel now serializes
  claims and receipts per command instead of globally, and a focused test proves independent
  receipts can progress concurrently. All six stage-5 cases passed on the corrected full-suite
  rerun. The complete run still failed in light (5), heavy staged (3), Firefox smoke (1), and
  phone-path (4); its logs are in `/var/folders/mv/kx3k49sn3k13ykvv0q77rs540000gn/T/tmp.CI9SDF9aky`.
  The new embedded-node restart case passed. Firefox smoke, phone gossip and phone automatic
  exchange subsequently passed in individual reruns. An initial phone leave/headcount rerun was
  stopped prematurely; its configured timeout is 15 minutes. A subsequent rerun passed in 7.6
  minutes. The latest code has not had another full-suite run.
- Two failing stage-5 cases passed when rerun against the original revision on the same host.
  Applying only the change that kept the fresh-device shortcut active after capability discovery
  to that revision reproduced the Nearby case failure. That optimization was removed; a focused
  test guards the restored behavior. Both cases passed on the corrected build (2.8 min), and
  all six stage-5 cases subsequently passed together under the full runner.
- The full rerun exposed a separate compatibility regression in the offline-resynchronization and
  phone reconnect journeys: an existing boolean Talk-delivery hook returned the new internal
  outcome string. Both journeys passed individually after restoring the boolean contract.
- New adapters use a unique v1 consumer ID for every claim, so a late receipt cannot acknowledge a
  subsequent lease held by the same adapter; focused tests cover this and stale capability probes.
  Older adapters can still reuse an owner across attempts and need mixed-version qualification.
- A follow-on concurrency test reproduced two different aggregates simultaneously accepting the
  same command ID. Execution now serializes both aggregate ordering and command-ID validation with
  claims and receipts; a test also covers identical aggregate and command IDs without deadlock.
  Shared-worker, elected dedicated-worker and embedded-node tests passed with conflicting v1
  requests; the restarted embedded node also rejected the previous lease owner's late receipt.
- Failure injection showed that a thrown replay or receipt could strand other already-claimed
  mailbox, Talk or Nearby intents. The adapters now continue each batch independently; focused
  tests verify later work completes and failed work stays pending or leased for a later retry.
- A two-process integration test injects a partial journal write through the embedded core HTTP
  route and native Gun/Radisk adapter, restarts the process and verifies that retry repairs the
  command before either effect can be claimed. Shared and dedicated worker tests also inject a
  partial write, confirm the first intent reached IndexedDB and retry after host replacement; both
  passed in 17 seconds with the exact intent-record check (`worker-partial-journal-recovery.log`
  with the full-run report). The complete six-case worker spec also passed in 1.9 minutes before
  that check was tightened. The node test does not boot the complete embedded app, and these do
  not cover every storage-failure mode.
- A shared mailbox-adapter journey now injects a lost success receipt against the shared worker,
  elected dedicated worker and embedded node. It verifies retry after a simulated endpoint accepts
  and deduplicates the envelope. The node journey passed in 52 seconds and the full worker spec
  passed all four cases with the static-server setup (1.1 minutes); logs are retained with the
  later full-run report below. An earlier webpack-dev-server run passed the two worker cases but
  failed the two app-tab cases with API 404s; its port offset exceeded the bundle's test port band.
  The separate stopped-receiver journey tests real
  delivery; these checks do not yet inject the combined failure through a real endpoint and receiver.
- The same three hosts also passed lost-receipt injections for Talk and Nearby adapters, with
  simulated Talk offers and runtime actions. The embedded-node journey passed in 1.4 minutes;
  the complete worker spec passed four cases in 1.6 minutes with a supported port offset. An
  earlier out-of-band port run passed the worker cases but failed both app cases. Logs are retained
  with the full-run report. Retrying the host intent is verified; actual peer receipt and radio
  behavior are not established by those simulations.
- All three adapters also passed a transient capability-failure and reprobe journey: shared-worker
  tab switch and dedicated-worker owner replacement passed together in 2.7 minutes, and the
  embedded-node restart passed in 2.4 minutes. The synthetic node test stops periodic app replay
  to prevent competing consumers from claiming its intents; two earlier diagnostic runs stalled
  after the node restart and were stopped. Logs are retained with the full-run report. The shared
  worker stayed alive when its page changed, and effects in this test were simulated.
- Bounded claim rotation now gives later ready intents a turn when earlier ones continually retry.
  The cursor is separate per kind filter, remains local to the host lifetime, and does not affect
  explicit intent-ID claims; regression tests cover interleaved adapters and repeated retries.
- A legacy transport's bare success boolean is now reported as an unknown observation, rather than
  being promoted to mailbox storage. Explicit transport observations are preserved. The observation
  contract documents its partial ordering, older-peer fallback and current retention limits.
- After these follow-on changes, the full unit suite passed 4,074 tests with 15 skipped; shared
  worker, elected dedicated worker and embedded-node restart tests passed with the newer kernel.
  At that point the full browser/phone suite had not yet been repeated; the later run is recorded
  below.
- A focused embedded-node lifecycle test now covers connect, periodic recovery, disconnect,
  reconnect and timer teardown. Long-run battery and performance qualification remains separate.
- The stopped-node phone-path DM journey passed after deliberately replaying the same encrypted
  envelope and waiting for its acknowledgment; the recipient's conversation contained one copy.
- The follow-on debug build also passed `native-app/45` on P30 + C10 (3.3 minutes), including
  mailbox storage while the receiver was force-stopped and receiver-side display after restart.
- The opt-in `phone-path/22` mixed-version host test passed in 51 seconds: it recovered a v1
  intent across an upgrade and another across a downgrade without changing device identity. The
  older build was based on `fe650875` with a webpack symlink-resolution override; the current build
  was a dirty tree based on `565d37c8`. Their compiled kernel SHA-256 digests were respectively
  `c19471631b8f9b0a39d339ecf42c79674d724b5700cb27fd95d12603bdb5a333` and
  `fae4818b68982a4ca9e27716db040060c84c05414ed38e789cdfa88031dda3ac`. This covers sequential
  host replacement, not release artifacts. A concurrent old/new peer prototype failed in one
  direction, as did a same-build control; its two questions had identical content. After using
  distinct Talk content, the old/new peers exchanged both directions in a 30-second rerun.
  This does not establish compatibility for every protocol or supported release.
- The local full-suite runner now retains per-run phase logs and previous merged reports, keeps
  historical blobs, and separates concurrent browser and phone-path outputs. Archive unit tests,
  two parallel browser smoke runs and a run-scoped phone-path report passed. Immutable build
  provenance and stale-artifact rejection remain unimplemented design work.
- The current full run started from dirty working tree based on commit
  `565d37c8da40d1d8b48720d850802b6ea36bc632` on macOS 27.2.1, Node 26.4.0 and Playwright 1.57.0;
  logs and archived prior reports are in `test-logs/run-20261130-132008-26618.pNcAgd`. Its build
  stamp identifies HEAD, not the dirty source contents. The Android follow-on run used debug
  1.0.293 on Android 10 and 14; its APK was built from that dirty source before this full run.
  A working-tree patch, untracked runner sources and APK digest were captured during the run;
  this is useful evidence but is not an immutable pre-build snapshot or full provenance proof.
  The embedded-node lifecycle and opt-in mixed-version tests were added and run separately after
  the unit phase and phone shard selection; the production sources used by this full run were unchanged.
  The mixed-version tests and a same-build control ran concurrently with the phone shards on
  separate ports, so their resource load is a possible source of timing interference.
- That full run finished in 34 minutes 57 seconds: type, lint and 4,074 unit tests passed (15 unit
  skips); stage-5, matrix, mesh, cross-browser and mass phases passed. Four light and three heavy
  staged cases failed as on the earlier unchanged baseline; one phone reconnect case failed while
  the mixed-version control was running alongside it. Phone-path had 26 passes and one failure.
  The reconnect case passed by itself afterward, completing all four reconnects in under 1.3 seconds each.
  The phase logs, blobs and merged report are retained. A later standalone Playwright invocation
  cleared the original raw attachment directory; the merged report and blobs remain available.
  Output paths now isolate standalone invocations as well, and merged reports are copied into the
  run log directory. The later mixed-version tests and lifecycle unit test were not included in
  this run's discovery/unit phase.
- Two map test failures were traced to fixture injection racing the baseline's late startup sync;
  waiting for startup completion passed three repetitions per case. The peer-send test had advanced
  the clock for live presence as well as the expired Talk; limiting that clock change to Talk
  creation passed two repetitions. The Nearby-screen failure reproduced a graph-only unknown name
  overriding a live stage name; the corrected name fallback passed its focused tests and journey.
- The two-user and three-user departure checks treated the hub audience count as the local roster;
  an isolated run showed the roster empty while the hub still counted the unexpired card. Their
  departure checks now target local roster rows, retaining separate hub-count assertions. The
  two-user and three-user leave/rejoin reruns passed together in 3.3 minutes. The taxi case still
  needs work: a diagnostic assertion found no
  source-Talk mapping before confirmation and the receiver reported its answer could not be sent
  because the Talk was not received from that author. Waiting for and explicitly offering that
  Talk in the Place scenario still failed to establish arrival, including a 60-second wait. The
  offer path can record a sent version before the recipient displays it; no cause or finalization
  fix is established by these observations.
- Added tested whole-tree measurement and preliminary manifest libraries. They reject symlinks
  and special files, hash paths, modes and file contents, compare source before and after, and
  detect substituted outputs. They do not freeze a tree, bind a build to its declared inputs or
  integrate with a qualification gate; stale-artifact rejection remains open.
- A committed-source capture now materializes a Git archive into a fresh directory and measures
  it, excluding dirty and untracked working-tree files. Tests cover commit selection, refusal to
  overwrite a snapshot and symlink rejection; a capture of this repository also passed. It remains
  writable and is not yet the source used by the build or a substitute for toolchain isolation.
- A local `qualification-evidence.js` workflow now connects capture, preliminary manifests and
  remeasurement; CLI tests detect changed artifacts and a mismatched declared commit by comparing
  the source to a fresh Git archive. Its optional build action executes a command in the measured
  snapshot and rejects failure or source mutation. An opt-in external-output web/server build
  passed checksum verification from the working tree. Toolchain isolation, artifact origin and
  release-gate binding are still missing, and a
  separately declared command remains distinguishable from an executed one.
- The external-output build also ran from the committed `8f228642` snapshot: manifest and source
  verification passed, along with all 47 web checksums. Its manifest and build log are retained in
  `test-logs/qualification-8f228642/`. It used the existing working-tree dependencies through a
  parent-directory symlink and has not bound tests or an Android artifact; it is not a qualified
  release or proof of reproducibility. The snapshot's embedded build stamp used a local fallback.
- A two-user Nearby browser journey passed against that snapshot-built web bundle and server in
  25.6 seconds, and the manifest verified again afterward. Its first run failed because the
  production bundle opened in Map mode; the test now explicitly selects List before checking
  rows. The harness served public assets and Gun from the working tree, used working-tree
  dependencies and the updated test file, and did not bind the result automatically to the
  manifest. Logs are retained with the local qualification record; this is partial evidence.
- A second snapshot build from `8c4e9720` used a fresh `npm ci` installation in the snapshot's
  parent and passed manifest and 47 web-checksum verification. npm reported blocked lifecycle
  scripts for several dependencies, including native components; this does not demonstrate that
  the complete runtime is usable. The capture, manifest and combined install/build log are in
  `test-logs/qualification-8c4e9720/`; its manifest SHA-256 is
  `2cdd6e7ce6117ca6095b2978aaf265feec8cc47b43bac220bf5e88e466922471`. That run did not measure
  the dependency tree or bind tests/Android outputs, so it is not release qualification.
- A subsequent build from commit `0e06ea8e` reused that freshly installed dependency tree after
  checking that its lockfile matched the captured commit. It measured 69,752 dependency entries
  before and after the build, then verified source, dependencies, output and all 47 web checksums.
  The capture, manifest and logs are in `test-logs/qualification-0e06ea8e/` (manifest SHA-256
  `4a38e0005d53799e0a9b169099ce67e34859462efdad4f0c686b0d6f68e20e6f`). The blocked install
  scripts remain unresolved; system toolchain, Android artifacts and test results are not bound.
- The local workflow now also measures the executed build's launcher and records platform, OS
  release and evidence-runner Node version, checking those on verification. It does not yet bind
  other system tools, environment values or Android artifacts.
- New executed snapshot builds pass the captured commit and commit time to the build; matching
  web/server stamps use those values, and verification compares the time with Git. Focused tests
  passed; the earlier snapshot artifacts used local fallback stamps and were not rebuilt.
- A build from commit `ad9bdb10` passed source, dependency, launcher and 47 web-checksum
  verification. Its manifest SHA-256 is
  `4b32d0e1e63cbe310c699db907a2b3aafbf6e46403c7073fdb98e6bf4c8f216c`; local records are in
  `test-logs/qualification-ad9bdb10/`. It used the same npm installation with blocked lifecycle
  scripts and did not attest other system tools or an Android build.
- The local workflow can run a test with pre/post build-evidence checks, record its exit status and
  report-tree hashes against the manifest digest, and reverify a passing record. Unit tests cover
  failed commands, changed reports and artifact mutation. The test command is still responsible
  for selecting the measured artifacts; results are not automatically bound by the full runner.
  An optional Playwright JSON summary records expected, skip, unexpected and flaky counts and
  rejects stale reports, unexpected failures and runs without an expected result. Expected results
  can include tests marked as expected failures, so the full report still needs review.
- An initial real test-evidence preflight rejected the dependency tree after the test server wrote
  Gun statistics files into its installed package. The memory-only E2E server now disables those
  statistics for its three Gun instances. A fresh `npm ci` snapshot build at `ec497241` and the
  Nearby browser journey then passed with source, dependencies, launcher, artifacts and report
  reverified; the report shows one pass and no skips. The manifest SHA-256 is
  `799f3649c5691dfc57d68d6ac6b86dd5497f2192b5fd4a9081d97c134bc0a1c3` and the test-record
  SHA-256 is `811c15f5f7bb758e848e2ce51f4acfbaa3d616454aca9be2f480de4341a291bd`.
  Records and the Playwright report are in `test-logs/qualification-ec497241/`; Gun's startup
  banner precedes the first JSON report, so it needs stripping before JSON parsing. A repeat used
  Playwright's JSON output-file setting and passed with one test and no skips; its independently
  verified record SHA-256 is `5cac51ef82dbe7f60b841a19bb5149bdd3d31bd381e8eb76a2d0cdc4a30b5730`,
  with a directly parseable report retained in `reports2/`. The server and static
  harness were launched separately against the snapshot/output/dependency paths and are not
  automatically bound in the test record. Blocked npm lifecycle scripts, remaining system tools,
  full-suite results, Android artifacts and independent review remain unqualified.
- The full suite at commit `9547fa23` finished in 33 minutes 28 seconds. Type, lint and 4,077
  unit tests passed (15 unit skips). Light passed 347 (22 skips); stage-5, matrix, mesh,
  cross-browser, isolated and mass phases passed. Heavy staged passed 12 and failed the known
  taxi-listing case. Phone-path passed 25, failed the signed exchange-chain and automatic
  exchange cases, and skipped two opt-in mixed-version cases. The archived report and phase logs
  are in `test-logs/run-20261201-000215-21127.ch28Nv/`. The two phone failures passed in a
  subsequent isolated run (2.5 minutes; log retained with the full run). The full-run automatic
  exchange failure remains unresolved, and this was not a clean full-suite result.
- The reconnect journey followed by the signed-chain journey reproduced the chain failure: old
  event IDs returned after the shared test node's reset, and instrumentation found a Radisk batch
  still queued after the existing one-second wait. The test reset now waits for queued batch
  acknowledgments and fails on errors or timeout. Unit checks cover a subsequent queued batch and
  failure paths; the reconnect-then-chain sequence passed in 1.7 minutes with a new initial-chain
  assertion (`phone-chain-reset-followup.log` in that run directory). This test-only reset aid is
  not a general node shutdown or durability guarantee, and a new full-suite run is still needed.
- Follow-up taxi diagnostics waited for the target room and a connected neighbor, then tried the
  app's peer warm-up path. In both cases the selected Talk still did not appear at the receiver;
  the diagnostic logs are retained with the full run. Those probes did not fix or establish the
  cause of the failed finalization case, and the original regression test remains unchanged.
- Another taxi probe found no receiver-side incoming row or recorded Talk arrival after the
  broadcast, rather than an incoming identifier mismatch. Separately, a mesh unit test reproduced
  a stale connection completion announcing itself in a new room after its neighbor had been
  replaced. The mesh now ignores completion and failure callbacks from replaced neighbors; its
  unit suite and the phone-path reconnect journey passed. The original taxi regression still
  failed in the follow-up, so its cause remains open. Logs are retained with the full run.
- Room changes, leaving, peer restarts and foreground connection refreshes now notify graph links
  before dropping neighbor sessions. Graph links serialize an in-flight open, close and replacement
  open, cancel stale queued opens, and do not let a stalled key lookup block a replacement. The two
  focused suites (30 tests), type checking, lint, phone reconnect, and the Talk/chat plus reconnect-
  delivery journeys passed. The taxi case still failed before a received Talk was available. The
  offline-message journey delivered and deduplicated the mailbox message but failed to restore its
  direct WebRTC link after six attempts. A separate baseline build at `52acd21d` (using a Webpack
  symlink-resolution override) showed the same six direct-send timeouts and failure artifacts; its
  runner was stopped while cleanup was stuck, before a final report. Both observations are retained
  with the full run and neither proves the underlying WebRTC cause or release readiness.
- A focused signaling test reproduced a stopped HTTP poll consuming a frame that its replacement
  needed; another covered a subscription stopping during signature verification. HTTP and Gun
  signaling now leave the nonce for an active replacement in those cases. The signaling and
  session unit suites passed 21 tests, type checking and lint passed, and the phone reconnect plus
  stopped-receiver journey passed together in 2.5 minutes, including direct acknowledgments after
  restart. The earlier signal trace showed overlapping offer generations; this run does not prove
  the canceled-poll race was their sole cause. Logs are retained with the full run.
- Interrupting a separate runner exposed orphaned test servers. Its cleanup now terminates owned
  descendant trees, including phone/build phases, and clears reaped PIDs; a focused test and a
  deliberately interrupted runner both showed its processes exiting and its lock being released.
- A phone-path cleanup deadline previously depended on a timer inside the page; a frozen page
  could prevent it firing. The deadline now runs in the test process. A synthetic never-settling
  page evaluation confirmed that context cleanup continued after five seconds. This does not make
  context shutdown itself bounded.

## A — Establish the baseline and failure contracts

- [x] Inventory current browser-worker and native-node hosts, supported versions, command and
  intent lifecycles, adapter fallbacks, and existing restart/cross-window coverage. Run the current
  full suite and retain commit, dirty state, build identity, versions, results and skips.
- [x] Document the guarantees actually provided by each effect: local acceptance, persistence,
  dispatch, remote storage, peer acknowledgment, retry, duplicate handling and terminal failure.
  Include an event/state diagram and identify ownership during host disconnect and replacement.
- [x] Specify failure injection and acceptance checks for each subsequent slice; preserve current
  behavior until the contract and compatibility implications are reviewed.

## B — Audit durable effect recovery

- [ ] Trace mailbox, Talk and Nearby commands through capability discovery, journal commit,
  leasing, execution, acknowledgment, retry and restart on both hosts. Verify idempotency and the
  behavior of partial writes and concurrent windows against the documented contract.
- [ ] **Findings 2026-11-29 (OPEN-121 follow-on baseline).** Three of the journaled adapters broke
  existing behaviour and were taken off the journal: Talk fanout (ids from Talk + receivers made a
  second broadcast a silent "replay" or a "command id reused" error; staging made two phones
  settle 30 starter tags in 158 s instead of 13 s) and Nearby start/stop (a closing page died before
  its journaled stop ran, and stale stops replayed at the next start). The mailbox journal stays.
  A later branch restored journaling with fixes and recovery tests; the merge baseline uses direct
  effects while the hybrid design addresses latency, shutdown and stale-action safety.
- [x] Investigate whether a transient capability-probe failure or a replacement host can leave a
  cached unsupported result in `src/web/services/durable-mailbox-transport.ts`; distinguish this
  possible risk from a reproduced failure. Review the corresponding adapters as well.
- [ ] Design and implement any verified fix with bounded retries, host-generation-aware capability
  state and explicit fallback rules as appropriate. Test transient probe failure, reconnect,
  expired leases, crash before/after remote acceptance, retry backoff, duplicate delivery, and
  recovery when the initiating window closes. A fix is complete only when browser and native-host
  tests demonstrate its guarantees and compatibility.

## C — Clarify delivery state and observability

- [x] Design typed internal states for local journal acceptance, remote mailbox storage, peer
  acknowledgment, retry and terminal failure, including unknown outcomes and older peers. Map
  existing APIs and UI behavior before changing contracts; define ordering and retention rules.
- [x] Add privacy-preserving diagnostics for intent age, attempts, lease ownership and last error
  category without logging plaintext, keys or unnecessary peer identifiers. Do not expose internal
  implementation details as product UX. Test state transitions and mixed-version fallback.
- [x] Prove the semantics with end-to-end offline, restart and duplicate-delivery journeys from
  OPEN-121, including receiver-side assertions and a real-device stopped-receiver case.

## D — Reduce coordinator coupling selectively

- [x] Inventory the remaining `IinPublicApp` responsibilities and choose cohesive extractions based
  on measured maintenance or reliability problems; preserve behavior and existing compatibility
  hooks. Avoid an extraction solely to reduce line count.
- [x] Define narrow typed ports and ownership, lifecycle and teardown for each approved extraction.
  Keep portable core independent of web adapters, prevent runtime-to-coordinator imports, and
  ratchet the existing line and explicit-`any` budgets rather than weakening them.
- [x] For each slice add focused boundary/lifecycle tests, run affected journeys and update the
  ratchet and documentation. Prove startup, reconnect and teardown behavior on relevant hosts.

## E — Privacy and legacy compatibility design (OPEN-103, deferred)

- [ ] Inventory historical graph copies, legacy roots, audiences and sharing-policy enforcement
  points. Document what is retained, migrated, revoked or inaccessible and identify privacy risks.
- [ ] Propose a versioned, reversible migration and mixed-version policy that does not expose
  private relationships. Define rollback, interrupted migration and verification tests; obtain
  explicit promotion and any needed privacy/security review before implementation.
- [ ] If promoted, verify migration, restart, revocation and old/new peer interoperability across
  browser and native hosts without publishing private data to the hub.

## F — Release evidence and automation (OPEN-12 dependency)

- [x] Design build provenance that binds source and dirty state to web, embedded node, Android
  artifacts and test results, including stale-artifact rejection and failed-run retention.
- [ ] Implement and verify immutable input capture, artifact manifests and stale-artifact rejection;
  retained local reports alone do not establish reproducibility or release provenance.
- [x] Define CI runner preflight, isolation, cleanup and artifact retention for browser, desktop and
  Android jobs. OPEN-12 requires owner-provided and hardened runners; do not register or deploy
  them without the necessary access and promotion.
- [x] Document release gates for full suite, physical Android, mixed versions, unplugged battery,
  carried field tests, custody and external review. Automated or USB-attached results must not be
  represented as completing physical or independent-review gates.

## Completion criteria

- [ ] A–D are complete with design decisions, implemented changes where warranted, tests and
  measured evidence; E and F are completed only if separately promoted and their dependencies met.
- [ ] Run appropriate type, lint, unit, integration and end-to-end checks, record skipped or blocked
  gates honestly, and update the canonical issue and coverage matrix. No release, tag, deploy or
  upload is implied by completing this plan.
