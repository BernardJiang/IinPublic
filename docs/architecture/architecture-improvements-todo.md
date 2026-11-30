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

## A — Establish the baseline and failure contracts

- [ ] Inventory current browser-worker and native-node hosts, supported versions, command and
  intent lifecycles, adapter fallbacks, and existing restart/cross-window coverage. Run the current
  full suite and retain commit, dirty state, build identity, versions, results and skips.
- [ ] Document the guarantees actually provided by each effect: local acceptance, persistence,
  dispatch, remote storage, peer acknowledgment, retry, duplicate handling and terminal failure.
  Include an event/state diagram and identify ownership during host disconnect and replacement.
- [ ] Specify failure injection and acceptance checks for each subsequent slice; preserve current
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
  Still open in the kernel itself: intents are never pruned, `pending()` without an id lists and
  reads every intent ever written, and one device-wide claim lane serializes every claim.
- [ ] Investigate whether a transient capability-probe failure or a replacement host can leave a
  cached unsupported result in `src/web/services/durable-mailbox-transport.ts`; distinguish this
  possible risk from a reproduced failure. Review the corresponding adapters as well.
- [ ] Design and implement any verified fix with bounded retries, host-generation-aware capability
  state and explicit fallback rules as appropriate. Test transient probe failure, reconnect,
  expired leases, crash before/after remote acceptance, retry backoff, duplicate delivery, and
  recovery when the initiating window closes. A fix is complete only when browser and native-host
  tests demonstrate its guarantees and compatibility.

## C — Clarify delivery state and observability

- [ ] Design typed internal states for local journal acceptance, remote mailbox storage, peer
  acknowledgment, retry and terminal failure, including unknown outcomes and older peers. Map
  existing APIs and UI behavior before changing contracts; define ordering and retention rules.
- [ ] Add privacy-preserving diagnostics for intent age, attempts, lease ownership and last error
  category without logging plaintext, keys or unnecessary peer identifiers. Do not expose internal
  implementation details as product UX. Test state transitions and mixed-version fallback.
- [ ] Prove the semantics with end-to-end offline, restart and duplicate-delivery journeys from
  OPEN-121, including receiver-side assertions and a real-device stopped-receiver case.

## D — Reduce coordinator coupling selectively

- [ ] Inventory the remaining `IinPublicApp` responsibilities and choose cohesive extractions based
  on measured maintenance or reliability problems; preserve behavior and existing compatibility
  hooks. Avoid an extraction solely to reduce line count.
- [ ] Define narrow typed ports and ownership, lifecycle and teardown for each approved extraction.
  Keep portable core independent of web adapters, prevent runtime-to-coordinator imports, and
  ratchet the existing line and explicit-`any` budgets rather than weakening them.
- [ ] For each slice add focused boundary/lifecycle tests, run affected journeys and update the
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

- [ ] Design reproducible build provenance that binds source and dirty state to web, embedded node,
  Android artifacts and test results; reject stale artifacts and retain reports on failure.
- [ ] Define CI runner preflight, isolation, cleanup and artifact retention for browser, desktop and
  Android jobs. OPEN-12 requires owner-provided and hardened runners; do not register or deploy
  them without the necessary access and promotion.
- [ ] Document release gates for full suite, physical Android, mixed versions, unplugged battery,
  carried field tests, custody and external review. Automated or USB-attached results must not be
  represented as completing physical or independent-review gates.

## Completion criteria

- [ ] A–D are complete with design decisions, implemented changes where warranted, tests and
  measured evidence; E and F are completed only if separately promoted and their dependencies met.
- [ ] Run appropriate type, lint, unit, integration and end-to-end checks, record skipped or blocked
  gates honestly, and update the canonical issue and coverage matrix. No release, tag, deploy or
  upload is implied by completing this plan.
