/** @jest-environment node */
import { backfillRecentAnswerPage, indexRecentAnswer, recentAnswerPage } from '../../core/device-graph/recent-answer-index';
import { addToIndex } from '../../core/device-graph/index-buckets';
import { link, memoryNodeStore } from '../../core/device-graph/node-store';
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
  // Directory + one bucket + at most four node reads for each of 200 candidates.
  expect(reads.mock.calls.length).toBeLessThanOrEqual(802);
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
});

it('reports missing source coverage when answers exist but the event directory is absent', async () => {
  const store = memoryNodeStore();
  const souls = graphSouls();
  await store.put(souls.index('me'), { '2026-12': link('missing-bucket') });
  expect(await backfillRecentAnswerPage(store, 'local/')).toEqual({ scanned: 0, missing: 1 });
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
  await store.put(souls.index('answered/talk'), { ev: link(souls.event('event-0000')) });
  const reads = jest.spyOn(store, 'get');
  let cursor: { day: string; eventId: string } | undefined;
  let found: string[] = [];
  let pages = 0;
  do {
    reads.mockClear();
    const page = await recentAnswerPage(store, 'local/', cursor ? { cursor } : {});
    expect(reads.mock.calls.length).toBeLessThanOrEqual(802);
    found = found.concat(page.eventIds);
    cursor = page.next;
    pages += 1;
  } while (cursor && pages < 10);
  expect(pages).toBe(7);
  expect(found).toEqual(['event-0000']);
});
