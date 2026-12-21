# E2E duration optimization using starter Talks

## Goal

Reuse the Talks a new identity already receives in My Talks for E2E journeys where authoring is setup. The first target is the physical Android sweep, followed by the browser and phone-path callers of the same shared journeys. Retain the original transport, response, match, graph, notification and recovery assertions, as well as dedicated Talk editor coverage.

The current successful baseline is `test:android:full` at 34m19s for 50 cases on five phones and `test:all` at 16m56s (1.0.382 development merge, commit `4d260bb5`). OPEN-129 retains the 10-minute Android target. The baseline's match/chat journey spent 2.63s writing its Talk and 29.93s in its broadcast step, while the automatic exchange journey's publication step took 8.22s including creation and delivery. Reuse should reduce editor interaction and unnecessary authoring work, particularly on slow WebViews. Measure the complete journey because seeding, delivery and answering also take time.

## Measured breakdown of the 34m19s baseline

The 2026-12-20 passing run's `android-full-20261220-084126.steps.jsonl` has actual start timestamps and job durations. The following is an additive breakdown of the wall-clock critical path, rounded to one second. Single-phone jobs run alongside the multi-phone lane and their durations must not be added again. The paired host `test:all` run also overlapped part of this physical qualification, so these are measurements of that run's conditions.

| Critical-path work | Time | Share |
|---|---:|---:|
| Build fixtures and latest APK, install and mixed-pair restore, preflight | 2m04s | 6.0% |
| Mixed-release upgrade gate | 2m18s | 6.7% |
| Match/chat, stopped-receiver recovery and signed chain | 3m01s | 8.8% |
| Offline/online Nearby and three-phone resync | 5m28s | 16.0% |
| Cellular modes and sleeping receiver | 4m12s | 12.2% |
| Mismatch, blocking and room leave | 5m22s | 15.6% |
| Automatic exchange and unattended answer, attachment and match/share | 6m19s | 18.4% |
| Place lifecycle and refusals | 3m07s | 9.1% |
| Wait for the fourth Nearby phone | 36s | 1.7% |
| Final two-phone permissions, core checks, restoration and report | 1m53s | 5.5% |
| **Total** | **34m19s** | **100%** |

From the 37 Playwright blobs in `blob-report/android-full-20261220-084126/`, match creation-helper entry and exit steps by test ID, function and source line. Include elapsed time between the first editor navigation and the last saved-row/held-ID step, and the corresponding app-event/persistence steps for direct creations. This measures the following custom Talk preparation calls, excluding the automatic seeding cost and later delivery:

| Authoring path | Calls | Total elapsed |
|---|---:|---:|
| One-question Flow via editor | 12 | 37.3s |
| Tag via editor | 8 | 21.0s |
| Tag via ordinary app create handler (Nearby/resync and mixed release) | 16 | 1.0s |

The editor work is about 2.8% of the full sweep before accounting for the extra question and selection steps a starter Flow may require. The larger finding is that `deliverBroadcastViaAppPath` consumed **200.5s** across eight calls. Seven were 27–29s and one was 3.8s. For example, in native-app/37's 29.93s broadcast lap, 28.69s was the delivery-helper evaluation, while receipt after it returned was only 1.75s. The two cellular variants' four explicitly narrowed sends took 34.8s total (8.7s average). Timings come from different journeys. A controlled comparison is still required.

The baseline source explains a likely contributor. `tests/e2e/helpers/broadcast-preamble.ts:publishHeldTalks` enabled every disabled, non-expired created/copied Talk in My Talks. Its callers invoked it directly and again from `waitForPendingBroadcastTalkIds`. Native fresh profiles receive ten disabled starter Talks, so a one-Talk journey could publish the whole catalog once it was seeded. `deliverPendingBroadcastTalksForE2e` then batched all broadcastable Talks in groups of five, using the durable delivery path. The recorded baseline blobs do not contain the exact published-ID set or batch sizes. The broad activation was a test-harness correctness issue independent of its measured cost.

If the seven long calls fell to the illustrative 8–12s range, their wall-clock reduction would be approximately 1m53s–2m21s, before any authoring savings. The realistic target of the starter conversion should therefore be measured in minutes only if we eliminate unnecessary publication and use the normal automatic send path. Replacing editor content alone has a gross upper bound of roughly one minute for this run.

Repeated setup is a separate large opportunity. In 15 selected serial multi-phone cases (37's first case, 39, all three 38 cases, both 42 cases, 48, 49, 50, 33, 46's first case, 28 and both 29 variants), time from test start through the last initial `bootstrapNativeWindow` completion is approximately **6m40s**. These spans include app-data reset, launch, hub/radio preparation and bootstrap. Consider reusing a fresh pair for a coherent story with distinct starter Talk IDs. Investigate sharing the verified 37 match/chat and stopped-receiver setup with 39's signature checks, performing destructive tampering last. Mismatch then block can use different starter Talks in the same initially clean state, while leave stays separate unless presence isolation is demonstrated. Preserve all assertions and count each gate separately.

The multi-phone jobs alone took **29m46s** under conservative serial scheduling. The timed journey and portable-core workload was 88.2 phone-minutes, excluding installation/restoration, roughly 51% of total five-phone capacity. The theoretical lower bound even with perfect scheduling is 17m38s for that workload before setup/reporting. P30 and C10 carried about 28.3 and 29.0 phone-minutes, while PH-1, FRD and M10 carried about 7.5, 12.6 and 10.8. The 10-minute target requires substantially reducing redundant work and qualifying safe overlap in addition to the starter Talk change. Do not restore the previously flaky unrestricted parallel-pair setting as part of the fixture pilot.

## Existing implementation

- `src/web/ui/starter-talk-catalog.ts` provides ten complete, localized authored Talks. The English catalog comprises Tennis partner, Hiking buddy, Meet for coffee?, Dog lovers, Dating, Buying a used dining table, Selling a used bike, Hiring: looking for a job?, Restaurant survey, and Customer satisfaction: our café. It includes Flows, Routes and Surveys. The shortest matching Flows, coffee and dogs, have two questions. The catalog currently contains no authored standalone Tag Talk.
- `src/web/ui/starter-talk-seeds.ts` activates seeding for a new identity after its stored Talks and conversations have loaded. It claims seeding once per identity and records the actual created Talk IDs under a versioned settings key. `src/web/app/talk-event-handlers.ts` creates each Talk through the ordinary Talk service with empty self-answers and Broadcast Off. Seeding is asynchronous and may still be in progress after bootstrap. The initial app ID can be a shared content CID when the graph ID source is unavailable. The graph assigns a distinct authored ID, exposed as `fullTalk.graphTalkId` in the My Talks projection. No GPS location or attachment is provided by the starter catalog.
- The starter interest tags are a separate feature. They are local incoming suggestions, and a Like adopts a tag as the user's own Talk. Existing coverage in native-app/43 and automatic-exchange J-AUTO-03 exercises that behavior. A suggested row alone cannot establish that a real peer delivered a Talk.
- Browser and host phone-path tests using `injectIdbClear` normally set `iinpublic_starter_contacts_disabled`. Native fresh profiles can already seed their Talks, and the current match/chat test explicitly accounts for the seeded Talk count in the device graph. Browser stage2/102 already opts into seeding and verifies that only the starter Talk switched on by its author reaches another person. Stage1/87 verifies initial seeding and the first-run presentation.
- The existing shared journeys often create a bespoke one-question Flow in the editor, and several transport cases create unique Tags. `clickBroadcastUntilBulkAck` supports the harness's held-Talk registry. A seeded Talk starts disabled and is published using its ordinary Broadcast control.

## Phase 0 — Exact publication scope (highest priority)

Before converting the Talk content, add per-ID publication and delivery instrumentation. Record the intended authored ID(s), other starter IDs still disabled, actual enabled/eligible IDs, actual delivered IDs or verified receiver events, publication-to-first-receipt latency and completion time. Correct the single-Talk helpers to publish only the requested Talk or explicitly registered held IDs. Audit existing multi-Talk callers that intentionally publish a batch and supply their exact intended IDs. Ensure `waitForPendingBroadcastTalkIds` cannot re-enable unrelated private starters. Preserve the established caller semantics and dedicated stage2/102 assertion that all unselected starter Talks remain private.

First compare one existing custom Talk with the exact same custom Talk using scoped publication. Then compare a real starter Talk published with its OUT-row switch and automatic delivery. This distinguishes saving editor actions, saving excess fanout, and using the user's real production pathway. Apply exact scoping to custom Tags too. Preserve explicit ACK, transfer, graph-arrival and negative-delivery assertions where they are a scenario's objective. The comparison should report the selected ID count as well as the elapsed time.

## Phase 1 — Shared fixture and first pilot

Introduce a small test helper, tentatively `tests/e2e/helpers/starter-talk-fixture.ts`, using the existing Playwright and application test interfaces.

1. Opt in to production starter seeding for the author at the beginning of a fresh profile. Retain the default opt-out for other browser/phone-path cases. Reuse the stage2/102 pattern for clearing the opt-out in the Settings collection and its localStorage copy when needed. Enable it while the identity is still eligible and before it writes unrelated Talks or makes Contacts. Native profiles should use their already-enabled behavior. Trigger the ordinary Talks view and allow seeding to overlap independent peer preparation.
2. Wait for the intended Talk in the author's projected My Talks, correlated to the actual seeded IDs and author. Confirm the Talk is a complete created row and initially disabled. Where a case asserts the complete starter catalog, wait for all ten IDs and graph persistence. A missing or partially seeded catalog is a failing readiness check with diagnostics. Do not silently create a substitute or clear the one-time marker.
3. Resolve a named catalog selection using the author's actual UI language, expected type and known question structure. Return its real `talkId`, title, author, content identity and answer graph. Avoid positional assumptions about rendered rows or catalog ordering. Use the real answer IDs and `isMatch`/`isIgnore`/`nextQuestionId` relationships to drive the normal response modal, including both steps of a short Flow. Keep the actual reply mode (`manual` or `auto`) required by the journey.
4. Switch on only the selected authored Talk through its normal OUT-row Broadcast control. Verify the durable enabled state and that other starter Talks remain off. For an automatic-exchange case, allow the normal scheduler to deliver it; for cases which already use the bounded explicit delivery helper, retain that path and its existing ACK checks. Never inject an incoming Talk or fabricate a match to speed up a case.
5. Verify receipt against the real sender and the authored graph ID or its known app-ID alias, including absence before the intended send. Reuse/improve the existing incoming-row and modal helpers, which currently have title-based fallbacks. Starter titles repeat between users, languages and runs. A title-only match can select a local starter, an earlier copy or another sender's row. Keep separate test identities and hub state per journey.

Pilot native-app/42's second case, **public Talk reaches a new peer after the sender Activity closes**, with `Meet for coffee?` or `Dog lovers`. This requires a public authored Talk but no bespoke questions or answer path. Publish it before closing the author, verify the node's persisted Broadcast On state, launch the newcomer only after closure, then assert exact delivery and provenance. Compare timing against the existing version. This pilot also establishes whether a recipient that has its own copy of the same starter can reliably distinguish the received copy.

## Phase 2 — Replace repeated setup where the semantics fit

| Android case / shared journey | Proposed starter selection | Assertions retained |
|---|---|---|
| 38 J-TALK-05 blocking | Two different short Flows, e.g. coffee then dogs | Positive delivery before block, both-sided block state, no delivery of the new Talk after block during the existing observation window. Confirm the first is disabled or already delivered. |
| 38 J-TALK-04 mismatch | Coffee or dogs, an ignore answer on the first question | Real response is stored as mismatch for the correct question and Talk, no match or conversation on either side. Keep the existing negative observation. |
| 37/39 match/chat and signed exchange, also the shared setup in 45/47 | Coffee or dogs, all positive Flow answers | Actual delivery, terminal match, both devices' conversations, direct P2P, DM, graph event/outcome, signature verification and tamper detection. Keep the user-authored variant in dedicated authoring coverage and at least one complete editor-to-match journey. |
| 42 J-AUTO-01 | Short Flow | Private before publication, row toggles on, sending indicator, real automatic arrival, Auto answer and match. Complete the whole Flow, with the same automatic-mode choice. |
| 42 J-AUTO-02 and 48 unattended chatbot answer | Matching localized catalog Flow on both actors, with actual self-answer preferences | Alice explicitly teaches each required answer, Bob publishes, Alice's chatbot (including closed Activity in 48) answers without a recipient UI action. Preserve separately authored unknown-question control and chatbot-off control. Convert only after verifying identical question semantics and fresh preferences; retain the custom fixture for mixed UI languages or genuinely novel questions. |
| 28 sleeping receiver | Private coffee/dogs Flow enabled after the receiver sleeps | No activity notification before publication, actual Android notification under the current idle mode, wake and exact incoming Talk ID. Keep a Tag-specific sender variant if needed to preserve notification behavior for Tags. |

Parameterize the source of the prepared Talk at the shared journey boundary rather than rewriting duplicate code across physical, phone-path and browser tests. Keep the initial pilot specific to Android. Extend the successful shared options to phone-path/02, /04, /14, /25 and /26 and browser staged/98 and /99, selecting cases that exercise transport or recovery and preserving the authoring case. The preparation phase must account for the full catalog seeding cost in the browser; adopt it there only if the end-to-end timing benefits or it supplies distinct starter-publication coverage.

## Phase 3 — Additional candidates after the pilot

- Native-app/29 cellular delivery currently creates a Tag in each direction and proves a matching response and P2P DM across carrier NAT. The authored starter catalog has no standalone Tags. Trial a short starter Flow for one cellular variant while preserving the existing Tag coverage on the other variant, or trial a genuinely adopted starter interest tag with positive peer-delivery and graph assertions. Choose separate content per direction. Retain the same two network configurations, transport assertions and response semantics. A local starter-tag row must never satisfy the arrival assertion.
- Native-app/11 directional exchange and native-app/13 and /30 Nearby ring/resync similarly use Tags. The ring helper already creates through the ordinary app event rather than the editor, and multiple peers may use the same starter titles. Leave these unchanged initially. Evaluate distinct starter selections only if the transport remains the measured behavior, exact sender provenance can be asserted and the unique simultaneous deliveries, offline retry, background delivery and Tag coverage are preserved. Keep separate Talks for the background and offline sends so an earlier arrival cannot satisfy a later delivery assertion.
- Native-app/50 needs an attached file shared on a match. A starter may be the base for an edit-and-attach variant, but the existing case supplies a new file and tests actual attachment, match, sharing and deduplication. Keep that real editor/attachment work. Native-app/32 mixed-release has distinct protocol-gated, reply and restart Talks across release fixtures; leave its version-sensitive fixtures unchanged during this optimization.
- Native-app/44's delete-answer journey can reuse a starter Flow after the matching pilot, provided it deletes the actual exchanged answer and verifies the author's removal. Preserve the separate authored Tag inputs for its finger-swipe gesture checks.
- Once the generic pilot is established, review host transport-only tests that repeatedly call `createSimpleFlowTalk` or `matchIntoConversation`. Favor DM, graph and reconnect setup. Route and survey starter variants (restaurant survey, job seeker, reciprocal deal) can later exercise existing real scenarios, provided the differences in branching, choices, thresholds, sample facts and built-in match parameters do not remove tested behavior. The buy and sell starters currently use different items, so they are not a matching pair as supplied.

## Coverage that stays specifically authored

Keep native-app/07 authoritative editor commit and its graph assertion. Preserve actual creation, editing, validation, revision/withdrawal, cancellation, attachment upload, content-specific matching, custom questions, gesture and Tag-specific cases wherever those actions are the test objective. Keep the full stage1/87 and stage2/102 starter tests, starter catalog unit coverage, and starter-interest similarity/J-AUTO-03 tests. Keep the standalone 43–45 scheduling policy and standard sweep case count unless changing coverage is separately agreed.

## Measurement and completion criteria

- Record startup-to-seed-ready, selecting/publishing, receiving, responding, matching and total job time. Include browser seeding overhead and all cleanup. Use the archived `android-full-20261220-084126.timing.json` and `382-duration-corrected-20261220-084125/sweep.log` as the initial physical reference. Retain existing measurements such as `[journey]`, `[auto-exchange]` and the per-job runner report.
- Repeat the pilot and a representative matching journey on P30/C10 and an eligible legacy/modern pairing to catch language, content identity and WebView issues. Compare to the custom-fixture cases under the same roles, network and build. Promote only reliable changes with a measured duration benefit, and retain a custom fixture if the catalog causes extra work or ambiguity.
- After the selected conversions, run `npm run test:all` and the unfiltered `npm run test:android:full` on all five phones with the existing safe pair scheduling. Require all scheduled cases and portable-core parity to pass. Report skips and existing configuration exclusions, update OPEN-129 with comparable timings, and preserve the current 1,958-ID unit floor. The 10-minute target remains a separate full-sweep benchmark; removing the editor work alone will not eliminate the serial network journeys.

## Phase 1 results — 2026-12-20

The shared broadcast helpers now accept explicit Talk IDs, and legacy batch publication keeps unselected starters private even while seeding is in progress. The starter fixture resolves the actual author, app Talk ID and graph Talk ID. It selects coffee/dogs according to the UI language, waits for all ten persisted starters, uses the normal Broadcast switch and checks the remaining starters' disabled state. Native-app/38's mismatch and block scenarios and native-app/42's closed-sender scenario use these fixtures. Stage2/102 checks that the legacy publication helper leaves the starters private. The other match/chat and attachment journeys retain their custom Talk creation with scoped delivery.

The five-phone run `android-full-20261220-213013` passed **50/50 cases and 69/69 runner steps in 31m34s**, compared with 34m19s at baseline (2m45s, 8.0% faster). Both runs used conservative single-pair scheduling. The selected job durations below include setup and teardown, so the comparison also captures ordinary device and network variation.

| Measured job or step | Baseline | Pilot qualification | Reduction |
|---|---:|---:|---:|
| Match/chat broadcast step (one Talk, one receiver) | 29.9s | 13.3s | 16.6s |
| Match/chat and stopped-receiver recovery job | 99.7s | 87.6s | 12.1s |
| Signed exchange job | 81.1s | 63.8s | 17.3s |
| Mismatch job | 72.1s | 61.6s | 10.4s |
| Blocking job | 125.6s | 79.4s | 46.2s |
| Automatic exchange and closed-sender job | 170.7s | 155.2s | 15.5s |
| Unattended match/share job | 107.6s | 96.4s | 11.2s |
| **Full Android sweep** | **34m19s** | **31m34s** | **2m45s** |

The pilot's starter selection took 104–289ms after bootstrap, and publication took 2.6–3.4s. The match/chat broadcast step reproduced at 13.2s and 13.3s on two runs, with one Talk and one receiving identity each time. The blocking pilot sent exactly one new starter to the intended receiver through the scoped delivery helper and retained its no-arrival assertion. The closed-sender recipient had its own local starter with the same content CID, and the test verified the real sender and authored graph identity of the received Talk.

The initial partial sweep encountered an M10 permission-control readiness failure and was interrupted during cellular exchange. The location re-ask spec now polls Android's actual Allow/Deny controls, avoiding unnecessary repeated UI dumps. Both focused cases and the full gate passed. The next attempt failed before Talk creation because the interrupted cellular gate had left P30 without Wi-Fi. A LAN readiness recovery re-established Wi-Fi and host connectivity on all five phones, after which the full run passed. Add automated interrupted-radio recovery to the next sweep improvement.

The final host `test:all` passed in **17m14s**, with 4,534 Jest tests passing, 15 expected skips, and all scheduled E2E phases including phone-path and cross-browser passing. An earlier run also passed in 17m55s. The intermediate host retry timed out in the existing stalled-hub GUI responsiveness test; that case passed in 1.6s on the final run. Host Node and Chromium portable Jest each passed 1,957 tests with one expected skip, and embedded Node and all five phone portable-core gates passed. The standard Android sweep retained its existing exclusions for desktop/phone legs, standalone specs 43–45, and unconfigured TechSupport recovery.

Timing evidence: `test-logs/android-sweeps/android-full-20261220-213013.steps.jsonl`, `android-full-20261220-213013.timing.json`, `starter-talk-full-lan-ready-20261220-213012/sweep.log` and `starter-talk-host-retry-20261220-213837/test-all.log` under the same directory. The remaining Phase 2 conversions, shared setup, and safe pair overlap are open.

## Phase 2 — Shared matching and blocking sessions (2026-12-20)

The full sweep now performs the match/chat, stopped-receiver recovery and signed-chain gates on one initially clean pair of phones. It publishes the production-seeded coffee Flow through the ordinary switch and answers both questions using their actual continuation and match IDs. Receipt is checked by the sending identity and authored graph ID, then the corresponding incoming cluster is opened by its identity key. The signed acknowledgements are verified on the live graph links before recovery restarts the receiver. The real stopped-device signature tamper is performed last, and the restarted device must report the exact bad sequence. The three cases and their assertions remain scheduled. Spec 39 remains directly runnable with its own authored fixture, and the sweep's `ANDROID_SWEEP_ONLY=match-chat` or `signed-chain` selections use the independent setup. Selecting both runs the shared session.

Mismatch and block share one initially clean hub and pair. Bob refuses tennis on its first question, and the author withdraws that Talk through the Broadcast switch after the existing mismatch and no-conversation assertions. Coffee is then delivered as the pre-block control, and dogs is published after blocking, with the original acknowledgement, absence and bilateral block assertions. Each case is still reported individually. The room-leave case has its own fresh hub and pair. Selecting only `mismatch` or `blocking` still exercises the independent setup, and selecting both exercises session reuse.

The combined match/chain pilot passed all three cases in 1m24s on P30/C10 and 2m00s on M10/FRD. The latter exercised the legacy WebView and the same real sender, two-question response, recovery and tamper assertions. The combined mismatch/block pilot passed both cases in 2m00s on P30/C10. The final unfiltered five-phone run `android-full-20261220-223236` passed **50/50 cases and 67/67 runner steps in 30m15s**. Two independent runner launches were consolidated, preserving the total case count and standard exclusions.

| Measured work | Original baseline | Phase 1 | Phase 2 |
|---|---:|---:|---:|
| Match/chat broadcast step | 29.9s | 13.3s | 2.5s |
| Match/chat, recovery and signed chain jobs combined | 180.8s | 151.4s | 83.6s |
| Mismatch and block jobs combined | 197.7s | 141.0s | 112.3s |
| **Full Android sweep** | **34m19s** | **31m34s** | **30m15s** |

The shared match and mismatch jobs saved 96.5s compared with Phase 1. The entire sweep saved 79s (4.2%) compared with Phase 1 and 244s (11.8%) compared with the original baseline. The difference comes from variation in the remaining jobs, which use the same coverage and conservative pair scheduling.

The final host `test:all` passed in **19m34s**, with 4,534 Jest tests passing and 15 expected skips, all browser phases, cross-browser smoke and all phone-path shards. The preceding attempt had an existing asynchronous handshake unit race and stalled-hub conversation test timeout. Both passed on the retry using `TEST_ALL_PREFIX_OVERLAP=0` and `PW_WORKERS=6`, which completes static checks before starting browser workers and reduces light-phase concurrency. There were no test exclusions added. Android host portable parity and all five device gates passed, with the same portable unit floor. The host snapshot's source and test files were verified identical to the working tree.

Android evidence: `test-logs/android-sweeps/android-full-20261220-223236.steps.jsonl`, `android-full-20261220-223236.timing.json` and `starter-session-reuse-full-20261220-223236/sweep.log` in the same directory. Host evidence: `starter-session-reuse-host-retry-20261220-224835/test-all.log`. Focused evidence is in `starter-match-chain-pilot-20261220-222353/`, `starter-match-chain-legacy-20261220-222939/` and `starter-mismatch-block-pilot-20261220-222711/`. The remaining candidates include the unattended starter preference fixture, reusable attachment setup where the original match semantics remain intact, radio recovery, and safe overlap of independent pair jobs.

## Phase 3 — Unattended preference, attachment and radio recovery (2026-12-20)

The unattended-answer and raw attachment-serving gates use one clean pair and one uninterrupted closed-Activity interval. Alice edits her existing private coffee starter through the normal editor to teach her chatbot both positive answers. Before closing, the test checks that the graph chatbot resolves both actual answer IDs in Bob's matching starter, that Bob's Talk has not arrived, and that there is no existing conversation. The two original catalog entries have distinct authored graph IDs despite sharing a content CID. Bob publishes his own starter only after the Activity closes and the raw file fetch completes. The test verifies the exact matched Talk and responder, the same running node PID, and the conversation when Alice reopens. The custom-question path stays available for differing UI languages and the host's unknown-question and chatbot-off cases retain their existing fixtures.

Raw attachment serving still verifies both content services run in the embedded nodes, a fresh CID is absent on Bob before closure, and the file fetched with Alice's Activity closed has the exact expected bytes. Each gate has its own Playwright case. Spec 49 is still runnable independently and filtered sweeps can select either original job or both for the shared session. The separate match/share gate retains a newly authored and attached Talk, publishes it using its normal Broadcast switch and waits for the real incoming Talk ID before closing the author. Actual answer, node-local file retention and exactly-once share assertions are unchanged.

The focused shared unattended pilot passed both cases in 1m07s, with two-question preference teaching in 1.8s and file fetch in 237ms. The standalone automatic-publication match/share pilot passed in 1.4m, with publication-to-receipt at 6.8s. The initial full attempt completed the combined unattended job in 58.9s (Phase 2 total 96.7s) and match/share in 75.9s (89.5s), but failed Place refusal and skipped its two dependent cases. Its 28m49s elapsed time is an incomplete measurement.

The sweep now verifies IPv4 WLAN readiness on its reserved journey phones before APK/fixture preparation, restores Wi-Fi left disabled by an interrupted cellular test, or restarts an enabled disconnected radio once so Android can reconnect to its saved network. Healthy phones are left alone. The focused recovery brought P30 back from disabled Wi-Fi and verified its connection to the host in 7.9s. The first full run's already-connected five-phone check took 135ms. If a saved network cannot reconnect within the recovery window, the sweep reports the device and required reconnection before starting costly APK work.

The initial full Place refusal failure exposed a late native GPS fix which could replace a directly pinned fixture and a repeated-floor precision error in the hub's signed Place anchor validation. The app now respects the existing `locationPinned` state for late GPS success and failure, and the hub validates the point within the anchor's half-open bounds. A signed boundary at 37.41 previously rounded down to the neighboring cell, and the regression verifies acceptance in its own cell and rejection in the adjacent cell. The physical Place test also checks its actual pinned test coordinates before submission. All four focused Place refusal cases passed in 2m24s after the fix. The renewed host `test:all` passed in 19m34s, including 4,535 Jest passes and 15 expected skips, all E2E phases and phone-path. The host snapshot's source and test files were verified identical to the working tree.

The final five-phone run `android-full-20261221-025748` passed **50/50 cases and 67/67 runner steps in 29m36s** (39s faster than Phase 2, 4m43s or 13.7% faster than the original 34m19s baseline). All four Place refusal cases passed, and the same five device portable-core suites and host parity passed. Standard exclusions are unchanged. The single-closure job consolidation removes one runner step and LAN readiness adds one.

| Measured work | Phase 2 | Phase 3 qualification |
|---|---:|---:|
| Unattended chatbot plus raw attachment serving | 96.7s | 66.3s |
| Unattended match/share | 89.5s | 76.9s |
| Full Android sweep | 30m15s | 29m36s |

The two unattended jobs saved 43.3s. The healthy LAN check took 93ms. Timing evidence: `test-logs/android-sweeps/android-full-20261221-025748.steps.jsonl`, `android-full-20261221-025748.timing.json`, `starter-unattended-full-final-20261221-025748/sweep.log` and `starter-unattended-host-final-20261221-025358/test-all.log` in the same directory. Focused evidence is in `starter-unattended-pilot-20261220-231531/`, `unattended-share-auto-pilot-20261220-231717/` and `place-anchor-recovery-20261221-025358/`.

## Next phase — Qualify isolated pair overlap

The 29m36s measured run consumed approximately 80.4 aggregate phone-minutes in scheduled physical journeys and portable parity, excluding APK build/install and restoration. That workload implies a 16.1-minute lower bound on five phones before the serial exclusive phases and other prerequisites. P30 and C10 each carried about 24 phone-minutes, compared with 9.6–11.4 minutes on each other phone. Further scheduling improvements should target this imbalance and continue removing repeated preparation.

1. Pilot the Place lifecycle and Place refusal jobs alongside a separate independent pair on four reserved phones. Their own release-capacity hubs and LAN-discovery isolation already exist. Disable the independent Place pair's BLE discovery for this pilot as well, where it does not exercise BLE itself. Retain the two Place jobs' shared cell-resource exclusion, mixed-release and match/chat exclusivity, and offline/online Nearby group constraints. Confirm each pair actually discovers its intended peers and no foreign identities interfere.
2. Extend the existing scheduler's conservative pair limit only for explicitly qualified isolated jobs. Keep enough eligible phones available until the overlapping work is assigned, since the current early finalization policy can retire three phones while there is still useful paired work. Exercise the scheduler's resource, dependency, radio-group and early-finalization constraints.
3. Measure the full sweep with the same cases and continue investigating repeated bootstrap, automatic exchange and remaining wait intervals. The 10-minute target requires less than 50 aggregate phone-minutes even at perfect utilization. Qualify the isolated overlap and any subsequent changes with both complete test commands.
