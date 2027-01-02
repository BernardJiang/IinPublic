/**
 * Nearby v3 hub (§3.7 "The hub: counts and introductions, not lists") and the production list code
 * converging by gossip from the hub's introductions — the same check as the model's unit gate
 * (nearby-gossip-personal-lists.test.ts), on the real modules.
 */
import { APP_VERSION } from '../../shared/app-version';
import SEA from 'gun/sea';
import { buildLinkAttestation, type LinkCrypto } from '../../shared/identity-linking';
import type { SeaSigningPair } from '../../shared/p2p-runtime';
import { snapPublicLocation, type PublicLocation } from '../../shared/public-location';
import { NEARBY_V3_DEFAULTS, type NearbyV3Config } from '../../shared/nearby-v3-config';
import { createNearbyCard, nearbyCountAnchor, type NearbyCard } from '../../shared/nearby-v3-card';
import { nearbyDailyBeacon, publicPointDistanceMeters, type NearbyRankKey } from '../../shared/nearby-v3-ranking';
import { NearbyList } from '../../shared/nearby-v3-list';
import { pyramidCellIds } from '../../shared/nearby-v3-pyramid';
import { NearbyV3Hub } from '../../server/services/nearby-v3-hub';
import { seededRandom } from '../support/seeded-random';

const NOW = Date.parse('2026-10-19T12:00:00Z');
const SD = snapPublicLocation({ latitude: 32.7157, longitude: -117.1611 }, 1_000);
const LA = snapPublicLocation({ latitude: 34.0522, longitude: -118.2437 }, 1_000);

function config(overrides: Partial<NearbyV3Config> = {}): NearbyV3Config {
  return { ...NEARBY_V3_DEFAULTS, ...overrides };
}

function linkCrypto(pair: SeaSigningPair): LinkCrypto {
  return {
    sign: async (data) => String(await SEA.sign(data, pair)),
    verify: async (data, signature, pub) => await SEA.verify(signature, pub) === data,
    hash: async (data) => String(await SEA.work(data, null, null, { name: 'SHA-256' })),
    randomSecret: () => 'not-used',
  };
}

function card(pub: string, point: PublicLocation, issuedAtMs = NOW, scope: NearbyCard['scope'] = 'nearby'): NearbyCard {
  return {
    version: 1,
    kind: 'nearby-card',
    userId: `user-${pub}`,
    pub,
    countKey: pub,
    scopeRevision: issuedAtMs,
    point,
    traveler: false,
    scope,
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(issuedAtMs + NEARBY_V3_DEFAULTS.cardLifetimeMs).toISOString(),
    appVersion: APP_VERSION,
    proof: { pub } as NearbyCard['proof'],
  };
}

describe('Nearby v3 hub', () => {
  it('verifies heartbeats and counts two unlinked devices separately even with one login id', async () => {
    const hub = new NearbyV3Hub(config(), NOW);
    const pair = await SEA.pair() as SeaSigningPair;
    const now = new Date(NOW);
    const signed = await createNearbyCard({ userId: 'u1', pair, point: SD, lifetimeMs: NEARBY_V3_DEFAULTS.cardLifetimeMs, now });
    await hub.heartbeat(signed, now);
    await hub.heartbeat(signed, now);
    expect(hub.online(NOW)).toBe(1);
    expect(hub.count(pyramidCellIds(SD, 15)[0]!, NOW)).toBe(1);
    await expect(hub.heartbeat({ ...signed, point: LA }, now)).rejects.toThrow();
    const thief = await createNearbyCard({ userId: 'u1', pair: await SEA.pair() as SeaSigningPair, point: SD, lifetimeMs: NEARBY_V3_DEFAULTS.cardLifetimeMs, now });
    await expect(hub.heartbeat(thief, now)).resolves.toMatchObject({ online: 2, nearby: 1 });
  });

  it('keeps a lease for two heartbeat periods after the last heartbeat, then expires it', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    hub.ingest(card('a', SD), NOW);
    const window = NEARBY_V3_DEFAULTS.cardReissueMs;
    const start = Math.floor(NOW / window) * window;
    expect(hub.online(start + window + 1)).toBe(1);
    expect(hub.online(start + 2 * window + 1)).toBe(0);
  });

  it('can shorten a single test lease and expire it through the normal online query', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    hub.ingest(card('alice', SD), NOW);
    hub.ingest(card('bob', SD), NOW);
    expect(hub.shortenLeaseForTest('user-unknown', NOW)).toBe(false);
    expect(hub.shortenLeaseForTest('user-alice', NOW)).toBe(true);
    const users = ['user-alice', 'user-bob'];
    expect(hub.onlineUserIds(users, NOW + 14_999)).toEqual(users);
    expect(hub.onlineUserIds(users, NOW + 15_000)).toEqual(['user-bob']);
    expect(hub.count(pyramidCellIds(SD, 15)[0]!, NOW + 15_000)).toBe(1);
  });

  it('answers which users are online: a heartbeat within two reissue periods, by user id only', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    hub.ingest(card('a', SD), NOW);
    hub.ingest(card('b', LA, NOW, 'place:cafe'), NOW);
    expect(hub.onlineUserIds(['user-a', 'user-b', 'user-nobody'], NOW + 1)).toEqual(['user-a', 'user-b']);
    const stale = NOW + 2 * NEARBY_V3_DEFAULTS.cardReissueMs + 1;
    expect(hub.onlineUserIds(['user-a', 'user-b'], stale)).toEqual([]);
  });

  it('vouches only for keys live in the asked scope, and answers keys only (OPEN-124)', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    hub.ingest(card('a', SD), NOW);
    hub.ingest(card('b', LA, NOW, 'place:cafe'), NOW);
    expect(hub.alivePubs(['a', 'b', 'nobody'], 'nearby', NOW + 1)).toEqual(['a']);
    expect(hub.alivePubs(['a', 'b'], 'place:cafe', NOW + 1)).toEqual(['b']);
    // A lapsed lease (no heartbeat for two reissue periods) is no longer vouched for.
    expect(hub.alivePubs(['a'], 'nearby', NOW + 2 * NEARBY_V3_DEFAULTS.cardReissueMs + 1)).toEqual([]);
  });

  it('marks the cities people came to while fewer than C are online: squares only, and none after that', () => {
    const hub = new NearbyV3Hub(config({ capacity: 3 }), NOW);
    const later = NOW + 3 * NEARBY_V3_DEFAULTS.cardReissueMs;
    for (const pub of ['a', 'b', 'c', 'd']) hub.ingest(card(pub, SD), NOW);
    expect(hub.visitedCities(NOW)).toEqual([]);
    // All four went offline. One mark for their city, whoever and however many they were.
    hub.ingest(card('b', LA, later), later);
    const city = snapPublicLocation(SD, 10_000);
    expect(hub.visitedCities(later)).toEqual([city]);
    expect(Object.keys(hub.visitedCities(later)[0]!).sort()).toEqual(['latitude', 'longitude', 'precisionMeters']);
    hub.ingest(card('e', SD, later), later);
    hub.ingest(card('f', SD, later), later);
    expect(hub.visitedCities(later)).toEqual([]);
  });

  it('never marks anything finer than a city, keeps a coarser choice, and leaves no mark of a Place visit', () => {
    const hub = new NearbyV3Hub(config({ capacity: 5 }), NOW);
    const later = NOW + 3 * NEARBY_V3_DEFAULTS.cardReissueMs;
    hub.ingest(card('street', snapPublicLocation({ latitude: 48.85, longitude: 2.35 }, 400)), NOW);
    hub.ingest(card('region', snapPublicLocation({ latitude: 52.52, longitude: 13.4 }, 50_000)), NOW);
    hub.ingest(card('visitor', LA, NOW, 'place:cafe'), NOW);
    expect(hub.visitedCities(later).map((area) => area.precisionMeters).sort()).toEqual([10_000, 50_000]);
  });

  it('someone who moves on, or signs off on purpose, leaves the city mark and nothing else', async () => {
    const hub = new NearbyV3Hub(config({ capacity: 3 }), NOW);
    const pair = await SEA.pair() as SeaSigningPair;
    const now = new Date(NOW);
    const signed = await createNearbyCard({ userId: 'leaves', pair, point: SD, lifetimeMs: NEARBY_V3_DEFAULTS.cardLifetimeMs, now });
    await hub.heartbeat(signed, now);
    await hub.leave(signed, now);
    expect(JSON.stringify(hub.visitedCities(NOW))).toBe(JSON.stringify([snapPublicLocation(SD, 10_000)]));
  });

  it('reports the whole local crowd separately from the global online total', () => {
    const hub = new NearbyV3Hub(config({ capacity: 3 }), NOW);
    for (let index = 0; index < 14; index += 1) hub.ingest(card(`sd-${index}`, SD), NOW);
    for (let index = 0; index < 6; index += 1) hub.ingest(card(`la-${index}`, LA), NOW);

    const result = hub.ingest(card('sd-0', SD), NOW + 1);
    expect(result).toMatchObject({ nearby: 13, online: 20 });
    const losAngelesResult = hub.ingest(card('la-0', LA), NOW + 2);
    expect(losAngelesResult).toMatchObject({ nearby: 5, online: 20 });
  });

  it('uses each viewer\'s selected blurred cell when precision choices differ', () => {
    const hub = new NearbyV3Hub(config({ capacity: 1 }), NOW);
    const regional = snapPublicLocation({ latitude: 32.7157, longitude: -117.1611 }, 50_000);
    const closeNorth = snapPublicLocation({
      latitude: regional.latitude + 0.01,
      longitude: regional.longitude,
    }, 400);
    const closeSouth = snapPublicLocation({
      latitude: regional.latitude - 0.01,
      longitude: regional.longitude,
    }, 400);
    hub.ingest(card('regional', regional), NOW);
    hub.ingest(card('north', closeNorth), NOW);
    hub.ingest(card('south', closeSouth), NOW);

    expect(hub.ingest(card('regional', regional), NOW + 1)).toMatchObject({ nearby: 2, online: 3 });
    expect(hub.ingest(card('north', closeNorth), NOW + 1)).toMatchObject({ nearby: 1, online: 3 });
  });

  it('a late goodbye for an older card does not remove the newer one (BUG-35)', async () => {
    const pair = await SEA.pair() as SeaSigningPair;
    const hub = new NearbyV3Hub(NEARBY_V3_DEFAULTS);
    const sign = (now: Date) => createNearbyCard({ userId: 'back-again', pair, point: SD, scopeRevision: 1, lifetimeMs: NEARBY_V3_DEFAULTS.cardLifetimeMs, now });
    const [first, second] = [new Date('2026-12-28T12:00:00Z'), new Date('2026-12-28T12:00:05Z')];
    const [older, newer] = [await sign(first), await sign(second)];
    await hub.heartbeat(older, first);
    await hub.heartbeat(newer, second);
    await expect(hub.leave(older, second)).resolves.toMatchObject({ online: 1 });
    await expect(hub.leave(newer, second)).resolves.toMatchObject({ online: 0 });
  });

  it('counts a mutually linked device pair once and keeps it live until both writers leave', async () => {
    const hub = new NearbyV3Hub(config({ capacity: 3 }), NOW);
    const first = await SEA.pair() as SeaSigningPair;
    const second = await SEA.pair() as SeaSigningPair;
    const anchor = nearbyCountAnchor(first.pub, second.pub) === first.pub ? first : second;
    const member = anchor === first ? second : first;
    const secret = 'one-explicit-link-secret';
    const memberToAnchor = await buildLinkAttestation({
      selfPub: member.pub,
      peerPub: anchor.pub,
      secret,
      crypto: linkCrypto(member),
      now: NOW,
    });
    const anchorToMember = await buildLinkAttestation({
      selfPub: anchor.pub,
      peerPub: member.pub,
      secret,
      crypto: linkCrypto(anchor),
      now: NOW,
    });
    const now = new Date(NOW);
    const anchorCard = await createNearbyCard({
      userId: 'same-person-anchor', pair: anchor, point: SD, scopeRevision: 10,
      lifetimeMs: NEARBY_V3_DEFAULTS.cardLifetimeMs, now,
    });
    const memberCard = await createNearbyCard({
      userId: 'same-person-member', pair: member, point: SD, scopeRevision: 10,
      countIdentity: {
        countKey: anchor.pub,
        proof: { version: 1, anchorPub: anchor.pub, memberToAnchor, anchorToMember },
      },
      lifetimeMs: NEARBY_V3_DEFAULTS.cardLifetimeMs,
      now,
    });

    await expect(hub.heartbeat(anchorCard, now)).resolves.toMatchObject({ online: 1, nearby: 0 });
    await expect(hub.heartbeat(memberCard, now)).resolves.toMatchObject({ online: 1, nearby: 0 });
    expect(hub.countRevision(NOW)).toBe(1);
    await expect(hub.leave(memberCard, now)).resolves.toMatchObject({ online: 1, countRevision: 1 });
    await expect(hub.leave(anchorCard, now)).resolves.toMatchObject({ online: 0, countRevision: 2 });
  });

  it('atomically moves one lease and rejects stale or conflicting scope revisions', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    const nearby = { ...card('a', SD), scopeRevision: 10 };
    const place = { ...card('a', SD, NOW + 1, 'place:cafe'), scopeRevision: 11 };
    expect(hub.ingest(nearby, NOW)).toMatchObject({ online: 1, countRevision: 1 });
    // Alone in the Place: occupancy 1, nobody else (the header excludes me).
    expect(hub.ingest(place, NOW + 1)).toMatchObject({ online: 1, nearby: 0, countRevision: 2 });
    expect(hub.placeCounts(NOW + 1)).toEqual([{ placeId: 'cafe', count: 1 }]);
    expect(() => hub.ingest(nearby, NOW + 2)).toThrow('stale Nearby scope revision');
    expect(() => hub.ingest({ ...place, point: LA }, NOW + 2)).toThrow('conflicting Nearby scope');
    expect(hub.online(NOW + 2)).toBe(1);
    expect(hub.countRevision(NOW + 2)).toBe(2);
  });

  it('stops introducing a phone that missed two heartbeats, although its card is still valid', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    hub.ingest(card('a', SD), NOW);
    const later = NOW + 2 * NEARBY_V3_DEFAULTS.cardReissueMs + 1;
    expect(later).toBeLessThan(NOW + NEARBY_V3_DEFAULTS.cardLifetimeMs);
    expect(hub.introductions({ point: SD, now: new Date(NOW + 1) }).cards).toHaveLength(1);
    expect(hub.introductions({ point: SD, now: new Date(later) }).cards).toHaveLength(0);
  });

  it('returns everyone when A <= C, with no next page', () => {
    const hub = new NearbyV3Hub(config({ capacity: 3 }), NOW);
    hub.ingest(card('me', SD), NOW);
    hub.ingest(card('sd', SD), NOW);
    hub.ingest(card('la-1', LA), NOW);
    hub.ingest(card('la-2', LA), NOW);
    const intro = hub.introductions({ point: SD, excludePub: 'me', now: new Date(NOW) });
    expect(intro.cards.map((entry) => entry.pub).sort()).toEqual(['la-1', 'la-2', 'sd']);
    expect(intro.audience).toMatchObject({ mode: 'all', nearby: 3, pageable: false, hasMore: false, area: SD });
  });

  it('fills page 1 with the nearest C worldwide when the area is sparse, and never pages it', () => {
    const hub = new NearbyV3Hub(config({ capacity: 20 }), NOW);
    for (let i = 0; i < 30; i += 1) hub.ingest(card(`sd${i}`, SD), NOW);
    hub.ingest(card('la', LA), NOW);
    const intro = hub.introductions({ point: LA, excludePub: 'la', now: new Date(NOW) });
    expect(intro.online).toBe(31);
    // All 30 tie on distance; page 1 must not stop at a 64-card per-cell sample or at C − 1.
    expect(intro.cards.length).toBeGreaterThanOrEqual(20);
    expect(intro.cards.every((entry) => entry.pub.startsWith('sd'))).toBe(true);
    expect(intro.audience).toMatchObject({ mode: 'nearest', nearby: 20, pageable: false, hasMore: false });
    // A boundary is ignored for a sparse audience: there is no page 2.
    const list = new NearbyList({ pub: 'la', point: LA, scope: 'nearby', beacon: nearbyDailyBeacon(NOW) }, { capacity: 20 });
    list.merge(intro.cards, NOW);
    const again = hub.introductions({ point: LA, excludePub: 'la', after: list.lastKey(), now: new Date(NOW) });
    expect(again.cards.map((entry) => entry.pub)).toEqual(intro.cards.map((entry) => entry.pub));
  });

  it('keeps exactly C on one page', () => {
    const hub = new NearbyV3Hub(config({ capacity: 3 }), NOW);
    for (let i = 0; i < 4; i += 1) hub.ingest(card(`sd${i}`, SD), NOW);
    hub.ingest(card('la', LA), NOW);
    const intro = hub.introductions({ point: SD, excludePub: 'sd0', now: new Date(NOW) });
    // A = 4 > C, but R = 3 = C: the nearest C, no page turn.
    expect(intro.audience).toMatchObject({ mode: 'nearest', nearby: 3, pageable: false, hasMore: false });
    expect(intro.cards.slice(0, 3).map((entry) => entry.pub).sort()).toEqual(['sd1', 'sd2', 'sd3']);
  });

  it('pages a crowded area only through that area, in the viewer\'s own order, until it is met', () => {
    const C = 3;
    const hub = new NearbyV3Hub(config({ capacity: C }), NOW);
    for (let i = 0; i < 14; i += 1) hub.ingest(card(`sd${i}`, SD), NOW);
    for (let i = 0; i < 6; i += 1) hub.ingest(card(`la${i}`, LA), NOW);
    expect(hub.ingest(card('sd0', SD), NOW + 1)).toMatchObject({ nearby: 13, online: 20, pageable: true });
    expect(hub.ingest(card('la0', LA), NOW + 1)).toMatchObject({ nearby: 5, online: 20, pageable: true });

    const beacon = nearbyDailyBeacon(NOW);
    const seen: string[] = [];
    let after: NearbyRankKey | null = null;
    let pages = 0;
    for (;;) {
      const intro = hub.introductions({ point: SD, excludePub: 'sd0', beacon, ...(after ? { after } : {}), now: new Date(NOW + 2) });
      expect(intro.audience).toMatchObject({ mode: 'area', nearby: 13, pageable: true, area: SD });
      const list: NearbyList = new NearbyList({ pub: 'sd0', point: SD, scope: 'nearby', beacon, area: SD, ...(after ? { after } : {}) }, { capacity: C });
      list.merge(intro.cards, NOW + 2);
      const page = list.entries().map((entry) => entry.card.pub);
      expect(page.every((pub) => pub.startsWith('sd'))).toBe(true);
      seen.push(...page);
      pages += 1;
      if (!intro.audience.hasMore) break;
      after = list.lastKey();
    }
    expect(pages).toBe(5); // 13 people, 3 per page
    expect(new Set(seen).size).toBe(13);
    expect(seen).not.toContain('sd0');
  });

  it('pages a Place only when more than C other members are in it, and counts occupancy minus me', () => {
    const hub = new NearbyV3Hub(config({ capacity: 3 }), NOW);
    for (let i = 0; i < 4; i += 1) hub.ingest(card(`p${i}`, SD, NOW, 'place:cafe'), NOW);
    expect(hub.placeCounts(NOW + 1)).toEqual([{ placeId: 'cafe', count: 4 }]); // the room list: occupancy
    expect(hub.ingest(card('p0', SD, NOW, 'place:cafe'), NOW + 1)).toMatchObject({ nearby: 3, pageable: false });
    expect(hub.introductions({ point: SD, scope: 'place:cafe', excludePub: 'p0', now: new Date(NOW + 1) }).audience)
      .toMatchObject({ mode: 'place', nearby: 3, pageable: false, area: null });
    hub.ingest(card('p4', SD, NOW, 'place:cafe'), NOW + 2);
    expect(hub.ingest(card('p0', SD, NOW, 'place:cafe'), NOW + 3)).toMatchObject({ nearby: 4, pageable: true });
    expect(hub.introductions({ point: SD, scope: 'place:cafe', excludePub: 'p0', now: new Date(NOW + 3) }).audience)
      .toMatchObject({ mode: 'place', nearby: 4, pageable: true, hasMore: true });
  });

  it('counts with the viewer\'s own smaller C, never a larger one (E2E: hub 50, page 3)', async () => {
    const hub = new NearbyV3Hub(config({ capacity: 50 }), NOW);
    for (let i = 0; i < 14; i += 1) hub.ingest(card(`sd${i}`, SD), NOW);
    for (let i = 0; i < 6; i += 1) hub.ingest(card(`la${i}`, LA), NOW);
    // With the hub's C = 50 every viewer would see all 19 others; with the page's C = 3 the
    // crowded San Diego cell is the audience.
    expect(hub.ingest(card('sd0', SD), NOW + 1)).toMatchObject({ nearby: 19, online: 20, pageable: false });
    expect(hub.ingest(card('sd0', SD), NOW + 2, 3)).toMatchObject({ nearby: 13, online: 20, pageable: true });
    expect(hub.ingest(card('la0', LA), NOW + 2, 3)).toMatchObject({ nearby: 5, online: 20, pageable: true });
    expect(hub.introductions({ point: SD, excludePub: 'sd0', capacity: 3, now: new Date(NOW + 2) }).audience)
      .toMatchObject({ mode: 'area', nearby: 13, pageable: true });
    // A viewer cannot widen its page past the hub's C.
    expect(hub.ingest(card('sd0', SD), NOW + 3, 10_000)).toMatchObject({ nearby: 19 });
  });

  it('uses the viewer\'s accepted lease for its area, not a point it sends', () => {
    const hub = new NearbyV3Hub(config({ capacity: 1 }), NOW);
    hub.ingest(card('me', SD), NOW);
    hub.ingest(card('a', SD), NOW);
    hub.ingest(card('b', SD), NOW);
    hub.ingest(card('c', LA), NOW);
    const intro = hub.introductions({ point: LA, excludePub: 'me', now: new Date(NOW) });
    expect(intro.audience).toMatchObject({ mode: 'area', area: SD, nearby: 2 });
    expect(intro.cards.map((entry) => entry.pub)).not.toContain('c');
  });

  it('keeps Places separate from Nearby and shows heat cells for a map view', () => {
    const active: string[] = [];
    const hub = new NearbyV3Hub(config(), NOW, (placeId) => active.push(placeId));
    hub.ingest(card('a', SD), NOW);
    hub.ingest(card('b', SD, NOW, 'place:cafe'), NOW);
    // Everyone online counts once, whichever list they are on; a Place's count feeds the room list.
    expect(hub.online(NOW)).toBe(2);
    expect(hub.placeCounts(NOW)).toEqual([{ placeId: 'cafe', count: 1 }]);
    expect(active).toEqual(['cafe']);
    expect(hub.introductions({ point: SD, scope: 'place:cafe', now: new Date(NOW) }).cards.map((entry) => entry.pub)).toEqual(['b']);
    expect(hub.introductions({ point: SD, now: new Date(NOW) }).cards.map((entry) => entry.pub)).toEqual(['a']);
    const stats = hub.stats({ west: -118, south: 32, east: -116, north: 34 }, NOW);
    expect(stats.heat).toEqual([expect.objectContaining({ count: 1 })]);
    expect(hub.stats({ west: 0, south: 0, east: 10, north: 10 }, NOW).heat).toEqual([]);
  });
});

describe('Nearby v3 hub when a card moves between lists', () => {
  const intro = (hub: NearbyV3Hub, scope?: string) =>
    hub.introductions({ point: SD, ...(scope ? { scope } : {}), now: new Date(NOW + 2_000) }).cards.map((entry) => entry.pub);

  it('stops introducing me where I was as soon as I heartbeat somewhere else', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    hub.ingest(card('a', SD), NOW);
    hub.ingest(card('b', SD), NOW);
    // a enters a Place: she is introduced there, and no longer in Nearby.
    hub.ingest(card('a', SD, NOW + 1_000, 'place:cafe'), NOW + 1_000);
    expect(intro(hub, 'place:cafe')).toEqual(['a']);
    expect(intro(hub)).toEqual(['b']);
    // …and back home: out of the Place's sample at once.
    hub.ingest(card('a', SD, NOW + 2_000), NOW + 2_000);
    expect(intro(hub, 'place:cafe')).toEqual([]);
    expect(intro(hub).sort()).toEqual(['a', 'b']);
    // Moving to another city leaves the old cells and the old city's local introductions too.
    hub.ingest(card('a', LA, NOW + 3_000), NOW + 3_000);
    const fine = pyramidCellIds(SD, NEARBY_V3_DEFAULTS.pyramidFinestLevel)[0]!;
    expect(hub.count(fine, NOW + 3_000)).toBe(1); // only b remains in San Diego
    expect(hub.introductions({ point: LA, now: new Date(NOW + 3_000) }).cards.map((entry) => entry.pub)).toContain('a');
  });

  it('counts me in a Place I enter mid-window, and once in the online total', () => {
    const hub = new NearbyV3Hub(config(), NOW);
    hub.ingest(card('a', SD), NOW);
    hub.ingest(card('a', SD, NOW + 1_000, 'place:cafe'), NOW + 1_000);
    expect(hub.placeCounts(NOW + 1_000)).toEqual([{ placeId: 'cafe', count: 1 }]);
    expect(hub.online(NOW + 1_000)).toBe(1);
    // Back home: the Place is empty at once, not two count windows later (phone-path J-PLACE-11).
    hub.ingest(card('a', SD, NOW + 2_000), NOW + 2_000);
    expect(hub.placeCounts(NOW + 2_000)).toEqual([]);
  });
});

describe('An app says what it holds, and the hub sends only what it lacks (BUG-60)', () => {
  const MINUTE = 60_000;
  const later = (pub: string, atMs: number, overrides: Partial<NearbyCard> = {}): NearbyCard => ({
    ...card(pub, SD),
    issuedAt: new Date(atMs).toISOString(),
    expiresAt: new Date(atMs + NEARBY_V3_DEFAULTS.cardLifetimeMs).toISOString(),
    ...overrides,
  });
  /** A hub with ten people, and the list of someone who met them all. */
  function metEveryone() {
    const hub = new NearbyV3Hub(config({ capacity: 20 }), NOW);
    for (let i = 0; i < 10; i += 1) hub.ingest(card(`p${i}`, SD), NOW);
    const list = new NearbyList({ pub: 'me', point: SD, scope: 'nearby', beacon: nearbyDailyBeacon(NOW) }, { capacity: 20 });
    const ask = (atMs: number, have: unknown = list.digest(atMs)) =>
      hub.introductions({ point: SD, excludePub: 'me', have: have as never, now: new Date(atMs) });
    list.merge(ask(NOW).cards, NOW);
    expect(list.size).toBe(10);
    return { hub, list, pubsAt: (atMs: number, have?: unknown) => ask(atMs, have).cards.map((entry) => entry.pub).sort(), ask };
  }

  it('sends nobody twice, and the newcomer only; the counts stay complete', () => {
    const { hub, pubsAt, ask } = metEveryone();
    expect(pubsAt(NOW + 30_000)).toEqual([]);
    hub.ingest(later('new', NOW + MINUTE), NOW + MINUTE);
    expect(pubsAt(NOW + MINUTE)).toEqual(['new']);
    expect(ask(NOW + MINUTE).audience).toMatchObject({ mode: 'all', nearby: 11, pageable: false });
  });

  it('a card issued again is sent once the copy is five minutes old', () => {
    const { hub, pubsAt } = metEveryone();
    hub.ingest(later('p3', NOW + 3 * MINUTE), NOW + 3 * MINUTE);
    expect(pubsAt(NOW + 3 * MINUTE)).toEqual([]);
    hub.ingest(later('p3', NOW + NEARBY_V3_DEFAULTS.cardRefreshMs), NOW + NEARBY_V3_DEFAULTS.cardRefreshMs);
    expect(pubsAt(NOW + NEARBY_V3_DEFAULTS.cardRefreshMs)).toEqual(['p3']);
  });

  it('whoever moved, changed their name or became a traveler is sent at once, also when their card is issued again', () => {
    const { hub, pubsAt } = metEveryone();
    const at = NOW + 2 * MINUTE;
    hub.ingest(later('p1', at, { stageName: 'Another name' }), at);
    hub.ingest(later('p2', at, { traveler: true }), at);
    hub.ingest(later('p4', at, { point: LA, scopeRevision: card('p4', SD).scopeRevision + 1 }), at);
    expect(pubsAt(at)).toEqual(['p1', 'p2', 'p4']);
    hub.ingest(later('p1', at + MINUTE, { stageName: 'Another name' }), at + MINUTE);
    expect(pubsAt(at + MINUTE)).toEqual(['p1', 'p2', 'p4']);
  });

  it('an older app says nothing and gets everybody; so does one whose summary cannot be read', () => {
    const { ask } = metEveryone();
    for (const have of [null, 'x', {}, { version: 1, at: NOW, entries: 'odd' }, { version: 2, at: NOW, entries: '' }]) {
      expect(ask(NOW + 1, have).cards).toHaveLength(10);
    }
  });
});

describe('Nearby v3 lists converge by gossip from the hub\'s introductions', () => {
  it('starts every list on the true nearest-C distance band, and gossip keeps it there (OPEN-86 E1)', () => {
    const C = 32;
    const cfg = config({ capacity: C, swapCards: 12 });
    const random = seededRandom(7);
    const beacon = nearbyDailyBeacon(NOW);
    // 300 people in and around San Diego (a few km), all inside the local Nearby radius.
    const points: PublicLocation[] = [];
    for (let i = 0; i < 300; i += 1) {
      points.push(snapPublicLocation({ latitude: 32.70 + random() * 0.08, longitude: -117.20 + random() * 0.08 }, 1_000));
    }
    const pubs = points.map((_, i) => `p${i}`);
    const hub = new NearbyV3Hub(cfg, NOW);
    const lists = points.map((point, i) => new NearbyList({ pub: pubs[i]!, point, scope: 'nearby', beacon }, { capacity: C }));
    const cards = points.map((point, i) => card(pubs[i]!, point));
    // Everyone arrives at once (the hardest start): heartbeat, then ask for introductions.
    cards.forEach((entry) => hub.ingest(entry, NOW));
    lists.forEach((list, i) => list.merge(hub.introductions({ point: points[i]!, excludePub: pubs[i]!, now: new Date(NOW) }).cards, NOW));

    const quality = () => {
      let total = 0;
      points.forEach((point, i) => {
        const distances = points.filter((_, j) => j !== i).map((other) => publicPointDistanceMeters(point, other)).sort((a, b) => a - b);
        const cutoff = distances[C - 1]!;
        const inBand = lists[i]!.entries().filter((entry) => publicPointDistanceMeters(point, entry.card.point) <= cutoff).length;
        total += Math.min(1, inBand / C);
      });
      return total / points.length;
    };

    // Page 1 comes complete from the hub, without waiting for gossip or a page turn.
    expect(quality()).toBe(1);
    let rounds = 0;
    let nowMs = NOW;
    while (rounds < 5) {
      rounds += 1;
      nowMs += cfg.gossipPeriodMs;
      for (let i = 0; i < lists.length; i += 1) {
        const list = lists[i]!;
        if (!list.size) continue;
        const partner = list.entries()[Math.floor(random() * list.size)]!.card.pub;
        const j = pubs.indexOf(partner);
        const other = lists[j]!;
        const toPartner = list.offerFor({
          receiver: other.ownerInfo, digest: other.digest(nowMs), ownCard: cards[i]!, swapCards: cfg.swapCards, refreshMs: cfg.cardRefreshMs, nowMs,
        });
        const toMe = other.offerFor({
          receiver: list.ownerInfo, digest: list.digest(nowMs), ownCard: cards[j]!, swapCards: cfg.swapCards, refreshMs: cfg.cardRefreshMs, nowMs,
        });
        other.merge(other.useful(toPartner, nowMs), nowMs);
        list.merge(list.useful(toMe, nowMs), nowMs);
      }
    }
    expect(quality()).toBe(1);
    expect(lists.every((list) => list.size === C)).toBe(true);
  });
});
