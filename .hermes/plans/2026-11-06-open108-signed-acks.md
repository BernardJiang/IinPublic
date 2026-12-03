# OPEN-108 slice 4 — Signed acknowledgements + linked exchange sides (REQ-GRAPH-43/44/45)

Repo: /Users/hongyujiang/IinPublic (branch dev.qwen, TypeScript, jest). Do NOT commit.
git binary: /Library/Developer/CommandLineTools/usr/bin/git (the /usr/bin/git shim fails on this Mac).

## Current protocol (src/core/device-graph/sync/graph-sync.ts — read fully first)

- `LogEntry { n, prev, when, by, body, sig }`; `signedPart`/`entryHash` via `canonicalJson`
  (from `../keys`) + `portableSha256Hex` (~lines 84-85).
- `append()` writes my entries; my head node `mine.head(pairTag)` holds `{ head: enc({n,hash}) }`.
- `readLog()` applies THEIR entries; its `finally` calls `markRead(link, next-1)`, which writes
  `read: enc({n})` into MY head (unsigned). `checkRead()` reads THEIR head's `read` to clear `owed`.
- `apply()` (~line 300): offer → `graph.arrivals.receive(...)`; answer →
  `graph.answers.receiveAnswer(...)`; deleted/deletedAnswer/declined.
- `sendAnswer()` (~line 510) appends an answer body; already reads `graph.arrivals.read(talkId)`
  for `versionId`.
- `sync.status(peer)` (~line 580) reports link status incl. `theirRead`.
- Chain slices 1–3 landed: `src/core/device-graph/chain.ts` (putEvent chaining), `where` stamping.

## Changes

### 1. REQ-GRAPH-43 — signed ack (graph-sync.ts)

- `markRead(link, n, hash)`: build `ack = { n, hash, when: now() }`;
  `sig = await crypto.sign(canonicalJson(ack), me.pair.priv)`; write into `mine.head(link.pairTag)`
  BOTH `read: enc({n})` (legacy peers) AND `ack: enc({ ...ack, sig })`. Update `readLog`'s finally
  to pass the applied entry hash (`prev`/`state.hash`).
- `checkRead`: decrypt `node?.ack`; when present verify (a) `sig` with `link.keys.pub`,
  (b) `ack.hash === entryHash` of MY log entry `ack.n` (read+decrypt
  `mine.logBlock(link.pairTag, Math.floor(ack.n/LOG_BLOCK))` field `String(ack.n)`; if the entry
  isn't readable, treat the ack as invalid). On success store the acknowledgement in
  `souls.index('ack/<peerUserId>')` (souls = `graphSouls(prefix)`) as
  `{ [String(ack.n)]: JSON.stringify({ n, hash, when, sig }) }` and remember `lastAck` in a
  closure Map for status. Clear owed when a VALID `ack.n >= want` OR a legacy `read.n >= want`
  (keep the existing read path for old peers).
- A tampered ack (bad sig or wrong hash) is ignored: owed stays, nothing stored.

### 2. REQ-GRAPH-44 — linked sides

- `apply()`: pass the full entry through (change its signature) so the offer path calls
  `graph.arrivals.receive(incoming, { userId, pub, link, entry: { n: entry.n, hash: entryHash(entry), when: Number(entry.when) } })`.
- `src/core/device-graph/arrivals.ts` `receive()`: `from` gains
  `entry?: { n: number; hash: string; when: number }`; when present set `arrival.entry = from.entry`
  (a plain JSON object is Gun-safe — confirm nested plain objects survive the NodeStore in tests;
  if not, store the three fields flat as `entryN`/`entryHash`/`entryWhen`).
- `LogBody` answer variant gains `reEntry?: { n: number; hash: string }`. `sendAnswer()`: after
  `graph.arrivals.read(talkId)`, load the arrival event
  (`store.get(souls.event(received.latestArrival))`) and copy its `entry` (n + hash only) into the
  answer body as `reEntry`.
- `answers.receiveAnswer` (src/core/device-graph/answers.ts): params gain
  `reEntry?: { n: number; hash: string }`; when present store it on the answer event as
  `event.reEntry`. `apply()`'s answer path passes `body.answer.reEntry` through.

### 3. REQ-GRAPH-45 — shared time (graph-sync.ts)

In `checkRead` on a valid ack, keep `lastAck = { n, when: ack.when, skewMs: ack.when - entryWhen }`
(entryWhen = my log entry's `when`). `sync.status(peer)` gains
`lastAck?: { n: number; when: number; skewMs: number }` (add the optional field to
`GraphLinkStatus`). Skew display in the GUI is a later slice.

### 4. Tests — new `src/test/unit/device-graph-ack.test.ts`

`@jest-environment node`, modeled on the two-device harness in
`src/test/unit/device-graph-sync.test.ts` (`device()` helper: real Gun instances + direct graph
links). Cover:
a. offer → receiver's arrival event carries `entry { n, hash, when }` matching the sender's log
   entry.
b. answer → the answer event stored on the AUTHOR's device carries `reEntry` = the offer entry's
   `{ n, hash }`; the answer log entry body carries `reEntry`.
c. after a full offer+answer round trip, the sender's store holds
   `souls.index('ack/<receiverUserId>')` with a signed ack for the offer's n: JSON parses, sig
   verifies against the receiver's pub, hash matches the offer entry hash, `when` is a number.
d. owed clears via the ack (modern path).
e. legacy path: a head with ONLY `read` (no ack) → `checkRead` still clears owed.
f. tampered ack (bad sig or wrong hash) → owed NOT cleared, nothing stored under `ix/ack`.
g. `status(peer).lastAck.skewMs` present; if the harness allows per-device clocks (`options.now`),
   assert `skewMs` reflects the offset.
If (e)/(f) are impractical at the harness level, unit-test `checkRead`'s logic at the closest
practical seam and say what you chose.

## Verify

- `npx jest --runTestsByPath src/test/unit/device-graph-ack.test.ts` (all pass; sync tests are
  slow — jest.setTimeout accordingly)
- Regression: `npx jest --runTestsByPath src/test/unit/device-graph-sync.test.ts src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-app-answers.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts src/test/unit/device-graph-incoming-list.test.ts src/test/unit/device-graph-chain.test.ts src/test/unit/device-graph-where.test.ts src/test/unit/device-graph-chatbot-port.test.ts`
- `npx tsc --noEmit` and `npx eslint src/core/device-graph/ src/test/unit/device-graph-ack.test.ts` — clean

Style: match the codebase (JSDoc-heavy compact, no new `any`). Report: files changed, exact output
tails, and any design decisions you had to make.
