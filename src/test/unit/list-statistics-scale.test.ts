import { readOfferCoverage, recordOfferPositions } from '../../core/device-graph/sync/offer-coverage';
import { putKeyed } from '../../core/device-graph/keyed-buckets';
import { createExchangeIndex, type OutcomeRecord } from '../../core/device-graph/exchanged';
import { memoryNodeStore } from '../../core/device-graph/node-store';
import { DeviceGraphHostFacade } from '../../web/app/device-graph-host-facade';
import { reconcileReplyDetails } from '../../web/ui/survey-statistics-model';
import type { ExchangeRecord } from '../../core/exchanges';
import { authorOutcomeFor, exchangeRecordFor } from '../../core/exchange-recording';
import { buildTalkResponsesFromExchanges, deriveLocalCreatorReplies } from '../../core/peer-derivation';
import { replyDetailKey } from '../../shared/talk-stats';
import type { TalkOfferCursor, TalkResultActivity } from '../../shared/talk-stats';
import type { CoreRequest } from '../../core/protocol';

it('qualifies 300 Talks and 500 peers with bounded outcome reads and exact retained reply details', async () => {
  const talkIds = Array.from({ length: 300 }, (_, i) => `talk-${i}`);
  const peers = Array.from({ length: 500 }, (_, i) => `peer-${String(i).padStart(3, '0')}`);
  const busy = talkIds[0]!;
  const disk = memoryNodeStore();
  let reads = 0;
  const store = { ...disk, get: async (soul: string) => { reads++; return disk.get(soul); } };
  const older = '2026-11-20T10:00:00Z';
  const newer = '2026-12-21T10:00:00Z';
  const late = '2026-12-23T10:00:00Z';
  let exchange = createExchangeIndex(store);
  const reference = new Map<string, Map<string, OutcomeRecord>>();
  const record = (id: string, at?: string): OutcomeRecord => ({
    outcome: 'matched', responseId: id, version: 1, respondedAt: older,
    ...(at ? { receivedAt: at } : {}), talkVersionId: 'rev-1',
  });
  async function accept(talkId: string, peerId: string, row: OutcomeRecord) {
    const known = reference.get(talkId) ?? new Map();
    known.set(peerId, row);
    reference.set(talkId, known);
    await exchange.setOutcome(talkId, peerId, row);
  }
  for (const peer of peers) await accept(busy, peer, record(peer, older));
  for (let i = 1; i < 275; i++) {
    await accept(talkIds[i]!, peers[i]!, record(`small-${i}`, i === 1 ? undefined : newer));
  }
  await accept(busy, peers[498]!, record('late-reply', late));
  const edited = { ...record('unchanged-id', newer), version: 2, talkVersionId: 'rev-2', outcome: 'ignored' as const };
  await accept(busy, peers[0]!, edited);
  await exchange.setOutcome(busy, peers[0]!, { ...edited, version: 1, receivedAt: late });
  await exchange.setOutcome(busy, peers[0]!, { ...edited, receivedAt: late });
  await exchange.clearOutcome(busy, peers[499]!);
  reference.get(busy)!.delete(peers[499]!);
  const writes = disk.writes;
  exchange = createExchangeIndex(store);
  reads = 0;

  let largestCountPage = 0;
  let largestRecordPage = 0;
  const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
  facade.connect(async (request: CoreRequest) => {
    if (request.name === 'graph.outcomes') {
      largestCountPage = Math.max(largestCountPage, request.talkIds.length);
      return Object.fromEntries(await Promise.all(request.talkIds.map(async (id) => [id, await exchange.outcomes(id)])));
    }
    if (request.name === 'graph.outcomeRecords') {
      // The first RPC shares its receipt budget across all requested Talks.
      return { [busy]: await exchange.outcomeRecords(busy, 200) };
    }
    if (request.name === 'graph.outcomeRecordsFor') {
      largestRecordPage = Math.max(largestRecordPage, request.responderIds.length);
      return exchange.outcomeRecordsFor(request.talkId, request.responderIds);
    }
    throw new Error('Unexpected core request');
  });
  const start = performance.now();
  let first: TalkResultActivity | undefined;
  const activity = await new Promise<TalkResultActivity>((resolve) => {
    void facade.talkResultActivity(busy, () => true, (page) => {
      if (!page) return;
      first ??= page;
      if (!page.cohortPending) resolve(page);
    });
  });
  expect(first).toMatchObject({ knownResponders: 499, cohortPending: true, unknownReceiptCount: 299 });
  expect(activity).toMatchObject({
    knownResponders: 499, ignores: 1, cohortPending: false, latestObservedAt: Date.parse(late),
  });
  expect(activity.cohort).toEqual(Object.fromEntries(reference.get(busy)!));
  const exchanges: ExchangeRecord[] = [...reference.get(busy)!].map(([peerId, reply]) => ({
    peerId, peerName: peerId, version: reply.version, responseId: reply.responseId, talkVersionId: reply.talkVersionId!,
    direction: 'sent', date: older, talkId: busy, title: 'Fixture', outcome: 'match',
  }));
  // A stale edit still in the exchange log cannot enter today's breakdown.
  exchanges[0]!.version = 1;
  const details = reconcileReplyDetails(busy, exchanges, activity.cohort!);
  expect(details.get('rev-1')).toHaveLength(498);
  expect(details.has('rev-2')).toBe(false);
  const detailReads = reads;
  const detailMs = Math.round(performance.now() - start);
  reads = 0;
  const all = await new Promise<Record<string, TalkResultActivity>>((resolve) => {
    void facade.dashboardActivity(talkIds, () => true, resolve);
  });
  for (const id of talkIds) {
    const rows = reference.get(id) ?? new Map();
    expect(all[id]?.knownResponders).toBe(rows.size);
    expect(all[id]?.cohort).toEqual(Object.fromEntries(rows));
  }
  expect(all[talkIds[1]!]?.unknownReceiptCount).toBe(1);
  expect(largestCountPage).toBe(50);
  expect(largestRecordPage).toBe(100);
  expect(detailReads).toBeLessThan(700);
  expect(reads).toBeLessThan(4_000);
  expect(disk.writes).toBe(writes);
  console.info(`300 Talks / 500 peers: Results ${detailMs} ms, ${detailReads} node reads; dashboard ${reads} node reads; ${writes} setup writes`);
});

// A reply read from the pair's own records is stored without a number. Results and Statistics showed it as 0 % (merge of 2027-01-01).
it('counts a reply that was stored without a number, and finds it again behind its answer', () => {
  const input = { talkId: 'coffee', peerId: 'cat', peerName: 'Cat', outcome: 'mismatch' as const, nowIso: '2027-01-01T10:00:00Z', meta: { direction: 'sent' as const } };
  const stored = exchangeRecordFor(input as any);
  expect(stored.responseId).toBeUndefined();
  const counted = [...reconcileReplyDetails('coffee', [stored], { cat: authorOutcomeFor(input as any)!.record } as any).values()].flat();
  expect(counted).toHaveLength(1);
  const keys = buildTalkResponsesFromExchanges('coffee', counted).map((row) => replyDetailKey(row.talkId, row.responderId, row.responseId, row.version));
  const rows = deriveLocalCreatorReplies('me', [stored]);
  expect(rows.map((row) => replyDetailKey(row.talkId, row.responderId, row.responseId, row.version))).toEqual(keys);
});


it('pages the eligible delivery cohort for 500 peers and rejects a changed cohort', async () => {
  const store = memoryNodeStore();
  const peers = Array.from({ length: 500 }, (_, index) => `peer-${String(index).padStart(3, '0')}`);
  const sent = 'local/sync/sent/talk';
  await putKeyed(store, sent, Object.fromEntries([...peers.map((peer) => [peer, 'rev-2']), ['earlier', 'rev-1'], ['legacy', 'rev-2']]));
  await recordOfferPositions(store, 'local/', 'talk', 'rev-2', peers.map((peer, n) => [peer, { n, hash: peer }]));
  for (const [n, peer] of peers.entries()) {
    await store.put(`local/ix/ack/${peer}`, { [n]: JSON.stringify({ n, hash: n === 499 ? 'different-entry' : peer }) });
  }
  const excluded = [peers[0]!, peers[1]!]; // a block and a pruned contact
  const reads = jest.spyOn(store, 'get');
  const writes = store.writes;
  let next: TalkOfferCursor | undefined;
  const confirmed: string[] = [];
  let largestPageReads = 0;
  do {
    reads.mockClear();
    const page = (await readOfferCoverage(store, 'local/', 'talk', 'rev-2', excluded, next))!;
    largestPageReads = Math.max(largestPageReads, reads.mock.calls.length);
    expect(page.offered).toBe(499);
    confirmed.push(...page.confirmed);
    next = page.next;
  } while (next);
  expect(confirmed).toEqual(peers.slice(2, -1));
  expect(largestPageReads).toBeLessThanOrEqual(134);
  expect(store.writes).toBe(writes);
  const first = (await readOfferCoverage(store, 'local/', 'talk', 'rev-2', excluded))!;
  await putKeyed(store, sent, { [peers[2]!]: null });
  expect(await readOfferCoverage(store, 'local/', 'talk', 'rev-2', excluded, first.next)).toBeNull();
  console.info(`500-peer delivery fixture: at most ${largestPageReads} reads per request`);
});
