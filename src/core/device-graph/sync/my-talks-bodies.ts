/**
 * My Talks' bodies come from the device graph (OPEN-106 step 2e iv, spec §31.10). The app keeps
 * a `myTalks` entry per Talk with the whole Talk in `fullTalk`; once a Talk I created is written
 * into the graph, its entry stops holding the body twice:
 *
 *   local/collections/myTalks/bucket-<h>/<appId>  { …entry, graphTalk: <talkId>, graphVersion: <versionId>,
 *                                        fullTalkRest: {…}, fullTalkDrop: [...] }
 *
 * The body is read back from that exact version (an immutable event, so a later edit or deletion
 * of the Talk does not change it). Only the top-level fields that come back identical are left
 * out: whatever the graph does not keep, or keeps differently (the app's own counters, a field
 * the structure normalises), stays in `fullTalkRest`, and fields the graph adds that the app's
 * Talk did not have are listed in `fullTalkDrop`. So reading an entry back gives the app exactly
 * the Talk it saved.
 *
 * The app's write goes first and whole; the body is taken out afterwards, and only if no newer
 * write of that entry was made meanwhile.
 */
import type { CollectionStore } from '../../collections';
import type { DeviceGraph } from '../device-graph';
import { canonicalJson } from '../keys';
import { appTalkOf } from './graph-host';
import type { OwnTalks } from './own-talks';
import { isBroadcastableTalk, resolveExpiresAtMs } from '../../broadcast-selection';
import { isRetiredPairTagCopy } from '../../../shared/pair-tags';

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLLECTION = 'myTalks';
const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

export type MyTalksBodiesStatus = { stripped: number; kept: number; unreadable: number };

export function createMyTalksBodies(options: { collections: CollectionStore; graph: DeviceGraph; ownTalks: OwnTalks; log?: (message: string) => void }) {
  const { collections, graph, ownTalks } = options;
  // Bumped on every app write of an entry: a body is taken out only if none came after.
  const generation = new Map<string, number>();
  /** Entries whose write is not confirmed yet (whole, as the app sent them), by generation. */
  const writing = new Map<string, { entry: unknown; at: number }>();
  const pending = new Set<Promise<unknown>>();
  // Private projection of Broadcast On entries. Rebuilt from collection metadata after startup
  // or a failed write, without reconstructing any of the Talks' graph bodies.
  let broadcastIndex: Promise<Map<string, number>> | undefined;
  function indexBroadcastEntry(index: Map<string, number>, key: string, entry: any): void {
    if (isBroadcastableTalk(entry, Date.now())) {
      const expiry = resolveExpiresAtMs(entry.expiresAt ?? entry.fullTalk?.expiresAt ?? entry.fullTalkRest?.expiresAt);
      index.set(key, expiry);
    } else index.delete(key);
  }
  const counts: MyTalksBodiesStatus = { stripped: 0, kept: 0, unreadable: 0 };

  async function bodyOf(talkId: string, versionId: string): Promise<Record<string, unknown> | undefined> {
    const talk = await graph.talks.readVersion(talkId, versionId);
    return talk ? appTalkOf(talk as any) : undefined;
  }

  async function rebuild(key: string, entry: any): Promise<any> {
    if (!entry || entry.fullTalk || typeof entry.graphTalk !== 'string' || typeof entry.graphVersion !== 'string') return entry;
    const { graphTalk, graphVersion, fullTalkRest, fullTalkDrop, ...rest } = entry;
    const base = await bodyOf(graphTalk, graphVersion).catch(() => undefined);
    if (!base) {
      counts.unreadable += 1;
      options.log?.(`[my-talks] ${key}: graph version ${graphVersion} is unreadable`);
      return { ...rest, ...(fullTalkRest ? { fullTalk: fullTalkRest } : {}) };
    }
    for (const field of Array.isArray(fullTalkDrop) ? fullTalkDrop : []) delete base[field];
    return { ...rest, fullTalk: { ...base, ...(fullTalkRest ?? {}) } };
  }

  /** The entry without the fields of its body the graph gives back identical; undefined if none. */
  async function strip(entry: any, talkId: string): Promise<any> {
    const latest = await graph.talks.read(talkId);
    if (!latest) return undefined;
    const base = await bodyOf(talkId, latest.versionId);
    if (!base) return undefined;
    const saved = JSON.parse(JSON.stringify(entry.fullTalk));
    const fullTalkRest: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(saved)) if (!(field in base) || !same(base[field], value)) fullTalkRest[field] = value;
    const fullTalkDrop = Object.keys(base).filter((field) => !(field in saved));
    const kept = Object.keys(fullTalkRest).length;
    if (kept === Object.keys(saved).length) return undefined; // nothing would be saved
    const { fullTalk: _body, ...rest } = entry;
    return { ...rest, graphTalk: talkId, graphVersion: latest.versionId, ...(kept ? { fullTalkRest } : {}), ...(fullTalkDrop.length ? { fullTalkDrop } : {}) };
  }

  async function settle(key: string, entry: any, at: number): Promise<void> {
    const talkId = await ownTalks.ensure(entry);
    if (!talkId || generation.get(key) !== at) return;
    const stripped = await strip(entry, talkId);
    if (!stripped) { counts.kept += 1; return; }
    // Checked and written in one turn: an app write issued after this one wins (written later).
    if (generation.get(key) !== at) return;
    await collections.upsert(COLLECTION, { [key]: stripped });
    counts.stripped += 1;
  }

  function track(work: Promise<unknown>): void {
    const settled = work.catch((error) => options.log?.(`[my-talks] ${(error as Error)?.message || error}`));
    pending.add(settled);
    void settled.then(() => pending.delete(settled));
  }

  return {
    /** The app wrote `myTalks` entries: stored whole now, my created Talks' bodies taken out after. */
    async upsert(entries: Record<string, unknown>): Promise<number> {
      entries = Object.fromEntries(Object.entries(entries).filter(([, entry]) => !isRetiredPairTagCopy(entry)));
      const at = new Map<string, number>();
      for (const key of Object.keys(entries)) {
        const next = (generation.get(key) ?? 0) + 1;
        generation.set(key, next);
        at.set(key, next);
      }
      // Until storage confirms the write, a read of these entries gets them from here: on a phone the
      // confirmation is slow, and a read of the Talk just created found it nowhere (release smoke 07).
      for (const [key, entry] of Object.entries(entries)) writing.set(key, { entry, at: at.get(key)! });
      let written: number;
      try {
        written = await collections.upsert(COLLECTION, entries);
        const index = await broadcastIndex;
        if (index) for (const [key, entry] of Object.entries(entries)) {
          if (generation.get(key) === at.get(key)) indexBroadcastEntry(index, key, entry);
        }
      } catch (error) {
        broadcastIndex = undefined;
        throw error;
      } finally {
        for (const key of Object.keys(entries)) if (writing.get(key)?.at === at.get(key)) writing.delete(key);
      }
      for (const [key, entry] of Object.entries(entries) as Array<[string, any]>) {
        if (entry?.role !== 'created' || !entry.fullTalk || !Array.isArray(entry.fullTalk.questions)) continue;
        track(settle(key, entry, at.get(key)!));
      }
      return written;
    },

    /** The app removed entries: a body taken out later must not bring one back. */
    async remove(keys: string[]): Promise<number> {
      const at = keys.map((key) => {
        const next = (generation.get(key) ?? 0) + 1;
        generation.set(key, next);
        writing.set(key, { entry: undefined, at: next });
        return next;
      });
      try {
        const removed = await collections.remove(COLLECTION, keys);
        const index = await broadcastIndex;
        if (index) keys.forEach((key, i) => { if (generation.get(key) === at[i]) index.delete(key); });
        return removed;
      } catch (error) {
        broadcastIndex = undefined;
        throw error;
      } finally {
        keys.forEach((key, i) => { if (writing.get(key)?.at === at[i]) writing.delete(key); });
      }
    },

    async broadcastIds(): Promise<string[]> {
      const read = broadcastIndex ??= collections.all(COLLECTION).then((stored) => {
        const index = new Map<string, number>();
        for (const [key, entry] of Object.entries(stored)) indexBroadcastEntry(index, key, entry);
        return index;
      });
      const index = await read.catch((error) => {
        if (broadcastIndex === read) broadcastIndex = undefined;
        throw error;
      });
      const now = Date.now();
      return [...index].flatMap(([key, expiry]) => !Number.isFinite(expiry) || expiry >= now ? [key] : []);
    },

    revision(key: string): number { return generation.get(key) ?? 0; },

    /** Every entry, bodies read back from the graph. */
    async all(): Promise<Record<string, unknown>> {
      const stored = await collections.all(COLLECTION);
      const out: Record<string, unknown> = {};
      await Promise.all(Object.entries(stored).map(async ([key, entry]) => { out[key] = await rebuild(key, entry); }));
      return out;
    },

    async get(key: string, committedOnly = false): Promise<unknown> {
      const inFlight = writing.get(key);
      if (inFlight) return committedOnly ? undefined : inFlight.entry;
      return rebuild(key, await collections.get(COLLECTION, key));
    },

    status(): MyTalksBodiesStatus {
      return { ...counts };
    },

    /** Wait for bodies being taken out (tests, and a host shutting down). */
    async idle(): Promise<void> {
      while (pending.size) await Promise.all([...pending]);
      await ownTalks.idle();
    },
  };
}

export type MyTalksBodies = ReturnType<typeof createMyTalksBodies>;
