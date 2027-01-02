/**
 * NearbyV3Service: the phone side of Nearby v3 (§3.7) — card reissue and hub heartbeat, hub
 * introductions only when the list must start over, gossip swaps over an injected link, dropping a
 * person who does not answer, the incoming limit, and the saved list across a restart.
 */
import { APP_VERSION } from '../../shared/app-version';
import { snapPublicLocation, type PublicLocation } from '../../shared/public-location';
import { NEARBY_V3_DEFAULTS, type NearbyV3Config } from '../../shared/nearby-v3-config';
import { nearbyCardShortId, type NearbyCard } from '../../shared/nearby-v3-card';
import type { SeaSigningPair } from '../../shared/p2p-runtime';
import { NearbyV3Hub as HubStore } from '../../server/services/nearby-v3-hub';
import {
  NEARBY_V3_GROUPS_STORAGE_KEY,
  NEARBY_V3_STORAGE_KEY,
  NearbyHubPresenceConflictError,
  NearbyV3Service,
  type NearbyV3Link,
  type NearbyV3Position,
} from '../../core/nearby-v3-service';
import { seededRandom } from '../support/seeded-random';
import { metersBetween } from '../../shared/active-rooms';

const START = Date.parse('2026-10-19T12:00:00Z');
const SD = snapPublicLocation({ latitude: 32.7157, longitude: -117.1611 }, 1_000);
const LA = snapPublicLocation({ latitude: 34.0522, longitude: -118.2437 }, 1_000);

/** Unsigned cards: the test injects `sign` and `verify`, so no SEA keys are needed. */
const fakeSign = async (input: {
  userId: string; pair: SeaSigningPair; stageName?: string; point: PublicLocation; traveler?: boolean;
  scope?: NearbyCard['scope']; lifetimeMs: number; countIdentity?: { countKey: string };
  scopeRevision?: number; now?: Date;
}): Promise<NearbyCard> => {
  const now = input.now ?? new Date();
  return {
    version: 1,
    kind: 'nearby-card',
    userId: input.userId,
    pub: input.pair.pub,
    countKey: input.countIdentity?.countKey ?? input.pair.pub,
    scopeRevision: input.scopeRevision ?? now.getTime(),
    ...(input.stageName ? { stageName: input.stageName } : {}),
    point: input.point,
    traveler: input.traveler === true,
    scope: input.scope ?? 'nearby',
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + input.lifetimeMs).toISOString(),
    appVersion: APP_VERSION,
    proof: { pub: input.pair.pub, timestamp: now.toISOString() } as NearbyCard['proof'],
  };
};

type Phone = {
  service: NearbyV3Service; position: NearbyV3Position; online: boolean; storage: Map<string, string>; stageName?: string;
  /** Whom its radios reach directly (NEAR-1). */
  close: string[];
  /** Nobody looks at this phone. */
  offScreen: boolean;
};

function network(config: NearbyV3Config, points: PublicLocation[], options: { seed?: number; vouching?: boolean } = {}) {
  let nowMs = START;
  const hub = new HubStore(config, nowMs);
  const phones = new Map<string, Phone>();
  const heartbeats: string[] = [];
  const random = seededRandom(options.seed ?? 3);
  let dropNext = 0;
  let linkReady = true;
  let hubDown = false;
  let failHeartbeats = 0;
  const posted: NearbyCard[] = [];
  /** Everything a phone told somebody: messages and answers to people, and what it asked the hub. */
  const told: Array<{ from: string; to: string; text: string }> = [];
  /** How many cards each answer of the hub brought. */
  const introduced: Array<{ to: string; cards: number }> = [];
  /** Who started each swap. */
  const swapsFrom: string[] = [];
  /** Rumour messages sent, and whether the receiver already knew. */
  const rumours: Array<{ from: string; to: string; known: boolean | null }> = [];
  const link: NearbyV3Link = {
    ready: () => linkReady,
    async request(to, message) {
      const phone = phones.get(to.pub);
      const from = (message as { card?: NearbyCard }).card?.pub ?? '';
      if ((message as { kind?: string }).kind === 'nearby-gossip-request') swapsFrom.push(from);
      // An offline phone reaches no one, and no one reaches it.
      if (!phone?.online || phones.get(from)?.online === false) return null;
      if (dropNext > 0) {
        dropNext -= 1;
        return null;
      }
      told.push({ from, to: to.pub, text: JSON.stringify(message) });
      const answer = await phone.service.handleMessage(from, JSON.parse(JSON.stringify(message)));
      if (answer) told.push({ from: to.pub, to: from, text: JSON.stringify(answer) });
      if ((message as { kind?: string }).kind === 'nearby-gossip-rumour') {
        rumours.push({ from, to: to.pub, known: (answer as { known?: boolean } | null)?.known ?? null });
      }
      return answer;
    },
  };
  const add = (pub: string, point: PublicLocation, storage = new Map<string, string>()) => {
    const phone = { position: { point, traveler: false, scope: 'nearby' as const }, online: true, storage, close: [] as string[], offScreen: false } as Phone;
    phone.service = new NearbyV3Service({
      config: () => config,
      identity: () => ({
        userId: `user-${pub}`,
        pair: { pub, priv: 'x' } as SeaSigningPair,
        ...(phone.stageName ? { stageName: phone.stageName } : {}),
      }),
      position: () => phone.position,
      closePubs: () => phone.close,
      offScreen: () => phone.offScreen,
      hub: {
        async heartbeat(card) {
          if (hubDown || !phone.online) throw new Error('hub unreachable');
          if (failHeartbeats > 0) {
            failHeartbeats -= 1;
            throw new Error('AbortError: signal is aborted without reason');
          }
          heartbeats.push(card.pub);
          return hub.ingest(card, nowMs);
        },
        async introductions(input) {
          if (hubDown || !phone.online) throw new Error('hub unreachable');
          told.push({ from: pub, to: 'hub', text: JSON.stringify(input) });
          const answer = hub.introductions({ ...input, now: new Date(nowMs) });
          introduced.push({ to: pub, cards: answer.cards.length });
          return answer;
        },
        ...(options.vouching ? {
          async alive(input: { pubs: string[]; scope: string }) {
            if (hubDown || !phone.online) throw new Error('hub unreachable');
            told.push({ from: pub, to: 'hub', text: JSON.stringify(input) });
            return hub.alivePubs(input.pubs, input.scope, nowMs);
          },
        } : {}),
      },
      link,
      // The board as Gun peered over a LAN: every other phone reads what one posts.
      localBoard: {
        post(card) {
          posted.push(card);
          for (const other of phones.values()) if (other !== phone && other.online) void other.service.localCard(card);
        },
        watch() {},
      },
      sign: fakeSign as never,
      verify: async (card) => (card as NearbyCard).proof?.pub === (card as NearbyCard).pub,
      storage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, value); } },
      now: () => nowMs,
      random,
      log: () => undefined,
    });
    phones.set(pub, phone);
    return phone;
  };
  points.forEach((point, i) => add(`p${i}`, point));
  return {
    hub,
    phones,
    heartbeats,
    add,
    advance(ms: number) { nowMs += ms; },
    /** The next `count` swap requests get no answer (a link still opening, a busy phone). */
    dropRequests(count: number) { dropNext = count; },
    /** The hub cannot be reached (no Internet). */
    setHubDown(down: boolean) { hubDown = down; },
    /** The next `count` heartbeats time out (a busy hub); other hub calls still work. */
    failHeartbeats(count: number) { failHeartbeats = count; },
    posted,
    told,
    introduced,
    swapsFrom,
    rumours,
    /** The mesh is between rooms: nothing can be sent. */
    setLinkReady(ready: boolean) { linkReady = ready; },
    now: () => nowMs,
    async round() {
      nowMs += config.gossipPeriodMs;
      for (const phone of phones.values()) if (phone.online) await phone.service.tick();
    },
  };
}

function config(overrides: Partial<NearbyV3Config> = {}): NearbyV3Config {
  return { ...NEARBY_V3_DEFAULTS, capacity: 8, hubCellSample: 4, swapCards: 6, ...overrides };
}

describe('NearbyV3Service', () => {
  it('does not read retired settings when an in-flight scheduled tick finishes', async () => {
    const service = network(config(), [SD]).phones.get('p0')!.service;
    let finishTick!: () => void;
    let beginTick!: () => void;
    const pendingTick = new Promise<void>((resolve) => { finishTick = resolve; });
    const started = new Promise<void>((resolve) => { beginTick = resolve; });
    const settings = jest.spyOn((service as any).deps, 'config');
    jest.spyOn(service, 'tick').mockImplementation(() => {
      beginTick();
      return pendingTick;
    });

    service.start();
    await started;
    service.stop();
    finishTick();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settings).not.toHaveBeenCalled();
  });

  it('while people keep arriving, the hub does not send the whole list again and again (BUG-60)', async () => {
    const net = network(config({ capacity: 40 }), Array.from({ length: 20 }, () => SD), { vouching: true });
    for (let i = 0; i < 3; i += 1) await net.round();
    for (const phone of net.phones.values()) expect(phone.service.entries()).toHaveLength(19);
    net.introduced.length = 0;
    for (let i = 0; i < 8; i += 1) {
      net.add(`late${i}`, SD);
      await net.round();
    }
    for (let i = 0; i < 2; i += 1) await net.round();
    for (const phone of net.phones.values()) expect(phone.service.entries()).toHaveLength(27);
    const again = net.introduced.filter((answer) => !answer.to.startsWith('late'));
    expect(again.length).toBeGreaterThan(20); // they do ask: each arrival may have made the area a crowd
    // Eight newcomers for twenty people at most; the whole list each time was more than ten times that.
    expect(again.reduce((sum, answer) => sum + answer.cards, 0)).toBeLessThanOrEqual(160);
  });

  it('people in one square all hear of a newcomer, not only the three the newcomer greets (BUG-61)', async () => {
    // One square is one public point: nobody in it is farther from the newcomer than anybody else.
    const net = network(config({ capacity: 40 }), Array.from({ length: 20 }, () => SD), { vouching: true });
    for (let i = 0; i < 3; i += 1) await net.round();
    /** News goes on from one to the next after the round itself is over. */
    const settle = async () => { for (let i = 0; i < 100; i += 1) await new Promise<void>((resolve) => setImmediate(resolve)); };
    await settle();
    net.introduced.length = 0;
    net.rumours.length = 0;
    net.add('new', SD);
    await net.round();
    await settle();
    const heard = [...net.phones].filter(([pub, phone]) => pub !== 'new' && phone.service.entries().some((entry) => entry.card.pub === 'new'));
    expect(net.introduced.map((answer) => answer.to)).toEqual(['new']); // from each other, not from the hub
    expect(heard.length).toBeGreaterThanOrEqual(17);
    expect(net.rumours.length).toBeLessThanOrEqual(4 * 20);
  });

  it('whoever the news missed is asked for once the hub counts more people than my list has (BUG-61)', async () => {
    const net = network(config({ capacity: 40 }), Array.from({ length: 5 }, () => SD), { vouching: true });
    for (let i = 0; i < 3; i += 1) await net.round();
    // Two people only the hub knows: one greets nobody, the other's app is too old to be on a list.
    const own = net.phones.get('p0')!.service.entries()[0]!.card;
    const showsUp = (pub: string, appVersion?: string) => net.hub.ingest({
      ...own, pub, countKey: pub, userId: `user-${pub}`, proof: { pub } as NearbyCard['proof'], ...(appVersion ? { appVersion } : {}),
      issuedAt: new Date(net.now()).toISOString(), expiresAt: new Date(net.now() + 15 * 60_000).toISOString(),
    }, net.now());
    net.introduced.length = 0;
    // My own next card goes out within three minutes; its answer has the count.
    const rounds = async (count: number) => {
      for (let i = 0; i < count; i += 1) {
        showsUp('quiet');
        showsUp('old', '1.0.381');
        await net.round();
      }
    };
    await rounds(8);
    for (const phone of net.phones.values()) {
      expect(phone.service.entries().map((entry) => entry.card.pub)).toContain('quiet');
      expect(phone.service.entries()).toHaveLength(5);
    }
    // The one who never gets on a list is not asked for again and again: the counts stay as they are.
    net.introduced.length = 0;
    await rounds(20);
    expect(net.introduced).toEqual([]);
  });

  it('heartbeats a signed card, starts from the hub\'s introductions and fills the list by gossip', async () => {
    const points = Array.from({ length: 20 }, () => SD);
    const net = network(config(), points);
    for (const phone of net.phones.values()) await phone.service.tick();
    expect(net.hub.online(net.now())).toBe(20);
    for (let i = 0; i < 6; i += 1) await net.round();
    for (const phone of net.phones.values()) expect(phone.service.entries()).toHaveLength(8);
  });

  it('reissues its card only when due or when the point changes, and searches again after a move', async () => {
    const cfg = config();
    const net = network(cfg, [SD, SD, LA]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p2 = net.phones.get('p2')!;
    const firstRevision = p2.service.card()!.scopeRevision;
    expect(net.heartbeats.filter((pub) => pub === 'p2')).toHaveLength(1);
    await net.round();
    expect(net.heartbeats.filter((pub) => pub === 'p2')).toHaveLength(1);
    net.advance(cfg.cardReissueMs);
    await p2.service.tick();
    expect(net.heartbeats.filter((pub) => pub === 'p2')).toHaveLength(2);
    expect(p2.service.card()!.scopeRevision).toBe(firstRevision);
    // The selected cell is sparse, so the first page falls back to the nearest global identities.
    expect(p2.service.entries().map((entry) => entry.card.pub).sort()).toEqual(['p0', 'p1']);
    p2.position = { ...p2.position, point: SD };
    await p2.service.refresh();
    expect(net.heartbeats.filter((pub) => pub === 'p2')).toHaveLength(3);
    expect(p2.service.card()!.scopeRevision).toBeGreaterThan(firstRevision);
    expect(p2.service.card()!.point).toEqual(SD);
    expect(p2.service.entries()[0]!.key.distanceMeters).toBe(0);
  });

  it('retries a failed heartbeat on the next pass instead of waiting for the next reissue', async () => {
    // A full list makes no other hub call, so nothing else would bring the card back.
    const cfg = config({ capacity: 2 });
    const net = network(cfg, [SD, SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    for (let i = 0; i < 3; i += 1) await net.round();
    const p0 = net.phones.get('p0')!;
    expect(p0.service.entries()).toHaveLength(2);
    const sent = () => net.heartbeats.filter((pub) => pub === 'p0').length;
    const before = sent();
    // The reissue's heartbeat times out ...
    net.advance(cfg.cardReissueMs);
    net.failHeartbeats(1);
    await p0.service.tick();
    expect(sent()).toBe(before);
    // ... and the next pass (one gossip period, not another reissue period) sends it again.
    await net.round();
    expect(sent()).toBe(before + 1);
    // Once accepted (plus the one "back online" announce), it stops until the next reissue.
    await net.round();
    const settled = sent();
    await net.round();
    await net.round();
    expect(sent()).toBe(settled);
  });

  it('adopts a linked peer revision for the same scope and becomes a live writer', async () => {
    const cfg = config();
    const revisions: number[] = [];
    const acceptedRevision = START + 10;
    const service = new NearbyV3Service({
      config: () => cfg,
      identity: () => ({ userId: 'user-member', pair: { pub: 'member', priv: 'x' } as SeaSigningPair }),
      position: () => ({ point: SD, traveler: false, scope: 'nearby' }),
      hub: {
        async heartbeat(card) {
          revisions.push(card.scopeRevision);
          if (revisions.length === 1) {
            throw new NearbyHubPresenceConflictError(acceptedRevision, 'nearby', SD);
          }
        },
        async introductions() { return []; },
      },
      link: { request: async () => null },
      sign: fakeSign as never,
      verify: async () => true,
      now: () => START,
      log: () => undefined,
    });

    await service.tick();

    expect(revisions).toEqual([START, acceptedRevision]);
    expect(service.card()?.scopeRevision).toBe(acceptedRevision);
    expect(service.isHubReachable()).toBe(true);
  });

  it('announces a newcomer to the three nearest people at once', async () => {
    const net = network(config(), [SD, SD, SD, SD]);
    const [p0, p1, p2, p3] = ['p0', 'p1', 'p2', 'p3'].map((pub) => net.phones.get(pub)!);
    // The first three know each other; the fourth arrives later.
    for (const phone of [p0, p1, p2]) await phone.service.tick();
    for (const phone of [p0, p1, p2]) await phone.service.tick();
    await p3!.service.tick();
    for (const phone of [p0, p1, p2]) {
      expect(phone!.service.entries().map((entry) => entry.card.pub)).toContain('p3');
    }
  });

  it('sends a renamed card to the nearest person at once, not at the next period', async () => {
    const net = network(config(), [SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!;
    const p1 = net.phones.get('p1')!;
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
    // Renamed seconds after boot (found by web e2e 00e): the peer showed the boot-time name.
    net.advance(1_000);
    p1.stageName = 'JerryOv';
    await p1.service.refresh();
    expect(p0.service.entries()[0]!.card.stageName).toBe('JerryOv');
  });

  it('off screen with nobody near, it searches only when its card goes out anyway; a newcomer finds it at once (FEAT-12)', async () => {
    const net = network(config(), [SD]);
    const alone = net.phones.get('p0')!;
    const searches = () => net.told.filter((entry) => entry.from === 'p0' && entry.to === 'hub').length;
    const hour = async () => { const [from, sent] = [searches(), net.heartbeats.length]; for (let i = 0; i < 120; i += 1) await net.round(); return [searches() - from, net.heartbeats.length - sent]; };
    await alone.service.tick();
    expect(await hour()).toEqual([120, 20]);
    alone.offScreen = true;
    expect(await hour()).toEqual([20, 20]);
    const newcomer = net.add('new', SD);
    await newcomer.service.tick();
    expect(alone.service.entries().map((entry) => entry.card.pub)).toEqual(['new']);
    // They leave again. Looked at, it searches at once, not with its next card.
    newcomer.online = false;
    for (let i = 0; i < 60; i += 1) await net.round();
    expect(alone.service.entries()).toEqual([]);
    let before = searches();
    while (searches() === before) await net.round();
    before = searches();
    await net.round();
    expect(searches()).toBe(before);
    alone.offScreen = false;
    await alone.service.refresh();
    expect(searches()).toBe(before + 1);
  });

  it('calls back somebody who knocked while nothing could reach it: each is on the other\'s list again (FEAT-12)', async () => {
    const net = network(config(), [SD, SD]);
    const [adam, eve] = [net.phones.get('p0')!, net.phones.get('p1')!];
    for (const phone of [adam, eve]) { phone.service.start(); await phone.service.tick(); }
    try {
      await net.round();
      const knockedAt = net.now();
      const card = adam.service.card()!;
      // Eve's line is dead: Adam's swaps stay unanswered and he takes her off his list.
      eve.online = false;
      await adam.service.probe('p1');
      expect(adam.service.entries()).toEqual([]);
      eve.online = true;
      net.advance(8 * 60_000);
      const swaps = net.swapsFrom.length;
      await eve.service.callBack(card, knockedAt);
      expect(adam.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
      expect(eve.service.entries().map((entry) => entry.card.pub)).toEqual(['p0']);
      expect(net.swapsFrom.length).toBe(swaps + 1);
      // Told twice, or in contact since: no second call.
      await eve.service.callBack(card, knockedAt);
      expect(net.swapsFrom.length).toBe(swaps + 1);
    } finally { adam.service.stop(); eve.service.stop(); }
  });

  it('puts a knocker on the list from the card in the knock, before any link is up', async () => {
    const net = network(config(), [SD]);
    const p0 = net.phones.get('p0')!;
    await p0.service.tick();
    expect(p0.service.entries()).toHaveLength(0);
    const knocker = net.add('k', SD);
    p0.online = false; // the knocker's own announce cannot reach p0: the link is not up yet
    await knocker.service.tick();
    p0.online = true;
    expect(p0.service.entries()).toHaveLength(0);
    await p0.service.offerCard(knocker.service.card()!);
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['k']);
  });

  it('keeps a person after one silent swap, and drops them after two in a row', async () => {
    // Found by web e2e isolated-02: under load a swap that had to open a new link timed out, and
    // dropping at once emptied six live phones' lists one by one.
    const net = network(config({ capacity: 1 }), [SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!;
    net.dropRequests(1);
    await p0.service.gossipNow();
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
    net.dropRequests(2);
    await p0.service.gossipNow();
    expect(p0.service.entries()).toHaveLength(0);
  });

  it('never holds more than C, and a move to another point starts at group 1 again', async () => {
    const net = network(config({ capacity: 4 }), Array.from({ length: 12 }, () => SD));
    for (let i = 0; i < 6; i += 1) await net.round();
    const p0 = net.phones.get('p0')!;
    expect(p0.service.entries()).toHaveLength(4);
    await p0.service.meetNewPeople();
    for (let i = 0; i < 6; i += 1) await net.round();
    expect(p0.service.entries()).toHaveLength(4); // a new group, not a bigger one
    expect(p0.service.groupInfo().group).toBe(2);
    p0.position = { ...p0.position, point: LA };
    await p0.service.refresh();
    expect(p0.service.groupInfo().group).toBe(1);
  });

  it('does not count swaps it could not send while the mesh was between rooms, and announces after', async () => {
    // Found on real phones (native-app/38): right after re-entering Nearby the mesh had not joined
    // yet, both announce swaps "failed" in 0 ms, and a live person was dropped and tombstoned.
    const net = network(config(), [SD, SD]);
    const p0 = net.phones.get('p0')!;
    const p1 = net.phones.get('p1')!;
    await p0.service.tick();
    net.setLinkReady(false);
    await p1.service.refresh();
    expect(p1.service.stats().failedSwaps).toBe(0);
    expect(p0.service.entries()).toHaveLength(0);
    net.setLinkReady(true);
    await p1.service.tick();
    expect(p1.service.entries().map((entry) => entry.card.pub)).toEqual(['p0']);
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
  });

  it('takes back a dropped person at once when they reach me directly (proof they are alive)', async () => {
    const net = network(config(), [SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!;
    const p1 = net.phones.get('p1')!;
    p0.service.reportUnreachable('p1');
    expect(p0.service.entries()).toHaveLength(0);
    // The same card from the hub stays out (the tombstone)…
    await p0.service.offerCard({ ...p1.service.card()!, pub: 'p1' }).catch(() => undefined);
    // …offerCard is a knock, i.e. p1 itself: that is direct contact, so p1 is back.
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
    p0.service.reportUnreachable('p1');
    await p1.service.gossipNow(); // p1 swaps with p0
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
  });

  it('finds people nearby without the hub through the local board, and stops posting once it is back', async () => {
    const net = network(config(), [SD, SD, SD]);
    net.setHubDown(true);
    const [p0, p1, p2] = ['p0', 'p1', 'p2'].map((pub) => net.phones.get(pub)!);
    for (const phone of [p0, p1, p2]) await phone!.service.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const phone of [p0, p1, p2]) {
      expect(phone!.service.isHubReachable()).toBe(false);
      expect(phone!.service.entries().map((entry) => entry.card.pub).sort()).toEqual(
        ['p0', 'p1', 'p2'].filter((pub) => pub !== phone!.service.card()!.pub),
      );
    }
    const postsWhileOffline = net.posted.length;
    expect(postsWhileOffline).toBeGreaterThanOrEqual(3);
    net.setHubDown(false);
    net.advance(NEARBY_V3_DEFAULTS.cardReissueMs);
    for (const phone of [p0, p1, p2]) await phone!.service.tick();
    expect(p0.service.isHubReachable()).toBe(true);
    net.advance(NEARBY_V3_DEFAULTS.gossipPeriodMs);
    for (const phone of [p0, p1, p2]) await phone!.service.tick();
    expect(net.posted.length).toBe(postsWhileOffline);
  });

  it('asks a dropped person directly when others still list them, and takes them back if they answer', async () => {
    // Release attempt 16 (2026-12-17): PH-1 dropped the C10 after two swaps failed while their link
    // was still opening, and the others' gossip could not bring it back until its next reissue
    // (3 min). A card for a tombstoned person now prompts one direct swap per gossip period: a live
    // person answers and is back at once; one who left stays out (next test).
    const net = network(config(), [SD, SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!;
    p0.service.reportUnreachable('p1');
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p2']);
    await p0.service.gossipNow(); // with p2, whose list still has p1
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(p0.service.entries().map((entry) => entry.card.pub).sort()).toEqual(['p1', 'p2']);
  });

  it('a person who left stays out although others still list them: the direct ask gets no answer', async () => {
    const net = network(config(), [SD, SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!;
    p0.service.reportUnreachable('p1');
    net.phones.get('p1')!.online = false;
    for (let round = 0; round < 3; round += 1) {
      await p0.service.gossipNow(); // with p2, whose list still has p1
      for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
      expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p2']);
    }
  });

  it('drops a person who stops answering', async () => {
    const net = network(config({ capacity: 1 }), [SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!;
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
    net.phones.get('p1')!.online = false;
    await net.round();
    expect(p0.service.entries()).toHaveLength(0);
  });

  it('does not take back a person who stopped answering until they sign a newer card', async () => {
    const cfg = config({ capacity: 1 });
    const net = network(cfg, [SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!;
    net.phones.get('p1')!.online = false;
    await net.round();
    expect(p0.service.entries()).toHaveLength(0);
    // The hub still has p1's card (within two reissue periods): p0's empty list asks again.
    await p0.service.tick();
    expect(p0.service.entries()).toHaveLength(0);
    // p1 comes back and signs a new card: p0 takes it.
    net.phones.get('p1')!.online = true;
    net.advance(cfg.cardReissueMs);
    await net.phones.get('p1')!.service.tick();
    await p0.service.tick();
    expect(p0.service.entries().map((entry) => entry.card.pub)).toEqual(['p1']);
  });

  it('a phone back from an outage rejoins at once, not at the next reissue (native-app/13)', async () => {
    const net = network(config(), [SD, SD, SD]);
    const [p0, p1, p2] = ['p0', 'p1', 'p2'].map((pub) => net.phones.get(pub)!);
    for (const phone of [p0, p1, p2]) await phone.service.tick();
    for (const phone of [p0, p1, p2]) await phone.service.tick();
    const listOf = (phone: Phone) => phone.service.entries().map((entry) => entry.card.pub).sort();
    expect(listOf(p1)).toEqual(['p0', 'p2']);

    // p0 loses its network: the others find it silent, and it finds them silent.
    p0.online = false;
    for (let i = 0; i < 12 && (listOf(p0).length || listOf(p1).includes('p0') || listOf(p2).includes('p0')); i += 1) {
      net.advance(NEARBY_V3_DEFAULTS.gossipPeriodMs);
      for (const phone of [p0, p1, p2]) await phone.service.tick();
    }
    expect(listOf(p0)).toEqual([]);
    expect(listOf(p1)).toEqual(['p2']);
    await p0.service.tick(); // an empty list asks the hub, which it cannot reach
    expect(p0.service.isHubReachable()).toBe(false);

    // Back online, well inside one reissue period: two passes put everyone back on every list.
    p0.online = true;
    net.advance(1_000);
    await p0.service.tick();
    await p0.service.tick();
    expect(p0.service.isHubReachable()).toBe(true);
    expect(listOf(p0)).toEqual(['p1', 'p2']);
    expect(listOf(p1)).toEqual(['p0', 'p2']);
    expect(listOf(p2)).toEqual(['p0', 'p1']);
  });

  it('swaps less often while nothing changes, and at the regular period again after a change (OPEN-124)', async () => {
    // Each swap on a phone opens a WebRTC link (a link stays warm only 30 s): four idle phones
    // swapping every 30 s opened about one new link a minute per neighbour.
    const cfg = config();
    const net = network(cfg, [SD, SD, SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    for (let i = 0; i < 4; i += 1) await net.round();
    const idleSwaps = async (minutes: number, pub: string) => {
      const before = net.swapsFrom.filter((from) => from === pub).length;
      for (let t = 0; t < minutes * 6; t += 1) {
        net.advance(10_000);
        for (const phone of net.phones.values()) if (phone.online) await phone.service.tick();
      }
      return net.swapsFrom.filter((from) => from === pub).length - before;
    };
    await idleSwaps(5, 'p0'); // settle into the quiet period
    // 30 minutes idle: every 30 s would be 60 swaps; the cap for four people is 100 s (18).
    expect(await idleSwaps(30, 'p0')).toBeLessThanOrEqual(20);
    // Nobody expired meanwhile: cards are reissued every 3 min and still spread in time.
    for (const phone of net.phones.values()) expect(phone.service.entries()).toHaveLength(3);

    // Someone new arrives: swaps go back to the regular period at once.
    const newcomer = net.add('p4', SD);
    await newcomer.service.tick();
    expect(await idleSwaps(1, 'p0')).toBeGreaterThanOrEqual(1);
    for (const phone of net.phones.values()) expect(phone.service.entries()).toHaveLength(4);
  });

  it('an answered swap counts as my own: a pair does not swap with each other twice (OPEN-124)', async () => {
    // A swap trades cards both ways, and each one costs both phones a knock and a WebRTC link.
    const cfg = config();
    const net = network(cfg, [SD, SD, SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    for (let i = 0; i < 4; i += 1) await net.round();
    const idle = async (minutes: number) => {
      const before = net.swapsFrom.length;
      for (let t = 0; t < minutes * 6; t += 1) {
        net.advance(10_000);
        for (const phone of net.phones.values()) if (phone.online) await phone.service.tick();
      }
      return net.swapsFrom.length - before;
    };
    await idle(5);
    const swaps = await idle(30);
    expect(swaps).toBeLessThanOrEqual(40); // 48 when each side swapped on its own clock
    // Cards are reissued every 3 min and still reach everyone in time.
    for (const phone of net.phones.values()) expect(phone.service.entries()).toHaveLength(3);
  });

  it('online, the hub vouches for who is listed: an idle area swaps only every 10 min (OPEN-124)', async () => {
    const cfg = config();
    const net = network(cfg, [SD, SD, SD, SD], { vouching: true });
    for (const phone of net.phones.values()) await phone.service.tick();
    for (let i = 0; i < 4; i += 1) await net.round();
    const idle = async (minutes: number) => {
      const before = net.swapsFrom.length;
      for (let t = 0; t < minutes * 6; t += 1) {
        net.advance(10_000);
        for (const phone of net.phones.values()) if (phone.online) await phone.service.tick();
      }
      return net.swapsFrom.length - before;
    };
    await idle(5);
    const rumoursBefore = net.rumours.length;
    const swaps = await idle(60);
    // Four phones, one repair swap each per 10 min (32 in 30 min when gossip kept cards alive).
    expect(swaps).toBeLessThanOrEqual(26);
    // Cards expire after 15 min, yet nobody fell off: the hub vouched for them.
    for (const phone of net.phones.values()) expect(phone.service.entries()).toHaveLength(3);
    expect(net.rumours.length).toBe(rumoursBefore); // no news, no rumours

    // Someone leaves without a word: the hub's lease lapses and the others drop them by the next check.
    net.phones.get('p3')!.online = false;
    await idle(7);
    // The next check now instead of within 5 minutes, as the phone journeys do (native-app/54).
    await net.phones.get('p0')!.service.aliveCheckNow();
    expect(net.phones.get('p0')!.service.entries().map((entry) => entry.card.pub).sort()).toEqual(['p1', 'p2']);
    await idle(5);
    for (const pub of ['p0', 'p1', 'p2']) {
      expect(net.phones.get(pub)!.service.entries().map((entry) => entry.card.pub).sort()).toEqual(['p0', 'p1', 'p2'].filter((p) => p !== pub));
    }
  });

  // 1, 5 and 16: the person at the end of the row was left out until a chance swap.
  it.each([3, 1, 5, 16])('a newcomer spreads as a rumour to the people it matters to, and stops there (OPEN-124), layout %i', async (seed) => {
    const cfg = config({ capacity: 8 });
    // 24 people in a row about 1.5 km apart; each list holds its 8 nearest.
    const at = (i: number) => snapPublicLocation({ latitude: 32.70 + i * 0.0135, longitude: -117.16 }, 1_000);
    const net = network(cfg, Array.from({ length: 24 }, (_, i) => at(i)), { vouching: true, seed });
    for (const phone of net.phones.values()) await phone.service.tick();
    for (let i = 0; i < 30; i += 1) await net.round();
    const minutes = async (count: number) => {
      for (let t = 0; t < 6 * count; t += 1) {
        net.advance(10_000);
        for (const phone of net.phones.values()) await phone.service.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    await minutes(15);
    const rumoursBefore = net.rumours.length;
    const swapsBefore = net.swapsFrom.length;
    // A newcomer near one end of the row.
    const newcomer = net.add('new', at(3.5));
    await newcomer.service.tick();
    await minutes(1);
    // Who should hold them: everyone with the newcomer among their 8 nearest.
    const dist = (a: PublicLocation, b: PublicLocation) => metersBetween(a, b);
    const belongs = [...net.phones.keys()].filter((pub) => pub !== 'new').filter((pub) => {
      const me = net.phones.get(pub)!.position.point;
      const others = [...net.phones.entries()].filter(([other]) => other !== pub).map(([, phone]) => dist(me, phone.position.point)).sort((a, b) => a - b);
      return dist(me, newcomer.position.point) <= others[cfg.capacity - 1]!;
    });
    const holders = [...net.phones.keys()].filter((pub) => pub !== 'new'
      && net.phones.get(pub)!.service.entries().some((entry) => entry.card.pub === 'new'));
    expect(holders.sort()).toEqual(belongs.sort());
    expect(belongs.length).toBeLessThan(23);
    const rumours = net.rumours.slice(rumoursBefore);
    // About two per holder, and hardly any to people it does not concern.
    expect(rumours.length).toBeLessThanOrEqual(2 * holders.length + 4);
    // A phone judges the edge from its own list only, so a few reach the next person out, who answers
    // "known" (the card does not make their list) and stops it.
    const outside = rumours.filter((rumour) => !belongs.includes(rumour.to));
    expect(outside.length).toBeLessThanOrEqual(6);
    expect(outside.every((rumour) => rumour.known === true)).toBe(true);
    console.log(`[rumour] ${holders.length} holders, ${rumours.length} rumours, ${outside.length} past the edge, ${net.swapsFrom.length - swapsBefore} swaps`);
    // The arrival did not send the area back to fast swaps: the newcomer's three, plus repairs due.
    expect(net.swapsFrom.length - swapsBefore).toBeLessThanOrEqual(3 + 6);
    const settled = net.rumours.length;
    await minutes(5);
    expect(net.rumours.length).toBe(settled);
  });

  it('swaps with everybody once before anybody again', async () => {
    const at = (i: number) => snapPublicLocation({ latitude: 32.70 + i * 0.0135, longitude: -117.16 }, 1_000);
    const net = network(config({ capacity: 8 }), Array.from({ length: 6 }, (_, i) => at(i)));
    for (const phone of net.phones.values()) await phone.service.tick();
    for (let i = 0; i < 10; i += 1) await net.round();
    const me = net.phones.get('p0')!.service;
    const asked: string[] = [];
    const link = (me as unknown as { deps: { link: NearbyV3Link } }).deps.link;
    (me as unknown as { deps: { link: NearbyV3Link } }).deps.link = {
      ...link,
      request: (to, message, timeoutMs) => {
        if ((message as { kind?: string }).kind === 'nearby-gossip-request') asked.push(to.pub);
        return link.request(to, message, timeoutMs);
      },
    };
    const start = me.stats().swaps;
    for (let i = 0; i < 10; i += 1) { net.advance(1_000); await me.gossipNow(); }
    expect(me.stats().swaps - start).toBe(10);
    // Any five in a row are five different people once everyone had a turn.
    expect(new Set(asked.slice(-5)).size).toBe(5);
  });

  it('answers "busy" past its incoming limit', async () => {
    const net = network(config({ incomingConnections: 1 }), [SD, SD]);
    for (const phone of net.phones.values()) await phone.service.tick();
    const p0 = net.phones.get('p0')!.service;
    const own = net.phones.get('p1')!.service.card()!;
    const request = { kind: 'nearby-gossip-request', version: 1, card: own, digest: { version: 1, at: net.now(), entries: '' } };
    const [first, second] = await Promise.all([p0.handleMessage('p1', request), p0.handleMessage('p1', request)]);
    expect(first?.kind).toBe('nearby-gossip-reply');
    expect(second?.kind).toBe('nearby-gossip-busy');
    expect(await p0.handleMessage('someone-else', request)).toBeNull();
  });

  it('keeps its list across a restart', async () => {
    const net = network(config(), [SD, SD, SD]);
    await net.round();
    await net.round();
    const p0 = net.phones.get('p0')!;
    expect(JSON.parse(p0.storage.get(NEARBY_V3_STORAGE_KEY)!).cards).toHaveLength(2);
    // Restart while the hub has forgotten everyone: the saved list is still there.
    net.hub.clear(net.now());
    const restarted = net.add('p0', SD, p0.storage);
    await restarted.service.tick();
    expect(restarted.service.entries().map((entry) => entry.card.pub).sort()).toEqual(['p1', 'p2']);
  });
});

describe('leaving a Place while a swap hangs (phone-path J-PLACE-11)', () => {
  it('posts my new card at once instead of after the swaps time out', async () => {
    const nowMs = START;
    const cfg = config();
    const hub = new HubStore(cfg, nowMs);
    const other = await fakeSign({ userId: 'user-o', pair: { pub: 'o' } as SeaSigningPair, point: SD, scope: 'place:cafe', lifetimeMs: cfg.cardLifetimeMs, now: new Date(nowMs) });
    hub.ingest(other, nowMs);
    const pending: Array<() => void> = [];
    let left = false;
    let position: NearbyV3Position = { point: SD, traveler: false, scope: 'place:cafe' };
    const service = new NearbyV3Service({
      config: () => cfg,
      identity: () => ({ userId: 'user-me', pair: { pub: 'me', priv: 'x' } as SeaSigningPair }),
      position: () => position,
      hub: {
        async heartbeat(card) { hub.ingest(card, nowMs); },
        async introductions(input) { return hub.introductions({ ...input, now: new Date(nowMs) }).cards; },
      },
      // The other person has left: the announce swap hangs until its timeout.
      link: { request: () => (left ? Promise.resolve(null) : new Promise((resolve) => { pending.push(() => resolve(null)); })) },
      sign: fakeSign as never,
      verify: async () => true,
      now: () => nowMs,
      log: () => undefined,
    });
    const placeIntro = () => hub.introductions({ point: SD, scope: 'place:cafe', now: new Date(nowMs) }).cards.map((card) => card.pub);

    const entering = service.tick(); // posts my Place card, finds o, announces (and hangs)
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(placeIntro()).toContain('me');

    position = { point: SD, traveler: false, scope: 'nearby' };
    const leaving = service.refresh();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(placeIntro()).not.toContain('me');
    expect(service.card()?.scope).toBe('nearby');

    left = true;
    pending.forEach((resolve) => resolve());
    await Promise.all([entering, leaving]);
  });
});

describe('hiding (BUG-21)', () => {
  it('tells the hub at once, so that it no longer introduces me to people who arrive later', async () => {
    const left: string[] = [];
    let position: NearbyV3Position | null = { point: SD, traveler: false, scope: 'nearby' };
    const service = new NearbyV3Service({
      config: () => NEARBY_V3_DEFAULTS,
      identity: () => ({ userId: 'user-me', pair: { pub: 'me', priv: 'x' } as SeaSigningPair }),
      position: () => position,
      hub: {
        async heartbeat() { /* taken */ },
        async leave(card) { left.push(card.pub); throw new Error('hub unreachable'); },
        async introductions() { return []; },
      },
      link: { request: async () => null },
      sign: fakeSign as never,
      verify: async () => true,
      now: () => START,
      log: () => undefined,
    });
    await service.tick();
    expect(service.card()?.pub).toBe('me');
    expect(left).toEqual([]);

    position = null;
    await service.refresh();
    expect(service.card()).toBeNull();
    await service.tick();
    expect(left).toEqual(['me']); // once, and a hub that cannot be reached is no error
  });
});

describe('stopping while a card is on its way (BUG-35)', () => {
  const setup = () => {
    const sent: string[] = [];
    let release: Record<'sign' | 'heartbeat', () => void> = { sign: () => undefined, heartbeat: () => undefined };
    const holding = { sign: false, heartbeat: false };
    const wait = (step: 'sign' | 'heartbeat') => (holding[step] ? new Promise<void>((resolve) => { release = { ...release, [step]: resolve }; }) : Promise.resolve());
    const service = new NearbyV3Service({
      config: () => NEARBY_V3_DEFAULTS,
      identity: () => ({ userId: 'user-me', pair: { pub: 'me', priv: 'x' } as SeaSigningPair }),
      position: () => ({ point: SD, traveler: false, scope: 'nearby' }),
      hub: {
        async heartbeat() { await wait('heartbeat'); sent.push('card'); },
        async leave() { sent.push('leave'); },
        async introductions() { return []; },
      },
      link: { request: async () => null },
      sign: (async (input: never) => { await wait('sign'); return fakeSign(input); }) as never,
      verify: async () => true,
      now: () => START,
      log: () => undefined,
    });
    return { service, sent, holding, release: (step: 'sign' | 'heartbeat') => release[step]() };
  };
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

  it('sends no card that was still being signed', async () => {
    const { service, sent, holding, release } = setup();
    holding.sign = true;
    const pass = service.tick();
    await settle();
    service.stop();
    release('sign');
    await pass;
    expect(sent).toEqual([]);
  });

  it('takes back a card that reaches the hub after the goodbye', async () => {
    const { service, sent, holding, release } = setup();
    holding.heartbeat = true;
    const pass = service.tick();
    await settle();
    service.stop();
    release('heartbeat');
    await pass;
    expect(sent).toEqual(['leave', 'card', 'leave']);
  });

  it('does the same for a card that only asks for new counts, and sends none once it has stopped', async () => {
    const { service, sent, holding, release } = setup();
    await service.tick();
    holding.heartbeat = true;
    const asking = service.refreshCounts();
    await settle();
    service.stop();
    release('heartbeat');
    await asking;
    await service.refreshCounts();
    expect(sent).toEqual(['card', 'leave', 'card', 'leave']);
  });

  it('keeps the card when it was started again meanwhile', async () => {
    const { service, sent, holding, release } = setup();
    holding.heartbeat = true;
    const pass = service.tick();
    await settle();
    service.stop();
    service.start();
    release('heartbeat');
    await pass;
    expect(sent).toEqual(['leave', 'card']);
    service.stop({ leave: false });
  });
});

describe('a page whose mesh joins Nearby only when the list pushes its roster (stage2/01)', () => {
  it('pushes the roster while waiting for the mesh, so the search is not stuck', async () => {
    let nowMs = START;
    const hub = new HubStore(NEARBY_V3_DEFAULTS, nowMs);
    const searches: number[] = [];
    let meshJoined = false;
    const service = new NearbyV3Service({
      config: () => NEARBY_V3_DEFAULTS,
      identity: () => ({ userId: 'user-me', pair: { pub: 'me', priv: 'x' } as SeaSigningPair }),
      position: () => ({ point: SD, traveler: false, scope: 'nearby' }),
      hub: {
        async heartbeat(card) { hub.ingest(card, nowMs); },
        async introductions(input) { searches.push(nowMs); return hub.introductions({ ...input, now: new Date(nowMs) }).cards; },
      },
      // The app's mesh joins Nearby when the roster (my list) is pushed: onChange below.
      link: { ready: () => meshJoined, request: async () => null },
      onChange: () => { meshJoined = true; },
      sign: fakeSign as never,
      verify: async () => true,
      now: () => nowMs,
      log: () => undefined,
    });
    await service.tick();
    nowMs += 1_000;
    await service.tick();
    expect(meshJoined).toBe(true);
    // Searched on both ticks: nobody else is around, so the empty list asks the hub again.
    expect(searches.length).toBeGreaterThan(0);
  });
});

describe('telling the app about a long list (BUG-63)', () => {
  beforeEach(() => { jest.useFakeTimers({ now: START }); });
  afterEach(() => { jest.useRealTimers(); });

  async function listOf(people: number): Promise<{ service: NearbyV3Service; told: number[]; arrive: (name: string) => Promise<void> }> {
    const told: number[] = [];
    const service = new NearbyV3Service({
      config: () => NEARBY_V3_DEFAULTS,
      identity: () => ({ userId: 'user-me', pair: { pub: 'me', priv: 'x' } as SeaSigningPair }),
      position: () => ({ point: SD, traveler: false, scope: 'nearby' }),
      hub: { heartbeat: async () => undefined, introductions: async () => [] },
      link: { ready: () => true, request: async () => null },
      onChange: (entries) => { told.push(entries.length); },
      sign: fakeSign as never,
      verify: async () => true,
      now: () => Date.now(),
      log: () => undefined,
    });
    await service.tick();
    const arrive = async (name: string): Promise<void> => {
      await service.offerCard(await fakeSign({ userId: name, pair: { pub: name, priv: 'x' } as SeaSigningPair, point: SD, lifetimeMs: 900_000, now: new Date() }));
    };
    for (let index = 0; index < people; index += 1) await arrive(`p${index}`);
    jest.advanceTimersByTime(5_000);
    told.length = 0;
    return { service, told, arrive };
  }

  it('tells every change at once while the list is short', async () => {
    const { told, arrive } = await listOf(10);
    await arrive('a');
    await arrive('b');
    expect(told).toEqual([11, 12]);
  });

  it('gathers the changes of a long list, at most two seconds, and the last one is never lost', async () => {
    const { service, told, arrive } = await listOf(400);
    for (let index = 0; index < 20; index += 1) { await arrive(`new${index}`); jest.advanceTimersByTime(200); }
    expect(service.entries()).toHaveLength(420); // the list itself is never late
    jest.advanceTimersByTime(2_000);
    expect(told.at(-1)).toBe(420);
    expect(told.length).toBeLessThanOrEqual(4); // was 20
  });

  it('tells after a stop and a new start what it had not told yet', async () => {
    const { service, told, arrive } = await listOf(400);
    await arrive('first');
    await arrive('second');
    expect(told).toEqual([401]);
    service.stop({ leave: false });
    jest.advanceTimersByTime(10_000);
    expect(told).toEqual([401]);
    service.start();
    expect(told).toEqual([401, 402]);
    service.stop({ leave: false });
  });
});

describe('meeting new people in groups (§3.7)', () => {
  /** Run passes until every list stops changing. */
  async function settle(net: ReturnType<typeof network>, rounds = 12): Promise<void> {
    for (let i = 0; i < rounds; i += 1) await net.round();
  }
  const listOf = (phone: Phone) => phone.service.entries().map((entry) => entry.card.pub).sort();

  it('swaps the whole group for the next C people until everyone was met, then goes back to group 1', async () => {
    // Seven people in one square (an arena in miniature) and C = 2: my order has six others. The
    // hub's sample holds them all (a real cell samples 64; this harness heartbeats in a fixed order,
    // so a smaller sample would always be the same few).
    const net = network(config({ capacity: 2, hubCellSample: 8 }), Array.from({ length: 7 }, () => SD));
    const me = net.phones.get('p0')!;
    await settle(net);
    const group1 = listOf(me);
    expect(group1).toHaveLength(2);
    expect(me.service.groupInfo()).toEqual({ group: 1, exhausted: false, pageable: true, hasMore: true });

    const met = new Set(group1);
    for (const group of [2, 3]) {
      expect(await me.service.meetNewPeople()).toBe(true);
      await settle(net);
      const people = listOf(me);
      expect(me.service.groupInfo()).toEqual({ group, exhausted: false, pageable: true, hasMore: group < 3 });
      expect(people).toHaveLength(2);
      for (const pub of people) expect(met.has(pub)).toBe(false); // nobody from an earlier group
      for (const pub of people) met.add(pub);
    }
    expect(met.size).toBe(6); // groups 1–3 covered everyone

    // The hub says group 3 is the last: no empty group 4 (OPEN-86 E1).
    expect(await me.service.meetNewPeople()).toBe(false);
    expect(listOf(me)).toHaveLength(2);

    await me.service.backToFirstGroup();
    await settle(net);
    expect(me.service.groupInfo()).toEqual({ group: 1, exhausted: false, pageable: true, hasMore: true });
    expect(listOf(me)).toEqual(group1);
  });

  it('keeps the group across a restart the same day, and starts over at group 1 the next day', async () => {
    const cfg = config({ capacity: 2, hubCellSample: 8 });
    const net = network(cfg, Array.from({ length: 5 }, () => SD));
    const me = net.phones.get('p0')!;
    await settle(net);
    const group1 = listOf(me);
    await me.service.meetNewPeople();
    await settle(net);
    const group2 = listOf(me);
    expect(JSON.parse(me.storage.get(NEARBY_V3_GROUPS_STORAGE_KEY) || '{}')).not.toEqual({});

    // Restart: a new service on the same storage is still in group 2 and keeps group 1 off its list.
    me.online = false;
    const restarted = net.add('p0', SD, me.storage);
    await settle(net);
    expect(restarted.service.groupInfo().group).toBe(2);
    expect(listOf(restarted).some((pub) => group1.includes(pub))).toBe(false);
    expect(listOf(restarted)).toEqual(group2);

    // A new day reorders everyone: group 1 again.
    net.advance(24 * 3_600_000);
    await settle(net);
    expect(restarted.service.groupInfo()).toMatchObject({ group: 1, exhausted: false });
    expect(listOf(restarted)).toHaveLength(2);
  });

  // Release test of 1.0.487, run across 16:00 in San Diego: "6 nearby", and an empty second group.
  it('just after midnight UTC, before the next search, still brings everyone not met yet (BUG-32)', async () => {
    const cfg = config({ capacity: 2, hubCellSample: 8 });
    const net = network(cfg, Array.from({ length: 7 }, () => SD));
    await settle(net);
    net.advance(Date.parse('2026-10-20T00:00:00Z') - net.now() - 12 * cfg.gossipPeriodMs - 1_000);
    await settle(net);
    net.advance(2_000); // a new day: another order, and nobody has searched in it
    for (const [pub, phone] of net.phones) {
      const met = new Set(listOf(phone)); // on screen now; the searches of the others may have changed it
      for (const group of [2, 3]) {
        expect(await phone.service.meetNewPeople()).toBe(true);
        expect(listOf(phone).filter((other) => met.has(other))).toEqual([]);
        for (const other of listOf(phone)) met.add(other);
        expect([pub, met.size]).toEqual([pub, group * 2]);
      }
    }
  });

  it('entering a Place and coming back both start again at group 1 (§3.7 "Beyond C")', async () => {
    const net = network(config({ capacity: 1, hubCellSample: 8 }), Array.from({ length: 4 }, () => SD));
    const me = net.phones.get('p0')!;
    await settle(net);
    await me.service.meetNewPeople();
    await settle(net);
    expect(me.service.groupInfo().group).toBe(2);
    for (const phone of net.phones.values()) phone.position = { ...phone.position, scope: 'place:cafe' };
    await settle(net);
    expect(me.service.groupInfo().group).toBe(1);
    for (const phone of net.phones.values()) phone.position = { ...phone.position, scope: 'nearby' };
    await settle(net);
    expect(me.service.groupInfo().group).toBe(1);
  });
});

describe('directional eligibility with different blurred areas (OPEN-86 E2)', () => {
  const FINE = snapPublicLocation({ latitude: 32.7157, longitude: -117.1611 }, 400);
  const WIDE = snapPublicLocation({ latitude: 32.7157, longitude: -117.1611 }, 50_000);
  const listOf = (phone: Phone) => phone.service.entries().map((entry) => entry.card.pub).sort();

  it('lets a wide-area viewer list a crowded fine-area cell while that cell never lists the outsider', async () => {
    // C = 2. Four people share one 400 m cell (each sees R = 3 > C: a crowded area). One person
    // chose the 50 km size; their area contains the cell, but their own point is outside it.
    const net = network(config({ capacity: 2 }), [FINE, FINE, FINE, FINE]);
    const wide = net.add('wide', WIDE);
    for (let i = 0; i < 12; i += 1) await net.round();
    const fine = net.phones.get('p0')!;

    expect(fine.service.audienceInfo()).toMatchObject({ mode: 'area', nearby: 3, pageable: true });
    expect(wide.service.audienceInfo()).toMatchObject({ mode: 'area', nearby: 4, pageable: true });
    expect(listOf(wide).every((pub) => pub.startsWith('p'))).toBe(true);
    for (const phone of [...net.phones.values()].filter((entry) => entry !== wide)) {
      expect(listOf(phone)).not.toContain('wide');
    }

    // A card that came over the radio (the offline board) is a route, not eligibility, so neither the
    // list nor any count changes. Only somebody this phone reaches directly is close by (below).
    const before = listOf(fine);
    await fine.service.localCard(wide.service.card());
    await fine.service.offerCard(wide.service.card()!);
    expect(listOf(fine)).toEqual(before);
    expect(net.hub.ingest(fine.service.card()!, net.now())).toMatchObject({ nearby: 3, online: 5 });
    expect(net.hub.ingest(wide.service.card()!, net.now())).toMatchObject({ nearby: 4, online: 5 });
  });

  it('lists somebody close by from outside the crowded cell, and tells neither the hub nor anybody else (NEAR-1)', async () => {
    const net = network(config({ capacity: 3 }), [FINE, FINE, FINE, FINE, FINE], { vouching: true });
    const wide = net.add('wide', WIDE);
    for (let i = 0; i < 6; i += 1) await net.round();
    const fine = net.phones.get('p0')!;
    expect(fine.service.audienceInfo()).toMatchObject({ mode: 'area' });
    expect(fine.service.needsCard(undefined)).toBe(true);
    expect(fine.service.needsCard('wide')).toBe(true);

    net.told.length = 0;
    fine.close = ['wide'];
    await fine.service.localCard(wide.service.card());
    expect(listOf(fine)).toHaveLength(3);
    expect(listOf(fine)).toContain('wide');
    expect(fine.service.closeUserIds()).toEqual(new Set(['user-wide']));
    expect(fine.service.needsCard('wide')).toBe(true); // nobody else brings me their next card
    expect(fine.service.needsCard(listOf(fine).find((pub) => pub !== 'wide'))).toBe(false);

    // An hour of ordinary life: they stay, and nothing I say names them to anybody but themselves.
    for (let i = 0; i < 120; i += 1) await net.round();
    expect(listOf(fine)).toContain('wide');
    const shortId = nearbyCardShortId('wide').slice(0, 8);
    const fromMe = net.told.filter((entry) => entry.from === 'p0' && entry.to !== 'wide');
    expect(fromMe.filter((entry) => entry.to === 'hub').length).toBeGreaterThan(5);
    expect(fromMe.filter((entry) => entry.to !== 'hub').length).toBeGreaterThan(5);
    expect(fromMe.filter((entry) => entry.text.includes('wide') || entry.text.includes(shortId))).toEqual([]);
    for (const phone of net.phones.values()) if (phone !== fine && phone !== wide) expect(listOf(phone)).not.toContain('wide');
    // The counts everybody sees stay the squares' counts.
    expect(net.hub.ingest(fine.service.card()!, net.now())).toMatchObject({ nearby: 4, online: 6 });

    // They walk away: off my list at once.
    fine.close = [];
    fine.service.closeChanged();
    expect(listOf(fine)).not.toContain('wide');
    // Their place is filled by the next regular swap (every 10 min online), as after any departure.
    for (let i = 0; i < 25; i += 1) await net.round();
    expect(listOf(fine)).toHaveLength(3);
  });

  it('somebody close by who stops answering leaves the list', async () => {
    const net = network(config({ capacity: 3 }), [FINE, FINE, FINE, FINE, FINE], { vouching: true });
    const wide = net.add('wide', WIDE);
    for (let i = 0; i < 6; i += 1) await net.round();
    const fine = net.phones.get('p0')!;
    fine.close = ['wide'];
    await fine.service.localCard(wide.service.card());
    expect(listOf(fine)).toContain('wide');
    wide.online = false;
    for (let i = 0; i < 40; i += 1) await net.round();
    expect(listOf(fine)).not.toContain('wide');
  });

  it('never lets a radio card from Nearby join a Place list', async () => {
    const net = network(config({ capacity: 4 }), [SD, SD]);
    const [a, b] = [net.phones.get('p0')!, net.phones.get('p1')!];
    a.position = { ...a.position, scope: 'place:cafe' };
    a.close = ['p1'];
    for (let i = 0; i < 4; i += 1) await net.round();
    await a.service.localCard(b.service.card());
    await a.service.offerCard(b.service.card()!);
    expect(listOf(a)).toEqual([]);
  });
});
