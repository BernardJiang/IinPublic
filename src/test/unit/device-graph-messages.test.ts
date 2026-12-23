/** @jest-environment node */

// Chat messages as chained graph events over the pair log (OPEN-110 slice 1, REQ-GRAPH-49 message
// half): the sender's own event is chained with `by` → itself, the receiver writes its own private
// event with its own clock and a `re` link to the sender's event, the conversation's state node is
// created once on each side, `ix/conv/<id>` reads the messages in order, a repeated delivery writes
// one event, the receiver's signed ack covers the message entry, `rebuildIndexes` puts the
// conversation indexes back, and a message event trims like any other event.

import { gunFixture } from '../support/gun-fixture';
import { randomBytes } from 'crypto';
import Gun from 'gun';
import SEA from 'gun/sea';
import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import { installSharingPolicy } from '../../core/sharing-policy';
import { createAnswerGraph } from '../../core/device-graph/answers';
import { createArrivalGraph } from '../../core/device-graph/arrivals';
import { verifyChain } from '../../core/device-graph/chain';
import { createDeviceGraph } from '../../core/device-graph/device-graph';
import { createEventIdSource } from '../../core/device-graph/event-id';
import { rebuildIndexes } from '../../core/device-graph/events';
import { readIndex } from '../../core/device-graph/index-buckets';
import { gunNodeStore, linkSoul, memoryNodeStore } from '../../core/device-graph/node-store';
import { personSoul } from '../../core/device-graph/people-graph';
import { createTalkGraph } from '../../core/device-graph/talk-events';
import { canonicalJson } from '../../core/device-graph/keys';
import { graphSouls } from '../../core/device-graph/talk-structure';
import { trimHistory } from '../../core/device-graph/trim';
import { createGraphHost } from '../../core/device-graph/sync/graph-host';
import { createGraphSync, type GraphCrypto, type SeaPair } from '../../core/device-graph/sync/graph-sync';
import { portableEcdsaSign, portableEcdsaVerify } from '../../shared/portable-ecdsa';

/* eslint-disable @typescript-eslint/no-explicit-any */

jest.setTimeout(60_000);

const crypto: GraphCrypto = {
  secret: async (epub, pair) => (await (SEA as any).secret(epub, pair)) || undefined,
  encrypt: async (data, key) => String(await (SEA as any).encrypt(data, key)),
  decrypt: async (data, key) => (SEA as any).decrypt(data, key),
  sign: portableEcdsaSign,
  verify: portableEcdsaVerify,
  randomHex: (bytes) => randomBytes(bytes).toString('hex'),
};

const souls = graphSouls('local/');
const HUB = 'https://hub.example/gun';

it('deduplicates concurrent delivery and waits for this conversation to persist before reading history', async () => {
  let release!: () => void;
  let entered!: () => void;
  const writing = new Promise<void>((resolve) => { entered = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const nodeStore = { ...memoryNodeStore(), durable: jest.fn(async () => { entered(); await blocked; }) };
  const handle = createCoreHandler(memoryGraphStore(), {
    deviceGraph: { nodeStore, randomBytes, crypto, gun: { _: { opt: {} } } },
  });
  await handle({ name: 'graph.identity', userId: 'me', pair: await (SEA as any).pair() });
  const incoming = {
    name: 'graph.recordMessages' as const, conversationId: 'c', otherUserId: 'peer',
    messages: [{ sourceMessageId: 'same-message', senderId: 'peer', text: 'hello', when: Date.now() }],
  };
  const live = handle(incoming);
  const replay = handle(incoming);
  const read = (conversationId: string) => handle({ name: 'graph.conversationMessages', conversationId, limit: 10 });
  const history = jest.fn();
  const pending = read('c').then(history);
  await writing;
  await expect(read('other')).resolves.toEqual([]);
  expect(history).not.toHaveBeenCalled();
  release();
  await pending;
  const { eventIds } = await live as { eventIds: Record<string, string> };
  expect(await replay).toEqual({ recorded: 0, eventIds });
  expect(history).toHaveBeenCalledWith([expect.objectContaining({ eventId: eventIds['same-message'], text: 'hello' })]);
  expect(nodeStore.durable).toHaveBeenCalledTimes(1);
});
const keys = new Map<string, { pub: string; epub: string }>();
const devices: any[] = [];

async function device(userId: string) {
  const pair = (await (SEA as any).pair()) as SeaPair;
  keys.set(userId, { pub: pair.pub, epub: pair.epub });
  const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
  gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
  const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
  let saved: { deviceId?: string; counter?: number } = {};
  const ids = createEventIdSource({ state: { load: async () => saved, save: async (s: { deviceId: string; counter: number }) => { saved = { ...s }; } }, randomBytes: (n) => new Uint8Array(randomBytes(n)) });
  const graph = { talks: createTalkGraph(store, ids), arrivals: createArrivalGraph(store, ids), answers: createAnswerGraph(store, ids) };
  const chain = { sign: (message: string) => portableEcdsaSign(message, pair.priv), pub: pair.pub };
  const sync = createGraphSync({
    gun, store, me: { userId, pair }, crypto, graph, ids, chain, remoteReadMs: 150,
    peerKeys: async (id) => keys.get(id),
  });
  await sync.start();
  const d = { userId, pair, gun, store, graph, ids, chain, sync };
  devices.push(d);
  return d;
}

// Moves Gun messages between linked devices, as the page does over a WebRTC data channel.
let pumping = true;
async function pump() {
  while (pumping) {
    for (const from of devices) {
      for (const { to, raw } of await from.sync.pull(0)) {
        const target = devices.find((d) => d.userId === to);
        if (target?.sync.openLinks().includes(from.userId)) target.sync.hear(from.userId, raw);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const until = async (check: () => Promise<boolean> | boolean, ms = 15_000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('timed out');
};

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

beforeAll(() => { installSharingPolicy(Gun); installMemoryStore(Gun); });
afterAll(() => {
  pumping = false;
  for (const device of devices) {
    for (const peer of device.sync.openLinks()) device.sync.close(peer);
    device.gun.off?.();
  }
});

const convEntries = (d: any, conv: string) => readIndex(d.store, souls.index(`conv/${conv}`));

describe('chat messages as chained graph events', () => {

  it('sends: my chained event and the conv node; the receiver writes its own event and acks it', async () => {
    const [adam, eve] = [await device('adam-m1'), await device('eve-m1')];
    void pump();
    await Promise.all([adam.sync.open('eve-m1'), eve.sync.open('adam-m1')]);

    const started = Date.now();
    const { eventId } = await adam.sync.sendMessage('eve-m1', 'c-1', 'hello eve');

    // My chained event: §31.5's `by, with, conv, text`, `conv` a link to the conv state node.
    const mine = (await adam.store.get(souls.event(eventId)))!;
    expect(mine.v).toBe(1);
    expect(linkSoul(mine.by)).toBe(personSoul('local/', 'adam-m1'));
    expect(linkSoul(mine.with)).toBe(personSoul('local/', 'eve-m1'));
    expect(linkSoul(mine.conv)).toBe(souls.mine('conv/c-1'));
    expect(mine.text).toBe('hello eve');
    expect(mine.seq).toBe(0); // chained (ownBy): my first event on this device
    expect(typeof mine.sig).toBe('string');
    expect(mine.device).toBe(await adam.ids.deviceId());

    // The conv state node is created once and never overwritten.
    const convNode = (await adam.store.get(souls.mine('conv/c-1')))!;
    expect(linkSoul(convNode.with)).toBe(personSoul('local/', 'eve-m1'));
    expect(typeof convNode.startedAt).toBe('number');
    await adam.sync.sendMessage('eve-m1', 'c-1', 'again');
    expect((await adam.store.get(souls.mine('conv/c-1')))!.startedAt).toBe(convNode.startedAt);
    expect((await convEntries(adam, 'c-1')).length).toBe(2);
    expect((await adam.store.get(souls.index('convs')))!['c-1']).toBeDefined();
    expect((await readIndex(adam.store, souls.index('person/eve-m1/ev'))).map((entry) => entry.key)).toContain(eventId);

    // The receiver applies: its OWN private event, its own clock, no `by`, `re` → my event.
    await until(async () => (await convEntries(eve, 'c-1')).length === 2);
    const receivedId = (await convEntries(eve, 'c-1'))[1]!.key; // oldest first = first message
    const received = (await eve.store.get(souls.event(receivedId)))!;
    expect(received.by).toBeUndefined();
    expect(linkSoul(received.with)).toBe(personSoul('local/', 'adam-m1'));
    expect(linkSoul(received.conv)).toBe(souls.mine('conv/c-1'));
    expect(received.text).toBe('hello eve');
    expect(linkSoul(received.re)).toBe(souls.event(eventId));
    expect(typeof received.seq).toBe('number'); // the receiver's own chain covers it
    expect(Math.abs(Number(received.when) - Date.now())).toBeLessThan(30_000);
    expect(Number(received.when)).toBeGreaterThanOrEqual(started - 1_000);
    expect(linkSoul((await eve.store.get(souls.mine('conv/c-1')))!.with)).toBe(personSoul('local/', 'adam-m1'));
    expect((await readIndex(eve.store, souls.index('person/adam-m1/ev'))).map((entry) => entry.key)).toContain(receivedId);

    // The signed ack covers the message entry (n 0 and 1: two sends) and clears what Adam owed.
    await until(() => !adam.sync.owed().includes('eve-m1'));
    const sent = (await adam.store.get('local/sync/out/eve-m1'))!;
    expect(sent.n).toBe(1);
    const ack = JSON.parse(String((await adam.store.get(souls.index('ack/eve-m1')))!['1']));
    expect(ack.n).toBe(1);
    expect(ack.hash).toBe(sent.hash);
    expect(await portableEcdsaVerify(ack.sig, canonicalJson({ n: ack.n, hash: ack.hash, when: ack.when }), keys.get('eve-m1')!.pub)).toBe(true);
    expect((await adam.sync.status('eve-m1')).lastAck?.n).toBe(1);
  });

  it('reads chained messages in order, and a repeated delivery writes one event', async () => {
    const [adam, eve] = [await device('adam-m2'), await device('eve-m2')];
    await Promise.all([adam.sync.open('eve-m2'), eve.sync.open('adam-m2')]);

    const first = await adam.sync.sendMessage('eve-m2', 'c-2', 'one');
    const second = await adam.sync.sendMessage('eve-m2', 'c-2', 'two', first.eventId);

    // The sender's second event chains to the first through `re`.
    expect(linkSoul((await adam.store.get(souls.event(second.eventId)))!.re)).toBe(souls.event(first.eventId));

    await until(async () => (await convEntries(eve, 'c-2')).length === 2);
    // Newest first from the bucketed index; the receiver's own ids order by its clock.
    const entries = await convEntries(eve, 'c-2');
    const texts = await Promise.all(entries.map((entry) => eve.store.get(entry.target).then((e: any) => e.text)));
    expect(texts).toEqual(['two', 'one']);
    // Each received event names the sender's event it came from.
    expect(linkSoul((await eve.store.get(entries[0]!.target))!.re)).toBe(souls.event(second.eventId));
    expect(linkSoul((await eve.store.get(entries[1]!.target))!.re)).toBe(souls.event(first.eventId));

    // A repeated delivery (the in-state reset, the whole log re-read) writes no second event.
    await eve.store.put('local/sync/in/adam-m2', { next: 0, hash: '' });
    await eve.sync.catchUp('adam-m2');
    await until(async () => Number((await eve.store.get('local/sync/in/adam-m2'))?.next) === 2);
    expect((await convEntries(eve, 'c-2')).length).toBe(2);
  });

  it('rebuildIndexes puts ix/conv, ix/convs, ix/person and the dedupe marker back after the index is wiped', async () => {
    const [adam, eve] = [await device('adam-m3'), await device('eve-m3')];
    await Promise.all([adam.sync.open('eve-m3'), eve.sync.open('adam-m3')]);
    await adam.sync.sendMessage('eve-m3', 'c-3', 'rebuild me');
    await until(async () => (await convEntries(eve, 'c-3')).length === 1);
    const before = await convEntries(eve, 'c-3');

    // Wipe everything the message write put under ix/.
    const listSoul = souls.index('conv/c-3');
    const directory = (await eve.store.get(listSoul))!;
    for (const value of Object.values(directory)) {
      const bucketSoul = linkSoul(value);
      const node = bucketSoul ? await eve.store.get(bucketSoul) : null;
      if (bucketSoul && node) await eve.store.put(bucketSoul, Object.fromEntries(Object.keys(node).map((key) => [key, null])));
    }
    await eve.store.put(listSoul, Object.fromEntries(Object.keys(directory).map((key) => [key, null])));
    await eve.store.put(souls.index('convs'), { 'c-3': null });
    const seenSoul = souls.index('conv-seen/c-3');
    const seen = (await eve.store.get(seenSoul))!;
    await eve.store.put(seenSoul, Object.fromEntries(Object.keys(seen).map((key) => [key, null])));
    const personListSoul = souls.index('person/adam-m3/ev');
    const personDirectory = (await eve.store.get(personListSoul))!;
    for (const value of Object.values(personDirectory)) {
      const bucketSoul = linkSoul(value);
      const node = bucketSoul ? await eve.store.get(bucketSoul) : null;
      if (bucketSoul && node) await eve.store.put(bucketSoul, Object.fromEntries(Object.keys(node).map((key) => [key, null])));
    }
    await eve.store.put(personListSoul, Object.fromEntries(Object.keys(personDirectory).map((key) => [key, null])));
    expect(await convEntries(eve, 'c-3')).toEqual([]);
    expect(await readIndex(eve.store, personListSoul)).toEqual([]);

    await rebuildIndexes(eve.store, {});
    expect((await convEntries(eve, 'c-3')).map((entry) => entry.key)).toEqual(before.map((entry) => entry.key));
    expect((await eve.store.get(souls.index('convs')))!['c-3']).toBeDefined();
    const restored = (await eve.store.get(seenSoul))!;
    expect(Object.values(restored).some((value) => linkSoul(value) === souls.event(before[0]!.key))).toBe(true);
    expect((await readIndex(eve.store, personListSoul)).map((entry) => entry.key)).toEqual(before.map((entry) => entry.key));
  });

  it('a message event trims like any other event and the chain still verifies', async () => {
    const [adam, eve] = [await device('adam-m4'), await device('eve-m4')];
    await Promise.all([adam.sync.open('eve-m4'), eve.sync.open('adam-m4')]);
    await adam.sync.sendMessage('eve-m4', 'c-4', 'trim me');
    await until(async () => (await convEntries(eve, 'c-4')).length === 1);
    const eventId = (await convEntries(eve, 'c-4'))[0]!.key;
    // Eve never appended a log entry, so no unacknowledged log body keeps her message event.
    expect(await eve.store.get('local/sync/owed')).toBeNull();

    // Past the keep window the message event trims like any other event (checkpoint first).
    const DAY = 86_400_000;
    const result = await trimHistory(eve.store, souls, eve.chain, {
      usage: async () => 100, limitBytes: 100, now: () => Date.now() + 40 * DAY,
    });
    expect(result.events).toBe(1);
    expect(result.checkpoint).toBeDefined();
    const trimmed = await eve.store.get(souls.event(eventId));
    expect(trimmed?.text ?? null).toBeNull(); // every field nulled (Gun has no delete)

    // The chain verifies checkpoint-scoped over what remains (the head rests on the checkpoint).
    const loaded: Array<{ id: string; event: any }> = [];
    for (const entry of await readIndex(eve.store, souls.index('day'))) {
      const event = await eve.store.get(entry.target);
      if (event) loaded.push({ id: entry.key, event });
    }
    const chain = await verifyChain(eve.store, souls, { verify: portableEcdsaVerify }, { pub: eve.pair.pub, deviceId: await eve.ids.deviceId() }, async () => loaded);
    expect(chain.ok).toBe(true);
  });

  it('a message naming someone else\'s conversation is dropped, never merged', async () => {
    const [adam, eve] = [await device('adam-m6'), await device('eve-m6')];
    void pump();
    await Promise.all([adam.sync.open('eve-m6'), eve.sync.open('adam-m6')]);

    // Eve already has a conversation 'shared-id' — with MALLORY, not Adam.
    await eve.store.put(souls.mine('conv/shared-id'), {
      with: { '#': personSoul('local/', 'mallory') }, startedAt: Date.now(),
    });
    await adam.sync.sendMessage('eve-m6', 'shared-id', 'inject me into their chat');
    // The entry is acked (the pipe keeps flowing) but Eve never writes an event for it.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await convEntries(eve, 'shared-id')).toEqual([]);
    // Her conversation still belongs to Mallory.
    expect(linkSoul((await eve.store.get(souls.mine('conv/shared-id')))!.with)).toBe(personSoul('local/', 'mallory'));
  });

  it('rejects out-of-bounds messages on send', async () => {
    const adam = await device('adam-m7');
    void pump();
    await expect(adam.sync.sendMessage('eve-m7', 'c', 'x'.repeat(4001))).rejects.toThrow('invalid message');
    await expect(adam.sync.sendMessage('eve-m7', 'has/slash', 'hi')).rejects.toThrow('invalid message');
    await expect(adam.sync.sendMessage('eve-m7', '', 'hi')).rejects.toThrow('invalid message');
  });

  it('the graph.sendMessage host request sends a message', async () => {
    const hostDevice = async (userId: string) => {
      const pair = (await (SEA as any).pair()) as SeaPair;
      keys.set(userId, { pub: pair.pub, epub: pair.epub });
      const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
      gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
      const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
      const graph = createDeviceGraph(store, { randomBytes: (n) => new Uint8Array(randomBytes(n)) });
      const host = createGraphHost({ gun, store, graph, crypto });
      await host.handle({ name: 'graph.identity', userId, pair });
      const d = { userId, pair, gun, store, graph, host, sync: host.sync()! };
      devices.push(d);
      return d;
    };
    const [adam, eve] = [await hostDevice('adam-m5'), await hostDevice('eve-m5')];
    await Promise.all([
      adam.host.handle({ name: 'graph.open', peerUserId: 'eve-m5', ...keys.get('eve-m5')! }),
      eve.host.handle({ name: 'graph.open', peerUserId: 'adam-m5', ...keys.get('adam-m5')! }),
    ]);
    const result = await adam.host.handle({ name: 'graph.sendMessage', peerUserId: 'eve-m5', conv: 'c-5', text: 'hi via host' });
    expect(typeof (result as { eventId: string }).eventId).toBe('string');
    const sentHistory = await adam.host.handle({ name: 'graph.personHistory', userId: 'eve-m5', limit: 1 }) as Array<Record<string, unknown>>;
    expect(sentHistory).toEqual([expect.objectContaining({
      eventId: (result as { eventId: string }).eventId,
      kind: 'message',
      withUserId: 'eve-m5',
      conversationId: 'c-5',
      text: 'hi via host',
    })]);
    const sentMessages = await adam.host.handle({ name: 'graph.conversationMessages', conversationId: 'c-5', limit: 1 }) as Array<Record<string, unknown>>;
    expect(sentMessages).toEqual([expect.objectContaining({
      eventId: (result as { eventId: string }).eventId,
      direction: 'sent',
      otherUserId: 'eve-m5',
      text: 'hi via host',
    })]);
    await until(async () => (await convEntries(eve, 'c-5')).length === 1);
    const received = (await eve.store.get(souls.event((await convEntries(eve, 'c-5'))[0]!.key)))!;
    expect(received.text).toBe('hi via host');
    expect(linkSoul(received.with)).toBe(personSoul('local/', 'adam-m5'));
    const receivedHistory = await eve.host.handle({ name: 'graph.personHistory', userId: 'adam-m5' }) as Array<Record<string, unknown>>;
    expect(receivedHistory).toEqual([expect.objectContaining({
      kind: 'message',
      withUserId: 'adam-m5',
      conversationId: 'c-5',
      text: 'hi via host',
      reEventId: (result as { eventId: string }).eventId,
    })]);
    const receivedMessages = await eve.host.handle({ name: 'graph.conversationMessages', conversationId: 'c-5' }) as Array<Record<string, unknown>>;
    expect(receivedMessages).toEqual([expect.objectContaining({
      direction: 'received',
      otherUserId: 'adam-m5',
      text: 'hi via host',
      reEventId: (result as { eventId: string }).eventId,
    })]);

    // The app's existing transport can be mirrored without sending a second copy. A replay of
    // the whole subscription batch resolves to the same immutable event through sourceMessageId.
    const imported = await adam.host.handle({
      name: 'graph.recordMessages',
      conversationId: 'legacy-c-5',
      otherUserId: 'eve-m5',
      messages: [{
        sourceMessageId: 'legacy-msg-1',
        senderId: 'adam-m5',
        text: 'mirrored from transport',
        when: Date.now(),
        talkId: 'thread-5',
        channel: 'mutual',
      }],
    }) as { recorded: number; eventIds: Record<string, string> };
    expect(imported.recorded).toBe(1);
    const replay = await adam.host.handle({
      name: 'graph.recordMessages',
      conversationId: 'legacy-c-5',
      otherUserId: 'eve-m5',
      messages: [{
        sourceMessageId: 'legacy-msg-1',
        senderId: 'adam-m5',
        text: 'mirrored from transport',
        when: Date.now(),
      }],
    }) as { recorded: number; eventIds: Record<string, string> };
    expect(replay).toEqual({ recorded: 0, eventIds: imported.eventIds });
    expect(await adam.host.handle({ name: 'graph.conversationMessages', conversationId: 'legacy-c-5' })).toEqual([
      expect.objectContaining({
        eventId: imported.eventIds['legacy-msg-1'],
        sourceMessageId: 'legacy-msg-1',
        direction: 'sent',
        otherUserId: 'eve-m5',
        text: 'mirrored from transport',
        talkId: 'thread-5',
        channel: 'mutual',
      }),
    ]);

    const talkId = await adam.graph.talks.create({
      title: 'Coffee', type: 'survey', language: 'en', isAdult: false,
      questions: [{ id: 'q0', text: 'Coffee?', answerSelectionMode: 'single', answers: [{ id: 'a0', text: 'Yes' }] }],
    });
    await adam.sync.offerTalk(talkId, ['eve-m5']);
    await until(async () => !!(await eve.graph.arrivals.read(talkId)));
    expect(await adam.host.handle({ name: 'graph.talkPeople', talkId })).toEqual([
      expect.objectContaining({ userId: 'eve-m5', roles: ['recipient'] }),
    ]);
    expect(await eve.host.handle({ name: 'graph.talkPeople', talkId })).toEqual([
      expect.objectContaining({ userId: 'adam-m5', roles: ['sender'] }),
    ]);
  });

  // 2026-12-22 (1,300 Talks on a C10 and an M10): the Talk is read back for its event; storage too
  // busy to answer sent the event without the Talk, the window skipped it, and it was never listed.
  it('hands out an arrived Talk whole once busy storage answers', async () => {
    const make = async (userId: string) => {
      const pair = (await (SEA as any).pair()) as SeaPair;
      keys.set(userId, { pub: pair.pub, epub: pair.epub });
      const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
      gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
      const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
      const graph = createDeviceGraph(store, { randomBytes: (n) => new Uint8Array(randomBytes(n)) });
      const host = createGraphHost({ gun, store, graph, crypto, busyRetryMs: [20, 20, 20] });
      await host.handle({ name: 'graph.identity', userId, pair });
      devices.push({ userId, pair, gun, store, graph, host, sync: host.sync()! });
      return { graph, host, sync: host.sync()! };
    };
    const [adam, eve] = [await make('adam-m8'), await make('eve-m8')];
    void pump();
    await Promise.all([
      adam.host.handle({ name: 'graph.open', peerUserId: 'eve-m8', ...keys.get('eve-m8')! }),
      eve.host.handle({ name: 'graph.open', peerUserId: 'adam-m8', ...keys.get('adam-m8')! }),
    ]);
    const read = eve.graph.arrivals.read.bind(eve.graph.arrivals);
    let fails = 2;
    jest.spyOn(eve.graph.arrivals, 'read').mockImplementation(async (...args) => {
      if (fails > 0) { fails -= 1; throw new Error('storage did not answer'); }
      return read(...args);
    });
    const talkId = await adam.graph.talks.create({
      title: 'Coffee', type: 'survey', language: 'en', isAdult: false,
      questions: [{ id: 'q0', text: 'Coffee?', answerSelectionMode: 'single', answers: [{ id: 'a0', text: 'Yes' }] }],
    });
    await adam.sync.offerTalk(talkId, ['eve-m8']);
    const talkEvents: any[] = [];
    await until(async () => {
      // This pull also takes frames meant for adam: passed on, as the page does.
      const pulled = await eve.host.handle({ name: 'graph.pull', waitMs: 0 }) as any;
      for (const { to, raw } of pulled.out) devices.find((d) => d.userId === to)?.sync.hear('eve-m8', raw);
      talkEvents.push(...pulled.events.filter((e: any) => e.type === 'talk'));
      return talkEvents.length > 0;
    });
    expect(talkEvents[0]).toMatchObject({ talkId, from: 'adam-m8', talk: { title: 'Coffee' } });
  });

  // 2026-11-30 (phone-path/26): a DM's "still to deliver" record is stored with the message, kept
  // until delivery is done, and never sent to the hub.
  it('keeps the DM outbox record with the message until it is marked done', async () => {
    const userId = 'adam-ob';
    const pair = (await (SEA as any).pair()) as SeaPair;
    keys.set(userId, { pub: pair.pub, epub: pair.epub });
    const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
    const toHub: string[] = [];
    gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: (raw: unknown) => { toHub.push(String(raw)); } } };
    const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
    const graph = createDeviceGraph(store, { randomBytes: (n) => new Uint8Array(randomBytes(n)) });
    const host = createGraphHost({ gun, store, graph, crypto });
    await host.handle({ name: 'graph.identity', userId, pair });
    devices.push({ userId, pair, gun, store, graph, host, sync: host.sync()! } as any);

    const wire = { id: 'msg-ob-1', senderId: userId, text: 'SEA{"ct":"x"}', timestamp: new Date().toISOString() };
    const outbox = {
      v: 1 as const, conversationId: 'c-ob', otherUserId: 'eve-ob', senderId: userId, text: 'see you at 5',
      channel: 'public', wireJson: JSON.stringify(wire), createdAt: Date.now(),
    };
    await host.handle({
      name: 'graph.recordMessages', conversationId: 'c-ob', otherUserId: 'eve-ob',
      messages: [{ sourceMessageId: wire.id, senderId: userId, text: 'see you at 5', when: Date.now(), outbox }],
    });

    expect(await host.handle({ name: 'graph.dmOutbox' })).toEqual([{ ...outbox, messageId: wire.id }]);
    // The record is not part of the message event.
    const [event] = await host.handle({ name: 'graph.conversationMessages', conversationId: 'c-ob' }) as Array<Record<string, unknown>>;
    expect(event).toEqual(expect.objectContaining({ sourceMessageId: wire.id, text: 'see you at 5' }));
    expect(JSON.stringify(event)).not.toContain('wireJson');

    expect(await host.handle({ name: 'graph.dmOutboxDone', messageIds: [wire.id] })).toEqual({ removed: 1 });
    expect(await host.handle({ name: 'graph.dmOutbox' })).toEqual([]);
    expect(toHub.join('\n')).not.toContain('dm-outbox');
  });
});
