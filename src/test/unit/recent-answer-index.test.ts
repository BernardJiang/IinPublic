/** @jest-environment node */
import { backfillRecentAnswerPage, indexRecentAnswer, RECENT_ANSWER_INDEX, recentAnswerPage } from '../../core/device-graph/recent-answer-index';
import { addToIndex } from '../../core/device-graph/index-buckets';
import { keyBucket } from '../../core/device-graph/keyed-buckets';
import { rebuildIndexes } from '../../core/device-graph/events';
import { link, linkSoul, memoryNodeStore } from '../../core/device-graph/node-store';
import { graphSouls } from '../../core/device-graph/talk-structure';

it('bounds scans through replaced answers and continues to the remaining current answer', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const when = Date.UTC(2026, 11, 6);
  for (let i = 0; i < 205; i++) {
    const id = `event-${String(i).padStart(3, '0')}`;
    await store.put(souls.event(id), { when, talk: link(souls.event('talk')), gave: link('set') });
    await indexRecentAnswer(store, 'local/', id, when);
  }
  await store.put(souls.index('answered/talk'), { ev: link(souls.event('event-000')) });
  const reads = jest.spyOn(store, 'get');
  const first = await recentAnswerPage(store, 'local/');
  expect(first.eventIds).toEqual([]);
  expect(first.next).toBeDefined();
  // Root + day directory + up to 16 shards + four reads per candidate.
  expect(reads.mock.calls.length).toBeLessThanOrEqual(818);
  const second = await recentAnswerPage(store, 'local/', { cursor: first.next! });
  expect(second.eventIds).toEqual(['event-000']);
  expect(second.next).toBeUndefined();
});

it('backfills the retained event log in resumable bounded slices', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const when = Date.UTC(2026, 11, 6);
  for (let i = 0; i < 3; i++) {
    const id = `answer-${i}`;
    await store.put(souls.event(id), { when, talk: link(souls.event(id)), gave: link('set') });
    await store.put(souls.index(`answered/${id}`), { ev: link(souls.event(id)) });
    await addToIndex(store, souls.index('day'), { key: id, target: souls.event(id), when }, 'hour');
  }
  const first = await backfillRecentAnswerPage(store, 'local/', { limit: 2 });
  expect(first).toMatchObject({ scanned: 2, missing: 0 });
  expect(first.next).toBeDefined();
  const second = await backfillRecentAnswerPage(store, 'local/', { limit: 2, cursor: first.next! });
  expect(second).toEqual({ scanned: 1, missing: 0 });
  expect((await recentAnswerPage(store, 'local/')).eventIds).toEqual(['answer-2', 'answer-1', 'answer-0']);
  const writes = store.writes;
  await backfillRecentAnswerPage(store, 'local/');
  expect(store.writes).toBe(writes);
});

it('reports missing source coverage when answers exist but the event directory is absent', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  await store.put(souls.index('me'), { '2026-12': link('missing-bucket') });
  expect(await backfillRecentAnswerPage(store, 'local/')).toEqual({ scanned: 0, missing: 1 });
});

it('reports an unusable answer timestamp without aborting backfill', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const when = Date.UTC(2026, 11, 6);
  await store.put(souls.event('broken'), { when: 9e15, talk: link(souls.event('talk')), gave: link('set') });
  await addToIndex(store, souls.index('day'), { key: 'broken', target: souls.event('broken'), when }, 'hour');
  expect(await backfillRecentAnswerPage(store, 'local/')).toEqual({ scanned: 1, missing: 1 });
});

it('groups a same-day backfill into at most one write per shard and directory', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const when = Date.UTC(2026, 11, 6);
  for (let i = 0; i < 100; i++) {
    const id = `old-${String(i).padStart(3, '0')}`;
    await store.put(souls.event(id), { when, talk: link(souls.event(id)), gave: link('set') });
    await addToIndex(store, souls.index('day'), { key: id, target: souls.event(id), when }, 'hour');
  }
  const before = store.writes;
  const page = await backfillRecentAnswerPage(store, 'local/');
  expect(page.scanned).toBe(100);
  // At most 16 shards, their day directory, and the root directory.
  expect(store.writes - before).toBeLessThanOrEqual(18);
});

it('keeps candidate node reads bounded as a single-day history grows', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const when = Date.UTC(2026, 11, 6);
  for (let i = 0; i < 1_201; i++) {
    const id = `event-${String(i).padStart(4, '0')}`;
    await store.put(souls.event(id), { when, talk: link(souls.event('talk')), gave: link('set') });
    await indexRecentAnswer(store, 'local/', id, when);
  }
  const daySoul = `${souls.index(RECENT_ANSWER_INDEX)}/2026-12-06`;
  const directory = await store.get(daySoul);
  const shards = await Promise.all(Object.keys(directory ?? {}).map((shard) => store.get(`${daySoul}/${shard}`)));
  expect(shards).toHaveLength(16);
  expect(Math.max(...shards.map((node) => Object.keys(node ?? {}).length))).toBeLessThan(301);
  await store.put(souls.index('answered/talk'), { ev: link(souls.event('event-0000')) });
  const reads = jest.spyOn(store, 'get');
  let cursor: { day: string; eventId: string } | undefined;
  let found: string[] = [];
  let pages = 0;
  do {
    reads.mockClear();
    const page = await recentAnswerPage(store, 'local/', cursor ? { cursor } : {});
    expect(reads.mock.calls.length).toBeLessThanOrEqual(818);
    found = found.concat(page.eventIds);
    cursor = page.next;
    pages += 1;
  } while (cursor && pages < 10);
  expect(pages).toBe(7);
  expect(found).toEqual(['event-0000']);
});

it('checks candidates concurrently without changing their order', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const when = Date.UTC(2026, 11, 6);
  for (let i = 0; i < 32; i++) {
    const id = `event-${String(i).padStart(2, '0')}`;
    await store.put(souls.event(id), { when, talk: link(souls.event(id)), gave: link('set') });
    await store.put(souls.index(`answered/${id}`), { ev: link(souls.event(id)) });
    await indexRecentAnswer(store, 'local/', id, when);
  }
  const get = store.get.bind(store);
  let active = 0;
  let maximum = 0;
  jest.spyOn(store, 'get').mockImplementation(async (soul) => {
    if (!soul.startsWith(souls.event('event-'))) return get(soul);
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    const result = await get(soul);
    active -= 1;
    return result;
  });
  const first = await recentAnswerPage(store, 'local/', { limit: 20 });
  expect(first.eventIds).toEqual(Array.from({ length: 20 }, (_, i) => `event-${String(31 - i).padStart(2, '0')}`));
  expect(maximum).toBeGreaterThan(1);
  expect(maximum).toBeLessThanOrEqual(16);
  expect((await recentAnswerPage(store, 'local/', { limit: 20, cursor: first.next! })).eventIds)
    .toEqual(Array.from({ length: 12 }, (_, i) => `event-${String(11 - i).padStart(2, '0')}`));
});

it('does not rewrite an existing shard directory for each answer', async () => {
  const store = memoryNodeStore();
  const when = Date.UTC(2026, 11, 6);
  const first = 'event-first';
  const second = Array.from({ length: 100 }, (_, i) => `event-${i}`).find((id) => keyBucket(id) === keyBucket(first))!;
  await indexRecentAnswer(store, 'local/', first, when);
  const before = store.writes;
  await indexRecentAnswer(store, 'local/', second, when);
  expect(store.writes - before).toBe(1);
});

it('retries the shard directory when its first write fails', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const root = souls.index(RECENT_ANSWER_INDEX);
  const when = Date.UTC(2026, 11, 6);
  const put = store.put.bind(store);
  let fail = true;
  jest.spyOn(store, 'put').mockImplementation(async (soul, value) => {
    if (soul === root && fail) { fail = false; throw new Error('injected folder write failure'); }
    return put(soul, value);
  });
  await expect(indexRecentAnswer(store, 'local/', 'event-1', when)).rejects.toThrow('injected folder write failure');
  await indexRecentAnswer(store, 'local/', 'event-1', when);
  expect(linkSoul((await store.get(root))?.['2026-12-06'])).toBe(`${root}/2026-12-06`);
});

it('rebuilds shared shard links once even when many events use the same day', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  const when = Date.UTC(2026, 11, 6);
  for (let i = 0; i < 50; i++) {
    const id = `event-${String(i).padStart(3, '0')}`;
    await store.put(souls.event(id), { when, talk: link(souls.event(id)), gave: link('set') });
    await addToIndex(store, souls.index('day'), { key: id, target: souls.event(id), when }, 'hour');
  }
  const reads = jest.spyOn(store, 'get');
  await rebuildIndexes(store);
  const root = souls.index(RECENT_ANSWER_INDEX);
  expect(reads.mock.calls.filter(([soul]) => soul === root).length).toBeLessThanOrEqual(16);
  expect(reads.mock.calls.filter(([soul]) => soul === `${root}/2026-12-06`).length).toBeLessThanOrEqual(16);
  expect((await recentAnswerPage(store, 'local/')).eventIds).toHaveLength(50);
});
