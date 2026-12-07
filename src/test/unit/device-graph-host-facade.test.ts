import { DeviceGraphHostFacade } from '../../web/app/device-graph-host-facade';

describe('DeviceGraphHostFacade', () => {
  it('returns safe empty views before a core connects', async () => {
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    await expect(facade.conversationMessages('conv')).resolves.toEqual([]);
    await expect(facade.deletedAt('talk')).resolves.toBeNull();
    await expect(facade.talkStats(['talk'])).resolves.toEqual({
      talk: { responses: 0, matches: 0, ignores: 0 },
    });
  });

  it('normalizes graph outcomes into live Talk stats', async () => {
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    facade.connect(jest.fn(async (request: any) => request.name === 'graph.outcomeRecords' ? null : ({ talk: { a: 'matched', b: 'ignored', c: 'mismatched' } })));
    await expect(facade.talkStats(['talk'])).resolves.toEqual({
      talk: { responses: 3, matches: 1, ignores: 1, knownResponders: 3 },
    });
  });

  it('drops an older stats read that resolves after a newer one', async () => {
    let release!: (value: unknown) => void;
    const first = new Promise((resolve) => { release = resolve; });
    const request = jest.fn((req: any) => req.name === 'graph.outcomeRecords'
      ? Promise.resolve(null)
      : req.talkIds[0] === 'older' ? first : Promise.resolve({ newer: { a: 'matched' } }));
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    facade.connect(request);
    const older = facade.talkStats(['older']);
    await expect(facade.talkStats(['newer'])).resolves.toEqual({ newer: { responses: 1, matches: 1, ignores: 0, knownResponders: 1 } });
    release({ older: { a: 'matched' } });
    await expect(older).resolves.toBeNull();
  });

  it('reports known local receipt times separately from unknown older records', async () => {
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    facade.connect(jest.fn(async (request: any) => request.name === 'graph.outcomes'
      ? { talk: { alice: 'matched', bob: 'ignored', carol: 'matched' } }
      : { talk: {
        alice: { receivedAt: '2026-12-06T10:00:00.000Z' },
        bob: { receivedAt: '2026-12-06T12:00:00.000Z' },
        carol: { respondedAt: '2026-12-07T12:00:00.000Z' },
      } }));
    await expect(facade.talkStats(['talk'])).resolves.toEqual({ talk: {
      responses: 3, matches: 2, ignores: 1, knownResponders: 3,
      latestObservedAt: Date.parse('2026-12-06T12:00:00.000Z'), unknownReceiptCount: 1,
    } });
  });

  it('keeps the full distinct responder count while marking bounded receipt details incomplete', async () => {
    const ids = Array.from({ length: 205 }, (_, i) => `peer-${i}`);
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    facade.connect(jest.fn(async (request: any) => request.name === 'graph.outcomes'
      ? { talk: Object.fromEntries(ids.map((id) => [id, 'matched'])) }
      : { talk: Object.fromEntries(ids.slice(0, 200).map((id) => [id, { receivedAt: '2026-12-06T10:00:00.000Z' }])) }));
    expect((await facade.talkStats(['talk']))?.talk).toMatchObject({
      knownResponders: 205, latestObservedAt: Date.parse('2026-12-06T10:00:00.000Z'), unknownReceiptCount: 5,
    });
  });

  it('coalesces snapshot requests into one trailing read', async () => {
    let release!: (value: unknown) => void;
    const first = new Promise((resolve) => { release = resolve; });
    const request = jest.fn().mockImplementationOnce(() => first).mockResolvedValueOnce({ version: 2 });
    const apply = jest.fn();
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: apply, repeatGapMs: 0 });
    facade.connect(request);
    const a = facade.refreshTabSnapshot();
    const b = facade.refreshTabSnapshot();
    release({ version: 1 });
    await Promise.all([a, b]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith({ version: 2 });
  });

  it('refreshes the graph projection when the connected host invalidates it', async () => {
    let listener: ((change: { targets: Array<'graphTab' | '*'> }) => void) | undefined;
    const apply = jest.fn();
    const request = jest.fn(async () => ({ version: 1 }));
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: apply, repeatGapMs: 0 });
    facade.connect(request, {
      onCoreChange: (next) => { listener = next as typeof listener; return () => { listener = undefined; }; },
    });
    listener?.({ targets: ['graphTab'] });
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledWith({ name: 'graph.tabSnapshot' });
    expect(apply).toHaveBeenCalledWith({ version: 1 });
  });
  it('signals host resets only while subscribed to that host', () => {
    let listener: ((change: any) => void) | undefined;
    const onHostReset = jest.fn();
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn(), onHostReset });
    facade.connect(jest.fn() as any, {
      onCoreChange: (next) => { listener = next; return () => { listener = undefined; }; },
    });
    listener?.({ revision: 1, targets: [] });
    expect(onHostReset).not.toHaveBeenCalled();
    listener?.({ revision: 0, targets: [], reset: true });
    expect(onHostReset).toHaveBeenCalledTimes(1);
    facade.connect(null);
    expect(listener).toBeUndefined();
  });

});
