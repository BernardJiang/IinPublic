# IinPublic TODO

Last reviewed 2026-12-23. Historical status and evidence retain their original dates.

This is the maintenance, bug-fix and architecture list. The other two current lists are
[owner actions](OWNER-TODO.md) and [new and deferred features](FEATURE-TODO.md). Completed
work and verification evidence belong in `docs/completed.md`; product requirements are in
`docs/specs/iinpublic-technical-specifications.md`. The sections below retain their active, paused
and deferred status. The category split does not change the owner-prioritized OPEN-123 feature.
Do not start paused or deferred work unless it directly blocks current maintenance or the owner
explicitly promotes it. Work on the website and Android app should address an existing defect,
reliability, performance, privacy or release-readiness need. Run the Android availability preflight
before physical-device work. When work is completed, move its outcome and verification evidence to
`docs/completed.md` and do not reuse its issue ID.

## Current maintenance overview (2026-12-21)

- **OPEN-129 — Android test duration.** The latest qualified development commit `b956d037`
  passes all 50 scheduled cases and 67 runner steps in 25m01s on five phones, down from
  34m19s (27.1%). The capability-based offline Wi-Fi Direct selection is complete.
  Next, reduce the serial tail, qualify sleeping-receiver overlap and remove repeated
  Place setup. The target is three comparable passing runs of 10 minutes or less.
- **OPEN-121 — Test speed and coverage.** 1.0.385 passed `test:all` in 17m10s
  (4,656 Jest passes, 4 skips). Work remains toward 15–17 minutes, with
  real-device stopped-receiver and burst recovery,
  additional browser/failure scenarios, and verifiable build-to-report identity.
- **D10 — Unattended Android services.** Finish and qualify delivery, durable retries,
  actionable notifications and attachment availability across process recreation,
  offline recovery and signed release builds. A message or Talk made just before the app is killed is
  now kept (1.0.396, 2026-12-23, [details](completed.md#kept-after-a-kill)).
- **OPEN-124 / OPEN-126 — Runtime efficiency and connectivity.** Re-measure idle CPU,
  network traffic and battery use, and verify reliable mobile-data Talk and DM delivery
  in repeated trials and network handoff scenarios.
- **Compatibility baseline (owner, 2026-12-21).** 1.0.381 is the first official release. Nothing
  before it is supported. Working with older versions is not a release condition (owner, 2026-12-23).
  [Checks](completed.md#compatibility-baseline).
- **Architecture reliability and release readiness.** Complete the durable effect recovery
  audit, profile upgrade and erasure checks, location privacy validation and signed-build
  qualification. The [owner checklist](OWNER-TODO.md) tracks release authorizations and
  physical walking, transit and unplugged battery measurements. OPEN-103 and deferred
  platform/infrastructure work remain separately tracked.

## Current status (2026-12-23)

| Where | Status |
|---|---|
| Google Play, Production | 1.0.388 live since 2026-12-22 in 12 countries; **1.0.395 sent for review 2026-12-23** (full rollout). Managed publishing is off, so it goes live once approved |
| Play store listing | en-US and zh-CN live; zh-TW drafted, not submitted |
| Closed testing (Alpha) / Internal testing | Alpha: 1.0.388 live since 2026-12-22. Internal: paused by the owner 2026-12-22 (can be resumed to try Google's build of a release) |
| iinpublic.com and the five phones | **1.0.395 since 2026-12-23** (tag `v1.0.395`), with our own-key Android file in the downloads folder |
| Release gate for 1.0.395 | `test:all` 17m48s and the five-phone sweep (65 of 65), zero failures; [idle night](completed.md#idle-night-2026-12-23) clean |

## Priorities (2026-12-23)

Owner-only steps are detailed in the [owner checklist](OWNER-TODO.md#current-actions).

1. **Security: done.** The owner revoked the old Telegram bot token (confirmed 2026-12-23). The TechSupport
   key is switched and live since 1.0.395 ([details](completed.md#techsupport-key-switch)).
2. **Finish the 1.0.395 release.** Google's review, then an install from Play on the phones (owner).
   It fixes the storage bugs in 1.0.388 ([list](completed.md#large-profile-storage)).
3. **Unattended Android services (D10).** Active engineering work: durable retries, alerts and
   recovery after a restart.
4. **Browser memory.** The listener fix (`075ae8d7`) held in a 60-minute local run on 2026-12-23: three idle
   tabs, worker heap 4.1-4.3 to 4.4-4.9 MB (was about 115 MB an hour), pages 20.7 to 21.8 MB, no slow storage
   replies, 26 failed or replaced mesh connects in the hour across the tabs (not every 10 s). Left: the same on a tab
   of the live site overnight.
5. **Runtime cost and mobile data.** OPEN-124, OPEN-126 and the owner's battery run (OPEN-76).
6. **Later.** Field qualification (OPEN-81), location tracks and recent activity (OPEN-127,
   OPEN-123), sweep time (OPEN-129), zh-TW listing and more countries. iPhone, Windows, macOS and
   account migration stay deferred.

## Release plan

Current scope is the Android app and web build. Windows and macOS builds and
their native qualification are deferred. The Android sweep builds a desktop app
only when explicitly run with `IINPUBLIC_ANDROID_SWEEP_DESKTOP=1`.
Its Android exchanges with Chromium, WebKit and Firefox run in the default sweep.

Suggested order and acceptance criteria for the website and Android. Record each result with
commit, version, build type, test environment, skips and links to reports. Keep test identities
and precise locations out of shared logs.

### 1. Resolve blockers and test locally

- [ ] **Location privacy (OPEN-127).** The [local regression tests](completed.md#track-privacy)
  verify deletion, expiry, replay prevention and map behavior. Check the updated privacy page,
  [Play submission draft](guides/PLAY_STORE_SUBMISSION.md), permissions and Data safety against
  the signed candidate. Complete the [remaining device checks](FEATURE-TODO.md#feature-open-127).
- [ ] **Recovery and compatibility (D10, OPEN-121).** Exercise a populated 1.0.381 profile and
  a fresh profile against the candidate. Cover interrupted writes, low storage, restart,
  index rebuild and reconnect. Verify identity, contacts, Talks, answers, blocks and DMs survive,
  with no duplicate sends. Measure cold reopen and storage stalls after 1,300 Talks.
  On a disposable test profile, erase while the hub is paused. Verify the old identity
  stays gone after a service restart and the new identity can reconnect on an allowed
  network. Exercise OS-keystore failure and retry on a packaged build.
- [ ] **Browser and Android journeys.** Extend the Dec 12 browser and Android checks to
  file transfers and an older peer. Verify delivery at the receiver and no send to a
  blocked or unintended recipient. Force-close a sender during a burst, then reopen it.
  Check that retries keep the original IDs, each message appears once at the receiver,
  and acknowledgements clear the outbox. [Explicit shutdown and reload](completed.md#browser-shutdown)
  passed locally. [Abrupt tab closure](completed.md#device-core-hosts) still logs
  interrupted writes. Verify pending app settings and Nearby intents after cold restart.
  Repeat `npm run test:e2e:mixed-browsers` separately from `test:all` on the candidate.
  Run `npm run test:all` on a clean candidate and review skips, retries and the combined report.

### 2. Qualify Android when the phones are available

- [ ] **Follow up the Dec 12 two-phone sweep.** Honor FRD (Android 7) and PH-1 (Android 10)
  passed device-core parity, foreground Talk and DM exchange, Place cases and several recovery
  journeys. The Node 24.23.0 ARM64 debug APK passed the 16 KB alignment check. The first sweep used
  an older local Node library, so keep the two rounds separate when comparing results.
  The follow-up passed unattended answer, attachment sharing, and actionable alerts during
  forced idle on both phones. Both phones passed the three Android and browser directions.
  The 1.0.374 ARM64 debug build passed the physical mismatch and block journeys after restoring
  the signed handshake on reused links. Earlier builds timed out before the first Talk appeared.
  The 1.0.374 mixed-manifest debug fixtures gated delivery during verification, exchanged Talks
  after accepting the signed history and delivered another Talk after the older phone restarted.
  The "missed" Talk after five minutes in the background was a measuring fault (2026-12-23): spec 39
  asks the page, which is not woken while the app is hidden. The node took the Talk in 5 s and
  notified; the page listed it 2 s after reopening. Spec 39 should ask the node instead.
  See the [Activity handoff results](completed.md#android-node-activity).
- [ ] **Memory and idle cost (OPEN-124).** The OPEN-125 overnight check on 1.0.362 found a
  stable heap. **Overnight 2026-12-23 on 1.0.395 (300 min, three phones): no growth**
  ([figures](completed.md#idle-night-2026-12-23)); battery and mobile data are still to be measured. Repeat spec 39 after the same Talk load on the combined Android build.
  Require no crashes and a stable post-GC trend after warm-up.
  Compare CPU and network bytes per 15 minutes with prior runs. Measure unplugged battery
  separately under OPEN-76 (three or more phones, six hours screen off and one hour active).
  Compare tracking off and on under the same conditions.
- [ ] **Delivery and alerts (OPEN-126, D10).** Before the TURN change 3/12 cellular trials
  missed the first Talk. **12/12 deliveries in each direction on 2026-12-23** (1.0.396, below). Repeat with
  Wi-Fi handoff, locked screen and process restart. Verify one alert per question needing
  action and none for automatic answers. Record field results separately for OPEN-81 and OPEN-127.

### 3. Release and observe

1. **Freeze and authorize.** Resolve failures, review [journey coverage](testing/journey-coverage.md)
   and verify the previous web build can be restored. Obtain owner approval for the release,
   including two disposable test installs. Follow the [deployment guide](guides/DEPLOY_PRODUCTION.md).
   `npm run release` runs the suite before bumping the version, builds signed artifacts, runs
   **debug** phone smoke, pushes the branch and tag and deploys the **live website**. Record
   the resulting commit and artifact hashes. Verify web health, downloads and an old-client chat.
2. **Closed testing.** Upload the matching AAB to Play Alpha with approval. Test clean install
   and in-place Play 1.0.381 upgrade on the Play-signed build. Verify retained identity and
   data. Rehearse migration separately for the differently signed legacy website APK. Keep
   the original installation intact until recovery is verified. Follow OPEN-115 for the
   separate website APK publication after qualification and approval.
3. **First public Play release.** Collect tester feedback and triage failures for a proposed
   72 hours on the unchanged candidate. Require production access, owner sign-off, verified
   upgrade and no unresolved privacy, data-loss, crash or delivery blockers. Promote the tested
   bundle. Google limits [percentage rollouts](https://support.google.com/googleplay/android-developer/answer/6346149?hl=en)
   to updates, so use closed testing for the initial trial.
4. **Monitor and recover.** Check service health, crashes, ANRs, failed deliveries and battery
   feedback at 1, 24 and 72 hours. On a blocker, stop further distribution where possible,
   restore the known-good web build if compatible and retest. For installed Android clients
   issue a corrected build with a higher version code. Preserve user data throughout.

## Existing behavior: bug fixes, maintenance and architecture

This category excludes new product features. It includes reliability, existing requirements,
tests, release readiness and architectural redesign; active versus paused/deferred status is
preserved. Broader redesign remains paused unless explicitly promoted.

### Active maintenance queue — website and Android first

<a id="open-129"></a>
- [ ] **OPEN-129 — Run the full Android test sweep in 10 minutes and fix offline Wi-Fi Direct device selection (owner, 2026-12-15).**
  Bring `npm run test:android:full` to **10 minutes or less wall-clock** with the usual five
  connected phones, from command start through restoration and the merged report. Keep the existing
  assertions and report failures, unavailable hardware, and skips explicitly. This is the Android
  follow-up to [OPEN-121](#open-121-android-speed).

  **Baseline.** The Dec 14 1.0.378 sweep took **47m01s** with four phones and passed 26 of 29 steps.
  The two-phone Talk, block, leave and signed-chain lane took **16m34s**. Spec 38 accounted for
  **12m32s**, including an **8.2-minute** room-leave case. The force-stop leg waits for the receiver
  to see the departed peer age out, including a Nearby headcount backed by a lease of up to six
  minutes. Three-phone offline Wi-Fi Direct timed out in **4m33s**. The five-phone attempt earlier
  that day did not reach the current-version phone journeys because the FCP rejected the APK
  install. Keep successful runs and runs with unscheduled cases distinguishable in timing reports.
  The archived parallel step rows show elapsed time for their whole batch. Use the separate
  Playwright results for historical per-job timings.
  Evidence is in `test-logs/android-full-1.0.378b.log`, `test-logs/android-full-1.0.378.log` and the
  `android-full-20261215-035041` step and spec timings in `test-logs/android-sweeps/`.

  **Wi-Fi Direct diagnosis.** The old sweep took the first three ready phones in configured order
  for both offline tests. In the 1.0.378 failure those were P30, C10, and Honor FRD-L04 (Android 7,
  API 24). Spec 30 requires all three to join one app-created group. IinPublic's offline group
  planner requires app-selected credentials, which its Android bridge enables from Android 10
  (API 29). The FRD can advertise Wi-Fi Direct hardware and still be ineligible for this scenario.
  The focused Dec 14 run passed in **3.2 minutes** with FCP, P30, and C10. The C10 owned the group
  and the FCP joined as a client. Older P30/C10/PH-1 runs and a four-phone run without FCP also
  passed. On Dec 15, read-only ADB checks found four connected Wi-Fi Direct-capable models on
  API 29 or newer (M10, P30, C10, PH-1), plus the FRD on API 24. The sweep now checks API level and
  Wi-Fi Direct support before selecting this group. Without FCP, P30, C10 and PH-1 passed in
  **2m50s**, timed out converging their rosters in the parallel benchmark, and passed the isolated
  retry in **4m10s**. Keep the radio and group state diagnostics for supported trios.
  [Sweep device selection](../scripts/lib/android-offline-wifi-direct.mjs)
  · [Credential requirement](../src/shared/nearby-offline.ts#L229)
  · [Earlier Wi-Fi Direct evidence](#open-121-offline-wifi-direct)

  **Parallel benchmark.** The latest four-phone run took **42m44s** end to end and passed **25 of
  30 steps**, compared with **53m22s** and **30 of 31 steps** in the previous run, which also
  attempted a portable-core check on the unconfigured M10. The two-phone journey batch started when
  its phones became free, overlapped the remaining one-phone lifecycle tests, and passed in **8m52s**
  (previously **14m29s**). The forced room-leave scenario took **2m18s** (previously **8m**). Its
  disposable hub shortens only the departed user's lease and still checks the receiver's room and
  Nearby count. Set `E2E_ANDROID_FULL_NEARBY_LEASE=1` to time the production lease. The five-phone
  plan runs mismatch and blocking on a spare pair during the offline Wi-Fi Direct gate. That
  schedule still needs a physical run. See the `android-full-20261216-070033` timing files under
  `test-logs/android-sweeps/`. The first phone lanes and journeys still occupied about **13m54s**
  together. The mixed-release fixture took another **3m51s**, and the sequential offline and
  online Nearby group gates took **8m47s** combined. Wi-Fi reconnect and the FRD portable-core
  contracts also passed on retry. Firefox launch and duplicate-Place confirmation failed again.

  **2026-12-17 optimization.** The full runner now acquires phones per job, overlaps the mixed-release
  fixture test and host portable parity with independent phone scenarios, avoids rebuilding the
  same current APK, and limits concurrent LAN discovery around group gates. Independent phone
  setup in the Place, Talk journey, resync and online Nearby gates runs concurrently. The detailed
  schedule and timing format are in [the Android core test plan](testing/android-core-test-plan.md#resource-scheduled-full-sweep-2026-12-17).
  The host checks passed with both the ordinary build path and the reused current-build artifacts.
  The Firefox launch failure still reproduces on the host; the directional spec now fails at a
  bounded 30-second launch check before clearing its phone.

  **Four-phone measurements (2026-12-17).** The first completed optimized sweep took **28m08s**
  with 38 of 41 Playwright results passing, and all four portable-core phones passed. The final
  resource schedule and readiness fixes reduced the same four-phone command to **23m10s**
  (19m34s and 45.8% less wall time than the 42m44s baseline). It produced 37 passing and 4 failing
  Playwright cases. Both Nearby gates, all Place cases, and both cellular cases passed. Firefox
  still could not launch on the host. The Wi-Fi-match and location-dialog cases failed after
  passing in the previous run, and PH-1 had one embedded-Node unit timeout. The other three
  core phones passed. The PH-1 core timeout, PH-1 Wi-Fi reconnect and C10 location case all passed
  their focused retries. Those retries are archived under `optimized-full-20261218-011205/retries/`
  and do not change the recorded full-run result or wall time. Every selected phone was restored
  to the current debug APK and the merged report was generated. The 10-minute target on five phones remains open. The separate 1m35s
  attempt stopped before any physical journeys because a newer debug APK was installed and is
  excluded from the comparison. Evidence is in `test-logs/android-sweeps/optimized-full-20261218-004314/`
  and `optimized-full-20261218-011205/`, with the `android-full-20261218-011205` timing and step files.

  **Merged 1.0.379 follow-up.** `dev.codex` fast-forwarded to `origin/dev.claude` at `4d014088` and
  retained the local scheduling changes, upstream stale ADB-file cleanup, current-APK parity gate,
  and device recovery fixes. Mismatch, blocking and room leave now have independent reservations.
  The scheduler can choose any eligible offline trio, holds its actual phones through online radio
  restoration, and starts a phone's permissions and verified-current-APK core parity as soon as its
  own journeys finish. Modern phones overlap their two isolated portable runtime suites.
  The owner reassigned C10, PH-1 and FRD to another agent during the first merged attempt. That
  incomplete four-phone log is excluded from timing comparisons. The subsequent explicit P30/M10
  run uses separate host ports and completed in **28m09s**, with 31 of 33 Playwright cases passing.
  Both phones passed all portable contract and unit IDs. Firefox still failed to launch and the
  cellular-to-Wi-Fi Talk timed out after the reverse direction succeeded. The node logs include
  hub 503 responses and WebRTC connection timeouts. The focused cellular retry passed both Talk
  directions, the match, and both DMs. Firefox remained the reproducible host blocker. A same-build
  sequential parity comparison passed on both phones. Concurrent isolated runtime suites took
  25.2 s versus 45.6 s on P30 (44.8% less) and 50.1 s versus 74.6 s on M10 (32.9% less). The
  retry and comparison are archived in the run's `retries/` directory. Three-/four-phone Nearby and resync gates and
  the two-SIM case were unscheduled because the reserved two-phone hardware could not run them.
  This is a different device and coverage scope from the earlier four-phone benchmark. Evidence is
  archived in `test-logs/android-sweeps/merged-379-two-phone-20261218-052500/` and the
  `android-full-20261218-052500` timing and step files.

  **Five-phone follow-up.** Once all five phones were available, the 1.0.379 full command ran on
  P30, C10, PH-1, FRD and M10 in **25m04s** (40 of 43 Playwright cases passing). All five physical
  portable-core reports passed and the final installer verified the current APK on every phone.
  The alternate offline trio (C10/PH-1/M10) saw BLE advertisements from the concurrent upgrade pair,
  then timed out forming its group. The two-mobile-data exchange timed out receiving its first Talk,
  and Firefox still failed to launch. The online four-phone group and all local/lifecycle, Place,
  Talk/match/chat, sleeping receiver and cellular-to-Wi-Fi tests passed. The reserved device work
  totaled 95.4 phone-minutes including the failures and portable-core jobs, a theoretical minimum
  of 19.1 wall minutes on five phones at those observed durations, before build/report overhead.
  On a focused retry, the alternate trio passed in 2m46s of case time (2.9 min Playwright wall time)
  while P30/FRD ran the room-leave case
  concurrently. The spare pair used the existing debug BLE-presence override; the trio retained
  the real BLE and Wi-Fi Direct discovery paths, joined one group and received all four Talks
  (p95 13.3 s). Both retry cases passed. The revised scheduler keeps the first eligible trio free
  during the upgrade, suppresses independent-job BLE advertisements during the Nearby gates,
  prioritizes constrained cellular/sleep roles, and begins each terminal permission/core job once
  all potentially shared journeys are assigned and the phone is idle. The first five-phone result,
  including its isolated retry, is archived in `test-logs/android-sweeps/merged-379-five-phone-20261218-062847/`
  and `android-full-20261218-062847.*`.

  The second five-phone sweep with discovery isolation finished in **21m58s** (12.4% below the
  first five-phone run), with 41 of 43 Playwright cases passing and all five portable-core
  phones passing. The first eligible trio P30/C10/PH-1 passed offline Wi-Fi Direct in 2.5 minutes
  while FRD/M10 completed the mixed-release upgrade. The four-phone online gate and the
  two-mobile-data Talk/match/DM case also passed. Firefox failed to launch and the P30/M10
  cellular-to-Wi-Fi case timed out receiving a Talk, with hub 503s and WebRTC connection timeouts
  in the node logs. The selected phone work was 89.5 phone-minutes, corresponding to an ideal
  17.9-minute lower bound at those observed durations before setup and report generation. The
  latest APK was verified on every phone at the end. See
  `test-logs/android-sweeps/merged-379-five-phone-final-20261218-065813/` and
  `android-full-20261218-065813.*`. The last scheduling refinement permits an alternate sender
  for the designated sleeping receiver and gives multi-phone journeys priority before flexible
  single-phone ones.

  **Verified final five-phone sweep (2026-12-18).** The interrupted four-minute attempt is excluded
  from the comparison. The subsequent complete run finished in **19m41s** with **43 of 43
  Playwright cases passing**, 21.5% faster than the first complete five-phone sweep and 10.4%
  faster than the second. The mixed-release and offline Nearby gates ran concurrently, and M10
  sent the sleeping-receiver Talk to C10 while P30/PH-1 ran the two-mobile-data exchange.
  Both cellular cases, the full Android-to-browser directional case including Firefox, and every
  other scheduled journey passed. Host parity and all five physical WebView/embedded-Node suites
  passed 1,951 unit IDs with one expected skip out of 1,952 per runtime. All five current APK
  hashes matched at final restoration. The measured fixture/current-build preparation was 56.9 s
  and selected phone work totaled 87.7 phone-minutes (17.5 minutes at ideal five-phone utilization).
  The 10-minute target remains open. The previously intermittent cellular and Firefox failures did
  not reproduce in this run. Desktop-dependent gates 06/10, the desktop leg of 11, delegate gate 09,
  and recovery-anchor gate 27 were unscheduled for the stated configuration and credentials.
  See `test-logs/android-sweeps/merged-379-five-phone-priority-20261218-134318/` and
  `android-full-20261218-134318.*` for timings, device roles and results.

  **Expanded Android coverage (2026-12-18, pre-1.0.381).** This work was developed and exercised
  on the 1.0.379 checkout before release 1.0.381 and was excluded from that release. The expanded
  full sweep schedules 50 Playwright cases. The subsequent development merge of the 1.0.381 branch
  incorporates these test changes after the release commit; the release artifact remains as shipped.
  shell responsiveness (41), stopped-receiver DM recovery (47, sharing the real match/chat setup
  in 37), automatic exchange and closed-Activity sender (42), and unattended answers, attachments,
  and match sharing (48/49/50). For the closed-Activity cases, live SDK checks reserve an Android
  11-or-older author; the recipient may be any selected phone. The dry plan is provisional for
  those roles. Starter-tag scale, profile/answer/gesture and DM burst/reconnect specs 43/44/45
  remain standalone and are explicitly listed as unscheduled. Portable unit coverage is guarded
  at the 1,952 IDs already verified on the five phones. To reduce setup costs, independent
  unattended peer launches are concurrent, bootstrap waits only once for a late location picker,
  and the permission spec reads each permission dialog once and inspects Settings in its already
  verified second launch rather than restarting a third time.

  The first expanded run was interrupted at **21m24s** because a second workspace started its
  own physical sweep on the shared phones. Before that overlap, 24 cases passed, three failed
  (two-mobile-data delivery, Place creation and the first Place refusal case), and three dependent
  Place cases were skipped. The combined match/DM recovery job passed both checks in 128 s
  (the earlier match-only job was about 96 s of case time). Both automatic-exchange cases passed
  in 169 s of job time. Host parity passed the increased floor. Later D10 and permission failures
  occurred while the other workspace was force-stopping or installing the app and are inconclusive;
  the shell responsiveness measurement also needs a focused repeat using time from actual input
  dispatch. The interrupted run did not perform the final APK restore or merge its report, to avoid
  changing another workspace's reserved phones. Evidence: `test-logs/android-sweeps/expanded-379-five-phone-20261218-150514/`
  and `blob-report/android-full-20261218-150515/steps.jsonl`. Repeat the expanded sweep with
  exclusive phone access and record comparable per-case durations before reporting any wall-time gain.
  The full and core runners now use shared host-level per-serial locks (macOS `lockf` or Linux
  `flock`) to prevent overlapping updated runners from acquiring the same phones. Disjoint and
  inherited reservations passed the host regression test. The combined SDK/feature probe also
  avoids a second SDK query when selecting closed-Activity authors.

  An exclusive focused retry passed unattended attachment serving (49), unattended match/share
  (50), Place lifecycle (33), shell responsiveness (41, 23.3 s), and first-launch permissions on
  FRD (47.5 s) and M10 (56.6 s). The unattended-answer case (48) lost Bob's WebView while creating
  his Talk; the two-mobile-data exchange again timed out, and Place refusals failed its first
  creation case with three dependent cases skipped. C10 counted four permission dialogs against
  the expected three. The test now compares the dialog's stable message text, and successful Place
  submission checks that the original form closes, with a bounded Android DOM-click fallback.
  These last fixes and the remaining P30/PH-1 permission and portable-core checks await physical
  verification. The owner reserved all phones for release work before the retry completed.
  Evidence: `test-logs/android-sweeps/expanded-379-five-phone-20261218-150514/retries/exclusive-20261218-155359/`.
  The last complete verified full-sweep baseline stays 19m41s for 43 cases; no completed 50-case
  benchmark exists yet.

  **Duration and reliability work after 1.0.381 (2026-12-19/20).** The five-phone run on the
  development merge of 1.0.381 reached all 50 scheduled cases in 35m59s with 49 passing. Host and
  every phone passed portable core parity (1,951 passes and one expected skip). Both cellular
  modes, first-launch permissions on all five phones, the unattended-answer case, and all Place
  refusals passed. Offline Nearby failed. The subsequent investigation found stale Bluetooth
  scanners and a surviving Wi-Fi Direct group on M10 that attracted the reserved offline trio.
  The runner now clears remaining Wi-Fi Direct groups across its reserved matrix before work
  and after the mixed-release restore. The offline spec restarts Bluetooth with verified adapter
  state, using Quick Settings on older devices and temporarily disabling always-on BLE scanning
  when necessary. A focused retry passed after the stale M10 group was removed, and the next
  full attempt passed offline Nearby in 2.5 minutes with no manual intervention before being
  interrupted by the next release merge. The new scheduler starts exclusive gates early and
  finishes spare phones as soon as the remaining jobs have feasible assignments; pair jobs
  remain serial by default because of the 1.0.381 release failures under concurrent pairs.
  Peer bootstrap, location re-ask, permission completion and cellular Talk preparation use
  bounded readiness checks or avoid redundant work. Busy server ports are detected before
  physical setup. Evidence: `test-logs/android-sweeps/381-duration-final-20261220-032900/`,
  `381-offline-retry-20261220-041006/` and `381-duration-final-20261220-041631/` in the same directory.
  These changes were developed after 1.0.381 and before the 1.0.382 merge. The 35m59s result
  includes the failed offline case, increased coverage and conservative pair scheduling, so it
  is not a comparable speed measurement against the 43-case 1.0.379 result.

  **1.0.382 merge verification.** The first 50-case run against the release merge took 38m36s
  with 43 passing. Offline Nearby passed in 2.2 minutes. All five portable-core cases failed
  because the new stage-name validation used a Unicode property escape that could not be
  parsed by Android's ICU-less embedded Node v24.23.0. The explicit Unicode 17.0 category
  ranges match the original regex on all 1,114,112 code points and retain the 2–200 character
  limit. The worker now reports synchronous module-load errors instead of just an exit code.
  M10 passed a focused diagnostic using the compatible expression. The two X3 cases failed
  on FRD's Chinese UI, then passed in 2.2 minutes with language-appropriate warning, link
  state and replay assertions. The host suite's architecture and grammar checks are preserved,
  and the old Chinese stage-name error expectation now matches the release's new bounds.
  Evidence: `test-logs/android-sweeps/382-duration-final-20261220-080242/`.

  **Verified corrected 1.0.382 merge (2026-12-20).** The unfiltered `test:android:full` sweep
  finished in **34m19s**, with **50 of 50 Playwright cases and 69 of 69 recorded steps passing**.
  Offline Nearby passed in 2.2 minutes, both cellular modes passed, and P30/C10 first-launch
  permission tests took 16.3/44.2 seconds. All five phones reported the same 1,958 portable unit
  IDs per runtime as the host (1,957 passing, one expected skip), all five deterministic core
  contracts passed in both runtimes, and every phone's current APK matched at final restore.
  The portable coverage floor was raised to 1,958 IDs and the host parity check passed again.
  `test:all` also passed in **16m56s** on an isolated checkout with identical source changes,
  including type checking, lint, 4,534 passing Jest tests (15 expected skips), all Playwright
  phases, cross-browser smoke and all phone-path shards. It ran alongside the physical sweep
  on independent ports, so this wall time is a qualification measurement rather than an
  uncontended performance benchmark. The 34m19s physical sweep is 4m17s shorter than the
  initial 1.0.382 attempt, but that attempt had seven failures and both cellular delivery time
  and device assignments varied. The 19m41s 43-case baseline and 10-minute target remain in
  the record. Desktop, credential-dependent TechSupport, and standalone 43/44/45 gates retain
  their documented omissions. See `test-logs/android-sweeps/382-duration-corrected-20261220-084125/`,
  `android-full-20261220-084126.*`, and the archived `test-all-passed/` report in
  `382-duration-final-20261220-080242/`.

  - [x] **Schedule by resources and capabilities.** Reserve each phone for one state-changing test
    at a time. Use two independent pairs and one single-phone lane, or a three-phone lane and an
    independent pair, whenever the radio and hub setups allow. Release devices as individual jobs
    finish. Allocate separate hub ports, state directories, identities and report paths. Preserve
    mixed-manifest fixture installation and restoration order per device. Run host-only checks
    alongside physical lanes where they do not rebuild the same artifacts or saturate the host.
  - [ ] **Shorten the slow cases.** Break down setup, assertion and cleanup time starting with spec
    38. Evaluate isolated test clock or lease controls to exercise the same expiry path and
    receiver assertions without waiting through the production lease each run. Keep production
    lease configuration and expiry semantics covered. Replace fixed waits with readiness checks
    where possible, build the current APK once per run, and avoid reinstalling an identical APK.
    Measure time waiting for phones, hubs and builds.
    See [the starter Talk E2E optimization plan](testing/starter-talk-e2e-optimization-plan.md)
    for the next fixture-reuse pilot, coverage safeguards and measurement criteria.
  - [ ] **Use starter Talks for realistic, faster E2E journeys.** The measured 34m19s run
    spent 58.3s in Talk editors, 200.5s in eight bulk-delivery calls and approximately 6m40s
    in initial setup of 15 multi-phone cases. Implement in this order:
    - [x] Scope publication to the intended Talk IDs. Keep all unselected starters private,
      including when the asynchronous catalog is still being seeded. Record selected IDs,
      actual send counts and elapsed time, and preserve intentional multi-Talk batches.
    - [x] Use the production-seeded coffee/dogs Flows for the closed-sender (42), blocking
      and mismatch (38) pilots. Verify exact receipt from the author, real automatic delivery
      and the original response/negative assertions.
      The initial pilot confirmed that starter creation can precede the graph's ID source.
      A read of the newcomer's actual incoming graph showed the closed sender's coffee Talk
      under its distinct authored graph ID, despite sharing the catalog's local content CID.
      The fixture records both IDs and checks the sending identity. The exclusive focused
      retry passed all four cases in 7m01s, including the custom auto-exchange control.
      The final five-phone run measured mismatch at 61.6s (previously 72.1s), block at
      79.4s (125.6s), automatic exchange/closed sender at 155.2s (170.7s), and match/chat
      broadcast at 13.3s (29.9s), with one selected Talk and receiver. Waiting for Android's
      permission controls also resolved the M10 location re-ask failure. See the linked
      optimization plan for detailed timing, interruption recovery and evidence.
    - [x] Reuse the match/chat session for signed exchange and stopped-receiver recovery.
      The full sweep publishes the seeded coffee Flow and answers both real questions.
      Verify the signed acknowledgements before restarting the receiver and perform the
      signature tamper last. The three cases passed in 83.6s (previously 151.4s in two jobs).
      Focused qualification passed on P30/C10 and M10/FRD.
    - [x] Reuse the mismatch session for blocking. Refuse and withdraw the tennis starter,
      then use coffee and dogs as the positive and blocked Talk controls. Keep room leave
      isolated with its own hub and identities. The two cases passed in 112.3s (previously
      141.0s in two jobs). The full five-phone sweep passed all 50 cases and 67/67 runner
      steps in **30m15s**, 1m19s faster than Phase 1 and 4m04s faster than the original baseline.
      Evidence: `test-logs/android-sweeps/android-full-20261220-223236.steps.jsonl` and
      `android-full-20261220-223236.timing.json` in the same directory.
    - [x] Qualify the shared-session step with both full commands. Host `test:all`
      passed in 19m34s with static checks completed before E2E and six light workers
      (4,534 Jest passes, 15 expected skips). The preceding host attempt had an
      existing handshake timing failure and stalled-hub timeout, both of which
      passed on retry. Android passed in 30m15s as recorded above. Evidence:
      `test-logs/android-sweeps/starter-session-reuse-host-retry-20261220-224835/test-all.log`.
    - [x] Reuse the unattended chatbot and raw attachment-serving session. Teach both
      real coffee starter answers, verify exact graph preferences, then serve a fresh
      file and answer Bob's Talk while the same Activity is closed and node is running.
      The two cases passed in 66.3s (previously 96.7s in two jobs). The separate
      editor-authored match/share gate uses normal automatic publication and passed in
      76.9s (89.5s previously), retaining the attachment and exactly-once share assertions.
    - [x] Recover interrupted radio setup before starting a full sweep. The bounded WLAN
      readiness check leaves connected phones alone, restores disabled Wi-Fi or restarts a
      disconnected enabled radio once, and reports a saved-network reconnection failure
      before APK work. P30's disabled-Wi-Fi recovery took 7.9s; the healthy full check 93ms.
    - [x] Qualify unattended reuse and radio recovery with both full commands. The initial
      full run failed a Place refusal due to a late GPS fix and signed anchor boundary
      precision. Respect the pinned test point and validate signed coordinates within the
      cell's bounds. The focused Place gate passed all four cases, and the final
      `test:android:full` passed all 50 cases, 67/67 steps and five core gates in
      **29m36s** (39s faster than Phase 2, 4m43s faster than 34m19s). Host `test:all`
      passed in 19m34s (4,535 Jest passes, 15 expected skips).
      Evidence: `test-logs/android-sweeps/android-full-20261221-025748.steps.jsonl`,
      `android-full-20261221-025748.timing.json` and
      `starter-unattended-host-final-20261221-025358/test-all.log` in the same directory.
    - [x] Qualify isolated pair overlap. Run Place gates beside automatic/unattended
      exchange on four eligible phones with distinct hubs, LAN/BLE presence isolation
      for Place, and a shared cell exclusion. Preserve exclusive and radio-group jobs
      and reserve a disjoint eligible pair before retiring spare phones. Fix refusal
      and blocked-profile assertions for Chinese-language FRD. The final full run passed
      all 50 cases, 67/67 steps and five core gates in **26m24s** (3m12s faster than
      Phase 3, 7m55s faster than 34m19s). Host `test:all` passed in 19m40s.
      Evidence: `test-logs/android-sweeps/android-full-20261221-085131.steps.jsonl`,
      `android-full-20261221-085131.timing.json` and
      `isolated-pair-localized-host-20261221-083703/test-all.log` in the same directory.
    - [x] Extend qualified overlap to dedicated-hub mismatch/block and room-leave
      beside two-cellular or automatic/unattended journeys. Retain the mixed cellular/Wi-Fi
      serial schedule, Place-cell and radio-group exclusions. Bypass the Place-credit
      WebView reload in mismatch/block. Select a shared language catalog for automatic
      starter-tag exchange and wait for actual handshake completion in the unit gate.
      The full sweep passed 50/50 cases, 67/67 steps and all five core gates in
      **25m01s** (1m23s faster than Phase 4, 9m18s faster than 34m19s). Host `test:all`
      passed in 19m32s. Evidence: `test-logs/android-sweeps/android-full-20261221-093614.steps.jsonl`,
      `android-full-20261221-093614.timing.json` and
      `isolated-pair-extended-qualified-host-20261221-093613/test-all.log` in the same directory.
    - [ ] Reduce the serial tail after overlapping pairs. Balance single-phone and
      radio-constrained work, qualify sleeping-receiver overlap, and investigate initial
      debug-only Place-credit launch settings to eliminate the first reload. Retain
      the continued refusal threshold changes and all 50 scheduled cases.
    - [x] Qualify the first pilot with both full commands. `test:all` passed in 17m14s
      (4,534 Jest passes, 15 expected skips). `test:android:full` passed 50/50 cases,
      69/69 steps, and all five portable-core gates in **31m34s** (2m45s, 8.0% faster
      than 34m19s) with the same scheduling and standard exclusions.
      Evidence: `test-logs/android-sweeps/android-full-20261220-213013.steps.jsonl`,
      `android-full-20261220-213013.timing.json` and
      `starter-talk-host-retry-20261220-213837/test-all.log` in the same directory.
    - [ ] Repeat both full commands after the remaining fixture-reuse and scheduling changes.
  - [x] **Measure individual job duration.** Phone and portable-core sweeps record how long each
    parallel job runs. The archived step records include milliseconds, and console summaries show
    rounded seconds.
  - [x] **Make the Wi-Fi Direct test independent of FCP.** Give the offline group test a separate
    capability-based phone selection and preflight. Check the credential capability, Wi-Fi Direct
    feature, permissions and radio state. Keep FRD in applicable LAN and legacy Android tests.
    Report a clear skip when fewer than three eligible, reserved phones are available. Run the
    hub-unreachable, LAN-disabled ring and background-delivery case with P30/C10/PH-1 and with an
    alternate eligible trio. Verify all three share one group and every Talk arrives. If a supported
    trio fails, capture discovery, group election, join and receiver evidence separately.
  - [ ] **Verify the target.** Record three comparable five-phone full runs with comparable cases,
    a timing report, explicit skips and retries, and the device roles used. Report clean-build
    time separately and include the build, test and report time for the normal full command in
    the 10-minute measurement.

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
    **2026-12-07 (owner: "everything goes into the node"):** DM links live in the node (`DmHost`,
    `src/peer-host/dm-host.ts`; the GUI uses `RemoteDmTransport`), which records every DM in the
    device core, serves attachments only to people neither side blocked and keeps files shared with
    me (441edbee). Settings → Network: "Keep running when I leave the app" (default on; off = the
    node pauses its links, Helia and hub link once the app leaves the screen) plus Mobile data /
    Wi-Fi / Wi-Fi Direct / Bluetooth; Android's paused flag counts as hidden (24f320a4, 1.0.323,
    C10 + FRD). **Step D:** a DM with no link is posted to the mailbox by the node itself
    (becc5450). **Step B:** with no window, a match on my Talk makes the node keep the conversation
    and share the Talk's files once (`unattended-matches.ts`; phone-path/28, native-app/50 on P30 +
    M10, 1.0.324). Node ↔ node DM links now wait on standby after a failed dial (e312b2b6, 1.0.325).
    **2026-12-07/08 speed:** the node takes an answer only if no live window was handed it within
    1.5 s (taking every answer doubled storage work and stalled four-phone starter tags); the fixed
    1 s Radisk flush stays (a 100 ms pacer stalled 1 of 3 runs) (2e6f2137, 1.0.330). A match shows
    before the answer is sent and saved (`conversationIdFor`), the commit's writes run together,
    and waiting answers are retried on a backing-off timer (5 s … 2 min) and kept in memory when
    the outbox cannot save them (fbbc1612, 1.0.333). native-app/50 P30 + M10: answer → share
    46.5 s (1.0.325) → 17.6 s (1.0.330); answer → open chat 16.5 s → 5.8 s (1.0.333).
    **2026-12-08 evening (1.0.334–1.0.335):** the node takes waiting DMs from my mailbox with no
    window (`DmHost.receiveMailbox`, called from the background drain Android's watcher uses after
    counting new envelopes; only ordinary DMs for conversations in my list, from their other person;
    1411a173, phone-path/29, unit `node-dm-host-mailbox-receive`). A graph arrival whose window
    intake failed in a storage stall is taken again (5 s … 2 min, `src/core/arrival-retry.ts`,
    ba555de2; seen on the C10 in 1.0.334 run 3). Four-phone starter tags (native-app/43, M10 + P30 +
    C10 + FRD): 1.0.334 2 of 3 passed; 1.0.335 3 of 5 passed (settled 28–37 s), one failure was adb
    `pm clear` on the C10, one stuck: after the M10's storage stalled ("answer to … failed: storage
    did not answer", then the answer outbox resent them), Ben missed 2 and Cy 1 of Ann's shared tags
    for 7 min. Not explained yet; next: make spec 43 print the missing tag names per pair.
    **1.0.336 (2026-12-08 night): 3 of 5 pass.** Spec 43 now names the missing tags (letters only:
    labels carry the emoji). Run 3: Ann (M10) and Cy (C10) each miss the other for one tag both
    liked, "camping" (`qa_7e96ad74`), and a fresh tag graph lacks it too (not a stale view). Both
    offered it to each other (no offer failed); Ann's node had a storage stall 23:16:40–23:17:12
    and her failed answers to Cy were later sent by the outbox. Likers come from incoming-row
    senders and match exchanges, so neither side recorded the other. Suspects: an auto-reply whose
    send failed is never recorded locally (`chatbot-reply-effects` `tryReply` returns before
    `recordAnswer`), and `graph.answered` then skips it as answered. Spec 43 now also prints the
    exchange records and incoming row for a missing tag; rerun to see them. Node logs on phones:
    `files/node-data/node-stdio.log` (not logcat).
    **Fixed 2026-12-08:** an answer to my Talk no longer depends on the host's memory: the graph
    host keeps a note (`local/pending/answers`) before handing the `answer` event out, `graph.recordOutcome`
    clears it, and notes a restart left behind are handed out again 5 s after `graph.identity` (at most
    3 times; a decided one is dropped). Unit `graph-host-pending-answers` (4); phone-path 02, 05, 16,
    27, 28, 29 pass.
    **Fixed 2026-12-09 (stuck starter-tag case):** two storage-stall losses, each leaving a tag both
    people like one-sided. (1) My answer's write into the graph (`recordHistory`, app-answers.ts)
    failed and was only logged: my chatbot never learnt it, so it never answered the other copy,
    and my own copy was not offered ("exchanged"); now written again (5 s … 2 min, newest record
    per Talk only). (2) An auto-reply whose submit threw is tried again (chatbot-reply-effects.ts).
    Spec 43 names the missing tags, prints the exchange state and saves every node log before
    teardown. 1.0.336: 3/5 pass; 1.0.337 (fix 2): 4/6; 1.0.338 (fix 1): **6/6**, settled 4–34 s
    (one pair 87 s, recovered by the retry).
    **Storage stall (2026-12-09):** the node was overloaded, not failing: writes average 3–6 s on
    the phones (1.5–2 s locally, bounded by the 1 s flush). Done: no node lookups for the starter
    source (a 404 costing ~1.4 s every 2 s during the burst); radisk files kept to 256 KB (radisk
    rewrites every file a flush touches, whole; was 1 MB); core-timing names the collection and
    key written (`collection.upsert:myTalks` ~59 per 30 s in the burst). Not yet measured on phones.
    **D10 tests (2026-12-09):** phone-path 30 (chatbot off: the node keeps the Talk, no answer, the
    reopened app has it); the unattended journey checks the kept question is in the reopened app and
    the waiting count drops to 0.
    **2026-12-12:** Android forwards Activity resume and pause independently of the WebView.
    The peer host takes arriving Talks while hidden and leaves the GUI events queued for
    reopening. Browser attendance still follows polling. Recovered offers keep the sender's
    version and delivery context. When hidden, Node keeps links wanted for undelivered graph
    entries without waiting for a WebView poll.
    Android's Node host now catches up eligible peers when they join the current audience or
    a Broadcast On Talk changes. It checks scope, audience and blocks before writing to the
    existing encrypted exchange log. The Honor FRD and PH-1 passed the foreground journey and
    closed-Activity delivery on the 1.0.374 debug build. Simulated Android coverage verifies that
    Broadcast Off Talks stay on the sender. [Test results](completed.md#android-node-broadcast-on)
    Measure remaining storage stalls and cold reopen on slower phones, and qualify the
    behavior on a signed release build.
    **2026-12-22 (1.0.389):** an unattended answer that could not be encrypted, or whose node
    stopped before sending it, is no longer taken as sent; failed Talks are retried (5 s … 2 min);
    an edited Talk is taken again; catch-up goes past the newest 50 arrivals
    ([checks](completed.md#unattended-recovery)).
    **2026-12-22 (1.0.391):** a shared file cut off by a node restart or a broken link is fetched
    again with no window; a deleted Talk's file is removed, and one whose Talk is off is offered to
    nobody ([checks](completed.md#background-file-sharing)). Checked
    on real phones by native-app 49 and 50 (P30+M10, FRD+C10).
    **2026-12-22 (1.0.392):** phones with 1,300 received Talks lose no records, never open on an empty
    store, and list every Talk ([checks](completed.md#large-profile-storage)). Left in D10: files cut
    off on real phones, a signed release build, a long idle, the M10's slow reopen right after a cold
    start (39 s once), and why the PH-1 took 619 s instead of 350 s to receive them.
    **2026-12-23 (1.0.396):** messages and Talks survive a kill right after they are made
    ([checks](completed.md#kept-after-a-kill)). Not covered: a power cut (the journal is not forced to
    disk). **Next (owner, 2026-12-23):** the app is an active seeker. Move LAN, Bluetooth and Wi-Fi Direct search
    from the app's window into the node, so it goes on with the window closed; then local first when
    many people are nearby ([rule](design/nearby-and-place-chatrooms.md)). Known leftover: an answer sent, saved again unsent, then sent anew and deleted leaves the
    first one in the author's question index.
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
    Talks do not count. **2026-12-12:** the Honor retained a question in Node during forced
    Doze but did not post the alarm-driven alert. Android now also opens an authenticated
    loopback wait so Node can wake the watcher when it keeps a question. The new path
    passed on Honor FRD and PH-1 during forced idle. **2026-12-22 (1.0.389):** the waiting
    questions survive a node restart with their time, so the phone does not alert twice; opening the
    app or having nothing left to answer removes the alert ([checks](completed.md#unattended-recovery)).
    **1.0.390, on a real P30:** a question kept while notifications were off is announced once they
    are on; after the app's process died, Android started the node again with the same question and no
    second alert; opening the app removed the alert ([checks](completed.md#unattended-alerts-on-phone)).
  - [ ] Implement and qualify the service-owned IPFS/Helia lifecycle and attachment availability
    in the background, retaining lazy initialization when no content work or availability needs it.
    Respect encryption, pinning, retraction and best-effort peer availability rules in §25.4.
    **2026-12-07 (1.0.318):** Helia runs in the node (`content-node-service.ts`, store and pins on
    its disk, lazy unless something is pinned); the phone's page stores, fetches and unpins through
    it and keeps the crypto. Unit tests: `node-content-service` (3). Real phones (1.0.321): native-app/49
    passes P30→C10 and FRD→M10, Bob fetches Alice's file 1.6–1.8 s after her app closed (mDNS, no
    multicast lock needed on these; libp2p 3 does not dial discovered peers, so the service does).
    The DM attachment request is served by the node's `DmHost` since 2026-12-07 (441edbee).
  - [ ] Add deterministic host and integration tests for saved/unknown/partial answers, peer join,
    sleeping/closed WebView, duplicate and offline retry, process recreation, policy changes and
    disabled notifications. Reintroduce current-architecture Android screen-off and process-death
    qualification with receiver-side assertions; document device/version/latency and untested
    force-stop, reboot and real-world battery restrictions. Do not reset physical devices without
    the established availability preflight.

- [ ] **OPEN-124 — Idle phones use too much CPU (2026-12-06).** After the node took the mesh
  (1.0.310) idle CPU rose (C10 383 s per 15 min vs 174–279 s before). First cause found: Nearby
  swapped with a random list member every 30 s while a link stays warm only 30 s, so nearly every
  swap opened a new WebRTC link. **Done 2026-12-06 (2e20144a):** a swap that changes nobody doubles
  the period, capped at lifetime / (3·⌈log2(n+1)⌉), at most 5 min (100 s for four people); any change
  returns to 30 s (unit test: 60 → at most 20 swaps in 30 idle minutes). **Measured 1.0.312, five
  idle phones (aee5f350):** CPU did not drop (C10 354 s, FRD 341 s, PH-1 338 s per 15 min); mesh
  traffic was ~1 MB while two phones moved ~60 MB each way over Wi-Fi, so the main idle cost is
  elsewhere. A leaked-polling-loop theory was checked and was wrong. Next: find what moves the
  ~60 MB and burns the CPU on an idle phone (node profile, per-socket byte counts), then re-measure
  on the current build. Evidence: `docs/testing/android-transport-measurements.md`.
  **2026-12-13, 1.0.362 (after the OPEN-125 fixes), 390-min idle, three phones:** M10 (screen on)
  4,691 s CPU = 20 % of a core (1.0.351: 33 %), C10 (screen off) 2,526 s = 11 % (1.0.351: 28 %);
  Wi-Fi ~250 MB in and 97–128 MB out per phone (1.0.351: ~2 GB each way over 9 h), mesh ~5 MB. Still
  well above an idle target; the P30's CPU reading (~3 s) is wrong on Android 10. Next as above.
  **2026-12-13, per thread (spec 39 now reads `/proc/<pid>/task/*/stat` over the idle window):**
  the node was ~75 % of the app's CPU (M10/P30/C10 node 10.3/9.4/11.1 % of a core, WebView 2–5 %,
  renderer 1.7–4.4 %), and its work was `p2p-signal` traffic: one idle pair sent 106 frames a minute
  (11 offers, 10 answers, 7 restarts; runtime window `signalChannels`, debug log tail
  `GET /api/debug/log-tail`). **Fixed (1.0.366):** a swap's link, closed by the swapper at 45 s,
  was redialled by the receiver, still pinned 60 s by the swapper's knock; the empty attempt timed
  out, counted as a failure and knocked back, pinning the swapper in turn, every ~56 s for good. A
  link only the other person's knock holds is now let go when it ends (`onlyTheirKnockHolds`).
  Also: the node read the network interfaces every 2 s with no network switch off. **10-min idle
  after:** app 17.5/11.5/10.9 → 11.2/7.5/7.7 % of a core, node thread 8.1/5.5/5.5 → 4.3/3.2/3.6 %.
  **Then (1.0.367):** (a) a hub no longer relays signalling reads to every phone; it answers them
  from memory (`hub-signal-routing.ts`); (b) answering a swap counts as my own swap (four idle
  phones, 30 min: 48 → 32 swaps); (c) the Nearby list and map are not redrawn for an unchanged
  active-rooms view, fetched every 2 min instead of 20 s while hidden. **10-min idle:** app
  9.4/6.2/5.8 % of a core (start of the day 17.5/11.5/10.9), node thread 2.6–4.2 %, renderer
  1.5–2.6 %, ~7 signalling frames a minute per pair (was 59–106), Wi-Fi ~11 MB an hour.
  **Then (2026-12-13, spec §3.7 "Spreading news and staying listed"):** online, the hub vouches for
  who is listed (`POST /api/nearby/v3/alive` every 5 min; a vouched card outlives its signed
  expiry), news travels as an outward rumour that stops at "known" answers, and swaps are a
  10-minute repair; the offline-discovery check runs every 30 s while online. Model: four idle
  phones 60 min → ≤ 26 swaps and no rumours; a newcomer among 24 reaches exactly the 8 who should
  hold it with 18 rumours (5 one step past the edge, all "known"). **1.0.368, 10-min idle:** app
  6.0/5.0/3.8 % of a core (1.0.367: 9.4/6.2/5.8), no signalling at all in the profiled minute,
  Wi-Fi ~5 MB an hour. What is left is polling: mailbox 5/min, knocks 3/min, delegate-grants and
  recovery 3–4/min, active-rooms and stats 3/min (screen on).
  **1.0.396, 15-min idle (2026-12-23):** P30 5.4 % of a core (4.7 % in the 1.0.395 night), Honor FRD 135 CPU s
  (302 s on 1.0.339). No M10 reading: its lock-screen clean-up stopped the app before the idle window.
  **Found:** the Honor counted itself offline for the whole run although it reached the hub. Android 7
  never marked its Wi-Fi as validated, and `hubReachable` (`app.ts`) takes that over the hub's own answer,
  so it kept searching as an offline phone does. Fixed: a hub that answers wins (owner, 2026-12-23).
  Left: phones linked over the LAN still pass each other's signalling reads (42 a minute, each a
  disk read); each connect still opens a second, replaced attempt (one restart + extra offer);
  an overnight idle run to confirm.

- [ ] **OPEN-126 — Two phones on mobile data connect slowly or not at all (2026-12-09).** Since D10
  the node (werift) makes the links. native-app/29 with both P30 and PH-1 on AT&T data: first Talk
  2–94 s, 3 of 12 runs never delivered (October, WebView WebRTC: ~1 s). Fixed: TURN over TCP first,
  so allocations are freed (the 64-port production relay had run out); a still-checking attempt
  gets 15 s more. Open: relay ↔ relay pairs from werift stay `checking`; phones keep dialling
  unreachable Nearby people (each a 10 s attempt); DMs take 6–8 s on mobile data (October 0.16 s).
  Server option for the owner: widen coturn's relay range (49160–49223) and the firewall with it.
  **1.0.396 (2026-12-23), P30 and PH-1 both on AT&T data, live hub: 12 of 12 runs passed** (9 of 12 on
  2026-12-09). First Talk median 9.1 s (3.5-20.0), the Talk back 1.3 s (1.0-1.7), DMs 0.9 s each way
  (at most 2.0). Left: what the first Talk waits for (one run with the P30 on Wi-Fi took 18 s, so it is not only
  mobile data), and repeats with a Wi-Fi handoff, a locked screen and a restart.
  Details: `tests/e2e/native-app/29-android-cellular-talk-exchange.md`.

- [x] **OPEN-125 — The phone node's heap grows without end (2026-12-09).** The C10's node died of
  `FatalProcessOutOfMemory` four times on the night of 2026-12-06 (21:39, 22:12, 23:11, 00:34;
  Android dropbox `data_app_native_crash`, `node::OOMErrorHandler`); crashes are bugs (node lifetime
  decision). Locally, two idle phone nodes grow 35 → 52 MB in 40 min and never level off. First
  cause found: WebRTC signaling frames (`p2p-signal/<pair>/<nonce>`) are never removed and Gun keeps
  every record in memory; each new session also replayed its pair's old frames. Done: expired
  frames are swept from Gun's memory every minute on every server Gun (`gun-signal-sweep.ts`) and
  dropped before hashing in the signaler; idle growth 35 → 52 became 36 → 49 MB, so more remains.
  After a forced collection the heap still grew 34 → 47 MB in 28 min while Gun's records stayed at
  ~120. **Fixed 2026-12-09** with heap snapshots diffed by constructor
  (`GET /api/debug/heap-snapshot`, loopback): (1) each connect attempt's `.map().on()` on its pair
  channel stayed registered after `.off()` and kept the closed werift connection (DTLS handshake,
  candidates, timers: ~10 a minute); attempts now share one subscription, and a channel nobody
  listens to leaves Gun's memory a second later (fresh frames replay to the next attempt); removing
  single frames under a live `.map()` stops its delivery, so the whole channel goes. (2) The sharing
  policy's lease queue kept up to 1,024 expired leases with their callbacks; now released at once.
  Idle soak: 35 → 46 MB in 22 min became 35 → 39 MB in 37 min, 3 MB of it compiled code. Real
  phones on 1.0.345 (spec 39, 4 phones, 45 min idle; heap after GC every 5 min): M10 54 → 58, P30
  55 → 59, FRD 54 → 60 MB over 40 min (~0.1 MB/min, code included); the C10 was force-stopped by
  the run at 17:37 (no crash). Overnight on 1.0.345 (5 phones, 9.3 h, no crash) heaps still went
  ~55 → 90–109 MB (~0.11 MB/min): Gun 0.2020.1241 never drops a read's callback — `.off()` clears
  the parent's listeners, not the chain's own, and `.map().once()` never removes its listener (TechSupport
  store reads, list reads, Nearby). `src/shared/gun-listener-release.ts` patches both at every Gun
  construction; a four-node 45-min soak went 39 → 44–48 MB before, 39 → 40–42 MB after (Object
  +18,147 → +241; the rest is compiled code). **1.0.346 on 5 phones (spec 39, 6.3 h, 2026-12-10, no
  crash):** 58 → 73–85 MB, ~0.055 MB/min — half the old rate, not flat. The local soak (no Talk
  traffic) does not show it; the phones took ~1,300 Talks first. **2026-12-10/11, P30 snapshots 160
  idle minutes apart (spec 39, 5 phones, 200-min idle):** (3) werift connections closed during ICE
  checks never finished `connect()`, and new remote credentials after close reopened ICE
  (`werift-ice-release.ts`, a closed `NodeRTCPeerConnection` re-closes its ICE): +25 → +4
  connections (1.0.349). (4) Gun writes whose stun never ended kept every message parked behind them
  (199 writes, 2,477 messages); the minute sweep now ends a write still stunned after 30 s
  (`releaseStuckGunWrites`, 1.0.350). (5) Every signed-frame nonce cache (Gun signaler, node
  signaling/relay/peer-ack routes, data channels) kept each nonce up to 10,000 with an O(n)
  eviction; entries now expire after 240 s, twice the verify window (1.0.350–351). **1.0.351:**
  P30 59 → 64 MB in 160 min, all five phones 58–61 → 62–65 MB through the idle window; between the
  snapshots connections, sockets, timers, Maps and Gun listeners are flat, stuck writes 3, and half
  of the growth is V8 compiled code (+2.4 MB). Left: confirm overnight (≥ 9 h) that the heap levels
  off instead of creeping ~0.03 MB/min; the 15:39 readings rose with the run's end.
  Idle CPU on 1.0.339 (15 min, spec 39): C10 285 s, FRD 302 s, M10 343 s (1.0.312: 354, 341,
  563); P30 Wi-Fi traffic ~31/29 MB (was ~60 each way).
  `GET /api/debug/gun-memory` (loopback, non-production) counts Gun's records by shape.
  (6) **1.0.359 (2026-12-12):** signal frame chains with no record piled up in Gun's `root.next`
  (8 → 33 → 50 → 73 in snapshots; 65 of 109 chains bare, Gun objects 746 → 944): the sweep removed
  the records but not the chains. `sweepEmptySignalChains` (`gun-signal-sweep.ts`, 98643513, 1.0.362)
  forgets a frame chain that stays empty past the 240 s keep window. **Proof run 1.0.362,
  2026-12-12 23:16 → 2026-12-13 05:32 (spec 39, 390-min idle; M10 screen on, C10 screen off; P30 and
  C10 snapshotted every 30 min after GC, no crash):** heapUsed P30 55.7 → 60.3 MB in the first 2 h,
  then 60.3 → 61.4 MB over 4 h; C10 54.5 → 58.8 MB, then flat (58.2 at the end). Gun's records and
  chains return to the same floor at every quiet snapshot (P30 316/384, C10 288/359); Gun objects
  +164 between quiet P30 snapshots 2 h apart (~5 KB). **Closed 2026-12-13**; the heap levels off.

- [ ] **Architecture reliability follow-on (2026-11-29).** Implement and qualify the promoted
  baseline, durable recovery, internal delivery-state and selective boundary work in
  `docs/TODO.md` A–D. Starting baseline at `fe650875`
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
  - <a id="open-121-offline-wifi-direct"></a>**Fixed 2026-12-04 (Claude) — offline Wi-Fi Direct groups broke every 15 minutes, and a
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

<a id="open-121-android-speed"></a>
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
     [OPEN-129](#open-129) tracks the five-phone, 10-minute target and device selection.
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

### Paused maintenance and architectural work

OPEN-103 remains paused under the maintenance-only direction. Fix an existing privacy or
correctness defect if verified; otherwise leave its remaining migration scope parked.

- [ ] **OPEN-103 — OPEN-91 follow-on: sharing-policy compatibility migration and legacy audiences.**
  Complete the deferred P2 scope: migrate historical graph copies, review legacy shared roots and
  audiences, and enforce sharing settings consistently at the compatibility boundary without
  reopening hub-visible private relationships.


OPEN-13 and the website/Android portion of OPEN-06 were completed on physical Android hardware on
2026-09-20; evidence is in `docs/completed.md`.

All other standalone Android and Mac↔Android matrix work is complete: logical device selection,
directional browser/app pairs, multi-phone convergence, background/foreground, force-stop/restart,
Wi-Fi interruption, offline resynchronization, and Android Keystore custody are archived in
`docs/completed.md`.

### Deferred maintenance, release and infrastructure issues

These are not in the current execution queue; owner access or explicit promotion may be required.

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

- [ ] **OPEN-07 — Sign the Windows release artifacts (deferred).** Select a trusted code-signing
  identity, sign the NSIS installer and installed executable, and verify the signature in the
  Windows installed-release gate.

- [ ] **OPEN-10 — Unblock Ubuntu Playwright WebKit (deferred).** The `ubuntu-test` owner must install
  Playwright's missing system dependencies (`libavif16`/`playwright install-deps`, as appropriate)
  with sudo; then run `npm run test:e2e:ubuntu:webkit` and retain the returned report. The SSH test
  user intentionally has no passwordless sudo.

- [ ] **OPEN-12 — Connect native jobs to real CI runners (deferred).** Register and harden the Mac
  mini, Windows, and Ubuntu hosts as CI runners for their native-app jobs. Jobs must perform
  availability checks before installation or tests and retain platform artifacts on failure.
  Android-targeted X3 acceptance should run locally first; CI scheduling is not a prerequisite for
  OPEN-13.

- [ ] **OPEN-26 — Complete other-platform custody adapters and review (deferred).** The iOS
  Keychain adapter (`AppleCustodyBridge.swift`) compiles since 2026-11-25 (a type error in `read`
  fixed) and passes `npm run check:apple-custody` (iOS type-check + the real handler against the
  macOS Keychain, 13 checks). Still to do: run it in an iOS shell (OPEN-21), select reviewed
  credential-store providers for Windows/Linux, and obtain the external custody security review.
  The website and Android custody boundary is complete under OPEN-06.

- [ ] **OPEN-24 — Maintain the physical-device certification matrix (deferred).** Keep at least two
  iPhones, two Android devices, and one desktop node across supported OS ranges. Cover foreground,
  background, locked-screen, normal Wi-Fi, isolated LAN, no-Internet, cellular-NAT, and mixed
  routes; record latency, throughput, battery drain, reconnect time, and forwarding bytes.
  `npm run verify:devices` validates the inventory schema; the physical run inventory is currently
  empty.

- [ ] **OPEN-25 — Complete the external transport security review (deferred).** Review cellular
  peer forwarding and BLE discovery/data transport before either is enabled by default. Track any
  remediation as new ordered issues.

### Detailed architecture reliability plan

The following integrated plan retains its original evidence and gates.

### Architecture improvements — retained plan

Last planned: 2026-11-29.

#### Purpose and boundaries

This is a design and implementation backlog for reliability and maintainability of existing
website and Android behavior. OPEN-104's host-owned effects, live views and qualification are
complete; this plan builds on that work rather than reopening it. `docs/TODO.md` remains the
canonical execution queue and `docs/specs/iinpublic-technical-specifications.md` remains the
product authority. The identity/key design and its independent plan remain in
`docs/FEATURE-TODO.md`.

Order work by dependencies below. Do not introduce product features or change privacy, delivery,
or compatibility semantics without an explicit decision. OPEN-103 and OPEN-12 are existing
deferred items: their inclusion here describes design preparation, not approval to implement or
deploy them. External key custody, physical field checks and third-party review still require the
owner or appropriate reviewers. Record findings and completion evidence in the canonical TODO and
`docs/completed.md`; do not call an untested risk a confirmed defect.

#### Implementation in progress (2026-11-29)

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

#### A — Establish the baseline and failure contracts

- [x] Inventory current browser-worker and native-node hosts, supported versions, command and
  intent lifecycles, adapter fallbacks, and existing restart/cross-window coverage. Run the current
  full suite and retain commit, dirty state, build identity, versions, results and skips.
- [x] Document the guarantees actually provided by each effect: local acceptance, persistence,
  dispatch, remote storage, peer acknowledgment, retry, duplicate handling and terminal failure.
  Include an event/state diagram and identify ownership during host disconnect and replacement.
- [x] Specify failure injection and acceptance checks for each subsequent slice; preserve current
  behavior until the contract and compatibility implications are reviewed.

#### B — Audit durable effect recovery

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

#### C — Clarify delivery state and observability

- [x] Design typed internal states for local journal acceptance, remote mailbox storage, peer
  acknowledgment, retry and terminal failure, including unknown outcomes and older peers. Map
  existing APIs and UI behavior before changing contracts; define ordering and retention rules.
- [x] Add privacy-preserving diagnostics for intent age, attempts, lease ownership and last error
  category without logging plaintext, keys or unnecessary peer identifiers. Do not expose internal
  implementation details as product UX. Test state transitions and mixed-version fallback.
- [x] Prove the semantics with end-to-end offline, restart and duplicate-delivery journeys from
  OPEN-121, including receiver-side assertions and a real-device stopped-receiver case.

#### D — Reduce coordinator coupling selectively

- [x] Inventory the remaining `IinPublicApp` responsibilities and choose cohesive extractions based
  on measured maintenance or reliability problems; preserve behavior and existing compatibility
  hooks. Avoid an extraction solely to reduce line count.
- [x] Define narrow typed ports and ownership, lifecycle and teardown for each approved extraction.
  Keep portable core independent of web adapters, prevent runtime-to-coordinator imports, and
  ratchet the existing line and explicit-`any` budgets rather than weakening them.
- [x] For each slice add focused boundary/lifecycle tests, run affected journeys and update the
  ratchet and documentation. Prove startup, reconnect and teardown behavior on relevant hosts.

#### E — Privacy and legacy compatibility design (OPEN-103, deferred)

- [ ] Inventory historical graph copies, legacy roots, audiences and sharing-policy enforcement
  points. Document what is retained, migrated, revoked or inaccessible and identify privacy risks.
- [ ] Propose a versioned, reversible migration and mixed-version policy that does not expose
  private relationships. Define rollback, interrupted migration and verification tests; obtain
  explicit promotion and any needed privacy/security review before implementation.
- [ ] If promoted, verify migration, restart, revocation and old/new peer interoperability across
  browser and native hosts without publishing private data to the hub.

#### F — Release evidence and automation (OPEN-12 dependency)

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

#### Completion criteria

- [ ] A–D are complete with design decisions, implemented changes where warranted, tests and
  measured evidence; E and F are completed only if separately promoted and their dependencies met.
- [ ] Run appropriate type, lint, unit, integration and end-to-end checks, record skipped or blocked
  gates honestly, and update the canonical issue and coverage matrix. No release, tag, deploy or
  upload is implied by completing this plan.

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
