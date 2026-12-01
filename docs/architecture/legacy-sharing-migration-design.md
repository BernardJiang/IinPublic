# Legacy sharing migration: design inventory (OPEN-103)

Status: design preparation, 2026-11-29. Implementation remains deferred. The adopted privacy
policy in `docs/design/data-sharing-privacy-rules.md` is authoritative; this document does not
authorize replication changes, deletion, backfill or publication of historical data.

## Current boundary and outstanding risk

The worker and native node install `src/core/sharing-policy.ts`. Unknown roots default to local;
`local`, `pairs`, `deliveryJournal`, `device-local`, `nodes` and `edges` are private. Signed
owner-private/answer-memory paths, legacy `users/<id>/knownPeople`, and the old full-profile
field are filtered. Incoming records require locally granted read interest before merging.
`pair/`, `room/` and `g/` enforce ciphertext shape, and pair/room Gun traffic is restricted to
configured relays. Ciphertext shape is not authenticity, and the relay can still observe metadata.

`LEGACY_SHARED_NAMESPACES` is the current compatibility inventory, grouped as:

| Group | Existing roots | Design concern |
| --- | --- | --- |
| Profile, presence, discovery | `users`, `user-public-profile`, `user-talk-filters`, `user-tags`, `user-tags-delta`, `tag-index`, `chatrooms`, `block-pairs`, reputation and connectivity bindings | Historical copies and metadata can remain at relays; settings are not uniformly enforced at the boundary. |
| Conversation and signaling | `conversations`, `conversation-wakeups`, `p2p-signal`, `pairTalkResponses` | Legacy metadata and audience rules differ from the encrypted pair/room namespace. |
| Identity and handoff | `identity-links`, revocations, requests, `identity-epub`, `handoff`, `handoff-ack` | Signed authorization, recipient keys and mixed-version recovery must continue to work. |
| Device sync and support | `device-sync-*`, `techsupport-*`, `network-root-techsupport` | Authorization, independently retained envelopes, delegate/recovery authority and audit history require separate threat models. |

The complete authoritative root list is in `LEGACY_SHARED_NAMESPACES`; the table is a grouping,
not permission to add a root. Existing hub/peer copies are not made private by a local filter or a
later migration. Deleting from this device cannot recall data already replicated to others.

## Root inventory and enforcement points

The following list expands the current compatibility allowlist. It records wire eligibility,
not a claim that every root is used in every deployment or that every historical remote copy is
known. Legacy roots do not inherit the ciphertext or peer-audience checks for `pair/`, `room/`
or `g/`; application-specific authorization and encryption must be evaluated at each writer and
reader before a migration is approved.

| Legacy roots | Current purpose and examples to audit | Retention and audience uncertainty |
| --- | --- | --- |
| `users`, `user-public-profile`, `user-talk-filters`, `user-tags`, `user-tags-delta`, `tag-index` | Profile and discovery writers/readers include `src/server/services/user-service.ts` and `src/web/services/web-user-service.ts`. | Local copies and previously replicated relay/peer copies can outlive current settings. `knownPeople` and `fullProfileJson` are filtered now, but older remote copies cannot be recalled by this filter. |
| `chatrooms`, `block-pairs`, `reputation-friend-marks`, `p2p-peer-bindings`, `connectivity-bindings` | Room, blocking, reputation and connectivity protocols. | The allowlist is not a per-recipient grant; historical memberships, relationship metadata and tombstone handling require root-by-root audit. |
| `conversations`, `conversation-wakeups`, `p2p-signal`, `pairTalkResponses` | Conversation and signaling paths include `src/shared/p2p-runtime.ts` and `src/web/services/web-conversation-service.ts`. | Metadata and historical copies can remain visible even where message content is encrypted. Transient signal relay has a special incoming-interest exception; it does not establish a general retention policy. |
| `identity-links`, `identity-link-revocations`, `identity-link-requests`, `identity-epub`, `handoff`, `handoff-ack` | Linking and handoff include `src/web/services/web-identity-link-service.ts` and `src/web/services/graph-relay-client.ts`. | Signed identity material, revocation ordering, downgrade and offline-device recovery need explicit retention and audience decisions. |
| `device-sync-authorization`, `device-sync-epub`, `device-sync-envelope`, `device-sync-ack` | Device synchronization includes `src/web/services/web-device-sync-service.ts` and the graph-relay routes. | Authorization, encrypted envelopes and independently retained copies have different lifecycles; removing one local record cannot revoke an already received copy. |
| `techsupport-inbox`, `techsupport-faq`, `techsupport-faq-entries`, `techsupport-delegates`, `techsupport-delegate-revocations`, `techsupport-delegate-requests`, `techsupport-delegate-invites`, `techsupport-recovery`, `techsupport-recovery-history`, `network-root-techsupport` | Support, delegation and recovery protocols; some records are also maintained by server-side durable stores. | Recovery and delegate history must not be discarded without an owner-approved custody and audit policy; remote copies and signed revocations require independent verification. |

`src/core/host/worker-host.ts` installs the policy for browser-worker hosts;
`src/server/bootstrap/http-bootstrap.ts` installs it for embedded nodes, and
`src/web/services/web-gun-service.ts` installs it for page-side Gun. `sharing-policy.ts` filters
outgoing roots and fields and filters incoming messages before merge using local interests. Its
peer-audience and direct-graph filters enforce separate rules; the relay exception for transient
signals is deliberately narrower than a general write grant. The adopted policy and its known
gaps are in `docs/design/data-sharing-privacy-rules.md`.

Today, local filtering retains existing local records and prevents eligible future network traffic;
it does not migrate all legacy roots, revoke previously delivered copies, or prove what a remote
relay has erased. Some historical data may already be inaccessible to the current device while
remaining readable to a prior recipient. The migration plan below is a proposal, not an assertion
that any root's retention, audience or deletion policy has already been approved.

## Proposed migration decision sequence

1. Inventory every writer, reader, local and remotely replicated copy, retention policy, audience,
   and sharing setting per root. Capture only synthetic wire fixtures, not real private data.
2. For each protocol, specify authenticated audience binding, encrypted data and opaque metadata,
   version negotiation, a compatibility interval, and how revoked permissions affect future reads.
   A direct peer must not gain pair/room access merely by claiming an identity or issuing a GET.
3. Design per-installation checkpoints and replayable, idempotent copy/verification so an interrupted
   local migration can resume. Writers and readers must move together; do not remove the old path
   before verified peers can read the new one. A local rollback must not republish old private data.
4. Define consent and user-facing consequences before changing sharing settings. A rollback cannot
   undo previously shared remote copies; deletion and tombstones must be described honestly.
5. Review synthetic wire captures on both worker and native-node hosts for private roots, direct
   reads, sibling/ancestor links, relay versus LAN peers, malformed payloads, mixed releases,
   revocation, partial migration, restart and downgrade. Retain security review findings.

## Candidate versioned rollout (not approved for deployment)

For each root, define a versioned schema with an authenticated owner, explicit audience and a
separate encrypted destination. Do not infer permission from a peer's claimed identity or from a
successful read. Each supported client version needs a documented capability and authentication
handshake; a peer that cannot prove authorization cannot receive the new private data.

| Phase | Writer and reader behavior | Recovery and rollback boundary |
| --- | --- | --- |
| Inventory | Record synthetic fixtures, root ownership, supported peer versions and known local/relay/recipient copies. Keep the existing writer and reader unchanged. | No live migration or deletion. Unknown remote copies stay explicitly unknown. |
| Prepare | Add the versioned reader and an idempotent local checkpoint; validate schema and authorization before accepting a record. | A crash may repeat validation; no old record is removed. A failed or missing checkpoint leaves the legacy behavior intact. |
| Migrate | For an approved audience, write encrypted versioned records and verify their decryptability and identity binding before recording per-record completion. | Restart resumes from the last verified checkpoint. Replaying an item must not duplicate it or broaden its audience. A partial copy is not completion. |
| Compatibility | A new peer reads the new form when authenticated. A legacy peer receives only categories and fields already authorized under an explicit compatibility decision. | Never automatically publish a new private relationship or answer to a legacy root as a fallback. If a legacy peer cannot be served safely, leave the data unavailable to it and surface the approved consequence. |
| Retire | After the approved compatibility interval and verified recipient coverage, stop the old writer and apply the approved local retention/tombstone policy. | Downgrade may read retained legacy data but must not republish newly private data. Remote copies already received cannot be recalled by a local rollback or tombstone. |

Checkpoints must record version, root, migration generation and per-item verification state locally;
they must not contain plaintext, keys or relationship details in centralized logs. A checkpoint is
not proof that a remote peer has received or erased anything. Revoking an audience blocks future
authorized access and sends an authenticated revocation where the protocol supports one, but cannot
make a recipient forget data it already obtained.

Before implementation, test interrupted writes at each checkpoint, duplicate replay, malformed and
unauthenticated records, offline and revoked devices, old/new peer combinations, downgrade, stale
relay copies and a restart on both host types. Wire captures must use synthetic data and verify that
private roots and new private relationships do not reach the hub. The privacy and security review
must assess the root-specific audience and retention decisions, not merely the generic phases above.

## Decisions needed before implementation

- Which legacy protocols and historical copies have an owner-approved retention and deletion policy?
- Which peer/device credentials authorize each non-public audience, including offline and revoked
  devices, and what is the downgrade behavior for an older peer?
- How will an operator verify old relay copies and recipient convergence without collecting private
  contents? Who performs the privacy/security review?

No live-data migration, compatibility-root removal or external deletion should begin until OPEN-103
is explicitly promoted and these decisions and tests are accepted.
