# Durable effects: current behavior and failure boundaries

## Current hybrid and recovery boundaries (2026-12-21)

The sections marked historical below describe earlier implementations and measurements. The
current Talk and Nearby adapters start the external action alongside the journal write. They use
existing intent state and lease fields with an additive `domain-initial-lease-v1` capability, so a
new intent is reserved atomically as it is written. A new intentional Talk broadcast has a fresh
command ID; retries retain the same intent. Mailbox delivery remains journal-first.

A Talk call waits for the journal result before returning; the offer may already have happened if
that result fails. Nearby returns after the local effect and reports later journal failures through
its error port. A process killed before the parallel write finishes can perform an effect without a
recoverable intent. Neither journal acceptance nor an offer proves that a peer received or saved it.

New Talk and Nearby recovery claims only the new versioned command namespace. Earlier pending
intents are retained, not automatically replayed or deleted; their migration remains open. Older
hosts without the atomic-lease capability run these effects directly. Nearby reconciles recovery
against the current page's reconstructed desired state and abandons superseded actions; this is
not a persisted globally ordered desired-state record across competing pages. A matching identity
must be available before an intent can be reconciled. Mixed-version coordination, conflicting
page desires, physical-phone performance, and a full run on the integrated commit remain open.

When a live page's Nearby stop fails, its lifecycle retains the pending local runtime cleanup.
Its recovery drain retries that cleanup even if a different page abandons the journal intent
because its own desired state is running. This retry is page-local and needs that page to remain
alive; it does not make desired state globally ordered or recover an in-memory runtime after the
owning page has closed.

On the current host, a claim also checks that the committed command includes the intent at its
recorded index and that its effect payload matches the command's canonical input. Failed intent
write batches settle before the command lane accepts a retry. A partial write can still leave
inert records on disk; they are not automatically removed. A corrupt or overwritten intent is
not dispatched by the updated kernel or automatically repaired. Bounded aggregate diagnostics
count uncommitted and mismatched records without exposing IDs or payloads; an uncommitted record
can also be a normal in-progress write, so a single count does not establish corruption. Older
hosts omit these counts and lack the claim checks, so a downgrade does not provide
the same guarantee. An uncertain storage timeout can still complete later at the storage layer;
the payload check prevents a mismatched effect from being claimed by an updated host, not loss of
availability if a valid intent is overwritten.

The current kernel canonicalizes the JSON-persisted command before entering its write lanes and
uses that same detached snapshot for every intent. In particular a Date supplied through a
browser worker's structured clone becomes an ISO timestamp in both the committed command and
intent. Previously the command's property sorter converted Dates into empty objects, even though
the intent was serialized with the original timestamp; a subsequent recovery claim could reject
the valid Talk as mismatched. Command IDs derived from the persisted JSON retain their format.
Earlier mismatched records remain inert and are visible through the existing aggregate counts.

Receipts now verify the stored intent against its committed command before accepting a state
transition, including an idempotent terminal acknowledgment. Command completion requires every
authorized intent to have a matching terminal record. If the last intent was written successfully
but the final command update failed, replaying the same command or receipt completes the journal
without executing the external effect again. The regression cases model process replacement,
uncommitted and overwritten intents, and the structured-clone Date serialization boundary.


Historical baseline: 2026-11-29, source commit `fe650875`, before the architecture follow-on changes.
This describes observed code contracts, not an independent assurance of delivery. The browser
worker and native device-node expose the same core protocol; `DeviceGraphHostFacade` supplies the
currently connected requester to web adapters. The host's `DomainCommandKernel` stores commands
and intents in the device graph. Page or native-facing adapters perform external effects.

The browser host uses a SharedWorker where available and an elected dedicated worker otherwise;
ownership, handoff and browser support assumptions are documented in
`docs/design/device-core-architecture.md`. Android runs the embedded device node on Node 18 and
the app page in WebView. The supported-device test matrix, including older WebViews, is tracked in
`docs/testing/android-core-test-plan.md`. The recent stopped-receiver check used Android 10 and 14;
it is not evidence for every supported OS or browser. A host is the lease authority only for its
own kernel instance; page adapters execute effects and cannot recover while all suitable pages or
native adapters are absent.

```text
page adapter -> capability probe -> execute command -> write intents -> ready command
                                                              |
                         claim/lease <- pending intents <------+
                              |             ^
                         external effect    | retry / expired lease
                              |             |
                      receipt: success / retry / abandoned
```

The kernel fingerprints canonical command input, serializes execution by aggregate and serializes
claims within one kernel instance. An intent is eligible only when its command is ready, its retry
time has arrived and no unexpired lease owns it. A receipt must name the lease owner unless the
intent is already terminal. A crash after external acceptance but before a success receipt can
repeat the effect after lease expiry: delivery is at least once, not exactly once. Consumers and
remote endpoints must deduplicate. A lease excludes concurrent claims through the same host
kernel; it does not by itself prove exclusion across independent kernels sharing storage.

| Effect | Journal and external work | What the adapter currently reports | Recovery boundary |
| --- | --- | --- | --- |
| Mailbox | An already-encrypted envelope is journaled, then posted by the page transport. | `stored: true` also covers an intent owned by another claimant or already complete; it does not always mean the remote mailbox confirmed storage in this call. | Failed posts return to pending. A drain is requested on host connection and foreground recovery; actual execution needs a live adapter. |
| Talk | The Talk and audience are journaled; page transport performs mesh/graph fanout. | The boolean comes from the delivery adapter. If an intent is not claimed, the wrapper returns true; a nonthrowing false result is still acknowledged by the current runner. | Exceptions are requeued; replay uses the journal and requires a live page adapter. Receiver idempotency remains necessary. |
| Nearby | Start, stop and refresh are journaled before radio/runtime adapters run. | Completion means the adapter returned or the intent was not claimed; it does not imply a peer was discovered. | Exceptions are requeued; lifecycle and native/browser availability govern replay. |

When no core is available or capability detection says unsupported, these adapters use their
legacy direct paths. The current probe catches any error as unsupported and caches that result in
the adapter instance. This is a concrete code path requiring failure-injection verification: a
transient error may select direct delivery for later calls, and a replacement requester may inherit
the old result. The direct path does not create a domain intent. Existing callers and older hosts
depend on compatibility fallback, so an unsupported response must be distinguished from transport
failure before changing behavior.

DM peer acknowledgment is a separate protocol from mailbox storage. The receiver sends `dm-ack`
on frame arrival before durable message ingestion; it confirms arrival at that app, not a
completed disk write. If acknowledgment times out, the sender also queues the message to the
mailbox; message IDs provide deduplication. A peer without acknowledgment support can therefore
produce a mailbox copy. Local display, journal acceptance, mailbox storage and peer acknowledgment
are distinct observations and must not be collapsed into a single durable-delivery claim.

## Failure-injection acceptance cases

- A transient capability request error must not permanently pin a modern host to the legacy path;
  a genuine older-host response must retain compatibility. Replacing the requester must reprobe.
- Interrupt between intent and command writes, between commit and claim, after remote acceptance
  and before receipt, and while a lease is held. Restart or expire the lease and assert bounded,
  deduplicated recovery on the browser-worker and native-node paths.
- Exercise two consumers, lease expiry, retry backoff and rejected/unknown receipts; assert no
  an uncommitted effect is not represented as durably recorded and no failed attempt is represented as remote confirmation.
- Record actual states and error categories without ciphertext, plaintext, keys or peer IDs in
  diagnostic output. Verify offline, restart and mixed-version behavior on the receiver's side.

Existing focused evidence lives in `src/test/unit/domain-command-kernel.test.ts`,
`durable-mailbox-transport.test.ts`, `durable-talk-delivery.test.ts`, and
`durable-nearby-actions.test.ts`; the earlier four-phone and restart results are recorded in
`docs/completed.md`. Those tests do not by themselves establish every failure case above.

## Historical follow-on implementation (2026-11-29)

- Capability probes now share in-flight work, cache definitive answers per requester, retry
  transient failures, and reset on host reconnection. Only an explicit unknown-request response
  or a valid capabilities response without the feature chooses the legacy path; an unavailable
  core still uses the existing direct fallback.
- New mailbox and Talk command IDs use SHA-256 over the JSON-persisted full input, preventing the
  partial-input collisions observed in the baseline. Exact inputs remain replayable. Earlier
  command IDs remain drainable; an old and new command can both execute, so remote envelope-ID
  and graph deduplication are still required. Mailbox retries within one call reuse ciphertext.
- Claim and receipt transitions are serialized per command within one kernel, and command-ID
  validation is serialized across aggregates. Batched drains isolate per-intent failures; a failed
  receipt leaves its lease to expire without stranding other claimed work. Untargeted claims rotate
  through ready work per kind filter so a full retrying batch does not continually hide later work;
  the cursor is in memory and restarts from the beginning on host replacement. Talk's internal
  outcome now distinguishes an inapplicable audience from retryable transport unavailability. An active page
  attempts due recovery on connection and every 60 seconds, and foreground recovery still runs
  immediately; the periodic attempt is suspended while hidden and stopped on teardown. This adds
  up to three local core pending queries per active tick, which needs long-running performance and
  battery assessment. It is not a guarantee of background execution after all pages close.
- `DeliveryObservation` distinguishes journal acceptance, mailbox endpoint acceptance, peer
  acknowledgment on arrival, retry, terminal failure and unknown outcomes. Mailbox return values
  now carry an observation where known. Endpoint acceptance can be from an embedded node whose
  relay forwarding is asynchronous; it is not proof the hub or recipient has stored the message.
  Existing boolean-facing callers retain their compatibility contract.
- `domain.diagnostics` is an opt-in, bounded aggregate scan (at most 500 records). It reports
  counts, lease status, pending age where creation time is known, age since the last update,
  max attempts and coarse error categories; older intents without creation timestamps are counted
  as unknown rather than assigned invented ages. It returns no payload, peer identifier,
  lease-owner name or raw error. A truncated or concurrent
  scan is only a partial, point-in-time observation, not a complete inventory.

The new command IDs cannot make a cross-version or post-consumption replay exactly once, and a
retry after a new invocation can create another encrypted envelope with the same logical ID. The
receiving handlers and mailbox must remain idempotent. The stopped-app path passed on two Android
devices; mixed-version testing, long-run performance and the full post-change suite remain release gates.

## Observation ordering and retention

An observation is evidence from one call, not a persisted, monotonically advancing delivery status.
`journaled` establishes that a local command exists; it does not say that a lease is currently
pending, or that the endpoint has received an envelope. `mailbox-stored` is emitted by the HTTP
mailbox client only when the contacted endpoint returns 201. An embedded endpoint can still be
forwarding to its hub. A legacy transport that only returns `stored: true` has no corresponding
endpoint evidence, so the durable wrapper reports `unknown` while preserving the old boolean.
If a transport supplies its own observation, the wrapper preserves it rather than strengthening it.
The DM send path still uses the legacy `stored` boolean to decide whether to continue and logs the
available observation; it does not show the internal state as product UI. Thus a successful boolean
can represent local journal acceptance rather than confirmed endpoint storage.

`peer-acknowledged` is reserved for arrival at a peer before durable ingestion. It is independent
of mailbox acceptance: direct and mailbox routes can overlap, and neither observation orders or
implies the other. `peer-acknowledged`, `retry-scheduled` and `terminal-failure` are reserved
internal states and are not currently emitted as observations. In particular, a lost receipt and
a terminal command can both produce an idempotent acknowledgment response and do not establish
which transition occurred.
An absent observation from an older caller or transport must be treated as unknown.

The mailbox event and return value retain observations only for their call; there is no observation
history, total ordering, or reducer that may infer a later state. The host separately retains
command and intent records, including terminal records, with no automatic compaction in this slice.
The aggregate diagnostics scan is bounded and can omit records; it is not an audit log or a
retention guarantee. A future durable history or compaction policy needs its own privacy, expiry,
mixed-version and replay design.

## Recovery trace in the follow-on implementation

The page's `DeviceGraphRuntime` attaches either a worker requester or an embedded-node requester;
`DomainCapabilityProbe` asks that particular requester for `domain-command-v1`. A definite legacy
response selects the existing direct adapter, while a transient probe error is returned to the
caller rather than cached as unsupported. Reconnection invalidates the probe generation. A missing
host retains the existing direct fallback, so it is not a journal guarantee.

For a supported host, the three adapters stage a v1 command through `domain.execute`, then ask
`domain.pending` to lease its intent. The host writes intents before publishing the ready command;
an incomplete command is not eligible. Claims and receipts use the same command lane, while
aggregate lanes preserve command ordering. A claim has a bounded lease and an attempt count;
new adapters give each claim a distinct owner. A different live page, a reconnecting page, or a
replacement host can claim pending or expired work. The single-kernel lane is not a distributed
lock for two independent hosts writing the same storage.

| Adapter | Staged data and external action | Receipt and later recovery |
| --- | --- | --- |
| `DurableMailboxTransport` | The caller supplies an already encrypted envelope; the adapter stages it before calling the page's mailbox HTTP transport. New command IDs cover its complete persisted input. | A successful post is acknowledged as succeeded. A rejected post or exception is acknowledged for retry when the core is reachable. A lost receipt can leave the old lease until expiry and can cause a duplicate post. |
| `DurableTalkDelivery` | The Talk, audience and delivery options are staged; the page's mesh/graph adapter offers to eligible recipients. New command IDs cover the persisted input. | A non-applicable audience finishes without claiming an offer; temporary unavailability is retried. A repeated offer still relies on graph/receiver deduplication. |
| `DurableNearbyActions` | Start, stop and refresh actions and their optional identity are staged before the page/native runtime executes them. | An exception is retried; replay of a start waits for a matching current identity and available runtime. Completion does not imply a peer was discovered. |

`DurableRecoveryRuntime` asks all adapters to drain when a host connects, on foreground recovery,
and periodically while a page is active. Each adapter coalesces overlapping drains, processes a
bounded batch, and continues after an individual replay failure. Retrying work can remain leased
until expiry when the host cannot accept its receipt. Untargeted claims rotate per kind filter so
a full batch of immediately retrying work does not indefinitely hide later intents; the in-memory
cursor is lost on restart. Older v1 clients can still reuse an owner across attempts, so their late
receipts cannot always be distinguished from a later lease by that same owner.

## Historical qualification evidence and remaining gaps

| Failure or transition | Evidence | Remaining qualification |
| --- | --- | --- |
| Transient capability probe and replacement | All three adapters reject an injected transient probe failure without executing the simulated effect, retry through the actual host, and explicitly reset and reprobe after a surviving-tab switch, dedicated-worker owner replacement or embedded-node restart. Definite older-host fallback is covered in focused tests. | Shared-worker coverage switches tabs while the shared host survives; the injection does not prove every asynchronous reconnect or real effect outcome. |
| Partial journal write and host replacement | A two-process integration test injects a partial write through the embedded core HTTP route and native Gun/Radisk adapter. Shared and dedicated worker tests inject the same failure in the worker, wait for the first intent in IndexedDB, stop the host and retry after replacement. Each verifies the incomplete command stays hidden and retry repairs it. | The node route test does not boot the complete embedded application; these cases do not simulate an OS-level storage failure or prove every partial-write interleaving. |
| Contention, expiry, backoff and late receipts | Kernel and adapter tests cover competing claims, expired leases, backoff and late receipts; the embedded-node test rejects a previous owner's late receipt. | Older clients that reuse a consumer ID retain an ambiguity across attempts; one older build was tested, not every supported version. |
| Effect completes before a lost receipt | Shared-worker, elected-worker and embedded-node tests run mailbox, Talk and Nearby adapters against the real host with simulated accepting endpoint, Talk offer and runtime action, then verify retries. Real-mailbox journeys on those hosts retry an accepted envelope and verify receiver acknowledgment and one copy. Browser and embedded-node Talk journeys reclaim a real offer after a lost receipt and verify one receiver-side Talk cluster. Nearby journeys on all three hosts lose a real refresh receipt and fail the first replay; other journeys fail a real stop or lose a real start receipt, then verify retry and working Nearby. In both browser worker modes, a real-mailbox sender tab closes after acceptance with its receipt held; a surviving tab reclaims and retries the same intent after a test-shortened lease, and dedicated mode asserts an owner reset. | Real Talk and Nearby effects have not been combined with owner replacement. Offer acceptance alone is not peer receipt. |
| Initiating page exits | Both worker modes stage and lease an intent, close the owner tab and recover it from a surviving tab. | Recovery after all pages close depends on a future active runtime; no background execution is promised. |
| Physical and long-running behavior | Two Android devices passed the stopped-receiver journey. | Long-run retry throughput and unplugged battery/field measurements remain separate gates. |

These are scoped observations, not a proof of exactly-once delivery. The open B checklist items
remain open until their host-specific failure cases and mixed-version limits are addressed.
