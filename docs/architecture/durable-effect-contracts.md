# Durable effects: current behavior and failure boundaries

Baseline: 2026-11-29, source commit `fe650875`, before the architecture follow-on changes.
This describes observed code contracts, not an independent assurance of delivery. The browser
worker and native device-node expose the same core protocol; `DeviceGraphHostFacade` supplies the
currently connected requester to web adapters. The host's `DomainCommandKernel` stores commands
and intents in the device graph. Page or native-facing adapters perform external effects.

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
  uncommitted work executes and no failed attempt is represented as remote confirmation.
- Record actual states and error categories without ciphertext, plaintext, keys or peer IDs in
  diagnostic output. Verify offline, restart and mixed-version behavior on the receiver's side.

Existing focused evidence lives in `src/test/unit/domain-command-kernel.test.ts`,
`durable-mailbox-transport.test.ts`, `durable-talk-delivery.test.ts`, and
`durable-nearby-actions.test.ts`; the earlier four-phone and restart results are recorded in
`docs/completed.md`. Those tests do not by themselves establish every failure case above.

## Follow-on implementation under qualification

- Capability probes now share in-flight work, cache definitive answers per requester, retry
  transient failures, and reset on host reconnection. Only an explicit unknown-request response
  or a valid capabilities response without the feature chooses the legacy path; an unavailable
  core still uses the existing direct fallback.
- New mailbox and Talk command IDs use SHA-256 over the JSON-persisted full input, preventing the
  partial-input collisions observed in the baseline. Exact inputs remain replayable. Earlier
  command IDs remain drainable; an old and new command can both execute, so remote envelope-ID
  and graph deduplication are still required. Mailbox retries within one call reuse ciphertext.
- Claim and receipt transitions are serialized within one kernel. Talk's internal outcome now
  distinguishes an inapplicable audience from retryable transport unavailability. An active page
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
  as unknown rather than assigned invented ages. It
  it returns no payload, peer identifier, lease-owner name or raw error. A truncated or concurrent
  scan is only a partial, point-in-time observation, not a complete inventory.

The new command IDs cannot make a cross-version or post-consumption replay exactly once, and a
retry after a new invocation can create another encrypted envelope with the same logical ID. The
receiving handlers and mailbox must remain idempotent. The stopped-app path passed on two Android
devices; mixed-version testing, long-run performance and the full post-change suite remain release gates.
