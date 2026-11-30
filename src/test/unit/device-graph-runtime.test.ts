import { DeviceGraphHostFacade } from '../../web/app/device-graph-host-facade';
import { DeviceGraphRuntime } from '../../web/app/device-graph-runtime';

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
});
