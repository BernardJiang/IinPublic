/** @jest-environment node */
import { randomBytes } from 'crypto';
import SEA from 'gun/sea';
import { createHostedCore } from '../../core/host/device-core';
import { CoreRuntime, type CoreChange } from '../../core/core-runtime';
import type { GraphNode } from '../../core/device-graph/node-store';
import { gunNodeStore, linkSoul } from '../../core/device-graph/node-store';
import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { graphSouls } from '../../core/device-graph/talk-structure';
import type { SeaPair } from '../../core/device-graph/sync/graph-sync';

// Synchronous exact-soul storage lets both host configurations run the real graph,
// event signing, projections and replay rules against the same deterministic adapter.
function storage() {
  const nodes = new Map<string, GraphNode>();
  const listeners = new Set<unknown>();
  const gun = {
    _: {
      opt: {} as { graphAudience?: unknown },
      on: (_tag: string, listener: unknown) => {
        listeners.add(listener);
        return { off: () => listeners.delete(listener) };
      },
    },
    get: (soul: string) => ({
      once: (read: (node: GraphNode | undefined) => void) => read(nodes.get(soul)),
      put: (node: GraphNode, ack: (answer: object) => void) => {
        nodes.set(soul, { ...nodes.get(soul), ...node });
        ack({ ok: 1 });
      },
    }),
  };
  return { gun, nodes, listeners };
}

function hosted(host: 'web-worker' | 'app-node', gun: unknown) {
  return createHostedCore({
    ...(host === 'web-worker' ? { host, storeTouched: () => false } : { host }),
    gun, sea: SEA, randomBytes, freshDevice: false, allowTestOverrides: false,
    logTimings: false, storageUsage: async () => 0,
  });
}

describe.each(['web-worker', 'app-node'] as const)('%s device core', (host) => {
  it('replaces a pre-release Pair tag when an existing device starts', async () => {
    const { gun, nodes } = storage();
    const graph = createDeviceGraph(gunNodeStore(gun), { randomBytes });
    const old = await graph.talks.create({
      type: 'tag', title: 'Old buyer',
      questions: [{ id: 'q_0', text: 'buy', pairTag: true, answers: [{ id: 'match', text: 'sell', isMatch: true }] }],
    });
    const souls = graphSouls();
    const eventSoul = souls.event(old);
    const rev = linkSoul(nodes.get(eventSoul)?.rev)!;
    const node = nodes.get(`${rev}/q/q_0`)!;
    node.pairTag = null;
    node.reciprocalTagContext = true;
    const runtime = new CoreRuntime(hosted(host, gun));
    const changes: CoreChange[] = [];
    runtime.onCoreChange((change) => changes.push(change));
    const identity = { name: 'graph.identity', userId: 'me', pair: await SEA.pair() as SeaPair } as const;
    try {
      const [first, second] = await Promise.all([runtime.request(identity), runtime.request(identity)]);
      expect(first).toMatchObject({ ok: true, retiredPairTagsErased: true });
      expect(second).toEqual({ ok: true });
      expect(nodes.get(eventSoul)?.title).toBeNull();
      expect(nodes.get(`${rev}/q/q_0`)?.reciprocalTagContext).toBeNull();
      expect(await runtime.request({ name: 'graph.talkBody', talkId: old })).toMatchObject({
        id: old, questions: [{ text: 'sell', pairTag: true, answers: [{ text: 'buy' }] }],
      });
      expect(changes[0]?.targets).toContain('collection:myTalks');
    } finally { runtime.retire(); }
  });

  it('keeps one signed message after replay and a cold restart, with the same invalidations', async () => {
    const { gun, listeners } = storage();
    const runtime = new CoreRuntime(hosted(host, gun));
    const changes: CoreChange[] = [];
    runtime.onCoreChange((change) => changes.push(change));
    const identity = { name: 'graph.identity', userId: 'me', pair: await SEA.pair() as SeaPair } as const;
    const incoming = {
      name: 'graph.recordMessages' as const, conversationId: 'c', otherUserId: 'peer',
      messages: [{ sourceMessageId: 'source', senderId: 'peer', text: 'hello', when: Date.now() }],
    };
    try {
      await runtime.request(identity);
      const saved = await runtime.request(incoming) as { eventIds: { source: string } };
      expect(saved).toEqual({ recorded: 1, eventIds: { source: expect.any(String) } });
      runtime.replace(hosted(host, gun));
      expect(listeners.size).toBe(1);
      expect(gun._.opt.graphAudience).toBeUndefined();
      await runtime.request(identity);
      expect(await runtime.request(incoming)).toEqual({ recorded: 0, eventIds: saved.eventIds });
      const rows = await runtime.request({ name: 'graph.conversationMessages', conversationId: 'c', limit: 8 });
      expect(rows).toEqual([expect.objectContaining({ eventId: saved.eventIds.source, text: 'hello' })]);
      expect(changes).toEqual([
        { revision: 1, targets: ['graphTab'] }, { revision: 2, targets: ['graphTab'] },
        { revision: 3, targets: ['*'], reset: true },
        { revision: 4, targets: ['graphTab'] }, { revision: 5, targets: ['graphTab'] },
      ]);
      const first = await runtime.request({ name: 'graph.pull' }) as { seq: number };
      const polls = [1, 2].map(() => runtime.request({ name: 'graph.pull', ack: first.seq, waitMs: 20_000 }));
      runtime.wakePull();
      await Promise.all(polls);
      expect(await runtime.settled(0)).toBe(true);
    } finally { runtime.retire(); }
    expect(listeners.size).toBe(0);
    expect(gun._.opt.graphAudience).toBeUndefined();
  });

  it('enforces the host track policy and clears all retention timers on replacement', async () => {
    jest.useFakeTimers();
    try {
      const { gun, listeners } = storage();
      const before = jest.getTimerCount();
      const first = hosted(host, gun);
      const runtime = new CoreRuntime(first);
      const fix = {
        name: 'deviceGraph.setLocation', point: null, trackEnabled: true,
        trackPoint: { latitude: 40, longitude: 30, source: 'gps' },
      } as const;
      expect(await runtime.request(fix)).toEqual(host === 'web-worker'
        ? { ok: true } : { ok: true, track: { recorded: false, reason: 'identity' } });
      expect(jest.getTimerCount()).toBe(before + 2);
      for (let i = 0; i < 3; i++) runtime.replace(hosted(host, gun));
      await expect(first(fix)).rejects.toThrow('retired');
      expect(listeners.size).toBe(1);
      expect(jest.getTimerCount()).toBe(before + 2);
      runtime.retire();
      expect(jest.getTimerCount()).toBe(before);
      expect(listeners.size).toBe(0);
    } finally { jest.useRealTimers(); }
  });
});
