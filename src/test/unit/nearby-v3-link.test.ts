/**
 * Nearby v3 phase 2: the peer link. Lists are one-sided — Adam can have Eve on his list while Eve
 * does not have Adam — so Adam's swap must work although Eve's phone would never open the link by
 * itself. Adam knocks (signed, on Eve's own channel); Eve's gate opens her side; the swap runs over
 * the mesh as `nearby-gossip` frames; the link closes when the pins expire.
 */
import { APP_VERSION } from '../../shared/app-version';
import SEA from 'gun/sea';
import type { SeaSigningPair } from '../../shared/p2p-runtime';
import type { P2PMeshFrame } from '../../shared/p2p-mesh-protocol';
import { PeerMeshService } from '../../web/services/peer-mesh-service';
import type { WebGunService } from '../../web/services/web-gun-service';
import { createNearbyKnock, verifyNearbyKnock } from '../../shared/nearby-v3-knock';
import { GunNearbyLocalBoard, NearbyKnockGate, NearbyV3MeshLink } from '../../web/services/nearby-v3-link';
import { NearbyV3Service } from '../../core/nearby-v3-service';
import { NEARBY_V3_DEFAULTS, type NearbyV3Config } from '../../shared/nearby-v3-config';
import type { NearbyCard } from '../../shared/nearby-v3-card';
import { snapPublicLocation, type PublicLocation } from '../../shared/public-location';

const SD = snapPublicLocation({ latitude: 32.7157, longitude: -117.1611 }, 1_000);

function fakeNetwork() {
  const sessions = new Map<string, Array<{ localUserId: string; hook?: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void> }>>();
  const opened: string[] = [];
  return {
    opened,
    createSession(params: { conversationId: string; localUserId: string; otherUserId: string; onRemoteMeshFrame: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void> }) {
      const record: { localUserId: string; hook?: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void> } = {
        localUserId: params.localUserId, hook: params.onRemoteMeshFrame,
      };
      sessions.set(params.conversationId, [...(sessions.get(params.conversationId) ?? []), record]);
      opened.push(`${params.localUserId}->${params.otherUserId}`);
      return {
        ensureConnected: async () => {
          // A link is up only when both ends opened their session.
          if ((sessions.get(params.conversationId) ?? []).length < 2) throw new Error('other side has no session');
        },
        getState: () => ((sessions.get(params.conversationId) ?? []).length >= 2 ? 'connected' : 'connecting'),
        setOnRemoteMeshFrame: (hook: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void>) => { record.hook = hook; },
        sendMeshFrame: async (frame: P2PMeshFrame) => {
          for (const remote of sessions.get(params.conversationId) ?? []) {
            if (remote.localUserId !== params.localUserId) await remote.hook?.(params.localUserId, frame);
          }
        },
        dispose: () => {
          sessions.set(params.conversationId, (sessions.get(params.conversationId) ?? []).filter((entry) => entry !== record));
        },
      };
    },
  };
}

const fakeSign = async (input: {
  userId: string;
  pair: SeaSigningPair;
  point: PublicLocation;
  scope?: NearbyCard['scope'];
  lifetimeMs: number;
  countIdentity?: { countKey: string };
  scopeRevision?: number;
  now?: Date;
}): Promise<NearbyCard> => {
  const now = input.now ?? new Date();
  return {
    version: 1, kind: 'nearby-card', userId: input.userId, pub: input.pair.pub,
    countKey: input.countIdentity?.countKey ?? input.pair.pub,
    scopeRevision: input.scopeRevision ?? now.getTime(), point: input.point, traveler: false,
    scope: input.scope ?? 'nearby', issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + input.lifetimeMs).toISOString(),
    appVersion: APP_VERSION,
    proof: { pub: input.pair.pub, timestamp: now.toISOString() } as NearbyCard['proof'],
  };
};

describe('Nearby v3 knock', () => {
  it('verifies a knock only for its addressee, while fresh, with the knocker\'s own card', async () => {
    const adam = await SEA.pair() as SeaSigningPair;
    const eve = await SEA.pair() as SeaSigningPair;
    const now = new Date('2026-10-19T12:00:00Z');
    const card = await fakeSign({ userId: 'adam', pair: adam, point: SD, lifetimeMs: 60_000, now });
    const knock = await createNearbyKnock({ fromUserId: 'adam', pair: adam, toPub: eve.pub, card, now });
    expect((await verifyNearbyKnock(knock, { localPub: eve.pub, now })).ok).toBe(true);
    expect((await verifyNearbyKnock(knock, { localPub: adam.pub, now })).ok).toBe(false);
    expect((await verifyNearbyKnock(knock, { localPub: eve.pub, now: new Date(now.getTime() + 61_000) })).ok).toBe(false);
    expect((await verifyNearbyKnock({ ...knock, fromUserId: 'mallory' }, { localPub: eve.pub, now })).ok).toBe(false);
    const stolen = await fakeSign({ userId: 'eve', pair: eve, point: SD, lifetimeMs: 60_000, now });
    expect((await verifyNearbyKnock(await createNearbyKnock({ fromUserId: 'adam', pair: adam, toPub: eve.pub, card: stolen, now }), { localPub: eve.pub, now })).ok)
      .toBe(false);
  });

  it('does not open a link for a knock from an app that is too old', async () => {
    const adam = await SEA.pair() as SeaSigningPair;
    const eve = await SEA.pair() as SeaSigningPair;
    const pinned: string[] = [];
    const cards: string[] = [];
    const gate = new NearbyKnockGate({
      localPub: () => eve.pub,
      mesh: { pinPeer: (userId: string) => { pinned.push(userId); }, isPinned: () => false } as never,
      incomingLimit: () => 5,
      onCard: (card) => { cards.push(card.userId); },
    });
    const card = await fakeSign({ userId: 'adam', pair: adam, point: SD, lifetimeMs: 60_000 });
    const { appVersion: _own, ...silent } = card;
    const knock = (appVersion?: string) => createNearbyKnock({
      fromUserId: 'adam', pair: adam, toPub: eve.pub, card: appVersion ? { ...card, appVersion } : silent,
    });
    expect(await gate.receive(await knock('1.0.499'))).toBe('rejected');
    expect(await gate.receive(await knock(undefined))).toBe('rejected');
    expect([pinned, cards]).toEqual([[], []]);
    expect(await gate.receive(await knock('1.0.500'))).toBe('accepted');
    expect([pinned, cards]).toEqual([['adam'], ['adam']]);
  });

  it('calls back somebody whose knock came too late to open the link, once, and nobody who is blocked or too old', async () => {
    const [adam, eve] = [await SEA.pair() as SeaSigningPair, await SEA.pair() as SeaSigningPair];
    let nowMs = Date.now();
    const pinned: string[] = [];
    const missed: Array<[string, number]> = [];
    const gate = new NearbyKnockGate({
      localPub: () => eve.pub,
      mesh: { pinPeer: (userId: string) => { pinned.push(userId); }, isPinned: () => false } as never,
      incomingLimit: () => 5,
      isBlocked: (userId) => userId === 'mallory',
      onMissed: (card, at) => { missed.push([card.userId, at]); },
      now: () => nowMs,
    });
    const at = nowMs;
    const knock = async (userId: string, card = true) => createNearbyKnock({
      fromUserId: userId, pair: adam, toPub: eve.pub, now: new Date(at),
      card: card ? await fakeSign({ userId, pair: adam, point: SD, lifetimeMs: 900_000 }) : null,
    });
    const knocks = [await knock('adam'), await knock('adam'), await knock('mallory'), await knock('nocard', false)];
    nowMs += 9 * 60_000;
    expect(await Promise.all([gate.receive(knocks[2]), gate.receive(knocks[3])])).toEqual(['rejected', 'rejected']);
    expect(await gate.receive(knocks[0])).toBe('missed');
    expect(await gate.receive(knocks[1])).toBe('rejected');
    expect([pinned, missed]).toEqual([[], [['adam', at]]]);
    nowMs += 3 * 60_000;
    expect(await gate.receive(await knock('adam'))).toBe('rejected');
  });

  it('opens the link for a knock, skips blocked people and stops at the incoming limit', async () => {
    const eve = await SEA.pair() as SeaSigningPair;
    const pins: string[] = [];
    const gate = new NearbyKnockGate({
      localPub: () => eve.pub,
      mesh: { pinPeer: (userId) => { pins.push(userId); }, isPinned: (userId) => pins.includes(userId) },
      incomingLimit: () => 1,
      isBlocked: (userId) => userId === 'mallory',
    });
    const knock = async (userId: string) => {
      const pair = await SEA.pair() as SeaSigningPair;
      return gate.receive(await createNearbyKnock({ fromUserId: userId, pair, toPub: eve.pub, card: null }));
    };
    expect(await knock('mallory')).toBe('rejected');
    expect(await knock('adam')).toBe('accepted');
    expect(await knock('bob')).toBe('busy');
    expect(pins).toEqual(['adam']);
  });
});

describe('Nearby v3 swap over the mesh with one-sided lists', () => {
  it('lets Adam swap with Eve although Eve does not have Adam on her list, then closes the link', async () => {
    const net = fakeNetwork();
    const config: NearbyV3Config = { ...NEARBY_V3_DEFAULTS, capacity: 8 };
    const pairs = { adam: await SEA.pair() as SeaSigningPair, eve: await SEA.pair() as SeaSigningPair };
    let nowMs = Date.parse('2026-10-19T12:00:00Z');
    const phones: Record<string, { mesh: PeerMeshService; service: NearbyV3Service; gate: NearbyKnockGate }> = {};
    const hubCards: NearbyCard[] = [];
    for (const name of ['adam', 'eve'] as const) {
      const pair = pairs[name];
      const gun = { getStoredPair: () => pair, getPublicUser: async () => undefined } as unknown as WebGunService;
      const mesh = new PeerMeshService(gun, {
        apiBase: 'http://127.0.0.1:1',
        localUserId: name,
        localStageName: name,
        personalRoster: true,
        createSession: net.createSession as never,
        knockPeer: async (peer) => {
          const other = phones[peer.userId]!;
          await other.gate.receive(await createNearbyKnock({ fromUserId: name, pair, toPub: peer.pub, card: phones[name]!.service.card() }));
        },
        onNearbyGossip: (_fromUserId, fromPub, message) => phones[name]!.service.handleMessage(fromPub, message),
      });
      const service = new NearbyV3Service({
        config: () => config,
        identity: () => ({ userId: name, pair }),
        position: () => ({ point: SD, traveler: false, scope: 'nearby' }),
        hub: {
          heartbeat: async (card) => { hubCards.push(card); },
          // Eve asks the hub first, when it knows nobody; Adam asks after Eve's heartbeat.
          introductions: async (input) => hubCards.filter((card) => card.pub !== input.excludePub),
        },
        link: new NearbyV3MeshLink(mesh),
        sign: fakeSign as never,
        verify: async () => true,
        now: () => nowMs,
        log: () => undefined,
      });
      const gate = new NearbyKnockGate({ localPub: () => pair.pub, mesh, incomingLimit: () => config.incomingConnections });
      phones[name] = { mesh, service, gate };
      await mesh.joinRoom('nearby-v3', [], { replace: true });
    }
    const { adam, eve } = phones as Record<'adam' | 'eve', (typeof phones)[string]>;
    // Eve's list must stay empty until the swap: stop her re-asking the hub.
    await eve!.service.tick();
    hubCards.splice(0);
    hubCards.push(eve!.service.card()!);
    expect(eve!.service.entries()).toHaveLength(0);

    await adam!.service.tick();
    expect(adam!.service.entries().map((entry) => entry.card.pub)).toEqual([pairs.eve.pub]);
    // Adam's first tick ran the swap: Eve learned Adam's card through it.
    expect(eve!.service.entries().map((entry) => entry.card.pub)).toEqual([pairs.adam.pub]);
    expect(net.opened).toEqual(expect.arrayContaining(['adam->eve', 'eve->adam']));

    // Once the pins expire, both sides close the link.
    nowMs += 120_000;
    adam!.mesh.unpinPeer('eve');
    eve!.mesh.unpinPeer('adam');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(adam!.mesh.getDiagnostics().neighborCount).toBe(0);
    expect(eve!.mesh.getDiagnostics().neighborCount).toBe(0);
    adam!.mesh.leaveRoom();
    eve!.mesh.leaveRoom();
  });
});

describe('Nearby v3 knocks back', () => {
  it('knocks back after a stale knock, never after a fresh one', async () => {
    // Found by web e2e 02-multi-user-headcount: a returning user read knocks sent while it was away,
    // took them for "they are opening their side", never knocked back, and nobody answered.
    const net = fakeNetwork();
    const knocked: string[] = [];
    const pair = await SEA.pair() as SeaSigningPair;
    const gun = { getStoredPair: () => pair, getPublicUser: async () => undefined, getPrivate: async () => null, putPrivate: async () => undefined } as unknown as WebGunService;
    const eve = new PeerMeshService(gun, {
      apiBase: 'http://127.0.0.1:1',
      localUserId: 'eve',
      localStageName: 'eve',
      createSession: net.createSession as never,
      knockPeer: async (peer) => { knocked.push(peer.userId); },
    });
    await eve.joinRoom('nearby-v3', [], { replace: true, personal: true });
    const [adam, bob] = await Promise.all([SEA.pair(), SEA.pair()]) as SeaSigningPair[];
    eve.pinPeer('adam', adam!.pub, 60_000, { fromKnock: true, knockedAtMs: Date.now() - 30_000 });
    eve.pinPeer('bob', bob!.pub, 60_000, { fromKnock: true, knockedAtMs: Date.now() });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(knocked).toContain('adam');
    expect(knocked).not.toContain('bob');
    eve.leaveRoom();
  });
});

describe('Nearby v3 broadcast loop', () => {
  it('opens the links to people close by before the others (NEAR-1)', async () => {
    const pair = await SEA.pair() as SeaSigningPair;
    const gun = { getStoredPair: () => pair, getPublicUser: async () => undefined, getPrivate: async () => null, putPrivate: async () => undefined } as unknown as WebGunService;
    const close = new Set<string>();
    const mesh = new PeerMeshService(gun, {
      apiBase: 'http://127.0.0.1:1', localUserId: 'adam', localStageName: 'adam', authoritativeDirectTalkDelivery: true,
      personalConcurrency: () => ({ initial: 2, max: 2 }), createSession: fakeNetwork().createSession as never, closeUserIds: () => close,
    });
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const members = ids.map((userId) => ({ userId, stageName: userId, pub: `pub-${userId}` }));
    await mesh.joinRoom('nearby-v3', members, { replace: true, personal: true });
    mesh.setGraphOwed(ids);
    const next = () => (mesh as any).selectNeighbors(members, 8).map((member: { userId: string }) => member.userId);
    expect(next()).toEqual(['a', 'b']);
    close.add('d');
    expect(next()).toEqual(['d', 'a']);
    mesh.leaveRoom();
  });

  it('opens a link to everyone the graph owes a Talk, a few at a time, although nobody lists the sender', async () => {
    const net = fakeNetwork();
    const names = ['adam', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
    const pairs = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await SEA.pair() as SeaSigningPair])));
    const privateStore = () => {
      const values = new Map<string, unknown>();
      return { getPrivate: async (key: string) => values.get(key) ?? null, putPrivate: async (key: string, value: unknown) => { values.set(key, value); } };
    };
    const meshes: Record<string, PeerMeshService> = {};
    const gates: Record<string, NearbyKnockGate> = {};
    const delivered: string[] = [];
    let mostLinks = 0;
    // Adam's clock, moved on below to let the warm links expire.
    let skewMs = 0;
    // A person reads Adam's log once linked (OPEN-106): then the graph owes them nothing more.
    const owed = new Set(names.slice(1));
    for (const name of names) {
      const pair = pairs[name]!;
      const gun = { getStoredPair: () => pair, getPublicUser: async () => undefined, ...privateStore() } as unknown as WebGunService;
      meshes[name] = new PeerMeshService(gun, {
        apiBase: 'http://127.0.0.1:1',
        localUserId: name,
        localStageName: name,
        authoritativeDirectTalkDelivery: true,
        personalConcurrency: () => ({ initial: 2, max: 3 }),
        createSession: net.createSession as never,
        knockPeer: async (peer) => {
          await gates[peer.userId]!.receive(await createNearbyKnock({ fromUserId: name, pair, toPub: peer.pub, card: null }));
        },
        ...(name === 'adam' ? {
          now: () => Date.now() + skewMs,
          onNeighborConnected: (userId: string) => {
            if (!owed.delete(userId)) return;
            delivered.push(userId);
            setTimeout(() => meshes.adam!.setGraphOwed([...owed]), 0);
          },
        } : {}),
      });
      gates[name] = new NearbyKnockGate({ localPub: () => pair.pub, mesh: meshes[name]!, incomingLimit: () => 8 });
    }
    // Adam's list holds the six; each receiver's own list is empty (one-sided).
    const list = names.slice(1).map((name) => ({ userId: name, stageName: name, pub: pairs[name]!.pub }));
    await meshes.adam!.joinRoom('nearby-v3', list, { replace: true, personal: true });
    for (const name of names.slice(1)) await meshes[name]!.joinRoom('nearby-v3', [], { replace: true, personal: true });
    // Links for a reason now: to people still owed (a delivered person's link stays warm, below).
    const owedLinks = () => [...(meshes.adam as any).neighbors.keys()].filter((id: string) => owed.has(id)).length;
    const watch = setInterval(() => { mostLinks = Math.max(mostLinks, owedLinks()); }, 5);

    meshes.adam!.setGraphOwed([...owed]);
    const deadline = Date.now() + 10_000;
    while (delivered.length < 6 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    clearInterval(watch);
    expect([...delivered].sort()).toEqual(names.slice(1));
    expect(mostLinks).toBeLessThanOrEqual(3);
    expect(meshes.adam!.getPersonalConcurrency()).toBe(3);
    // Delivered links stay open a while (the next like comes within seconds), then close.
    await (meshes.adam as any).reconcileNeighbors();
    expect(meshes.adam!.getDiagnostics().connectedNeighborCount).toBe(6);
    // Apply the final delivery before advancing the clock; its scheduled callback may not
    // have run yet and would otherwise start the warm period after the clock jump.
    meshes.adam!.setGraphOwed([...owed]);
    skewMs = 31_000;
    const closeBy = Date.now() + 5_000;
    do await (meshes.adam as any).reconcileNeighbors();
    while (meshes.adam!.getDiagnostics().neighborCount > 0 && Date.now() < closeBy && await new Promise((resolve) => setTimeout(resolve, 50, true)));
    expect(meshes.adam!.getDiagnostics().neighborCount).toBe(0);
    for (const mesh of Object.values(meshes)) mesh.leaveRoom();
  }, 20_000);

  it('opens the author\'s link when the graph owes them an answer, though the author is not on the list', async () => {
    // Found by web e2e find-similar (mailbox off): an answer went only over links already open,
    // and in personal mode none was open to the author. Answers are graph log entries now.
    const net = fakeNetwork();
    const pairs = { adam: await SEA.pair() as SeaSigningPair, carol: await SEA.pair() as SeaSigningPair };
    const answers: string[] = [];
    const gates: Record<string, NearbyKnockGate> = {};
    const meshes: Record<string, PeerMeshService> = {};
    for (const name of ['adam', 'carol'] as const) {
      const pair = pairs[name];
      const values = new Map<string, unknown>();
      const gun = {
        getStoredPair: () => pair,
        getPublicUser: async (userId: string) => (userId === 'adam' ? { id: 'adam', pub: pairs.adam.pub } : undefined),
        getPrivate: async (key: string) => values.get(key) ?? null,
        putPrivate: async (key: string, value: unknown) => { values.set(key, value); },
      } as unknown as WebGunService;
      meshes[name] = new PeerMeshService(gun, {
        apiBase: 'http://127.0.0.1:1',
        localUserId: name,
        localStageName: name,
        createSession: net.createSession as never,
        knockPeer: async (peer) => {
          await gates[peer.userId]!.receive(await createNearbyKnock({ fromUserId: name, pair, toPub: peer.pub, card: null }));
        },
        ...(name === 'carol' ? { onNeighborConnected: (userId: string) => { answers.push(`carol->${userId}`); } } : {}),
      });
      gates[name] = new NearbyKnockGate({ localPub: () => pair.pub, mesh: meshes[name]!, incomingLimit: () => 8 });
      await meshes[name]!.joinRoom('nearby-v3', [], { replace: true, personal: true });
    }
    meshes.carol!.setGraphOwed(['adam']);
    const deadline = Date.now() + 10_000;
    while (!answers.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answers).toEqual(['carol->adam']);
    for (const mesh of Object.values(meshes)) mesh.leaveRoom();
  }, 20_000);

  it('opens a link to a chosen recipient who is not on the Nearby list (a contact group)', async () => {
    // Found by web e2e isolated-02: the loop opened links only to listed people, so a Talk for
    // anyone else waited for good.
    const net = fakeNetwork();
    const pairs = { adam: await SEA.pair() as SeaSigningPair, carol: await SEA.pair() as SeaSigningPair };
    const delivered: string[] = [];
    const gates: Record<string, NearbyKnockGate> = {};
    const meshes: Record<string, PeerMeshService> = {};
    for (const name of ['adam', 'carol'] as const) {
      const pair = pairs[name];
      const values = new Map<string, unknown>();
      const gun = {
        getStoredPair: () => pair,
        // The hub's public record: how the mesh learns a contact's key.
        getPublicUser: async (userId: string) => (userId === 'carol' ? { id: 'carol', pub: pairs.carol.pub } : undefined),
        getPrivate: async (key: string) => values.get(key) ?? null,
        putPrivate: async (key: string, value: unknown) => { values.set(key, value); },
      } as unknown as WebGunService;
      meshes[name] = new PeerMeshService(gun, {
        apiBase: 'http://127.0.0.1:1',
        localUserId: name,
        localStageName: name,
        authoritativeDirectTalkDelivery: true,
        createSession: net.createSession as never,
        knockPeer: async (peer) => {
          await gates[peer.userId]!.receive(await createNearbyKnock({ fromUserId: name, pair, toPub: peer.pub, card: null }));
        },
        ...(name === 'adam' ? { onNeighborConnected: (userId: string) => { delivered.push(userId); } } : {}),
      });
      gates[name] = new NearbyKnockGate({ localPub: () => pair.pub, mesh: meshes[name]!, incomingLimit: () => 8 });
      await meshes[name]!.joinRoom('nearby-v3', [], { replace: true, personal: true });
    }
    meshes.adam!.setGraphOwed(['carol']);
    const deadline = Date.now() + 10_000;
    while (!delivered.includes('carol') && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(delivered).toEqual(['carol']);
    for (const mesh of Object.values(meshes)) mesh.leaveRoom();
  }, 20_000);
});

/** Just enough Gun: `get` walks a path, `map().on` hands over the children there are and those to come. */
function boardGun() {
  type Node = { children: Map<string, Node>; value?: unknown; readers: Array<(value: unknown, key: string) => void> };
  const node = (): Node => ({ children: new Map(), readers: [] });
  const chain = (at: Node, key = '', parent?: Node): any => ({
    get: (name: string) => {
      if (!at.children.has(name)) at.children.set(name, node());
      return chain(at.children.get(name)!, name, at);
    },
    put: (value: unknown) => { at.value = value; parent?.readers.forEach((read) => read(value, key)); },
    map: () => ({ on: (read: (value: unknown, key: string) => void) => {
      at.readers.push(read);
      for (const [name, child] of at.children) if (child.value !== undefined) read(child.value, name);
    } }),
  });
  return chain(node());
}

describe('the offline board', () => {
  // 1 public key in 64 starts with `_`; up to 1.0.395 those people were never found without internet.
  it.each(['Abc.def', '_bc.def', '-bc.def'])('shows the card of %s', (pub) => {
    const gun = boardGun();
    const seen: Array<{ pub: string }> = [];
    new GunNearbyLocalBoard(gun, (card) => { seen.push(card as { pub: string }); }).watch(SD);
    new GunNearbyLocalBoard(gun, () => undefined).post({ pub, point: SD } as unknown as NearbyCard);
    expect(seen.map((card) => card.pub)).toEqual([pub]);
  });
});
