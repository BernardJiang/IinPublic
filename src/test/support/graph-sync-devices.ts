// Two or more devices of the Talk exchange by Gun sync, each with its own Gun, keys and graph, for tests
// that carry the frames between them themselves.
import { randomBytes } from 'crypto';
import Gun from 'gun';
import SEA from 'gun/sea';
import { createAnswerGraph } from '../../core/device-graph/answers';
import { createArrivalGraph } from '../../core/device-graph/arrivals';
import { createEventIdSource } from '../../core/device-graph/event-id';
import { gunNodeStore } from '../../core/device-graph/node-store';
import { createTalkGraph } from '../../core/device-graph/talk-events';
import { createGraphSync, type GraphCrypto, type SeaPair } from '../../core/device-graph/sync/graph-sync';
import { portableEcdsaSign, portableEcdsaVerify } from '../../shared/portable-ecdsa';
import { gunFixture } from './gun-fixture';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const crypto: GraphCrypto = {
  secret: async (epub, pair) => (await (SEA as any).secret(epub, pair)) || undefined,
  encrypt: async (data, key) => String(await (SEA as any).encrypt(data, key)),
  decrypt: async (data, key) => (SEA as any).decrypt(data, key),
  sign: portableEcdsaSign,
  verify: portableEcdsaVerify,
  randomHex: (bytes) => randomBytes(bytes).toString('hex'),
};

export const tennis = (title = 'Tennis partner') => ({
  title, type: 'flow', language: 'en', isAdult: false,
  questions: [
    { id: 'q_0', text: 'Do you play tennis?', answers: [
      { id: 'a_0_0', text: 'Yes', nextQuestionId: 'q_1' },
      { id: 'a_0_1', text: 'No', isIgnore: true, isTerminal: true },
    ] },
    { id: 'q_1', text: 'How often do you play?', answers: [
      { id: 'a_1_0', text: 'Weekly', isMatch: true, isTerminal: true },
      { id: 'a_1_1', text: 'Daily', isIgnore: true, isTerminal: true },
    ] },
  ],
});

export const HUB = 'https://hub.example/gun';
export const keys = new Map<string, { pub: string; epub: string }>();
export const devices: any[] = [];

export async function device(userId: string, deviceCrypto: GraphCrypto = crypto, syncOptions: { answerHold?: { idleMs?: number; maxMs?: number }; restoredAt?: number } = {},
  /** Restored from a backup of this device (`backupOf`): its identity and its records then. */
  backup?: { pair: SeaPair; graph: Record<string, any>; saved: { deviceId?: string; counter?: number } }) {
  const pair = backup?.pair ?? (await (SEA as any).pair()) as SeaPair;
  keys.set(userId, { pub: pair.pub, epub: pair.epub });
  const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
  const hubWire: string[] = [];
  gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: (raw: string) => hubWire.push(raw) } };
  const heard: string[] = [];
  const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
  let saved: { deviceId?: string; counter?: number } = { ...backup?.saved };
  for (const [soul, { _, ...node }] of Object.entries(backup?.graph ?? {})) await store.put(soul, node);
  const ids = createEventIdSource({ state: { load: async () => saved, save: async (s: { deviceId: string; counter: number }) => { saved = { ...s }; } }, randomBytes: (n) => new Uint8Array(randomBytes(n)) });
  const graph = { talks: createTalkGraph(store, ids), arrivals: createArrivalGraph(store, ids), answers: createAnswerGraph(store, ids) };
  const events: Array<[string, string, string]> = [];
  const appliedVersions: Array<{ versionId: string; talk: any }> = [];
  const createSync = () => createGraphSync({
    gun, store, me: { userId, pair }, crypto: deviceCrypto, graph, remoteReadMs: 150, ...syncOptions,
    peerKeys: async (id) => keys.get(id),
    events: {
      onTalk: (talkId, from, _context, applied) => { events.push(['talk', talkId, from]); if (applied) appliedVersions.push(applied); },
      onAnswer: (talkId, from) => events.push(['answer', talkId, from]),
      onTalkDeleted: (talkId, from) => events.push(['talk-deleted', talkId, from]),
      onAnswerDeleted: (talkId, from) => events.push(['answer-deleted', talkId, from]),
      onDeclined: (talkId, from) => events.push(['declined', talkId, from]),
    },
  });
  const d = {
    userId, gun, store, graph, sync: createSync(), events, hubWire, heard, appliedVersions,
    /** What a backup of this device holds now. */
    backup: () => ({ pair, saved: { ...saved }, graph: JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(gun._.graph).filter(([soul]) => /^(local|g)\//.test(soul))))) }),
    async restartSync() {
      d.sync.dispose();
      d.sync = createSync();
      await d.sync.start();
    },
  };
  await d.sync.start();
  devices.push(d);
  return d;
}

export const until = async (check: () => Promise<boolean> | boolean, ms = 15_000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('timed out');
};

/**
 * A storage adapter that answers every read, found or not, as Radisk does (Radisk itself does not
 * load under Jest). Without one, a read of a node nobody has never answers.
 */
export function installMemoryStore(G: any) {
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
