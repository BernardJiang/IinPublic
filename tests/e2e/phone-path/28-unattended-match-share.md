# Test: The node keeps a match on my Talk with no window open

covers: SPEC-10.4, SPEC-29.8

**File:** `28-unattended-match-share.spec.ts` (journey: `tests/e2e/journeys/unattended-match-share-journey.ts`)

**Features tested:** step B of "everything goes into the node" (owner 2026-12-07); mailbox posts from the node (step D)

## What this test does

1. Alice (phone A) and Bob (phone B) meet in the same Nearby room.
2. Alice publishes a Talk carrying a file kept by her node, broadcasts it, and closes her app.
3. Bob answers with the match.
4. With no window, Alice's node keeps the conversation and sends Bob an IPFS_SHARE message; Bob's node fetches and keeps the file.
5. Alice opens her app again: the conversation with Bob is there, and the file was shared exactly once on both sides.
