/**
 * Android unattended service, design step 2: the page's WebRTC session runs in the embedded node
 * on werift (`src/node-app/werift-webrtc.ts`). Two real sessions — real SEA keys, real signed
 * handshake, real Gun pub/sub signalling, real ICE/DTLS/SCTP on loopback — connect in Node and
 * carry a mesh frame each way, with no page and no fake channel.
 *
 * Signalling uses a minimal in-memory stand-in for the `gun.get(a).get(b).get(c).put()` /
 * `.get(a).get(b).map().on()` calls `GunPubSubSignaler` makes (Gun itself does not echo writes
 * inside Jest); everything from the signed SDP frames down to SCTP is real.
 */
import SEA from 'gun/sea';
import { __test as nodeWebRtc, installNodeWebRtcGlobals } from '../../node-app/werift-webrtc';
import { P2PConversationSession, setP2PContactIdentityResolver } from '../../web/services/p2p-webrtc-session';
import * as handshake from '../../shared/p2p-handshake';
import type { P2PMeshFrame } from '../../shared/p2p-mesh-protocol';

jest.setTimeout(30_000);

/** The three-level put / two-level map().on() subset of Gun the signaler uses. */
function memoryPubSub(): unknown {
  const channels = new Map<string, Map<string, unknown>>();
  const listeners = new Map<string, Set<(data: unknown, key: string) => void>>();
  const channel = (a: string, b: string) => `${a}/${b}`;
  return {
    get: (a: string) => ({
      get: (b: string) => ({
        get: (c: string) => ({
          put: (data: unknown) => {
            const id = channel(a, b);
            if (!channels.has(id)) channels.set(id, new Map());
            channels.get(id)!.set(c, data);
            for (const listener of listeners.get(id) ?? []) setImmediate(() => listener(data, c));
          },
        }),
        map: () => ({
          on: (listener: (data: unknown, key: string) => void) => {
            const id = channel(a, b);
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

describe('P2PConversationSession on werift in Node', () => {
  const env = process.env.DISABLE_HMR;
  let gun: any;
  const sessions: P2PConversationSession[] = [];

  beforeAll(() => {
    // Same-host peers: host candidates only, no STUN (as the e2e build).
    process.env.DISABLE_HMR = 'true';
    installNodeWebRtcGlobals();
  });

  afterAll(() => {
    if (env === undefined) delete process.env.DISABLE_HMR; else process.env.DISABLE_HMR = env;
  });

  beforeEach(() => {
    gun = memoryPubSub();
  });

  afterEach(() => {
    for (const session of sessions.splice(0)) session.dispose();
    setP2PContactIdentityResolver(null);
  });

  // FEAT-15: packed only for an app that says it can read that; 1.0.506 to 1.0.538 get text.
  it.each([['both pack what they send', true], ['the other app is older', false]])('connects two node sessions and carries mesh frames both ways: %s', async (_name, bobPacks) => {
    const build = handshake.buildHandshakePayload;
    const built = jest.spyOn(handshake, 'buildHandshakePayload').mockImplementation((params) => {
      const payload = build(params);
      return params.userId === 'bob' && !bobPacks ? { ...payload, features: payload.features.filter((feature) => feature !== 'packed-frames') } : payload;
    });
    const alicePair = await SEA.pair();
    const bobPair = await SEA.pair();
    const common = { apiBase: 'http://127.0.0.1:1', conversationId: 'mesh:node-webrtc-test', gun } as any;
    const received: Record<string, P2PMeshFrame[]> = { alice: [], bob: [] };
    const alice = new P2PConversationSession({
      ...common,
      localUserId: 'alice', localPub: alicePair.pub, localPair: alicePair,
      otherUserId: 'bob', otherPub: bobPair.pub, isInitiator: true,
      onRemoteMeshFrame: (_from: string, frame: P2PMeshFrame) => { received.alice!.push(frame); },
    });
    const bob = new P2PConversationSession({
      ...common,
      localUserId: 'bob', localPub: bobPair.pub, localPair: bobPair,
      otherUserId: 'alice', otherPub: alicePair.pub, isInitiator: false,
      onRemoteMeshFrame: (_from: string, frame: P2PMeshFrame) => { received.bob!.push(frame); },
    });
    sessions.push(alice, bob);

    const started = Date.now();
    await Promise.all([alice.ensureConnected(20_000), bob.ensureConnected(20_000)]);
    expect(alice.getState()).toBe('connected');
    expect(bob.getState()).toBe('connected');

    const frame = (from: string, pub: string, raw: string): P2PMeshFrame => ({
      version: 1,
      kind: 'graph-gun' as P2PMeshFrame['kind'],
      msgId: `m-${from}-${raw.length}`,
      roomId: 'nearby-v3',
      originUserId: from,
      originPub: pub,
      createdAt: new Date().toISOString(),
      ttlHops: 0,
      payload: { raw },
    });
    const big = 'g'.repeat(200 * 1024);
    const sent: Record<string, Array<{ text: boolean; bytes: number }>> = { alice: [], bob: [] };
    for (const [name, session] of [['alice', alice], ['bob', bob]] as const) {
      const channel = (session as any).dc;
      const send = channel.send.bind(channel);
      channel.send = (data: string | ArrayBuffer) => {
        sent[name]!.push(typeof data === 'string' ? { text: true, bytes: data.length } : { text: false, bytes: data.byteLength });
        send(data);
      };
    }
    await alice.sendMeshFrame(frame('alice', alicePair.pub, '{"put":"hello bob"}'));
    await bob.sendMeshFrame(frame('bob', bobPair.pub, big));
    const deadline = Date.now() + 10_000;
    while ((received.bob!.length < 1 || received.alice!.length < 1) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(received.bob!.map((f) => (f.payload as { raw: string }).raw)).toEqual(['{"put":"hello bob"}']);
    expect((received.alice![0]!.payload as { raw: string }).raw).toHaveLength(big.length);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(sent.alice!.some((frame) => !frame.text)).toBe(bobPacks);
    // To an app that can read it, the large one is a small one.
    const large = sent.bob!.filter((frame) => !frame.text);
    expect(large).toHaveLength(1);
    expect(large[0]!.bytes).toBeLessThan(5_000);
    built.mockRestore();

    // The other side closing is noticed at once, as in a browser: a peer who left is not
    // waited on over a dead channel (phone-path/04 J-ROOM-03 in node mode).
    const closedAt = Date.now();
    alice.dispose();
    while (bob.getState() === 'connected' && Date.now() - closedAt < 10_000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    console.log(`[node-webrtc] bob noticed alice's close after ${Date.now() - closedAt} ms (state ${bob.getState()})`);
    expect(bob.getState()).not.toBe('connected');
    expect(Date.now() - closedAt).toBeLessThan(3_000);
  });

  // BUG-2 (2026-12-24): the lookup of a browser's hidden address took 10 s on mobile data, the whole
  // connect attempt, and the phone made its answer only after it.
  it("answers a browser that hides its address behind a .local name without waiting for the lookup", async () => {
    const browser = new nodeWebRtc.NodeRTCPeerConnection();
    const phone = new nodeWebRtc.NodeRTCPeerConnection();
    try {
      browser.createDataChannel('iinpublic-dm');
      const offer = await browser.createOffer();
      await browser.setLocalDescription(offer);
      // As a browser sends it: no usable address in the offer itself.
      const sdp = offer.sdp.split('\r\n').filter((line) => !line.startsWith('a=candidate')).join('\r\n');
      await phone.setRemoteDescription({ type: 'offer', sdp } as never);
      const started = Date.now();
      await phone.addIceCandidate({
        candidate: 'candidate:1 1 udp 2113937151 0f3a7c1e-9b52-4d6e-8a10-5c7d2e4b9f00.local 50000 typ host',
        sdpMid: '0', sdpMLineIndex: 0,
      } as never);
      await phone.createAnswer();
      expect(Date.now() - started).toBeLessThan(1_000);
    } finally {
      await Promise.all([browser.close(), phone.close()]);
    }
  });
});
