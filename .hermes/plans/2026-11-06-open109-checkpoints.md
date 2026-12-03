# OPEN-109 slice 1 — Signed chain checkpoints (REQ-GRAPH-46)

Repo: /Users/hongyujiang/IinPublic (branch dev.qwen). Do NOT commit.
git binary: /Library/Developer/CommandLineTools/usr/bin/git.

Spec §31.13 REQ-GRAPH-46: "Before events are removed, the device writes a signed checkpoint
`cp/<seq>` = `{ seq, hash, when, counts }`, chained like an event. Verification starts from the
newest checkpoint; the removed prefix is summarized, not lost silently."

Slices 1–2 of OPEN-108 landed: `src/core/device-graph/chain.ts` has `chainAndPut`, `verifyChain`
(walks from seq 0), `eventHash`, `signedEventPart`, `chainHeadSoul` (`ix/head` = `{ seq, hash }`),
`serialized` per-store lock. `graph-host.ts` `graph.status` runs `verifyChain` on every call (its
comment already says checkpoint-scoped verification is the designed cost bound — THIS slice makes
that true).

## Implement

1. `src/core/device-graph/chain.ts` — checkpoints:
   - Types: `ChainCheckpoint = { seq: number; hash: string; when: number; counts: { events: number; days: number }; prevCp?: { seq: number; hash: string }; sig: string }`.
   - `checkpointSoul(souls, seq)` = `${souls.index('..')}`-style prefix `cp/<seq>` — use the store
     prefix directly: `${prefix}cp/<seq>` (follow how `chainHeadSoul` uses `souls.index`; a plain
     prefix-based soul is fine, e.g. `souls.event('..')` patterns — pick the cleanest: checkpoints
     are not index entries, so use `${souls.event('').replace(/ev\/$/, '')}cp/${seq}` ONLY if no
     cleaner accessor exists; best: add it next to chainHeadSoul using the same prefix source).
   - `ix/cp` node = `{ seq, hash }` of the newest checkpoint (soul via the same prefix).
   - `writeCheckpoint(store, souls, signer, opts?: { now?: () => number; counts?: { events: number; days: number } }): Promise<ChainCheckpoint>` under the `serialized` store lock:
     read `ix/head` (must exist — throw 'no chain head' otherwise) and `ix/cp`; build
     `unsigned = { seq: head.seq, hash: head.hash, when: now(), counts: opts.counts ?? { events: head.seq + 1, days: 0 }, ...(prevCp ? { prevCp: { seq: prevCp.seq, hash: prevCp.hash } } : {}) }`;
     `cp = { ...unsigned, sig: await signer.sign(canonicalJson(unsigned)) }`; write `cp/<seq>` = cp
     and `ix/cp` = `{ seq: cp.seq, hash: sha256(canonicalJson(cp)) }` (same `eventHash`-style
     hashing: SHA-256 of canonical JSON INCLUDING sig — reuse `eventHash` since it is exactly
     that). Reject when `prevCp && prevCp.seq === head.seq` ('checkpoint already at head').
   - `verifyChain` gains checkpoint scoping WITHOUT breaking its current signature for existing
     callers: add optional `opts?: { checkpoints?: boolean }` (default true when a checkpoint
     exists — decide and document; simplest: always check for `ix/cp` first). New behavior:
     - Read `ix/cp`; if absent → behave exactly as today (full walk from seq 0).
     - If present: load `cp/<seq>`; verify its `sig` (fail: `{ ok: false, reason: 'cp', firstBadSeq: cp.seq }` — add 'cp' to the reason union); verify `cp.hash` equals the hash of the event at `cp.seq` IF that event is still stored (it will be missing after trimming — then trust the signed cp: the prefix is "summarized, not lost silently"); if the event IS stored and hashes differently → reason 'cp'.
     - Verify the checkpoint chain back: follow `prevCp` links while the referenced `cp/<seq>` nodes exist (they may be trimmed away eventually — stop there, that's fine); a sig/prevCp mismatch → reason 'cp'.
     - Then verify events with `seq > cp.seq` only, expecting the first one's `prev === cp.hash`;
       the head check is unchanged. The returned `checked` counts post-checkpoint events;
       add `fromSeq: number` to the result (cp.seq + 1, or 0 without a checkpoint).
2. `graph-host.ts graph.status`: no change needed if verifyChain scopes itself (it calls
   verifyChain already) — confirm the status now reports post-checkpoint `checked` and `fromSeq`
   (pass `fromSeq` through into `status.chain` — add the optional field to GraphHostStatus.chain).
3. `rebuildIndexes` (events.ts): its chain option calls verifyChain — it now inherits checkpoint
   scoping automatically; make sure the JSDoc stays truthful.
4. Tests — extend `src/test/unit/device-graph-chain.test.ts` (follow its setup helper):
   - checkpoint + more events + tamper a PRE-checkpoint event → verification still ok
     (the prefix is summarized), and `fromSeq` = cp.seq + 1.
   - tamper a POST-checkpoint event → break at that seq (reason 'sig').
   - delete pre-checkpoint events from the store (simulate trimming) → verification ok; head
     consistent.
   - tamper the checkpoint node itself → reason 'cp'.
   - checkpoint chain: two checkpoints, tamper the older one's prevCp → reason 'cp'.
   - `writeCheckpoint` twice at the same head throws / no-ops per the design (assert the chosen
     behavior); without any chained events throws 'no chain head'.
   - status surface: reuse the graph.status test setup — after a checkpoint, `status.chain.fromSeq`
     is reported and verification passes.

## Verify

- `npx jest --runTestsByPath src/test/unit/device-graph-chain.test.ts --forceExit` (all pass)
- Regression: `npx jest --runTestsByPath src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-app-answers.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts src/test/unit/device-graph-incoming-list.test.ts src/test/unit/device-graph-where.test.ts src/test/unit/device-graph-redact.test.ts --forceExit`
- `npx tsc --noEmit` and `npx eslint src/core/device-graph/ src/test/unit/device-graph-chain.test.ts`

Report: files changed, exact output tails, design decisions/deviations.
