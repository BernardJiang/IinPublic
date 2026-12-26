import SEA from 'gun/sea';
import { HttpRelaySignaler } from '../../web/services/http-relay-signaler';
import {
  GunPubSubSignaler,
  deriveSignalingSharedKey,
  handleSignalingFrame,
  signalChannelHandlerCount,
  signalChannelSubscribed,
  SIGNAL_CHANNEL_IDLE_MS,
} from '../../web/services/gun-pubsub-signaler';
import { BoundedNonceCache } from '../../shared/p2p-abuse-defense';
import * as ecdsa from '../../shared/portable-ecdsa';
import {
  encodeSignalingPayload,
  type PostSignalingBody,
} from '../../web/services/signaling-transport';
import {
  createSignedP2PEnvelopeProof,
  derivePeerIdFromPub,
  p2pSignalingSigningPayload,
  type P2PSignalingEnvelope,
} from '../../shared/p2p-runtime';

/**
 * Minimal in-memory Gun stand-in supporting the access pattern the signaler uses:
 *   post:      gun.get('p2p-signal').get(key).get(nonce).put(string)
 *   subscribe: gun.get('p2p-signal').get(key).map().on(cb)  // fires per child value
 */
class FakeGunNode {
  value: unknown = undefined;
  private children = new Map<string, FakeGunNode>();
  readonly mapSubs = new Set<(value: unknown, key: string) => void>();
  private parent: FakeGunNode | null = null;
  private keyInParent = '';

  get(key: string): FakeGunNode {
    let child = this.children.get(key);
    if (!child) {
      child = new FakeGunNode();
      child.parent = this;
      child.keyInParent = key;
      this.children.set(key, child);
    }
    return child;
  }

  put(value: unknown): void {
    this.value = value;
    if (this.parent) {
      for (const sub of this.parent.mapSubs) sub(value, this.keyInParent);
    }
  }

  values(): unknown[] {
    return [...this.children.values()].map((child) => child.value);
  }

  once(cb: (value: unknown, key: string) => void): FakeGunNode {
    cb(this.value, this.keyInParent);
    return this;
  }

  map(): {
    on: (cb: (value: unknown, key: string) => void) => { off: () => void };
    once: (cb: (value: unknown, key: string) => void) => void;
  } {
    const emitExisting = (cb: (value: unknown, key: string) => void) => {
      for (const [k, child] of this.children) {
        if (child.value !== undefined) cb(child.value, k);
      }
    };
    return {
      on: (cb) => {
        // Emit already-present children, then subscribe to future puts.
        emitExisting(cb);
        this.mapSubs.add(cb);
        return { off: () => this.mapSubs.delete(cb) };
      },
      // One-shot read of current children (Gun `.map().once()` — the pull path).
      once: (cb) => emitExisting(cb),
    };
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function waitUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Condition not met within ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

type SeaPair = Awaited<ReturnType<typeof SEA.pair>>;

async function buildSignedBody(params: {
  pair: SeaPair;
  conversationId: string;
  recipientPub: string;
  payload: unknown;
}): Promise<PostSignalingBody> {
  const signalCiphertext = encodeSignalingPayload(params.payload);
  const signingPayload = p2pSignalingSigningPayload({
    conversationId: params.conversationId,
    kind: 'offer',
    senderPub: params.pair.pub,
    recipientPub: params.recipientPub,
    signalCiphertext,
  });
  const proof = await createSignedP2PEnvelopeProof({
    pair: params.pair,
    payload: signingPayload,
  });
  return {
    kind: 'offer',
    senderPeerId: proof.peerId,
    senderPub: params.pair.pub,
    recipientPub: params.recipientPub,
    signalCiphertext,
    timestamp: proof.timestamp,
    payloadHash: proof.payloadHash,
    signature: proof.signature,
    nonce: proof.nonce,
  };
}

describe('deriveSignalingSharedKey', () => {
  it('is a 64-hex SHA-256 digest', async () => {
    const key = await deriveSignalingSharedKey('pubA', 'pubB');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic and order-independent (symmetric), including the channel id', async () => {
    const ab = await deriveSignalingSharedKey('pubA', 'pubB', 'conv1');
    const ba = await deriveSignalingSharedKey('pubB', 'pubA', 'conv1');
    expect(ab).toBe(ba);
    expect(await deriveSignalingSharedKey('pubA', 'pubB', 'conv1')).toBe(ab);
  });

  it('differs for different peer pairs', async () => {
    const ab = await deriveSignalingSharedKey('pubA', 'pubB');
    const ac = await deriveSignalingSharedKey('pubA', 'pubC');
    expect(ab).not.toBe(ac);
  });

  it('namespaces by channel id so the same pair gets distinct channels (mesh vs DM)', async () => {
    const dm = await deriveSignalingSharedKey('pubA', 'pubB', 'conv_ab_talk1');
    const mesh = await deriveSignalingSharedKey('pubA', 'pubB', 'mesh:global:a:b');
    expect(dm).not.toBe(mesh);
    // Empty channel id (legacy/default) is also distinct from a namespaced one.
    expect(await deriveSignalingSharedKey('pubA', 'pubB')).not.toBe(dm);
  });
});

describe('HttpRelaySignaler', () => {
  it('does not consume a signal returned to a stopped polling generation', async () => {
    const local = await SEA.pair();
    const remote = await SEA.pair();
    const body = await buildSignedBody({ pair: remote, conversationId: 'conv1', recipientPub: local.pub,
      payload: { type: 'offer', sdp: 'v=0' } });
    const frame = { ...body, conversationId: 'conv1' };
    let resolveOld!: (response: Response) => void;
    const response = () => ({ ok: true, json: async () => ({ frames: [frame] }) }) as Response;
    const fetch = jest.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockImplementation(async () => response());
    const signaler = new HttpRelaySignaler('http://localhost', 60_000);
    const old = jest.fn();
    const received = jest.fn();
    try {
      const stopOld = signaler.startPolling('conv1', local.pub, old);
      stopOld();
      resolveOld(response());
      await new Promise((resolve) => setTimeout(resolve, 50));
      const stopNew = signaler.startPolling('conv1', local.pub, received);
      await waitUntil(() => received.mock.calls.length > 0);
      stopNew();
      expect(old).not.toHaveBeenCalled();
      expect(received).toHaveBeenCalledTimes(1);
    } finally { fetch.mockRestore(); }
  });

  // Each poll's answer held every frame of the last two minutes: on a weak signal more than the line
  // carried, so a phone that had to connect a few times never did again (2026-12-25).
  it('names the frames it took in the next poll, and none it could not use', async () => {
    const [local, remote] = [await SEA.pair(), await SEA.pair()];
    const payload = { type: 'offer', sdp: 'v=0' };
    const good = { ...await buildSignedBody({ pair: remote, conversationId: 'conv1', recipientPub: local.pub, payload }), conversationId: 'conv1' };
    const forged = { ...await buildSignedBody({ pair: remote, conversationId: 'conv1', recipientPub: local.pub, payload }), conversationId: 'conv1', signature: 'no' };
    const asked: string[] = [];
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      asked.push(new URL(String(url)).searchParams.get('have') ?? '');
      return { ok: true, json: async () => ({ frames: asked.length === 1 ? [good, forged] : [] }) } as Response;
    });
    try {
      const stop = new HttpRelaySignaler('http://localhost', 5).startPolling('conv1', local.pub, jest.fn());
      await waitUntil(() => asked.length > 1);
      stop();
      expect(asked.slice(0, 2)).toEqual(['', good.nonce.slice(-8)]);
    } finally { fetch.mockRestore(); }
  });
});

describe('signaling verification lifecycle', () => {
  it('does not consume a nonce if the subscription stops during signature verification', async () => {
    const local = await SEA.pair();
    const remote = await SEA.pair();
    const body = await buildSignedBody({ pair: remote, conversationId: 'conv1', recipientPub: local.pub,
      payload: { type: 'offer', sdp: 'v=0' } });
    const frame = { ...body, conversationId: 'conv1' };
    const nonces = new BoundedNonceCache();
    const original = ecdsa.portableEcdsaVerify;
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const verify = jest.spyOn(ecdsa, 'portableEcdsaVerify').mockImplementationOnce(async (...args) => {
      entered();
      await wait;
      return original(...args);
    });
    let active = true;
    const old = jest.fn();
    const received = jest.fn();
    try {
      const pending = handleSignalingFrame(frame, local.pub, nonces, old, () => active);
      await started;
      active = false;
      release();
      await pending;
      expect(old).not.toHaveBeenCalled();
      await handleSignalingFrame(frame, local.pub, nonces, received);
      expect(received).toHaveBeenCalledTimes(1);
    } finally { verify.mockRestore(); }
  });
});

describe('GunPubSubSignaler', () => {
  it('lets a replacement subscription receive a frame still verifying when the old one stops', async () => {
    const gun = new FakeGunNode();
    const localPair = await SEA.pair();
    const remotePair = await SEA.pair();
    const body = await buildSignedBody({ pair: remotePair, conversationId: 'conv1', recipientPub: localPair.pub,
      payload: { type: 'offer', sdp: 'v=0' } });
    const local = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub);
    const remote = new GunPubSubSignaler(gun, remotePair.pub, localPair.pub);
    const original = ecdsa.portableEcdsaVerify;
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const verify = jest.spyOn(ecdsa, 'portableEcdsaVerify').mockImplementationOnce(async (...args) => {
      entered();
      await wait;
      return original(...args);
    });
    const old = jest.fn();
    const received = jest.fn();
    try {
      const stopOld = local.startPolling('conv1', localPair.pub, old);
      await flush();
      await remote.post('conv1', body);
      await started;
      stopOld();
      release();
      await flush();
      const stopNew = local.startPolling('conv1', localPair.pub, received);
      await waitUntil(() => received.mock.calls.length > 0);
      stopNew();
      expect(old).not.toHaveBeenCalled();
      expect(received).toHaveBeenCalledTimes(1);
    } finally { verify.mockRestore(); }
  });

  it('writes a compact one-field frame node under p2p-signal/sharedKey', async () => {
    const gun = new FakeGunNode();
    const signaler = new GunPubSubSignaler(gun, 'localPub', 'otherPub');
    const sharedKey = await deriveSignalingSharedKey('localPub', 'otherPub');

    const body: PostSignalingBody = {
      kind: 'offer',
      senderPeerId: 'peer_x',
      senderPub: 'localPub',
      recipientPub: 'otherPub',
      signalCiphertext: encodeSignalingPayload({ type: 'offer' }),
      timestamp: new Date().toISOString(),
      payloadHash: 'hash',
      signature: 'sig',
      nonce: 'nonce-123',
    };
    await signaler.post('conv1', body);

    const [stored] = gun.get('p2p-signal').get(sharedKey).values() as Array<Record<string, string>>;
    expect(typeof stored).toBe('object');
    expect(Object.keys(stored)).toEqual(['frame']);
    expect(JSON.parse(stored.frame)).toMatchObject({
      conversationId: 'conv1',
      kind: 'offer',
      senderPub: 'localPub',
      nonce: 'nonce-123',
    });
  });

  // Every subscription is sent all the channel holds: with a key of its own for each frame, the
  // eighth attempt to connect cost 300 KB, and a phone on a weak signal never connected again (2026-12-25).
  it('a new attempt replaces the frames of the one before, and none of its own or of the other side', async () => {
    const gun = new FakeGunNode();
    const [alice, bob] = [await SEA.pair(), await SEA.pair()];
    const channel = gun.get('p2p-signal').get(await deriveSignalingSharedKey(alice.pub, bob.pub));
    const [fromAlice, fromBob] = [new GunPubSubSignaler(gun, alice.pub, bob.pub), new GunPubSubSignaler(gun, bob.pub, alice.pub)];
    const frame = (n: string): PostSignalingBody => ({
      kind: 'ice-candidate', senderPeerId: 'peer', senderPub: 'pub', recipientPub: 'to', signalCiphertext: encodeSignalingPayload({ n }),
      timestamp: new Date().toISOString(), payloadHash: 'hash', signature: 'sig', nonce: n,
    });
    const held = () => (channel.values() as Array<{ frame: string }>).map(({ frame: raw }) => (raw ? JSON.parse(raw).nonce : '')).sort();

    for (const n of ['a1', 'a2', 'a3']) await fromAlice.post('c', frame(n), 'offer-1');
    for (const n of ['b1', 'b2']) await fromBob.post('c', frame(n), 'offer-1');
    expect(held()).toEqual(['a1', 'a2', 'a3', 'b1', 'b2']);

    for (const n of ['a4', 'a5', 'a6']) await fromAlice.post('c', frame(n), 'offer-2');
    expect(held()).toEqual(['a4', 'a5', 'a6', 'b1', 'b2']);

    // A request for a new offer belongs to no attempt: it replaces none of its frames.
    await fromAlice.post('c', frame('please'));
    expect(held()).toEqual(['a4', 'a5', 'a6', 'b1', 'b2', 'please']);

    // Once the link is up what was posted for it goes; the other side empties its own.
    fromAlice.connected();
    expect(held()).toEqual(['', '', '', '', 'b1', 'b2']);
  });

  it('delivers a valid signed frame from the peer to onEnvelope', async () => {
    const gun = new FakeGunNode();
    const localPair = await SEA.pair();
    const remotePair = await SEA.pair();

    const received: Array<{ envelope: P2PSignalingEnvelope; payload: unknown }> = [];
    const local = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub);
    const stop = local.startPolling('conv1', localPair.pub, (envelope, payload) => {
      received.push({ envelope, payload });
    });
    await flush();

    const remote = new GunPubSubSignaler(gun, remotePair.pub, localPair.pub);
    const body = await buildSignedBody({
      pair: remotePair,
      conversationId: 'conv1',
      recipientPub: localPair.pub,
      payload: { type: 'offer', sdp: 'v=0' },
    });
    await remote.post('conv1', body);
    await waitUntil(() => received.length === 1);

    expect(received).toHaveLength(1);
    expect(received[0].payload).toEqual({ type: 'offer', sdp: 'v=0' });
    expect(received[0].envelope.senderPeerId).toBe(await derivePeerIdFromPub(remotePair.pub));
    stop();
  });

  // 1 public key in 64 starts with `_`, which readers took for Gun's own key: nobody heard those people.
  it('hears a person whose public key starts with an underscore', async () => {
    const gun = new FakeGunNode();
    const localPair = await SEA.pair();
    let remotePair = await SEA.pair();
    while (!remotePair.pub.startsWith('_')) remotePair = await SEA.pair();
    const received: unknown[] = [];
    const stop = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub)
      .startPolling('conv1', localPair.pub, (_envelope, payload) => { received.push(payload); });
    await flush();
    await new GunPubSubSignaler(gun, remotePair.pub, localPair.pub).post('conv1', await buildSignedBody({
      pair: remotePair, conversationId: 'conv1', recipientPub: localPair.pub, payload: { type: 'offer', sdp: 'v=0' },
    }));
    await waitUntil(() => received.length === 1);
    stop();
  });

  it('ignores frames it sent itself and de-dupes repeated nonces', async () => {
    const gun = new FakeGunNode();
    const localPair = await SEA.pair();
    const remotePair = await SEA.pair();

    let count = 0;
    const local = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub);
    const stop = local.startPolling('conv1', localPair.pub, () => {
      count += 1;
    });
    await flush();

    // A frame authored locally must never be echoed back to its own handler.
    const localBody = await buildSignedBody({
      pair: localPair,
      conversationId: 'conv1',
      recipientPub: remotePair.pub,
      payload: { type: 'offer' },
    });
    await local.post('conv1', localBody);
    await flush();
    await flush();
    expect(count).toBe(0);

    // A remote frame is delivered once; re-putting the same nonce is suppressed.
    const remote = new GunPubSubSignaler(gun, remotePair.pub, localPair.pub);
    const remoteBody = await buildSignedBody({
      pair: remotePair,
      conversationId: 'conv1',
      recipientPub: localPair.pub,
      payload: { type: 'answer' },
    });
    // Delivery waits on an async signature check, which takes longer than a couple of ticks
    // under a loaded full Jest run (failed there 2 of 3 runs, 2026-11-10): wait for it.
    await remote.post('conv1', remoteBody);
    await waitUntil(() => count >= 1);
    expect(count).toBe(1);

    // The repeated nonce is dropped before any await, so a later distinct frame is a marker:
    // once it has arrived the duplicate has been handled too.
    await remote.post('conv1', remoteBody);
    const markerBody = await buildSignedBody({
      pair: remotePair,
      conversationId: 'conv1',
      recipientPub: localPair.pub,
      payload: { type: 'candidate' },
    });
    await remote.post('conv1', markerBody);
    await waitUntil(() => count >= 2);
    await flush();
    expect(count).toBe(2);
    stop();
  });

  // OPEN-125: Gun's `.off()` on a `.map().on()` chain leaves the listener on the parent channel, and
  // each connect attempt's listener kept its closed WebRTC connection alive (idle nodes grew
  // ~0.45 MB a minute; a C10 node died of OOM). Attempts now share one subscription per channel.
  it('opens one Gun subscription per channel however many attempts start and stop', async () => {
    const gun = new FakeGunNode();
    const localPair = await SEA.pair();
    const remotePair = await SEA.pair();
    const local = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const stop = local.startPolling('conv1', localPair.pub, () => undefined);
      await flush();
      stop();
    }
    const key = await deriveSignalingSharedKey(localPair.pub, remotePair.pub);
    expect(gun.get('p2p-signal').get(key).mapSubs.size).toBe(1);
    expect(signalChannelHandlerCount(gun, key)).toBe(0);
  });

  it('replays an offer written before a later attempt subscribed', async () => {
    const gun = new FakeGunNode();
    const localPair = await SEA.pair();
    const remotePair = await SEA.pair();
    // An earlier attempt opened the channel and has stopped.
    const stopFirst = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub).startPolling('conv1', localPair.pub, () => undefined);
    await flush();
    stopFirst();

    const remote = new GunPubSubSignaler(gun, remotePair.pub, localPair.pub);
    await remote.post('conv1', await buildSignedBody({
      pair: remotePair,
      conversationId: 'conv1',
      recipientPub: localPair.pub,
      payload: { type: 'offer', sdp: 'v=0' },
    }));
    await flush();

    const received: unknown[] = [];
    const stop = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub)
      .startPolling('conv1', localPair.pub, (_envelope, payload) => { received.push(payload); });
    await waitUntil(() => received.length === 1);
    expect(received).toEqual([{ type: 'offer', sdp: 'v=0' }]);
    stop();
  });

  it('drops a channel nobody listens to, and the next attempt still gets a frame posted meanwhile', async () => {
    const gun = new FakeGunNode();
    const localPair = await SEA.pair();
    const remotePair = await SEA.pair();
    const key = await deriveSignalingSharedKey(localPair.pub, remotePair.pub);
    const stopFirst = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub).startPolling('conv1', localPair.pub, () => undefined);
    await flush();
    stopFirst();
    await waitUntil(() => !signalChannelSubscribed(gun, key), SIGNAL_CHANNEL_IDLE_MS + 2_000);
    expect(gun.get('p2p-signal').get(key).mapSubs.size).toBe(0);

    // The peer's offer lands while nobody listens.
    await new GunPubSubSignaler(gun, remotePair.pub, localPair.pub).post('conv1', await buildSignedBody({
      pair: remotePair,
      conversationId: 'conv1',
      recipientPub: localPair.pub,
      payload: { type: 'offer', sdp: 'v=1' },
    }));
    const received: unknown[] = [];
    const stop = new GunPubSubSignaler(gun, localPair.pub, remotePair.pub)
      .startPolling('conv1', localPair.pub, (_envelope, payload) => { received.push(payload); });
    await waitUntil(() => received.length === 1);
    expect(received).toEqual([{ type: 'offer', sdp: 'v=1' }]);
    expect(signalChannelSubscribed(gun, key)).toBe(true);
    stop();
  }, 15_000);
});
