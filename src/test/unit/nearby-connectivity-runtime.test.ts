import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import { NearbyConnectivityRuntime } from '../../web/services/nearby-connectivity-runtime';
import type { CoreRequester } from '../../web/services/node-core-link';

type Runtime = { id: string };

describe('NearbyConnectivityRuntime', () => {
  it('owns runtime lifecycle while keeping platform actions behind ports', async () => {
    const startRuntime = jest.fn();
    const stopRuntime = jest.fn();
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      core: () => null,
      identityKey: () => 'user-1',
      createRuntime: async (id) => ({ id }),
      startRuntime,
      stopRuntime,
      refreshRuntime: jest.fn(),
    });

    await expect(runtime.start()).resolves.toEqual({ id: 'user-1' });
    expect(runtime.state()).toBe('running');
    expect(startRuntime).toHaveBeenCalledWith({ id: 'user-1' });
    await runtime.stop();
    expect(stopRuntime).toHaveBeenCalledWith({ id: 'user-1' });
    expect(runtime.state()).toBe('stopped');
  });

  it('replays a failed durable start and rebuilds the runtime', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    let fail = true;
    const startRuntime = jest.fn(() => {
      if (fail) throw new Error('radio offline');
    });
    const createRuntime = jest.fn(async (id: string) => ({ id }));
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      core: () => core,
      identityKey: () => 'user-1',
      createRuntime,
      startRuntime,
      stopRuntime: jest.fn(),
      refreshRuntime: jest.fn(),
    });

    await expect(runtime.start()).resolves.toBeNull();
    fail = false;
    await expect(runtime.drain()).resolves.toBe(1);
    expect(runtime.state()).toBe('running');
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(startRuntime).toHaveBeenCalledTimes(2);
  });

  it('does not acknowledge a staged start before the matching identity is available', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(1_000);
      const handle = createCoreHandler(memoryGraphStore());
      const core: CoreRequester = (request) => handle(request);
      await core({ name: 'domain.execute', command: {
        version: 1, commandId: 'staged-start', aggregateId: 'nearby-runtime', kind: 'stage-effects',
        intents: [{ kind: 'nearby.apply', action: 'start', identityKey: 'user-1' }],
      } });
      let identity: string | null = null;
      const startRuntime = jest.fn();
      const runtime = new NearbyConnectivityRuntime<Runtime>({
        core: () => core, identityKey: () => identity, createRuntime: async (id) => ({ id }),
        startRuntime, stopRuntime: jest.fn(), refreshRuntime: jest.fn(),
      });
      await expect(runtime.drain()).resolves.toBe(0);
      expect((await core({ name: 'domain.diagnostics' })).states.pending).toBe(1);
      expect(startRuntime).not.toHaveBeenCalled();
      identity = 'user-1';
      jest.setSystemTime(5_000);
      await expect(runtime.drain()).resolves.toBe(1);
      expect(startRuntime).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
});
