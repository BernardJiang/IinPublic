/**
 * OPEN-74 (native-app/39, 2026-10-18): a fresh `reconnect()` failed whenever the other phone had
 * not yet noticed that the old connection was gone — every pair's first reconnect online, and all
 * of them over an offline Wi-Fi Direct group, where the relay-only path carries no close notice.
 * The answering side applied the new offer to its old, still-"connected" RTCPeerConnection, which
 * refuses an offer from a new DTLS identity, so the offer was never answered. And a phone that only
 * answers offers had no way to get a fresh one after rebuilding its own side.
 *
 * A fake RTCPeerConnection that refuses an offer from a different peer connection (as Chrome does)
 * drives the session's signaling directly.
 */
import SEA from 'gun/sea';
import { getOrCreateP2PSession, getP2PSession, P2PConversationSession } from '../../web/services/p2p-webrtc-session';
import type { SeaSigningPair } from '../../shared/p2p-runtime';

/* eslint-disable @typescript-eslint/no-explicit-any */
class FakeChannel {
  readyState: 'connecting' | 'open' | 'closed' = 'connecting';
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(): void {}
  close(): void { this.readyState = 'closed'; }
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  static nextId = 0;
  readonly id = ++FakePeerConnection.nextId;
  signalingState: RTCSignalingState = 'stable';
  connectionState = 'new';
  iceConnectionState = 'new';
  closed = false;
  /** The remote connection this one is bound to after its first offer/answer. */
  boundTo: string | null = null;
  onicecandidate: unknown = null;
  onconnectionstatechange: unknown = null;
  oniceconnectionstatechange: unknown = null;
  ondatachannel: unknown = null;
  constructor() { FakePeerConnection.instances.push(this); }
  createDataChannel(): FakeChannel { return new FakeChannel(); }
  async createOffer() { return { type: 'offer', sdp: `pc-${this.id}` }; }
  async createAnswer() { return { type: 'answer', sdp: `pc-${this.id}` }; }
  async setLocalDescription(description: { type: string }) {
    this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(description: { type: string; sdp: string }) {
    if (this.closed) throw new Error('InvalidStateError: closed');
    // A connection keeps its DTLS identity: an offer from another connection is refused.
    if (this.boundTo && this.boundTo !== description.sdp) throw new Error('InvalidModificationError: DTLS fingerprint changed');
    this.boundTo = description.sdp;
    this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
  }
  readonly candidates: string[] = [];
  async addIceCandidate(candidate: { candidate: string }) {
    if (!this.boundTo) throw new Error('InvalidStateError: The remote description was null');
    this.candidates.push(candidate.candidate);
  }
  close() { this.closed = true; }
}

type Posted = { kind: string; payload: any };
const created: P2PConversationSession[] = [];

function harness(pair: SeaSigningPair, otherPub: string, isInitiator: boolean) {
  const session = new P2PConversationSession({
    apiBase: 'http://127.0.0.1:1',
    conversationId: 'mesh:fresh-offer-test',
    gun: undefined,
    localUserId: isInitiator ? 'alice' : 'bob',
    localPub: pair.pub,
    localPair: pair,
    otherUserId: isInitiator ? 'bob' : 'alice',
    otherPub,
    isInitiator,
  } as any);
  const posted: Posted[] = [];
  (session as any).signaling = {
    post: async (_conversationId: string, body: { kind: string; signalCiphertext: string }) => {
      posted.push({ kind: body.kind, payload: JSON.parse(body.signalCiphertext.slice(3)) });
    },
    startPolling: () => () => undefined,
  };
  session.setIceConfigOverride({ iceServers: [] });
  created.push(session);
  const signal = (payload: unknown, sentAt?: number) => (session as any).handleRemoteSignal(payload, sentAt);
  return { session, posted, signal };
}

async function settle(rounds = 30): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** Pumps until `done` holds (signing is real SEA crypto: a loaded host needs more than 30 rounds). */
async function settleUntil(done: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!done() && Date.now() < deadline) await settle(5);
}

describe('P2P session: a fresh offer from a rebuilt connection (OPEN-74)', () => {
  let alicePair: SeaSigningPair;
  let bobPair: SeaSigningPair;
  const realPeerConnection = (globalThis as any).RTCPeerConnection;
  const realDescription = (globalThis as any).RTCSessionDescription;
  const realCandidate = (globalThis as any).RTCIceCandidate;

  beforeAll(async () => {
    alicePair = await SEA.pair() as SeaSigningPair;
    bobPair = await SEA.pair() as SeaSigningPair;
    (globalThis as any).RTCPeerConnection = FakePeerConnection;
    (globalThis as any).RTCSessionDescription = class { constructor(init: object) { Object.assign(this, init); } };
    (globalThis as any).RTCIceCandidate = class { constructor(init: object) { Object.assign(this, init); } };
  });

  afterAll(() => {
    (globalThis as any).RTCPeerConnection = realPeerConnection;
    (globalThis as any).RTCSessionDescription = realDescription;
    (globalThis as any).RTCIceCandidate = realCandidate;
  });

  beforeEach(() => { FakePeerConnection.instances = []; });
  afterEach(() => { for (const session of created.splice(0)) session.dispose(); });

  it('answers a new offer on a fresh connection while the old one still looks connected', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    void bob.session.ensureConnected(1_000).catch(() => undefined);
    await settle();
    await bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-1' }, offerId: 'offer-1' });
    expect(bob.posted.filter((post) => post.kind === 'answer').map((post) => post.payload.offerId)).toEqual(['offer-1']);
    const first = FakePeerConnection.instances.at(-1)!;

    // Alice rebuilt her connection; Bob's old one has heard nothing of it.
    await bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-2' }, offerId: 'offer-2' });
    await settle();
    expect(bob.posted.filter((post) => post.kind === 'answer').map((post) => post.payload.offerId)).toEqual(['offer-1', 'offer-2']);
    expect(first.closed).toBe(true);
    expect(FakePeerConnection.instances.at(-1)!.boundTo).toBe('alice-pc-2');

    // The same offer delivered again (a replay) is not answered twice.
    await bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-2' }, offerId: 'offer-2' });
    expect(bob.posted.filter((post) => post.kind === 'answer')).toHaveLength(2);
  });

  it('the answering side asks for a fresh offer when it rebuilds, and the offering side makes one', async () => {
    const alice = harness(alicePair, bobPair.pub, true);
    void alice.session.ensureConnected(1_000).catch(() => undefined);
    await settleUntil(() => alice.posted.some((post) => post.kind === 'offer'));
    const offers = () => alice.posted.filter((post) => post.kind === 'offer');
    expect(offers()).toHaveLength(1);

    const bob = harness(bobPair, alicePair.pub, false);
    void bob.session.ensureConnected(1_000).catch(() => undefined);
    await settle();
    await bob.signal(offers()[0].payload);
    void bob.session.reconnect(1_000).catch(() => undefined);
    await settleUntil(() => bob.posted.some((post) => post.payload.type === 'restart'));
    const restart = bob.posted.find((post) => post.payload.type === 'restart');
    expect(restart?.kind).toBe('connection-state');
    expect(restart?.payload.seen).toBe(offers()[0].payload.offerId);
    await alice.signal(restart!.payload);
    await settleUntil(() => alice.posted.filter((post) => post.kind === 'offer').length >= 2);
    expect(alice.posted.filter((post) => post.kind === 'offer')).toHaveLength(2);
    // Acted on once, even if the queue delivers it again.
    await alice.signal(restart!.payload);
    await settle();
    expect(alice.posted.filter((post) => post.kind === 'offer')).toHaveLength(2);
    // A stale request (a replay long after) is ignored.
    await alice.signal({ ...restart!.payload, requestId: 'old', at: Date.now() - 60_000 });
    await settle();
    expect(alice.posted.filter((post) => post.kind === 'offer')).toHaveLength(2);
  });

  // BUG-2, 2026-12-24: an offer goes out before its addresses are known, and each signal is verified
  // on its own, so an address can arrive first. It was dropped, and the link lost its relay address.
  it('an address that overtakes its offer or answer is used once that is applied', async () => {
    const ice = (candidate: string, offerId: string) => ({ type: 'ice', candidate: { candidate }, offerId });
    const bob = harness(bobPair, alicePair.pub, false);
    void bob.session.ensureConnected(1_000).catch(() => undefined);
    await settle();
    await bob.signal(ice('one', 'offer-1'));
    await bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-1' }, offerId: 'offer-1' });
    expect(FakePeerConnection.instances.at(-1)!.candidates).toEqual(['one']);
    // Alice rebuilt: an address of the new offer comes while Bob still has the old connection.
    await bob.signal(ice('two', 'offer-2'));
    await bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-2' }, offerId: 'offer-2' });
    await bob.signal(ice('late, of the retired offer', 'offer-1'));
    await bob.signal(ice('three', 'offer-2'));
    expect(FakePeerConnection.instances.at(-1)!.boundTo).toBe('alice-pc-2');
    expect(FakePeerConnection.instances.at(-1)!.candidates).toEqual(['two', 'three']);

    const alice = harness(alicePair, bobPair.pub, true);
    void alice.session.ensureConnected(1_000).catch(() => undefined);
    await settleUntil(() => alice.posted.length > 0);
    const offerId = alice.posted[0].payload.offerId;
    await alice.signal(ice('of bob', offerId));
    await alice.signal({ type: 'answer', sdp: { type: 'answer', sdp: 'bob-pc' }, offerId });
    expect(FakePeerConnection.instances.at(-1)!.candidates).toEqual(['of bob']);
  });

  // BUG-2 and BUG-4, 2026-12-24: over a slow hub the request came after the link was up. Alice tore
  // the link down for it, Bob dialled and asked again, and so on.
  it('a request for a fresh offer that is settled by now changes nothing', async () => {
    const alice = harness(alicePair, bobPair.pub, true);
    const offers = () => alice.posted.filter((post) => post.kind === 'offer');
    void alice.session.ensureConnected(1_000).catch(() => undefined);
    await settleUntil(() => offers().length > 0);
    const first = FakePeerConnection.instances.at(-1)!;
    const offerId = offers()[0].payload.offerId;
    const bobStarted = Date.now() - 3_000;
    const ask = (requestId: string, at: number, seen?: string | null) => ({ type: 'restart', requestId, at, ...(seen !== undefined ? { seen } : {}) });

    // Bob has not seen the offer that just went out: it is on its way to him.
    await alice.signal(ask('unseen', bobStarted, null));
    await alice.signal(ask('unseen-older-offer', bobStarted, 'offer-before'));
    // Bob answered it after he asked (both by his clock).
    await alice.signal({ type: 'answer', sdp: { type: 'answer', sdp: 'bob-pc' }, offerId }, bobStarted + 1_000);
    await alice.signal(ask('late', bobStarted));
    await settle();
    expect(first.closed).toBe(false);
    expect(offers()).toHaveLength(1);

    // He asks after his answer: his side really is new.
    await alice.signal(ask('rebuilt', bobStarted + 2_000, offerId));
    await settleUntil(() => offers().length >= 2);
    expect(first.closed).toBe(true);
    expect(offers()).toHaveLength(2);
    // An older app does not say what it saw: it gets its fresh offer as before.
    await alice.signal(ask('older-app', Date.now()));
    await settleUntil(() => offers().length >= 3);
    expect(offers()).toHaveLength(3);
  });

  // BUG-46, 2026-12-29: Bob's app restarted and answered the offer it found. Alice's connection had taken
  // his earlier answer; nobody dialled again until the next message.
  describe('an answer from the other app\'s new start', () => {
    const linked = async () => {
      const alice = harness(alicePair, bobPair.pub, true);
      const offers = () => alice.posted.filter((post) => post.kind === 'offer');
      void alice.session.ensureConnected(1_000).catch(() => undefined);
      await settleUntil(() => offers().length > 0);
      const at = Date.now();
      const answer = (sdp: string, sentAt: number) => alice.signal({ type: 'answer', sdp: { type: 'answer', sdp }, offerId: offers()[0].payload.offerId }, sentAt);
      await answer('bob-pc', at - 1_000);
      const state = (next: string) => (alice.session as any).setState(next);
      state('connected');
      return { alice, offers, answer, state, at, pc: FakePeerConnection.instances.at(-1)! };
    };

    it('is dialled at once when the link is known to be gone', async () => {
      const { offers, answer, state, at, pc } = await linked();
      state('failed');
      await answer('bob-pc', at - 1_000); // the queue delivers the taken one again
      await answer('older', at - 2_000);
      await settle();
      expect(offers()).toHaveLength(1);
      await answer('bob-pc-after-restart', at);
      await settleUntil(() => offers().length > 1);
      expect(offers()).toHaveLength(2);
      expect(pc.closed).toBe(true);
    });

    it('is dialled as soon as the old link is found to be gone', async () => {
      const { offers, answer, state, at, pc } = await linked();
      await answer('bob-pc-after-restart', at);
      await settle();
      expect(pc.closed).toBe(false); // it may be his second window: the link works
      expect(offers()).toHaveLength(1);
      state('failed');
      await settleUntil(() => offers().length > 1);
      expect(offers()).toHaveLength(2);
    });

    it('is heard although the link lasted only a moment', async () => {
      const { offers, answer, state, at, pc } = await linked();
      state('failed');
      await new Promise((resolve) => setTimeout(resolve, 450)); // two looks of the attempt that connected
      expect(pc.closed).toBe(false);
      await answer('bob-pc-after-restart', at);
      await settleUntil(() => offers().length > 1);
      expect(offers()).toHaveLength(2);
    });

    it('is not needed after an ordinary loss', async () => {
      const { alice, offers, state } = await linked();
      state('failed');
      await settle();
      expect(offers()).toHaveLength(1);
      expect(alice.session.getState()).toBe('failed');
    });
  });

  it('retires an offer still applying its SDP when a newer offer arrives', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    void bob.session.ensureConnected(1_000).catch(() => undefined);
    await settle();
    const first = FakePeerConnection.instances.at(-1)!;
    let release: () => void = () => undefined;
    const apply = first.setRemoteDescription.bind(first);
    first.setRemoteDescription = async (description) => {
      await apply(description);
      await new Promise<void>((resolve) => { release = resolve; });
    };
    const oldOffer = bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-1' }, offerId: 'offer-1' });
    await settle();
    await bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-2' }, offerId: 'offer-2' });
    release();
    await oldOffer;
    expect(first.closed).toBe(true);
    expect(bob.posted.filter((post) => post.kind === 'answer').map((post) => post.payload.offerId)).toEqual(['offer-2']);
  });

  it('keeps the current connection when the queue delivers earlier offers late', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    void bob.session.ensureConnected(1_000).catch(() => undefined);
    await settle();
    const at = Date.now();
    const offer = (id: string) => ({ type: 'offer', sdp: { type: 'offer', sdp: id }, offerId: id });
    await bob.signal(offer('first'), at - 2_000);
    await bob.signal(offer('latest'), at);
    const current = FakePeerConnection.instances.at(-1)!;
    await bob.signal(offer('first'), at - 2_000);
    await bob.signal(offer('late'), at - 1_000);
    expect(current.closed).toBe(false);
    expect(bob.posted.filter((post) => post.kind === 'answer').map((post) => post.payload.offerId)).toEqual(['first', 'latest']);
  });

  it('applies only one answer when a second arrives while SDP is being set', async () => {
    const alice = harness(alicePair, bobPair.pub, true);
    void alice.session.ensureConnected(1_000).catch(() => undefined);
    // The offer is signed with real SEA: under test:all load 30 turns were not enough (2026-12-18).
    await settleUntil(() => alice.posted.length > 0);
    const pc = FakePeerConnection.instances.at(-1)!;
    let release: () => void = () => undefined;
    const apply = jest.spyOn(pc, 'setRemoteDescription').mockImplementation(
      () => new Promise<void>((resolve) => { release = resolve; }),
    );
    const answer = { type: 'answer', sdp: { type: 'answer', sdp: 'bob-pc' }, offerId: alice.posted[0].payload.offerId };
    const first = alice.signal(answer);
    await alice.signal(answer);
    release();
    await first;
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('does not apply a retired answer to a replacement connection', async () => {
    const alice = harness(alicePair, bobPair.pub, true);
    void alice.session.ensureConnected(1_000).catch(() => undefined);
    await settleUntil(() => alice.posted.length > 0);
    const first = FakePeerConnection.instances.at(-1)!;
    let release: () => void = () => undefined;
    first.setRemoteDescription = async () => new Promise<void>((resolve) => { release = resolve; });
    const oldAnswer = alice.signal({ type: 'answer', sdp: { type: 'answer', sdp: 'bob-pc-1' }, offerId: alice.posted[0].payload.offerId });
    await settle();
    const offers = () => alice.posted.filter((post) => post.kind === 'offer');
    void alice.session.reconnect(1_000).catch(() => undefined);
    await settle();
    release();
    await oldAnswer;
    // Signed with real SEA: with other suites beside it the new offer came after a fixed wait (2026-12-29).
    await settleUntil(() => offers().length > 1);
    const offer = offers().at(-1)!;
    await alice.signal({ type: 'answer', sdp: { type: 'answer', sdp: 'bob-pc-2' }, offerId: offer.payload.offerId });
    expect(FakePeerConnection.instances.at(-1)!.boundTo).toBe('bob-pc-2');
  });

  it('does not publish an offer whose connection was replaced while creating SDP', async () => {
    let release: () => void = () => undefined;
    const create = FakePeerConnection.prototype.createOffer;
    let calls = 0;
    const spy = jest.spyOn(FakePeerConnection.prototype, 'createOffer').mockImplementation(async function (this: FakePeerConnection) {
      const offer = await create.call(this);
      if (++calls === 1) await new Promise<void>((resolve) => { release = resolve; });
      return offer;
    });
    try {
      const alice = harness(alicePair, bobPair.pub, true);
      void alice.session.ensureConnected(1_000).catch(() => undefined);
      await settle();
      void alice.session.reconnect(1_000).catch(() => undefined);
      await settle();
      const current = FakePeerConnection.instances.at(-1)!;
      release();
      await settle();
      expect(alice.posted.filter((post) => post.kind === 'offer').map((post) => post.payload.sdp.sdp)).toEqual([`pc-${current.id}`]);
    } finally {
      spy.mockRestore();
    }
  });

  it('the Wi-Fi Direct switch asks for no extra offer (both sides switch)', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    void bob.session.reconnect(1_000, { requestOffer: false }).catch(() => undefined);
    await settle();
    expect(bob.posted.some((post) => post.payload.type === 'restart')).toBe(false);
  });

  it('reconnect follows a coordinated replacement attempt but does not revive a disposed one', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    const ensure = jest.spyOn(bob.session, 'ensureConnected')
      .mockRejectedValueOnce(new Error('WebRTC connection replaced'))
      .mockRejectedValueOnce(new Error('WebRTC connection replaced'))
      .mockResolvedValueOnce(undefined);

    await expect(bob.session.reconnect(1_000)).resolves.toBeUndefined();
    expect(ensure).toHaveBeenCalledTimes(3);

    ensure.mockReset().mockRejectedValueOnce(new Error('WebRTC session disposed'));
    await expect(bob.session.reconnect(1_000)).rejects.toThrow('WebRTC session disposed');
    expect(ensure).toHaveBeenCalledTimes(1);
  });

  // Both sides dial at once: the first attempt is retired for its replacement. The file asked for
  // then was never asked for again (node-dm-host.test.ts, 2026-12-24).
  it('a file request, a mesh frame and a setting follow it too', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    const ensure = jest.spyOn(bob.session, 'ensureConnected');
    (bob.session as any).dc = { readyState: 'open' };
    const sendFrame = jest.spyOn(bob.session as any, 'sendChannelFrame').mockResolvedValue(undefined);
    const replacedOnce = () => ensure.mockRejectedValueOnce(new Error('WebRTC connection replaced')).mockResolvedValueOnce(undefined);
    replacedOnce();
    await bob.session.requestAttachment('cid-1');
    replacedOnce();
    await bob.session.sendMeshFrame({ type: 'x' } as any);
    replacedOnce();
    await bob.session.sendConversationControl({ mute: true });
    expect(sendFrame.mock.calls.map(([frame]: any) => frame.type)).toEqual(['attach-request', 'mesh', 'conversation-control']);
  });

  it('a DM send follows a coordinated connection replacement', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    const ensure = jest.spyOn(bob.session, 'ensureConnected')
      .mockRejectedValueOnce(new Error('WebRTC connection replaced'))
      .mockResolvedValueOnce(undefined);
    (bob.session as any).dc = { readyState: 'open' };
    jest.spyOn(bob.session as any, 'waitForLedgerReady').mockResolvedValue(undefined);
    const sendFrame = jest.spyOn(bob.session as any, 'sendChannelFrame').mockResolvedValue(undefined);
    jest.spyOn(bob.session as any, 'ingestWireMessage').mockResolvedValue(undefined);

    await expect(bob.session.sendDm('bob', 'hello', 'public', {
      id: 'msg-replacement',
      senderId: 'bob',
      text: 'hello',
      timestamp: new Date().toISOString(),
      channel: 'public',
    })).resolves.toBeUndefined();

    expect(ensure).toHaveBeenCalledTimes(2);
    expect(sendFrame).toHaveBeenCalledWith(expect.objectContaining({
      type: 'dm',
      message: expect.objectContaining({ id: 'msg-replacement' }),
    }));
  });

  it('asks the initiator for a new offer when Nearby reopens a disposed answering session', async () => {
    const bob = harness(bobPair, alicePair.pub, false);
    void bob.session.ensureConnected(1_000).catch(() => undefined);
    await settle();
    expect(bob.posted.some((post) => post.payload.type === 'restart')).toBe(false);
    await bob.signal({ type: 'offer', sdp: { type: 'offer', sdp: 'alice-pc-1' }, offerId: 'offer-1' });
    bob.session.dispose();
    void bob.session.ensureConnected(1_000).catch(() => undefined);
    await settle();
    expect(bob.posted.filter((post) => post.payload.type === 'restart')).toHaveLength(1);

    // The mesh reuses the cached session after dropping a neighbor. Its new data channel must
    // begin the signed handshake even though the preceding channel was disposed.
    const current = FakePeerConnection.instances.at(-1)!;
    const channel = new FakeChannel();
    const sendHandshake = jest.spyOn(bob.session as any, 'sendHandshake')
      .mockRejectedValue(new Error('stop after checking handshake startup'));
    (current.ondatachannel as (event: { channel: FakeChannel }) => void)({ channel });
    channel.readyState = 'open';
    channel.onopen?.();
    expect(sendHandshake).toHaveBeenCalledTimes(1);
    expect(bob.session.getState()).toBe('connected');
  });

  it.each(['reconnect', 'dispose'])('a retired attempt cannot close its replacement after %s', async (action) => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const bob = harness(bobPair, alicePair.pub, false);
      const first = bob.session.ensureConnected(1_000).catch(() => undefined);
      await settle();
      jest.advanceTimersByTime(500);
      if (action === 'dispose') bob.session.dispose();
      const replacement = (action === 'dispose'
        ? bob.session.ensureConnected(2_000)
        : bob.session.reconnect(2_000, { requestOffer: false })).catch(() => undefined);
      await settle();
      const pc = FakePeerConnection.instances.at(-1)!;
      jest.advanceTimersByTime(500);
      await settle();
      expect(pc.closed).toBe(false);
      expect(bob.session.getState()).toBe('connecting');
      bob.session.dispose();
      jest.advanceTimersByTime(2_000);
      await Promise.all([first, replacement]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a live link moves to the next room: same connection, new address for its signals (BUG-2)', async () => {
    const id = (name: string) => `mesh:${name}:alice:bob`;
    const session = getOrCreateP2PSession({
      apiBase: 'http://127.0.0.1:1', conversationId: id('first'), gun: undefined, localUserId: 'alice', localPub: alicePair.pub,
      localPair: alicePair, otherUserId: 'bob', otherPub: bobPair.pub, isInitiator: true,
    } as any);
    created.push(session);
    const listening: string[] = [];
    const posted: string[] = [];
    (session as any).createSignaling = () => ({
      post: async (conversationId: string, body: { kind: string }) => { posted.push(`${body.kind} ${conversationId}`); },
      startPolling: (conversationId: string) => { listening.push(`on ${conversationId}`); return () => { listening.push(`off ${conversationId}`); }; },
    });
    (session as any).signaling = (session as any).createSignaling();
    session.setIceConfigOverride({ iceServers: [] });
    void session.ensureConnected(10_000).catch(() => undefined);
    await settleUntil(() => posted.length > 0);
    // A session left over from an earlier visit to the next room gives way.
    const earlier = getOrCreateP2PSession({ ...(session as any).config, conversationId: id('second') });
    const ended = jest.spyOn(earlier, 'dispose');

    session.moveTo(id('second'));
    expect(ended).toHaveBeenCalledTimes(1);
    expect(FakePeerConnection.instances).toHaveLength(1);
    expect(FakePeerConnection.instances[0]!.closed).toBe(false);
    expect(session.conversationId).toBe(id('second'));
    expect(listening).toEqual([`on ${id('first')}`, `off ${id('first')}`, `on ${id('second')}`]);
    expect(getP2PSession(id('first'), 'alice')).toBeUndefined();
    expect(getP2PSession(id('second'), 'alice')).toBe(session);

    // Built again later, it dials under the new address.
    void session.reconnect(10_000).catch(() => undefined);
    await settleUntil(() => posted.filter((post) => post.startsWith('offer')).length > 1);
    expect(posted.filter((post) => post.startsWith('offer'))).toEqual([`offer ${id('first')}`, `offer ${id('second')}`]);
  });
});
