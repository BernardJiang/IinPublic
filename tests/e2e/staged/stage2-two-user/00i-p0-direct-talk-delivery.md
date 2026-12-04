# Pair-direct talk delivery (two browsers, server as connector)

covers: SPEC-3.6, SPEC-3.4  <!-- auto-seeded; refine by hand -->

**Features tested:** default pair-direct mesh path — server helps users discover/connect, then the receiver persists the Talk in its SEA-encrypted local worker-Gun envelope. The old public `users/<ownerSeaPub>/incomingTalkClusters`, retired `ownerIncomingTalkIndex`/`incomingTalksByUser`, and server inbox remain empty and non-authoritative.

**Run:** `npm run test:e2e` or `npm run test:e2e:p0-talks` (direct delivery + ephemeral server persistence).
For lost-receipt recovery, run this spec with `E2E_INJECT_TALK_RECEIPT_LOSS=1`; add
`E2E_FORCE_DEDICATED_WORKER=1` to exercise a dedicated Worker with Web Locks. The test drops a
success receipt after the real offer, verifies the same intent is reclaimed and attempted again,
and checks that the receiver has one matching Talk cluster.
With `E2E_INJECT_NEARBY_RECEIPT_LOSS=1`, it instead tests a real Nearby refresh after a lost
receipt and a failed replay; this can likewise be run in either worker mode.
`E2E_INJECT_NEARBY_STOP_FAILURE=1` tests a failed stop and real retry in either mode.
`E2E_INJECT_NEARBY_START_RECEIPT_LOSS=1` tests a real start followed by a lost receipt and retry.

## Flow

1. Tom and Jerry bootstrap in the same automatic Nearby room.
2. Tom creates a flow talk and broadcasts to the room.
3. Jerry's IN list is populated from **local Gun** (poll `getLocalIncomingClustersForE2e`), not the server inbox API.
4. Server `GET incoming-talks` for Jerry returns `[]` with `X-P0-Direct-Talk-Delivery: 1`.
