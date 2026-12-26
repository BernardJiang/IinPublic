/**
 * Direct messages owned by the app's node (owner direction 2026-12-07: "everything goes into the
 * node"). Two devices each run a real device-graph host and a `PeerHostService` whose `DmHost`
 * keeps the DM links on werift; each window is a `RemoteDmTransport` over a `RemotePeerHost`.
 *
 * A DM sent from one window arrives in the other window and in the other device's graph; a file
 * shared in the conversation is fetched by the receiving node over the DM link with no window
 * asking, and kept there; a sender whose bytes are not the shared CID's is refused; a person
 * either side blocked is not served.
 *
 * Signalling uses the in-memory stand-in for the `p2p-signal` Gun calls; block status comes from
 * a small local hub stand-in. Everything else is the production code path.
 */
import { gunFixture } from '../support/gun-fixture';
import { mailboxEnvelopeId } from '../../core/mailbox-delivery';
import { createHash, randomBytes } from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';
import Gun from 'gun';
import SEA from 'gun/sea';
import { installSharingPolicy } from '../../core/sharing-policy';
import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { gunNodeStore } from '../../core/device-graph/node-store';
import { createGraphHost } from '../../core/device-graph/sync/graph-host';
import type { GraphCrypto, SeaPair } from '../../core/device-graph/sync/graph-sync';
import { attachmentSharePayload, attachmentShareRetractionPayload, formatAttachmentShareMessageText, formatAttachmentShareRetractionText } from '../../core/attachment-share';
import { portableEcdsaSign, portableEcdsaVerify } from '../../shared/portable-ecdsa';
import type { Message } from '../../shared/types';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PeerHostService } from '../../node-app/peer-host-service';
import { RemotePeerHost } from '../../peer-host/client';
import { RemoteDmTransport } from '../../peer-host/remote-dm-transport';
import type { DmHostEvent } from '../../peer-host/dm-host';
import { NEARBY_V3_DEFAULTS } from '../../shared/nearby-v3-config';
import { getP2PSession, setP2PContactIdentityResolver } from '../../web/services/p2p-webrtc-session';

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

// Test data in its own fixed folder, wiped at start (owner rule 2026-11-27).
const DATA = path.join(os.tmpdir(), 'iinpublic-e2e-radata', 'node-dm-host-unit');


/** A content store keyed by sha-256 (the test's CID), as the node's IPFS store is by CIDv1. */
function memoryContent(tamper?: (cid: string, bytes: Uint8Array) => Uint8Array) {
  const blocks = new Map<string, Uint8Array>();
  const cidOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  return {
    blocks,
    put: (bytes: Uint8Array) => { const cid = cidOf(bytes); blocks.set(cid, bytes); return cid; },
    port: {
      read: async (cid: string) => { const bytes = blocks.get(cid); return bytes ? (tamper ? tamper(cid, bytes) : bytes) : null; },
      store: async (cid: string, bytes: Uint8Array) => { if (cidOf(bytes) !== cid) return false; blocks.set(cid, bytes); return true; },
    },
  };
}

/** The hub's block-status answer, from a set of "a|b" pairs. */
/** A mailbox that keeps what is posted to it (envelope id → recipient and payload). */
function fakeMailbox() {
  const posts = new Map<string, { recipientId: string; payload: any }>();
  const state = { offline: false, tries: 0 };
  return {
    posts,
    state,
    transport: {
      encryptForRecipient: async (_epub: string, _key: unknown, payload: unknown) => JSON.stringify(payload),
      postEnvelope: async (params: { id: string; recipientId: string; ciphertext: string }) => {
        state.tries += 1;
        if (state.offline) return { stored: false, error: 'the hub does not have it yet' };
        posts.set(params.id, { recipientId: params.recipientId, payload: JSON.parse(params.ciphertext) });
        return { stored: true, observation: { state: 'mailbox-stored' as const } };
      },
    },
  };
}

async function blockHub(blocked: Set<string>): Promise<{ base: string; close(): void }> {
  const server = http.createServer((req, res) => {
    const match = /^\/api\/users\/([^/]+)\/block-status\/([^/?]+)/.exec(req.url || '');
    if (!match) { res.statusCode = 404; res.end(); return; }
    const [a, b] = [decodeURIComponent(match[1]!), decodeURIComponent(match[2]!)];
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ eitherBlocked: blocked.has(`${a}|${b}`) || blocked.has(`${b}|${a}`) }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

describe('DmHost: the node owns the DM links, the window is its client', () => {
  const env = process.env.DISABLE_HMR;
  const hosts: Array<{ stop(): void }> = [];
  const blocked = new Set<string>();
  let hub: { base: string; close(): void };

  beforeAll(async () => {
    process.env.DISABLE_HMR = 'true';
    installSharingPolicy(Gun);
    installMemoryStore(Gun);
    fs.rmSync(DATA, { recursive: true, force: true });
    hub = await blockHub(blocked);
  });
  afterAll(() => {
    hub.close();
    if (env === undefined) delete process.env.DISABLE_HMR; else process.env.DISABLE_HMR = env;
  });
  afterEach(() => {
    for (const host of hosts.splice(0).reverse()) host.stop();
    setP2PContactIdentityResolver(null);
    blocked.clear();
  });

  const pairs = new Map<string, SeaPair>();
  it('detaches the old window and stops pushing settings when its transport is replaced', async () => {
    const detach = jest.fn();
    const node = { onDm: jest.fn(() => detach), dmCall: jest.fn().mockResolvedValue({}), dmConnections: () => ({}) };
    const transport = new RemoteDmTransport(() => node);
    transport.attach();
    expect(node.dmCall).toHaveBeenCalledTimes(1);
    transport.stopOutboxResend();
    transport.stopOutboxResend();
    expect(detach).toHaveBeenCalledTimes(1);
    transport.setBuildTrustHooks({ officialApplicationId: 'changed' });
    expect(node.dmCall).toHaveBeenCalledTimes(1);
  });

  async function device(userId: string, signal: unknown, content: ReturnType<typeof memoryContent>, opts: { log?: (line: string) => void; mailbox?: ReturnType<typeof fakeMailbox>; unattended?: Record<string, unknown>; background?: boolean; onNetwork?: (on: boolean) => void; network?: () => 'wifi' | 'cellular' | 'other' | null; networks?: { cellular?: boolean; wifi?: boolean } } = {}) {
    const pair = (await (SEA as any).pair()) as SeaPair;
    pairs.set(userId, pair);
    const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
    gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
    const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
    const graphHost = createGraphHost({ gun, store, graph: createDeviceGraph(store, { randomBytes: (n) => new Uint8Array(randomBytes(n)) }), crypto });
    hosts.push({ stop: () => graphHost.sync()?.wakePull() });
    // The device core's collections (only what the DM host reads), in front of the graph.
    const collections = new Map<string, Record<string, unknown>>();
    const core = {
      handle: async (request: any): Promise<unknown> => {
        if (request?.name === 'collection.upsert') { collections.set(request.collection, { ...collections.get(request.collection), ...request.entries }); return { ok: true }; }
        if (request?.name === 'collection.remove') { const left = { ...collections.get(request.collection) }; for (const key of request.keys) delete left[key]; collections.set(request.collection, left); return { ok: true }; }
        if (request?.name === 'collection.snapshot') return { ...collections.get(request.collection) };
        if (request?.name === 'core.capabilities') return { features: [] }; // no domain journal: posts go straight out
        return graphHost.handle(request);
      },
    };
    const service = new PeerHostService({
      core: (request) => core.handle(request as any),
      gun: signal,
      apiBase: hub.base,
      dataDir: path.join(DATA, userId),
      publicUser: async (id) => (pairs.get(id) ? { pub: pairs.get(id)!.pub, epub: pairs.get(id)!.epub } : null),
      content: content.port,
      ...(opts.onNetwork ? { onNetwork: opts.onNetwork } : {}),
      ...(opts.mailbox ? { dmTest: { mailboxTransport: opts.mailbox.transport, mailboxAttempts: 1, mailboxRetryMs: 10 } } : {}),
      ...(opts.network ? { activeNetwork: opts.network } : {}),
      log: opts.log ?? (process.env.DM_TEST_LOG ? (line) => console.warn(`${userId} ${line}`) : () => undefined),
    });
    hosts.push(service);
    const dmEvents: DmHostEvent[] = [];
    const gui = new RemotePeerHost({
      core: (request) => service.handle(request as any),
      identity: () => ({ userId, stageName: userId, pair: pair as any }),
      settings: () => ({ authoritativeDirectTalkDelivery: true, nearbyConfig: { ...NEARBY_V3_DEFAULTS }, ...(opts.background === undefined ? {} : { background: opts.background }), ...(opts.networks ? { networks: opts.networks } : {}), ...(opts.unattended ? { unattended: opts.unattended as never } : {}) }),
      emit: () => undefined,
      log: () => undefined,
    });
    hosts.push(gui);
    gui.onDm((event) => { if (event.type !== 'gui-call') dmEvents.push(event); });
    expect(await gui.startGraphLinks()).toBe(true);
    const transport = new RemoteDmTransport(() => gui);
    hosts.push({ stop: () => transport.stopOutboxResend() });
    transport.attach();
    return { userId, pair, core, service, gui, transport, content, dmEvents };
  }

  /** Both lists hold the conversation (as a match leaves them), and each node picks it up. */
  async function knowEachOther(a: Awaited<ReturnType<typeof device>>, b: Awaited<ReturnType<typeof device>>, conversationId: string) {
    for (const [self, other] of [[a, b], [b, a]] as const) {
      await self.core.handle({ name: 'collection.upsert', collection: 'myConversations', entries: { [conversationId]: { conversationId, otherUserId: other.userId } } } as any);
      await (self.service as any).dm.watchConversations();
    }
  }

  it('carries a DM window to window through the nodes, and records it in both graphs', async () => {
    const signal = memoryPubSub();
    const alice = await device('alice-dm', signal, memoryContent());
    const bob = await device('bob-dm', signal, memoryContent());
    const conversationId = `conv_pair_${alice.userId}_${bob.userId}`;
    let bobSees: Message[] = [];
    bob.transport.subscribeToMessages(conversationId, (messages) => { bobSees = messages; }, bob.userId, alice.userId);
    let aliceSees: Message[] = [];
    alice.transport.subscribeToMessages(conversationId, (messages) => { aliceSees = messages; }, alice.userId, bob.userId);

    await alice.transport.sendMessage(conversationId, alice.userId, 'hello from a node-owned link', { otherUserId: bob.userId, messageId: 'm-1' });
    // Shown to the sender at once, then marked sent once the other node acknowledged it.
    expect(aliceSees.find((message) => message.id === 'm-1')?.text).toBe('hello from a node-owned link');
    await until(() => bobSees.some((message) => message.id === 'm-1' && message.text === 'hello from a node-owned link'));
    await until(() => aliceSees.find((message) => message.id === 'm-1')?.deliveryState === 'sent');
    await until(async () => {
      const rows = await bob.core.handle({ name: 'graph.conversationMessages', conversationId } as any) as Array<Record<string, unknown>>;
      return rows.some((row) => row.text === 'hello from a node-owned link' && row.direction === 'received');
    });
    const sent = await alice.core.handle({ name: 'graph.conversationMessages', conversationId } as any) as Array<Record<string, unknown>>;
    expect(sent.some((row) => row.text === 'hello from a node-owned link' && row.direction === 'sent')).toBe(true);
    // The window reads the link's state from the node's mirror.
    await until(() => alice.transport.getConnectionState(conversationId, alice.userId) === 'connected');
  });

  // Phone-path 28 / native-app/50 (2026-12-07): the two nodes learnt of their conversation 20 s
  // apart, each dialled once for 10 s, and the link never formed (both "WebRTC connection
  // timeout"). A node's session now waits on standby after a failure and answers the later dial.
  it.each([
    ['the initiator', 'amy-first', 'zed-late'],
    ['the answerer', 'zed-first', 'amy-late'],
  ])('a node that dialled first (%s) and gave up still links when the other node dials later', async (_role, firstId, lateId) => {
    const signal = memoryPubSub();
    const first = await device(firstId, signal, memoryContent());
    const late = await device(lateId, signal, memoryContent());
    const conversationId = `conv_pair_${[firstId, lateId].sort().join('_')}`;
    await first.core.handle({ name: 'collection.upsert', collection: 'myConversations', entries: { [conversationId]: { conversationId, otherUserId: lateId } } } as any);
    await (first.service as any).dm.watchConversations();
    const link = (who: typeof first) => (who.service as any).dm.connections()[conversationId]?.state;
    await until(() => link(first) === 'failed', 20_000);
    await new Promise((resolve) => setTimeout(resolve, 5_000)); // the first attempt is long over
    await late.core.handle({ name: 'collection.upsert', collection: 'myConversations', entries: { [conversationId]: { conversationId, otherUserId: firstId } } } as any);
    await (late.service as any).dm.watchConversations();
    await until(() => link(first) === 'connected' && link(late) === 'connected', 20_000);
  }, 60_000);

  it('the receiving node fetches a shared file over the DM link by itself, and refuses bytes that are not that file', async () => {
    const signal = memoryPubSub();
    const file = new Uint8Array(randomBytes(40_000));
    // Carol serves a corrupted copy of the second file.
    const aliceContent = memoryContent();
    const bobContent = memoryContent();
    const alice = await device('alice-share', signal, aliceContent);
    const bob = await device('bob-share', signal, bobContent);
    const conversationId = `conv_pair_${alice.userId}_${bob.userId}`;
    const cid = aliceContent.put(file);
    // The match put the conversation in Bob's list; with no window open his node keeps its link.
    await knowEachOther(alice, bob, conversationId);
    const share = (target: string) => formatAttachmentShareMessageText(attachmentSharePayload(
      { conversationId, talkId: 't-1', authorId: alice.userId, attachment: { cid: target, name: 'photo.jpg', mimeType: 'image/jpeg', sizeBytes: file.length, enc: 'none' } },
      'key-envelope', new Date().toISOString(),
    ));
    // Nobody on Bob's side asks for it: his node sees the share arrive and fetches the file.
    await alice.transport.sendMessage(conversationId, alice.userId, share(cid), { otherUserId: bob.userId, messageId: 'share-1', channel: 'known' });
    await until(() => bobContent.blocks.has(cid));
    expect(Buffer.from(bobContent.blocks.get(cid)!).equals(Buffer.from(file))).toBe(true);
    await until(() => bob.dmEvents.some((event) => event.type === 'dm-attachment' && event.cid === cid));

    // Bytes that do not hash to the CID asked for are not kept.
    const fake = new Uint8Array(randomBytes(1_000));
    const fakeCid = createHash('sha256').update(new Uint8Array(randomBytes(8))).digest('hex');
    aliceContent.blocks.set(fakeCid, fake);
    await bob.transport.requestAttachment(conversationId, bob.userId, alice.userId, fakeCid);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(bobContent.blocks.has(fakeCid)).toBe(false);
    expect(bob.dmEvents.some((event) => event.type === 'dm-attachment' && event.cid === fakeCid)).toBe(false);
  });

  const shareText = (conversationId: string, authorId: string, cid: string, sizeBytes: number) => formatAttachmentShareMessageText(attachmentSharePayload(
    { conversationId, talkId: 't-1', authorId, attachment: { cid, name: 'photo.jpg', mimeType: 'image/jpeg', sizeBytes, enc: 'none' } },
    'key-envelope', new Date().toISOString(),
  ));

  it('a file whose stream broke off is asked for again on the same link, from the first missing part', async () => {
    const signal = memoryPubSub();
    const aliceContent = memoryContent();
    const bobContent = memoryContent();
    const alice = await device('alice-resume', signal, aliceContent);
    const bob = await device('bob-resume', signal, bobContent);
    const conversationId = `conv_pair_${alice.userId}_${bob.userId}`;
    await knowEachOther(alice, bob, conversationId);
    const cid = aliceContent.put(new Uint8Array(randomBytes(100_000))); // 9 parts of 12 KiB
    await until(() => (alice.service as any).dm.connections()[conversationId]?.state === 'connected');
    const session = getP2PSession(conversationId, alice.userId) as any;
    const send = session.sendChannelFrame.bind(session);
    const sent: number[] = [];
    session.sendChannelFrame = async (frame: any) => {
      if (frame.type === 'attach-chunk') {
        if (sent.length === 4) { sent.push(-1); throw new Error('the link dropped'); }
        sent.push(frame.seq);
      }
      return send(frame);
    };
    await alice.transport.sendMessage(conversationId, alice.userId, shareText(conversationId, alice.userId, cid, 100_000), { otherUserId: bob.userId, messageId: 'share-r', channel: 'known' });
    await until(() => bobContent.blocks.has(cid), 40_000);
    expect(sent).toEqual([0, 1, 2, 3, -1, 4, 5, 6, 7, 8]);
  }, 60_000);

  it('a node that restarts before a shared file arrived fetches it afterwards, with no window; a withdrawn file is not asked for', async () => {
    const signal = memoryPubSub();
    const aliceContent = memoryContent();
    const bobContent = memoryContent();
    const alice = await device('alice-later', signal, aliceContent);
    const lines: string[] = [];
    const bob = await device('bob-later', signal, bobContent, { log: (line) => lines.push(line) });
    const conversationId = `conv_pair_${alice.userId}_${bob.userId}`;
    await knowEachOther(alice, bob, conversationId);
    const file = new Uint8Array(randomBytes(20_000));
    const cid = createHash('sha256').update(file).digest('hex');
    const gone = createHash('sha256').update('withdrawn').digest('hex');
    const pending = async () => Object.keys(await bob.core.handle({ name: 'collection.snapshot', collection: 'pendingFiles' }) as object).sort();
    // Alice's phone cannot serve either file yet.
    for (const [index, target] of [cid, gone].entries()) {
      await alice.transport.sendMessage(conversationId, alice.userId, shareText(conversationId, alice.userId, target, 20_000), { otherUserId: bob.userId, messageId: `share-l${index}`, channel: 'known' });
    }
    await until(async () => (await pending()).length === 2);
    await alice.transport.sendMessage(conversationId, alice.userId, formatAttachmentShareRetractionText(attachmentShareRetractionPayload('t-1', alice.userId, gone, Date.now())),
      { otherUserId: bob.userId, messageId: 'share-gone', channel: 'known' });
    await until(async () => (await pending()).join() === cid);

    // Bob's node restarts: its next DM host knows only what the device core kept.
    (bob.service as any).dm.stop();
    aliceContent.put(file);
    (bob.service as any).dm = (bob.service as any).createDm();
    await until(() => bobContent.blocks.has(cid), 40_000);
    await until(async () => (await pending()).length === 0);
    // The phone's log says so too: native-app/56 can read nothing else once the window is closed.
    expect(lines).toContain(`[dm] still to fetch: ${cid.slice(0, 16)}`);
    expect(lines).toContain(`[dm] ${cid.slice(0, 16)} is here: 20000 bytes`);
  }, 90_000);

  it('a node does not serve a file to a person either of them blocked', async () => {
    const signal = memoryPubSub();
    const aliceContent = memoryContent();
    const bobContent = memoryContent();
    const alice = await device('alice-block', signal, aliceContent);
    const bob = await device('bob-block', signal, bobContent);
    const conversationId = `conv_pair_${alice.userId}_${bob.userId}`;
    await knowEachOther(alice, bob, conversationId);
    const open = aliceContent.put(new Uint8Array(randomBytes(2_000)));
    const later = aliceContent.put(new Uint8Array(randomBytes(2_000)));
    await bob.transport.requestAttachment(conversationId, bob.userId, alice.userId, open);
    await until(() => bobContent.blocks.has(open));

    blocked.add(`${alice.userId}|${bob.userId}`);
    await bob.transport.requestAttachment(conversationId, bob.userId, alice.userId, later);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(bobContent.blocks.has(later)).toBe(false);
  });

  it('with the node switch off, the node stops using the network once no window shows the app, and resumes when one does', async () => {
    const signal = memoryPubSub();
    const network: boolean[] = [];
    const alice = await device('alice-switch', signal, memoryContent(), { background: false, onNetwork: (on) => { network.push(on); } });
    expect(alice.service.state().running).toBe(true);
    // The window goes away: no poll within the grace period.
    (alice.service as any).lastPollAt = 0;
    (alice.service as any).activePolls = 0;
    await alice.service.takeUnattended();
    expect(network).toEqual([false]);
    expect(alice.service.state()).toEqual(expect.objectContaining({ running: false, networkPaused: true }));
    // The window polls again: the network comes back before it hears anything.
    await alice.service.handle({ name: 'peer.events', ack: 0, waitMs: 0 } as any);
    expect(network).toEqual([false, true]);
    expect(alice.service.state()).toEqual(expect.objectContaining({ running: true }));
    expect(alice.service.state().networkPaused).toBeUndefined();
  });

  it('with the node switch on, the node keeps its links when no window shows the app', async () => {
    const network: boolean[] = [];
    const bob = await device('bob-switch', memoryPubSub(), memoryContent(), { onNetwork: (on) => { network.push(on); } });
    (bob.service as any).lastPollAt = 0;
    (bob.service as any).activePolls = 0;
    await bob.service.takeUnattended();
    expect(network).toEqual([]);
    expect(bob.service.state().running).toBe(true);
  });

  it('with both network switches on, the node does not read the network interfaces (OPEN-124: every 2 s)', async () => {
    let reads = 0;
    const dave = await device('dave-reads', memoryPubSub(), memoryContent(), { network: () => { reads += 1; return 'wifi'; }, networks: { cellular: true, wifi: true } });
    await dave.service.takeUnattended();
    await dave.service.takeUnattended();
    expect(reads).toBe(0);
    expect(dave.service.state().running).toBe(true);
  });

  it('a node on mobile data with Mobile data switched off stops using the network, even with the app open, and resumes on Wi-Fi', async () => {
    let on: 'wifi' | 'cellular' = 'cellular';
    const network: boolean[] = [];
    const carol = await device('carol-cell', memoryPubSub(), memoryContent(), { network: () => on, networks: { cellular: false, wifi: true }, onNetwork: (value) => { network.push(value); } });
    await carol.service.handle({ name: 'peer.events', ack: 0, waitMs: 0 } as any);
    expect(network).toEqual([false]);
    expect(carol.service.state().networkPaused).toBe(true);
    on = 'wifi';
    await carol.service.handle({ name: 'peer.events', ack: 0, waitMs: 0 } as any);
    expect(network).toEqual([false, true]);
    expect(carol.service.state().running).toBe(true);
  });

  it('a DM with no link goes to the recipient\'s mailbox from the node itself (step D)', async () => {
    const mailbox = fakeMailbox();
    const alice = await device('alice-mbx', memoryPubSub(), memoryContent(), { mailbox });
    const bobPair = (await (SEA as any).pair()) as SeaPair;
    pairs.set('bob-mbx-offline', bobPair); // Bob has a public record, but no phone running
    const conversationId = `conv_pair_${alice.userId}_bob-mbx-offline`;
    await alice.core.handle({ name: 'collection.upsert', collection: 'myConversations', entries: { [conversationId]: { conversationId, otherUserId: 'bob-mbx-offline' } } } as any);
    await alice.transport.sendMessage(conversationId, alice.userId, 'are you there?', { otherUserId: 'bob-mbx-offline', messageId: 'dm-offline-1' });
    const envelopeId = mailboxEnvelopeId.conversationMessage(conversationId, 'dm-offline-1');
    await until(() => mailbox.posts.has(envelopeId));
    const post = mailbox.posts.get(envelopeId)!;
    expect(post.recipientId).toBe('bob-mbx-offline');
    expect(post.payload).toEqual(expect.objectContaining({ kind: 'conversation-message-v1', conversationId, senderId: alice.userId, senderName: alice.userId }));
    expect(post.payload.wire).toEqual(expect.objectContaining({ id: 'dm-offline-1' }));
  });

  it('a DM written without a network goes out as soon as any link is up again, not at the next minute (BUG-14)', async () => {
    const mailbox = fakeMailbox();
    mailbox.state.offline = true;
    const signal = memoryPubSub();
    const alice = await device('alice-tunnel', signal, memoryContent(), { mailbox });
    pairs.set('bob-tunnel-offline', (await (SEA as any).pair()) as SeaPair);
    const toBob = `conv_pair_${alice.userId}_bob-tunnel-offline`;
    await alice.core.handle({ name: 'collection.upsert', collection: 'myConversations', entries: { [toBob]: { conversationId: toBob, otherUserId: 'bob-tunnel-offline' } } } as any);
    await alice.transport.sendMessage(toBob, alice.userId, 'written in the tunnel', { otherUserId: 'bob-tunnel-offline', messageId: 'dm-tunnel-1' });
    await until(() => mailbox.state.tries > 0);
    expect(mailbox.posts.size).toBe(0);

    mailbox.state.offline = false;
    const carol = await device('carol-tunnel', signal, memoryContent());
    const toCarol = `conv_pair_${alice.userId}_${carol.userId}`;
    await knowEachOther(alice, carol, toCarol);
    await carol.transport.sendMessage(toCarol, carol.userId, 'hello', { otherUserId: alice.userId, messageId: 'dm-tunnel-2' });
    await until(() => mailbox.posts.has(mailboxEnvelopeId.conversationMessage(toBob, 'dm-tunnel-1')));
  });

  it('with no window, a match on my Talk gets its conversation and my Talk\'s file, once (step B)', async () => {
    const mailbox = fakeMailbox();
    const alice = await device('alice-match', memoryPubSub(), memoryContent(), {
      mailbox, unattended: { chatbotEnabled: false, intakeFilters: {}, knownContactIds: [], travelerIds: [], ageVerified: false, locationConsent: false },
    });
    const bobPair = (await (SEA as any).pair()) as SeaPair;
    pairs.set('bob-match', bobPair);
    const talk = {
      type: 'flow', title: 'Coffee?', questions: [{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes', isMatch: true }, { id: 'no', text: 'No', isIgnore: true }] }],
      ipfsAttachments: [{ cid: 'bafkreihelloworld', name: 'menu.jpg', mimeType: 'image/jpeg', sizeBytes: 12, enc: 'none' }],
    };
    await alice.core.handle({ name: 'collection.upsert', collection: 'myTalks', entries: { 'talk-coffee': { fullTalk: talk } } } as any);
    const answer = (eventId: string, answerId: string) => ({
      type: 'answer', talkId: 'talk-coffee', from: 'bob-match', eventId, answers: [{ questionId: 'q1', answerId }], context: { responderName: 'Bob' },
    }) as any;
    const matches = (alice.service as any).matches;

    expect(await matches.handle(answer('e-no', 'no'))).toBe('not-a-match');
    expect(await matches.handle(answer('e-yes', 'yes'))).toBe('matched');
    const conversationId = 'conv_pair_alice-match_bob-match';
    const conversations = await alice.core.handle({ name: 'collection.snapshot', collection: 'myConversations' } as any) as Record<string, any>;
    expect(conversations[conversationId]).toEqual(expect.objectContaining({ otherUserId: 'bob-match', otherUserName: 'Bob', talkId: 'talk-coffee' }));
    const shares = () => [...mailbox.posts.values()].filter((post) => post.payload.kind === 'ipfs-conversation-share-v1');
    await until(() => shares().length === 1);
    expect(shares()[0]!.payload).toEqual(expect.objectContaining({ conversationId, senderId: 'alice-match', recipientId: 'bob-match' }));
    expect(shares()[0]!.payload.text).toMatch(/^IPFS_SHARE:/);
    const sent = await alice.core.handle({ name: 'collection.snapshot', collection: 'appData' } as any) as Record<string, string>;
    expect(JSON.parse(sent.iinpublic_ipfs_share_sent_ids)).toEqual([shares()[0]!.payload.messageId]);

    // The same answer again (a second look, a node restart): no second share.
    matches.reset();
    await matches.handle(answer('e-yes', 'yes'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(shares()).toHaveLength(1);
  });

  it('an answer no live window got is taken at once; one a window got is left to it', async () => {
    const mailbox = fakeMailbox();
    const alice = await device('alice-now', memoryPubSub(), memoryContent(), {
      mailbox, unattended: { chatbotEnabled: false, intakeFilters: {}, knownContactIds: [], travelerIds: [], ageVerified: false, locationConsent: false },
    });
    for (const id of ['bob-now', 'cy-now']) pairs.set(id, (await (SEA as any).pair()) as SeaPair);
    const talk = {
      type: 'flow', title: 'Tea?', questions: [{ id: 'q1', text: 'Tea?', answers: [{ id: 'yes', text: 'Yes', isMatch: true }, { id: 'no', text: 'No', isIgnore: true }] }],
      ipfsAttachments: [{ cid: 'bafkreiteamenu', name: 'tea.jpg', mimeType: 'image/jpeg', sizeBytes: 12, enc: 'none' }],
    };
    await alice.core.handle({ name: 'collection.upsert', collection: 'myTalks', entries: { 'talk-tea': { fullTalk: talk } } } as any);
    const answer = (from: string) => ({ type: 'graph', event: {
      type: 'answer', talkId: 'talk-tea', from, eventId: `e-${from}`, answers: [{ questionId: 'q1', answerId: 'yes' }], context: { responderName: from },
    } });
    const sharesTo = (id: string) => [...mailbox.posts.values()].filter((post) => post.payload.kind === 'ipfs-conversation-share-v1' && post.recipientId === id);

    // Alice's window is open and long-polling: it gets the answer and runs the match step itself.
    (alice.service as any).push(answer('bob-now'));
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(sharesTo('bob-now')).toHaveLength(0);

    // Alice closes the app: its loop stops, and its last long poll stays open on the node, dead.
    (alice.gui as any).stopped = true;
    (alice.service as any).push({ type: 'graph', event: { type: 'talk', talkId: 'wake', from: 'nobody', talk: {} } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    void alice.service.handle({ name: 'peer.events', waitMs: 20_000 } as any, { open: () => false });
    // The window polled a moment ago, so the node still counts it as open for 30 s.
    expect(alice.service.attended()).toBe(true);
    const startedAt = Date.now();
    (alice.service as any).push(answer('cy-now'));
    await until(() => sharesTo('cy-now').length === 1);
    expect(Date.now() - startedAt).toBeLessThan(10_000);
    const conversations = await alice.core.handle({ name: 'collection.snapshot', collection: 'myConversations' } as any) as Record<string, any>;
    expect(conversations['conv_pair_alice-now_cy-now']).toEqual(expect.objectContaining({ otherUserId: 'cy-now', talkId: 'talk-tea' }));
  });
});
