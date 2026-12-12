/** Private chronological access path for current answers, derived from answer events. */
import { addToIndex, bucketOf } from './index-buckets';
import { keyBucket, readKeyed } from './keyed-buckets';
import { link, linkSoul, type GraphNode, type NodeStore } from './node-store';
import { graphSouls } from './talk-structure';

/** Versioned so existing installations backfill before using the sharded representation. */
export const RECENT_ANSWER_INDEX = 'recent-answers-v2';
const knownShards = new WeakMap<NodeStore, Set<string>>();

/** Call when a repair or rebuild may have removed index directory links. */
export function forgetRecentAnswerShards(store: NodeStore): void {
  knownShards.delete(store);
}

export async function indexRecentAnswer(store: NodeStore, prefix: string, eventId: string, when: number): Promise<void> {
  const souls = graphSouls(prefix);
  const root = souls.index(RECENT_ANSWER_INDEX);
  const day = bucketOf(when, 'day');
  const shard = keyBucket(eventId);
  const shardSoul = `${root}/${day}/${shard}`;
  let known = knownShards.get(store);
  if (!known) { known = new Set(); knownShards.set(store, known); }
  const folderKey = `${root}/${day}/${shard}`;
  const needsLink = !known.has(folderKey);
  await Promise.all([
    store.put(shardSoul, { [eventId]: link(souls.event(eventId)) }),
    ...(needsLink ? [addToIndex(store, root, { key: shard, target: shardSoul, when }, 'day')] : []),
  ]);
  if (needsLink) {
    if (known.size >= 50_000) known.clear();
    known.add(folderKey);
  }
}

/** Backfill one bounded slice of the retained event log. Callers persist the returned cursor. */
export async function backfillRecentAnswerPage(store: NodeStore, prefix: string, options: {
  cursor?: { hour: string; eventId: string }; limit?: number;
} = {}): Promise<{ scanned: number; missing: number; next?: { hour: string; eventId: string } }> {
  const souls = graphSouls(prefix);
  const directory = await store.get(souls.index('day'));
  if (!directory) {
    // An existing Me index with no event directory cannot be safely treated as an empty history.
    const existingAnswers = await store.get(souls.index('me'));
    return { scanned: 0, missing: existingAnswers ? 1 : 0 };
  }
  const hours = Object.keys(directory ?? {}).filter((hour) => /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(hour) && linkSoul(directory?.[hour]))
    .filter((hour) => !options.cursor || hour <= options.cursor.hour).sort().reverse();
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(100, Math.floor(options.limit!))) : 100;
  let scanned = 0;
  let missing = 0;
  let buckets = 0;
  const desired = new Map<string, GraphNode>();
  const plan = (soul: string, key: string, target: string) => {
    const node = desired.get(soul) ?? {};
    node[key] = link(target);
    desired.set(soul, node);
  };
  const flush = async () => {
    // A slice may contain many answers in the same shard: read and update each node once.
    const nodes = [...desired];
    for (let i = 0; i < nodes.length; i += 16) {
      await Promise.all(nodes.slice(i, i + 16).map(async ([soul, entries]) => {
        const current = await store.get(soul);
        const changed = Object.fromEntries(Object.entries(entries).filter(([key, value]) => linkSoul(current?.[key]) !== linkSoul(value)));
        if (Object.keys(changed).length) await store.put(soul, changed);
      }));
    }
  };
  for (const hour of hours) {
    if (buckets++ >= 12) { await flush(); return { scanned, missing, next: { hour, eventId: '\uffff' } }; }
    const node = await store.get(linkSoul(directory?.[hour])!);
    if (!node) { missing += 1; continue; }
    const ids = Object.keys(node).filter((id) => !!linkSoul(node[id]))
      .filter((id) => !options.cursor || hour !== options.cursor.hour || id < options.cursor.eventId).sort().reverse();
    for (const eventId of ids) {
      const event = await store.get(souls.event(eventId));
      if (!event) missing += 1;
      else if (!event.by && linkSoul(event.gave) && linkSoul(event.talk)) {
        const when = Number(event.when);
        if (Number.isFinite(when) && when > 0 && Number.isFinite(new Date(when).getTime())) {
          const root = souls.index(RECENT_ANSWER_INDEX);
          const day = bucketOf(when, 'day');
          const bucket = `${root}/${day}`;
          const shard = keyBucket(eventId);
          const shardSoul = `${bucket}/${shard}`;
          plan(shardSoul, eventId, souls.event(eventId));
          plan(bucket, shard, shardSoul);
          plan(root, day, bucket);
        }
        else missing += 1;
      }
      scanned += 1;
      if (scanned >= limit) { await flush(); return { scanned, missing, next: { hour, eventId } }; }
    }
  }
  await flush();
  return { scanned, missing };
}

/** One bounded page of current answer-event IDs. A cursor represents the last scanned entry. */
export async function recentAnswerPage(store: NodeStore, prefix: string, options: {
  limit?: number; cursor?: { day: string; eventId: string };
} = {}): Promise<{ eventIds: string[]; next?: { day: string; eventId: string } }> {
  const souls = graphSouls(prefix);
  const root = souls.index(RECENT_ANSWER_INDEX);
  const directory = await store.get(root);
  const days = Object.keys(directory ?? {}).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && linkSoul(directory?.[day]))
    .filter((day) => !options.cursor || day <= options.cursor.day).sort().reverse();
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(50, Math.floor(options.limit!))) : 50;
  const eventIds: string[] = [];
  let scanned = 0;
  let buckets = 0;
  for (const day of days) {
    // Bound empty or stale buckets too. Resume at the start of this unexamined day.
    if (buckets++ >= 30) return { eventIds, next: { day, eventId: '\uffff' } };
    const node = await readKeyed(store, linkSoul(directory?.[day])!);
    const ids = Object.keys(node ?? {}).filter((id) => !!linkSoul(node?.[id]))
      .filter((id) => !options.cursor || day !== options.cursor.day || id < options.cursor.eventId).sort().reverse();
    for (let offset = 0; offset < ids.length;) {
      // Independent candidates can be checked together; never exceed the per-page scan budget.
      const batch = ids.slice(offset, offset + Math.min(16, 200 - scanned, limit - eventIds.length));
      const valid = await Promise.all(batch.map(async (eventId) => {
        const event = await store.get(souls.event(eventId));
        const talkSoul = linkSoul(event?.talk);
        if (!talkSoul || !linkSoul(event?.gave) || event?.by || !talkSoul.startsWith(souls.event(''))) return false;
        const talkId = talkSoul.slice(souls.event('').length);
        const [current, deleted, mine] = await Promise.all([
          store.get(souls.index(`answered/${talkId}`)), store.get(souls.index(`deleted/${talkId}`)), store.get(souls.mine(`talk/${talkId}`)),
        ]);
        return linkSoul(current?.ev) === souls.event(eventId) && !linkSoul(deleted?.ev) && mine?.deleted !== true;
      }));
      for (let i = 0; i < batch.length; i++) {
        const eventId = batch[i]!;
        if (valid[i]) eventIds.push(eventId);
        scanned += 1;
        if (eventIds.length >= limit || scanned >= 200) return { eventIds, next: { day, eventId } };
      }
      offset += batch.length;
    }
  }
  return { eventIds };
}
