import { CORE_SETTLE_WAIT_MS, CoreRuntime, coreChangeTargets, type CoreChange } from '../../core/core-runtime';
import type { CoreRequest } from '../../core/protocol';

describe('CoreRuntime host invalidations', () => {
  it('classifies collection, exchange and graph mutations without invalidating reads', () => {
    expect(coreChangeTargets({ name: 'collection.upsert', collection: 'myTalks', entries: {} }))
      .toEqual(['collection:myTalks']);
    expect(coreChangeTargets({ name: 'graph.offer', talkId: 't1', recipients: ['p1'] }))
      .toEqual(['exchangeState', 'graphTab']);
    expect(coreChangeTargets({ name: 'graph.tabSnapshot' })).toEqual([]);
  });

  it('emits only after a mutation commits and revisions follow commit order', async () => {
    const changes: CoreChange[] = [];
    const runtime = new CoreRuntime(async (request) => {
      if (request.name === 'collection.remove') throw new Error('write failed');
      return request.name;
    });
    runtime.onCoreChange((change) => changes.push(change));

    await runtime.request({ name: 'collection.upsert', collection: 'settings', entries: { a: 1 } });
    await runtime.request({ name: 'exchanges.upsert', records: [] });
    await expect(runtime.request({ name: 'collection.remove', collection: 'settings', keys: ['a'] }))
      .rejects.toThrow('write failed');

    expect(changes).toEqual([
      { revision: 1, targets: ['collection:settings'] },
      { revision: 2, targets: ['exchangeState'] },
    ]);
  });

  it('keeps listeners while replacing a wiped host and asks them to resnapshot', async () => {
    const changes: CoreChange[] = [];
    const runtime = new CoreRuntime(async () => 'old');
    runtime.onCoreChange((change) => changes.push(change));
    runtime.replace(async (_request: CoreRequest) => 'new');
    await expect(runtime.request({ name: 'exchanges.snapshot' })).resolves.toBe('new');
    expect(changes).toEqual([{ revision: 1, targets: ['*'], reset: true }]);
  });

  it('settled() waits for requests already running, and gives up at its deadline', async () => {
    let finish: (value: unknown) => void = () => {};
    const runtime = new CoreRuntime(() => new Promise((resolve) => { finish = resolve; }));
    void runtime.request({ name: 'collection.upsert', collection: 'myTalks', entries: { t: 1 } });
    let settled = false;
    const waiting = runtime.settled(5_000).then((done) => { settled = done; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    finish('written');
    await waiting;
    expect(settled).toBe(true);

    void runtime.request({ name: 'collection.upsert', collection: 'myTalks', entries: { t: 2 } });
    await expect(runtime.settled(30)).resolves.toBe(false);
    finish('written');
    await expect(runtime.settled(1_000)).resolves.toBe(true);
    await expect(new CoreRuntime(async () => 'idle').settled(0)).resolves.toBe(true);
  });

  it('names the requests still running, so an erase that gives up says what held it', async () => {
    let finish: (value: unknown) => void = () => {};
    const runtime = new CoreRuntime(() => new Promise((resolve) => { finish = resolve; }));
    void runtime.request({ name: 'graph.broadcastIds' } as CoreRequest);
    expect(runtime.pendingNames()).toEqual(['graph.broadcastIds']);
    finish('done');
    await runtime.settled(1_000);
    expect(runtime.pendingNames()).toEqual([]);
  });

  // BUG-64 (2027-01-01): "Erase my data, keep my ID" always took 20 s in a browser.
  it('an erase does not wait for a pull that is asked again as soon as it is woken', async () => {
    let wake: () => void = () => {};
    const handler = Object.assign(() => new Promise((resolve) => { wake = () => resolve('nothing'); }), { wakePull: () => wake() });
    const runtime = new CoreRuntime(handler as any);
    let pulls = 0;
    const loop = (async () => { for (;;) { pulls += 1; await runtime.request({ name: 'graph.pull', waitMs: 20_000 } as CoreRequest); } })().catch((error) => error.message);
    runtime.wakePull();
    runtime.quiesce();
    expect(await runtime.settled(500)).toBe(true);
    expect(await loop).toBe('device erase in progress');
    expect(pulls).toBe(2);
    // The erase gave up: the core takes work again.
    runtime.resume();
    const later = runtime.request({ name: 'graph.pull' } as CoreRequest);
    runtime.wakePull();
    expect(await later).toBe('nothing');
  });

  // test:all 2026-12-14: a durable outbox write (`domain.execute`) is two storage writes in a row,
  // each waiting up to 8 s for its acknowledgement; phone nodes took ~15 s and every phone-path reset
  // failed with the old 10 s wait.
  it('an erase waits longer than two unacknowledged storage writes', () => {
    expect(CORE_SETTLE_WAIT_MS).toBeGreaterThan(2 * 8_000);
  });
});
