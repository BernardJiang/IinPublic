import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import { DurableNearbyActions } from '../../web/services/durable-nearby-actions';
import { NearbyConnectivityRuntime } from '../../web/services/nearby-connectivity-runtime';
import type { CoreRequester } from '../../web/services/node-core-link';

async function until(predicate: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('journal did not settle');
}

describe('parallel Nearby journal', () => {
  it('runs stop immediately and returns without waiting for blocked persistence', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const staged = new Promise<void>((resolve) => { entered = resolve; });
    const core: CoreRequester = async (request) => {
      if (request.name === 'domain.execute') { entered(); await blocked; }
      return handle(request);
    };
    const effect = jest.fn();
    const actions = new DurableNearbyActions({ core: () => core, resume: async () => 'applied' });
    const stopping = actions.apply('stop', 'user', effect);
    expect(effect).toHaveBeenCalledTimes(1);
    await expect(stopping).resolves.toBeUndefined();
    await staged;
    release();
    await until(async () => (await core({ name: 'domain.diagnostics' })).states.succeeded === 1);
  });

  it('reports a journal failure without undoing a completed local effect', async () => {
    const error = jest.fn();
    const core = jest.fn(async () => { throw new Error('core offline'); }) as unknown as CoreRequester;
    const actions = new DurableNearbyActions({ core: () => core, resume: async () => 'applied', onError: error });
    const effect = jest.fn();
    await expect(actions.apply('stop', 'user', effect)).resolves.toBeUndefined();
    await until(async () => error.mock.calls.length > 0);
    expect(effect).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('[nearby] journal write failed', expect.any(Error));
  });

  it('keeps a failed effect retryable for a later runtime', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const first = new DurableNearbyActions({ core: () => core, resume: async () => 'applied', now: () => 100 });
    await expect(first.apply('refresh', 'user', () => { throw new Error('offline'); })).rejects.toThrow('offline');
    await until(async () => (await core({ name: 'domain.diagnostics' })).states.pending === 1);
    const resume = jest.fn(async () => 'applied' as const);
    const second = new DurableNearbyActions({ core: () => core, resume, now: () => 101 });
    expect(await second.drain()).toBe(1);
    expect(resume).toHaveBeenCalledWith('refresh', 'user');
  });

  it('abandons an old stop when the current runtime wants Nearby running', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const start = jest.fn();
    const stop = jest.fn();
    const runtime = new NearbyConnectivityRuntime({ core: () => core, identityKey: () => 'user',
      createRuntime: async () => ({}), startRuntime: start, stopRuntime: stop, refreshRuntime: jest.fn() });
    await runtime.start();
    await core({ name: 'domain.execute', command: { version: 1, commandId: 'nearby-v3:stop:old', aggregateId: 'nearby-runtime', kind: 'stage-effects',
      intents: [{ kind: 'nearby.apply', action: 'stop', identityKey: 'user' }] } });
    await runtime.drain();
    expect(runtime.state()).toBe('running');
    expect(stop).not.toHaveBeenCalled();
    expect((await core({ name: 'domain.diagnostics' })).states.abandoned).toBe(1);
  });

  it('retries a live page’s failed stop even if another page abandons its journal intent', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const stop = jest.fn().mockRejectedValueOnce(new Error('radio busy')).mockResolvedValue(undefined);
    const makeRuntime = (stopRuntime: () => Promise<void>) => new NearbyConnectivityRuntime({
      core: () => core, identityKey: () => 'user', createRuntime: async () => ({}),
      startRuntime: jest.fn(), stopRuntime, refreshRuntime: jest.fn(),
    });
    const first = makeRuntime(stop);
    const second = makeRuntime(jest.fn().mockResolvedValue(undefined));
    await first.start();
    await second.start();
    await until(async () => (await core({ name: 'domain.diagnostics' })).states.succeeded === 2);
    await expect(first.stop()).rejects.toThrow('radio busy');
    await until(async () => (await core({ name: 'domain.diagnostics' })).states.pending === 1);

    await second.drain();
    expect((await core({ name: 'domain.diagnostics' })).states.abandoned).toBe(1);
    await first.drain();
    expect(stop).toHaveBeenCalledTimes(2);
    expect(first.state()).toBe('stopped');
  });

  it('keeps an intent for another identity pending instead of discarding it', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const runtime = new NearbyConnectivityRuntime({ core: () => core, identityKey: () => 'current',
      createRuntime: async () => ({}), startRuntime: jest.fn(), stopRuntime: jest.fn(), refreshRuntime: jest.fn() });
    await runtime.start();
    await core({ name: 'domain.execute', command: { version: 1, commandId: 'nearby-v3:start:other', aggregateId: 'nearby-runtime', kind: 'stage-effects',
      intents: [{ kind: 'nearby.apply', action: 'start', identityKey: 'other' }] } });
    await runtime.drain();
    const status = await core({ name: 'domain.diagnostics' });
    expect(status.states.pending).toBe(1);
    expect(status.states.abandoned).toBe(0);
  });

  it('runs directly when an older core lacks atomic initial leases', async () => {
    const core = jest.fn(async () => ({ protocolVersion: 2, features: ['domain-command-v1'] })) as unknown as CoreRequester;
    const action = jest.fn();
    const journal = new DurableNearbyActions({ core: () => core, resume: async () => 'applied' });
    await journal.apply('start', 'user', action);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(action).toHaveBeenCalledTimes(1);
    expect(core).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'domain.execute' }));
  });

  it('does not claim legacy Nearby intents', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    await core({ name: 'domain.execute', command: { version: 1, commandId: 'nearby:stop:old', aggregateId: 'nearby-runtime', kind: 'stage-effects',
      intents: [{ kind: 'nearby.apply', action: 'stop' }] } });
    const actions = new DurableNearbyActions({ core: () => core, resume: async () => 'applied' });
    expect(await actions.drain()).toBe(0);
    expect(await core({ name: 'domain.pending', consumerId: 'legacy', intentId: 'nearby:stop:old:0' })).toHaveLength(1);
  });
});
