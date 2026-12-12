import { DeviceGraphHostFacade } from '../../web/app/device-graph-host-facade';
import { DeviceGraphRuntime } from '../../web/app/device-graph-runtime';
import type { NativeNode } from '../../web/services/node-core-link';

describe('DeviceGraphRuntime', () => {
  it('waits for an outbox removal chained to a worker save and skips the graph long poll', async () => {
    const runtime = new DeviceGraphRuntime(new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() }),
      { drainDurableWork: jest.fn(), log: jest.fn() });
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const core = runtime.connect({
      core: async (request) => {
        if (request.name === 'graph.pull') return new Promise(() => {});
        if (request.name === 'graph.dmOutboxDone') await blocked;
        return undefined;
      },
      onCoreChange: () => () => {},
    }, null).core!;
    runtime.stop();
    void core({ name: 'graph.pull' });
    const saving = core({ name: 'graph.recordMessages', conversationId: 'c', otherUserId: 'peer', messages: [] });
    const receipt = saving.then(async () => {
      await Promise.resolve();
      await core({ name: 'graph.dmOutboxDone', messageIds: ['message'] });
    });
    const shutdown = jest.fn();
    const settled = runtime.settleWorker(500).then(shutdown);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(shutdown).not.toHaveBeenCalled();
    release();
    await Promise.all([receipt, settled]);
    expect(shutdown).toHaveBeenCalledWith(true);
  });

  it('bounds shutdown, reports only request names, and preserves worker failures', async () => {
    const log = jest.fn();
    const runtime = new DeviceGraphRuntime(new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() }),
      { drainDurableWork: jest.fn(), log });
    let fail!: (error: Error) => void;
    const core = runtime.connect({
      core: () => new Promise((_, reject) => { fail = reject; }), onCoreChange: () => () => {},
    }, null).core!;
    runtime.stop();
    const write = core({ name: 'graph.dmOutboxDone', messageIds: ['private'] });
    await expect(runtime.settleWorker(20)).resolves.toBe(false);
    expect(log).toHaveBeenCalledWith('[core] worker still busy at shutdown', 'graph.dmOutboxDone');
    fail(new Error('disk full'));
    await expect(write).rejects.toThrow('disk full');
    await expect(runtime.settleWorker(100)).resolves.toBe(true);
  });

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
