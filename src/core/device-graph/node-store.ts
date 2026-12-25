/**
 * Node store for the device graph (spec §31): exact-soul reads and writes of flat nodes whose values
 * are scalars or links (`{ '#': soul }`), the shape Gun stores natively.
 *
 * Unlike `GraphStore.put`, a write never links its soul into parent nodes: `local/q/<key>` must
 * not add an entry to a `local/q` node, which would then hold every question on the device and
 * grow past one Radisk file (1 MB), where Gun answers in parts (OPEN-106 benchmark, 2026-11-02).
 * Lists that must be enumerable are written as bucketed index nodes instead (`index-buckets.ts`).
 */
import { gunNodeReader, type GunReadOptions } from '../graph-store';

export type GraphLink = { '#': string };
export type NodeValue = string | number | boolean | null | GraphLink;
export type GraphNode = Record<string, NodeValue>;

export interface NodeStore {
  /** The node, without Gun's metadata; null when it does not exist. */
  get(soul: string): Promise<GraphNode | null>;
  /** Merge these fields into the node (Gun semantics: a null field is deleted). */
  put(soul: string, value: GraphNode): Promise<void>;
  /**
   * The writes made so far are in storage (a store that answers a write before storage confirms it,
   * the RAM copy's write-behind). Bounded: a write storage never confirms is waited for 1.5 s at most.
   */
  durable?(): Promise<void>;
  /** This device just made the id in this soul, so nothing is stored there: its write is the whole node. */
  created?(soul: string): void;
  /** Release this store's cache listener before reusing the Gun for a new core. */
  dispose?(): void;
}

export const link = (soul: string): GraphLink => ({ '#': soul });

export function isLink(value: unknown): value is GraphLink {
  return !!value && typeof value === 'object' && typeof (value as GraphLink)['#'] === 'string';
}

export function linkSoul(value: unknown): string | undefined {
  return isLink(value) ? value['#'] : undefined;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

/** `durable()` waits this long at most for writes storage has not confirmed: a write Gun does not
 * store again (the same value) is never confirmed, and a send waited out a 10 s cap on it (e2e
 * stage2/29 took 5x as long). Storage confirms a real write well within this. */
const DURABLE_WAIT_MS = 1_500;

/** How many nodes the RAM cache keeps (oldest used leave first): those of about 3,000 received Talks.
 * A node costs a small part here of what Gun keeps for it, and what Gun has forgotten
 * (`gun-cold-record-sweep.ts`) is read from disk without it (1,300 Talks on an M10, 2026-12-25). */
export const RAM_CACHE_MAX = 60_000;

const sameValue = (a: unknown, b: unknown): boolean =>
  a === b || (isLink(a) && isLink(b) && a['#'] === b['#']);

/**
 * A RAM copy of the device graph's nodes in front of Gun's disk (`cacheInRam`). Reads of a cached
 * node, or of one known to be absent, need no disk read or Gun read wait; writes update the copy
 * and go to Gun as before (Radisk batches them to disk). A write by anything else (the page, a
 * test editing records, a peer) evicts the copy: Gun's `put` event, fired for every field written
 * from any source, is compared with it. It keeps its own copies, never Gun's graph objects: the
 * removed `remembersReads` answered repeat reads from `gun._.graph` and read stale records in e2e
 * stage1/04 and stage4/05 (Gun changes those objects, `.off()` deletes them; OPEN-114, OPEN-119).
 *
 * Five-phone starter tags (2026-11-21): ~6000 of 8450 storage operations in 3 minutes on a C10
 * were re-reads of the same few nodes (my Talks' indexes), keeping its node at 100 % CPU.
 */
function createRamCache(gun: any, max: number) {
  /** soul → the node as stored, or null when known to be absent. */
  const nodes = new Map<string, GraphNode | null>();
  const touch = (soul: string, node: GraphNode | null) => {
    nodes.delete(soul);
    nodes.set(soul, node);
    if (nodes.size > max) nodes.delete(nodes.keys().next().value as string);
  };
  /** Reads in flight: a write meanwhile (anyone's) means what they return may be old, so it is not kept. */
  const reading = new Map<string, { count: number; written: boolean; /** my writes Gun applied meanwhile */ mine: Map<string, unknown> }>();
  const written = (soul: string) => { const r = reading.get(soul); if (r) r.written = true; };
  /**
   * Values this store wrote that Gun has not reported yet, oldest first per field: their `put`
   * events are ours. Gun can report an earlier write of mine after a newer one is in the copy (05b,
   * 2026-11-23): that report matches one of them, so it is mine (it and the older ones are done) and
   * the copy, which already holds the newer value, stays. Before, only the newest value counted as
   * mine: the late report looked like someone else's write, dropped the copy, and the next read went
   * to Gun before it held the newer write (an edited Talk read as its previous version). Nothing is
   * laid over a read: a report matching none of them is someone else's and drops the copy as before
   * (laying my pending writes over reads hid the other person's newer messages, e2e stage2/29).
   */
  const own = new Map<string, Map<string, unknown[]>>();
  const isOwn = (soul: string, field: string, value: unknown): boolean => {
    const fields = own.get(soul);
    const values = fields?.get(field);
    if (!fields || !values) return false;
    const at = values.findIndex((v) => sameValue(v, value));
    if (at < 0) return false;
    values.splice(0, at + 1);
    if (!values.length) fields.delete(field);
    if (!fields.size) own.delete(soul);
    return true;
  };
  /**
   * What Gun answered lacks a write of mine that it has not applied yet (a busy phone, a clock set
   * back). Kept, it stayed for good: that write's own report is mine, so it drops nothing. A C10's
   * list of events read as empty until a restart, and its chain as broken (sweep 2026-12-22).
   */
  const lacksMine = (soul: string, node: GraphNode | null): boolean => {
    const mine = new Map(reading.get(soul)?.mine);
    for (const [field, values] of own.get(soul) ?? []) mine.set(field, values[values.length - 1]);
    for (const [field, newest] of mine) {
      // A nested record is stored as a link, so it cannot be compared.
      if (newest && typeof newest === 'object' && !isLink(newest)) continue;
      if (!sameValue(node?.[field], newest)) return true;
    }
    return false;
  };
  const listener = gun._?.on?.('put', function (this: any, msg: any) {
    // An answer to a read (`@` names the request: a load from disk or a peer's reply) changes
    // nothing; only writes, local or a peer's, are checked against the copy.
    if (msg?.['@']) { this.to.next(msg); return; }
    const put = msg?.put;
    const soul = put?.['#'];
    if (typeof soul === 'string' && isOwn(soul, put['.'], put[':'])) {
      reading.get(soul)?.mine.set(put['.'], put[':']);
      this.to.next(msg);
      return;
    }
    if (typeof soul === 'string') written(soul);
    if (typeof soul === 'string' && nodes.has(soul)) {
      const node = nodes.get(soul);
      // Ours (the copy already holds it) or someone else's: then the copy is not trusted.
      if (!node || !(put['.'] in node) || !sameValue(node[put['.']], put[':'])) nodes.delete(soul);
    }
    this.to.next(msg);
  });
  return {
    dispose(): void {
      listener?.off?.();
      nodes.clear();
      own.clear();
      for (const entry of reading.values()) entry.written = true;
    },
    has: (soul: string) => nodes.has(soul),
    get: (soul: string): GraphNode | null => {
      const node = nodes.get(soul) ?? null;
      if (nodes.has(soul)) touch(soul, node);
      return node ? { ...node } : null;
    },
    /** Around a disk read: what it returns is kept only if nothing wrote the node meanwhile and it holds my own writes. */
    async read(soul: string, load: () => Promise<GraphNode | null>): Promise<GraphNode | null> {
      const r = reading.get(soul) ?? { count: 0, written: false, mine: new Map<string, unknown>() };
      if (!r.count) r.written = false;
      r.count += 1;
      reading.set(soul, r);
      try {
        const node = await load();
        if (!r.written && !lacksMine(soul, node)) touch(soul, node ? { ...node } : null);
        return node;
      } finally {
        r.count -= 1;
        if (!r.count) reading.delete(soul);
      }
    },
    /** A write through this store: merged into the copy before Gun sees it. */
    write: (soul: string, value: GraphNode) => {
      let fields = own.get(soul);
      // Bounded: a write Gun never reports (same value, same state) must not stay forever.
      if (!fields && own.size >= max) own.delete(own.keys().next().value as string);
      if (!fields) own.set(soul, fields = new Map());
      for (const [field, v] of Object.entries(value)) {
        const values = fields.get(field) ?? [];
        values.push(v);
        // Bounded too: writes Gun never reports (the same value again) must not pile up.
        if (values.length > 16) values.shift();
        fields.set(field, values);
      }
      const r = reading.get(soul);
      // A read in flight may have started before this write: what it returns is not kept.
      if (r) r.written = true;
      if (!nodes.has(soul)) return; // unknown fields: read in full next time
      touch(soul, { ...(nodes.get(soul) ?? {}), ...value });
    },
    forget: (soul: string) => { nodes.delete(soul); },
    created: (soul: string) => { if (!nodes.has(soul)) touch(soul, null); },
  };
}

export function gunNodeStore(gun: any, options: { putTimeoutMs?: number; cacheInRam?: boolean } & GunReadOptions = {}): NodeStore {
  const read = gunNodeReader(gun, options);
  const ram = options.cacheInRam === true ? createRamCache(gun, RAM_CACHE_MAX) : undefined;
  const strip = (data: any): GraphNode | null => {
    if (!data || typeof data !== 'object') return null;
    const { _: _meta, ...rest } = data;
    return rest as GraphNode;
  };
  /** Write-behind writes Gun has not confirmed yet (`durable`). */
  const unconfirmed = new Map<Promise<void>, string>();
  let disposed = false;
  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      ram?.dispose();
    },
    created: (soul) => { ram?.created(soul); },
    async durable(): Promise<void> {
      const waiting = [...unconfirmed.keys()];
      if (!waiting.length) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all(waiting), new Promise<void>((resolve) => { timer = setTimeout(resolve, DURABLE_WAIT_MS); })]);
      if (timer) clearTimeout(timer);
      const late = waiting.filter((write) => unconfirmed.has(write)).map((write) => unconfirmed.get(write));
      if (late.length) console.warn(`[node-store] ${late.length} write(s) not confirmed after ${DURABLE_WAIT_MS} ms: ${late.slice(0, 3).join(', ')}`);
    },
    get: async (soul) => {
      if (disposed) throw new Error('device graph store retired');
      if (ram?.has(soul)) return ram.get(soul);
      if (ram) return ram.read(soul, async () => strip(await read(soul)));
      return strip(await read(soul));
    },
    put: (soul, value) => {
      if (disposed) return Promise.reject(new Error('device graph store retired'));
      // Gun stores nothing for an empty record and never confirms it. Nearby writes one whenever its
      // member list has not changed, and every saved message then waited `durable()`'s full 1.5 s,
      // the next ones behind it (D10, 2026-12-23).
      if (!Object.keys(value).length) return Promise.resolve();
      if (ram) {
        // Write-behind: the write is done once it is in RAM (this copy and Gun's graph); Radisk puts
        // it on disk with the others in its next flush. A write the disk refuses is logged and its
        // copy dropped, so the next read goes to Gun.
        ram.write(soul, value);
        const confirmed = new Promise<void>((resolve) => {
          gun.get(soul).put(value, (ack: any) => {
            resolve();
            if (!ack?.err) return;
            ram.forget(soul);
            console.warn(`[node-store] disk refused ${soul}: ${String(ack.err)}`);
          });
        });
        unconfirmed.set(confirmed, soul);
        void confirmed.then(() => unconfirmed.delete(confirmed));
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        // A timeout leaves the write uncertain; the caller must not treat it as stored.
        const timer = setTimeout(() => reject(new Error(`storage did not acknowledge write for ${soul}`)), options.putTimeoutMs ?? 8000);
        gun.get(soul).put(value, (ack: any) => {
          clearTimeout(timer);
          if (ack?.err) reject(new Error(String(ack.err)));
          else resolve();
        });
      });
    },
  };
}

/** An in-memory node store with Gun's merge and null-is-deleted semantics, for tests. */
export function memoryNodeStore(): NodeStore & { souls(): string[]; writes: number } {
  const nodes = new Map<string, GraphNode>();
  const store = {
    writes: 0,
    souls: () => [...nodes.keys()],
    get: async (soul: string) => {
      const node = nodes.get(soul);
      return node ? JSON.parse(JSON.stringify(node)) as GraphNode : null;
    },
    put: async (soul: string, value: GraphNode) => {
      store.writes += 1;
      nodes.set(soul, { ...(nodes.get(soul) ?? {}), ...JSON.parse(JSON.stringify(value)) as GraphNode });
    },
  };
  return store;
}

/**
 * The device graph's node store, the same on every host (phone node, browser worker): a miss is
 * final (node-store reads never had a cold-load grace), and only the storage under Gun differs by
 * platform (disk on a phone, IndexedDB in a browser). `cacheInRam`: a RAM copy in front of Gun's
 * storage, on both hosts (its disk reads kept a C10 at 100 % CPU, 2026-11-21; without it the browser
 * waited for every write's acknowledgement and starter tags took 8.7 min instead of 1.2, 2026-11-23).
 */
export function hostDeviceGraphNodeStore(gun: any, options: { cacheInRam: boolean }): NodeStore {
  return gunNodeStore(gun, { missWaitMs: 0, cacheInRam: options.cacheInRam });
}
