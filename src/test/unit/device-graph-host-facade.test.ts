import { DeviceGraphHostFacade } from '../../web/app/device-graph-host-facade';
import { createExchangeIndex } from '../../core/device-graph/exchanged';
import { memoryNodeStore } from '../../core/device-graph/node-store';


/** Retries an assertion until it holds (5 s): a fixed 30 ms wait failed on a loaded host (test:all). */
async function eventually(check: () => void, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { check(); return; } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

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

  it('loads a Results page independently of the filtered Talks list', async () => {
    let release!: (outcomes: unknown) => void;
    const waitForResults = new Promise((resolve) => { release = resolve; });
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    facade.connect(jest.fn(async (request: any) => {
      if (request.name === 'graph.outcomeRecords') return null;
      if (request.talkIds[0] === 'detail') return waitForResults;
      return { visible: { peer: 'matched' } };
    }));
    const show = jest.fn();
    const detail = facade.talkResultActivity('detail', () => true, show);
    await expect(facade.talkStats(['visible'])).resolves.toMatchObject({ visible: { knownResponders: 1 } });
    release({ detail: { first: 'matched', second: 'ignored' } });
    await detail;
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ knownResponders: 2 }));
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
    await expect(facade.talkStats(['talk'])).resolves.toMatchObject({ talk: {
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

  it('reads the retained receipt after the initial sample contained only blocked respondents', async () => {
    const show = jest.fn();
    const facade = new DeviceGraphHostFacade({
      applyTabSnapshot: jest.fn(), excludedResponders: () => new Set(['blocked']),
    });
    const matching = { responseId: 'visible-answer', version: 1, talkVersionId: 'v2', receivedAt: '2026-12-14T12:00:00Z' };
    facade.connect(async (request) => {
      if (request.name === 'graph.outcomes') return { talk: { blocked: 'matched', visible: 'matched' } };
      if (request.name === 'graph.outcomeRecords') return { talk: { blocked: { ...matching, responseId: 'hidden-answer' } } };
      if (request.name === 'graph.outcomeRecordsFor') return { visible: matching };
      return null;
    });
    await facade.dashboardActivity(['talk'], () => true, show);
    await eventually(() => expect(show).toHaveBeenCalledWith({ talk: expect.objectContaining({
      knownResponders: 1, unknownReceiptCount: 0, cohort: { visible: matching }, cohortPending: false,
    }) }));
  });

  it('continues bounded samples until later Talks and responders have been examined', async () => {
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    const progress = jest.fn();
    facade.connect(jest.fn(async (request: any) => {
      if (request.name === 'graph.outcomes') return { first: { a: 'matched' }, later: { b: 'matched', c: 'ignored' } };
      if (request.name === 'graph.outcomeRecords') return { first: { a: { receivedAt: '2026-12-06T10:00:00Z' } } };
      if (request.name === 'graph.outcomeRecordsFor') return {
        b: { receivedAt: '2026-12-06T11:00:00Z' }, c: { receivedAt: '2026-12-06T12:00:00Z' },
      };
      return null;
    }));
    const initial = await facade.talkStats(['first', 'later'], progress);
    expect(initial?.later?.unknownReceiptCount).toBe(2);
    await eventually(() => expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ later: expect.objectContaining({
      knownResponders: 2, unknownReceiptCount: 0, latestObservedAt: Date.parse('2026-12-06T12:00:00Z'),
    }) })));
  });

  it('finds a newer receipt beyond the initial 200 without rereading the sample', async () => {
    const ids = Array.from({ length: 205 }, (_, i) => `peer-${String(i).padStart(3, '0')}`);
    const request = jest.fn(async (input: any) => {
      if (input.name === 'graph.outcomes') return { talk: Object.fromEntries(ids.map((id) => [id, 'matched'])) };
      if (input.name === 'graph.outcomeRecords') return { talk: Object.fromEntries(ids.slice(0, 200).map((id) => [id, { receivedAt: '2026-12-06T10:00:00Z' }])) };
      return Object.fromEntries(input.responderIds.map((id: string) => [id, { receivedAt: '2026-12-06T12:00:00Z' }]));
    });
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    const progress = jest.fn();
    facade.connect(request);
    expect((await facade.talkStats(['talk'], progress))?.talk?.unknownReceiptCount).toBe(5);
    await eventually(() => expect(progress).toHaveBeenLastCalledWith({ talk: expect.objectContaining({
      knownResponders: 205, unknownReceiptCount: 0, latestObservedAt: Date.parse('2026-12-06T12:00:00Z'),
    }) }));
    expect(request).toHaveBeenCalledWith({ name: 'graph.outcomeRecordsFor', talkId: 'talk', responderIds: ids.slice(200) });
  });

  it('loads an actual graph receipt beyond the initial sample', async () => {
    const exchange = createExchangeIndex(memoryNodeStore());
    for (let i = 0; i < 205; i++) {
      await exchange.setOutcome('talk', `peer-${String(i).padStart(3, '0')}`, {
        outcome: 'matched', version: 1, responseId: `r${i}`, respondedAt: '',
        receivedAt: i === 204 ? '2026-12-06T12:00:00Z' : '2026-12-06T10:00:00Z',
      });
    }
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    facade.connect(jest.fn(async (request: any) => {
      if (request.name === 'graph.outcomes') return { talk: await exchange.outcomes('talk') };
      if (request.name === 'graph.outcomeRecords') return { talk: await exchange.outcomeRecords('talk') };
      return exchange.outcomeRecordsFor(request.talkId, request.responderIds);
    }) as any);
    let finish!: (value: any) => void;
    const completed = new Promise<any>((resolve) => { finish = resolve; });
    const initial = await facade.talkStats(['talk'], (value) => finish(value));
    expect(initial?.talk?.unknownReceiptCount).toBe(5);
    expect((await completed).talk).toMatchObject({
      knownResponders: 205, unknownReceiptCount: 0, latestObservedAt: Date.parse('2026-12-06T12:00:00Z'),
    });
  });

  it('discards receipt pages after the graph host changes', async () => {
    let release!: (value: unknown) => void;
    let started!: () => void;
    const pageStarted = new Promise<void>((resolve) => { started = resolve; });
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    const progress = jest.fn();
    facade.connect(jest.fn((request: any) => {
      if (request.name === 'graph.outcomes') return Promise.resolve({ talk: { a: 'matched' } });
      if (request.name === 'graph.outcomeRecords') return Promise.resolve({ talk: {} });
      started();
      return new Promise((resolve) => { release = resolve; });
    }) as any);
    await facade.talkStats(['talk'], progress);
    await pageStarted;
    facade.connect(null);
    release({ a: { receivedAt: '2026-12-06T10:00:00Z' } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(progress).not.toHaveBeenCalled();
  });

  it('alternates pages between incomplete Talks', async () => {
    const pages: string[] = [];
    const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn() });
    const outcomes = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`peer-${i}`, 'matched']));
    facade.connect(jest.fn(async (request: any) => {
      if (request.name === 'graph.outcomes') return { a: outcomes, b: outcomes };
      if (request.name === 'graph.outcomeRecords') return {};
      pages.push(`${request.talkId}:${request.responderIds.length}`);
      return {};
    }));
    await facade.talkStats(['a', 'b'], jest.fn());
    await eventually(() => expect(pages).toHaveLength(4));
    expect(pages).toEqual(['a:100', 'b:100', 'a:1', 'b:1']);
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

  it('a caller waits for the read after its call only, and slow reads are spaced by their own length', async () => {
    jest.useFakeTimers();
    try {
      const starts: number[] = [];
      const began = Date.now();
      const facade = new DeviceGraphHostFacade({ applyTabSnapshot: jest.fn(), repeatGapMs: 50 });
      facade.connect(jest.fn(async () => { starts.push(Date.now() - began); await new Promise((r) => setTimeout(r, 1_000)); return {}; }) as any);
      let firstDone = false;
      void facade.refreshTabSnapshot().then(() => { firstDone = true; });
      const events = setInterval(() => { void facade.refreshTabSnapshot(); }, 100);
      await jest.advanceTimersByTimeAsync(1_050);
      expect(firstDone).toBe(true); // start-up waits for this one; arrivals went on
      await jest.advanceTimersByTimeAsync(6_850);
      clearInterval(events);
      expect(starts).toEqual([0, 2_000, 4_000, 6_000]);
    } finally { jest.useRealTimers(); }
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
