import {
  NearbyLifecycleEffects,
  type NearbyLifecycleEffectsPorts,
} from '../../core/nearby-lifecycle-effects';

type Runtime = { id: string };

const ports = (overrides: Partial<NearbyLifecycleEffectsPorts<Runtime>> = {}) => {
  const value: NearbyLifecycleEffectsPorts<Runtime> = {
    identityKey: jest.fn(() => 'user-1'),
    createRuntime: jest.fn(async (identityKey) => ({ id: identityKey })),
    startRuntime: jest.fn(),
    stopRuntime: jest.fn(),
    refreshRuntime: jest.fn(async () => undefined),
    onEvent: jest.fn(),
    ...overrides,
  };
  return value;
};

describe('NearbyLifecycleEffects', () => {
  it('starts once and shares one in-flight runtime creation', async () => {
    let release: ((runtime: Runtime) => void) | undefined;
    const host = ports({
      createRuntime: jest.fn(() => new Promise((resolve) => { release = resolve; })),
    });
    const lifecycle = new NearbyLifecycleEffects(host);
    const first = lifecycle.start();
    const second = lifecycle.start();

    expect(first).toBe(second);
    expect(lifecycle.state()).toBe('starting');
    expect(host.createRuntime).toHaveBeenCalledTimes(1);
    release?.({ id: 'runtime-1' });
    await expect(first).resolves.toEqual({ id: 'runtime-1' });
    expect(lifecycle.state()).toBe('running');
    expect(lifecycle.current()).toEqual({ id: 'runtime-1' });
    expect(host.startRuntime).toHaveBeenCalledTimes(1);
    await expect(lifecycle.start()).resolves.toBe(lifecycle.current());
    expect(host.createRuntime).toHaveBeenCalledTimes(1);
  });

  it('invalidates a stale async start when stopped', async () => {
    let release: ((runtime: Runtime) => void) | undefined;
    const host = ports({
      createRuntime: jest.fn(() => new Promise((resolve) => { release = resolve; })),
    });
    const lifecycle = new NearbyLifecycleEffects(host);
    const starting = lifecycle.start();
    void lifecycle.stop();
    release?.({ id: 'stale' });

    await expect(starting).resolves.toBeNull();
    expect(lifecycle.state()).toBe('stopped');
    expect(lifecycle.current()).toBeNull();
    expect(host.startRuntime).not.toHaveBeenCalled();
    expect(host.stopRuntime).toHaveBeenCalledWith({ id: 'stale' });
  });

  it('rejects a runtime created for an identity that changed mid-start', async () => {
    let identity = 'user-1';
    let release: ((runtime: Runtime) => void) | undefined;
    const host = ports({
      identityKey: jest.fn(() => identity),
      createRuntime: jest.fn(() => new Promise((resolve) => { release = resolve; })),
    });
    const lifecycle = new NearbyLifecycleEffects(host);
    const starting = lifecycle.start();
    identity = 'user-2';
    release?.({ id: 'user-1' });

    await expect(starting).resolves.toBeNull();
    expect(host.stopRuntime).toHaveBeenCalledWith({ id: 'user-1' });
    expect(lifecycle.current()).toBeNull();
  });

  it('stops again if an in-flight start completes after a stop', async () => {
    let release!: () => void;
    let entered!: () => void;
    const enteredStart = new Promise<void>((resolve) => { entered = resolve; });
    const blockedStart = new Promise<void>((resolve) => { release = resolve; });
    let active = false;
    const host = ports({
      startRuntime: jest.fn(async () => { entered(); await blockedStart; active = true; }),
      stopRuntime: jest.fn(() => { active = false; }),
    });
    const lifecycle = new NearbyLifecycleEffects(host);
    const starting = lifecycle.start();
    await enteredStart;
    expect(lifecycle.start()).toBe(starting);
    await lifecycle.stop();
    release();
    await expect(starting).resolves.toBeNull();
    expect(active).toBe(false);
    expect(host.stopRuntime).toHaveBeenCalledTimes(2);
    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.state()).toBe('stopped');
  });

  it('cleans up if the identity changes while the runtime starts', async () => {
    let identity = 'user-1';
    let release!: () => void;
    let entered!: () => void;
    const enteredStart = new Promise<void>((resolve) => { entered = resolve; });
    const blockedStart = new Promise<void>((resolve) => { release = resolve; });
    const host = ports({
      identityKey: () => identity,
      startRuntime: async () => { entered(); await blockedStart; },
    });
    const lifecycle = new NearbyLifecycleEffects(host);
    const starting = lifecycle.start();
    await enteredStart;
    identity = 'user-2';
    release();
    await expect(starting).resolves.toBeNull();
    expect(host.stopRuntime).toHaveBeenCalledTimes(1);
    expect(lifecycle.current()).toBeNull();
    expect(lifecycle.state()).toBe('stopped');
  });

  it('cleans up after a failing start even when an earlier stop is still in flight', async () => {
    let releaseStart!: () => void;
    let releaseStop!: () => void;
    let entered!: () => void;
    const enteredStart = new Promise<void>((resolve) => { entered = resolve; });
    const blockedStart = new Promise<void>((resolve) => { releaseStart = resolve; });
    const blockedStop = new Promise<void>((resolve) => { releaseStop = resolve; });
    let active = false;
    const stopRuntime = jest.fn(() => { active = false; return blockedStop; });
    const lifecycle = new NearbyLifecycleEffects(ports({
      startRuntime: async () => { entered(); await blockedStart; active = true; throw new Error('start failed'); },
      stopRuntime,
    }));
    const starting = lifecycle.start();
    await enteredStart;
    const stopping = lifecycle.stop();
    releaseStart();
    await Promise.resolve();
    releaseStop();
    await stopping;
    await expect(starting).resolves.toBeNull();
    expect(stopRuntime).toHaveBeenCalledTimes(2);
    expect(active).toBe(false);
    expect(lifecycle.state()).toBe('stopped');
  });

  it('stops a running runtime idempotently', async () => {
    const host = ports();
    const lifecycle = new NearbyLifecycleEffects(host);
    const runtime = await lifecycle.start();
    await lifecycle.stop();
    await lifecycle.stop();

    expect(host.stopRuntime).toHaveBeenCalledTimes(1);
    expect(host.stopRuntime).toHaveBeenCalledWith(runtime);
    expect(lifecycle.state()).toBe('stopped');
  });

  it('retries a failed stop before creating a replacement runtime', async () => {
    const stopRuntime = jest.fn().mockRejectedValueOnce(new Error('radio busy')).mockResolvedValue(undefined);
    const createRuntime = jest.fn(async (id: string) => ({ id }));
    const host = ports({ stopRuntime, createRuntime });
    const lifecycle = new NearbyLifecycleEffects(host);
    const original = await lifecycle.start();
    await expect(lifecycle.stop()).rejects.toThrow('radio busy');
    expect(lifecycle.state()).toBe('stopped');
    expect(await lifecycle.start()).toBeTruthy();
    expect(stopRuntime).toHaveBeenCalledTimes(2);
    expect(stopRuntime).toHaveBeenNthCalledWith(2, original);
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(stopRuntime.mock.invocationCallOrder[1]).toBeLessThan(createRuntime.mock.invocationCallOrder[1]!);
  });

  it('coalesces concurrent stop attempts for the same runtime', async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const stopRuntime = jest.fn(() => blocked);
    const lifecycle = new NearbyLifecycleEffects(ports({ stopRuntime }));
    await lifecycle.start();
    const first = lifecycle.stop();
    const second = lifecycle.stop();
    await Promise.resolve();
    expect(stopRuntime).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
  });

  it('coalesces refresh bursts with one trailing refresh', async () => {
    let release: (() => void) | undefined;
    const host = ports({
      refreshRuntime: jest.fn(() => new Promise<void>((resolve) => {
        if (!release) release = resolve;
        else resolve();
      })),
    });
    const lifecycle = new NearbyLifecycleEffects(host);
    await lifecycle.start();
    const first = lifecycle.refresh();
    const second = lifecycle.refresh();
    const third = lifecycle.refresh();
    expect(first).toBe(second);
    expect(second).toBe(third);
    expect(host.refreshRuntime).toHaveBeenCalledTimes(1);

    release?.();
    await first;
    expect(host.refreshRuntime).toHaveBeenCalledTimes(2);
  });

  it('preserves one refresh requested while startup is in flight', async () => {
    let release: ((runtime: Runtime) => void) | undefined;
    const host = ports({
      createRuntime: jest.fn(() => new Promise((resolve) => { release = resolve; })),
    });
    const lifecycle = new NearbyLifecycleEffects(host);
    const starting = lifecycle.start();
    await lifecycle.refresh();
    release?.({ id: 'runtime-1' });
    await starting;
    await Promise.resolve();

    expect(host.refreshRuntime).toHaveBeenCalledTimes(1);
  });

  it('contains start and refresh failures and returns to a usable state', async () => {
    const startError = new Error('start failed');
    const failed = ports({ startRuntime: jest.fn(() => { throw startError; }) });
    const lifecycle = new NearbyLifecycleEffects(failed);
    await expect(lifecycle.start()).resolves.toBeNull();
    expect(lifecycle.state()).toBe('stopped');
    expect(failed.stopRuntime).toHaveBeenCalled();
    expect(failed.onEvent).toHaveBeenCalledWith({ type: 'start-failed', error: startError });

    const refreshError = new Error('refresh failed');
    const refreshHost = ports({
      refreshRuntime: jest.fn(async () => { throw refreshError; }),
    });
    const refreshLifecycle = new NearbyLifecycleEffects(refreshHost);
    await refreshLifecycle.start();
    await expect(refreshLifecycle.refresh()).resolves.toBeUndefined();
    expect(refreshHost.onEvent).toHaveBeenCalledWith({
      type: 'refresh-failed',
      error: refreshError,
    });
  });
});
