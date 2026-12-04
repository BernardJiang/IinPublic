import { NearbyConnectivityRuntime } from '../../web/services/nearby-connectivity-runtime';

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

  it('retries a start that failed earlier in this page lifetime', async () => {
    let fail = true;
    const startRuntime = jest.fn(() => {
      if (fail) throw new Error('radio offline');
    });
    const createRuntime = jest.fn(async (id: string) => ({ id }));
    const runtime = new NearbyConnectivityRuntime<Runtime>({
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
    await expect(runtime.drain()).resolves.toBe(0);
  });

  // f7382f05 journaled these through the device core: a closing page died before its stop ran (no
  // leave; others waited out the card lease) and a stale stop replayed at the next start.
  it('stops the platform runtime on the same turn, before any await', async () => {
    const stopRuntime = jest.fn();
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      core: () => { throw new Error('the core must not be asked'); },
      identityKey: () => 'user-1',
      createRuntime: async (id) => ({ id }),
      startRuntime: jest.fn(),
      stopRuntime,
      refreshRuntime: jest.fn(),
    });
    await runtime.start();
    void runtime.stop();
    expect(stopRuntime).toHaveBeenCalledWith({ id: 'user-1' });
  });

  it('a new page lifetime replays nothing from an earlier one', async () => {
    const stopRuntime = jest.fn();
    const startRuntime = jest.fn();
    const first = new NearbyConnectivityRuntime<Runtime>({
      identityKey: () => 'user-1', createRuntime: async (id) => ({ id }), startRuntime, stopRuntime, refreshRuntime: jest.fn(),
    });
    await first.start();
    void first.stop();
    const next = new NearbyConnectivityRuntime<Runtime>({
      identityKey: () => 'user-1', createRuntime: async (id) => ({ id }), startRuntime, stopRuntime, refreshRuntime: jest.fn(),
    });
    await next.start();
    await expect(next.drain()).resolves.toBe(0);
    expect(next.state()).toBe('running');
    expect(stopRuntime).toHaveBeenCalledTimes(1);
  });
});
