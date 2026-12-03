# OPEN-109 slice 3 — Pair-log trimming below the peer's signed acknowledgement (REQ-GRAPH-48)

Repo: /Users/hongyujiang/IinPublic (branch dev.qwen). Do NOT commit.
git binary: /Library/Developer/CommandLineTools/usr/bin/git.

Spec §31.13 REQ-GRAPH-48: "A pair log is trimmed only below the other person's last signed
acknowledgement, with a `checkpoint: { n, hash }` entry they can verify; nothing they have not
acknowledged is removed."

## Current state (src/core/device-graph/sync/graph-sync.ts)

- My pair log for a peer: entries in `mine.logBlock(pairTag, Math.floor(n/LOG_BLOCK))` field
  `String(n)`, SEA-encrypted `LogEntry { n, prev, when, by, body, sig }`; out-state
  `${prefix}sync/out/<peer>` = `{ n, hash }`; my head `mine.head(pairTag)` holds
  `{ head, read, ack }` (ack since slice 4).
- Their signed acks are kept at `souls.index('ack/<peerUserId>')` keyed by n (slice 4).
- `readLog` (receiver side) applies entries from `state.next` with `prev` hash linkage and
  signature checks; a missing entry returns 'stalled' (retried).
- The peer verifies my entries with MY pub (`link.keys.pub` on their side).

## Implement

### 1. `trimLog(peerUserId)` on the graph-sync API (graph-sync.ts)

- Read `souls.index('ack/<peerUserId>')`; `ackN` = highest numeric key. If none or `ackN < 1` →
  `{ trimmed: 0 }` (nothing is provably acknowledged below the boundary).
- Boundary: entries with `n < ackN` may go. The checkpoint covers the trimmed prefix:
  `cp = { n: ackN - 1, hash: <entryHash of entry ackN-1>, when: now() }`; read+decrypt entry
  `ackN-1` FIRST to compute its hash (it is the last trimmed entry). If entry `ackN-1` is
  unreadable → abort `{ trimmed: 0 }` (cannot prove the boundary).
- Sign: `sig = crypto.sign(canonicalJson(cp), me.pair.priv)`; write
  `mine.head(link.pairTag)` field `cp: encryptJson({ ...cp, sig }, link.secret)`.
- Null each trimmed entry field `String(n)` (n = 0..ackN-1) in its log block (Gun merge: null
  deletes). Blocks whose fields are all null MAY be left as-is (harmless).
- Return `{ trimmed: ackN, checkpointN: cp.n }`.

### 2. Receiver side (`readLog` in graph-sync.ts)

Before reading entries, decrypt the head's `cp` field; when present AND my in-state is behind it
(`next <= cp.n`, including a fresh state at 0):
- Verify `sig` over `canonicalJson({ n, hash, when })` with `link.keys.pub` (the LOG OWNER's pub —
  on the receiver side that is the peer's pub, `keys.pub`). Invalid → treat as a broken log
  (store `broken` on the in-state as the existing path does, report, stop).
- Valid → fast-forward: `state = { next: cp.n + 1, hash: cp.hash }`, persist to the in-state soul.
- Entry `cp.n + 1` (if present) then chains with `prev === cp.hash` — the existing loop is
  unchanged.
- A peer already past `cp.n` ignores the checkpoint.

### 3. Trigger surface

Expose `trimLog(peerUserId)` on the sync's returned API (next to `offerTalk`, `sendAnswer`).
Also expose a host request `graph.trimLog { peerUserId }` in graph-host.ts (+ protocol.ts type),
so the app/ops can drive it; automatic triggering policy (e.g. on budget near) is a later
product decision — note it in a comment.

### 4. Tests — `src/test/unit/device-graph-log-trim.test.ts`

Model on `src/test/unit/device-graph-ack.test.ts`'s two-device harness (real Gun instances,
direct graph links):
- Exchange several entries (a few offers/edits so the sender's log has n >= 3). The receiver
  applies and its ack lands. `trimLog` on the sender → entries below `ackN` are gone from the
  log blocks (fields null), `cp` sits in the sender's head, `{ trimmed: ackN }`.
- The receiver still applies NEW entries after the trim (send another offer; it arrives).
- A FRESH reader of the sender's log (a third device with keys, or the receiver with its
  in-state wiped) initializes from the checkpoint: `next = cp.n + 1`, applies the retained
  entries, no break; entry `cp.n + 1`'s prev chains from `cp.hash`.
- A peer with NO ack → `trimLog` returns `{ trimmed: 0 }`, nothing removed, no cp written.
- A tampered cp (bad sig) → the fresh reader reports a broken log, applies nothing.
- `graph.trimLog` host request works (closest practical seam, like the ack tests' host usage).

## Verify

- `npx jest --runTestsByPath src/test/unit/device-graph-log-trim.test.ts --forceExit`
- Regression: `npx jest --runTestsByPath src/test/unit/device-graph-ack.test.ts src/test/unit/device-graph-sync.test.ts src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-app-answers.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts src/test/unit/device-graph-incoming-list.test.ts src/test/unit/device-graph-chain.test.ts src/test/unit/device-graph-trim.test.ts --forceExit`
- `npx tsc --noEmit` and `npx eslint src/core/device-graph/ src/core/protocol.ts src/test/unit/device-graph-log-trim.test.ts`

Report: files changed, exact output tails, design decisions/deviations.
