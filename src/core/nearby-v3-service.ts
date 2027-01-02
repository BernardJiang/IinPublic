import {
  createNearbyCard,
  nearbyCardIssuedAtMs,
  parseNearbyCard,
  verifyNearbyCard,
  type NearbyCard,
  type NearbyCountIdentity,
  type NearbyCardScope,
} from '../shared/nearby-v3-card';
import type { NearbyV3Config } from '../shared/nearby-v3-config';
import { parseNearbyAudienceSummary, type NearbyAudienceSummary } from '../shared/nearby-v3-audience';
import {
  parseNearbyGossipMessage,
  type NearbyGossipMessage,
  type NearbyGossipReply,
} from '../shared/nearby-v3-gossip';
import { NearbyList, type NearbyDigest, type NearbyListEntry, type NearbyListOwner } from '../shared/nearby-v3-list';
import { metersBetween } from '../shared/active-rooms';
import { parseNearbyRankKey, type NearbyRankKey } from '../shared/nearby-v3-ranking';
import {
  isEstablishedBefore,
  isNearbyAttestorKey,
  nearbyBeaconString,
  nearbyUtcDay,
  verifyNearbyAgeProof,
  verifyNearbyBeacon,
  type NearbyAgeProof,
  type NearbyAttestorKey,
  type NearbyBeacon,
} from '../shared/nearby-v3-attestation';
import type { SeaSigningPair } from '../shared/p2p-runtime';
import type { PublicLocation } from '../shared/public-location';
import { hubTime } from '../shared/hub-time';

/**
 * One phone's Nearby v3 list (docs/design/nearby-and-place-chatrooms.md §3.7): it signs the user's
 * own card, reports it to the hub (counts and introductions), asks the hub for introductions only
 * when the list must start over (first start, a new public point or scope, an empty list), and keeps
 * the list current by one gossip swap per period with a random person on it. A person who does not
 * answer leaves the list at once.
 *
 * Everything outside the list logic is injected: the hub client, the peer link, signing, storage and
 * the clock, so the whole cycle runs in unit tests.
 */
/** What the hub adds to a heartbeat answer (unverified until the service checks it). */
export type NearbyHubHeartbeat = {
  beacon?: unknown;
  age?: unknown;
  attestor?: unknown;
  /** Everyone near this card's public point, excluding the card owner. */
  nearby?: unknown;
  /** Everyone whose Nearby/Place card is currently online. */
  online?: unknown;
  /** Monotonic hub count snapshot revision. */
  countRevision?: unknown;
  /** The count key's accepted scope revision. */
  scopeRevision?: unknown;
  /** The active Nearby area or Place holds more than `C` other identities (OPEN-86 E1). */
  pageable?: unknown;
};

/** The hub's page for a search: its cards and, from a current hub, which audience they come from. */
export type NearbyIntroductionsAnswer = { cards: NearbyCard[]; audience?: unknown };

/** A linked device uses this to adopt the accepted revision when it already shares the scope. */
export class NearbyHubPresenceConflictError extends Error {
  constructor(
    readonly acceptedRevision: number,
    readonly acceptedScope: NearbyCardScope,
    readonly acceptedPoint: PublicLocation,
    message = 'Nearby presence revision conflict',
  ) {
    super(message);
    this.name = 'NearbyHubPresenceConflictError';
  }
}

export type NearbyV3Hub = {
  heartbeat(card: NearbyCard): Promise<NearbyHubHeartbeat | void>;
  leave?(card: NearbyCard): Promise<unknown>;
  introductions(input: {
    point: PublicLocation;
    scope: NearbyCardScope;
    excludePub: string;
    /** My ranking beacon string, so the hub pages in my order. */
    beacon?: string;
    /** The last rank key of my previous group (a crowded area or Place only). */
    after?: NearbyRankKey;
    /** What my list holds: the hub sends only what I lack (BUG-60). An older hub sends everybody. */
    have?: NearbyDigest;
  }): Promise<NearbyCard[] | NearbyIntroductionsAnswer>;
  /** Which of these keys are live in this scope (§3.7 "Staying listed"); absent on an old hub client. */
  alive?(input: { pubs: string[]; scope: NearbyCardScope }): Promise<string[]>;
};

export type NearbyV3Link = {
  /** Send one gossip message to a person and wait for their answer; null when they did not answer. */
  request(to: NearbyCard, message: NearbyGossipMessage, timeoutMs: number): Promise<unknown>;
  /** Send without waiting for an answer (the swap's last message); falls back to `request`. */
  send?(to: NearbyCard, message: NearbyGossipMessage): Promise<void>;
  /**
   * False while nothing can be sent (the mesh is between rooms). A swap is then not tried at all:
   * found on real phones, an announce right after re-entering Nearby "failed" in 0 ms twice and
   * dropped a live person.
   */
  ready?(): boolean;
};

export type NearbyV3Position = { point: PublicLocation; traveler: boolean; scope: NearbyCardScope };

export type NearbyV3ServiceDeps = {
  config: () => NearbyV3Config;
  identity: () => {
    userId: string;
    pair: SeaSigningPair;
    stageName?: string;
    /** What my card says about my app (`nearby-v3-card.ts`); this build's own version if omitted. */
    appVersion?: string;
    /** Omitted for an unlinked device, whose count key is its own public key. */
    countIdentity?: NearbyCountIdentity;
  } | null;
  /** The public point to publish and the active scope; null publishes nothing (no point chosen yet). */
  position: () => NearbyV3Position | null;
  hub: NearbyV3Hub;
  link: NearbyV3Link;
  /**
   * Offline Nearby (`nearby-v3-local.ts`): post my card while the hub is unreachable; read the cards
   * posted around my point (they come back through `localCard`).
   */
  localBoard?: { post(card: NearbyCard): void; watch(point: { latitude: number; longitude: number }): void };
  /**
   * The people this phone reaches directly over Wi-Fi, Bluetooth or Wi-Fi Direct now (NEAR-1): on my
   * list whatever point they publish. Only this phone knows it; nothing I send may tell.
   */
  closePubs?: () => readonly string[];
  verify?: (card: unknown, maxLifetimeMs: number, now: Date) => Promise<boolean>;
  /**
   * Attestor keys a signed manifest pins (`extensions['nearby-v3'].attestorKeys`). Empty or absent:
   * the key the hub announces is trusted and kept.
   */
  pinnedAttestorKeys?: () => readonly NearbyAttestorKey[];
  sign?: typeof createNearbyCard;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  now?: () => number;
  random?: () => number;
  /** True while the app is in the background: gossip slows down (cards are still reissued). */
  isPaused?: () => boolean;
  /** True while nobody looks at the app: with nobody near, it asks the hub less often. Left out: as `isPaused`. */
  offScreen?: () => boolean;
  onChange?: (entries: readonly NearbyListEntry[]) => void;
  log?: (message: string) => void;
};

export const NEARBY_V3_STORAGE_KEY = 'iinpublic_nearby_v3_list_v1';
/** Last accepted local scope fingerprint/revision; ordinary card refreshes reuse the revision. */
export const NEARBY_V3_PRESENCE_STORAGE_KEY = 'iinpublic_nearby_v3_presence_v1';
/** Group number and boundary per scope, for the day (§3.7 "Meeting new people in groups"). */
export const NEARBY_V3_GROUPS_STORAGE_KEY = 'iinpublic_nearby_v3_groups_v1';

/**
 * Which group of my order I am meeting; `exhausted`: searches past the boundary found nobody.
 * `pageable`/`hasMore` come from the hub (OPEN-86 E1): "Meet new people" exists only when the
 * active crowded area or Place has another page, never for a sparse nearest-`C` fallback.
 */
export type NearbyGroupInfo = { group: number; exhausted: boolean; pageable: boolean; hasMore: boolean };

/** No `after`: the order changed since the last group was filled, so only `met` tells who is new. */
type NearbyGroupState = { day: string; group: number; after?: NearbyRankKey; met: string[] };
type NearbyPresenceState = { countKey: string; fingerprint: string; scopeRevision: number };
/** The hub's attestor key, today's beacon and my own age proof (§3.7 "Ranking"). */
export const NEARBY_V3_ATTESTATION_STORAGE_KEY = 'iinpublic_nearby_v3_attestation_v1';
const MAX_ATTESTOR_KEYS = 4;
const PAUSED_GOSSIP_FACTOR = 4;
/**
 * OPEN-124: a swap that changes nobody on the list doubles the time to the next one, up to this
 * long; any change (someone new or gone, my own card changed, a move) goes back to the regular
 * period. A link stays warm only 30 s, so each idle swap paid for a full knock and WebRTC connect
 * (four idle phones: about one new link a minute per neighbour, 2026-12-06).
 */
const QUIET_GOSSIP_MAX_MS = 5 * 60_000;
/** Covers opening a new link (WebRTC gives up after 10 s) plus the answer. */
const SWAP_TIMEOUT_MS = 15_000;
/**
 * A newcomer (or a changed card) swaps with this many of the nearest people at once, so a small
 * group sees a new arrival right away instead of one gossip period later for all but one of them.
 */
const ANNOUNCE_SWAPS = 3;
/**
 * Online, the hub vouches for who is still there and news travels as a rumour, so a swap is only a
 * slow repair (§3.7 "Spreading news and staying listed", OPEN-124 2026-12-13).
 */
const ONLINE_REPAIR_MS = 10 * 60_000;
/** How often a phone asks the hub which people on its list are live; a vouch lasts twice that. */
const ALIVE_CHECK_MS = 5 * 60_000;
const VOUCH_HOLD_MS = 2 * ALIVE_CHECK_MS;
/** A card this new stays even when the hub does not vouch for it yet (its heartbeat is on its way). */
const UNVOUCHED_GRACE_MS = 60_000;
/** A rumour stops after two "known" answers, after two "new" ones, or after four tries. */
const RUMOUR_NEW_ANSWERS = 2;
const RUMOUR_KNOWN_ANSWERS = 2;
const RUMOUR_MAX_TRIES = 4;
const RUMOUR_MAX_HOPS = 8;
/** How soon a tick that found the mesh between rooms tries again. */
const LINK_WAIT_RETRY_MS = 1_000;
/**
 * Whoever shows my list goes through all of it for each change. Up to this many people that is nothing;
 * with more, changes are told together, the longer the list the further apart (BUG-63).
 */
export const TELL_AT_ONCE_PEOPLE = 50;
const TELL_MS_PER_PERSON = 5;
const TELL_MAX_WAIT_MS = 2_000;
const MAX_VERIFIED_CACHE = 4_096;
/** While the list is empty, ask the hub again after this long, doubling up to one gossip period. */
const EMPTY_RETRY_MIN_MS = 5_000;
/** Searches past a group boundary that found nobody before the group counts as "met everyone". */
const EXHAUSTED_AFTER_EMPTY_SEARCHES = 2;
const MAX_GROUP_SCOPES = 32;
/** People listed only because they are close by, asked for a newer card in one pass. */
const CLOSE_REFRESH_SWAPS = 3;

export class NearbyV3Service {
  private list: NearbyList | null = null;
  /** Who the list was last told is close by. */
  private closeSignature = '';
  private ownCard: NearbyCard | null = null;
  private searchedKey = '';
  /** The day's order (beacon) the hub last answered in. */
  private searchedOrder = '';
  /** When I last started a swap with each person on my list, by pub. */
  private readonly contactedAt = new Map<string, number>();
  private lastGossipAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tellTimer: ReturnType<typeof setTimeout> | null = null;
  private toldAt = 0;
  /** A change nobody was told of yet. */
  private untold = false;
  private running = false;
  private runGeneration = 0;
  private ticking: Promise<void> | null = null;
  /** I left the hub on purpose and have not started again: a pass still running must not announce me (BUG-35). */
  private departed = false;
  private incoming = 0;
  private readonly counters = { swaps: 0, failedSwaps: 0, busy: 0, answered: 0, rumours: 0, rumoursKnown: 0, vouchChecks: 0 };
  private lastAliveCheckAt = 0;
  private listCapacity = 0;
  private persistedSignature: string | null = null;
  /** The last hub search found nobody: the next one that finds someone announces us. */
  private searchedEmpty = false;
  private emptyRetryMs = EMPTY_RETRY_MIN_MS;
  /** scope key → my group there today (absent: group 1). */
  private groups: Map<string, NearbyGroupState> | null = null;
  /** Hub searches since the last group switch that left the list empty. */
  private emptySearches = 0;
  private lastGroupSearchAt = 0;
  private waitingForLink = false;
  /**
   * The list of the scope I left (Nearby while I visit a Place, or a Place's), so returning restores
   * it at once instead of starting over; cards that expired meanwhile drop on merge.
   */
  private stashedByScope = new Map<string, NearbyCard[]>();
  /** The hub answered the last heartbeat or search; false = offline, so the local board is used. */
  private hubReachable = true;
  /** My last heartbeat failed: send it again on the next pass, not at the next 3-min reissue. */
  private heartbeatOwed = false;
  /** Swaps in a row that changed nobody on the list (OPEN-124), and list changes so far. */
  private quietSwaps = 0;
  private stirs = 0;
  /** The hub just became reachable again: reissue and announce on the next pass. */
  private backOnline = false;
  private lastLocalPostAt = 0;
  private readonly verified = new Map<string, boolean>();
  /** `pub|issuedAt` → the verified first-seen day of that card's key, or null (none or invalid). */
  private readonly ageSince = new Map<string, string | null>();
  private attestorKeys: NearbyAttestorKey[] = [];
  private beacon: NearbyBeacon | null = null;
  private ownAge: NearbyAgeProof | null = null;
  private attestationLoaded = false;
  /** People who did not answer, with the card they had: only a newer card brings them back. */
  private readonly silent = new Map<string, number>();
  /** When I last asked a silent person directly because someone else still listed them. */
  private readonly silentProbedAt = new Map<string, number>();
  private presenceState: NearbyPresenceState | null | undefined;
  /** The hub's audience for `audienceKey` (my scope, point and area size); null until it answers. */
  private audience: NearbyAudienceSummary | null = null;
  private audienceKey = '';
  /**
   * Someone new reached a non-pageable list by gossip: the crowd may have grown past `C` since the
   * search, so ask the hub again (at most once per gossip period).
   */
  private audienceStale = false;
  /** The hub's count revision at which I last asked for people missing on my list. */
  private missingAskedAt: unknown;
  /** The group scope this session is in; leaving it forgets its boundary (§3.7 "Beyond C"). */
  private activeGroupKey = '';
  private lastAudienceSearchAt = 0;
  private readonly deps: NearbyV3ServiceDeps;

  constructor(deps: NearbyV3ServiceDeps) {
    this.deps = deps;
  }

  entries(): readonly NearbyListEntry[] {
    return this.list?.entries() ?? [];
  }

  card(): NearbyCard | null {
    return this.ownCard;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.departed = false;
    this.runGeneration++;
    this.schedule(0);
    if (this.untold) this.changed();
  }

  /**
   * Stop the periodic work. By default this also leaves the hub at once (logout, app stop);
   * `leave: false` only freezes gossip and reissues, and the lease expires on its own.
   */
  stop(options: { leave?: boolean } = {}): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.tellTimer) clearTimeout(this.tellTimer);
    this.tellTimer = null;
    if (options.leave === false) return;
    this.departed = true;
    if (this.ownCard && this.deps.hub.leave) void this.deps.hub.leave(this.ownCard).catch(() => undefined);
  }

  /** My card is for a scope or point I am no longer at (or I left Nearby and still have one). */
  cardIsOutOfPlace(): boolean {
    const card = this.ownCard;
    if (!card) return false;
    const position = this.deps.position();
    const identity = this.deps.identity();
    if (!position) return true;
    const countKey = identity?.countIdentity?.countKey || identity?.pair.pub;
    return card.countKey !== countKey
      || card.scope !== position.scope || card.traveler !== position.traveler
      || card.point.latitude !== position.point.latitude || card.point.longitude !== position.point.longitude;
  }

  /**
   * Sends my card for where I am now, at once, if the one the hub has is out of place. Never waits
   * for a running tick: one can be stuck on slow swaps (two 15 s timeouts to someone who left), and
   * meanwhile the hub would keep introducing me in the Place I left (phone-path J-PLACE-11).
   */
  async reissueIfOutOfPlace(): Promise<void> {
    const position = this.deps.position();
    const identity = this.deps.identity();
    if (position && identity && this.cardIsOutOfPlace()) await this.reissueCard(position, identity, this.now(), this.deps.config());
  }

  /** The public point or scope changed: reissue the card and search again now. */
  async refresh(): Promise<void> {
    if (this.ticking) {
      await this.reissueIfOutOfPlace();
      // Then a fresh tick for the new position, not the one already running for the old.
      await this.ticking?.catch(() => undefined);
    }
    return this.tick().then(() => {
      if (this.waitingForLink) this.schedule(LINK_WAIT_RETRY_MS);
    });
  }

  /**
   * The hub's counts changed (a newer count revision from the map/online poll): send my current
   * card again so its answer refreshes my Nearby count and pageability now, not at the next
   * reissue (OPEN-86 E4 bounded staleness). Same card, same scope revision: no move, no new lease.
   */
  async refreshCounts(): Promise<void> {
    const card = this.ownCard;
    const position = this.deps.position();
    if (this.departed || !card || !position || this.cardIsOutOfPlace() || !this.hubReachable) return;
    if (Date.parse(card.expiresAt) <= this.now()) return;
    try {
      const answer = await this.announce(card);
      if (answer) this.absorbPageable(answer, position);
    } catch (error) {
      this.log(`count refresh failed: ${String(error)}`);
    }
  }

  /** Send my card to the hub. My goodbye may overtake it: then say goodbye again, or I stay listed for up to 6 minutes. */
  private async announce(card: NearbyCard): Promise<Awaited<ReturnType<NearbyV3ServiceDeps['hub']['heartbeat']>>> {
    const answer = await this.deps.hub.heartbeat(card);
    if (!this.departed) return answer;
    await this.deps.hub.leave?.(card).catch(() => undefined);
    return undefined;
  }

  /**
   * The link to this person could not be opened (a delivery gave up). That alone is no proof they
   * left — under load or behind a strict NAT a live phone can fail to connect — so ask them with a
   * swap now; only a swap that stays silent (twice) drops them.
   */
  probe(pub: string): Promise<void> {
    const entry = this.list?.get(pub);
    return entry ? this.gossipOnce(entry.card) : Promise.resolve();
  }

  /** Swaps to this person got no answer: drop them now. */
  reportUnreachable(pub: string): void {
    const entry = this.list?.get(pub);
    if (entry) {
      this.silent.set(pub, entry.issuedAtMs);
      if (this.silent.size > MAX_VERIFIED_CACHE) this.silent.delete(this.silent.keys().next().value as string);
    }
    if (this.list?.remove(pub)) { this.stirred(); this.changed(); }
  }

  /**
   * A card that reached me outside gossip (a knock carries the knocker's own card): merge it like a
   * swapped one, so the person who knocked is on my list before our link is even up.
   */
  async offerCard(card: NearbyCard): Promise<void> {
    await this.ingest([card], card.pub, { from: card.pub, hop: 0 });
  }

  /**
   * This person knocked while nothing could reach me and has given up since, perhaps taken me off their
   * list: a swap from my side puts us on each other's.
   */
  async callBack(card: NearbyCard, knockedAtMs: number): Promise<void> {
    if (!this.running || card.scope !== this.ensureList()?.ownerInfo.scope) return;
    if ((this.contactedAt.get(card.pub) ?? 0) > knockedAtMs || !await this.isValid(card)) return;
    this.log(`calling ${card.userId.slice(0, 8)} back: they knocked ${Math.round((this.now() - knockedAtMs) / 1000)} s ago`);
    await this.gossipOnce(card);
  }

  /** The group I am meeting in the current scope (1 when nothing was switched today). */
  groupInfo(): NearbyGroupInfo {
    const position = this.deps.position();
    const state = position ? this.groupState(position) : null;
    const group = state?.group ?? 1;
    const audience = position ? this.currentAudience(position) : null;
    const pageable = audience?.pageable === true;
    const exhausted = group > 1 && (this.list?.size ?? 0) === 0 && this.emptySearches >= EXHAUSTED_AFTER_EMPTY_SEARCHES;
    return { group, exhausted, pageable, hasMore: pageable && audience!.hasMore && !exhausted };
  }

  /** The hub's audience for where I am now, or null when it has not answered for this position. */
  audienceInfo(): NearbyAudienceSummary | null {
    const position = this.deps.position();
    return position ? this.currentAudience(position) : null;
  }

  private currentAudience(position: NearbyV3Position): NearbyAudienceSummary | null {
    return this.audienceKey === this.searchKeyFor(position) ? this.audience : null;
  }

  /** Scope, public point and selected area size: any change is a new audience and resets paging. */
  private searchKeyFor(position: NearbyV3Position): string {
    return `${position.scope}|${position.point.latitude}|${position.point.longitude}|${position.point.precisionMeters}`;
  }

  private setAudience(position: NearbyV3Position, audience: NearbyAudienceSummary | null): void {
    const key = this.searchKeyFor(position);
    const before = this.currentAudience(position);
    this.audience = audience;
    this.audienceKey = key;
    // A crowd that thinned below a page is no longer pageable: back to group 1 (§3.7 "Beyond C").
    if (audience && !audience.pageable && this.groupState(position)) {
      this.setGroupState(position, null);
      this.searchedKey = '';
      this.log('the audience no longer pages: back to group 1');
    }
    // Re-owns the list with the new area filter (it reports the change itself).
    this.ensureList();
    if (before?.mode !== audience?.mode || before?.pageable !== audience?.pageable || before?.hasMore !== audience?.hasMore) {
      this.changed();
    }
  }

  /**
   * "Meet new people" (§3.7 "Meeting new people in groups"): swap my whole group for the next `C`
   * people in my order. The last person's rank key becomes the boundary; the list empties and
   * searches again past it. False when there is no group to move on from.
   */
  async meetNewPeople(): Promise<boolean> {
    const position = this.deps.position();
    const list = this.ensureList();
    const last = list?.lastKey();
    if (!position || !list || !last) return false;
    // Only a crowded area or Place with another page pages; a sparse fallback never does.
    if (!this.groupInfo().hasMore) return false;
    const current = this.groupState(position);
    const met = [...new Set([
      ...(current?.met ?? []),
      ...list.entries().map((entry) => entry.card.pub),
    ])];
    // A new day (or its beacon, learned late) is another order. The last person's place in it says
    // nothing about who came before them in the old one: those were skipped (BUG-32).
    const sameOrder = this.searchedOrder === this.beaconString();
    this.setGroupState(position, {
      day: this.beaconString(),
      group: (current?.group ?? 1) + 1,
      ...(sameOrder ? { after: last } : {}),
      met,
    });
    this.log(`meeting new people: group ${(current?.group ?? 1) + 1}`);
    await this.restartSearch();
    return true;
  }

  /** "Back to group 1": forget today's boundary here and search from the start of my order. */
  async backToFirstGroup(): Promise<void> {
    const position = this.deps.position();
    if (!position || !this.groupState(position)) return;
    this.setGroupState(position, null);
    this.log('back to group 1');
    await this.restartSearch();
  }

  private async restartSearch(): Promise<void> {
    this.emptySearches = 0;
    this.lastGroupSearchAt = 0;
    this.searchedKey = '';
    this.ensureList();
    this.changed();
    await this.refresh();
  }

  /** Who is close by changed: the list follows now, not at the next pass. */
  closeChanged(): void {
    if (this.ownCard) this.ensureList();
  }

  /** The people close by, for the order in which links open. */
  closeUserIds(): ReadonlySet<string> {
    const list = this.list;
    return new Set(list?.entries().filter((entry) => list.isClose(entry.card.pub)).map((entry) => entry.card.userId));
  }

  /**
   * Must I get this person's card from them directly? Yes for somebody I cannot name, and for
   * somebody the hub and gossip do not bring me (`NearbyList.onlyBecauseClose`).
   */
  needsCard(pub: string | undefined): boolean {
    const entry = pub ? this.list?.get(pub) : undefined;
    return !entry || this.list!.onlyBecauseClose(entry);
  }

  /**
   * A card from the local board (offline Nearby) or from a phone next to me: merged like an
   * introduction (not proof its owner is alive, so a tombstone stays). Someone new is asked for a
   * swap at once, so they get my card even if only one of us is offline (and so posting).
   */
  async localCard(value: unknown): Promise<void> {
    const list = this.ownCard ? this.ensureList() : null;
    const own = this.ownCard;
    const card = value as NearbyCard;
    if (!list || !own || !card || typeof card !== 'object' || card.pub === own.pub || card.scope !== own.scope) return;
    const known = list.get(card.pub);
    await this.ingest([card]);
    if (!known && list.get(card.pub)) {
      this.log(`found ${card.userId.slice(0, 8)} nearby without the hub`);
      await this.gossipOnce(card);
    }
  }

  /** False while the hub is unreachable (offline Nearby uses the local board). */
  isHubReachable(): boolean {
    return this.hubReachable;
  }

  private setHubReachable(reachable: boolean): void {
    if (reachable === this.hubReachable) return;
    this.hubReachable = reachable;
    this.lastLocalPostAt = 0;
    if (reachable) {
      // Back from an outage: the people I found silent were silent because I was offline, so their
      // tombstones go. The next pass reissues my card and announces it, which lifts mine on their
      // side (they found me silent too); otherwise we rejoin only at the next reissue (3 min).
      this.silent.clear();
      this.backOnline = true;
    }
    this.log(reachable ? 'hub reachable again' : 'hub unreachable: posting my card on the local board');
  }

  /** Swaps started, failed (partner dropped), refused busy, and swaps this phone answered. */
  stats(): {
    swaps: number; failedSwaps: number; busy: number; answered: number;
    rumours: number; rumoursKnown: number; vouchChecks: number; size: number;
  } {
    return { ...this.counters, size: this.list?.size ?? 0 };
  }

  /** Run one swap now, whatever the period (diagnostics and tests). */
  gossipNow(): Promise<void> {
    return this.gossipOnce();
  }

  /** Ask the hub now who on my list is still there, whatever the period (tests). */
  aliveCheckNow(): Promise<void> {
    this.lastAliveCheckAt = 0;
    return this.tick();
  }

  /** One pass of due work. Safe to call at any time; overlapping calls share one pass. */
  tick(): Promise<void> {
    this.ticking ??= this.runTick().finally(() => { this.ticking = null; });
    return this.ticking;
  }

  /**
   * The receiving side of a swap: `fromPub` is the key the link authenticated. Returns the answer to
   * send back, or null to send nothing.
   */
  async handleMessage(fromPub: string, value: unknown): Promise<NearbyGossipMessage | null> {
    const message = parseNearbyGossipMessage(value);
    if (!message || message.kind === 'nearby-gossip-busy' || message.kind === 'nearby-gossip-reply'
      || message.kind === 'nearby-gossip-rumour-ack') return null;
    if (message.card.pub !== fromPub) return null;
    const list = this.ensureList();
    const config = this.deps.config();
    if (!list || !this.ownCard) return null;
    if (message.card.scope !== list.ownerInfo.scope) return null;
    if (message.kind === 'nearby-gossip-request' && message.beacon) await this.adoptBeacon(message.beacon);
    if (message.kind === 'nearby-gossip-push') {
      // Only the sender's own card is passed on as news; the cards they offer came by gossip.
      await this.ingest([message.card], fromPub, { from: fromPub, hop: 0 });
      await this.ingest(message.cards, fromPub);
      return null;
    }
    if (message.kind === 'nearby-gossip-rumour') {
      await this.ingest([message.card], fromPub);
      const useful = await this.ingest(message.cards, fromPub, { from: fromPub, hop: message.hop });
      return { kind: 'nearby-gossip-rumour-ack', version: 1, known: useful === 0 };
    }
    if (this.incoming >= config.incomingConnections) {
      return { kind: 'nearby-gossip-busy', version: 1, retryAfterMs: config.gossipPeriodMs };
    }
    this.incoming += 1;
    try {
      if (!await this.isValid(message.card)) return null;
      const nowMs = this.now();
      const offer = list.offerFor({
        receiver: this.ownerFor(message.card, message.after),
        digest: message.digest,
        ownCard: this.ownCard,
        swapCards: config.swapCards,
        refreshMs: config.cardRefreshMs,
        nowMs,
      });
      const reply: NearbyGossipReply = {
        kind: 'nearby-gossip-reply',
        version: 1,
        card: this.ownCard,
        digest: list.digest(nowMs),
        cards: offer.filter((card) => card !== this.ownCard),
        ...(this.beacon ? { beacon: this.beacon } : {}),
        ...(list.ownerInfo.after ? { after: list.ownerInfo.after } : {}),
      };
      await this.ingest([message.card], fromPub, { from: fromPub, hop: 0 });
      this.counters.answered += 1;
      // A swap trades cards both ways (they push theirs after my reply), so answering one is my
      // swap too: my own waits a full period. Both sides of a pair each swapped with the other
      // on their own clocks, a link and a knock apiece (OPEN-124).
      this.lastGossipAt = nowMs;
      return reply;
    } finally {
      this.incoming -= 1;
    }
  }

  private async runTick(): Promise<void> {
    const position = this.deps.position();
    const identity = this.deps.identity();
    if (!position || !identity) {
      if (this.ownCard) {
        this.log('left Nearby (in a Place or no point): my card is withdrawn');
        // Else the hub goes on introducing me to people who arrive after I hid (BUG-21).
        void this.deps.hub.leave?.(this.ownCard).catch(() => undefined);
      }
      // Not in Nearby (in a Place, or no point chosen): publish nothing. Coming back searches again
      // and announces with a newly signed card (people who found us silent take only a newer one).
      this.searchedKey = '';
      this.ownCard = null;
      return;
    }
    // Build (or restore) the list first: it pushes the roster that makes the app's mesh join
    // Nearby. Checking the mesh first deadlocked a reloaded page, whose mesh joins only on that
    // push (stage2/01: after a re-login the user waited for the mesh forever).
    const list = this.ensureList();
    if (!list) return;
    // The mesh is still joining Nearby: search and announce once it can send (in a second).
    const waiting = this.deps.link.ready?.() === false;
    if (waiting && !this.waitingForLink) this.log('waiting for the mesh to join Nearby before searching');
    this.waitingForLink = waiting;
    if (waiting) return;
    const config = this.deps.config();
    const nowMs = this.now();
    if (list.prune(nowMs)) { this.stirred(); this.changed(); }

    // A changed name, point or traveler flag reaches the nearest person at once (below); a plain
    // reissue before expiry travels with the next regular swap.
    const backOnline = this.backOnline;
    this.backOnline = false;
    // A failed heartbeat is retried every pass: the hub's lease lasts two reissue periods, so
    // waiting for the next reissue let one or two timeouts under load drop me from "M online".
    const cardDue = backOnline || this.heartbeatOwed || this.cardIsStale(position, identity.userId, nowMs, config);
    const changedCard = cardDue
      ? (await this.reissueCard(position, identity, nowMs, config)) || backOnline
      : false;

    const searchKey = this.searchKeyFor(position);
    let announce = false;
    // Past group 1 my partners' lists are not paged like mine, so a group short of C asks the hub
    // again once per gossip period (its rotating sample has people past my boundary).
    const laterGroup = !!list.ownerInfo.after || !!list.ownerInfo.excludedPubs?.length;
    const groupShort = laterGroup && list.size < config.capacity
      && nowMs - this.lastGroupSearchAt >= config.gossipPeriodMs;
    const audienceRecheck = this.audienceStale && nowMs - this.lastAudienceSearchAt >= config.gossipPeriodMs;
    // Whoever comes near finds my card at the hub and knocks. So with nobody near and nobody looking at the
    // app, the search only goes along when my card goes out anyway (every 3 minutes, not every 30 seconds).
    const alone = list.size === 0 && (cardDue || !this.searchedEmpty || !(this.deps.offScreen ?? this.deps.isPaused)?.());
    if (searchKey !== this.searchedKey || alone || groupShort || audienceRecheck) {
      if (laterGroup) this.lastGroupSearchAt = nowMs;
      const order = this.beaconString();
      this.audienceStale = false;
      this.lastAudienceSearchAt = nowMs;
      try {
        const answer = await this.deps.hub.introductions({
          point: position.point,
          scope: position.scope,
          excludePub: identity.pair.pub,
          beacon: order,
          ...(list.ownerInfo.after ? { after: list.ownerInfo.after } : {}),
          ...(list.size > 0 ? { have: list.digest(nowMs) } : {}),
        });
        this.setHubReachable(true);
        const cards = Array.isArray(answer) ? answer : Array.isArray(answer?.cards) ? answer.cards : [];
        const audience = Array.isArray(answer) ? null : parseNearbyAudienceSummary(answer?.audience);
        // An older hub sends no audience: keep the last one rather than enabling paging blindly.
        if (audience) this.setAudience(position, audience);
        // A newcomer (or someone who just moved) swaps with the nearest few people at once, so the
        // people around learn of them now rather than at their next period.
        announce = searchKey !== this.searchedKey || this.searchedEmpty;
        this.searchedKey = searchKey;
        await this.ingest(cards);
        this.searchedOrder = order;
        if (list.size > 0) {
          this.emptySearches = 0;
        } else if (++this.emptySearches === EXHAUSTED_AFTER_EMPTY_SEARCHES) {
          this.changed(); // the group bar can now say "met everyone here"
        }
        if (announce) this.log(`searched: the hub introduced ${cards.length}, my list has ${list.size}`);
        this.searchedEmpty = list.size === 0;
      } catch (error) {
        this.log(`hub introductions failed: ${String(error)}`);
        this.setHubReachable(false);
      }
    }

    this.deps.localBoard?.watch(position.point);
    if (!this.hubReachable && this.ownCard && (changedCard || nowMs - this.lastLocalPostAt >= config.gossipPeriodMs)) {
      this.lastLocalPostAt = nowMs;
      this.deps.localBoard?.post(this.ownCard);
    }

    const vouching = this.hubReachable && !!this.deps.hub.alive;
    if (vouching && list.size > 0 && nowMs - this.lastAliveCheckAt >= ALIVE_CHECK_MS) {
      this.lastAliveCheckAt = nowMs;
      await this.checkAlive(list, position.scope, nowMs);
    }
    await this.refreshOnlyClose(list, nowMs, config);

    if (announce || changedCard) this.stirred();
    const period = (vouching ? ONLINE_REPAIR_MS : this.gossipPeriod(config, list.size))
      * (this.deps.isPaused?.() ? PAUSED_GOSSIP_FACTOR : 1);
    if ((announce || changedCard) && list.size > 0) {
      this.lastGossipAt = nowMs;
      const nearest = [...list.entries()]
        .sort((a, b) => Number(list.isClose(b.card.pub)) - Number(list.isClose(a.card.pub)))
        .slice(0, ANNOUNCE_SWAPS);
      this.log(`announcing to ${nearest.map((entry) => entry.card.userId.slice(0, 8)).join(', ')}`);
      await Promise.all(nearest.map((entry) => this.gossipOnce(entry.card)));
    } else if (nowMs - this.lastGossipAt >= period) {
      this.lastGossipAt = nowMs;
      const stirs = this.stirs;
      await this.gossipOnce();
      if (this.stirs === stirs) this.quietSwaps += 1;
    }
    this.persist();
  }

  /** Sign and post a new card; true when people should hear of the change at once. */
  private async reissueCard(
    position: NearbyV3Position,
    identity: NonNullable<ReturnType<NearbyV3ServiceDeps['identity']>>,
    nowMs: number,
    config: NearbyV3Config,
  ): Promise<boolean> {
    const previous = this.ownCard;
    const sign = this.deps.sign ?? createNearbyCard;
    const countIdentity = identity.countIdentity ?? { countKey: identity.pair.pub };
    const scopeRevision = this.scopeRevision(position, countIdentity.countKey, nowMs);
    const card = await sign({
      userId: identity.userId,
      pair: identity.pair,
      ...(identity.stageName ? { stageName: identity.stageName } : {}),
      point: position.point,
      traveler: position.traveler,
      scope: position.scope,
      countIdentity,
      scopeRevision,
      ...(identity.appVersion ? { appVersion: identity.appVersion } : {}),
      lifetimeMs: config.cardLifetimeMs,
      age: this.ownAge,
      now: new Date(nowMs),
    });
    // I moved while it was being signed (left a Place, say): this card is already out of date and
    // must not reach the hub after the newer one.
    const current = this.deps.position();
    if (this.departed || !current || current.scope !== card.scope || current.traveler !== card.traveler
      || current.point.latitude !== card.point.latitude || current.point.longitude !== card.point.longitude) return false;
    // Linking/unlinking changes the count key. Retire this device's old writer before publishing the
    // new key so the short migration does not count one device in both identities.
    if (previous && previous.countKey !== card.countKey && this.deps.hub.leave) {
      await this.deps.hub.leave(previous).catch(() => undefined);
    }
    this.ownCard = card;
    try {
      const answer = await this.announce(card);
      if (this.departed) return false;
      this.heartbeatOwed = false;
      this.setHubReachable(true);
      if (answer) {
        await this.absorbHeartbeat(answer, card.pub);
        this.absorbPageable(answer, position);
      }
    } catch (error) {
      if (error instanceof NearbyHubPresenceConflictError
        && error.acceptedRevision > card.scopeRevision
        && error.acceptedScope === card.scope
        && error.acceptedPoint.latitude === card.point.latitude
        && error.acceptedPoint.longitude === card.point.longitude
        && error.acceptedPoint.precisionMeters === card.point.precisionMeters) {
        // A linked peer won the revision race for this same presence. Adopt it and re-sign once so
        // this device also becomes a live writer; otherwise the shared lease would disappear when
        // only the winning device logs out.
        this.savePresenceState({
          countKey: card.countKey,
          fingerprint: this.presenceFingerprint(position),
          scopeRevision: error.acceptedRevision,
        });
        return this.reissueCard(position, identity, nowMs, config);
      }
      this.log(`hub heartbeat failed: ${String(error)}`);
      this.heartbeatOwed = !(error instanceof NearbyHubPresenceConflictError);
      // A revision conflict proves the hub is reachable; other failures may be connectivity.
      this.setHubReachable(error instanceof NearbyHubPresenceConflictError);
    }
    return !!previous && (previous.stageName !== card.stageName
      || previous.countKey !== card.countKey
      || previous.scopeRevision !== card.scopeRevision
      || previous.scope !== card.scope
      || previous.traveler !== card.traveler
      || previous.point.latitude !== card.point.latitude
      || previous.point.longitude !== card.point.longitude);
  }

  /**
   * Someone else (a swap partner, the hub) still has a person I dropped as silent. The tombstone
   * keeps them out on hearsay, so people who left do not bounce back; but two failed swaps can be a
   * link that was still opening, and then the person stayed off my list until their next reissue
   * (3 min; release attempt 16, 2026-12-17: PH-1 without the C10). Ask them directly, once per
   * gossip period: an answer proves they are alive and lifts the tombstone (ingest's alivePub).
   */
  private probeSilent(card: NearbyCard): void {
    const nowMs = this.now();
    if (Date.parse(card.expiresAt) <= nowMs) return;
    const last = this.silentProbedAt.get(card.pub);
    if (last !== undefined && nowMs - last < this.deps.config().gossipPeriodMs) return;
    this.silentProbedAt.set(card.pub, nowMs);
    if (this.silentProbedAt.size > MAX_VERIFIED_CACHE) this.silentProbedAt.delete(this.silentProbedAt.keys().next().value as string);
    void (async () => {
      if (!await this.isValid(card)) return;
      if (!this.silent.has(card.pub) || this.list?.get(card.pub)) return;
      await this.gossipOnce(card, true);
    })().catch(() => undefined);
  }

  /**
   * Somebody new before anybody again (owner, 2026-12-23: the saving comes from not contacting the
   * same person repeatedly): whoever I asked longest ago, those never asked first; random among equals.
   */
  private leastRecentPartner(list: NearbyList, random: () => number): NearbyCard {
    const cards = list.entries().map((entry) => entry.card);
    const listed = new Set(cards.map((card) => card.pub));
    for (const pub of this.contactedAt.keys()) if (!listed.has(pub)) this.contactedAt.delete(pub);
    const oldest = Math.min(...cards.map((card) => this.contactedAt.get(card.pub) ?? 0));
    const waiting = cards.filter((card) => (this.contactedAt.get(card.pub) ?? 0) === oldest);
    return waiting[Math.floor(random() * waiting.length)]!;
  }

  private async gossipOnce(chosen?: NearbyCard, retry = false): Promise<void> {
    const list = this.list;
    const own = this.ownCard;
    // A chosen partner may be off my list (a silent person asked directly): an empty list is fine.
    if (!list || !own || (!chosen && list.size === 0)) return;
    if (this.deps.link.ready?.() === false) return;
    const config = this.deps.config();
    const random = this.deps.random ?? Math.random;
    const partner = chosen ?? this.leastRecentPartner(list, random);
    this.contactedAt.set(partner.pub, this.now());
    let answer: unknown;
    try {
      answer = await this.deps.link.request(partner, {
        kind: 'nearby-gossip-request',
        version: 1,
        card: own,
        digest: list.digest(this.now()),
        ...(this.beacon ? { beacon: this.beacon } : {}),
        ...(list.ownerInfo.after ? { after: list.ownerInfo.after } : {}),
      }, SWAP_TIMEOUT_MS);
    } catch {
      answer = null;
    }
    this.counters.swaps += 1;
    const reply = parseNearbyGossipMessage(answer);
    if (!reply) {
      this.counters.failedSwaps += 1;
      // One silent swap can be a link that was still opening (or a busy phone under load); ask
      // once more now, and only a second silence drops them. A person who left is still gone
      // within two swap timeouts.
      if (!retry && this.list?.get(partner.pub)) return this.gossipOnce(partner, true);
      if (this.list?.get(partner.pub)) this.log(`dropped ${partner.userId.slice(0, 8)}: two swaps unanswered`);
      this.reportUnreachable(partner.pub);
      return;
    }
    if (reply.kind === 'nearby-gossip-busy') this.counters.busy += 1;
    if (reply.kind !== 'nearby-gossip-reply' || reply.card.pub !== partner.pub) return;
    if (reply.beacon) await this.adoptBeacon(reply.beacon);
    await this.ingest([reply.card, ...reply.cards], reply.card.pub);
    const nowMs = this.now();
    const offer = list.offerFor({
      receiver: this.ownerFor(reply.card, reply.after),
      digest: reply.digest,
      ownCard: null,
      swapCards: config.swapCards - 1,
      refreshMs: config.cardRefreshMs,
      nowMs,
    });
    const push: NearbyGossipMessage = { kind: 'nearby-gossip-push', version: 1, card: own, cards: offer };
    void (this.deps.link.send ? this.deps.link.send(partner, push) : this.deps.link.request(partner, push, SWAP_TIMEOUT_MS))
      .catch(() => undefined);
  }

  /** Verify only the cards that would change the list, then merge them. */
  /**
   * `alivePub`: the person who just reached me directly (their swap, push or knock, or their answer
   * to mine). That is proof they are alive, so it lifts their tombstone; the tombstone only keeps
   * others' gossip and the hub from bringing back someone who stopped answering.
   */
  private async ingest(cards: NearbyCard[], alivePub?: string, spread?: { from: string; hop: number }): Promise<number> {
    const list = this.list;
    if (alivePub) { this.silent.delete(alivePub); this.silentProbedAt.delete(alivePub); }
    if (!list || !cards.length) return 0;
    const fresh = cards.filter((card) => {
      const silentSince = this.silent.get(card.pub);
      if (silentSince === undefined) return true;
      if (nearbyCardIssuedAtMs(card) <= silentSince) {
        this.probeSilent(card);
        return false;
      }
      this.silent.delete(card.pub);
      this.silentProbedAt.delete(card.pub);
      return true;
    });
    const useful = list.useful(fresh, this.now());
    const valid: NearbyCard[] = [];
    for (const card of useful) {
      if (!await this.isValid(card)) continue;
      await this.checkAge(card);
      valid.push(card);
    }
    if (!valid.length) return 0;
    // News: a person new to my list, or a held card whose point, scope, flag or name changed. A
    // plain reissue is not news (§3.7 "Spreading news").
    const news = spread ? valid.filter((card) => {
      const held = list.get(card.pub)?.card;
      return !held || held.scope !== card.scope || held.traveler !== card.traveler
        || (held.stageName ?? '') !== (card.stageName ?? '')
        || held.point.latitude !== card.point.latitude || held.point.longitude !== card.point.longitude;
    }) : [];
    const result = list.merge(valid, this.now());
    if (result.added && this.audience && !this.audience.pageable) this.audienceStale = true;
    if (result.added || result.dropped) this.stirred();
    if (result.added || result.refreshed || result.dropped) this.changed();
    const kept = news.filter((card) => {
      const entry = list.get(card.pub);
      return entry?.card === card && !list.onlyBecauseClose(entry);
    });
    if (spread && kept.length) void this.spreadRumour(kept, spread.from, spread.hop);
    return valid.length;
  }

  /**
   * Pass news on (§3.7 "Spreading news"): outward only (to people farther from the card's point than
   * I am, those nearest me first), skipping its owner and the person I heard it from; stop after two
   * "known", two "new", or four tries. Outward, because the people nearer than me heard it first:
   * the three a newcomer announces to are each other's nearest. Nearest me, not nearest the card:
   * that order crossed to the card's far side, met two who knew, and left out my own neighbor at
   * the edge until a chance swap.
   * Someone the card would not rank among their `C` nearest (counted among the cards I hold) is
   * skipped: the rumour stops at the edge of the people it matters to.
   */
  private async spreadRumour(cards: NearbyCard[], fromPub: string, hop: number): Promise<void> {
    if (hop >= RUMOUR_MAX_HOPS) return;
    const config = this.deps.config();
    for (const card of cards) {
      const list = this.list;
      const own = this.ownCard;
      if (!list || !own || this.deps.link.ready?.() === false) return;
      const placeScoped = card.scope !== 'nearby';
      const distance = (a: NearbyCard) => (placeScoped ? 0 : metersBetween(a.point, card.point));
      const people = list.entries().map((entry) => entry.card);
      const mine = placeScoped ? 0 : metersBetween(own.point, card.point);
      const candidates = people
        .filter((other) => other.pub !== card.pub && other.pub !== fromPub)
        .filter((other) => placeScoped || distance(other) >= mine)
        .filter((other) => placeScoped || people.length < config.capacity
          || people.filter((third) => third.pub !== other.pub
            && metersBetween(third.point, other.point) < metersBetween(card.point, other.point)).length < config.capacity)
        .sort((a, b) => (placeScoped ? 0 : metersBetween(own.point, a.point) - metersBetween(own.point, b.point)));
      let fresh = 0;
      let known = 0;
      let tries = 0;
      for (const target of candidates) {
        if (fresh >= RUMOUR_NEW_ANSWERS || known >= RUMOUR_KNOWN_ANSWERS || tries >= RUMOUR_MAX_TRIES) break;
        tries += 1;
        this.counters.rumours += 1;
        let answer: unknown = null;
        try {
          answer = await this.deps.link.request(target, {
            kind: 'nearby-gossip-rumour', version: 1, card: own, cards: [card], hop: hop + 1,
          }, SWAP_TIMEOUT_MS);
        } catch {
          answer = null;
        }
        const ack = parseNearbyGossipMessage(answer);
        // No answer is no proof they left: try the next person.
        if (!ack || ack.kind !== 'nearby-gossip-rumour-ack') continue;
        if (ack.known) {
          this.counters.rumoursKnown += 1;
          known += 1;
        } else {
          fresh += 1;
        }
      }
      if (tries) this.log(`passed on ${card.userId.slice(0, 8)} (hop ${hop + 1}): ${fresh} new of ${tries}`);
    }
  }

  /** The hub is not asked about people listed only because they are close by: they are, themselves. */
  private async refreshOnlyClose(list: NearbyList, nowMs: number, config: NearbyV3Config): Promise<void> {
    const due = list.entries()
      .filter((entry) => nowMs - entry.issuedAtMs >= config.cardRefreshMs && list.onlyBecauseClose(entry))
      .slice(0, CLOSE_REFRESH_SWAPS);
    await Promise.all(due.map((entry) => this.gossipOnce(entry.card)));
  }

  /**
   * Ask the hub which people on my list are live in my scope (§3.7 "Staying listed"): those stay
   * past their card's expiry until the next check plus a margin; the others leave now, unless
   * their card is under a minute old. Not asked about: who is listed only because they are close by.
   */
  private async checkAlive(list: NearbyList, scope: NearbyCardScope, nowMs: number): Promise<void> {
    const pubs = list.entries().filter((entry) => !list.onlyBecauseClose(entry)).map((entry) => entry.card.pub);
    if (!pubs.length) return;
    let alive: string[];
    try {
      alive = await this.deps.hub.alive!({ pubs, scope });
    } catch (error) {
      this.log(`hub alive check failed: ${String(error)}`);
      return;
    }
    if (this.list !== list || list.ownerInfo.scope !== scope) return;
    this.counters.vouchChecks += 1;
    const live = new Set(alive);
    list.vouch(live, nowMs + VOUCH_HOLD_MS);
    let gone = 0;
    for (const pub of pubs) {
      const entry = list.get(pub);
      if (!entry || live.has(pub) || nowMs - entry.issuedAtMs < UNVOUCHED_GRACE_MS) continue;
      if (list.remove(pub)) gone += 1;
    }
    if (gone) {
      this.log(`the hub no longer lists ${gone} of my ${pubs.length}: dropped`);
      this.stirred();
      this.changed();
    }
  }

  /** The list's people changed: gossip goes back to the regular period (OPEN-124). */
  private stirred(): void {
    this.stirs += 1;
    this.quietSwaps = 0;
  }

  /**
   * The time between my own swaps: the regular period, doubled per quiet swap in a row. The cap
   * leaves a refreshed card (reissued every few minutes) about three spreading rounds per doubling of
   * the list before it expires: 100 s for four phones, the regular period for a full list.
   */
  private gossipPeriod(config: NearbyV3Config, size: number): number {
    const rounds = 3 * Math.max(1, Math.ceil(Math.log2(size + 1)));
    const cap = Math.max(config.gossipPeriodMs, Math.min(QUIET_GOSSIP_MAX_MS, config.cardLifetimeMs / rounds));
    return Math.min(cap, config.gossipPeriodMs * 2 ** Math.min(this.quietSwaps, 10));
  }

  private async isValid(card: NearbyCard): Promise<boolean> {
    const key = `${card.pub}|${card.issuedAt}`;
    const known = this.verified.get(key);
    if (known !== undefined) return known;
    const maxLifetimeMs = this.deps.config().cardLifetimeMs;
    const now = new Date(this.now());
    const ok = this.deps.verify
      ? await this.deps.verify(card, maxLifetimeMs, now)
      : (await verifyNearbyCard(card, { maxLifetimeMs, now })).ok;
    this.verified.set(key, ok);
    if (this.verified.size > MAX_VERIFIED_CACHE) this.verified.delete(this.verified.keys().next().value as string);
    return ok;
  }

  private cardIsStale(position: NearbyV3Position, userId: string, nowMs: number, config: NearbyV3Config): boolean {
    const card = this.ownCard;
    if (!card) return true;
    const identity = this.deps.identity();
    const countKey = identity?.countIdentity?.countKey || identity?.pair.pub;
    return card.userId !== userId
      || card.countKey !== countKey
      || (card.stageName ?? '') !== (identity?.stageName ?? '')
      || card.scope !== position.scope
      || card.traveler !== position.traveler
      || card.point.latitude !== position.point.latitude
      || card.point.longitude !== position.point.longitude
      || card.point.precisionMeters !== position.point.precisionMeters
      || (!!this.ownAge && card.age?.since !== this.ownAge.since)
      || nowMs - nearbyCardIssuedAtMs(card) >= config.cardReissueMs;
  }

  /** Scope/point changes advance once; ordinary reissues and heartbeats reuse the revision. */
  private scopeRevision(position: NearbyV3Position, countKey: string, nowMs: number): number {
    const fingerprint = this.presenceFingerprint(position);
    const previous = this.loadPresenceState();
    if (previous?.countKey === countKey && previous.fingerprint === fingerprint) return previous.scopeRevision;
    const scopeRevision = Math.max(1, nowMs, (previous?.scopeRevision ?? 0) + 1);
    this.savePresenceState({ countKey, fingerprint, scopeRevision });
    return scopeRevision;
  }

  private presenceFingerprint(position: NearbyV3Position): string {
    return `${position.scope}|${position.point.latitude}|${position.point.longitude}|${position.point.precisionMeters}`;
  }

  private savePresenceState(state: NearbyPresenceState): void {
    this.presenceState = state;
    try {
      this.deps.storage?.setItem(NEARBY_V3_PRESENCE_STORAGE_KEY, JSON.stringify(this.presenceState));
    } catch {
      // In-memory monotonicity remains for this session when storage is unavailable.
    }
  }

  private loadPresenceState(): NearbyPresenceState | null {
    if (this.presenceState !== undefined) return this.presenceState;
    this.presenceState = null;
    try {
      const raw = this.deps.storage?.getItem(NEARBY_V3_PRESENCE_STORAGE_KEY);
      if (!raw) return this.presenceState;
      const value = JSON.parse(raw) as Partial<NearbyPresenceState>;
      if (typeof value.countKey === 'string' && typeof value.fingerprint === 'string'
        && Number.isSafeInteger(value.scopeRevision) && Number(value.scopeRevision) >= 1) {
        this.presenceState = value as NearbyPresenceState;
      }
    } catch {
      this.presenceState = null;
    }
    return this.presenceState;
  }

  /** A partner's list as they rank it, past their group boundary when they sent one. */
  private ownerFor(card: NearbyCard, after?: NearbyRankKey): NearbyListOwner {
    return {
      pub: card.pub, point: card.point, scope: card.scope, beacon: this.beaconString(), isEstablished: this.isEstablished,
      ...(after ? { after } : {}),
    };
  }

  private beaconString(): string {
    return nearbyBeaconString(this.beacon, this.now());
  }

  /** In dense ties, keys the hub saw before today rank first (§3.7 "Ranking"). */
  private readonly isEstablished = (card: NearbyCard): boolean =>
    isEstablishedBefore(this.ageSince.get(`${card.pub}|${card.issuedAt}`), nearbyUtcDay(this.now()));

  /**
   * The hub counts more people around me than my list has: news passed from one to the next misses somebody now and
   * then, and the next repair swap is up to ten minutes away (BUG-61). Once per change of the counts, as some
   * are never on my list (an app too old to talk to).
   */
  private askWhenSomebodyIsMissing(answer: NearbyHubHeartbeat): void {
    const list = this.list;
    const expected = Math.min(Number(answer.nearby), this.deps.config().capacity);
    if (!list || !(list.size < expected) || answer.countRevision === this.missingAskedAt) return;
    this.missingAskedAt = answer.countRevision;
    this.audienceStale = true;
  }

  /**
   * A heartbeat says whether my audience pages now (people arrived or left since the search). In
   * group 1 that is also whether another page exists; past group 1 only a search can tell.
   */
  private absorbPageable(answer: NearbyHubHeartbeat, position: NearbyV3Position): void {
    this.askWhenSomebodyIsMissing(answer);
    if (typeof answer.pageable !== 'boolean') return;
    const known = this.currentAudience(position);
    if (!known || known.pageable === answer.pageable) return;
    const group = this.groupState(position)?.group ?? 1;
    this.setAudience(position, {
      ...known,
      pageable: answer.pageable,
      hasMore: answer.pageable && (group === 1 || known.hasMore),
      // A crowded area that thinned becomes the sparse fallback, and the other way round.
      ...(known.mode !== 'place' ? { mode: answer.pageable ? 'area' as const : 'nearest' as const } : {}),
    });
    this.searchedKey = '';
  }

  /** Today's beacon, the hub's key and my age proof, from a heartbeat answer. */
  private async absorbHeartbeat(answer: NearbyHubHeartbeat, ownPub: string): Promise<void> {
    this.loadAttestation();
    let changed = false;
    if (isNearbyAttestorKey(answer.attestor) && !this.attestorKeys.some((key) => key.keyId === (answer.attestor as NearbyAttestorKey).keyId)) {
      const pinned = this.deps.pinnedAttestorKeys?.() ?? [];
      if (!pinned.length || pinned.some((key) => key.keyId === (answer.attestor as NearbyAttestorKey).keyId)) {
        this.attestorKeys = [answer.attestor as NearbyAttestorKey, ...this.attestorKeys].slice(0, MAX_ATTESTOR_KEYS);
        this.log(`learned the hub's attestor key ${this.attestorKeys[0]!.keyId.slice(0, 8)}`);
        changed = true;
        // Ages that could not be checked before can be now.
        for (const [key, since] of this.ageSince) if (since === null) this.ageSince.delete(key);
      }
    }
    if (await this.adoptBeacon(answer.beacon)) changed = true;
    if (answer.age && (await verifyNearbyAgeProof(answer.age, ownPub, this.keys()))
      && (answer.age as NearbyAgeProof).since !== this.ownAge?.since) {
      this.ownAge = answer.age as NearbyAgeProof;
      changed = true;
    }
    if (changed) {
      this.saveAttestation();
      await this.recheckAges();
    }
  }

  /** Take a verified beacon for today that I do not have yet; true when it changed my order. */
  private async adoptBeacon(value: unknown): Promise<boolean> {
    if (!value) return false;
    this.loadAttestation();
    const today = nearbyUtcDay(this.now());
    if (this.beacon?.day === today) return false;
    const beacon = await verifyNearbyBeacon(value, this.keys());
    if (!beacon || beacon.day !== today) return false;
    this.beacon = beacon;
    this.saveAttestation();
    this.log(`today's beacon ${beacon.value.slice(0, 8)} (${beacon.day})`);
    return true;
  }

  private keys(): NearbyAttestorKey[] {
    const pinned = this.deps.pinnedAttestorKeys?.() ?? [];
    return pinned.length ? this.attestorKeys.filter((key) => pinned.some((pin) => pin.keyId === key.keyId)).concat(
      pinned.filter((pin) => !this.attestorKeys.some((key) => key.keyId === pin.keyId)),
    ) : this.attestorKeys;
  }

  private async checkAge(card: NearbyCard): Promise<void> {
    const key = `${card.pub}|${card.issuedAt}`;
    if (this.ageSince.has(key)) return;
    const since = card.age ? await verifyNearbyAgeProof(card.age, card.pub, this.keys()) : null;
    this.ageSince.set(key, since);
    if (this.ageSince.size > MAX_VERIFIED_CACHE) this.ageSince.delete(this.ageSince.keys().next().value as string);
  }

  /** Verify the ages of the cards on my list again (a key was learned), then re-rank. */
  private async recheckAges(): Promise<void> {
    const list = this.list;
    if (!list) return;
    for (const entry of list.entries()) await this.checkAge(entry.card);
    list.setOwner({ ...list.ownerInfo, beacon: this.beaconString(), isEstablished: this.isEstablished });
    this.changed();
  }

  private loadAttestation(): void {
    if (this.attestationLoaded) return;
    this.attestationLoaded = true;
    try {
      const raw = this.deps.storage?.getItem(NEARBY_V3_ATTESTATION_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as { keys?: unknown; beacon?: unknown; age?: unknown };
      if (Array.isArray(saved.keys)) this.attestorKeys = saved.keys.filter(isNearbyAttestorKey).slice(0, MAX_ATTESTOR_KEYS);
      // Trusted as stored: both were verified before they were saved, and the card that carries
      // the age proof is checked again by everyone who ranks it.
      if (saved.beacon && typeof saved.beacon === 'object') this.beacon = saved.beacon as NearbyBeacon;
      if (saved.age && typeof saved.age === 'object') this.ownAge = saved.age as NearbyAgeProof;
    } catch {
      // Unreadable: learned again from the next heartbeat.
    }
  }

  private saveAttestation(): void {
    try {
      this.deps.storage?.setItem(NEARBY_V3_ATTESTATION_STORAGE_KEY, JSON.stringify({
        keys: this.attestorKeys,
        beacon: this.beacon,
        age: this.ownAge,
      }));
    } catch {
      // Storage unavailable: kept in memory.
    }
  }

  /** The list for the current position, created or re-ranked when the owner, scope or day changed. */
  private ensureList(): NearbyList | null {
    const position = this.deps.position();
    const identity = this.deps.identity();
    if (!position || !identity) return null;
    this.loadAttestation();
    // Moving to another point or area size, or entering/leaving a Place, starts again at group 1.
    const groupKey = this.groupScopeKey(position);
    if (this.activeGroupKey && this.activeGroupKey !== groupKey) {
      this.loadGroups().delete(this.activeGroupKey);
      this.saveGroups();
    }
    this.activeGroupKey = groupKey;
    const group = this.groupState(position);
    const after = group?.after;
    const owner: NearbyListOwner = {
      pub: identity.pair.pub,
      point: position.point,
      scope: position.scope,
      beacon: this.beaconString(),
      isEstablished: this.isEstablished,
      ...(after ? { after } : {}),
      ...(group?.met.length ? { excludedPubs: group.met } : {}),
      ...(this.areaFor(position) ? { area: this.areaFor(position)! } : {}),
    };
    const capacity = this.deps.config().capacity;
    if (this.list && this.list.ownerInfo.pub === owner.pub && this.list.ownerInfo.scope !== owner.scope) {
      // A Place's members are not my Nearby list (and the other way round): one list per scope.
      this.stashedByScope.set(this.list.ownerInfo.scope, this.list.entries().map((entry) => entry.card));
      this.list = this.newList(owner, capacity);
      const stashed = this.stashedByScope.get(owner.scope) ?? [];
      this.stashedByScope.delete(owner.scope);
      if (stashed.length) this.list.merge(stashed, this.now());
      this.changed();
      return this.list;
    }
    if (!this.list || this.list.ownerInfo.pub !== owner.pub || this.listCapacity !== capacity) {
      const previous = this.list?.ownerInfo.pub === owner.pub ? this.list.entries().map((entry) => entry.card) : this.load(owner.pub);
      this.list = this.newList(owner, capacity);
      if (previous.length) this.list.merge(previous, this.now());
      this.changed();
      return this.list;
    }
    const current = this.list.ownerInfo;
    if (current.scope !== owner.scope
      || current.beacon !== owner.beacon
      || current.after !== owner.after
      || current.excludedPubs !== owner.excludedPubs
      || current.area?.latitude !== owner.area?.latitude
      || current.area?.longitude !== owner.area?.longitude
      || current.area?.precisionMeters !== owner.area?.precisionMeters
      || current.point.latitude !== owner.point.latitude
      || current.point.longitude !== owner.point.longitude) {
      this.list.setOwner(owner);
      this.changed();
    }
    const close = this.closeNow();
    if (close.join() !== this.closeSignature) {
      this.closeSignature = close.join();
      if (this.list.setClose(close)) { this.stirred(); this.changed(); }
    }
    return this.list;
  }

  private newList(owner: NearbyListOwner, capacity: number): NearbyList {
    const list = new NearbyList(owner, { capacity });
    this.listCapacity = capacity;
    const close = this.closeNow();
    this.closeSignature = close.join();
    list.setClose(close);
    return list;
  }

  private closeNow(): string[] {
    return [...(this.deps.closePubs?.() ?? [])].sort();
  }

  /** A crowded Nearby audience keeps only cards inside my selected area (OPEN-86 E1/E2). */
  private areaFor(position: NearbyV3Position): PublicLocation | null {
    if (position.scope !== 'nearby') return null;
    const audience = this.currentAudience(position);
    return audience?.mode === 'area' ? audience.area ?? position.point : null;
  }

  /**
   * Nearby groups belong to a public point and area size; a Place's to the Place (its pin never
   * moves). Changing either starts again at group 1.
   */
  private groupScopeKey(position: NearbyV3Position): string {
    return position.scope === 'nearby'
      ? `nearby|${position.point.latitude},${position.point.longitude},${position.point.precisionMeters}`
      : position.scope;
  }

  /** Today's group here, or null for group 1 (a new day's beacon reorders everyone). */
  private groupState(position: NearbyV3Position): NearbyGroupState | null {
    const groups = this.loadGroups();
    const key = this.groupScopeKey(position);
    const state = groups.get(key);
    if (!state) return null;
    if (state.day === this.beaconString()) return state;
    groups.delete(key);
    this.saveGroups();
    return null;
  }

  private setGroupState(position: NearbyV3Position, state: NearbyGroupState | null): void {
    const groups = this.loadGroups();
    const key = this.groupScopeKey(position);
    groups.delete(key);
    if (state) groups.set(key, state);
    while (groups.size > MAX_GROUP_SCOPES) groups.delete(groups.keys().next().value as string);
    this.saveGroups();
  }

  private loadGroups(): Map<string, NearbyGroupState> {
    if (this.groups) return this.groups;
    this.groups = new Map();
    try {
      const saved = JSON.parse(this.deps.storage?.getItem(NEARBY_V3_GROUPS_STORAGE_KEY) || '{}') as Record<string, unknown>;
      for (const [key, value] of Object.entries(saved)) {
        const row = value as Partial<NearbyGroupState> | null;
        const after = parseNearbyRankKey(row?.after);
        const met = Array.isArray(row?.met)
          ? [...new Set(row.met.filter((pub): pub is string => typeof pub === 'string' && pub.length > 0))]
          : [];
        if ((after || met.length) && typeof row?.day === 'string' && Number.isInteger(row.group) && row.group! > 1) {
          this.groups.set(key, { day: row.day, group: row.group!, ...(after ? { after } : {}), met });
        }
      }
    } catch {
      // Unreadable: every scope starts at group 1.
    }
    return this.groups;
  }

  private saveGroups(): void {
    try {
      this.deps.storage?.setItem(NEARBY_V3_GROUPS_STORAGE_KEY, JSON.stringify(Object.fromEntries(this.loadGroups())));
    } catch {
      // Storage unavailable: kept in memory.
    }
  }

  private load(ownerPub: string): NearbyCard[] {
    try {
      const raw = this.deps.storage?.getItem(NEARBY_V3_STORAGE_KEY);
      if (!raw) return [];
      const saved = JSON.parse(raw) as { owner?: unknown; cards?: unknown };
      if (saved.owner !== ownerPub || !Array.isArray(saved.cards)) return [];
      return saved.cards.map(parseNearbyCard).filter((card): card is NearbyCard => !!card);
    } catch {
      return [];
    }
  }


  private persist(): void {
    const list = this.list;
    if (!list || !this.deps.storage) return;
    const cards = list.entries().map((entry) => entry.card);
    const signature = cards.map((card) => `${card.pub}|${card.issuedAt}`).join(',');
    if (signature === this.persistedSignature) return;
    try {
      this.deps.storage.setItem(NEARBY_V3_STORAGE_KEY, JSON.stringify({ owner: list.ownerInfo.pub, cards }));
      this.persistedSignature = signature;
    } catch {
      // Storage full or unavailable: the list rebuilds from the hub and gossip after a restart.
    }
  }

  private schedule(delayMs: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    const generation = this.runGeneration;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick().catch((error) => this.log(`tick failed: ${String(error)}`)).finally(() => {
        if (!this.running || generation !== this.runGeneration) return;
        const config = this.deps.config();
        const regular = Math.min(config.gossipPeriodMs, config.cardReissueMs);
        if (this.waitingForLink) {
          this.schedule(LINK_WAIT_RETRY_MS);
          return;
        }
        if ((this.list?.size ?? 0) === 0) {
          this.schedule(Math.min(regular, this.emptyRetryMs));
          this.emptyRetryMs = Math.min(regular, this.emptyRetryMs * 2);
          return;
        }
        this.emptyRetryMs = EMPTY_RETRY_MIN_MS;
        const jitter = (this.deps.random ?? Math.random)() * 0.2 * config.gossipPeriodMs;
        this.schedule(regular + jitter);
      });
    }, delayMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private changed(): void {
    this.untold = true;
    const people = this.entries().length;
    const apart = people > TELL_AT_ONCE_PEOPLE ? Math.min(TELL_MAX_WAIT_MS, people * TELL_MS_PER_PERSON) : 0;
    // A clock set back must not make this wait longer.
    const wait = Math.min(apart, apart - (Date.now() - this.toldAt));
    if (wait > 0) this.tellTimer ??= setTimeout(() => this.tell(), wait);
    else this.tell();
  }

  private tell(): void {
    if (this.tellTimer) clearTimeout(this.tellTimer);
    this.tellTimer = null;
    this.untold = false;
    this.toldAt = Date.now();
    this.deps.onChange?.(this.entries());
  }

  private now(): number {
    return this.deps.now?.() ?? hubTime();
  }

  private log(message: string): void {
    (this.deps.log ?? ((text: string) => console.info(`[nearby-v3] ${text}`)))(message);
  }
}
