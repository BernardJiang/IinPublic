import { DeviceGraphHostFacade } from '../../web/app/device-graph-host-facade';
import { DeviceGraphRuntime } from '../../web/app/device-graph-runtime';
import type { NativeNode } from '../../web/services/node-core-link';

describe('DeviceGraphRuntime', () => {
  it('selects the web worker, connects live changes, and resumes durable work', async () => {
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    const drainDurableWork = jest.fn();
    const core = jest.fn(async () => ({ ok: true }));
    const worker = { core, onCoreChange: jest.fn(() => jest.fn()) };
    const runtime = new DeviceGraphRuntime(facade, { drainDurableWork, log: jest.fn() });

    const connection = runtime.connect(worker, null);

    expect(connection.host).toBe('web-worker');
    expect(connection.changes).toBe(worker);
    expect(connection.offerBatcher).toBeNull();
    expect(connection.manyOfferBatcher).not.toBeNull();
    expect(drainDurableWork).toHaveBeenCalledTimes(1);
    await facade.current()?.({ name: 'deviceGraph.status' });
    expect(core).toHaveBeenCalledWith({ name: 'deviceGraph.status' });
    runtime.stop();
  });

  it('disconnects the facade cleanly when no core host is available', () => {
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    const runtime = new DeviceGraphRuntime(facade, { drainDurableWork: jest.fn(), log: jest.fn() });

    const connection = runtime.connect(null, null);

    expect(connection.host).toBe('none');
    expect(connection.core).toBeNull();
    expect(connection.manyOfferBatcher).toBeNull();
    expect(facade.current()).toBeNull();
  });

  it('starts, disconnects and reconnects recovery for an embedded node', () => {
    jest.useFakeTimers();
    try {
      const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
      const drainDurableWork = jest.fn();
      const onHostConnected = jest.fn();
      const runtime = new DeviceGraphRuntime(facade, { drainDurableWork, onHostConnected, log: jest.fn() });
      const node = { token: 'test', baseUrl: 'http://127.0.0.1', core: jest.fn(), channel: null, changes: null } as NativeNode;
      expect(runtime.connect(null, node).host).toBe('app-node');
      expect(drainDurableWork).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(60_000);
      expect(drainDurableWork).toHaveBeenCalledTimes(2);
      runtime.connect(null, null);
      jest.advanceTimersByTime(60_000);
      expect(drainDurableWork).toHaveBeenCalledTimes(2);
      expect(runtime.connect(null, node).host).toBe('app-node');
      expect(drainDurableWork).toHaveBeenCalledTimes(3);
      expect(onHostConnected).toHaveBeenCalledTimes(3);
      runtime.stop();
      jest.advanceTimersByTime(60_000);
      expect(drainDurableWork).toHaveBeenCalledTimes(3);
    } finally { jest.useRealTimers(); }
  });
});
