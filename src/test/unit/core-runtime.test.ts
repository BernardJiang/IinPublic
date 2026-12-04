import { CoreRuntime, coreChangeTargets, type CoreChange } from '../../core/core-runtime';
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
});
