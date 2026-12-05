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

  it('retries a failed stop without a journal until cleanup succeeds', async () => {
    const stopRuntime = jest.fn().mockRejectedValueOnce(new Error('busy')).mockRejectedValueOnce(new Error('still busy')).mockResolvedValue(undefined);
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      identityKey: () => 'user-1', createRuntime: async (id) => ({ id }),
      startRuntime: jest.fn(), stopRuntime, refreshRuntime: jest.fn(),
    });
    await runtime.start();
    await expect(runtime.stop()).rejects.toThrow('busy');
    await runtime.drain();
    await runtime.drain();
    expect(stopRuntime).toHaveBeenCalledTimes(3);
    await expect(runtime.drain()).resolves.toBe(0);
    expect(stopRuntime).toHaveBeenCalledTimes(3);
  });

  it('retains failed cleanup if a subsequent start has no identity', async () => {
    let identity: string | null = 'user-1';
    const stopRuntime = jest.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined);
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      identityKey: () => identity, createRuntime: async (id) => ({ id }),
      startRuntime: jest.fn(), stopRuntime, refreshRuntime: jest.fn(),
    });
    await runtime.start();
    await expect(runtime.stop()).rejects.toThrow('busy');
    identity = null;
    await expect(runtime.start()).resolves.toBeNull();
    await runtime.drain();
    expect(stopRuntime).toHaveBeenCalledTimes(2);
    expect(runtime.state()).toBe('stopped');
  });

  it('allows a new start to wait for an in-flight cleanup retry', async () => {
    let identity: string | null = 'user-1';
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const stopRuntime = jest.fn().mockRejectedValueOnce(new Error('busy')).mockImplementationOnce(() => blocked);
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      identityKey: () => identity, createRuntime: async (id) => ({ id }),
      startRuntime: jest.fn(), stopRuntime, refreshRuntime: jest.fn(),
    });
    await runtime.start();
    await expect(runtime.stop()).rejects.toThrow('busy');
    identity = null;
    await runtime.start();
    const draining = runtime.drain();
    identity = 'user-1';
    const starting = runtime.start();
    release();
    await draining;
    await expect(starting).resolves.toEqual({ id: 'user-1' });
    expect(runtime.state()).toBe('running');
    expect(stopRuntime).toHaveBeenCalledTimes(2);
    await runtime.drain();
    expect(stopRuntime).toHaveBeenCalledTimes(2);
  });

  it('retries cleanup that fails after a canceled start finishes', async () => {
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const stopRuntime = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('late cleanup failed')).mockResolvedValue(undefined);
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      identityKey: () => 'user-1', createRuntime: async (id) => ({ id }),
      startRuntime: async () => { entered(); await blocked; }, stopRuntime, refreshRuntime: jest.fn(),
    });
    const starting = runtime.start();
    await started;
    await runtime.stop();
    release();
    await expect(starting).resolves.toBeNull();
    expect(stopRuntime).toHaveBeenCalledTimes(2);
    await runtime.drain();
    expect(stopRuntime).toHaveBeenCalledTimes(3);
    expect(runtime.state()).toBe('stopped');
  });

  it('does not retry an old stop against a newly started runtime', async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const stopRuntime = jest.fn().mockImplementationOnce(async () => { await blocked; throw new Error('busy'); }).mockResolvedValue(undefined);
    const runtime = new NearbyConnectivityRuntime<Runtime>({
      identityKey: () => 'user-1', createRuntime: async (id) => ({ id }),
      startRuntime: jest.fn(), stopRuntime, refreshRuntime: jest.fn(),
    });
    await runtime.start();
    const stopping = runtime.stop().catch(() => undefined);
    const restarting = runtime.start();
    release();
    await stopping;
    await expect(restarting).resolves.toBeNull();
    await runtime.drain();
    expect(runtime.state()).toBe('running');
    expect(stopRuntime).toHaveBeenCalledTimes(2);
    await runtime.drain();
    expect(stopRuntime).toHaveBeenCalledTimes(2);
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
