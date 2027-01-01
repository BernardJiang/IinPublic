import { userIdForKeys } from '../../shared/user-key-id';
import SEA from 'gun/sea';
import { PeerMeshService } from '../../web/services/peer-mesh-service';
import type { P2PMeshFrame } from '../../shared/p2p-mesh-protocol';
import { p2pMeshFrameSigningPayload } from '../../shared/p2p-mesh-protocol';
import { createSignedP2PEnvelopeProof } from '../../shared/p2p-runtime';
import type { SeaSigningPair } from '../../shared/p2p-runtime';
import { portableSha256Hex } from '../../shared/portable-sha256';
import { ProtocolManifestController } from '../../shared/protocol-manifest-controller';
import {
  PROTOCOL_MANIFEST_FORMAT_VERSION,
  PROTOCOL_MANIFEST_KIND,
  PROTOCOL_MANIFEST_SIGNATURE_ALGORITHM,
  createProtocolReleaseKey,
  protocolManifestHash,
  signProtocolManifest,
  type ProtocolManifestBody,
  type ProtocolManifestRuntimePolicy,
  type ProtocolManifestTrustState,
} from '../../shared/protocol-manifest';
import type { WebGunService } from '../../web/services/web-gun-service';

type FakeSessionRecord = {
  localUserId: string;
  hook?: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void>;
};

function createFakeNetwork(opts: {
  hangSend?: (params: { localUserId: string; otherUserId: string }) => boolean;
} = {}) {
  const sessions = new Map<string, FakeSessionRecord[]>();
  return {
    createSession(params: {
      conversationId: string;
      localUserId: string;
      otherUserId: string;
      onRemoteMeshFrame: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void>;
    }) {
      const records = sessions.get(params.conversationId) || [];
      const record: FakeSessionRecord = {
        localUserId: params.localUserId,
        hook: params.onRemoteMeshFrame,
      };
      records.push(record);
      sessions.set(params.conversationId, records);
      return {
        ensureConnected: jest.fn(async () => undefined),
        setOnRemoteMeshFrame: jest.fn((hook) => {
          record.hook = hook;
        }),
        sendMeshFrame: jest.fn(async (frame: P2PMeshFrame) => {
          if (opts.hangSend?.({ localUserId: params.localUserId, otherUserId: params.otherUserId })) {
            await new Promise(() => undefined);
          }
          for (const remote of sessions.get(params.conversationId) || []) {
            if (remote.localUserId === params.localUserId) continue;
            await remote.hook?.(params.localUserId, frame);
          }
        }),
      };
    },
  };
}

function mockGunService(
  pair: SeaSigningPair,
  users: Record<string, { pub: string }>,
): WebGunService {
  return {
    getStoredPair: () => pair,
    getPublicUser: async (userId: string) => users[userId],
  } as unknown as WebGunService;
}

const meshManifestRuntimePolicy: ProtocolManifestRuntimePolicy = {
  manifestEngineVersion: 1,
  roomProtocolVersion: 1,
  capabilities: ['room-presence-v1'],
  minimumChatroomCapacity: 1,
  maximumChatroomCapacity: 2_000,
};

function meshManifestAnchor(nextSigner: SeaSigningPair, recovery: SeaSigningPair): ProtocolManifestTrustState {
  return {
    networkId: 'iinpublic-mesh-test',
    sequence: 1,
    manifestHash: portableSha256Hex('iinpublic-mesh-test-manifest-1'),
    nextReleaseKeys: [createProtocolReleaseKey(nextSigner.pub)],
    recoveryPolicy: { threshold: 1, keys: [createProtocolReleaseKey(recovery.pub)] },
  };
}

function meshManifestBody(params: {
  sequence: number;
  previousManifestHash: string;
  nextSigner: SeaSigningPair;
  recovery: SeaSigningPair;
}): ProtocolManifestBody {
  return {
    kind: PROTOCOL_MANIFEST_KIND,
    formatVersion: PROTOCOL_MANIFEST_FORMAT_VERSION,
    networkId: 'iinpublic-mesh-test',
    sequence: params.sequence,
    previousManifestHash: params.previousManifestHash,
    protocolEpoch: params.sequence,
    effectiveAt: '2026-10-04T00:00:00.000Z',
    minimumManifestEngine: 1,
    minimumRoomProtocol: 1,
    chatroomCapacity: 498,
    requiredCapabilities: [],
    optionalCapabilities: ['manifest-relay-v1'],
    retirementMode: 'none',
    nextReleaseKeys: [createProtocolReleaseKey(params.nextSigner.pub)],
    recoveryPolicy: { threshold: 1, keys: [createProtocolReleaseKey(params.recovery.pub)] },
    signatureAlgorithm: PROTOCOL_MANIFEST_SIGNATURE_ALGORITHM,
  };
}

// 10 s: these waits only decide pass or fail. Every mesh frame is signed and verified, and a slow
// phone's embedded Node (PH-1, release attempt 14, 2026-12-17: the signed ping after manifest sync)
// overran 2 s beside the other phones' runs. No test here relies on a wait running out.
async function waitUntil(predicate: () => boolean, timeoutMs = 10_000, describe?: () => string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for condition${describe ? `: ${describe()}` : ''}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Sessions that can move to another conversation id, as the WebRTC ones: a link is one shared object. */
function createMovableNetwork() {
  type End = { user: string; id: string; hook: (from: string, frame: P2PMeshFrame) => unknown; link: Link | null; everMade: number };
  type Link = { ends: End[]; up: boolean };
  const ends: End[] = [];
  const made: string[] = [];
  const createSession = (params: { conversationId: string; localUserId: string; otherUserId: string; onRemoteMeshFrame: (from: string, frame: P2PMeshFrame) => unknown }) => {
    const end: End = { user: params.localUserId, id: params.conversationId, hook: params.onRemoteMeshFrame, link: null, everMade: 0 };
    ends.push(end);
    made.push(`${params.localUserId} ${params.conversationId}`);
    return {
      getState: () => (end.link?.up ? 'connected' : 'failed'),
      ensureConnected: async () => {
        if (end.link?.up) return;
        const other = ends.find((candidate) => candidate !== end && candidate.id === end.id && candidate.user === params.otherUserId && !candidate.link?.up);
        if (!other) throw new Error('nobody answers');
        end.link = other.link = { ends: [end, other], up: true };
      },
      setOnRemoteMeshFrame: (hook: End['hook']) => { end.hook = hook; },
      sendMeshFrame: async (frame: P2PMeshFrame) => {
        if (!end.link?.up) throw new Error('no link');
        await end.link.ends.find((candidate) => candidate !== end)!.hook(params.localUserId, frame);
      },
      moveTo: (id: string) => { end.id = id; },
      dispose: () => { if (end.link) end.link.up = false; end.id = 'closed'; },
    };
  };
  return { createSession: createSession as never, made };
}

describe('PeerMeshService', () => {
  it('notifies graph links when a room change or leave disposes neighbors', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const disconnected = jest.fn();
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080', localUserId: 'alice', localStageName: 'Alice',
      onNeighborDisconnected: disconnected,
      createSession: () => ({ ensureConnected: jest.fn(async () => undefined),
        setOnRemoteMeshFrame: jest.fn(), sendMeshFrame: jest.fn(), dispose: jest.fn() }),
    });
    const members = [{ userId: 'bob', stageName: 'Bob', pub: bobPair.pub }];
    await service.joinRoom('first-room', members);
    await service.joinRoom('second-room', members);
    expect(disconnected).toHaveBeenCalledTimes(1);
    expect(disconnected).toHaveBeenLastCalledWith('bob');
    service.leaveRoom();
    expect(disconnected).toHaveBeenCalledTimes(2);
  });

  it('ignores a connection completing after its neighbor was replaced', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const connected = jest.fn();
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080', localUserId: 'alice', localStageName: 'Alice',
      createSession: () => { throw new Error('not used'); }, onNeighborConnected: connected,
    });
    let finish!: () => void;
    const old = {
      userId: 'bob', stageName: 'Bob', pub: bobPair.pub, connected: false,
      session: { ensureConnected: () => new Promise<void>((resolve) => { finish = resolve; }),
        getState: () => 'connected', setOnRemoteMeshFrame: jest.fn(), sendMeshFrame: jest.fn(), dispose: jest.fn() },
    };
    (service as any).currentRoomId = 'old-room';
    (service as any).neighbors.set('bob', old);
    (service as any).connectNeighbor(old);
    (service as any).dropNeighbor('bob');
    (service as any).currentRoomId = 'new-room';
    (service as any).neighbors.set('bob', { ...old, connected: false });
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    expect(connected).not.toHaveBeenCalled();
    service.leaveRoom();
  });

  it('ignores a failed connection from a replaced neighbor', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const reconnected = jest.fn();
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080', localUserId: 'alice', localStageName: 'Alice',
      createSession: () => { throw new Error('not used'); }, onNeighborReconnected: reconnected,
    });
    let fail!: (error: Error) => void;
    const old = {
      userId: 'bob', stageName: 'Bob', pub: bobPair.pub, connected: false, wasLive: true,
      session: { ensureConnected: () => new Promise<void>((_resolve, reject) => { fail = reject; }),
        getState: () => 'connected', setOnRemoteMeshFrame: jest.fn(), sendMeshFrame: jest.fn(), dispose: jest.fn() },
    };
    (service as any).currentRoomId = 'old-room';
    (service as any).neighbors.set('bob', old);
    (service as any).connectNeighbor(old);
    (service as any).dropNeighbor('bob');
    (service as any).neighbors.set('bob', { ...old, connected: false });
    fail(new Error('old session stopped'));
    await new Promise((resolve) => setImmediate(resolve));
    expect(reconnected).not.toHaveBeenCalled();
    service.leaveRoom();
  });

  it('does not drop a personal neighbor when a superseded connect promise has a live replacement', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const unreachable = jest.fn();
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
      onPersonalPeerUnreachable: unreachable,
    });
    const dispose = jest.fn();
    const neighbor = {
      userId: 'bob',
      stageName: 'Bob',
      pub: bobPair.pub,
      connected: true,
      session: {
        ensureConnected: jest.fn().mockRejectedValue(new Error('WebRTC connection replaced')),
        getState: jest.fn(() => 'connecting'),
        sendMeshFrame: jest.fn(),
        setOnRemoteMeshFrame: jest.fn(),
        dispose,
      },
    };
    (service as any).neighbors.set('bob', neighbor);

    (service as any).connectNeighbor(neighbor);
    (service as any).connectNeighbor(neighbor);
    await new Promise((resolve) => setImmediate(resolve));

    expect((service as any).neighbors.get('bob')).toBe(neighbor);
    expect((service as any).connectFailures.has('bob')).toBe(false);
    expect(unreachable).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('exchanges a manifest summary when a replacement connects before the previous attempt rejects', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const connected = jest.fn();
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      onNeighborConnected: connected,
    });
    const mesh = service as any;
    const sendSummary = jest.spyOn(mesh, 'sendProtocolManifestSummary').mockResolvedValue(undefined);
    const neighbor = {
      userId: 'bob', pub: bobPair.pub, connected: false,
      session: {
        ensureConnected: jest.fn().mockRejectedValue(new Error('WebRTC connection replaced')),
        getState: () => 'connected',
      },
    };
    mesh.currentRoomId = 'room';
    mesh.neighbors.set('bob', neighbor);

    mesh.connectNeighbor(neighbor);
    await new Promise((resolve) => setImmediate(resolve));

    expect(sendSummary).toHaveBeenCalledWith(neighbor);
    expect(connected).toHaveBeenCalledWith('bob', 'room');
    expect(neighbor.connected).toBe(true);
    service.leaveRoom();
  });

  it('keeps an in-flight personal-room connection when the peer knocks again', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
    });
    const neighbor = {
      userId: 'bob', pub: bobPair.pub, connected: false, connecting: true,
      session: { getState: () => 'connecting', dispose: jest.fn() },
    };
    const mesh = service as any;
    mesh.neighbors.set('bob', neighbor);
    mesh.personalLinkOpenedAt.set('bob', Date.now() - 9_000);
    service.pinPeer('bob', bobPair.pub, 60_000, { fromKnock: true });
    expect(mesh.neighbors.get('bob')).toBe(neighbor);
    expect(neighbor.session.dispose).not.toHaveBeenCalled();
    service.leaveRoom();
  });

  it('counts one failed connect once, however often reconcile asked while it waited', async () => {
    // Browser starter-tags (2026-11-22): reconcile asked about once a second while a link was down;
    // a dozen waiting attempts failed together and gave the person up for five minutes at once.
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const unreachable = jest.fn();
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
      onPersonalPeerUnreachable: unreachable,
    });
    let fail: (error: Error) => void = () => undefined;
    const ensureConnected = jest.fn(() => new Promise<void>((_, reject) => { fail = reject; }));
    const neighbor = {
      userId: 'bob',
      stageName: 'Bob',
      pub: bobPair.pub,
      connected: false,
      session: { ensureConnected, getState: jest.fn(() => 'failed'), sendMeshFrame: jest.fn(), setOnRemoteMeshFrame: jest.fn(), dispose: jest.fn() },
    };
    (service as any).neighbors.set('bob', neighbor);
    (service as any).personalLinkOpenedAt.set('bob', 0);

    for (let i = 0; i < 12; i++) (service as any).connectNeighbor(neighbor);
    expect(ensureConnected).toHaveBeenCalledTimes(1);
    fail(new Error('WebRTC connection timeout'));
    await new Promise((resolve) => setImmediate(resolve));

    expect((service as any).connectFailures.get('bob')).toBe(1);
    expect((service as any).gaveUpAt.has('bob')).toBe(false);
    // Never connected before: no reason yet to think they left.
    expect(unreachable).not.toHaveBeenCalled();
    // The next attempt is a new one: a second failure is the real "two connects failed".
    (service as any).connectNeighbor(neighbor);
    expect(ensureConnected).toHaveBeenCalledTimes(2);
    fail(new Error('WebRTC connection timeout'));
    await new Promise((resolve) => setImmediate(resolve));
    expect((service as any).gaveUpAt.has('bob')).toBe(true);
    (service as any).leaveRoom?.();
  });

  it('asks the list to check on a person at once when a link that was up fails, without giving up', async () => {
    // Phone-path J-ROOM-03: Alice moved into a Place; Bob's list must notice soon, but one failure
    // is no proof she left, so it is a check (a swap), not a give-up.
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const unreachable = jest.fn();
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
      onPersonalPeerUnreachable: unreachable,
    });
    const neighbor = {
      userId: 'bob', stageName: 'Bob', pub: bobPair.pub, connected: false, wasLive: true,
      session: { ensureConnected: jest.fn().mockRejectedValue(new Error('WebRTC connection timeout')), getState: jest.fn(() => 'failed'), sendMeshFrame: jest.fn(), setOnRemoteMeshFrame: jest.fn(), dispose: jest.fn() },
    };
    (service as any).neighbors.set('bob', neighbor);
    (service as any).personalLinkOpenedAt.set('bob', 0);
    (service as any).connectNeighbor(neighbor);
    await new Promise((resolve) => setImmediate(resolve));
    expect(unreachable).toHaveBeenCalledWith('bob', bobPair.pub);
    expect((service as any).gaveUpAt.has('bob')).toBe(false);
    expect((service as any).neighbors.get('bob')).toBe(neighbor);
    (service as any).leaveRoom?.();
  });

  it('does not reopen or knock back a link that only the other person knocked for (OPEN-124 redial loop)', async () => {
    // Three idle phones: a swap's link closed on the swapper's side, the receiver (pinned only by
    // the swapper's knock) redialled, failed, knocked back, and the two pinned each other in turn
    // every minute for good (~10 offers a minute per pair).
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const knockPeer = jest.fn(async () => undefined);
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
      knockPeer,
    });
    service.pinPeer('bob', bobPair.pub, 60_000, { fromKnock: true, knockedAtMs: Date.now() - 50_000 });
    const neighbor = {
      userId: 'bob', stageName: 'Bob', pub: bobPair.pub, connected: false, wasLive: true,
      session: { ensureConnected: jest.fn().mockRejectedValue(new Error('WebRTC connection timeout')), getState: jest.fn(() => 'failed'), sendMeshFrame: jest.fn(), setOnRemoteMeshFrame: jest.fn(), dispose: jest.fn() },
    };
    (service as any).neighbors.set('bob', neighbor);
    (service as any).personalLinkOpenedAt.set('bob', 0);
    (service as any).connectNeighbor(neighbor);
    await new Promise((resolve) => setImmediate(resolve));
    expect(knockPeer).not.toHaveBeenCalled();
    expect(service.isPinned('bob')).toBe(false);
    expect((service as any).neighbors.has('bob')).toBe(false);
    expect((service as any).connectFailures.has('bob')).toBe(false);

    // A reason of my own (my swap) still knocks when the link fails.
    service.pinPeer('bob', bobPair.pub, 45_000);
    service.pinPeer('bob', bobPair.pub, 60_000, { fromKnock: true, knockedAtMs: Date.now() - 50_000 });
    (service as any).neighbors.set('bob', neighbor);
    (service as any).connectNeighbor(neighbor);
    await new Promise((resolve) => setImmediate(resolve));
    expect(knockPeer).toHaveBeenCalledTimes(1);
    expect(service.isPinned('bob')).toBe(true);
    (service as any).leaveRoom?.();
  });

  it('knocks at once when it reopens a link it needs, after every break (2026-12-25)', async () => {
    // The other side leaves the reopening to me and drops its end (the test above): on a line that
    // kept breaking each offer went unanswered for a whole timeout, and two of those gave them up.
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const knockPeer = jest.fn(async () => undefined);
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
      knockPeer,
    });
    service.setGraphOwed(['bob']);
    const neighbor = {
      userId: 'bob', stageName: 'Bob', pub: bobPair.pub, connected: false, wasLive: true,
      session: { ensureConnected: jest.fn().mockResolvedValue(undefined), getState: jest.fn(() => 'connecting'), sendMeshFrame: jest.fn(async () => undefined), setOnRemoteMeshFrame: jest.fn(), dispose: jest.fn(), lookForOffer: jest.fn() },
    };
    (service as any).neighbors.set('bob', neighbor);
    for (const breaks of [1, 2]) {
      neighbor.connected = false;
      (service as any).connectNeighbor(neighbor);
      expect(knockPeer).toHaveBeenCalledTimes(breaks); // before the attempt has ended
      await new Promise((resolve) => setImmediate(resolve));
    }

    // They knocked too, and the link that came of it broke again: that knock is served, mine is needed.
    service.pinPeer('bob', bobPair.pub, 60_000, { fromKnock: true });
    neighbor.connected = false;
    (service as any).connectNeighbor(neighbor);
    expect(knockPeer).toHaveBeenCalledTimes(2); // they are opening their side already
    await new Promise((resolve) => setImmediate(resolve));
    neighbor.connected = false;
    (service as any).connectNeighbor(neighbor);
    expect(knockPeer).toHaveBeenCalledTimes(3);
    await new Promise((resolve) => setImmediate(resolve));

    // A knock that comes late, when the link it asked for is up, does not close that link. But theirs
    // may have broken already: it looks for their new offer at once (phone-path/37).
    expect(neighbor.session.lookForOffer).not.toHaveBeenCalled();
    neighbor.session.getState.mockReturnValue('connected');
    service.pinPeer('bob', bobPair.pub, 60_000, { fromKnock: true });
    expect((service as any).neighbors.get('bob')).toBe(neighbor);
    expect(neighbor.session.dispose).not.toHaveBeenCalled();
    expect(neighbor.session.lookForOffer).toHaveBeenCalledTimes(1);
    (service as any).knockedAt.clear();

    // While nobody answers it knocks no more often than before.
    neighbor.session.getState.mockReturnValue('failed');
    neighbor.session.ensureConnected.mockRejectedValue(new Error('WebRTC connection timeout'));
    neighbor.connected = false;
    (service as any).connectNeighbor(neighbor);
    await new Promise((resolve) => setImmediate(resolve));
    (service as any).connectNeighbor(neighbor);
    expect(knockPeer).toHaveBeenCalledTimes(4);
    (service as any).leaveRoom?.();
  });

  it('opens its side for a knock that came before it noticed that the old link was gone (2026-12-25)', async () => {
    // They notice a break at once and knock; WebRTC tells me 4-8 s later. I took that knock for the
    // one the old link had served, dropped them, and their new offer went unanswered.
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
      knockPeer: jest.fn(async () => undefined),
    });
    let state = 'connected';
    const neighbor = {
      userId: 'bob', stageName: 'Bob', pub: bobPair.pub, connected: false,
      session: { ensureConnected: jest.fn(async () => { state = 'connected'; }), getState: jest.fn(() => state), sendMeshFrame: jest.fn(async () => undefined), setOnRemoteMeshFrame: jest.fn(), dispose: jest.fn() },
    };
    await service.joinRoom('nearby-v3', [{ userId: 'bob', stageName: 'Bob', pub: bobPair.pub }], { personal: true });
    for (const knockedAgain of [true, false]) {
      state = 'connected';
      service.pinPeer('bob', bobPair.pub, 60_000, { fromKnock: true });
      (service as any).neighbors.set('bob', neighbor);
      (service as any).connectNeighbor(neighbor);
      await new Promise((resolve) => setImmediate(resolve));

      if (knockedAgain) service.pinPeer('bob', bobPair.pub, 60_000, { fromKnock: true });
      state = 'failed';
      neighbor.connected = false;
      neighbor.session.ensureConnected.mockClear();
      await (service as any).reconcileNeighbors();
      expect(neighbor.session.ensureConnected).toHaveBeenCalledTimes(knockedAgain ? 1 : 0);
      expect((service as any).neighbors.get('bob') === neighbor).toBe(knockedAgain);
    }
    (service as any).leaveRoom?.();
  });

  it('tries again someone it gave up on once they are owed something new or the network changes', async () => {
    // native-app/30 (2026-11-05): a client tried another client a moment before the Wi-Fi Direct
    // group formed, gave up, and did not try again for five minutes while a Talk waited for them.
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub }, carol: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
    });
    const gaveUp = (service as any).gaveUpAt as Map<string, number>;
    gaveUp.set('bob', Date.now());
    gaveUp.set('carol', Date.now());
    service.setGraphOwed(['bob']);
    expect(gaveUp.has('bob')).toBe(false);
    expect(gaveUp.has('carol')).toBe(true);
    service.networkChanged();
    expect(gaveUp.size).toBe(0);
  });

  it('tries again someone still owed an older entry when a new Talk is offered to them', async () => {
    // spec 14 (2026-11-18): bob still owed a retraction, so setGraphOwed saw no one new and the
    // five-minute give-up kept the new Talk from him.
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const service = new PeerMeshService(mockGunService(alicePair, { bob: { pub: bobPair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      personalRoster: true,
      createSession: () => { throw new Error('not used'); },
    });
    const gaveUp = (service as any).gaveUpAt as Map<string, number>;
    service.setGraphOwed(['bob']);
    gaveUp.set('bob', Date.now());
    service.setGraphOwed(['bob']);
    expect(gaveUp.has('bob')).toBe(true);
    service.offeredTo(['bob']);
    expect(gaveUp.has('bob')).toBe(false);
  });

  it('two neighbors offering the same manifest chain at once add it to the archive once', async () => {
    // On phones with WebCrypto (Node 24) both checks awaited the same old state, then both
    // appended: archive [m2, m3, m2, m3] (native-app/34, 2026-12-07).
    const [k2, k3, k4, recovery] = await Promise.all([SEA.pair(), SEA.pair(), SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const anchor = meshManifestAnchor(k2, recovery);
    const m2 = await signProtocolManifest(meshManifestBody({ sequence: 2, previousManifestHash: anchor.manifestHash, nextSigner: k3, recovery }), k2);
    const m3 = await signProtocolManifest(meshManifestBody({ sequence: 3, previousManifestHash: protocolManifestHash(m2), nextSigner: k4, recovery }), k3);
    const controller = await ProtocolManifestController.create({ anchor, runtimePolicy: meshManifestRuntimePolicy });
    const results = await Promise.all([controller.acceptManifestSuffix([m2, m3]), controller.acceptManifestSuffix([m2, m3])]);
    expect(results.some((result) => result.ok)).toBe(true);
    expect(controller.publicArchive()).toEqual([m2, m3]);
    expect(controller.summary().sequence).toBe(3);
  });

  it('synchronizes a complete authenticated manifest chain before exchanging room traffic', async () => {
    const [alicePair, bobPair, k2, k3, k4, recovery] = await Promise.all([
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
    ]) as SeaSigningPair[];
    const anchor = meshManifestAnchor(k2, recovery);
    const m2 = await signProtocolManifest(meshManifestBody({
      sequence: 2,
      previousManifestHash: anchor.manifestHash,
      nextSigner: k3,
      recovery,
    }), k2);
    const m3 = await signProtocolManifest(meshManifestBody({
      sequence: 3,
      previousManifestHash: protocolManifestHash(m2),
      nextSigner: k4,
      recovery,
    }), k3);
    const [aliceController, bobController] = await Promise.all([
      ProtocolManifestController.create({ anchor, runtimePolicy: meshManifestRuntimePolicy }),
      ProtocolManifestController.create({
        anchor,
        runtimePolicy: meshManifestRuntimePolicy,
        bundledManifests: [m2, m3],
      }),
    ]);
    const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
    const network = createFakeNetwork();
    const bobPings: string[] = [];
    const alice = new PeerMeshService(mockGunService(alicePair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      createSession: network.createSession,
      protocolManifestController: aliceController,
    });
    const bob = new PeerMeshService(mockGunService(bobPair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'bob',
      localStageName: 'Bob',
      createSession: network.createSession,
      protocolManifestController: bobController,
      onPing: (fromUserId) => { bobPings.push(fromUserId); },
    });
    const members = [
      { userId: 'alice', stageName: 'Alice' },
      { userId: 'bob', stageName: 'Bob' },
    ];

    await alice.joinRoom('global', members);
    await bob.joinRoom('global', members);
    // Signature checks on a slow phone's embedded Node, beside 3 other phones' runs, took over
    // 2 s once (C10, 1.0.378 sweep).
    const syncState = () => `manifest sync: alice sequence ${aliceController.summary().sequence}, ready neighbors`
      + ` alice ${alice.getDiagnostics().manifestReadyNeighborCount} bob ${bob.getDiagnostics().manifestReadyNeighborCount}`;
    await waitUntil(() => aliceController.summary().sequence === 3
      && alice.getDiagnostics().manifestReadyNeighborCount === 1
      && bob.getDiagnostics().manifestReadyNeighborCount === 1, 10_000, syncState);

    expect(aliceController.publicArchive()).toEqual([m2, m3]);
    // Each learns the other's encryption key from the signed summary, with no hub to ask
    // (offline graph links, native-app/30 2026-12-04).
    expect(alice.neighborEpub('bob')).toBe(bobPair.epub);
    expect(bob.neighborEpub('alice')).toBe(alicePair.epub);
    await alice.sendPing('manifest-synchronized');
    await waitUntil(() => bobPings.includes('alice'), 10_000, () => `ping: bob got [${bobPings.join(',')}]; ${syncState()}`);
    alice.leaveRoom();
    bob.leaveRoom();
  });

  it('a neighbor whose keys do not belong to its user ID is disconnected and never named by its key', async () => {
    const [alicePair, bobPair, strangerPair, k2, recovery] = await Promise.all(Array.from({ length: 5 }, () => SEA.pair())) as SeaSigningPair[];
    const bobId = userIdForKeys(bobPair as unknown as { pub: string; epub: string });
    for (const [pair, belongs] of [[bobPair, true], [strangerPair, false]] as const) {
      const users = { alice: { pub: alicePair.pub }, [bobId]: { pub: pair.pub } };
      const network = createFakeNetwork();
      const open = async (own: SeaSigningPair, localUserId: string) => new PeerMeshService(mockGunService(own, users), {
        apiBase: 'http://127.0.0.1:8080', localUserId, localStageName: localUserId, createSession: network.createSession,
        protocolManifestController: await ProtocolManifestController.create({ anchor: meshManifestAnchor(k2, recovery), runtimePolicy: meshManifestRuntimePolicy }),
      });
      const alice = await open(alicePair, 'alice');
      const other = await open(pair, bobId);
      const members = [{ userId: 'alice', stageName: 'Alice' }, { userId: bobId, stageName: 'Bob' }];
      const warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      await alice.joinRoom('global', members);
      await other.joinRoom('global', members);
      await waitUntil(() => (belongs ? alice.neighborEpub(bobId) !== undefined : warned.mock.calls.some(([text]) => String(text).includes('does not belong'))), 10_000);
      expect(alice.neighborEpub(bobId)).toBe(belongs ? (pair as unknown as { epub: string }).epub : undefined);
      warned.mockRestore();
      alice.leaveRoom();
      other.leaveRoom();
    }
  });

  it('the same chain arriving twice while the first is being verified keeps the sender ready', async () => {
    // Bob's summary reached a behind Alice twice, so she asked twice and got the chain twice. The
    // second copy was verified after the first moved her to sequence 3 and failed, and that failure
    // un-readied and rejected Bob for good: Alice held all room traffic with him (PH-1 and C10 core
    // sweeps, 2026-12-17: "alice sequence 3, ready neighbors alice 0 bob 1").
    const [alicePair, k2, k3, k4, recovery] = await Promise.all([
      SEA.pair(), SEA.pair(), SEA.pair(), SEA.pair(), SEA.pair(),
    ]) as SeaSigningPair[];
    const anchor = meshManifestAnchor(k2, recovery);
    const m2 = await signProtocolManifest(meshManifestBody({
      sequence: 2, previousManifestHash: anchor.manifestHash, nextSigner: k3, recovery,
    }), k2);
    const m3 = await signProtocolManifest(meshManifestBody({
      sequence: 3, previousManifestHash: protocolManifestHash(m2), nextSigner: k4, recovery,
    }), k3);
    const controller = await ProtocolManifestController.create({ anchor, runtimePolicy: meshManifestRuntimePolicy });
    const alice = new PeerMeshService(mockGunService(alicePair, { alice: { pub: alicePair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      createSession: createFakeNetwork().createSession,
      protocolManifestController: controller,
    });
    const before = controller.summary();
    const chain = {
      networkId: before.networkId,
      afterSequence: before.sequence,
      afterManifestHash: before.manifestHash,
      manifests: [m2, m3],
    };
    const handle = (alice as unknown as {
      handleProtocolManifestChain(from: string, payload: typeof chain): Promise<void>;
    }).handleProtocolManifestChain.bind(alice);
    await Promise.all([handle('bob', chain), handle('bob', chain)]);

    expect(controller.summary().sequence).toBe(3);
    expect(alice.getDiagnostics().manifestReadyNeighborCount).toBe(1);
  });

  it('a peer that forgot its ready neighbors (room restart after a manifest) is counted again', async () => {
    const [alicePair, bobPair, k2, recovery] = await Promise.all([
      SEA.pair(), SEA.pair(), SEA.pair(), SEA.pair(),
    ]) as SeaSigningPair[];
    const anchor = meshManifestAnchor(k2, recovery);
    const [aliceController, bobController] = await Promise.all([
      ProtocolManifestController.create({ anchor, runtimePolicy: meshManifestRuntimePolicy }),
      ProtocolManifestController.create({ anchor, runtimePolicy: meshManifestRuntimePolicy }),
    ]);
    const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
    const network = createFakeNetwork();
    const alice = new PeerMeshService(mockGunService(alicePair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      createSession: network.createSession,
      protocolManifestController: aliceController,
    });
    const bob = new PeerMeshService(mockGunService(bobPair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'bob',
      localStageName: 'Bob',
      createSession: network.createSession,
      protocolManifestController: bobController,
    });
    const members = [
      { userId: 'alice', stageName: 'Alice' },
      { userId: 'bob', stageName: 'Bob' },
    ];
    await alice.joinRoom('global', members);
    await bob.joinRoom('global', members);
    await waitUntil(() => alice.getDiagnostics().manifestReadyNeighborCount === 1
      && bob.getDiagnostics().manifestReadyNeighborCount === 1);

    // Alice clears her ready set and re-announces; Bob still counts her ready and must answer.
    alice.setProtocolManifestController(aliceController);
    await waitUntil(() => alice.getDiagnostics().manifestReadyNeighborCount === 1);
    expect(bob.getDiagnostics().manifestReadyNeighborCount).toBe(1);
    alice.leaveRoom();
    bob.leaveRoom();
  });

  it('what a neighbor sends before it has greeted me waits for its greeting (BUG-53)', async () => {
    const [alicePair, bobPair, k2, recovery] = await Promise.all(Array.from({ length: 4 }, () => SEA.pair())) as SeaSigningPair[];
    const anchor = meshManifestAnchor(k2, recovery);
    const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
    const network = createFakeNetwork();
    const heard: string[] = [];
    const open = async (own: SeaSigningPair, localUserId: string, theirAnchor = anchor) => new PeerMeshService(mockGunService(own, users), {
      apiBase: 'http://127.0.0.1:8080', localUserId, localStageName: localUserId, createSession: network.createSession,
      protocolManifestController: await ProtocolManifestController.create({ anchor: theirAnchor, runtimePolicy: meshManifestRuntimePolicy }),
      onGraphGun: (from, _pub, raw) => { heard.push(`${localUserId} heard ${raw} from ${from}`); },
    });
    const [alice, bob, stranger] = [await open(alicePair, 'alice'), await open(bobPair, 'bob'), await open(bobPair, 'bob', { ...anchor, manifestHash: portableSha256Hex('other rules') })];
    const members = [{ userId: 'alice', stageName: 'Alice' }, { userId: 'bob', stageName: 'Bob' }];
    await alice.joinRoom('global', members);
    await bob.joinRoom('global', members);
    await waitUntil(() => alice.getDiagnostics().manifestReadyNeighborCount === 1 && bob.getDiagnostics().manifestReadyNeighborCount === 1);

    // Bob's side of a new connection: Alice's is ready first, and her question comes before her greeting.
    const inner = bob as any;
    inner.manifestReadyPeerIds.delete('alice');
    const greet = inner.handleProtocolManifestSummary.bind(inner);
    let letGreetingIn = (): void => undefined;
    const greeting = new Promise<void>((resolve) => { letGreetingIn = resolve; });
    inner.handleProtocolManifestSummary = async (...args: unknown[]) => { await greeting; return greet(...args); };
    expect(await alice.sendGraphGun('bob', 'first')).toBe(true);
    expect(await alice.sendGraphGun('bob', 'second')).toBe(true);
    // One under other rules is not kept.
    await stranger.joinRoom('global', []);
    const foreign = await (stranger as any).buildFrame('graph-gun', { raw: 'other rules' }, { recipientUserId: 'alice', ttlHops: 1 });
    const innerAlice = alice as any;
    innerAlice.manifestReadyPeerIds.delete('bob');
    await innerAlice.handleRemoteFrame('bob', foreign);
    expect(heard).toEqual([]);
    letGreetingIn();
    await waitUntil(() => heard.length >= 2, 5_000, () => `heard: ${heard.join(' | ')}`);
    innerAlice.markManifestReady('bob');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(heard).toEqual(['bob heard first from alice', 'bob heard second from alice']);
    for (const mesh of [alice, bob, stranger]) mesh.leaveRoom();
  });

  it('rejects a same-sequence checkpoint fork and does not exchange room traffic', async () => {
    const [alicePair, bobPair, k2, recovery] = await Promise.all([
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
    ]) as SeaSigningPair[];
    const aliceAnchor = meshManifestAnchor(k2, recovery);
    const bobAnchor = {
      ...meshManifestAnchor(k2, recovery),
      manifestHash: portableSha256Hex('forked-iinpublic-mesh-test-manifest-1'),
    };
    const [aliceController, bobController] = await Promise.all([
      ProtocolManifestController.create({ anchor: aliceAnchor, runtimePolicy: meshManifestRuntimePolicy }),
      ProtocolManifestController.create({ anchor: bobAnchor, runtimePolicy: meshManifestRuntimePolicy }),
    ]);
    const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
    const network = createFakeNetwork();
    const bobPings: string[] = [];
    const alice = new PeerMeshService(mockGunService(alicePair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      createSession: network.createSession,
      protocolManifestController: aliceController,
    });
    const bob = new PeerMeshService(mockGunService(bobPair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'bob',
      localStageName: 'Bob',
      createSession: network.createSession,
      protocolManifestController: bobController,
      onPing: (fromUserId) => { bobPings.push(fromUserId); },
    });
    const members = [
      { userId: 'alice', stageName: 'Alice' },
      { userId: 'bob', stageName: 'Bob' },
    ];

    await alice.joinRoom('global', members);
    await bob.joinRoom('global', members);
    await waitUntil(() => alice.getDiagnostics().manifestRejectedNeighborCount === 1
      && bob.getDiagnostics().manifestRejectedNeighborCount === 1);

    await alice.sendPing('must-not-cross-fork');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bobPings).toEqual([]);
    expect(alice.getDiagnostics().manifestReadyNeighborCount).toBe(0);
    expect(bob.getDiagnostics().manifestReadyNeighborCount).toBe(0);
    alice.leaveRoom();
    bob.leaveRoom();
  });

  it('resets the session to a neighbor that restarted (new roster epoch) even while it still reads connected', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
    const dispose = jest.fn();
    const disconnected = jest.fn();
    const ensureConnected = jest.fn(async () => undefined);
    const alice = new PeerMeshService(mockGunService(alicePair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      onNeighborDisconnected: disconnected,
      createSession: () => ({
        ensureConnected,
        getState: () => 'connected',
        dispose,
        setOnRemoteMeshFrame: jest.fn(),
        sendMeshFrame: jest.fn(async () => undefined),
      }),
    });
    await alice.joinRoom('global', [{ userId: 'alice', stageName: 'Alice' }, { userId: 'bob', stageName: 'Bob', epoch: 'run-1' }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const callsBefore = ensureConnected.mock.calls.length;

    // Same epoch again: nothing to do.
    await alice.joinRoom('global', [{ userId: 'bob', stageName: 'Bob', epoch: 'run-1' }]);
    expect(dispose).not.toHaveBeenCalled();

    // Bob's app restarted.
    await alice.joinRoom('global', [{ userId: 'bob', stageName: 'Bob', epoch: 'run-2' }]);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(disconnected).toHaveBeenCalledWith('bob');
    expect(ensureConnected.mock.calls.length).toBeGreaterThan(callsBefore);
    alice.leaveRoom();
  });

  it('recreates apparently-connected neighbor transports when a backgrounded page resumes', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
    const disposals: jest.Mock[] = [];
    const disconnected = jest.fn();
    const alice = new PeerMeshService(mockGunService(alicePair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      onNeighborDisconnected: disconnected,
      createSession: () => {
        const dispose = jest.fn();
        disposals.push(dispose);
        return {
          ensureConnected: jest.fn(async () => undefined),
          getState: () => 'connected',
          dispose,
          setOnRemoteMeshFrame: jest.fn(),
          sendMeshFrame: jest.fn(async () => undefined),
        };
      },
    });
    await alice.joinRoom('nearby:test', [
      { userId: 'alice', stageName: 'Alice' },
      { userId: 'bob', stageName: 'Bob' },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(alice.getDiagnostics().connectedNeighborCount).toBe(1);
    expect(disposals).toHaveLength(1);

    await alice.resumeRoomConnections();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(disposals[0]).toHaveBeenCalledTimes(1);
    expect(disconnected).toHaveBeenCalledWith('bob');
    expect(disposals).toHaveLength(2);
    expect(alice.getDiagnostics().connectedNeighborCount).toBe(1);
    alice.leaveRoom();
  });

  it('reconnects a neighbor whose session died after it had connected (stale connected flag)', async () => {
    jest.useFakeTimers();
    try {
      const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
      const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
      let state = 'connected';
      const ensureConnected = jest.fn(async () => { state = 'connected'; });
      const alice = new PeerMeshService(mockGunService(alicePair, users), {
        apiBase: 'http://127.0.0.1:8080',
        localUserId: 'alice',
        localStageName: 'Alice',
        createSession: () => ({
          ensureConnected,
          getState: () => state,
          setOnRemoteMeshFrame: jest.fn(),
          sendMeshFrame: jest.fn(async () => undefined),
        }),
      });
      await alice.joinRoom('global', [{ userId: 'alice', stageName: 'Alice' }, { userId: 'bob', stageName: 'Bob' }]);
      await jest.advanceTimersByTimeAsync(0);
      expect(alice.getDiagnostics().connectedNeighborCount).toBe(1);
      const callsBefore = ensureConnected.mock.calls.length;

      state = 'failed'; // e.g. Bob's phone restarted
      expect(alice.getDiagnostics().connectedNeighborCount).toBe(0);
      await jest.advanceTimersByTimeAsync(2_500);
      expect(ensureConnected.mock.calls.length).toBeGreaterThan(callsBefore);
      expect(alice.getDiagnostics().connectedNeighborCount).toBe(1);
      alice.leaveRoom();
    } finally {
      jest.useRealTimers();
    }
  });

  it('says a neighbor reconnected when its live connection was replaced, not on the first connect (stage5 HR route 2026-11-10)', async () => {
    jest.useFakeTimers();
    try {
      const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
      const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
      let state = 'connected';
      const reconnected: string[] = [];
      const connected: string[] = [];
      const alice = new PeerMeshService(mockGunService(alicePair, users), {
        apiBase: 'http://127.0.0.1:8080',
        localUserId: 'alice',
        localStageName: 'Alice',
        onNeighborReconnected: (userId) => reconnected.push(userId),
        onNeighborConnected: (userId) => connected.push(userId),
        createSession: () => ({
          ensureConnected: jest.fn(async () => { state = 'connected'; }),
          getState: () => state,
          setOnRemoteMeshFrame: jest.fn(),
          sendMeshFrame: jest.fn(async () => undefined),
        }),
      });
      await alice.joinRoom('global', [{ userId: 'alice', stageName: 'Alice' }, { userId: 'bob', stageName: 'Bob' }]);
      await jest.advanceTimersByTimeAsync(0);
      expect(alice.getDiagnostics().connectedNeighborCount).toBe(1);
      expect(reconnected).toEqual([]);

      state = 'connecting'; // the connection is being replaced
      expect(alice.getDiagnostics().connectedNeighborCount).toBe(0);
      await jest.advanceTimersByTimeAsync(2_500);
      expect(alice.getDiagnostics().connectedNeighborCount).toBe(1);
      expect(reconnected).toEqual(['bob']);
      alice.leaveRoom();
    } finally {
      jest.useRealTimers();
    }
  });

  /**
   * Content-collision regression (find-similar-people 8/9): talk ids are content-addressed
   * (computeTalkCIDv1, no authorId), so two authors who create identical content share the
   * SAME talkId with different authorIds. The body cache must be author-qualified so a remote
   * author's identical-content body does NOT clobber the local author's own cached body —
   * otherwise the author-side response/match path (resolveMeshTalkData) and talk-body-request
   * serving would return the wrong author's definition.
   */

  /**
   * Content-collision regression: a talk-response must reach BOTH authors of identical
   * content independently. Bob answers content id X authored by both Alice and Carol;
   * each author must receive Bob's response addressed to them.
   */

  /**
   * Coverage-gap fallback (find-similar-people root cause): when a room broadcast names more
   * recipients than the sender has links to, the connected overlay cannot guarantee full coverage — relay forwarding across a sparse, possibly
   * partitioned overlay can silently miss a peer. The mailbox fallback must fire even
   * when the sender's OWN K neighbors are all connected (connectedCount === neighbors.size),
   * which the original below-wanted-degree gate alone did not catch.
   * R-a step 7: asserts mailbox fallback (onMailboxFallback) fires instead of Gun rendezvous.
   */

  /**
   * Regression: onPing/onPong must expose frame.originUserId (the cryptographically-verified
   * ping/pong originator) — NOT _fromUserId (the immediate relay hop).
   *
   * Topology (sparse chain): Alice --K=1--> Bob --K=12--> Carol
   *   Alice has maxNeighbors=1 so she only connects to Bob (alphabetically first: bob < carol).
   *   Bob has default K so he connects to both Alice and Carol.
   *   Carol has default K so she also connects to Bob (bidirectional bob↔carol channel).
   *   Alice has NO direct channel to Carol.
   *
   * Expected propagation:
   *   Alice.sendPing() → sent to Bob (Alice's only neighbor)
   *   Bob receives ping, forwards to Carol (skipping Alice = fromUserId)
   *   Carol receives forwarded ping; onPing must report frame.originUserId = 'alice', NOT 'bob'
   *
   * Also verifies msgId is preserved end-to-end (forwardFrame spreads the frame without
   * generating a new msgId, preserving seen-set deduplication).
   *
   * A separate assertion covers onPong: when a pong is forwarded, the callback must receive
   * the pong sender's originUserId, not the relay's userId.  We verify this by injecting a
   * synthetic forwarded pong frame directly into Alice's handleRemoteFrame using the
   * internal session hook, exercising the same code path as a real relay.
   */
  it('onPing reports originUserId through a relay hop, msgId stable across forwarding', async () => {
    const [alicePair, bobPair, carolPair] = await Promise.all([
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
    ]) as SeaSigningPair[];
    const users = {
      alice: { pub: alicePair.pub },
      bob:   { pub: bobPair.pub },
      carol: { pub: carolPair.pub },
    };
    const network = createFakeNetwork();

    const carolPings: Array<{ originUserId: string; msgId: string }> = [];
    const alicePongs: Array<{ originUserId: string; msgId: string }> = [];

    // Alice: K=1 sparse; only connects to Bob (bob sorts before carol alphabetically).
    const alice = new PeerMeshService(mockGunService(alicePair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      createSession: network.createSession,
      onPong: (originUserId, frame) => {
        alicePongs.push({ originUserId, msgId: (frame.payload as { msgId?: string }).msgId ?? '' });
      },
    });
    // Bob: forwarding is an explicit opt-in; this test exercises that relay path.
    const bob = new PeerMeshService(mockGunService(bobPair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'bob',
      localStageName: 'Bob',
      createSession: network.createSession,
      forwardingSettings: { enabled: true, wifiForwarding: true },
    });
    // Carol: default K; connects to both Alice and Bob bidirectionally.
    // Using default K ensures carol↔bob channel exists so Bob can forward to Carol.
    const carol = new PeerMeshService(mockGunService(carolPair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'carol',
      localStageName: 'Carol',
      createSession: network.createSession,
      onPing: (originUserId, frame) => {
        carolPings.push({ originUserId, msgId: frame.msgId });
      },
    });

    const allMembers = [
      { userId: 'alice', stageName: 'Alice' },
      { userId: 'bob',   stageName: 'Bob' },
      { userId: 'carol', stageName: 'Carol' },
    ];
    // Join order matters for channel registration: Bob and Carol must register their
    // shared channel before Alice sends the ping so Bob can forward.
    await bob.joinRoom('global', allMembers);
    await carol.joinRoom('global', allMembers);
    await alice.joinRoom('global', allMembers);

    // Alice sends the ping; capture the returned msgId.
    const sentMsgId = await alice.sendPing('relay-test');

    // Wait one microtask cycle for async frame propagation through the relay.
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Carol must have received the ping with Alice as the origin (not Bob the relay).
    expect(carolPings.length).toBeGreaterThanOrEqual(1);
    // All received pings should attribute Alice as origin regardless of which hop delivered them.
    for (const ping of carolPings) {
      expect(ping.originUserId).toBe('alice');
    }

    // The msgId must be preserved through the relay hop (no re-wrapping on forwardFrame).
    expect(carolPings[0].msgId).toBe(sentMsgId);
  });

  /**
   * Companion regression: onPong must report frame.originUserId (the pong sender),
   * not the relay's userId.  Verifies the same one-line fix in handleLocalFrame for pongs.
   *
   * Uses a direct 2-peer setup (alice ↔ bob) so we can inject a synthetic pong that was
   * originally sent by a third party ('carol') but arrives via Bob.  The pong's
   * frame.originUserId is 'carol'; the delivering channel peer (fromUserId) is 'bob'.
   * Alice's onPong must see 'carol', not 'bob'.
   */
  it('onPong reports originUserId of the pong sender, not the relay hop', async () => {
    const [alicePair, bobPair, carolPair] = await Promise.all([
      SEA.pair(),
      SEA.pair(),
      SEA.pair(),
    ]) as SeaSigningPair[];
    const users = {
      alice: { pub: alicePair.pub },
      bob:   { pub: bobPair.pub },
      carol: { pub: carolPair.pub },
    };

    // Capture Alice's inbound frame hook so we can inject a synthetic pong.
    let aliceRemoteFrameHook: ((fromUserId: string, frame: P2PMeshFrame) => void | Promise<void>) | undefined;

    const alicePongs: Array<{ originUserId: string }> = [];
    const alice = new PeerMeshService(mockGunService(alicePair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      createSession: (params) => {
        // Intercept the hook registration to capture the inbound frame handler.
        const session = {
          ensureConnected: jest.fn(async () => undefined),
          setOnRemoteMeshFrame: jest.fn((hook: (fromUserId: string, frame: P2PMeshFrame) => void | Promise<void>) => {
            if (params.otherUserId === 'bob') {
              aliceRemoteFrameHook = hook;
            }
          }),
          sendMeshFrame: jest.fn(async () => undefined),
        };
        return session;
      },
      onPong: (originUserId) => { alicePongs.push({ originUserId }); },
    });

    await alice.joinRoom('global', [
      { userId: 'alice', stageName: 'Alice' },
      { userId: 'bob',   stageName: 'Bob' },
    ]);

    // Build a valid pong frame whose originUserId is 'carol', signed by carolPair.
    // This simulates a pong sent by Carol that was forwarded by Bob to Alice.
    const pongFrame: P2PMeshFrame = {
      version: 1,
      kind: 'mesh-pong',
      msgId: 'pong-msg-id-456',
      roomId: 'global',
      originUserId: 'carol',
      originPub: carolPair.pub,
      recipientUserId: 'alice',
      createdAt: new Date().toISOString(),
      ttlHops: 7,
      payload: { msgId: 'ping-msg-id-123' },
    };
    const proof = await createSignedP2PEnvelopeProof({
      pair: carolPair as SeaSigningPair,
      payload: p2pMeshFrameSigningPayload(pongFrame),
    });
    const signedPong: P2PMeshFrame = { ...pongFrame, proof };

    // Deliver the pong to Alice as if it arrived from Bob (the relay hop).
    expect(aliceRemoteFrameHook).toBeDefined();
    await aliceRemoteFrameHook!('bob', signedPong);

    // onPong must receive carol's userId (originUserId), not bob's (fromUserId / relay).
    expect(alicePongs).toHaveLength(1);
    expect(alicePongs[0].originUserId).toBe('carol');
  });

  // ── Step 2: announce frame / eligibility ───────────────────────────────────────

  it('processes one copy when direct and relayed frames arrive during signature verification', async () => {
    const alicePair = await SEA.pair() as SeaSigningPair;
    const pings: string[] = [];
    const alice = new PeerMeshService(mockGunService(alicePair, { alice: { pub: alicePair.pub } }), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'alice',
      localStageName: 'Alice',
      createSession: createFakeNetwork().createSession,
      onPing: (_from, frame) => { pings.push(frame.msgId); },
    });

    let releaseVerification = (): void => {};
    const verificationGate = new Promise<void>((resolve) => { releaseVerification = resolve; });
    const verifyOrigin = jest
      .spyOn(alice as any, 'verifyOrigin')
      .mockImplementation(async () => {
        await verificationGate;
        return true;
      });
    await alice.joinRoom('global', [{ userId: 'alice', stageName: 'Alice' }]);
    const frame: P2PMeshFrame = {
      version: 1,
      kind: 'mesh-ping',
      msgId: 'same-direct-and-relayed-frame',
      roomId: 'global',
      originUserId: 'bob',
      originPub: 'bob-pub',
      recipientUserId: 'alice',
      createdAt: new Date().toISOString(),
      ttlHops: 6,
      payload: { text: 'ping' },
    };

    const direct = (alice as any).handleRemoteFrame('bob', frame);
    const relayed = (alice as any).handleRemoteFrame('carol', frame);
    releaseVerification();
    await Promise.all([direct, relayed]);

    expect(verifyOrigin).toHaveBeenCalledTimes(1);
    expect(pings).toEqual(['same-direct-and-relayed-frame']);
    expect(alice.getDiagnostics().transport).toMatchObject({
      receivedFrames: 2,
      duplicateFramesReceived: 1,
    });
  });

  /**
   * Room-topology eligibility: a peer in a different room does NOT receive a room frame.
   *
   * Alice is in room 'room-A'; Bob is in room 'room-B'.  A mesh-ping frame carries
   * roomId='room-A', so Bob's handleRemoteFrame drops it (roomId mismatch guard).
   * The test directly delivers a frame with a mismatched roomId to Bob's session hook and
   * confirms onPing never fires.
   */
  it('a peer in a different room does not receive a room frame (roomId guard)', async () => {
    const [alicePair, bobPair] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const users = {
      alice: { pub: alicePair.pub },
      bob: { pub: bobPair.pub },
    };

    // Capture the remote frame hook Bob registers for its channel with Alice
    let bobRemoteFrameHook: ((fromUserId: string, frame: P2PMeshFrame) => void | Promise<void>) | undefined;

    const bobAnnounces: Array<{ talkId: string }> = [];
    const bob = new PeerMeshService(mockGunService(bobPair, users), {
      apiBase: 'http://127.0.0.1:8080',
      localUserId: 'bob',
      localStageName: 'Bob',
      createSession: (params) => ({
        ensureConnected: jest.fn(async () => undefined),
        setOnRemoteMeshFrame: jest.fn((hook: (fromUserId: string, frame: P2PMeshFrame) => void | Promise<void>) => {
          if (params.otherUserId === 'alice') bobRemoteFrameHook = hook;
        }),
        sendMeshFrame: jest.fn(async () => undefined),
      }),
      onPing: (_from, frame) => {
        bobAnnounces.push({ talkId: frame.msgId });
      },
    });

    // Bob joins room-B
    await bob.joinRoom('room-B', [
      { userId: 'alice', stageName: 'Alice' },
      { userId: 'bob', stageName: 'Bob' },
    ]);

    // Build a valid talk-announce frame from Alice's room-A — different room than Bob's
    const announceFrame: P2PMeshFrame = {
      version: 1,
      kind: 'mesh-ping',
      msgId: 'cross-room-announce-1',
      roomId: 'room-A',          // ← different room; Bob is in room-B
      originUserId: 'alice',
      originPub: alicePair.pub,
      createdAt: new Date().toISOString(),
      ttlHops: 6,
      payload: { text: 'ping' },
    };
    const proof = await createSignedP2PEnvelopeProof({
      pair: alicePair as SeaSigningPair,
      payload: p2pMeshFrameSigningPayload(announceFrame),
    });
    const signed: P2PMeshFrame = { ...announceFrame, proof };

    expect(bobRemoteFrameHook).toBeDefined();
    await bobRemoteFrameHook!('alice', signed);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Bob must NOT have received the announce — roomId guard drops it
    expect(bobAnnounces).toHaveLength(0);

    // The ordered-switch gap has no active room. It must fail closed too; accepting here was the
    // real-device leak where a just-left room reached the next room before joinRoom completed.
    bob.leaveRoom();
    const noRoomFrame: P2PMeshFrame = {
      ...announceFrame,
      msgId: 'no-active-room-announce-1',
      roomId: 'room-B',
      payload: announceFrame.payload,
    };
    const noRoomProof = await createSignedP2PEnvelopeProof({
      pair: alicePair as SeaSigningPair,
      payload: p2pMeshFrameSigningPayload(noRoomFrame),
    });
    await bobRemoteFrameHook!('alice', { ...noRoomFrame, proof: noRoomProof });
    expect(bobAnnounces).toHaveLength(0);
  });

  /**
   * P0 step 2 — not-self eligibility: author does not receive their own announce.
   *
   * When Alice broadcasts and is also a member of her own session (e.g. she re-joins
   * to warm up the overlay), the talk-announce handler skips frames where
   * payload.authorId === localUserId, so Alice's own onTalkAnnounce never fires.
   */

  /**
   * P0 step 2 — conditional fallback: when the sender has zero connected neighbors,
   * publishRoomTalkBodyRendezvous (Gun rendezvous write) is called as a fallback so that
   * receivers using subscribeToRoomTalkBodyRendezvous still pick up the talk body.
   *
   * This covers the regression scenario from staged specs (08-super-user-copy-talk and
   * find-similar-people) where broadcastTalk fires immediately after joinRoom, before
   * any WebRTC DataChannel has been established (connectedNeighborCount === 0).
   *
   * Verification strategy: inject onMailboxFallback callback and confirm it fires when
   * zero neighbors are connected; confirm it does NOT fire when all neighbors are connected.
   */

  /**
   * P0 step 2 — mesh flood: announce from A reaches C via relay hop through B (K=1 path).
   *
   * Topology: Alice --K=1--> Bob --K=12--> Carol
   * Alice has only Bob as a neighbor; Bob forwards the announce to Carol.
   * Carol's onTalkAnnounce must fire with Alice's authorId even though the frame
   * arrived via Bob (the relay hop).
   */

  // ── Step 3: receiver-side intake filtering at the mesh choke point ────────────

  /**
   * P0 step 3 — onTalkBody returning false keeps the body eligible for re-delivery.
   *
   * When the caller's onTalkBody callback rejects a body (returns false), the mesh
   * service must NOT record the delivery key in deliveredTalkBodyIds.  A subsequent
   * broadcast of the same talkId::authorId must call onTalkBody again.  Once the
   * callback accepts (returns true), further broadcasts are deduped.
   *
   * This exercises the choke point at peer-mesh-service.ts lines 739-741 (DataChannel
   * path) for both the flood path and the re-delivery-after-rejection path.
   */

  /**
   * Saturation gap (M4): a connected receiver that rejects a body (onTalkBody → false, e.g. a
   * filter/membership read that timed out under load) must NOT acknowledge it. An ACK would tell
   * the sender delivery succeeded and suppress the mailbox fallback, permanently dropping the body
   * even though the receiver never stored it. With the fix, the rejected recipient stays un-ACKed,
   * so the sender's mailbox fallback covers them and the talk can still be delivered (via drain).
   */

  /**
   * P0 step 3 — author-qualified delivery key: two talks with different authorIds but the
   * same talkId are gated independently. Alice accepted, Carol rejected → only Carol's copy
   * is eligible for re-delivery.
   *
   * Uses two isolated 2-node networks to avoid gossip relay duplicates (which are expected
   * when onTalkBody returns false in a multi-hop overlay).
   */

});

describe('a link through a room change (BUG-2)', () => {
  const setup = async (options: { bobKeeps?: boolean } = {}) => {
    const [alicePair, bobPair, k2, recovery] = await Promise.all([SEA.pair(), SEA.pair(), SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    const anchor = meshManifestAnchor(k2, recovery);
    const users = { alice: { pub: alicePair.pub }, bob: { pub: bobPair.pub } };
    const network = createMovableNetwork();
    const events: string[] = [];
    const heard: string[] = [];
    const make = async (userId: 'alice' | 'bob', pair: SeaSigningPair) => new PeerMeshService(mockGunService(pair, users), {
      apiBase: 'http://127.0.0.1:8080', localUserId: userId, localStageName: userId, createSession: network.createSession,
      protocolManifestController: await ProtocolManifestController.create({ anchor, runtimePolicy: meshManifestRuntimePolicy }),
      onNeighborConnected: (_other, roomId) => events.push(`${userId} up ${roomId}`),
      onNeighborDisconnected: () => events.push(`${userId} down`),
      onGraphGun: (from, _pub, raw) => heard.push(`${userId} heard ${raw} from ${from}`),
    });
    const alice = await make('alice', alicePair);
    const bob = await make('bob', bobPair);
    if (options.bobKeeps === false) {
      // A release that does not know `keepsLink`: its greeting does not say so.
      const send = (bob as any).buildFrame.bind(bob);
      (bob as any).buildFrame = (kind: string, payload: Record<string, unknown>, opts: unknown) => {
        const { keepsLink: _keepsLink, ...rest } = payload;
        return send(kind, rest, opts);
      };
    }
    const both = [{ userId: 'alice', stageName: 'alice', pub: alicePair.pub }, { userId: 'bob', stageName: 'bob', pub: bobPair.pub }];
    const ready = () => alice.isLiveNeighbor('bob') && bob.isLiveNeighbor('alice');
    await Promise.all([alice.joinRoom('first', both), bob.joinRoom('first', both)]);
    await waitUntil(ready, 10_000, () => 'linked in the first room');
    const stop = () => { alice.leaveRoom(); bob.leaveRoom(); };
    return { alice, bob, both, network, events, heard, ready, stop };
  };

  it('goes on in the next room, whoever gets there first, and is not built again', async () => {
    const t = await setup();
    expect(t.network.made).toHaveLength(2);
    t.alice.leaveRoom({ switching: true });
    await waitUntil(() => !t.bob.isLiveNeighbor('alice'), 10_000, () => 'Bob is told that Alice left');
    // Alone in the next room: no link there, and nothing of hers reaches Bob, nor his her.
    await t.alice.joinRoom('second', [t.both[0]!]);
    expect(t.alice.liveNeighborIds()).toEqual([]);
    expect(await t.alice.sendGraphGun('bob', 'too early')).toBe(false);
    expect(await t.bob.sendGraphGun('alice', 'too late')).toBe(false);
    t.bob.leaveRoom({ switching: true });
    await Promise.all([t.bob.joinRoom('second', t.both), t.alice.joinRoom('second', t.both)]);
    await waitUntil(t.ready, 10_000, () => 'linked in the second room');
    expect(t.network.made).toHaveLength(2); // the same link
    expect(t.events.filter((event) => event.endsWith('down'))).toEqual(['alice down', 'bob down']);
    expect(t.events).toEqual(expect.arrayContaining(['alice up second', 'bob up second']));
    expect(await t.alice.sendGraphGun('bob', 'hello')).toBe(true);
    await waitUntil(() => t.heard.length > 0);
    expect(t.heard).toEqual(['bob heard hello from alice']);
    t.stop();
  });

  it('is not used while only one of the two has moved, also when the roster still lists the other', async () => {
    const t = await setup();
    t.alice.leaveRoom({ switching: true });
    await waitUntil(() => !t.bob.isLiveNeighbor('alice'));
    await t.alice.joinRoom('second', t.both); // the hub lists Bob there already
    await t.bob.joinRoom('first', t.both); // and still lists Alice here
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(t.alice.isLiveNeighbor('bob')).toBe(false);
    expect(t.bob.isLiveNeighbor('alice')).toBe(false);
    expect(t.heard).toEqual([]);
    t.stop();
  });

  it('a greeting from before they left, checked only after it, does not bring them back (TEST-9)', async () => {
    const t = await setup();
    // Signatures are checked side by side: on a busy phone the older frame can be the later one.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let greetings = 0;
    const verify = (t.bob as any).verifyOrigin.bind(t.bob);
    (t.bob as any).verifyOrigin = async (frame: { kind: string }) => {
      if (frame.kind === 'protocol-manifest-summary') { greetings += 1; await held; }
      return verify(frame);
    };
    await (t.alice as any).sendProtocolManifestSummary((t.alice as any).neighbors.get('bob'));
    await waitUntil(() => greetings > 0, 10_000, () => 'her greeting is being checked');
    t.alice.leaveRoom({ switching: true });
    await waitUntil(() => !t.bob.isLiveNeighbor('alice'), 10_000, () => 'Bob is told that Alice left');
    release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await t.bob.sendGraphGun('alice', 'too late')).toBe(false);
    // The link is still there for the next room.
    await t.alice.joinRoom('second', [t.both[0]!]);
    t.bob.leaveRoom({ switching: true });
    await Promise.all([t.bob.joinRoom('second', t.both), t.alice.joinRoom('second', t.both)]);
    await waitUntil(t.ready, 10_000, () => 'linked in the second room');
    expect(t.network.made).toHaveLength(2);
    t.stop();
  });

  // C10, release test of 1.0.485 (2026-12-27): signing the greeting took longer than signing "I left".
  it('what was still being signed when they left is not sent after their goodbye (BUG-31)', async () => {
    const t = await setup();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const build = (t.alice as any).buildFrame.bind(t.alice);
    (t.alice as any).buildFrame = async (kind: string, ...rest: unknown[]) => {
      const frame = await build(kind, ...rest);
      if (kind !== 'room-left') await held;
      return frame;
    };
    const greeting = (t.alice as any).sendProtocolManifestSummary((t.alice as any).neighbors.get('bob'));
    const data = t.alice.sendGraphGun('bob', 'still being signed');
    t.alice.leaveRoom({ switching: true });
    await waitUntil(() => !t.bob.isLiveNeighbor('alice'), 10_000, () => 'Bob is told that Alice left');
    release();
    await greeting;
    expect(await data).toBe(false); // not sent, so whoever sent it knows
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await t.bob.sendGraphGun('alice', 'too late')).toBe(false);
    expect(t.heard).toEqual([]);
    // The link is still there for the next room.
    await t.alice.joinRoom('second', [t.both[0]!]);
    t.bob.leaveRoom({ switching: true });
    await Promise.all([t.bob.joinRoom('second', t.both), t.alice.joinRoom('second', t.both)]);
    await waitUntil(t.ready, 10_000, () => 'linked in the second room');
    expect(t.network.made).toHaveLength(2);
    t.stop();
  });

  it('is there again when the one who left comes back', async () => {
    const t = await setup();
    t.alice.leaveRoom({ switching: true });
    await t.alice.joinRoom('second', [t.both[0]!]);
    await waitUntil(() => !t.bob.isLiveNeighbor('alice'));
    t.alice.leaveRoom({ switching: true });
    await t.alice.joinRoom('first', t.both);
    await waitUntil(t.ready, 10_000, () => 'linked in the first room again');
    expect(t.network.made).toHaveLength(2);
    t.stop();
  });

  it('goes on as soon as the other one greets, before the room list has them', async () => {
    const t = await setup();
    t.alice.leaveRoom({ switching: true });
    t.bob.leaveRoom({ switching: true });
    await t.alice.joinRoom('second', [t.both[0]!]); // her list does not have Bob yet, and gets no news
    await t.bob.joinRoom('second', t.both);
    await waitUntil(t.ready, 2_000, () => 'linked before her list has Bob');
    expect(t.network.made).toHaveLength(2);
    expect(t.alice.roomMemberIds()).toEqual(['bob']);
    t.stop();
  });

  it('in Nearby and in a Place, that greeting counts as a knock', async () => {
    const t = await setup();
    t.alice.leaveRoom({ switching: true });
    t.bob.leaveRoom({ switching: true });
    const personal = { personal: true, replace: true };
    await t.alice.joinRoom('place', [t.both[0]!], personal);
    await t.bob.joinRoom('place', t.both, personal);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(t.bob.isLiveNeighbor('alice')).toBe(false); // in her list, but no reason for a link yet
    t.bob.setGraphOwed(['alice']);
    await waitUntil(t.ready, 2_000, () => 'linked when Bob has a Talk for her');
    expect(t.network.made).toHaveLength(2);
    expect(t.alice.isPinned('bob')).toBe(true);
    t.stop();
  });

  it('survives a second move before the other one has greeted', async () => {
    const t = await setup();
    t.alice.leaveRoom({ switching: true });
    await t.alice.joinRoom('second', t.both); // she greets him, but he is not there
    t.alice.leaveRoom({ switching: true });
    t.bob.leaveRoom({ switching: true });
    await Promise.all([t.alice.joinRoom('third', t.both), t.bob.joinRoom('third', t.both)]);
    await waitUntil(t.ready, 10_000, () => 'linked in the third room');
    expect(t.network.made).toHaveLength(2);
    t.stop();
  });

  it.each([['in Nearby', true], ['among contacts', false]])('a late greeting from the last room does not count in the next one: %s', async (_name, personal) => {
    const t = await setup();
    const late = await (t.alice as any).buildFrame('protocol-manifest-summary', { ...(t.alice as any).protocolManifestController.summary(), peerReady: true, keepsLink: true },
      { recipientUserId: 'bob', ttlHops: 1 });
    const verify = (t.bob as any).verifyOrigin.bind(t.bob);
    let checked: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { checked = resolve; });
    (t.bob as any).verifyOrigin = async (frame: P2PMeshFrame) => { if (frame.msgId === late.msgId) await held; return verify(frame); };
    const handling = (t.bob as any).handleRemoteFrame('alice', late); // it arrives, and Bob moves while he checks it
    t.bob.leaveRoom({ switching: true });
    await t.bob.joinRoom('second', [t.both[1]!], { personal, replace: true }); // Alice stayed in the first room
    checked();
    await handling;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(t.bob.isPinned('alice')).toBe(false);
    expect(t.bob.roomMemberIds()).not.toContain('alice');
    expect((t.bob as any).neighbors.has('alice')).toBe(false);
    t.stop();
  });

  it('a late "I left" from the last room does not touch the link in the next one', async () => {
    const t = await setup();
    const late = await (t.alice as any).buildFrame('room-left', { left: true }, { recipientUserId: 'bob', ttlHops: 1 });
    const verify = (t.bob as any).verifyOrigin.bind(t.bob);
    let checked: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { checked = resolve; });
    (t.bob as any).verifyOrigin = async (frame: P2PMeshFrame) => { if (frame.kind === 'room-left') await held; return verify(frame); };
    const handling = (t.bob as any).handleRemoteFrame('alice', late); // it arrives, and Bob moves while he checks it
    t.alice.leaveRoom({ switching: true });
    t.bob.leaveRoom({ switching: true });
    await Promise.all([t.alice.joinRoom('second', t.both), t.bob.joinRoom('second', t.both)]);
    await waitUntil(t.ready, 10_000, () => 'linked in the second room');
    checked();
    await handling;
    expect(t.ready()).toBe(true);
    t.stop();
  });

  it('is built again when it broke on the way, and when the other app does not keep links', async () => {
    const broke = await setup();
    broke.alice.leaveRoom({ switching: true });
    broke.bob.leaveRoom({ switching: true });
    for (const parked of (broke.alice as any).parked.values()) parked.neighbor.session.dispose();
    await Promise.all([broke.alice.joinRoom('second', broke.both), broke.bob.joinRoom('second', broke.both)]);
    await waitUntil(broke.ready, 10_000, () => 'linked anew after the link broke');
    expect(broke.network.made).toHaveLength(4);
    broke.stop();

    const old = await setup({ bobKeeps: false });
    old.alice.leaveRoom({ switching: true });
    expect((old.alice as any).parked.size).toBe(0);
    old.bob.leaveRoom({ switching: true });
    await Promise.all([old.alice.joinRoom('second', old.both), old.bob.joinRoom('second', old.both)]);
    await waitUntil(old.ready, 10_000, () => 'linked anew with an older app');
    old.stop();
  }, 30_000);

  it('is closed when a room is left for good, and when the time is up', async () => {
    const t = await setup();
    t.alice.leaveRoom({ switching: true });
    const session = [...(t.alice as any).parked.values()][0].neighbor.session;
    expect(session.getState()).toBe('connected');
    t.alice.leaveRoom();
    expect(session.getState()).toBe('failed');
    t.stop();

    const late = await setup();
    late.alice.leaveRoom({ switching: true });
    const parked = [...(late.alice as any).parked.values()][0];
    parked.until = Date.now() - 1;
    await late.alice.joinRoom('second', late.both);
    expect(parked.neighbor.session.getState()).toBe('failed');
    late.stop();
  });
});
