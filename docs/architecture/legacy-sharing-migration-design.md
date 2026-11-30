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

## Decisions needed before implementation

- Which legacy protocols and historical copies have an owner-approved retention and deletion policy?
- Which peer/device credentials authorize each non-public audience, including offline and revoked
  devices, and what is the downgrade behavior for an older peer?
- How will an operator verify old relay copies and recipient convergence without collecting private
  contents? Who performs the privacy/security review?

No live-data migration, compatibility-root removal or external deletion should begin until OPEN-103
is explicitly promoted and these decisions and tests are accepted.
