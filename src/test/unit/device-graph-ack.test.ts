/** @jest-environment node */

// Signed acknowledgements and linked exchange sides (REQ-GRAPH-43/44/45, OPEN-108 slice 4): the
// offer's arrival event names the sender's log entry, the answer names it back (`reEntry`), the
// receiver's head carries a signed `ack` that commits to the entry it applied, the sender keeps
// the verified acknowledgement and its clock skew, and a legacy or tampered head clears nothing
// it should not.

import { readOfferCoverage } from '../../core/device-graph/sync/offer-coverage';
import { gunFixture } from '../support/gun-fixture';
import { randomBytes } from 'crypto';
import Gun from 'gun';
import SEA from 'gun/sea';
import { installSharingPolicy } from '../../core/sharing-policy';
import { createAnswerGraph } from '../../core/device-graph/answers';
import { createArrivalGraph } from '../../core/device-graph/arrivals';
import { createEventIdSource } from '../../core/device-graph/event-id';
import { gunNodeStore } from '../../core/device-graph/node-store';
import { createTalkGraph } from '../../core/device-graph/talk-events';
import { canonicalJson } from '../../core/device-graph/keys';
import { graphSouls } from '../../core/device-graph/talk-structure';
import { createGraphSync, type GraphCrypto, type SeaPair } from '../../core/device-graph/sync/graph-sync';
import { graphWireSouls, pairTagOf } from '../../core/device-graph/sync/wire-names';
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

const tennis = () => ({
  title: 'Tennis partner', type: 'flow', language: 'en', isAdult: false,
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

const souls = graphSouls('local/');
const HUB = 'https://hub.example/gun';
const keys = new Map<string, { pub: string; epub: string }>();
const devices: any[] = [];

async function device(userId: string, options: { now?: () => number } = {}) {
  const pair = (await (SEA as any).pair()) as SeaPair;
  keys.set(userId, { pub: pair.pub, epub: pair.epub });
  const gun = gunFixture(Gun, { peers: [], sharingRelayPeers: [HUB], localStorage: false, radisk: false, memoryStore: true, axe: false, multicast: false });
  gun._.opt.peers[HUB] = { id: HUB, url: HUB, wire: { send: () => undefined } };
  const store = gunNodeStore(gun, { missWaitMs: 60, readWaitMs: 10 });
  let saved: { deviceId?: string; counter?: number } = {};
  const ids = createEventIdSource({ state: { load: async () => saved, save: async (s: { deviceId: string; counter: number }) => { saved = { ...s }; } }, randomBytes: (n) => new Uint8Array(randomBytes(n)) });
  const graph = { talks: createTalkGraph(store, ids), arrivals: createArrivalGraph(store, ids), answers: createAnswerGraph(store, ids) };
  const sync = createGraphSync({
    gun, store, me: { userId, pair }, crypto, graph, remoteReadMs: 150,
    peerKeys: async (id) => keys.get(id),
    ...(options.now ? { now: options.now } : {}),
  });
  await sync.start();
  const d = { userId, pair, gun, store, graph, sync };
  devices.push(d);
  return d;
}

/** `from>to`: how many of their next acknowledgements get lost on the way. */
const lostAcks = new Map<string, number>();

// Moves Gun messages between linked devices, as the page does over a WebRTC data channel.
let pumping = true;
async function pump() {
  while (pumping) {
    for (const from of devices) {
      for (const { to, raw } of await from.sync.pull(0)) {
        const way = `${from.userId}>${to}`;
        const lose = raw.includes('"t":"ack"') ? lostAcks.get(way) ?? 0 : 0;
        if (lose > 0) { lostAcks.set(way, lose - 1); continue; }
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
afterAll(() => { pumping = false; for (const d of devices) d.gun.off?.(); });

/** The pair secret and tag as the pair itself computes them (the test plays the link). */
async function pairOf(a: any, bUserId: string) {
  const secret = (await (SEA as any).secret(keys.get(bUserId)!.epub, a.pair)) as string;
  return { secret, pairTag: pairTagOf(secret) };
}

/** Decrypt one log entry from a device's log block for a pair. */
async function logEntry(d: any, pairTag: string, secret: string, n: number) {
  const block = await d.store.get(graphWireSouls(d.userId).logBlock(pairTag, Math.floor(n / 256)));
  const plain = await (SEA as any).decrypt(block?.[String(n)], secret);
  return typeof plain === 'string' ? JSON.parse(plain) : plain;
}


describe('signed acknowledgements and linked exchange sides', () => {

  it('links the offer to the answer and stores the signed ack; the skew is reported', async () => {
    // Eve's clock runs 5 s ahead, so the ack's `when` is measurably off Adam's entry's.
    const skew = 5_000;
    const [adam, eve] = [await device('adam-a'), await device('eve-a', { now: () => Date.now() + skew })];
    void pump();

    const talkId = await adam.graph.talks.create(tennis());
    await Promise.all([adam.sync.open('eve-a'), eve.sync.open('adam-a')]);
    expect(await adam.sync.offerTalk(talkId, ['eve-a'])).toBe(1);
    await until(async () => !!(await eve.graph.arrivals.read(talkId)));

    // (a) The arrival event names Adam's log entry that carried the offer.
    const sent = (await adam.store.get('local/sync/out/eve-a'))!;
    const { pairTag } = await pairOf(adam, 'eve-a');
    const offerEntry = await logEntry(adam, pairTag, (await pairOf(adam, 'eve-a')).secret, 0);
    expect(sent.n).toBe(0);
    const received = (await eve.graph.arrivals.read(talkId))!;
    const arrival = (await eve.store.get(souls.event(received.latestArrival)))!;
    expect(arrival.entryN).toBe(0);
    expect(arrival.entryHash).toBe(sent.hash);
    expect(arrival.entryWhen).toBe(offerEntry.when);

    // (b) The answer names the offer entry back: in Eve's log body and on Adam's stored event.
    const answerId = await eve.graph.answers.answer({ talkId, structure: received, withUser: 'adam-a', mode: 'manual',
      steps: [{ questionId: 'q_0', answerIds: ['a_0_0'] }, { questionId: 'q_1', answerIds: ['a_1_0'] }] });
    await eve.sync.sendAnswer(answerId);
    await until(async () => (await adam.graph.answers.theirs(talkId))['eve-a'] === answerId);
    const evePair = await pairOf(eve, 'adam-a');
    const answerEntry = await logEntry(eve, evePair.pairTag, evePair.secret, 0);
    expect(answerEntry.body.answer.reEntry).toEqual({ n: 0, hash: sent.hash });
    const storedAnswer = (await adam.store.get(souls.event(answerId)))!;
    expect(storedAnswer.reEntryN).toBe(0);
    expect(storedAnswer.reEntryHash).toBe(sent.hash);
    expect(await adam.graph.answers.answeredVersion(answerId)).toBe(talkId);

    // (c)+(d) The signed ack clears what Adam owed Eve and is stored, verifiable, on his side.
    await until(() => !adam.sync.owed().includes('eve-a'));
    const ackNode = (await adam.store.get(souls.index('ack/eve-a')))!;
    const ack = JSON.parse(String(ackNode['0']));
    expect(ack.n).toBe(0);
    expect(ack.hash).toBe(sent.hash);
    expect(typeof ack.when).toBe('number');
    expect(await portableEcdsaVerify(ack.sig, canonicalJson({ n: ack.n, hash: ack.hash, when: ack.when }), keys.get('eve-a')!.pub)).toBe(true);

    expect(await readOfferCoverage(adam.store, 'local/', talkId, talkId, []))
      .toEqual({ versionId: talkId, offered: 1, confirmed: ['eve-a'] });
    expect(await readOfferCoverage(adam.store, 'local/', talkId, talkId, ['eve-a']))
      .toEqual({ versionId: talkId, offered: 0, confirmed: [] });

    // (g) The status reports the ack with the clock skew (Eve is ~5 s ahead of Adam).
    const status = await adam.sync.status('eve-a');
    expect(status.lastAck?.n).toBe(0);
    expect(status.lastAck?.when).toBe(ack.when);
    expect(status.lastAck!.skewMs).toBeGreaterThan(skew - 2_000);
    expect(status.lastAck!.skewMs).toBeLessThan(skew + 2_000);
  });

  it('keeps an answer tied to its original offer when an edit arrives while the answer waits', async () => {
    const [author, responder] = [await device('author-edit'), await device('responder-edit')];
    void pump();
    await Promise.all([author.sync.open('responder-edit'), responder.sync.open('author-edit')]);
    const talkId = await author.graph.talks.create(tennis());
    await author.sync.offerTalk(talkId, ['responder-edit']);
    await until(async () => !!(await responder.graph.arrivals.read(talkId)));
    const original = (await responder.graph.arrivals.read(talkId))!;
    const answerId = await responder.graph.answers.answer({
      talkId, structure: original, withUser: 'author-edit', mode: 'manual', re: original.latestArrival,
      steps: [{ questionId: 'q_0', answerIds: ['a_0_0'] }, { questionId: 'q_1', answerIds: ['a_1_0'] }],
    });

    const edited = await author.graph.talks.edit(talkId, { ...tennis(), title: 'Updated tennis' });
    await author.sync.offerTalk(talkId, ['responder-edit']);
    await until(async () => (await responder.graph.arrivals.read(talkId))?.versionId === edited);
    await responder.sync.sendAnswer(answerId);
    await until(async () => (await author.graph.answers.theirs(talkId))['responder-edit'] === answerId);
    expect(await author.graph.answers.answeredVersion(answerId)).toBe(talkId);
    expect((await author.store.get(souls.event(answerId)))?.reEntryN).toBe(0);
  });

  /** Lee's link frame to Kim, as Lee's device would send it. */
  const ackFrame = (pairTag: string, ack: Record<string, unknown>) => JSON.stringify({ gx: 1, p: pairTag, t: 'ack', ...ack });

  it('an acknowledgement without a signature clears nothing (only signed ones count)', async () => {
    const [ann] = [await device('ann-b')];
    await device('ben-b');
    const talkId = await ann.graph.talks.create(tennis());
    expect(await ann.sync.offerTalk(talkId, ['ben-b'])).toBe(1);
    const { pairTag } = await pairOf(ann, 'ben-b');
    await ann.sync.open('ben-b');
    const sent = (await ann.store.get('local/sync/out/ben-b'))!;
    ann.sync.hear('ben-b', ackFrame(pairTag, { n: 0, hash: sent.hash, when: Date.now() }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(ann.sync.owed()).toContain('ben-b');
    expect(await ann.store.get(souls.index('ack/ben-b'))).toBeNull();
  });

  it('a tampered ack clears nothing and is not stored', async () => {
    const [kim] = [await device('kim-c')];
    const lee = await device('lee-c');
    const talkId = await kim.graph.talks.create(tennis());
    expect(await kim.sync.offerTalk(talkId, ['lee-c'])).toBe(1);
    const { pairTag } = await pairOf(kim, 'lee-c');
    await kim.sync.open('lee-c');

    // Wrong hash: the signature is genuine but the ack commits to no entry of Kim's log.
    const wrongHash = { n: 0, hash: '0'.repeat(64), when: Date.now() };
    kim.sync.hear('lee-c', ackFrame(pairTag, { ...wrongHash, sig: await crypto.sign(canonicalJson(wrongHash), lee.pair.priv) }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(kim.sync.owed()).toContain('lee-c');
    expect(await kim.store.get(souls.index('ack/lee-c'))).toBeNull();

    // Bad signature: the real hash, but signed by someone else (Kim herself, not Lee).
    const sent = (await kim.store.get('local/sync/out/lee-c'))!;
    const badSig = { n: 0, hash: sent.hash, when: Date.now() };
    kim.sync.hear('lee-c', ackFrame(pairTag, { ...badSig, sig: await crypto.sign(canonicalJson(badSig), kim.pair.priv) }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(kim.sync.owed()).toContain('lee-c');
    expect(await kim.store.get(souls.index('ack/lee-c'))).toBeNull();

    // The genuine ack clears it.
    const good = { n: 0, hash: sent.hash, when: Date.now() };
    kim.sync.hear('lee-c', ackFrame(pairTag, { ...good, sig: await crypto.sign(canonicalJson(good), lee.pair.priv) }));
    await until(() => !kim.sync.owed().includes('lee-c'));
  });

  it('a lost acknowledgement is sent again when they send the entry again', async () => {
    const [una, vic] = [await device('una-e'), await device('vic-e')];
    void pump();
    await Promise.all([una.sync.open('vic-e'), vic.sync.open('una-e')]);
    lostAcks.set('vic-e>una-e', 1);
    const talkId = await una.graph.talks.create(tennis());
    expect(await una.sync.offerTalk(talkId, ['vic-e'])).toBe(1);
    await until(async () => !!(await vic.graph.arrivals.read(talkId)));
    await until(() => lostAcks.get('vic-e>una-e') === 0);
    expect((await una.sync.status('vic-e')).lastAck).toBeUndefined();
    await until(async () => (await una.sync.status('vic-e')).lastAck?.n === 0, 10_000);
    expect(una.sync.owed()).not.toContain('vic-e');
    // Applied once, however often the entry came.
    expect((await vic.sync.status('una-e')).appliedUpTo).toBe(0);
  });

  it('an acknowledgement that came while storage was too busy to check it counts in the end', async () => {
    const [wes, xia] = [await device('wes-e'), await device('xia-e')];
    void pump();
    const { pairTag } = await pairOf(wes, 'xia-e');
    const block = graphWireSouls('wes-e').logBlock(pairTag, 0);
    const read = wes.store.get;
    let busy = 1;
    await Promise.all([wes.sync.open('xia-e'), xia.sync.open('wes-e')]);
    const talkId = await wes.graph.talks.create(tennis());
    wes.store.get = async (soul: string) => {
      if (soul === block && busy > 0 && new Error().stack?.includes('checkRead')) { busy -= 1; throw new Error(`storage did not answer for ${soul}`); }
      return read(soul);
    };
    expect(await wes.sync.offerTalk(talkId, ['xia-e'])).toBe(1);
    await until(() => busy === 0);
    await until(async () => (await wes.sync.status('xia-e')).lastAck?.n === 0, 10_000);
  });
});
