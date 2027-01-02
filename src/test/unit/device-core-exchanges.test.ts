import { link, memoryNodeStore } from '../../core/device-graph/node-store';
import type { GraphCrypto } from '../../core/device-graph/sync/graph-sync';
/** @jest-environment jsdom */
/** OPEN-91 P1 / OPEN-88 part 2: the exchange log in the device core, and the GUI's view of it. */
import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import { ExchangeStore, exchangeKey, type ExchangeRecord } from '../../core/exchanges';
import {
  connectExchangeCore,
  onExchangesChanged,
  readExchanges,
  readExchangesForTalk,
  recentMatchedTalksForPeers,
  removeExchangePeers,
  resetExchangeViewForTests,
  upsertExchange,
} from '../../web/services/exchange-view';

const exchange = (peerId: string, talkId: string, direction: 'sent' | 'received', extra: Partial<ExchangeRecord> = {}): ExchangeRecord => ({
  peerId, peerName: peerId, talkId, title: talkId, outcome: 'match', direction, date: '2026-10-25T10:00:00.000Z', ...extra,
});

describe('the exchange log in the device core', () => {
  it('keeps one node per person, Talk and direction under local/exchanges, and forgets people', async () => {
    const store = memoryGraphStore();
    const log = new ExchangeStore(store);
    await log.upsert([exchange('ann', 'pizza', 'sent'), exchange('ann', 'pizza', 'received'), exchange('ben', 'jazz', 'sent', { answers: [{ questionId: 'q', answerId: 'a', answerText: 'Yes' }] })]);
    expect((await log.all()).map(exchangeKey).sort()).toEqual(['ann::pizza::received', 'ann::pizza::sent', 'ben::jazz::sent']);
    // Nested content survives the flat Gun record.
    expect((await log.all()).find((record) => record.peerId === 'ben')?.answers?.[0]?.answerText).toBe('Yes');
    expect(await store.childKeys('local/exchanges')).toHaveLength(3);
    expect(await log.removePeers(['ann'])).toBe(2);
    expect((await log.all()).map((record) => record.peerId)).toEqual(['ben']);
  });

  it('hides retracted Talk results even if the archived app id and local reply still exist', async () => {
    const nodeStore = memoryNodeStore();
    const handle = createCoreHandler(memoryGraphStore(), { deviceGraph: {
      nodeStore, randomBytes: (size) => new Uint8Array(size), gun: {}, crypto: {} as GraphCrypto,
    } });
    const talkId = 'legacy-app-id';
    await nodeStore.put(`local/ix/copy/${talkId}`, { talk: link('local/ev/graph-talk') });
    await nodeStore.put('local/mine/talk/graph-talk', { latest: link('local/ev/graph-talk') });
    await handle({ name: 'graph.recordOutcome', talkId, responderId: 'ann',
      record: { responseId: 'reply', version: 1, outcome: 'matched', respondedAt: '2026-10-25T10:00:00Z' } });
    await handle({ name: 'exchanges.upsert', records: [exchange('ann', talkId, 'sent')] });
    const request = { name: 'graph.outcomes' as const, talkIds: [talkId], forStatistics: true };
    expect(await handle(request)).toEqual({ [talkId]: { ann: 'matched' } });
    await nodeStore.put('local/mine/talk/graph-talk', { deleted: true });
    expect(await handle(request)).toEqual({ [talkId]: {} });
    expect(await handle({ name: 'graph.talkOfferCoverage', talkId })).toEqual({ retracted: true });
    expect(await handle({ name: 'exchanges.snapshot' })).toHaveLength(1);
  });

  it('answers the GUI’s requests through one handler, as every host will', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    await handle({ name: 'exchanges.upsert', records: [exchange('ann', 'pizza', 'sent')] });
    expect(await handle({ name: 'exchanges.snapshot' })).toHaveLength(1);
    await expect(handle({ name: 'nope' } as never)).rejects.toThrow('Unknown core request');
  });
});

describe('the GUI’s view of the exchange log', () => {
  const linkTo = (handle: ReturnType<typeof createCoreHandler>) => ({
    snapshot: () => handle({ name: 'exchanges.snapshot' }) as Promise<ExchangeRecord[]>,
    upsert: (records: ExchangeRecord[]) => handle({ name: 'exchanges.upsert', records }),
    removePeers: (peerIds: string[]) => handle({ name: 'exchanges.removePeers', peerIds }),
  });

  beforeEach(() => localStorage.clear());

  it('loads the core’s log, answers reads synchronously, and sends writes to the core', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    await handle({ name: 'exchanges.upsert', records: [exchange('ann', 'pizza', 'sent')] });
    const changed = jest.fn();
    onExchangesChanged(changed);
    await connectExchangeCore(linkTo(handle));
    expect(readExchanges().map(exchangeKey)).toEqual(['ann::pizza::sent']);
    expect(changed).toHaveBeenCalled();

    upsertExchange(exchange('ann', 'pizza', 'received', { roomId: 'nearby-v3' }));
    expect(readExchanges()).toHaveLength(2);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await handle({ name: 'exchanges.snapshot' })).toHaveLength(2);

    removeExchangePeers(['ann']);
    expect(readExchanges()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await handle({ name: 'exchanges.snapshot' })).toEqual([]);
  });

  it('imports an old-style localStorage blob once — old app data and test seeds — and removes it', async () => {
    localStorage.setItem('localTalkExchanges', JSON.stringify({
      'ann::pizza': { peerId: 'ann', talkId: 'pizza', outcome: 'match', direction: 'sent', date: '2026-10-01T00:00:00.000Z' },
      'ben::jazz': { peerId: 'ben', talkId: 'jazz', outcome: 'match', date: '2026-10-01T00:00:00.000Z' },
    }));
    const handle = createCoreHandler(memoryGraphStore());
    await connectExchangeCore(linkTo(handle));
    expect(localStorage.getItem('localTalkExchanges')).toBeNull();
    expect(readExchanges().map(exchangeKey).sort()).toEqual(['ann::pizza::sent', 'ben::jazz::sent']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await handle({ name: 'exchanges.snapshot' })).toHaveLength(2);
    // A seed written later is picked up on the next read.
    localStorage.setItem('localTalkExchanges', JSON.stringify([{ peerId: 'cy', talkId: 'tea', outcome: 'mismatch', direction: 'received', date: '2026-10-02T00:00:00.000Z' }]));
    expect(readExchanges()).toHaveLength(3);
  });

  it('keeps a write as unsaved until the core confirms it, and sends it again at the next start', async () => {
    const store = memoryGraphStore();
    const handle = createCoreHandler(store);
    // A core that never confirms: the page closed mid-save.
    const stalled = { ...linkTo(handle), upsert: () => new Promise<unknown>(() => undefined) };
    await connectExchangeCore(stalled);
    upsertExchange(exchange('ann', 'pizza', 'sent'));
    expect(Object.keys(JSON.parse(localStorage.getItem('iinpublic_exchanges_unsaved_v1') || '{}'))).toEqual(['ann::pizza::sent']);
    expect(await handle({ name: 'exchanges.snapshot' })).toEqual([]);

    // The next start (a fresh view) finds it, sends it, and clears it once stored.
    resetExchangeViewForTests();
    await connectExchangeCore(linkTo(handle));
    expect(readExchanges().map(exchangeKey)).toEqual(['ann::pizza::sent']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await handle({ name: 'exchanges.snapshot' })).toHaveLength(1);
    expect(localStorage.getItem('iinpublic_exchanges_unsaved_v1')).toBeNull();
  });

  it('keeps the newer copy when the view and the core both hold a record', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    await handle({ name: 'exchanges.upsert', records: [exchange('ann', 'pizza', 'sent', { outcome: 'mismatch', date: '2026-10-01T00:00:00.000Z' })] });
    upsertExchange(exchange('ann', 'pizza', 'sent', { outcome: 'match', date: '2026-10-25T00:00:00.000Z' }));
    await connectExchangeCore(linkTo(handle));
    expect(readExchanges()[0]?.outcome).toBe('match');
  });

  it('reduces the current private exchange view to distinct recently matched Talks per peer', () => {
    const since = Date.parse('2026-10-20T00:00:00Z');
    const until = Date.parse('2026-11-19T23:59:59Z');
    const recent = () => [...(recentMatchedTalksForPeers(['ann'], since, until).get('ann') ?? [])];
    upsertExchange(exchange('ann', 'pizza', 'sent', { responseId: 'r1', version: 1, talkVersionId: 'v1' }));
    upsertExchange(exchange('ann', 'pizza', 'received'));
    upsertExchange(exchange('ann', 'older', 'sent', { date: '2026-10-01T00:00:00Z' }));
    expect(recent()).toEqual(['pizza']);
    const edit = upsertExchange(exchange('ann', 'pizza', 'sent', { responseId: 'r1', version: 2, outcome: 'mismatch' }));
    expect(edit.talkVersionId).toBeUndefined();
    expect(recent()).toEqual(['pizza']);
    upsertExchange(exchange('ann', 'pizza', 'received', { outcome: 'mismatch' }));
    expect(recent()).toEqual([]);
    removeExchangePeers(['ann']);
    expect(readExchangesForTalk('pizza')).toEqual([]);
  });
});

describe('the Gun-backed store', () => {
  it('requires a storage acknowledgement before reporting a write as committed', async () => {
    const { gunGraphStore } = await import('../../core/graph-store');
    const chain = { get: () => chain, put: (_value: unknown, _cb: (ack: unknown) => void) => {} };
    await expect(gunGraphStore(chain, { putTimeoutMs: 20 }).put('local/test', { value: 1 })).rejects.toThrow('did not acknowledge');
    chain.put = (_value, cb) => cb({ err: 'disk full' });
    await expect(gunGraphStore(chain).put('local/test', { value: 1 })).rejects.toThrow('disk full');
    chain.put = (_value, cb) => cb({ ok: 1 });
    await expect(gunGraphStore(chain).put('local/test', { value: 1 })).resolves.toBeUndefined();
  });

  it('writes exact souls and parent links without waiting for a missing ancestor lookup', async () => {
    const { gunGraphStore } = await import('../../core/graph-store');
    const writes: Array<{ soul: string; value: unknown }> = [];
    const node = (soul: string): any => ({
      get: (field: string) => node(`${soul}/${field}`),
      put: (value: unknown, cb: (ack: unknown) => void) => { writes.push({ soul, value }); cb({ ok: 1 }); },
    });
    const gun = { get: node };
    await gunGraphStore(gun).put('local/collections/settings/theme', { json: 'dark' });
    expect(writes).toEqual([
      { soul: 'local/collections/settings/theme', value: { json: 'dark' } },
      { soul: 'local/collections/settings', value: { theme: { '#': 'local/collections/settings/theme' } } },
      { soul: 'local/collections', value: { settings: { '#': 'local/collections/settings' } } },
      { soul: 'local', value: { collections: { '#': 'local/collections' } } },
    ]);
    await gunGraphStore(gun).put('local/collections/settings/theme', null);
    expect(writes.at(-1)).toEqual({ soul: 'local/collections/settings/theme', value: null });
  });

  it('a node that does not exist is empty; storage that does not answer is an error to retry', async () => {
    const { gunGraphStore } = await import('../../core/graph-store');
    const silent = { get: () => ({ once: () => {} }) };
    const empty = { get: () => ({ once: (cb: (data: unknown) => void) => cb(undefined) }) };
    await expect(gunGraphStore(silent, { getTimeoutMs: 20 }).childKeys('local/exchanges')).rejects.toThrow('storage did not answer');
    await expect(gunGraphStore(empty).childKeys('local/exchanges')).resolves.toEqual([]);
  });

  it('a found node answers after a short wait; only a miss waits for slow storage, and not on the node', async () => {
    const { gunGraphStore } = await import('../../core/graph-store');
    const waits: number[] = [];
    const gunWith = (data: unknown) => ({ get: () => ({ once: (cb: (d: unknown) => void, opt: { wait: number }) => { waits.push(opt.wait); cb(data); } }) });
    await expect(gunGraphStore(gunWith({ a: 1 })).get('local/x')).resolves.toEqual({ a: 1 });
    expect(waits.splice(0)).toEqual([30]);
    await expect(gunGraphStore(gunWith(undefined)).get('local/x')).resolves.toBeNull();
    expect(waits.splice(0)).toEqual([30, 1500]);
    await expect(gunGraphStore(gunWith(undefined), { missWaitMs: 0 }).get('local/x')).resolves.toBeNull();
    expect(waits.splice(0)).toEqual([30]);
  });
});
