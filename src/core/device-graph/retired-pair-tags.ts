import type { CollectionStore } from '../collections';
import { isRetiredPairTag, isRetiredPairTagCopy, replaceRetiredAuthoredDraft } from '../../shared/pair-tags';
import type { EventChainSigner } from './chain';
import type { DeviceGraph } from './device-graph';
import { readIndex } from './index-buckets';
import { putKeyed, readKeyed } from './keyed-buckets';
import { linkSoul, type GraphNode } from './node-store';
import { appTalkOf } from './sync/graph-host';
import { graphSouls, readPairTagReplacement } from './talk-structure';
import { trimHistory } from './trim';
import type { GraphTalk } from './talk-events';

type Collections = Pick<CollectionStore, 'all' | 'remove' | 'upsert'>;
const READ_BATCH = 24;

type TalkCopy = {
  [field: string]: unknown;
  talkId?: string;
  graphTalk?: string;
  graphVersion?: string;
};

/** Replace authored Pair tags and erase the retired records on this device once. */
export async function replaceRetiredPairTags(
  graph: DeviceGraph,
  collections: Collections,
  signer: EventChainSigner,
  removeMyTalks: (keys: string[]) => Promise<number>,
  forgetPendingAnswer: (talkId: string) => Promise<void>,
  saveMyTalks: (entries: Record<string, unknown>) => Promise<unknown> = (entries) => collections.upsert('myTalks', entries),
  options: { freshDevice?: boolean } = {},
): Promise<boolean> {
  const { store, prefix } = graph;
  const souls = graphSouls(prefix);
  const migration = `${prefix}migrations/pair-tags`;
  const planSoul = `${migration}/purge`;
  // A device whose storage was empty at start holds nothing from before. Reading it would only
  // wait out storage's not-found grace on each missing node, and graph.identity waits for this:
  // in a browser that held the graph's start (and the app's graph Talk ids) for seconds, so the
  // Talks made meanwhile kept content ids their answers could not reach (e2e stage3/00).
  if (options.freshDevice) {
    await store.put(migration, { done: true });
    return false;
  }
  const state = await store.get(migration);
  if (state?.done === true) return false;

  // Keep a private plan until deletion finishes. Removing a revision also removes the marker
  // that identified it, so a retry must use the same plan.
  let plan = await readKeyed(store, planSoul);
  let replacedDraft = false;
  if (state?.planned !== true) {
    const events = new Map<string, GraphNode>();
    const rows = await readIndex(store, souls.index('day'));
    for (let start = 0; start < rows.length; start += READ_BATCH) {
      await Promise.all(rows.slice(start, start + READ_BATCH).map(async ({ key, target }) => {
        const event = await store.get(target);
        if (event) events.set(key, event);
      }));
    }
    const revisionPrefix = souls.rev('');
    const revs = [...new Set([...events.values()].map((event) => linkSoul(event.rev))
      .filter((rev): rev is string => !!rev?.startsWith(revisionPrefix)))];
    const retiredRevs = new Set<string>();
    for (let start = 0; start < revs.length; start += READ_BATCH) {
      await Promise.all(revs.slice(start, start + READ_BATCH).map(async (rev) => {
        const order = await store.get(`${rev}/order`);
        const ids = Object.values(order ?? {}).filter((value): value is string => typeof value === 'string');
        const questions = await Promise.all(ids.map((id) => store.get(`${rev}/q/${encodeURIComponent(id)}`)));
        if (questions.some(isRetiredPairTag)) retiredRevs.add(rev);
      }));
    }
    const eventPrefix = souls.event('');
    const eventId = (value: unknown): string | undefined => {
      const soul = linkSoul(value);
      return soul?.startsWith(eventPrefix) ? soul.slice(eventPrefix.length) : undefined;
    };
    const obsolete = new Set<string>();
    const retiredTalks = new Set<string>();
    const activeVersions = new Set<string>();
    for (const [id, event] of events) {
      const rev = linkSoul(event.rev);
      if (!rev) continue;
      const talkId = eventId(event.talk) ?? id;
      if (retiredRevs.has(rev)) {
        obsolete.add(id);
        retiredTalks.add(talkId);
      } else {
        activeVersions.add(talkId);
      }
    }
    const replacements = new Map<string, GraphTalk>();
    for (const talkId of retiredTalks) {
      const mine = await store.get(souls.mine(`talk/${talkId}`));
      if (!mine || mine.deleted === true) continue;
      const latestId = eventId(mine.latest);
      const latest = latestId ? events.get(latestId) : undefined;
      const rev = linkSoul(latest?.rev);
      if (!latestId || !rev || latest?.by) continue;
      if (retiredRevs.has(rev)) {
        const structure = await readPairTagReplacement(store, rev.slice(revisionPrefix.length), prefix);
        if (!structure) continue;
        const replacement = await graph.talks.readVersion(talkId, latestId, structure);
        if (!replacement) continue;
        await graph.talks.edit(talkId, replacement);
      }
      // If an earlier run wrote the replacement before stopping, reuse that exact revision.
      const current = await graph.talks.read(talkId);
      if (!current) continue;
      replacements.set(talkId, current);
      if (typeof mine.source === 'string') replacements.set(mine.source, current);
      activeVersions.add(talkId);
    }
    for (const talkId of activeVersions) retiredTalks.delete(talkId);

    // Arrivals and answers can point to a version via one another. Find the affected records
    // before erasing anything, and leave conversations and any newer version's answers intact.
    for (const [id, event] of events) {
      const talkId = eventId(event.talk);
      if (talkId && retiredTalks.has(talkId) && !event.conv) obsolete.add(id);
    }
    for (const [id, event] of events) {
      if (event.conv || event.rev || event.deleted || event.gave || !event.with) continue;
      const version = eventId(event.re);
      if (version && obsolete.has(version)) obsolete.add(id);
    }
    for (const [id, event] of events) {
      const target = eventId(event.re);
      if (event.gave && target && obsolete.has(target)) obsolete.add(id);
    }

    const appIds = new Set(retiredTalks);
    for (const talkId of retiredTalks) {
      const source = (await store.get(souls.mine(`talk/${talkId}`)))?.source;
      if (typeof source === 'string') appIds.add(source);
    }
    const records = ['myTalks', 'chatbotTemplates', 'unattendedAnswers', 'dealTalkByConversation'] as const;
    const entries = await Promise.all(records.map((name) => collections.all(name)));
    for (let i = 0; i < records.length; i++) {
      for (const [key, raw] of Object.entries(entries[i]!)) {
        if (records[i] === 'dealTalkByConversation') {
          if (typeof raw === 'string' && appIds.has(raw)) plan[`${records[i]}/${key}`] = true;
          continue;
        }
        const value = raw as TalkCopy | null;
        if (records[i] === 'myTalks' && value) {
          const retiredBody = isRetiredPairTagCopy(value);
          if (retiredBody || (value.graphVersion && obsolete.has(value.graphVersion))) {
            const appId = value.talkId ?? key;
            let replacement = replacements.get(value.graphTalk ?? appId);
            if (!replacement && retiredBody && value.role === 'created' && !value.graphVersion) {
              const copy = await store.get(souls.index(`copy/${encodeURIComponent(appId)}`));
              const currentId = eventId(copy?.talk) ?? appId;
              if (activeVersions.has(currentId)) replacement = await graph.talks.read(currentId);
            }
            if (replacement) {
              const { fullTalk, fullTalkRest, fullTalkDrop, completedAnswers: _completed, ...row } = value;
              const body = appTalkOf(replacement);
              const rest = Object.fromEntries(Object.entries({ ...(fullTalk as object), ...(fullTalkRest as object) })
                .filter(([field]) => field === 'id' || !(field in body)));
              const drop = Array.isArray(fullTalkDrop) ? fullTalkDrop.filter((field) => field !== 'questions') : [];
              await collections.upsert('myTalks', { [key]: {
                ...row, title: replacement.title, type: replacement.type, language: replacement.language,
                graphTalk: replacement.id, graphVersion: replacement.versionId,
                ...(Object.keys(rest).length ? { fullTalkRest: rest } : {}),
                ...(drop.length ? { fullTalkDrop: drop } : {}),
              } });
              continue;
            }
            const draft = replaceRetiredAuthoredDraft(value, key);
            if (draft) {
              await saveMyTalks({ [key]: draft });
              replacedDraft = true;
              continue;
            }
            plan[`myTalks/${key}`] = true;
            continue;
          }
        }
        if (isRetiredPairTagCopy(value) || (value?.graphVersion && obsolete.has(value.graphVersion)) ||
            appIds.has(key) || (value?.graphTalk && retiredTalks.has(value.graphTalk)) ||
            (value?.talkId && appIds.has(value.talkId))) plan[`${records[i]}/${key}`] = true;
      }
    }
    for (const id of obsolete) plan[`event/${id}`] = true;
    for (const id of retiredTalks) plan[`talk/${id}`] = true;
    for (const id of appIds) plan[`app/${id}`] = true;
    await putKeyed(store, planSoul, plan);
    await store.put(migration, { planned: true });
    if (Object.keys(plan).length) {
      await store.durable?.();
      plan = await readKeyed(store, planSoul);
    }
  }

  // Nothing retired on this device (every fresh one): done, without trimming or erasing anything.
  if (!Object.keys(plan).length) {
    await store.put(migration, { planned: null, done: true });
    return replacedDraft;
  }

  const keys = (kind: string) => Object.keys(plan).filter((key) => key.startsWith(`${kind}/`)).map((key) => key.slice(kind.length + 1));
  const talkIds = keys('talk');
  const appIds = keys('app');
  const oldEvents = new Set(keys('event'));
  async function clearNode(soul: string): Promise<void> {
    const node = await store.get(soul);
    const fields = Object.keys(node ?? {}).filter((key) => node?.[key] != null);
    if (fields.length) await store.put(soul, Object.fromEntries(fields.map((key) => [key, null])));
  }
  for (const id of new Set([...talkIds, ...appIds])) {
    await forgetPendingAnswer(id);
    for (const kind of ['outcome', 'responded']) {
      const index = souls.index(`${kind}/${id}`);
      const peers = Object.keys(await readKeyed(store, index));
      await Promise.all(peers.map((peer) => clearNode(`${index}/by/${peer}`)));
      if (peers.length) await putKeyed(store, index, Object.fromEntries(peers.map((peer) => [peer, null])));
    }
  }
  for (const talkId of talkIds) {
    const sent = await readKeyed(store, `${prefix}sync/sent/${talkId}`);
    const received = await store.get(souls.index(`received/${talkId}`));
    const peers = [...Object.keys(sent), ...Object.keys(received ?? {})];
    await graph.exchange.forgetTalk(talkId, peers);
    await putKeyed(store, `${prefix}sync/sent/${talkId}`, Object.fromEntries(Object.keys(sent).map((peer) => [peer, null])));
  }

  const pending = `${prefix}pending/answers`;
  const notes = await readKeyed(store, pending);
  const removedNotes = Object.entries(notes).flatMap(([key, value]) => {
    if (typeof value !== 'string') return [];
    try {
      const note = JSON.parse(value) as { talkId: string; eventId: string };
      return talkIds.includes(note.talkId) || oldEvents.has(note.eventId) ? [[key, null]] : [];
    } catch { return []; }
  });
  if (removedNotes.length) await putKeyed(store, pending, Object.fromEntries(removedNotes));
  const myTalks = keys('myTalks');
  if (myTalks.length) await removeMyTalks(myTalks);
  for (const collection of ['chatbotTemplates', 'unattendedAnswers', 'dealTalkByConversation'] as const) {
    const dropped = keys(collection);
    if (dropped.length) await collections.remove(collection, dropped);
  }

  await trimHistory(store, souls, signer, { usage: async () => undefined, purgeEvents: oldEvents });
  for (const id of oldEvents) {
    const soul = `${prefix}sync/version/${id}`;
    // A sender with a queued offer needs to tell peers that its body was withdrawn.
    const version = await store.get(soul);
    if (typeof version?.h === 'string') await store.put(soul, { h: null, k: null, retired: version.h });
  }
  for (const id of talkIds) await clearNode(souls.mine(`talk/${id}`));
  const retiredLinks = new Set(talkIds.map((id) => souls.event(id)));
  for (const id of appIds) {
    const soul = souls.index(`copy/${encodeURIComponent(id)}`);
    const linked = linkSoul((await store.get(soul))?.talk);
    if (linked && retiredLinks.has(linked)) await clearNode(soul);
  }
  await store.durable?.();
  await putKeyed(store, planSoul, Object.fromEntries(Object.keys(plan).map((key) => [key, null])));
  await store.put(migration, { planned: null, done: true });
  return replacedDraft || Object.keys(plan).length > 0;
}
