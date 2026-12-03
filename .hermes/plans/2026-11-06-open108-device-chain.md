# OPEN-108 slice 1 — Device chain (REQ-GRAPH-40) Implementation Plan

**Goal:** Every event written on this device carries `seq` (per device, from 0), `prev` (hash of my
previous event) and `sig` (signature over canonical fields, `sig` excluded); `ix/head` holds
`{ seq, hash }`; unit tests prove order, tamper detection and gap detection.

**Architecture:** Single choke point — `putEvent` (`src/core/device-graph/events.ts`) is the only
writer of `ev/<id>` nodes. A new `chain.ts` module holds the chain logic, reusing
`canonicalJson` + `portableSha256Hex` exactly as the pair log does
(`src/core/device-graph/sync/graph-sync.ts:84-85`). Signing identity arrives when the host handles
`graph.identity`; `createDeviceGraph` gains `setChain()`, which fills a mutable `chain` slot on the
shared `graphOptions` object the talk/answer/arrival factories already close over.

**Key decisions:**
- Event hash = SHA-256 of canonical JSON **including** `sig`; signed part = canonical JSON of the
  event minus `sig` (mirrors pair log's `entryHash`/`signedPart`).
- An event that already carries a numeric `seq` (written by my other device) is left as-is and
  does not advance my head — chains are per device (`event.device` = `ids.deviceId()`).
- `verifyChain` walks events from the `ix/day` index, keeps only my device's chained events
  (numeric `seq` and `device === deviceId`), sorts by `seq`, and checks contiguity from 0,
  `prev` linkage, signatures, and that `ix/head` matches the max. Legacy un-chained events are
  ignored. Never repairs.
- A per-store async mutex (WeakMap) serializes head read-modify-write.

**Files:**
- Create: `src/core/device-graph/chain.ts`
- Modify: `src/core/device-graph/events.ts` (putEvent chain param)
- Modify: `src/core/device-graph/device-graph.ts` (setChain, chain slot)
- Modify: `src/core/device-graph/talk-events.ts`, `answers.ts`, `arrivals.ts` (pass chain)
- Modify: `src/core/device-graph/sync/graph-host.ts` (install chain on graph.identity)
- Test: `src/test/unit/device-graph-chain.test.ts` (new)

**chain.ts sketch:**

```ts
import { canonicalJson } from './keys';
import { portableSha256Hex } from '../../shared/portable-sha256';
import type { GraphNode, NodeStore } from './node-store';
import type { graphSouls } from './talk-structure';

type Souls = ReturnType<typeof graphSouls>;

/** Who signs my chain: the host installs this at `graph.identity`. */
export type EventChainSigner = { sign(message: string): Promise<string>; pub: string };

export const chainHeadSoul = (souls: Souls) => souls.index('head');

/** An event's hash: SHA-256 of its canonical JSON including `sig` (REQ-GRAPH-40). */
export const eventHash = (event: GraphNode): string => portableSha256Hex(canonicalJson(event));

/** The signed part: canonical fields with `sig` excluded. */
export const signedEventPart = (event: GraphNode): string =>
  canonicalJson(Object.fromEntries(Object.entries(event).filter(([k]) => k !== 'sig')));

// One in-flight chain append per store: the head read-modify-write must not interleave.
const locks = new WeakMap<NodeStore, Promise<void>>();
export function serialized<T>(store: NodeStore, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(store) ?? Promise.resolve()).then(fn);
  locks.set(store, run.then(() => undefined, () => undefined));
  return run;
}

/**
 * Chain an event I write: fill seq/prev/sig from `ix/head` and advance the head, all under the
 * store lock. An event that already carries a numeric `seq` (synced from my other device) is
 * stored unchanged and does not move my head.
 */
export async function chainAndPut(store: NodeStore, souls: Souls, signer: EventChainSigner, eventId: string, event: GraphNode, put: (chained: GraphNode) => Promise<void>): Promise<void> {
  if (typeof event.seq === 'number') { await put(event); return; }
  await serialized(store, async () => {
    const head = await store.get(chainHeadSoul(souls));
    const seq = typeof head?.seq === 'number' ? Number(head.seq) + 1 : 0;
    const prev = typeof head?.hash === 'string' ? head.hash : '';
    const unsigned = { ...event, seq, prev };
    const chained = { ...unsigned, sig: await signer.sign(signedEventPart(unsigned)) };
    await put(chained);
    await store.put(chainHeadSoul(souls), { seq, hash: eventHash(chained) });
  });
}

export type ChainVerification = { checked: number; ok: boolean; firstBadSeq?: number; reason?: 'gap' | 'prev' | 'sig' | 'head' };

/**
 * Verify my chain (REQ-GRAPH-41 walk; checkpoint support lands with OPEN-109). Reads every event
 * from the day index, keeps mine (numeric seq, my deviceId), sorts by seq and checks contiguity
 * from 0, each prev, each signature, and the head. Reports the first bad seq; never rewrites.
 */
export async function verifyChain(
  store: NodeStore,
  souls: Souls,
  crypto: { verify(signature: string, message: string, pub: string): Promise<boolean> },
  me: { pub: string; deviceId: string },
  readEvents: () => Promise<Array<{ id: string; event: GraphNode }>>,
): Promise<ChainVerification> {
  const mine = (await readEvents())
    .filter(({ event }) => typeof event.seq === 'number' && event.device === me.deviceId)
    .sort((a, b) => Number(a.event.seq) - Number(b.event.seq));
  let prevHash = '';
  for (let expect = 0; expect < mine.length; expect++) {
    const { event } = mine[expect];
    const seq = Number(event.seq);
    if (seq !== expect) return { checked: expect, ok: false, firstBadSeq: expect, reason: 'gap' };
    if (String(event.prev ?? '') !== prevHash) return { checked: expect, ok: false, firstBadSeq: seq, reason: 'prev' };
    if (typeof event.sig !== 'string' || !(await crypto.verify(event.sig, signedEventPart(event), me.pub)))
      return { checked: expect, ok: false, firstBadSeq: seq, reason: 'sig' };
    prevHash = eventHash(event);
  }
  const head = await store.get(chainHeadSoul(souls));
  if (mine.length && (Number(head?.seq) !== mine.length - 1 || String(head?.hash) !== prevHash))
    return { checked: mine.length, ok: false, firstBadSeq: mine.length - 1, reason: 'head' };
  return { checked: mine.length, ok: true };
}
```

**events.ts change:** `putEvent(store, souls, eventId, event, chain?: EventChainSigner)` — when
`chain` is set, route through `chainAndPut` with the existing dual write as `put`.

**Factory changes:** each `putEvent(...)` call site in talk-events.ts (2), answers.ts (5),
arrivals.ts (3) gains `options.chain` as the last arg (the factories' `options` object is the
shared mutable `graphOptions`).

**device-graph.ts:** `graphOptions: { prefix; now?; chain?: EventChainSigner }`; expose
`setChain(signer: EventChainSigner)` assigning `graphOptions.chain`.

**graph-host.ts `graph.identity`:** after `sync = createGraphSync(...)`,
`graph.setChain({ sign: (m) => options.crypto.sign(m, request.pair.priv), pub: request.pair.pub })`.

**Tests (`src/test/unit/device-graph-chain.test.ts`, `@jest-environment node`, memoryNodeStore +
real createDeviceGraph + portableEcdsaSign/Verify + a SEA pair or fixed keypair):**
1. **order**: create Talk, edit it, answer it, delete it → events carry seq 0..n-1 in write order,
   each `prev` = previous event's hash, `ix/head` = `{ seq: n-1, hash }` of the last; verifyChain ok.
2. **tamper**: flip a stored event's `title` after the fact → verifyChain fails at that seq,
   reason `sig`.
3. **gap**: delete a middle event node → verifyChain fails at the missing seq, reason `gap`.
4. **prev break**: rewrite an event's `prev` → reason `prev` (and sig since prev is signed —
   assert firstBadSeq + reason from the actual order checked: `prev` is checked before `sig`).
5. **legacy**: an event written without a chain signer is ignored by verifyChain (checked: 0, ok)
   and a later chained write starts at seq 0.
6. **other device**: an event carrying a numeric `seq` from another deviceId is stored as-is,
   does not move my head, and is excluded from my verification.

**Verification commands:**
- `npx jest --runTestsByPath src/test/unit/device-graph-chain.test.ts`
- `npx jest --runTestsByPath src/test/unit/device-graph.test.ts src/test/unit/device-graph-answers.test.ts src/test/unit/device-graph-sync.test.ts src/test/unit/device-graph-own-talks.test.ts src/test/unit/device-graph-app-answers.test.ts src/test/unit/device-graph-exchanged.test.ts src/test/unit/device-graph-host.test.ts`
- `npm run typecheck` (or the repo's typecheck script) and lint on touched files.

**Risks:**
- answers.ts batches putEvent with sibling puts in Promise.all — chaining inside putEvent's lock
  keeps the head correct; sibling writes don't participate in the chain (correct: only events chain).
- Performance: one extra store read + write (head) and a signature per event — negligible next to
  the Radisk flush the write already costs.
