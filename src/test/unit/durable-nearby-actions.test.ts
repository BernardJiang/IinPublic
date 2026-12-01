import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import { DurableNearbyActions } from '../../web/services/durable-nearby-actions';
import type { CoreRequester } from '../../web/services/node-core-link';

describe('DurableNearbyActions', () => {
  it('does not fall back on transient capability errors and reprobes a replacement host', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const modern = jest.fn((request) => handle(request)) as unknown as CoreRequester;
    const old = jest.fn().mockRejectedValue(new Error('unknown request')) as unknown as CoreRequester;
    let core = old;
    const execute = jest.fn();
    const runtime = new DurableNearbyActions({ core: () => core, resume: jest.fn() });
    await runtime.apply('start', undefined, execute);
    core = modern;
    await runtime.apply('refresh', undefined, execute);
    expect(modern).toHaveBeenCalledWith(expect.objectContaining({ name: 'domain.execute' }));
    core = jest.fn().mockRejectedValue(new Error('bridge closed')) as unknown as CoreRequester;
    await expect(runtime.apply('stop', undefined, execute)).rejects.toThrow('bridge closed');
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it('stages the desired action before invoking its platform adapter', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const execute = jest.fn();
    const runtime = new DurableNearbyActions({
      core: () => core,
      resume: jest.fn(),
      consumerId: 'window-a',
      now: () => 100,
    });
    await runtime.apply('start', 'user-1', execute);

    expect(execute).toHaveBeenCalledTimes(1);
    await expect(core({
      name: 'domain.pending', consumerId: 'audit', kinds: ['nearby.apply'], leaseMs: 1,
    })).resolves.toEqual([]);
  });

  it('leaves a failed action retryable for a later page lifetime', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const failed = new DurableNearbyActions({
      core: () => core,
      resume: jest.fn(),
      consumerId: 'old-window',
      now: () => 100,
    });
    await expect(failed.apply('refresh', 'user-1', () => {
      throw new Error('radio unavailable');
    })).rejects.toThrow('radio unavailable');

    const resume = jest.fn();
    const recovered = new DurableNearbyActions({
      core: () => core,
      resume,
      consumerId: 'new-window',
      now: () => 101,
    });
    await expect(recovered.drain()).resolves.toBe(1);
    expect(resume).toHaveBeenCalledWith('refresh', 'user-1');
  });

  it('continues other claimed actions when one replay fails', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    for (const [id, action] of [['a', 'start'], ['b', 'refresh']] as const) {
      await core({ name: 'domain.execute', command: {
        version: 1, commandId: id, aggregateId: 'nearby', kind: 'stage-effects',
        intents: [{ kind: 'nearby.apply', action }],
      } });
    }
    const resume = jest.fn().mockRejectedValueOnce(new Error('identity unavailable')).mockResolvedValue(undefined);
    const runtime = new DurableNearbyActions({ core: () => core, resume });
    await expect(runtime.drain()).resolves.toBe(1);
    expect(resume).toHaveBeenCalledTimes(2);
    const report = await core({ name: 'domain.diagnostics' });
    expect(report.states).toEqual(expect.objectContaining({ pending: 1, succeeded: 1, 'in-flight': 0 }));
  });

  it('uses the platform adapter directly when an old core lacks commands', async () => {
    const oldCore = jest.fn(async () => { throw new Error('unknown request'); }) as unknown as CoreRequester;
    const execute = jest.fn();
    const runtime = new DurableNearbyActions({ core: () => oldCore, resume: jest.fn() });
    await runtime.apply('stop', undefined, execute);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
