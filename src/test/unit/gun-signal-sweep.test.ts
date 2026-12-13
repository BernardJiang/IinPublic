/** @jest-environment node */

// Expired WebRTC signaling frames leave Gun's memory (idle phone nodes grew 0.4 MB/min; a C10 node
// died of OOM four times in a night, 2026-12-06): frames past twice the signaling lifetime go
// from `graph` and `next` and their pair channel; fresh, incomplete and other records stay.
import { SIGNAL_KEEP_MS, sweepExpiredSignals } from '../../server/services/gun-signal-sweep';

/* eslint-disable @typescript-eslint/no-explicit-any */

const NOW = Date.UTC(2026, 11, 9, 12);
const frame = (ageMs: number) => ({ frame: JSON.stringify({ timestamp: new Date(NOW - ageMs).toISOString() }) });

function gunWith(nodes: Record<string, any>) {
  const graph: Record<string, any> = {};
  const next: Record<string, any> = {};
  for (const [soul, node] of Object.entries(nodes)) {
    graph[soul] = { _: { '#': soul, '>': {} }, ...node };
    next[soul] = { soul };
  }
  // Pair channels and the root link their children, as Gun does.
  for (const soul of Object.keys(nodes)) {
    const [root, key, nonce] = soul.split('/');
    if (root !== 'p2p-signal' || !nonce) continue;
    const parent = (graph[`p2p-signal/${key}`] ??= { _: { '#': `p2p-signal/${key}`, '>': {} } });
    parent[nonce] = { '#': soul };
    parent._['>'][nonce] = NOW;
    next[`p2p-signal/${key}`] ??= { soul: `p2p-signal/${key}` };
    const top = (graph['p2p-signal'] ??= { _: { '#': 'p2p-signal', '>': {} } });
    top[key!] = { '#': `p2p-signal/${key}` };
    top._['>'][key!] = NOW;
  }
  return { _: { graph, next } };
}

describe('signal sweep', () => {
  it('forgets frames past twice the signaling lifetime, keeps fresh and incomplete ones', () => {
    const gun = gunWith({
      'p2p-signal/pairA/old1': frame(SIGNAL_KEEP_MS + 1_000),
      'p2p-signal/pairA/fresh': frame(10_000),
      'p2p-signal/pairA/partial': {},
      'users/alice': { name: 'Alice' },
    });
    expect(sweepExpiredSignals(gun, NOW)).toBe(1);
    const { graph, next } = gun._;
    expect(graph['p2p-signal/pairA/old1']).toBeUndefined();
    expect(next['p2p-signal/pairA/old1']).toBeUndefined();
    expect(graph['p2p-signal/pairA'].old1).toBeUndefined();
    expect(graph['p2p-signal/pairA']._['>'].old1).toBeUndefined();
    expect(graph['p2p-signal/pairA'].fresh).toBeDefined();
    expect(graph['p2p-signal/pairA/partial']).toBeDefined();
    expect(graph['users/alice']).toBeDefined();
  });

  it('drops a pair channel left with no frames, and its link from the root', () => {
    const gun = gunWith({
      'p2p-signal/pairB/a': frame(SIGNAL_KEEP_MS * 3),
      'p2p-signal/pairB/b': { frame: 'not json' },
      'p2p-signal/pairC/c': frame(1_000),
    });
    expect(sweepExpiredSignals(gun, NOW)).toBe(2);
    const { graph, next } = gun._;
    expect(graph['p2p-signal/pairB']).toBeUndefined();
    expect(graph['p2p-signal'].pairB).toBeUndefined();
    // A session may still listen on the channel: its chain stays.
    expect(next['p2p-signal/pairB']).toBeDefined();
    expect(graph['p2p-signal/pairC/c']).toBeDefined();
    expect(graph['p2p-signal'].pairC).toBeDefined();
  });

  it('does nothing to a Gun without a graph', () => {
    expect(sweepExpiredSignals({}, NOW)).toBe(0);
  });
  it('forgets a frame chain that stays empty past the keep window, keeps one a frame lands in', () => {
    // A replayed channel link opens a chain for a stale frame the store filter drops: it never
    // gets a record (P30 node, 8 → 73 such chains in 90 min, OPEN-125).
    const gun = gunWith({ 'p2p-signal/pairA/fresh': frame(10_000) });
    const next = gun._.next;
    next['p2p-signal/pairA/stale'] = { soul: 'p2p-signal/pairA/stale' };
    next['p2p-signal/pairA/arriving'] = { soul: 'p2p-signal/pairA/arriving' };
    sweepExpiredSignals(gun, NOW); // first seen empty: kept
    expect(next['p2p-signal/pairA/stale']).toBeDefined();
    sweepExpiredSignals(gun, NOW + SIGNAL_KEEP_MS); // still inside the window: kept
    expect(next['p2p-signal/pairA/stale']).toBeDefined();
    // The awaited frame lands; the stale one never does.
    gun._.graph['p2p-signal/pairA/arriving'] = { _: { '#': 'p2p-signal/pairA/arriving', '>': {} }, ...frame(-SIGNAL_KEEP_MS) }; // signed as it lands
    sweepExpiredSignals(gun, NOW + SIGNAL_KEEP_MS + 1_000);
    expect(next['p2p-signal/pairA/stale']).toBeUndefined();
    expect(next['p2p-signal/pairA/arriving']).toBeDefined();
    expect(next['p2p-signal/pairA']).toBeDefined(); // pair channels are not frame chains
  });
});
