/**
 * The device core's graph store (OPEN-91): the few operations the app logic needs from the
 * device's one Gun instance, behind an interface so the same logic runs over Gun in a Node.js
 * process (radisk on disk) or in a web worker (IndexedDB), and over a plain map in unit tests.
 *
 * Paths are slash-separated (`local/exchanges/<key>`); a value is a flat record (Gun stores no
 * nested arrays, so structured content travels as a JSON string field).
 */
export interface GraphStore {
  put(path: string, value: Record<string, unknown> | null): Promise<void>;
  get(path: string): Promise<Record<string, unknown> | null>;
  /** The keys of a node's children (`local/exchanges` → its record keys), nulled ones excluded. */
  childKeys(path: string): Promise<string[]>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

import { listenersAddedBy } from './gun-listeners';
import { storageReads } from './gun-storage-reads';

export type GunReadOptions = { getTimeoutMs?: number; readWaitMs?: number; missWaitMs?: number; reaskMs?: number; maxAtOnce?: number };

/**
 * How long a read waits for storage before asking again. Gun 0.2020's radisk loses the answer to
 * some of several concurrent reads of absent souls loaded from disk: the callback never comes,
 * though the same read asked again answers at once (3 of 4 such reads in a fresh process,
 * reproduced 2026-11-08; the Android sweep's matrix 06 failed on it on every native core).
 */
export const GUN_READ_REASK_MS = 500;

/**
 * Reads asked of Gun at the same time. After a restart a list of 1,300 Talks asks for thousands at
 * once; on a slow phone many then passed their time limit only waiting for the others, and the list
 * failed ("storage did not answer", 2026-12-22). The limit of each now starts when its turn comes.
 */
const GUN_READS_AT_ONCE = 200;
const LIMIT_STEPS = 12;

/** One node by soul, as Gun's storage answers it: the raw node with `_`, or null when absent. */
const PARTIAL_LOOK_MS = 120;

export function gunNodeReader(gun: any, options: GunReadOptions = {}): (soul: string) => Promise<any> {
  // Reads ask for the node's soul directly: a chained node's soul is its path (`local/exchanges`).
  // Walking the chain on a cold start (after a reload) loses the first callback while Gun loads
  // each parent from storage; one direct lookup does not (found by e2e stage1/94).
  const soul = (path: string): string => path.split('/').filter(Boolean).join('/');
  const storage = storageReads(gun);
  const turn = readTurns(options.maxAtOnce ?? GUN_READS_AT_ONCE);
  // A node that does not exist answers at once (undefined); no answer at all means storage is slow
  // or busy — an error, so the caller can retry rather than mistake it for "nothing here".
  // Gun's `once(cb, { wait })` always waits the whole `wait` before calling back, found or not.
  // A read storage never answered is asked again (GUN_READ_REASK_MS, then twice as long each time)
  // until the overall timeout.
  const onceWithin = (path: string, wait: number): Promise<any> => new Promise((resolve, reject) => {
    let done = false;
    let reask: ReturnType<typeof setTimeout> | undefined;
    let lookAgain: ReturnType<typeof setTimeout> | undefined;
    // Every ask's listener comes off when the read ends, answered or not (src/core/gun-listeners.ts).
    // After this turn, not inside Gun's own callback loop.
    const listeners: Array<() => void> = [];
    let reading = true;
    const key = soul(path);
    storage.begin(key);
    const release = (): void => {
      if (reading) { reading = false; storage.end(key); }
      clearTimeout(reask);
      clearTimeout(lookAgain);
      setTimeout(() => { for (const off of listeners.splice(0)) off(); }, 0);
    };
    // The limit is counted in short steps: time in which a busy phone stood still is one step, however
    // long, so an answer that is already there is taken before the read gives up.
    const step = (options.getTimeoutMs ?? 6000) / LIMIT_STEPS;
    let steps = 0;
    const tick = (): void => {
      if (done) return;
      if ((steps += 1) < LIMIT_STEPS) { timer = setTimeout(tick, step); return; }
      done = true;
      release();
      reject(new Error(`storage did not answer for ${path}`));
    };
    let timer = setTimeout(tick, step);
    // Each re-ask waits twice as long as the one before: a read lost by radisk is still asked again
    // soon, but a store that is only busy is not sent the same read every 500 ms, which made a slow
    // phone slower (five-phone starter tags, 2026-11-21: up to ~11 asks per read under load).
    const reaskMs = options.reaskMs ?? GUN_READ_REASK_MS;
    // Check for newly merged fields between disk retries. An incomplete RAM copy cannot cancel
    // the next disk retry, and these checks use their own capped delay.
    let look = wait;
    let retried = false;
    const ask = (): void => {
      clearTimeout(lookAgain);
      const node = gun.get(key);
      // Gun can hold a callback behind an unrelated write batch after storage answers. A retry
      // of an answered read skips that global wait. Gun still waits for writes to this chain,
      // and whole() still requires the fields from the storage answer to be present.
      const hatch = retried && storage.answered(key) ? 0 : undefined;
      listeners.push(listenersAddedBy(node, () => node.once((data: any) => {
        if (done) return;
        // Part of the record so far (`gun-storage-reads.ts`): look again shortly.
        if (!storage.whole(key, data)) {
          clearTimeout(lookAgain);
          lookAgain = setTimeout(ask, look);
          look = Math.min(Math.max(look, 1) * 2, PARTIAL_LOOK_MS);
          return;
        }
        done = true;
        clearTimeout(timer);
        release();
        resolve(data ?? null);
      }, { wait, hatch })));
      // Answered at once (cached): nothing will call release() again.
      if (done) release();
    };
    const scheduleReask = (delay: number): void => {
      if (done || delay <= 0) return;
      reask = setTimeout(() => {
        retried = true;
        storage.retry(key, reaskMs);
        ask();
        scheduleReask(delay * 2);
      }, wait + delay);
    };
    ask();
    scheduleReask(reaskMs);
  });
  // So a read waits briefly, which is enough for a node in storage. Only a miss waits longer: a
  // cold worker reading IndexedDB through radisk can report "not found" before the node loads,
  // which made the log look empty after a reload under load (e2e stage1/94). A host whose storage
  // answers a miss for certain (the native node's disk) passes `missWaitMs: 0`; every read there
  // used to cost the whole wait, 1.5 s, and a phone's start-up made dozens of them (OPEN-91 P5).
  return async (path: string): Promise<any> => {
    const found = await turn(() => onceWithin(path, options.readWaitMs ?? 30));
    const missWait = options.missWaitMs ?? 1500;
    if (found !== null || missWait <= 0) return found;
    return onceWithin(path, missWait);
  };
}

/**
 * At most `max` at once. The newest waiting read goes first, so one the user waits for does not
 * stand behind a whole list being built; every fourth turn is the oldest one's, so none waits for good.
 */
function readTurns(max: number): <T>(run: () => Promise<T>) => Promise<T> {
  const waiting: Array<() => void> = [];
  let running = 0;
  let turns = 0;
  return async (run) => {
    if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      return await run();
    } finally {
      const next = (turns += 1) % 4 ? waiting.pop() : waiting.shift();
      if (next) next(); else running -= 1;
    }
  };
}

/** A Gun-backed store. `gun` is a Gun instance (worker or Node). */
export function gunGraphStore(gun: any, options: { putTimeoutMs?: number } & GunReadOptions = {}): GraphStore {
  const parts = (path: string): string[] => path.split('/').filter(Boolean);
  const once = gunNodeReader(gun, options);
  const write = (node: any, path: string, value: unknown): Promise<void> => new Promise((resolve, reject) => {
    // A timeout leaves the write uncertain. Never authorize transport from an unconfirmed commit.
    const timer = setTimeout(() => reject(new Error(`storage did not acknowledge write for ${path}`)), options.putTimeoutMs ?? 8000);
    node.put(value, (ack: any) => {
      clearTimeout(timer);
      if (ack?.err) reject(new Error(String(ack.err)));
      else resolve();
    });
  });
  /** Entries being saved, by soul. A removal marks them: the save then no longer lists its entry. */
  const saving = new Map<string, Set<{ removed: boolean }>>();
  return {
    put: async (path, value) => {
      const segments = parts(path);
      if (segments.length === 0) throw new Error('storage path is empty');
      // A chained put can wait forever for an absent parent node: private GETs are blocked at
      // the wire boundary, so no peer can answer that lookup. Write exact souls and their index
      // links directly instead; childKeys still sees the same parent/child graph.
      const leafSoul = segments.join('/');
      if (value === null) {
        if (segments.length === 1) throw new Error('cannot delete the storage root');
        const parentSoul = segments.slice(0, -1).join('/');
        for (const save of saving.get(leafSoul) ?? []) save.removed = true;
        await write(gun.get(parentSoul).get(segments.at(-1)), path, null);
        return;
      }
      // Content first, its place in the list once that is stored. An entry removed in between stays
      // removed: the second step used to list it again, on the disk too, so a tag liked and undone
      // at once was back after a restart (found with e2e stage1/101, 2026-12-24).
      const save = { removed: false };
      const saves = saving.get(leafSoul) ?? new Set();
      saving.set(leafSoul, saves.add(save));
      try {
        await write(gun.get(leafSoul), path, value);
      } finally {
        saves.delete(save);
        if (saves.size === 0) saving.delete(leafSoul);
      }
      if (save.removed) return;
      const links: Array<Promise<void>> = [];
      for (let i = segments.length - 1; i > 0; i--) {
        const parentSoul = segments.slice(0, i).join('/');
        const childSoul = segments.slice(0, i + 1).join('/');
        links.push(write(gun.get(parentSoul), parentSoul, { [segments[i]]: { '#': childSoul } }));
      }
      await Promise.all(links);
    },
    get: async (path) => {
      const data = await once(path);
      if (!data || typeof data !== 'object') return null;
      const { _: _meta, ...rest } = data;
      return rest;
    },
    childKeys: async (path) => {
      const node = await once(path);
      if (!node || typeof node !== 'object') return [];
      return Object.keys(node).filter((key) => key !== '_' && node[key] !== null);
    },
  };
}

/** An in-memory store with Gun's null-is-deleted semantics, for unit tests and the GUI fallback. */
export function memoryGraphStore(): GraphStore {
  const nodes = new Map<string, Record<string, unknown> | null>();
  const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/');
  return {
    put: async (path, value) => { nodes.set(path, value === null ? null : { ...(nodes.get(path) ?? {}), ...value }); },
    get: async (path) => { const value = nodes.get(path); return value ? { ...value } : null; },
    // As in Gun, a written node links every ancestor to it: `a/b/c` makes `b` a child of `a`.
    childKeys: async (path) => [...new Set([...nodes.entries()]
      .filter(([key, value]) => key.startsWith(`${path}/`) && (value !== null || parentOf(key) !== path))
      .map(([key]) => key.slice(path.length + 1).split('/')[0]!))],
  };
}
