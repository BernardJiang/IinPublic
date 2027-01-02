import SEA from 'gun/sea';
import { verifyLinkAttestation, type LinkCrypto } from '../../shared/identity-linking';
import { nearbyCardIssuedAtMs, nearbyCardShortId, verifyNearbyCard, type NearbyCard } from '../../shared/nearby-v3-card';
import type { NearbyV3Config } from '../../shared/nearby-v3-config';
import { selectNearbyAudience, type NearbyAudienceSummary } from '../../shared/nearby-v3-audience';
import { NEARBY_DIGEST_STEP_MS, nearbyDigestId, parseNearbyDigest, type NearbyDigest } from '../../shared/nearby-v3-list';
import {
  parsePyramidCellId,
  pyramidCell,
  pyramidCellBounds,
  pyramidCellId,
  pyramidCellIds,
  type PyramidPoint,
} from '../../shared/nearby-v3-pyramid';
import { nearbyDailyBeacon, type NearbyRankKey } from '../../shared/nearby-v3-ranking';
import { isPublicLocation, publicLocationBounds, publicLocationContains, publicLocationRegion, snapPublicLocation, type PublicLocation } from '../../shared/public-location';
import { hubDate } from '../../shared/hub-time';

type PresenceWriter = {
  card: NearbyCard;
  heartbeatAtMs: number;
  expiresAtMs: number;
  /** How a list's digest names this person. */
  digestId: string;
  /** When the card that first said what the current one says (place, point, name, traveler) was issued. */
  saidSinceMs: number;
};

/** The authoritative, single active presence for one countable identity. */
type PresenceLease = {
  countKey: string;
  scopeRevision: number;
  scope: NearbyCard['scope'];
  point: PublicLocation;
  writers: Map<string, PresenceWriter>;
  updatedAtMs: number;
};

export type NearbyHeartbeatResult = {
  accepted: true;
  online: number;
  nearby: number;
  activeHeadcount: number;
  /** The active Nearby area or Place holds more than `C` other identities (OPEN-86 E1). */
  pageable: boolean;
  countRevision: number;
  scopeRevision: number;
};

export type NearbyIntroductions = {
  cards: NearbyCard[];
  audience: NearbyAudienceSummary;
  online: number;
  countRevision: number;
};

export type NearbyHeatCell = { latitude: number; longitude: number; count: number };

/** One live Nearby identity on the map: its public blurred point only, never a card or key. */
export type NearbyMapDot = PublicLocation & { userId: string; traveler: boolean };

export type NearbyStats = {
  online: number;
  heat: NearbyHeatCell[];
  /**
   * Live Nearby identities in a city-sized view (OPEN-86 E3), one per count key, bounded. Absent
   * for wider views, where the heat layer stands for them. Place members are never dots.
   */
  dots?: NearbyMapDot[];
  /** True when the view held more identities than `dots` carries. */
  dotsTruncated?: boolean;
  /**
   * Exact headcount per published square reaching into the view, with `dots`: `dots` stops at
   * `MAX_MAP_DOTS`, but 10,000 people in one arena still read as 10,000 on that square (owner
   * 2026-12-13).
   */
  squares?: NearbyMapSquare[];
  level: number | null;
  countRevision: number;
};

export type NearbyMapSquare = PublicLocation & { count: number };

const MAX_HEAT_CELLS = 2_500;
/** Most person dots one map answer carries. */
export const MAX_MAP_DOTS = 1_000;
/** Dots only for views at most this many degrees across: a 50 km Nearby area fits with margin. */
export const MAP_DOT_MAX_SPAN_DEGREES = 2.5;
const MAX_PRESENCES = 500_000;
/** The smallest square a mark on the map may stand for: a city, never a neighborhood. */
const CITY_MARK_METERS = 10_000;
const citySquare = (point: PublicLocation): PublicLocation =>
  snapPublicLocation(point, point.precisionMeters > CITY_MARK_METERS ? point.precisionMeters : CITY_MARK_METERS);

/** A stale or conflicting writer must not silently restore an old scope. */
export class NearbyPresenceConflictError extends Error {
  readonly status = 409;

  constructor(
    message: string,
    readonly acceptedRevision: number,
    readonly countRevision: number,
    readonly acceptedScope: NearbyCard['scope'],
    readonly acceptedPoint: PublicLocation,
  ) {
    super(message);
    this.name = 'NearbyPresenceConflictError';
  }
}

/**
 * Nearby v3 hub presence foundation (§3.7, OPEN-85).
 *
 * A count key owns one revisioned lease. Counts, Places, heat and introductions all read that same
 * lease map; no rolling/add-only counter can leave a moved identity in two audiences. An unlinked
 * card uses its own pub as the count key. A directly linked device may use the smaller linked pub
 * only when it carries both existing mutual-link attestations.
 */
export class NearbyV3Hub {
  private config: NearbyV3Config;
  private readonly leases = new Map<string, PresenceLease>();
  /** Pyramid cell or `place:<id>` → live count keys. */
  private readonly members = new Map<string, Set<string>>();
  private revision = 0;
  /**
   * Squares of at least a city's size in which someone once appeared (owner 2026-12-25): while fewer
   * than `C` people are online the map marks them, so an early newcomer does not find it empty. Not
   * who, how many or when; in memory only, and at most `C` squares.
   */
  private readonly visited = new Map<string, PublicLocation>();

  constructor(
    config: NearbyV3Config,
    _nowMs = Date.now(),
    /** A member's card for a Place arrived: the Place is in use (§4.2 liveness). */
    private readonly onPlaceCard?: (placeId: string) => void,
  ) {
    this.config = config;
  }

  setConfig(config: NearbyV3Config): void {
    this.config = config;
  }

  clear(_nowMs = Date.now()): void {
    this.leases.clear();
    this.members.clear();
    this.visited.clear();
    this.revision = 0;
  }

  /** A phone's (re)issued card. Throws when the card or linked count identity does not verify. */
  async heartbeat(value: unknown, now = hubDate(), viewerCapacity?: number): Promise<NearbyHeartbeatResult> {
    const verification = await verifyNearbyCard(value, { maxLifetimeMs: this.config.cardLifetimeMs, now });
    if (!verification.ok) throw new Error(verification.reason);
    if (!await this.verifyCountIdentity(verification.card)) throw new Error('invalid Nearby count identity proof');
    return this.ingest(verification.card, now.getTime(), viewerCapacity);
  }

  /** Immediately remove this device writer; another linked writer may keep the lease live. */
  async leave(value: unknown, now = hubDate()): Promise<{ accepted: true; online: number; countRevision: number }> {
    const verification = await verifyNearbyCard(value, { maxLifetimeMs: this.config.cardLifetimeMs, now });
    if (!verification.ok) throw new Error(verification.reason);
    const card = verification.card;
    if (!await this.verifyCountIdentity(card)) throw new Error('invalid Nearby count identity proof');
    this.purgeExpired(now.getTime());
    const lease = this.leases.get(card.countKey);
    if (!lease) return { accepted: true, online: this.leases.size, countRevision: this.revision };
    if (card.scopeRevision !== lease.scopeRevision) {
      throw this.conflict('stale Nearby scope revision', lease);
    }
    // A late goodbye for an older card: the device has announced itself again since (BUG-35).
    const current = lease.writers.get(card.pub);
    if (current && Date.parse(current.card.issuedAt) > Date.parse(card.issuedAt)) {
      return { accepted: true, online: this.leases.size, countRevision: this.revision };
    }
    lease.writers.delete(card.pub);
    if (!lease.writers.size) this.removeLease(lease);
    else {
      lease.updatedAtMs = now.getTime();
      this.touchLease(lease);
    }
    return { accepted: true, online: this.leases.size, countRevision: this.revision };
  }

  /** Count and index a card whose signatures were already checked. Used directly by unit models. */
  ingest(card: NearbyCard, nowMs: number, viewerCapacity?: number): NearbyHeartbeatResult {
    this.purgeExpired(nowMs);
    let lease = this.leases.get(card.countKey);
    const fingerprint = this.scopeFingerprint(card.scope, card.point);
    if (lease && card.scopeRevision < lease.scopeRevision) {
      throw this.conflict('stale Nearby scope revision', lease);
    }
    if (lease && card.scopeRevision === lease.scopeRevision
      && fingerprint !== this.scopeFingerprint(lease.scope, lease.point)) {
      throw this.conflict('conflicting Nearby scope at accepted revision', lease);
    }

    if (!lease) {
      lease = {
        countKey: card.countKey,
        scopeRevision: card.scopeRevision,
        scope: card.scope,
        point: card.point,
        writers: new Map(),
        updatedAtMs: nowMs,
      };
      this.leases.set(card.countKey, lease);
      this.addToIndexes(lease);
      this.bumpRevision();
    } else if (card.scopeRevision > lease.scopeRevision) {
      if (!publicLocationContains(citySquare(lease.point), card.point)) this.markCity(lease);
      this.removeFromIndexes(lease);
      lease.scopeRevision = card.scopeRevision;
      lease.scope = card.scope;
      lease.point = card.point;
      lease.writers.clear();
      this.addToIndexes(lease);
      this.bumpRevision();
    }

    const expiresAtMs = Math.min(Date.parse(card.expiresAt), nowMs + 2 * this.config.cardReissueMs);
    const last = lease.writers.get(card.pub);
    const saysTheSame = last && last.card.traveler === card.traveler && last.card.stageName === card.stageName;
    lease.writers.set(card.pub, {
      card,
      heartbeatAtMs: nowMs,
      expiresAtMs,
      digestId: last?.digestId ?? nearbyDigestId(nearbyCardShortId(card.pub)),
      // Another place or point is another scope revision, which has emptied the writers above.
      saidSinceMs: saysTheSame ? last.saidSinceMs : nearbyCardIssuedAtMs(card),
    });
    lease.updatedAtMs = nowMs;
    this.touchLease(lease);
    if (card.scope !== 'nearby') this.onPlaceCard?.(card.scope.slice('place:'.length));
    this.enforcePresenceBound();

    const audience = this.audience({ countKey: card.countKey, pub: card.pub, point: card.point, scope: card.scope }, { countsOnly: true, ...(viewerCapacity ? { capacity: viewerCapacity } : {}) });
    return {
      accepted: true,
      online: this.leases.size,
      nearby: audience.nearby,
      activeHeadcount: audience.nearby,
      pageable: audience.pageable,
      countRevision: this.revision,
      scopeRevision: lease.scopeRevision,
    };
  }

  /** Someone goes offline or moves on: their city stays, and nothing about them. A Place visit leaves no mark. */
  private markCity(lease: Pick<PresenceLease, 'scope' | 'point'>): void {
    if (lease.scope !== 'nearby' || this.visited.size >= this.config.capacity) return;
    const square = citySquare(lease.point);
    this.visited.set(publicLocationRegion(square), square);
  }

  /** Cities in which someone once appeared; none once `C` people are online. */
  visitedCities(nowMs = Date.now()): PublicLocation[] {
    this.purgeExpired(nowMs);
    return this.leases.size >= this.config.capacity ? [] : [...this.visited.values()];
  }

  /** People online in one pyramid cell or Place scope, from the authoritative live leases. */
  count(cellId: string, nowMs = Date.now()): number {
    this.purgeExpired(nowMs);
    return this.members.get(cellId)?.size ?? 0;
  }

  /** Place headcounts include the viewer and every other distinct live count key there. */
  placeCounts(nowMs = Date.now()): Array<{ placeId: string; count: number }> {
    this.purgeExpired(nowMs);
    return [...this.members]
      .filter(([key, value]) => key.startsWith('place:') && value.size > 0)
      .map(([key, value]) => ({ placeId: key.slice('place:'.length), count: value.size }))
      .sort((a, b) => a.placeId.localeCompare(b.placeId));
  }

  /** Which requested user ids have at least one live device writer. */
  onlineUserIds(userIds: readonly string[], nowMs = Date.now()): string[] {
    this.purgeExpired(nowMs);
    const live = new Set<string>();
    for (const lease of this.leases.values()) {
      for (const writer of lease.writers.values()) live.add(writer.card.userId);
    }
    return userIds.filter((userId) => live.has(userId));
  }

  /** A disposable test hub can shorten a departed user's existing lease before normal expiry. */
  shortenLeaseForTest(userId: string, nowMs = Date.now()): boolean {
    this.purgeExpired(nowMs);
    let found = false;
    for (const lease of this.leases.values()) {
      for (const writer of lease.writers.values()) {
        if (writer.card.userId !== userId) continue;
        writer.expiresAtMs = Math.min(writer.expiresAtMs, nowMs + 15_000);
        found = true;
      }
    }
    return found;
  }

  /**
   * Which of these public keys have a live writer in `scope` (§3.7 "Staying listed"): phones keep a
   * vouched card on their list past its signed expiry, so an idle area needs no gossip to stay
   * listed (OPEN-124). Only keys, never cards or points.
   */
  alivePubs(pubs: readonly string[], scope: string, nowMs = Date.now()): string[] {
    this.purgeExpired(nowMs);
    const live = new Set<string>();
    for (const lease of this.leases.values()) {
      if (lease.scope !== scope) continue;
      for (const pub of lease.writers.keys()) live.add(pub);
    }
    return pubs.filter((pub) => live.has(pub));
  }

  online(nowMs = Date.now()): number {
    this.purgeExpired(nowMs);
    return this.leases.size;
  }

  countRevision(nowMs = Date.now()): number {
    this.purgeExpired(nowMs);
    return this.revision;
  }

  /**
   * The cards of one viewer's page (§3.7 "Finding the local population", OPEN-86 E1). Page 1 holds
   * the first `min(C, A)` eligible identities without a page turn: everyone when `A <= C`, the
   * nearest `C` worldwide when the viewer's selected area holds no more than `C`, otherwise the best
   * of that area. Later pages (`after`) exist only inside a crowded area or Place. The viewer's
   * accepted lease, when it has one, decides its area; a request point is only the fallback.
   */
  introductions(input: {
    point: PyramidPoint | PublicLocation;
    scope?: string;
    excludePub?: string;
    /** The viewer's ranking beacon string; today's UTC-day fallback when absent or malformed. */
    beacon?: string;
    /** The last rank key of the viewer's previous page. */
    after?: NearbyRankKey | null;
    /** The viewer's own page size `C`; never above the hub's. */
    capacity?: number;
    /** What the viewer's list holds already: only the cards it lacks are sent (BUG-60). */
    have?: NearbyDigest | null;
    now?: Date;
  }): NearbyIntroductions {
    const nowMs = (input.now ?? new Date()).getTime();
    this.purgeExpired(nowMs);
    const scope = (input.scope ?? 'nearby') as NearbyCard['scope'];
    const countKey = input.excludePub ? this.countKeyForPub(input.excludePub) : undefined;
    const lease = countKey ? this.leases.get(countKey) : undefined;
    const point = lease && lease.scope === scope
      ? lease.point
      : isPublicLocation(input.point) ? input.point : snapPublicLocation(input.point, 1_000);
    const beacon = typeof input.beacon === 'string' && /^(?:beacon|utc-day):\d{4}-\d{2}-\d{2}(?::[0-9a-f]{64})?$/.test(input.beacon)
      ? input.beacon
      : nearbyDailyBeacon(nowMs);
    const page = this.audience(
      { ...(countKey ? { countKey } : {}), pub: input.excludePub ?? '', point, scope },
      { beacon, ...(input.after ? { after: input.after } : {}), ...(input.capacity ? { capacity: input.capacity } : {}) },
    );
    const { cards: wanted, ...audience } = page;
    const held = parseNearbyDigest(input.have, nowMs);
    const cards = held.size ? wanted.filter((card) => this.isNewsFor(held, card)) : wanted;
    return { cards, audience, online: this.leases.size, countRevision: this.revision };
  }

  /**
   * Somebody the viewer lacks, or holds a copy of that is `cardRefreshMs` old (as between two apps) or that says
   * something else. A change within a minute of the copy is missed here; it comes as news from the people around.
   */
  private isNewsFor(held: ReadonlyMap<string, number>, card: NearbyCard): boolean {
    const writer = this.leases.get(card.countKey)?.writers.get(card.pub);
    const copyIssuedAt = writer && held.get(writer.digestId);
    if (!writer || copyIssuedAt === undefined) return true;
    return nearbyCardIssuedAtMs(card) - copyIssuedAt >= this.config.cardRefreshMs
      || writer.saidSinceMs - copyIssuedAt > NEARBY_DIGEST_STEP_MS;
  }

  /** Online total plus exact live heat cells for a map view. */
  stats(bounds?: { west: number; south: number; east: number; north: number }, nowMs = Date.now()): NearbyStats {
    this.purgeExpired(nowMs);
    const online = this.leases.size;
    if (!bounds) return { online, heat: [], level: null, countRevision: this.revision };
    const width = bounds.west <= bounds.east ? bounds.east - bounds.west : 360 - bounds.west + bounds.east;
    const span = Math.max(width / 360, (bounds.north - bounds.south) / 180, 1e-9);
    const level = Math.max(0, Math.min(this.config.pyramidFinestLevel, Math.floor(Math.log2(48 / span))));
    // Group by published square first, then place each square's people on the heat cells. A square
    // larger than a cell is spread evenly over it: a rough fix's 10 km square painted a hot spot at
    // its centre, 5 km from the phones (OPEN-81 walk 2026-12-13).
    const published = new Map<string, NearbyMapSquare>();
    for (const lease of this.leases.values()) {
      if (lease.scope !== 'nearby') continue;
      const point = lease.point;
      const key = `${point.latitude},${point.longitude},${point.precisionMeters}`;
      const square = published.get(key);
      if (square) square.count += 1;
      else published.set(key, { ...point, count: 1 });
    }
    const cells = new Map<string, number>();
    for (const square of published.values()) {
      for (const [id, share] of spreadOverCells(square, level)) cells.set(id, (cells.get(id) ?? 0) + share);
    }
    const heat: NearbyHeatCell[] = [];
    const dots: NearbyMapDot[] = [];
    let dotsTruncated = false;
    const withDots = width <= MAP_DOT_MAX_SPAN_DEGREES && bounds.north - bounds.south <= MAP_DOT_MAX_SPAN_DEGREES;
    const squares = new Map<string, NearbyMapSquare>();
    if (withDots) {
      for (const lease of this.leases.values()) {
        if (lease.scope !== 'nearby') continue;
        const point = lease.point;
        const key = `${point.latitude},${point.longitude},${point.precisionMeters}`;
        const square = squares.get(key);
        if (square) square.count += 1;
        else if (squares.size < MAX_HEAT_CELLS && squareReachesBounds(point, bounds)) squares.set(key, { ...point, count: 1 });
        if (!pointInBounds(lease.point, bounds)) continue;
        if (dots.length >= MAX_MAP_DOTS) {
          dotsTruncated = true;
          continue;
        }
        const card = this.representativeCard(lease);
        dots.push({ ...lease.point, userId: card.userId, traveler: card.traveler });
      }
    }
    for (const [cellId, count] of cells) {
      const cell = parsePyramidCellId(cellId);
      if (!cell) continue;
      const box = pyramidCellBounds(cell);
      const point = { latitude: (box.south + box.north) / 2, longitude: (box.west + box.east) / 2 };
      if (!pointInBounds(point, bounds)) continue;
      heat.push({ ...point, count: Math.round(count * 10_000) / 10_000 });
      if (heat.length >= MAX_HEAT_CELLS) break;
    }
    return {
      online,
      heat,
      ...(withDots ? { dots, ...(dotsTruncated ? { dotsTruncated } : {}), squares: [...squares.values()] } : {}),
      level,
      countRevision: this.revision,
    };
  }

  /** One viewer's audience over the live leases of its scope, the viewer's own count key excluded. */
  private audience(
    viewer: { countKey?: string; pub: string; point: PublicLocation; scope: NearbyCard['scope'] },
    options: { beacon?: string; after?: NearbyRankKey; countsOnly?: boolean; capacity?: number } = {},
  ) {
    const others: NearbyCard[] = [];
    const add = (lease: PresenceLease | undefined) => {
      if (!lease || lease.countKey === viewer.countKey || lease.scope !== viewer.scope) return;
      const card = this.representativeCard(lease);
      if (card.pub !== viewer.pub) others.push(card);
    };
    if (viewer.scope === 'nearby') for (const lease of this.leases.values()) add(lease);
    else for (const countKey of this.members.get(viewer.scope) ?? []) add(this.leases.get(countKey));
    return selectNearbyAudience({
      viewer: { pub: viewer.pub, point: viewer.point, scope: viewer.scope },
      others,
      capacity: this.pageSize(options.capacity),
      beacon: options.beacon ?? nearbyDailyBeacon(Date.now()),
      ...(options.after ? { after: options.after } : {}),
      ...(options.countsOnly ? { countsOnly: true } : {}),
    });
  }

  /**
   * The viewer's page size: the hub's `C`, or a smaller `C` the viewer's own manifest/test build
   * uses. Counts and pages are viewer-relative, so a smaller value changes only that viewer's
   * view; it can never enlarge anyone's audience past the hub's `C`.
   */
  private pageSize(requested?: number): number {
    const hub = this.config.capacity;
    return Number.isSafeInteger(requested) && requested! >= 2 ? Math.min(hub, requested!) : hub;
  }

  private representativeCard(lease: PresenceLease): NearbyCard {
    const preferred = lease.writers.get(lease.countKey);
    if (preferred) return preferred.card;
    return [...lease.writers.values()]
      .sort((a, b) => a.card.pub.localeCompare(b.card.pub))[0]!.card;
  }

  private countKeyForPub(pub: string): string | undefined {
    for (const lease of this.leases.values()) if (lease.writers.has(pub)) return lease.countKey;
    return undefined;
  }

  private addToIndexes(lease: PresenceLease): void {
    for (const key of this.indexKeys(lease)) {
      let set = this.members.get(key);
      if (!set) {
        set = new Set();
        this.members.set(key, set);
      }
      set.add(lease.countKey);
    }
  }

  private removeFromIndexes(lease: PresenceLease): void {
    for (const key of this.indexKeys(lease)) {
      const set = this.members.get(key);
      set?.delete(lease.countKey);
      if (!set?.size) this.members.delete(key);
    }
  }

  private indexKeys(lease: Pick<PresenceLease, 'scope' | 'point'>): string[] {
    return lease.scope === 'nearby'
      ? pyramidCellIds(lease.point, this.config.pyramidFinestLevel)
      : [lease.scope];
  }

  private removeLease(lease: PresenceLease): void {
    this.markCity(lease);
    this.removeFromIndexes(lease);
    this.leases.delete(lease.countKey);
    this.bumpRevision();
  }

  private purgeExpired(nowMs: number): void {
    for (const lease of [...this.leases.values()]) {
      for (const [pub, writer] of lease.writers) {
        if (writer.expiresAtMs <= nowMs) lease.writers.delete(pub);
      }
      if (!lease.writers.size) this.removeLease(lease);
    }
  }

  private touchLease(lease: PresenceLease): void {
    this.leases.delete(lease.countKey);
    this.leases.set(lease.countKey, lease);
  }

  private enforcePresenceBound(): void {
    while (this.leases.size > MAX_PRESENCES) {
      const oldest = this.leases.values().next().value as PresenceLease | undefined;
      if (!oldest) break;
      this.removeLease(oldest);
    }
  }

  private bumpRevision(): void {
    this.revision = this.revision >= Number.MAX_SAFE_INTEGER ? 1 : this.revision + 1;
  }

  private scopeFingerprint(scope: NearbyCard['scope'], point: PublicLocation): string {
    return `${scope}|${point.latitude}|${point.longitude}|${point.precisionMeters}`;
  }

  private conflict(message: string, lease: PresenceLease): NearbyPresenceConflictError {
    return new NearbyPresenceConflictError(
      message,
      lease.scopeRevision,
      this.revision,
      lease.scope,
      { ...lease.point },
    );
  }

  private async verifyCountIdentity(card: NearbyCard): Promise<boolean> {
    if (card.countKey === card.pub) return card.countProof === undefined;
    const proof = card.countProof;
    if (!proof || proof.anchorPub !== card.countKey) return false;
    const crypto: LinkCrypto = {
      sign: async () => '',
      verify: async (data, signature, pub) => {
        try {
          return await SEA.verify(signature, pub) === data;
        } catch {
          return false;
        }
      },
      hash: async () => '',
      randomSecret: () => '',
    };
    const [forward, reverse] = await Promise.all([
      verifyLinkAttestation(proof.memberToAnchor, crypto),
      verifyLinkAttestation(proof.anchorToMember, crypto),
    ]);
    return forward && reverse;
  }
}

/** Most sample points per side when spreading one square's people over heat cells. */
const HEAT_SPREAD_SAMPLES = 8;

/**
 * A square's headcount on the heat cells of one level: all on its centre's cell when the square fits
 * in a cell, else spread evenly over a bounded grid of points across the square.
 */
function spreadOverCells(square: NearbyMapSquare, level: number): Map<string, number> {
  const out = new Map<string, number>();
  const bounds = publicLocationBounds(square);
  const cellWidth = 360 / 2 ** level;
  const cellHeight = 180 / 2 ** level;
  const columns = Math.min(HEAT_SPREAD_SAMPLES, Math.ceil((bounds.east - bounds.west) / cellWidth));
  const rows = Math.min(HEAT_SPREAD_SAMPLES, Math.ceil((bounds.north - bounds.south) / cellHeight));
  if (columns <= 1 && rows <= 1) {
    out.set(pyramidCellId(pyramidCell(square, level)), square.count);
    return out;
  }
  const share = square.count / (columns * rows);
  for (let i = 0; i < columns; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const point = {
        longitude: bounds.west + ((i + 0.5) / columns) * (bounds.east - bounds.west),
        latitude: bounds.south + ((j + 0.5) / rows) * (bounds.north - bounds.south),
      };
      const id = pyramidCellId(pyramidCell(point, level));
      out.set(id, (out.get(id) ?? 0) + share);
    }
  }
  return out;
}

/** A published square overlaps the view (its centre may lie outside it). */
function squareReachesBounds(point: PublicLocation, bounds: { west: number; south: number; east: number; north: number }): boolean {
  if (pointInBounds(point, bounds)) return true;
  if (bounds.west > bounds.east) return false;
  const square = publicLocationBounds(point);
  return square.south <= bounds.north && square.north >= bounds.south && square.west <= bounds.east && square.east >= bounds.west;
}

function pointInBounds(
  point: PyramidPoint,
  bounds: { west: number; south: number; east: number; north: number },
): boolean {
  if (point.latitude < bounds.south || point.latitude > bounds.north) return false;
  return bounds.west <= bounds.east
    ? point.longitude >= bounds.west && point.longitude <= bounds.east
    : point.longitude >= bounds.west || point.longitude <= bounds.east;
}
