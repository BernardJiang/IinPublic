/**
 * Android unattended service, design steps 2–3: graph links owned by the node, no page. Two
 * devices each run a real device-graph host (as the embedded node's core does) and a
 * `NodeGraphLinkHost`: the core peer mesh with the production protocol manifest, the page's
 * `GraphLinkBridge` pumping `graph.pull`, and the page's WebRTC session on werift. A message sent
 * with `graph.sendMessage` on one device is read from the other device's graph.
 *
 * Signalling uses the in-memory stand-in for the `p2p-signal` Gun calls (Gun does not echo writes
 * inside Jest); everything else is the production code path.
 */
import { randomBytes } from 'crypto';
import Gun from 'gun';
import SEA from 'gun/sea';
import { installSharingPolicy } from '../../core/sharing-policy';
import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { gunNodeStore } from '../../core/device-graph/node-store';
import { createGraphHost, type GraphEvent } from '../../core/device-graph/sync/graph-host';
import type { GraphCrypto, SeaPair } from '../../core/device-graph/sync/graph-sync';
import { portableEcdsaSign, portableEcdsaVerify } from '../../shared/portable-ecdsa';
import { createNodeGraphLinkHost, type NodeGraphLinkHost } from '../../node-app/graph-link-host';
import { setP2PContactIdentityResolver } from '../../web/services/p2p-webrtc-session';

jest.setTimeout(60_000);

const crypto: GraphCrypto = {
  secret: async (epub, pair) => (await (SEA as any).secret(epub, pair)) || undefined,
  encrypt: async (data, key) => String(await (SEA as any).encrypt(data, key)),
  decrypt: async (data, key) => (SEA as any).decrypt(data, key),
  sign: portableEcdsaSign,
  verify: portableEcdsaVerify,
  randomHex: (bytes) => randomBytes(bytes).toString('hex'),
};
const HUB = 'https://hub.example/gun';

/** A storage adapter that answers every read, found or not, as Radisk does. */
function installMemoryStore(G: any) {
  G.on('create', function (this: any, root: any) {
    this.to.next(root);
    if (!root.opt.memoryStore) return;
    const disk = new Map<string, any>();
    root.on('put', function (this: any, msg: any) {
      this.to.next(msg);
      if (msg._?.rad) return;
      const p = msg.put;
      const node = disk.get(p['#']) || { _: { '#': p['#'], '>': {} } };
      node[p['.']] = p[':'];
      node._['>'][p['.']] = p['>'];
      disk.set(p['#'], node);
      root.on('in', { '@': msg['#'], ok: 1 });
    });
    root.on('get', function (this: any, msg: any) {
      this.to.next(msg);
      const soul = msg.get?.['#'];
      if (typeof soul !== 'string') return;
      const node = disk.get(soul);
      const faith: any = function () { /* from storage */ };
      faith.faith = true;
      faith.rad = msg.get;
      root.on('in', { '@': msg['#'], put: node ? { [soul]: JSON.parse(JSON.stringify(node)) } : undefined, _: faith });
    });
  });
}

/** The `p2p-signal` subset of Gun the signaler uses, shared by both devices (the hub's role). */
function memoryPubSub(): unknown {
  const channels = new Map<string, Map<string, unknown>>();
  const listeners = new Map<string, Set<(data: unknown, key: string) => void>>();
  return {
    get: (a: string) => ({
      get: (b: string) => ({
        get: (c: string) => ({
          put: (data: unknown) => {
            const id = `${a}/${b}`;
            if (!channels.has(id)) channels.set(id, new Map());
            channels.get(id)!.set(c, data);
            for (const listener of listeners.get(id) ?? []) setImmediate(() => listener(data, c));
          },
        }),
        map: () => ({
          on: (listener: (data: unknown, key: string) => void) => {
            const id = `${a}/${b}`;
            if (!listeners.has(id)) listeners.set(id, new Set());
            listeners.get(id)!.add(listener);
            for (const [key, data] of channels.get(id) ?? []) setImmediate(() => listener(data, key));
            return { off: () => listeners.get(id)?.delete(listener) };
          },
        }),
      }),
    }),
  };
}

const until = async (check: () => Promise<boolean> | boolean, ms = 30_000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out');
};

describe('NodeGraphLinkHost: graph links in the node, no page', () => {
  const env = process.env.DISABLE_HMR;
  const hosts: NodeGraphLinkHost[] = [];

  beforeAll(() => {
    process.env.DISABLE_HMR = 'true';
    installSharingPolicy(Gun);
    installMemoryStore(Gun);
  });
  afterAll(() => {
    if (env === undefined) delete process.env.DISABLE_HMR; else process.env.DISABLE_HMR = env;
  });
  afterEach(() => {
    for (const host of hosts.splice(0)) host.stop();
    setP2PContactIdentityResolver(null);
  });

  it('carries a graph message between two node-owned devices over werift', async () => {
    const signal = memoryPubSub();
    const pairs = new Map<string, SeaPair>();
    const device = async (userId: string) => {
      const pair = (await (SEA as any).pair()) as SeaPair;
      pairs.set(userId, pair);
      const gun = (Gun as any)({ peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
      gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
      const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
      const graph = createDeviceGraph(store, { randomBytes: (n) => new Uint8Array(randomBytes(n)) });
      const core = createGraphHost({ gun, store, graph, crypto });
      const events: GraphEvent[] = [];
      const host = await createNodeGraphLinkHost({
        core: (request) => core.handle(request as any),
        gun: signal,
        apiBase: 'http://127.0.0.1:1',
        identity: { userId, stageName: userId, pair: pair as any },
        publicUser: async (id) => (pairs.get(id) ? { pub: pairs.get(id)!.pub, epub: pairs.get(id)!.epub } : null),
        onEvent: (event) => events.push(event),
      });
      hosts.push(host);
      await host.start();
      return { userId, pair, core, host, events };
    };
    const alice = await device('alice-node');
    const bob = await device('bob-node');

    const room = 'nearby-v3';
    await Promise.all([
      alice.host.joinRoom(room, [{ userId: bob.userId, pub: bob.pair.pub }]),
      bob.host.joinRoom(room, [{ userId: alice.userId, pub: alice.pair.pub }]),
    ]);
    await until(() => alice.host.isOpen(bob.userId) && bob.host.isOpen(alice.userId));

    const sent = await alice.core.handle({ name: 'graph.sendMessage', peerUserId: bob.userId, conv: 'c-node', text: 'from a node, no page' } as any) as { eventId: string };
    expect(typeof sent.eventId).toBe('string');
    await until(async () => {
      const messages = await bob.core.handle({ name: 'graph.conversationMessages', conversationId: 'c-node' } as any) as Array<Record<string, unknown>>;
      return messages.some((message) => message.text === 'from a node, no page' && message.direction === 'received');
    });
  });
});
