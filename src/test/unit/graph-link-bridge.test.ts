/**
 * The page's half of graph links: what the core writes for a link that is still opening (its first
 * reads of the other person's log) is sent once the link is open, not dropped. Dropped, the
 * subscription was lost and Gun never asks again: answers to a Talk were never read (e2e mass/02,
 * the 2026-11-07 release run).
 */
import { GraphLinkBridge } from '../../web/services/graph-link-bridge';

const pair = { pub: 'p', priv: 'q', epub: 'e', epriv: 'f' };

describe('GraphLinkBridge', () => {
  test('a restarted host gets its identity and links back without processing the old pull', async () => {
    const calls: string[] = [];
    const events: unknown[] = [];
    let finishOldPull!: (value: unknown) => void;
    let pulls = 0;
    const core = jest.fn(async (request: any) => {
      calls.push(request.name);
      if (request.name === 'graph.pull') {
        pulls += 1;
        if (pulls === 1) return new Promise((resolve) => { finishOldPull = resolve; });
        return new Promise(() => undefined);
      }
      return {};
    });
    const bridge = new GraphLinkBridge({ core: core as any,
      mesh: () => ({ liveNeighborIds: () => ['bob'], sendGraphGun: async () => true }),
      keys: async () => ({ pub: 'bp', epub: 'be' }), onEvent: (event) => events.push(event) });
    await bridge.start({ userId: 'me', pair });
    await bridge.open('bob');
    bridge.stop();
    await bridge.start({ userId: 'me', pair });
    await bridge.open('bob');
    finishOldPull({ out: [], events: [{ type: 'stale' }], seq: 7 });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.filter((name) => name === 'graph.identity')).toHaveLength(2);
    expect(calls.filter((name) => name === 'graph.open')).toHaveLength(2);
    expect(pulls).toBe(2);
    expect(events).toEqual([]);
    bridge.stop();
  });

  test('a disconnect during open closes the old link before opening the replacement', async () => {
    const calls: string[] = [];
    let finishFirst!: () => void;
    let started!: () => void;
    const opening = new Promise<void>((resolve) => { started = resolve; });
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.pull') return new Promise(() => undefined);
      calls.push(request.name);
      if (request.name === 'graph.open' && calls.filter((name) => name === 'graph.open').length === 1) {
        started();
        await new Promise<void>((resolve) => { finishFirst = resolve; });
      }
      return {};
    });
    const onOpened = jest.fn();
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => null,
      keys: async () => ({ pub: 'bp', epub: 'be' }), onEvent: () => undefined, onOpened });
    await bridge.start({ userId: 'me', pair });
    const first = bridge.open('bob');
    await opening;
    bridge.close('bob');
    const second = bridge.open('bob');
    finishFirst();
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(calls).toEqual(['graph.identity', 'graph.open', 'graph.close', 'graph.open']);
    expect(onOpened).toHaveBeenCalledTimes(1);
    bridge.stop();
  });

  test('a second disconnect cancels an open waiting for an earlier close', async () => {
    let finishClose!: () => void;
    let closeStarted!: () => void;
    const started = new Promise<void>((resolve) => { closeStarted = resolve; });
    const calls: string[] = [];
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.pull') return new Promise(() => undefined);
      calls.push(request.name);
      if (request.name === 'graph.close') {
        closeStarted();
        await new Promise<void>((resolve) => { finishClose = resolve; });
      }
      return {};
    });
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => null,
      keys: async () => ({ pub: 'bp', epub: 'be' }), onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    await bridge.open('bob');
    bridge.close('bob');
    await started;
    const replacement = bridge.open('bob');
    bridge.close('bob');
    finishClose();
    expect(await replacement).toBe(false);
    expect(calls).toEqual(['graph.identity', 'graph.open', 'graph.close']);
    bridge.stop();
  });

  test('a stalled key lookup does not block a replacement connection', async () => {
    let releaseKeys!: (keys: { pub: string; epub: string }) => void;
    let lookups = 0;
    const core = jest.fn(async (request: any) => request.name === 'graph.pull' ? new Promise(() => undefined) : {});
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => null,
      keys: async () => ++lookups === 1 ? new Promise((resolve) => { releaseKeys = resolve; }) : { pub: 'bp', epub: 'be' },
      onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    const first = bridge.open('bob');
    bridge.close('bob');
    const replacement = bridge.open('bob');
    const outcome = await Promise.race([replacement, new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 100))]);
    releaseKeys({ pub: 'bp', epub: 'be' });
    expect(await first).toBe(false);
    expect(outcome).toBe(true);
    expect(core.mock.calls.filter(([request]) => request.name === 'graph.open')).toHaveLength(1);
    bridge.stop();
  });

  test('stopping while a link opens prevents it surviving a later restart', async () => {
    let finishFirst!: () => void;
    let openStarted!: () => void;
    const started = new Promise<void>((resolve) => { openStarted = resolve; });
    const calls: string[] = [];
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.pull') return new Promise(() => undefined);
      calls.push(request.name);
      if (request.name === 'graph.open' && calls.filter((name) => name === 'graph.open').length === 1) {
        openStarted();
        await new Promise<void>((resolve) => { finishFirst = resolve; });
      }
      return {};
    });
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => null,
      keys: async () => ({ pub: 'bp', epub: 'be' }), onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    const first = bridge.open('bob');
    await started;
    bridge.stop();
    await bridge.start({ userId: 'me', pair });
    const replacement = bridge.open('bob');
    finishFirst();
    expect(await first).toBe(false);
    expect(await replacement).toBe(true);
    expect(calls).toEqual(['graph.identity', 'graph.open', 'graph.identity', 'graph.close', 'graph.open']);
    bridge.stop();
  });

  test('frames for a link that is still opening are sent when it opens', async () => {
    let finishOpen: () => void = () => undefined;
    let openStarted: () => void = () => undefined;
    const opening = new Promise<void>((resolve) => { openStarted = resolve; });
    let pulls = 0;
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.open') {
        // The core queues its first reads while it opens the link (as graph-sync's open does).
        openStarted();
        await new Promise<void>((resolve) => { finishOpen = resolve; });
        return {};
      }
      if (request.name === 'graph.pull') {
        pulls += 1;
        if (pulls === 1) { await opening; return { out: [{ to: 'bob', raw: 'first-read' }], events: [] }; }
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { out: [], events: [] };
      }
      return {};
    });
    const sent: Array<[string, string]> = [];
    const mesh = { sendGraphGun: async (to: string, raw: string) => { sent.push([to, raw]); return true; }, liveNeighborIds: () => [] };
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => mesh, keys: async () => ({ pub: 'bp', epub: 'be' }), onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    const opened = bridge.open('bob');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pulls).toBeGreaterThanOrEqual(1);
    expect(sent).toEqual([]);
    finishOpen();
    await expect(opened).resolves.toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual([['bob', 'first-read']]);
    bridge.stop();
  });

  test('each pull acknowledges the batch the last one handed over', async () => {
    const acks: Array<number | undefined> = [];
    let pulls = 0;
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.pull') {
        acks.push(request.ack);
        pulls += 1;
        if (pulls === 1) return { out: [], events: [], seq: 7 };
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { out: [], events: [], seq: 7 };
      }
      return {};
    });
    const mesh = { sendGraphGun: async () => true, liveNeighborIds: () => [] };
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => mesh, keys: async () => null, onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    await new Promise((resolve) => setTimeout(resolve, 60));
    bridge.stop();
    expect(acks[0]).toBeUndefined();
    expect(acks.slice(1).every((ack) => ack === 7)).toBe(true);
  });

  test('frames for someone with no link opening are dropped', async () => {
    let pulls = 0;
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.pull') {
        pulls += 1;
        if (pulls === 1) return { out: [{ to: 'carol', raw: 'stray' }], events: [] };
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { out: [], events: [] };
      }
      return {};
    });
    const sent: string[] = [];
    const mesh = { sendGraphGun: async (_to: string, raw: string) => { sent.push(raw); return true; }, liveNeighborIds: () => [] };
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => mesh, keys: async () => null, onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toEqual([]);
    bridge.stop();
  });

  test('frames the mesh refuses for an open link are sent, in order, once it can (e2e 05-mailbox)', async () => {
    let pulls = 0;
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.pull') {
        pulls += 1;
        if (pulls === 2) return { out: [{ to: 'tom', raw: 'my-head' }, { to: 'tom', raw: 'reply' }], events: [] };
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { out: [], events: [] };
      }
      return {};
    });
    // Tom's new connection is not live on this side yet: the first sends are refused.
    let live = false;
    const sent: string[] = [];
    const mesh = { sendGraphGun: async (_to: string, raw: string) => { if (!live) return false; sent.push(raw); return true; }, liveNeighborIds: () => [] };
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => mesh, keys: async () => ({ pub: 'tp', epub: 'te' }), onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    await expect(bridge.open('tom')).resolves.toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toEqual([]);
    live = true;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(sent).toEqual(['my-head', 'reply']);
    bridge.stop();
  });
});

describe('GraphLinkBridge: a neighbor whose keys are not known yet (native-app/12, 2026-11-08)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const idleCore = () => jest.fn(async (request: any) => {
    if (request.name === 'graph.pull') return new Promise(() => undefined); // the loop waits
    return {};
  });

  test('the link opens once their keys are found, while they stay connected', async () => {
    const core = idleCore();
    let keysKnown = false;
    const mesh = { sendGraphGun: async () => true, liveNeighborIds: () => ['bob'] };
    const onOpened: string[] = [];
    const bridge = new GraphLinkBridge({
      core: core as any, mesh: () => mesh,
      keys: async () => (keysKnown ? { pub: 'bp', epub: 'be' } : null), onEvent: () => undefined,
      onOpened: (id) => onOpened.push(id),
    });
    await bridge.start({ userId: 'me', pair });
    await jest.advanceTimersByTimeAsync(0);
    expect(core.mock.calls.some(([r]) => r.name === 'graph.open')).toBe(false);
    keysKnown = true; // their public record reached the hub
    await jest.advanceTimersByTimeAsync(4_000);
    expect(core.mock.calls.filter(([r]) => r.name === 'graph.open')).toEqual([[{ name: 'graph.open', peerUserId: 'bob', pub: 'bp', epub: 'be' }]]);
    // …and the app hears it, so the offers that waited for this link go now.
    expect(onOpened).toEqual(['bob']);
    bridge.stop();
  });

  test('it stops trying when they disconnect, or when the bridge stops', async () => {
    const core = idleCore();
    let live = ['bob', 'carol'];
    const keys = jest.fn(async (_userId: string): Promise<{ pub: string; epub: string } | null> => null);
    const mesh = { sendGraphGun: async () => true, liveNeighborIds: () => live };
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => mesh, keys, onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    await jest.advanceTimersByTimeAsync(0);
    expect(keys).toHaveBeenCalledTimes(2);
    live = ['carol']; // bob dropped
    bridge.close('bob');
    await jest.advanceTimersByTimeAsync(1_500);
    expect(keys.mock.calls.map(([id]) => id)).toEqual(['bob', 'carol', 'carol']);
    bridge.stop();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(keys).toHaveBeenCalledTimes(3);
  });

  test('a replaced connection reopens the link in the core: close, then open (stage5 HR route 2026-11-10)', async () => {
    // Frames sent on the connection that was replaced are lost; the core's open pushes my head and
    // catches up at once instead of waiting for the owed-resend backoff.
    const calls: string[] = [];
    const core = jest.fn(async (request: any) => {
      if (request.name === 'graph.pull') { await new Promise((resolve) => setTimeout(resolve, 20)); return { out: [], events: [] }; }
      calls.push(request.name);
      return {};
    });
    const mesh = { sendGraphGun: async () => true, liveNeighborIds: () => [] };
    const bridge = new GraphLinkBridge({ core: core as any, mesh: () => mesh, keys: async () => ({ pub: 'bp', epub: 'be' }), onEvent: () => undefined });
    await bridge.start({ userId: 'me', pair });
    await expect(bridge.open('bob')).resolves.toBe(true);
    await expect(bridge.open('bob')).resolves.toBe(true);
    expect(calls).toEqual(['graph.identity', 'graph.open']);
    await expect(bridge.reopen('bob')).resolves.toBe(true);
    expect(calls).toEqual(['graph.identity', 'graph.open', 'graph.close', 'graph.open']);
    // A neighbor never opened is simply opened.
    await expect(bridge.reopen('carol')).resolves.toBe(true);
    expect(calls.slice(-1)).toEqual(['graph.open']);
    bridge.stop();
  });
});
