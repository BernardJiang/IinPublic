/** Private chronological access path for current answers, derived from answer events. */
import { addToIndex, bucketOf } from './index-buckets';
import { link, linkSoul, type NodeStore } from './node-store';
import { graphSouls } from './talk-structure';

export async function indexRecentAnswer(store: NodeStore, prefix: string, eventId: string, when: number): Promise<void> {
  const souls = graphSouls(prefix);
  await addToIndex(store, souls.index('recent-answers'), { key: eventId, target: souls.event(eventId), when }, 'day');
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
  for (const hour of hours) {
    if (buckets++ >= 12) return { scanned, missing, next: { hour, eventId: '\uffff' } };
    const node = await store.get(linkSoul(directory?.[hour])!);
    if (!node) { missing += 1; continue; }
    const ids = Object.keys(node).filter((id) => !!linkSoul(node[id]))
      .filter((id) => !options.cursor || hour !== options.cursor.hour || id < options.cursor.eventId).sort().reverse();
    for (const eventId of ids) {
      const event = await store.get(souls.event(eventId));
      if (!event) missing += 1;
      else if (!event.by && linkSoul(event.gave) && linkSoul(event.talk)) {
        const when = Number(event.when);
        if (Number.isFinite(when) && when > 0) {
          const root = souls.index('recent-answers');
          const day = bucketOf(when, 'day');
          const bucket = `${root}/${day}`;
          const [current, folder] = await Promise.all([store.get(bucket), store.get(root)]);
          const writes: Promise<void>[] = [];
          if (linkSoul(current?.[eventId]) !== souls.event(eventId)) writes.push(store.put(bucket, { [eventId]: link(souls.event(eventId)) }));
          if (linkSoul(folder?.[day]) !== bucket) writes.push(store.put(root, { [day]: link(bucket) }));
          await Promise.all(writes);
        }
        else missing += 1;
      }
      scanned += 1;
      if (scanned >= limit) return { scanned, missing, next: { hour, eventId } };
    }
  }
  return { scanned, missing };
}

/** One bounded page of current answer-event IDs. A cursor represents the last scanned entry. */
export async function recentAnswerPage(store: NodeStore, prefix: string, options: {
  limit?: number; cursor?: { day: string; eventId: string };
} = {}): Promise<{ eventIds: string[]; next?: { day: string; eventId: string } }> {
  const souls = graphSouls(prefix);
  const root = souls.index('recent-answers');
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
    const node = await store.get(linkSoul(directory?.[day])!);
    const ids = Object.keys(node ?? {}).filter((id) => !!linkSoul(node?.[id]))
      .filter((id) => !options.cursor || day !== options.cursor.day || id < options.cursor.eventId).sort().reverse();
    for (const eventId of ids) {
      const event = await store.get(souls.event(eventId));
      const talkSoul = linkSoul(event?.talk);
      if (talkSoul && linkSoul(event?.gave) && !event?.by && talkSoul.startsWith(souls.event(''))) {
        const talkId = talkSoul.slice(souls.event('').length);
        const [current, deleted, mine] = await Promise.all([
          store.get(souls.index(`answered/${talkId}`)), store.get(souls.index(`deleted/${talkId}`)), store.get(souls.mine(`talk/${talkId}`)),
        ]);
        if (linkSoul(current?.ev) === souls.event(eventId) && !linkSoul(deleted?.ev) && mine?.deleted !== true) eventIds.push(eventId);
      }
      scanned += 1;
      if (eventIds.length >= limit || scanned >= 200) return { eventIds, next: { day, eventId } };
    }
  }
  return { eventIds };
}
