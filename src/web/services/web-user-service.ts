import { fetchWithTimeout } from './fetch-with-timeout';
import {
  User,
  QuestionAnswer,
  KnownPerson,
  RelationshipLabel,
  TalkIntakeFilters,
  type Reputation,
  type Tag,
} from '../../shared/types';
import { publicLocationRegion, type PublicLocation } from '../../shared/public-location';
import { LocationPrivacy } from '../../shared/location';
import { deriveBackendApiBaseFromLocation, WebGunService } from './web-gun-service';
import { v4 as uuidv4 } from 'uuid';
import { userIdForKeys } from '../../shared/user-key-id';
import { generateRandomStageName, normalizeQuestionKey } from '../../shared/user-utils';
import { getSEA } from '../sea-gun';
import type { GunPair } from './gun-bridge';
import {
  assertBlockTargetAllowed,
  assertStageNameAllowed,
  TECHSUPPORT_HEADSHOT,
  TECHSUPPORT_NETWORK_ROLE,
  TECHSUPPORT_ROOT_USER_ID,
  TECHSUPPORT_STAGE_NAME,
} from '../../shared/techsupport';
import {
  buildUserTagsEnvelope,
  buildUserTagWeightMap,
  diffUserTags,
  USER_TAGS_KEY,
  type UserTagsEnvelope,
} from '../../shared/user-tags';
import { blockPairHash } from '../../shared/block-pair';
import { signOwnWord, type BlockWord, type OwnWordKind } from '../../shared/own-word';
import { HubBlockOutbox, HubRefusal } from './hub-block-outbox';
import { recordBlockSignal, recordSharedBlockSignal as mergeSharedBlockSignal } from '../../shared/block-signal';
import { getDefaultTalkIntakeFilters } from '../../shared/talk-intake-filters';
import type { SignedFriendMark } from '../../shared/friend-mark';
import type { SignedPersonMark } from '../../shared/person-mark';

const USER_TAGS_DELTA_KEY = 'user-tags-delta';
const TAG_INDEX_KEY = 'tag-index';

type PrivateUserData = Pick<
  User,
  | 'profile' | 'languages' | 'interests' | 'knownPeople' | 'blockedUserIds'
  | 'receivedBlockSignals' | 'sharedBlockSignals' | 'talkFilters'
> & {
  headshot?: string;
};

/**
 * `KnownPerson` used to carry a single `label: RelationshipLabel`; it now carries
 * `labels: RelationshipLabel[]` so a contact can belong to more than one group at once.
 * Private-data JSON is decrypted straight off the wire with no schema-version field, so an
 * already-persisted single-label record still has `label`, not `labels`, until it's rewritten —
 * normalize on every read so old contacts don't silently disappear from their group.
 */
export function normalizeKnownPeople(list: unknown): KnownPerson[] {
  if (!Array.isArray(list)) return [];
  return list.map((raw) => {
    const entry = (raw ?? {}) as Record<string, unknown> & { label?: RelationshipLabel };
    const existingLabels = Array.isArray(entry['labels'])
      ? (entry['labels'] as RelationshipLabel[]).filter((l): l is RelationshipLabel => typeof l === 'string')
      : [];
    const labels = existingLabels.length > 0
      ? existingLabels
      : (typeof entry.label === 'string' ? [entry.label] : []);
    const { label: _legacyLabel, ...rest } = entry;
    return { ...rest, labels } as KnownPerson;
  });
}
type PublicProfileFoundation = {
  headshot?: string | null;
  languagesJson?: string;
  profileJson?: string;
  interestsJson?: string;
};

const PRIVATE_USER_DATA_KEY = 'profile';
const PUBLIC_PROFILE_FOUNDATION_KEY = 'user-public-profile';
const PUBLIC_TALK_FILTERS_KEY = 'user-talk-filters';
// Non-enumerable existence marker per block relationship — see src/shared/block-pair.ts.
const BLOCK_PAIRS_KEY = 'block-pairs';
const TECHSUPPORT_ROOT_META_KEY = 'network-root-techsupport';

export class WebUserService {
  constructor(private gunService: WebGunService) {}

  /** K7-adjacent WP5 wiring: fires after every successful private-data write with the FULL
   * resulting user — WebDeviceSyncService listens to mirror talkFilters changes into every
   * syncing peer's outbox. A single choke point (every mutator already routes through
   * putPrivateUserData) rather than instrumenting each individual mutator. */
  private privateUserDataChangeListener: ((user: User) => void) | null = null;

  setPrivateUserDataChangeListener(listener: (user: User) => void): void {
    this.privateUserDataChangeListener = listener;
  }

  private static readonly DEFAULT_REPUTATION: Reputation = {
    questionsAnswered: 0,
    talksSent: 0,
    matchesFound: 0,
    friendsCount: 0,
    mutualFriendsCount: 0,
    likedCount: 0,
    dislikedCount: 0,
    starRating: 3.0,
    reviewCount: 0,
    ageVerified: false,
    ageVerificationVotes: 0,
    blockCount: 0,
    isHidden: false,
  };

  private async readReputationSubNode(userId: string): Promise<Reputation> {
    let repRaw: any = null;
    // Prefer direct Gun sub-node reads when available, but remain compatible with
    // unit-test mocks that only implement get()/put() helpers.
    const gun = typeof (this.gunService as any).getGun === 'function'
      ? (this.gunService as any).getGun()
      : null;
    const canReadSubNode =
      !!gun &&
      typeof gun.get === 'function' &&
      typeof gun.get(`users/${userId}`)?.get === 'function' &&
      typeof gun.get(`users/${userId}`).get('reputation')?.once === 'function';

    if (canReadSubNode) {
      repRaw = await new Promise<any>((resolve) => {
        let settled = false;
        const settle = (v: any) => {
          if (settled) return;
          settled = true;
          resolve(v);
        };
        gun.get(`users/${userId}`).get('reputation').once((data: any) => settle(data));
        setTimeout(() => settle(null), 1000);
      });
    } else {
      try {
        repRaw = await this.gunService.get(`users/${userId}/reputation`);
      } catch {
        repRaw = null;
      }
    }

    if (!repRaw || typeof repRaw !== 'object') return { ...WebUserService.DEFAULT_REPUTATION };
    const { _, ...rest } = repRaw as any;
    // Gun may wrap stored objects under a nested `#` key; unwrap for stable reads.
    const repCandidate = rest && typeof rest === 'object' && (rest['#'] && typeof rest['#'] === 'object')
      ? rest['#']
      : rest;
    const merged = { ...WebUserService.DEFAULT_REPUTATION, ...(repCandidate as any) } as any;
    return {
      questionsAnswered: Number(merged.questionsAnswered ?? 0),
      talksSent: Number(merged.talksSent ?? 0),
      matchesFound: Number(merged.matchesFound ?? 0),
      friendsCount: Number(merged.friendsCount ?? 0),
      mutualFriendsCount: Number(merged.mutualFriendsCount ?? 0),
      likedCount: Number(merged.likedCount ?? 0),
      dislikedCount: Number(merged.dislikedCount ?? 0),
      starRating: Number(merged.starRating ?? WebUserService.DEFAULT_REPUTATION.starRating),
      reviewCount: Number(merged.reviewCount ?? 0),
      ageVerified: !!merged.ageVerified,
      ageVerificationVotes: Number(merged.ageVerificationVotes ?? 0),
      blockCount: Number(merged.blockCount ?? 0),
      isHidden: !!merged.isHidden,
    };
  }

  private getApiBase(): string {
    if (typeof window === 'undefined' || !window.location) return '';
    const { protocol, hostname, port } = window.location;
    if ((protocol !== 'http:' && protocol !== 'https:') || !hostname) return '';
    return deriveBackendApiBaseFromLocation(protocol, hostname, port);
  }

  private async putNested(path: string[], data: any): Promise<void> {
    const gun = this.gunService.getGun();
    await new Promise<void>((resolve, reject) => {
      let ref: any = gun;
      for (const segment of path) {
        ref = ref.get(segment);
      }
      const timeoutId = setTimeout(() => reject(new Error('Nested Gun put timed out')), 5000);
      ref.put(data, (ack: any) => {
        clearTimeout(timeoutId);
        if (ack?.err) reject(new Error(String(ack.err)));
        else resolve();
      });
    });
  }

  /**
   * The square last published for me. Every copy of my public record carries this one: the record's own
   * `location` can be older and finer than the size I chose since (BUG-36).
   */
  private publicRegion = '';
  /** The one the hub's copy has, once it has confirmed one. */
  private syncedRegion: string | undefined;

  private buildPublicUserRecord(user: User): Omit<User, 'headshot'> & { headshot: string } {
    const publicProfile = (user.profile || []).filter((entry) =>
      String((entry as QuestionAnswer & { visibility?: string }).visibility || 'public') === 'public',
    );
    const publicUser: Omit<User, 'headshot'> & { headshot: string } = {
      id: user.id,
      stageName: user.stageName,
      profile: publicProfile,
      reputation: user.reputation,
      location: { region: this.publicRegion, chatrooms: [] },
      languages: user.languages || ['en'],
      interests: user.interests || [],
      createdAt: user.createdAt,
      lastActive: user.lastActive,
      knownPeople: [],
      headshot: user.headshot || '',
    };

    if (user.pub) publicUser.pub = user.pub;
    if (user.epub) publicUser.epub = user.epub;
    if (user.networkRole) publicUser.networkRole = user.networkRole;
    if (user.supportMuted) publicUser.supportMuted = user.supportMuted;

    return publicUser;
  }

  private buildPrivateUserData(user: User): PrivateUserData {
    return {
      profile: user.profile || [],
      languages: user.languages || ['en'],
      interests: user.interests || [],
      knownPeople: user.knownPeople ?? [],
      blockedUserIds: user.blockedUserIds ?? [],
      receivedBlockSignals: user.receivedBlockSignals ?? {},
      sharedBlockSignals: user.sharedBlockSignals ?? {},
      ...(user.talkFilters ? { talkFilters: user.talkFilters } : {}),
      headshot: user.headshot || '',
    };
  }

  private buildPublicProfileFoundation(user: User): {
    headshot: string;
    languagesJson: string;
    profileJson: string;
    interestsJson: string;
  } {
    const publicProfile = (user.profile || []).filter((entry) => {
      const visibility = String((entry as QuestionAnswer & { visibility?: string }).visibility || 'public');
      return visibility === 'public';
    });
    return {
      headshot: user.headshot || '',
      languagesJson: JSON.stringify(user.languages || ['en']),
      profileJson: JSON.stringify(publicProfile),
      interestsJson: JSON.stringify(user.interests || []),
    };
  }

  private async putPublicProfileFoundation(user: User): Promise<void> {
    await this.gunService.put(
      `${PUBLIC_PROFILE_FOUNDATION_KEY}/${user.id}`,
      this.buildPublicProfileFoundation(user),
    );
  }

  /**
   * My whole public record, signed with my keys, so that nobody else can say who I am (src/shared/own-word.ts). The
   * server takes it from the app; the copy in the shared graph is for a server that lost it, and for others on my Wi-Fi.
   */
  private async syncPublicUserToApi(user: User): Promise<void> {
    const apiBase = this.getApiBase();
    if (!apiBase) return;
    let signedAt = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const controller = new AbortController();
      // The phone node now waits for its hub publish before acknowledging the public key.
      const timeout = setTimeout(() => controller.abort(), 10_000);
      const record = this.buildPublicUserRecord(user);
      try {
        signedAt = Math.max(Date.now(), signedAt + 1);
        const signed = await this.signAsMe('record', user, record, signedAt);
        // A phone's node keeps its own copy of what it is sent.
        if (signed && !this.gunService.isNativeNode?.()) void this.gunService.put(`users/${user.id}`, { signed }).catch(() => {});
        const response = await fetch(`${apiBase}/api/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The plain fields are for a server before 1.0.519; the others take only what is signed.
          body: JSON.stringify({ ...record, id: user.id, ...(signed ? { signed } : {}) }),
          signal: controller.signal,
        });
        if (response.ok) {
          this.syncedRegion = record.location.region;
          return;
        }
        // My clock was ahead once and is right again: the server has a word from "later".
        const { newest } = await response.json().catch(() => ({})) as { newest?: unknown };
        if (typeof newest === 'number') signedAt = Math.max(signedAt, newest);
      } catch {
        // Retry below; local Gun remains source of truth if the API path is unavailable.
      } finally {
        clearTimeout(timeout);
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }

  /** What I say about myself, signed; undefined for a user who is not the one these keys belong to. */
  private async signAsMe(kind: OwnWordKind, user: Pick<User, 'id' | 'pub'>, content: object, at = Date.now()): Promise<string | undefined> {
    const pair = this.gunService.getStoredPair?.();
    if (!pair?.pub || !pair.priv || !pair.epub) return undefined;
    const mine = user.pub ? user.pub === pair.pub : this.currentUserProvider?.()?.id === user.id || userIdForKeys(pair) === user.id;
    return mine ? signOwnWord(kind, user.id, content, pair, at) : undefined;
  }

  /**
   * Public-record syncs to the API, one at a time per user, newest record last. A new user's first
   * sync retries in the background (up to 10 s a try); a rename right after could land first and
   * the late first sync then put the generated `User…` name back on the hub. Contacts elsewhere
   * read the API record as the live name, so the row flipped between the two names (five-phone
   * starter tags, 2026-11-21).
   */
  private readonly apiSyncs = new Map<string, { running: Promise<void>; latest: User }>();

  /** `changes`: the only fields that are new in `user`; the others may be older than what is on its way. */
  private syncPublicUserToApiBestEffort(user: User, changes: Partial<User> = user): void {
    const queued = this.apiSyncs.get(user.id);
    if (queued) {
      queued.latest = { ...queued.latest, ...changes };
      return;
    }
    const entry = { latest: user, running: Promise.resolve() };
    this.apiSyncs.set(user.id, entry);
    entry.running = (async () => {
      await Promise.resolve(); // what is asked for in one go is sent once
      let sent: User | undefined;
      // Whatever arrives while one sync is in flight is sent next, merged, so the last word wins.
      while (sent !== entry.latest) {
        sent = entry.latest;
        await this.syncPublicUserToApi(sent).catch(() => {});
      }
    })().finally(() => { this.apiSyncs.delete(user.id); });
  }

  async syncPublicUserForRelay(user: User): Promise<void> {
    this.syncPublicUserToApiBestEffort(user);
    await this.apiSyncs.get(user.id)?.running;
  }

  private async putPublicTalkFilters(userId: string, talkFilters: TalkIntakeFilters): Promise<void> {
    // The relay-side intake mirror cannot evaluate membership in this user's SEA-private
    // knownPeople list. Publishing the switch would reveal a privacy choice without enabling
    // enforcement, so keep it only in the owner-encrypted preference record and linked-device sync.
    const publicTalkFilters = { ...talkFilters };
    delete publicTalkFilters.contactsOnlyTalks;
    delete publicTalkFilters.residentsOnlyTalks;
    await this.gunService.put(`${PUBLIC_TALK_FILTERS_KEY}/${userId}`, {
      filtersJson: JSON.stringify(publicTalkFilters),
    });
  }

  /**
   * Last-published tag envelope per user, kept in-memory so an update can publish
   * a minimal delta (REQ-SIM-05) and reconcile only the changed inverted-index
   * entries (spec §22.4.1) without a racy Gun nested-read.
   */
  private readonly lastPublishedTags = new Map<string, UserTagsEnvelope>();

  private async putUserTags(user: User, now: Date = new Date()): Promise<void> {
    const prev = this.lastPublishedTags.get(user.id);
    const nextTags = buildUserTagWeightMap(user.interests);

    if (!prev) {
      const envelope = buildUserTagsEnvelope(user.interests, now);
      await this.gunService.put(`${USER_TAGS_KEY}/${user.id}`, envelope);
      await this.reconcileTagIndex(user.id, {}, envelope.tags);
      this.lastPublishedTags.set(user.id, envelope);
      return;
    }

    // O(1) hash change-detect; skip the publish entirely if nothing changed.
    const { envelope, delta } = diffUserTags(prev, nextTags, now);
    if (!delta) return;

    await this.gunService.put(`${USER_TAGS_KEY}/${user.id}`, envelope);
    await this.gunService.put(`${USER_TAGS_DELTA_KEY}/${user.id}`, delta);
    await this.reconcileTagIndex(user.id, prev.tags, envelope.tags);
    this.lastPublishedTags.set(user.id, envelope);
  }

  /** Maintain the inverted `tag-index/<tag>` index for added/removed tags only. */
  private async reconcileTagIndex(
    userId: string,
    prevTags: Record<string, number>,
    nextTags: Record<string, number>,
  ): Promise<void> {
    const touched = new Map<string, boolean>();
    for (const tag of Object.keys(nextTags)) if (!(tag in prevTags)) touched.set(tag, true);
    for (const tag of Object.keys(prevTags)) if (!(tag in nextTags)) touched.set(tag, false);
    await Promise.all(
      [...touched.entries()].map(([tag, present]) =>
        this.gunService.put(`${TAG_INDEX_KEY}/${tag}`, { [userId]: present }),
      ),
    );
  }

  private putUserTagsBestEffort(user: User, now: Date = new Date()): void {
    void this.putUserTags(user, now).catch((error) => {
      console.warn('user-tags write skipped (best-effort):', error);
    });
  }

  /**
   * Serializes read-modify-write cycles on the private user record. Every mutator
   * reads the whole record (getUser → mergePrivateUserData) and writes the whole
   * record back (putPrivateUserData); without this lock two concurrent mutations
   * (e.g. blockUser racing the boot-time addKnownPerson for TechSupport) silently
   * lose one of the updates.
   */
  private privateDataLock: Promise<unknown> = Promise.resolve();

  private async withPrivateDataLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.privateDataLock.then(fn, fn);
    this.privateDataLock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async putPrivateUserData(user: User): Promise<void> {
    const pair = this.gunService.getStoredPair();
    if (!pair || !user.pub || pair.pub !== user.pub) {
      return;
    }
    await this.gunService.putPrivate(PRIVATE_USER_DATA_KEY, this.buildPrivateUserData(user));
    this.privateUserDataChangeListener?.(user);
  }

  private async mergePrivateUserData(user: User): Promise<User> {
    const pair = this.gunService.getStoredPair();
    if (!pair || !user.pub || pair.pub !== user.pub) {
      return user;
    }

    try {
      const privateData = (await this.gunService.getPrivate(PRIVATE_USER_DATA_KEY)) as PrivateUserData | null;
      if (!privateData) {
        return user;
      }

      return {
        ...user,
        profile: privateData.profile || user.profile || [],
        languages: privateData.languages || user.languages || ['en'],
        interests: privateData.interests || user.interests || [],
        knownPeople: normalizeKnownPeople(privateData.knownPeople ?? user.knownPeople ?? []),
        blockedUserIds: privateData.blockedUserIds ?? user.blockedUserIds ?? [],
        receivedBlockSignals: privateData.receivedBlockSignals ?? user.receivedBlockSignals ?? {},
        sharedBlockSignals: privateData.sharedBlockSignals ?? user.sharedBlockSignals ?? {},
        ...((privateData.talkFilters ?? user.talkFilters)
          ? { talkFilters: privateData.talkFilters ?? user.talkFilters! }
          : {}),
        ...(privateData.headshot ? { headshot: privateData.headshot } : {}),
      };
    } catch {
      return user;
    }
  }

  private parsePublicArray<T>(value: string | undefined, fallback: T[]): T[] {
    if (!value) return fallback;
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed as T[] : fallback;
    } catch {
      return fallback;
    }
  }

  private async readPublicProfileFoundation(user: User): Promise<PublicProfileFoundation | null> {
    const apiBase = this.getApiBase();
    if (apiBase) {
      try {
        // Bounded: every getUser() runs this, often inside withPrivateDataLock, so one hung
        // request used to stall every later private-data write (gui-responsiveness-audit.md F17).
        const response = await fetchWithTimeout(
          `${apiBase}/api/users/${encodeURIComponent(user.id)}`,
          { cache: 'no-store' },
          3_000,
        );
        if (response.ok) {
          const publicUser = await response.json() as Partial<User>;
          return {
            headshot: publicUser.headshot || '',
            languagesJson: JSON.stringify(publicUser.languages || user.languages || ['en']),
            profileJson: JSON.stringify(publicUser.profile || user.profile || []),
            interestsJson: JSON.stringify(publicUser.interests || user.interests || []),
          };
        }
      } catch {
        // Fall back to Gun below for offline/local-only use.
      }
    }
    try {
      return await this.gunService.get(`${PUBLIC_PROFILE_FOUNDATION_KEY}/${user.id}`) as PublicProfileFoundation | null;
    } catch {
      return null;
    }
  }

  private async mergePublicProfileFoundation(user: User): Promise<{ user: User; foundation: PublicProfileFoundation | null }> {
    const foundation = await this.readPublicProfileFoundation(user);
    if (!foundation) return { user, foundation };
    const { headshot: _staleHeadshot, ...withoutStaleHeadshot } = user;
    return {
      foundation,
      user: {
        ...withoutStaleHeadshot,
        ...(foundation.headshot ? { headshot: foundation.headshot } : {}),
        languages: this.parsePublicArray(foundation.languagesJson, user.languages || ['en']),
        profile: this.parsePublicArray(foundation.profileJson, user.profile || []),
        interests: this.parsePublicArray(foundation.interestsJson, user.interests || []),
      },
    };
  }

  async publishIdentityKeys(userId: string, pair: GunPair): Promise<void> {
    await this.gunService.put(`users/${userId}`, {
      pub: pair.pub,
      epub: pair.epub,
    });
    try {
      const user = await this.readOwnUser(userId);
      this.syncPublicUserToApiBestEffort({ ...user, pub: pair.pub, epub: pair.epub });
    } catch {
      // Identity was already written to local Gun; API sync remains best-effort.
    }
  }

  async hasAnyUser(): Promise<boolean> {
    const apiBase = this.getApiBase();
    if (apiBase) {
      try {
        const root = await fetchWithTimeout(`${apiBase}/api/users/${encodeURIComponent(TECHSUPPORT_ROOT_USER_ID)}`, {
          cache: 'no-store',
        });
        if (root.ok) return true;
      } catch {
        // Fall back to the local Gun graph below when the HTTP API is unavailable.
      }
    }

    const gun = this.gunService.getGun();
    return new Promise<boolean>((resolve) => {
      let found = false;
      const timeoutId = setTimeout(() => resolve(found), 750);
      gun.get('users').map().once((data: any, key: string) => {
        if (found) return;
        if (!key || key.startsWith('_') || !data || typeof data !== 'object') return;
        found = true;
        clearTimeout(timeoutId);
        resolve(true);
      });
    });
  }

  async createTechSupportRoot(userData: Partial<User> = {}): Promise<User> {
    return this.createUser({
      ...userData,
      id: TECHSUPPORT_ROOT_USER_ID,
      stageName: TECHSUPPORT_STAGE_NAME,
      headshot: userData.headshot || TECHSUPPORT_HEADSHOT,
      languages: userData.languages || ['en'],
      profile: Array.isArray(userData.profile) && userData.profile.length > 0 ? userData.profile : [
        {
          id: 'techsupport_profile_role',
          question: 'Role',
          answer: 'IinPublic network support',
          isAuto: false,
          answeredAt: new Date(),
        },
      ],
      interests: userData.interests || [],
      networkRole: TECHSUPPORT_NETWORK_ROLE,
    });
  }

  async createUser(userData: Partial<User>): Promise<User> {
    // Made from its keys, so that everybody can check whose it is (src/shared/user-key-id.ts).
    const userId = userData.id
      || (userData.pub && userData.epub ? userIdForKeys({ pub: userData.pub, epub: userData.epub }) : uuidv4());
    const now = new Date();
    const stageName = userData.stageName || generateRandomStageName();
    assertStageNameAllowed(stageName, {
      allowTechSupportRoot: userId === TECHSUPPORT_ROOT_USER_ID,
    });

    const userBase = {
      id: userId,
      stageName,
      profile: userData.profile || [],
      reputation: {
        questionsAnswered: 0,
        talksSent: 0,
        matchesFound: 0,
        friendsCount: 0,
        mutualFriendsCount: 0,
        likedCount: 0,
        dislikedCount: 0,
        starRating: 3.0,
        reviewCount: 0,
        ageVerified: false,
        ageVerificationVotes: 0,
        blockCount: 0,
        isHidden: false,
      },
      location: LocationPrivacy.sanitizeBlurredLocation(userData.location),
      languages: userData.languages || ['en'],
      interests: userData.interests || [],
      talkFilters: userData.talkFilters || getDefaultTalkIntakeFilters(userData.languages),
      createdAt: now,
      lastActive: now,
      knownPeople: userData.knownPeople ?? [],
      ...(userData.networkRole ? { networkRole: userData.networkRole } : {}),
      ...(userData.supportMuted ? { supportMuted: userData.supportMuted } : {}),
    };

    const user: User = userData.headshot ? { ...userBase, headshot: userData.headshot } : userBase;
    if (userData.pub) user.pub = userData.pub;
    if (userData.epub) user.epub = userData.epub;
    this.publicRegion = user.location.region;

    // `user` is fully known right now — nothing below reads any of it back before returning.
    // These writes land on independent Gun keys with no cross-reads between them either, so fire
    // them all concurrently and don't make the caller (a brand-new user's very first boot) wait
    // on any of them: each already has its own bounded, optimistic-continue ack timeout (see
    // WebGunService.put/putPrivate) that may never resolve quickly on a relay-only production
    // hub. Publishing this identity to the network is the app's job to do in the background —
    // like sending mail — not a precondition for the app being usable.
    void Promise.all([
      this.gunService.put(`users/${userId}`, this.buildPublicUserRecord(user)),
      this.putPublicProfileFoundation(user),
      this.putPublicTalkFilters(
        userId,
        user.talkFilters || getDefaultTalkIntakeFilters(user.languages),
      ),
      this.putPrivateUserData(user),
    ]).catch((error) => {
      console.warn('createUser background publish encountered an error (non-fatal):', error);
    });
    this.syncPublicUserToApiBestEffort(user);
    this.putUserTagsBestEffort(user, now);
    if (user.id === TECHSUPPORT_ROOT_USER_ID) {
      void this.gunService.put(TECHSUPPORT_ROOT_META_KEY, {
        userId: user.id,
        stageName: user.stageName,
        networkRole: TECHSUPPORT_NETWORK_ROLE,
        createdAt: now.toISOString(),
      }).catch((error) => {
        console.warn('TechSupport root meta publish encountered an error (non-fatal):', error);
      });
    }
    return user;
  }

  /** Handshakes need only the owner's private pin, never public-profile/network hydration. */
  async getPinnedIdentityPub(otherUserId: string): Promise<string | undefined> {
    const privateData = await this.gunService.getPrivate(PRIVATE_USER_DATA_KEY) as PrivateUserData | null;
    return normalizeKnownPeople(privateData?.knownPeople).find((known) => known.userId === otherUserId)?.identityPub;
  }

  private currentUserProvider: (() => User | null | undefined) | null = null;

  /** The app's in-memory signed-in user, so this device's own record never depends on the hub. */
  setCurrentUserProvider(provider: () => User | null | undefined): void {
    this.currentUserProvider = provider;
  }

  /**
   * This device's own user, for read-modify-write of its private data. Uses the app's in-memory
   * user (re-merged with the private store, which owns the private fields) instead of re-reading
   * `users/<me>`: offline that read can miss (getUser throws after 8 s) or come back without
   * `pub` — then the private data is not merged and the write is silently skipped. Either way a
   * block or contact saved offline was lost (docs/testing/gui-responsiveness-audit.md F5/F17).
   */
  private async readOwnUser(userId: string): Promise<User> {
    const current = this.currentUserProvider?.();
    if (current && current.id === userId && current.pub) return this.mergePrivateUserData({ ...current });
    return this.getUser(userId);
  }

  async getUser(userId: string): Promise<User> {
    // The local graph can hold a partial users/<id> node (e.g. offline, before the full record ever
    // synced); never let its Gun metadata or a missing id leak out — callers merge, not replace.
    const found = ((await this.gunService.get(`users/${userId}`)) ?? {}) as User & { _?: unknown; signed?: unknown };
    const { _: _gunMeta, signed: _signed, ...rest } = this.gunService.peerKeys?.checked<User & { _?: unknown; signed?: unknown }>(userId, found) ?? found;
    // Contacts are private-only: the public record's `knownPeople: []` comes back from Gun as a
    // node reference object, which must never stand in for the list when there is no private data.
    const user = { ...rest, id: userId, knownPeople: Array.isArray(rest.knownPeople) ? rest.knownPeople : [] } as User;
    // The same reference stands in the other lists. With neither the profile nor the private data at
    // hand (page closing, slow storage) it went into the start-up copy, and my languages became English.
    for (const list of ['languages', 'profile', 'interests'] as const) {
      if (!Array.isArray(user[list])) delete (user as Partial<User>)[list];
    }
    const reputation = await this.readReputationSubNode(userId);
    const publicProfile = await this.mergePublicProfileFoundation({ ...user, reputation });
    const merged = await this.mergePrivateUserData(publicProfile.user);
    if (!publicProfile.foundation) return merged;
    const { headshot: _privateHeadshot, ...withoutPrivateHeadshot } = merged;
    return {
      ...withoutPrivateHeadshot,
      ...(publicProfile.foundation.headshot ? { headshot: publicProfile.foundation.headshot } : {}),
    };
  }

  /**
   * Publish the public home square (shared/public-location.ts) at the user's privacy setting.
   * `null` (Contacts only / Location off) clears the public record instead of leaving a stale one.
   */
  async updateUserLocation(userId: string, location: PublicLocation | null): Promise<void> {
    this.publicRegion = location ? publicLocationRegion(location) : '';
    // The hub answers everyone from its own copy, which a Gun write does not change.
    const me = this.currentUserProvider?.();
    if (me?.id === userId && this.syncedRegion !== this.publicRegion) {
      const pair = this.gunService.getStoredPair?.();
      this.syncPublicUserToApiBestEffort({ ...me, ...(pair ? { pub: pair.pub, epub: pair.epub } : {}) });
    }
    await this.gunService.put(`users/${userId}/location`, { region: this.publicRegion, chatrooms: [] });
  }

  async setUserStatus(userId: string, status: 'online' | 'away' | 'offline'): Promise<void> {
    await this.gunService.put(`users/${userId}/status`, {
      status,
      timestamp: new Date(),
    });
  }

  async updateStageName(userId: string, newStageName: string): Promise<void> {
    assertStageNameAllowed(newStageName, {
      allowTechSupportRoot: userId === TECHSUPPORT_ROOT_USER_ID,
    });
    // The API's copy of my public record too: other phones read it as my live name. Sent beside
    // the Gun write, not after its ~1 s acknowledgement (2026-12-03: the hub had a new name 2.2 s
    // after the change, 1.1 s of it waiting for an unrelated ack).
    // The in-memory user often has no keys on it; the stored pair does.
    const current = this.currentUserProvider?.();
    const pair = this.gunService.getStoredPair?.();
    const pub = current?.pub || pair?.pub;
    const epub = current?.epub || pair?.epub;
    if (current?.id === userId && pub) {
      const changes = { stageName: newStageName, pub, ...(epub ? { epub } : {}) };
      this.syncPublicUserToApiBestEffort({ ...current, ...changes }, changes);
    }
    await this.gunService.put(`users/${userId}`, { stageName: newStageName });
  }

  async updateProfileFoundation(
    userId: string,
    updates: {
      headshot?: string;
      languages: string[];
      profile: QuestionAnswer[];
      interests?: Tag[];
    },
    /** The caller's current copy of this user, when it has one; otherwise it is read from Gun. */
    current?: User,
  ): Promise<User> {
    const user = current ?? await this.readOwnUser(userId);
    const nextUser: User = {
      ...user,
      languages: updates.languages,
      profile: updates.profile,
      ...(updates.interests !== undefined ? { interests: updates.interests } : {}),
      ...(updates.headshot ? { headshot: updates.headshot } : {}),
    };
    if (!updates.headshot && nextUser.headshot) {
      delete (nextUser as Partial<User>).headshot;
    }
    // In line with the other private writes: a filter saved at the same moment used to put the old
    // languages back, and this one a contact list without the person just added.
    await this.withPrivateDataLock(async () => {
      // My own copy first: it is what the app reads at its next start.
      const own = await this.readOwnUser(userId);
      const { talkFilters: _older, ...profilePart } = nextUser;
      await this.putPrivateUserData({
        ...profilePart,
        ...(own.knownPeople ? { knownPeople: own.knownPeople } : {}),
        ...(own.blockedUserIds ? { blockedUserIds: own.blockedUserIds } : {}),
        ...(own.receivedBlockSignals ? { receivedBlockSignals: own.receivedBlockSignals } : {}),
        ...(own.sharedBlockSignals ? { sharedBlockSignals: own.sharedBlockSignals } : {}),
        ...(own.talkFilters ? { talkFilters: own.talkFilters } : {}),
      });
      await this.gunService.put(`users/${userId}`, this.buildPublicUserRecord(nextUser));
      await this.putPublicProfileFoundation(nextUser);
      this.putUserTagsBestEffort(nextUser);
      const { languages, profile, interests, headshot = '' } = nextUser;
      const changes = { languages, profile, interests, headshot };
      const me = this.currentUserProvider?.();
      this.syncPublicUserToApiBestEffort({ ...(me?.id === userId ? me : nextUser), ...changes }, changes);
    });
    return nextUser;
  }

  /** After "erase my data, keep my ID" (FEAT-14): my record in the empty store, and the hub hears again whom I block. */
  async startAgainAs(user: User): Promise<void> {
    await this.withPrivateDataLock(() => this.putPrivateUserData(user));
    for (const targetId of user.blockedUserIds ?? []) if (this.getApiBase()) this.hubBlocks.say(user.id, targetId, true);
  }

  /** What others see of me without the erased answers and tags. `before`: me with them, to take each tag back. */
  async publishErased(user: User, before?: User): Promise<void> {
    if (before) this.lastPublishedTags.set(user.id, buildUserTagsEnvelope(before.interests ?? [], new Date()));
    const tell = async (): Promise<void> => {
      await Promise.all([this.putPublicProfileFoundation(user), this.putUserTags(user), this.syncPublicUserForRelay({ ...user, headshot: user.headshot ?? '' })]);
    };
    if (!before && typeof navigator !== 'undefined' && navigator.onLine === false) window.addEventListener('online', () => void tell().catch(() => {}), { once: true });
    await tell();
  }

  /** Persist every reusable answer as owner-private ciphertext; Auto is behavior, not visibility. */
  async persistQuestionAnswer(_userId: string, qa: QuestionAnswer, pair: GunPair): Promise<void> {
    const SEA = getSEA();
    const gun = this.gunService.getGun();
    const encrypted = await SEA.encrypt(JSON.stringify(qa), pair);
    await new Promise<void>((resolve, reject) => {
      gun
        .user()
        .get('answers')
        .get('private')
        .get(qa.id)
        .put(encrypted, (ack: any) => (ack?.err ? reject(new Error(String(ack.err))) : resolve()));
    });
  }

  /**
   * After a Talk completes, encrypt answer memory; the stored `isAuto` flag controls reuse.
   */
  async syncQuestionAnswersFromTalkCompletion(
    talkData: { questions?: Array<{ id: string; text?: string }> },
    answers: Array<{ questionId: string; answerId: string; answerText?: string; mode?: string }>,
    preferenceMap: Record<string, { mode?: string }>,
    pair: GunPair,
  ): Promise<void> {
    const questions = talkData.questions || [];
    for (const a of answers) {
      const q = questions.find((qu) => qu.id === a.questionId);
      const qText = (q?.text || '').trim();
      if (!qText) continue;
      const key = normalizeQuestionKey(qText);
      const mode = a.mode ?? preferenceMap[key]?.mode;
      const isAuto = mode !== 'manual';
      const qa: QuestionAnswer = {
        id: `qa_${a.questionId}_${a.answerId}`,
        question: qText,
        answer: a.answerText || '',
        isAuto,
        answeredAt: new Date(),
      };
      await this.persistQuestionAnswer('', qa, pair);
    }
  }

  /** Decrypt everything under `answers/private` for the logged-in user graph. */
  async getPrivateAnswers(pair: GunPair): Promise<QuestionAnswer[]> {
    const SEA = getSEA();
    const gun = this.gunService.getGun();
    const collected: QuestionAnswer[] = [];
    return new Promise((resolve) => {
      const done = (): void => {
        resolve(collected);
      };
      const t = setTimeout(done, 1200);
      gun
        .user()
        .get('answers')
        .get('private')
        .map()
        .once((data: unknown, key: string) => {
          if (!key || key.startsWith('_') || data == null) return;
          void (async () => {
            try {
              const dec = await SEA.decrypt(data as string, pair);
              if (!dec) return;
              const parsed = typeof dec === 'string' ? JSON.parse(dec) : dec;
              collected.push(parsed as QuestionAnswer);
            } catch {
              /* skip */
            }
          })();
        });
      setTimeout(() => {
        clearTimeout(t);
        done();
      }, 1100);
    });
  }

  async addKnownPerson(
    userId: string,
    targetId: string,
    labels: RelationshipLabel[],
    nickname?: string,
    extras?: {
      customLabel?: string;
      rating?: number;
      notes?: string;
      identityPub?: string;
      identityEpub?: string;
    },
  ): Promise<void> {
    try {
      await this.withPrivateDataLock(async () => {
        const u = await this.readOwnUser(userId);
        const existing = (u.knownPeople || []).find((known) => known.userId === targetId);
        if (existing?.identityPub && extras?.identityPub && existing.identityPub !== extras.identityPub) {
          throw new Error('Contact identity key changed; remove and verify the contact before adding again');
        }
        const identityPub = existing?.identityPub ?? extras?.identityPub;
        const identityEpub = existing?.identityEpub ?? extras?.identityEpub;
        const entry: KnownPerson = {
          userId: targetId,
          labels: labels.length > 0 ? labels : ['acquaintance'],
          ...(identityPub ? { identityPub } : {}),
          ...(identityEpub ? { identityEpub } : {}),
          ...(identityPub ? { identityPinnedAt: existing?.identityPinnedAt ?? new Date() } : {}),
          ...(nickname ? { nickname } : {}),
          ...(extras?.customLabel ? { customLabel: extras.customLabel } : {}),
          ...(typeof extras?.rating === 'number' ? { rating: extras.rating } : {}),
          ...(extras?.notes ? { notes: extras.notes } : {}),
          addedAt: existing?.addedAt ?? new Date(),
        };
        const list = [...(u.knownPeople || []).filter((k) => k.userId !== targetId), entry];
        await this.putPrivateUserData({ ...u, knownPeople: list });
      });
    } catch {
      /* graph may lag */
    }
  }

  async removeKnownPerson(userId: string, targetId: string): Promise<void> {
    try {
      await this.withPrivateDataLock(async () => {
        const u = await this.readOwnUser(userId);
        const list = (u.knownPeople || []).filter((k) => k.userId !== targetId);
        await this.putPrivateUserData({ ...u, knownPeople: list });
      });
    } catch {
      /* ignore */
    }
  }

  /**
   * Records one received friend-circle block signal (see src/shared/block-signal.ts). Modeled
   * directly on addKnownPerson — a locked read-modify-write of this account's own SEA-private
   * data. Called from app.ts's mailbox drain dispatch when a 'block-signal-v1' payload arrives.
   * Best-effort like addKnownPerson: a lagging graph shouldn't throw out of the mailbox loop.
   */
  async recordReceivedBlockSignal(userId: string, targetIdentity: string, signalId: string): Promise<void> {
    try {
      await this.withPrivateDataLock(async () => {
        const u = await this.readOwnUser(userId);
        const next = recordBlockSignal(u.receivedBlockSignals, targetIdentity, signalId);
        await this.putPrivateUserData({ ...u, receivedBlockSignals: next });
      });
    } catch {
      /* graph may lag */
    }
  }

  /**
   * Persists this account's own current share scope for a blocked identity (see
   * src/shared/block-signal.ts — a status, last-write-wins, not a log). Called from app.ts
   * right after the initial fan-out; resendSharedBlockSignalsToNewContact reads this back to
   * catch up a contact who's added/relabeled into a matching scope later.
   */
  async recordSharedBlockSignal(
    userId: string,
    targetIdentity: string,
    groupId: string,
    signalId: string,
  ): Promise<void> {
    try {
      await this.withPrivateDataLock(async () => {
        const u = await this.readOwnUser(userId);
        const next = mergeSharedBlockSignal(u.sharedBlockSignals, targetIdentity, groupId, signalId);
        await this.putPrivateUserData({ ...u, sharedBlockSignals: next });
      });
    } catch {
      /* graph may lag */
    }
  }

  /**
   * Returns whether the server-side write succeeded (null means no apiBase configured — the
   * caller falls back to the direct-Gun path below). The server no longer echoes back a full
   * block list (there is no enumerable list left to echo, see src/shared/block-pair.ts) — the
   * client's own SEA-private `blockedUserIds` remains the sole source of truth for what this
   * account has blocked.
   */
  private async updateBlockAtApi(userId: string, targetId: string, blocked: boolean, at = Date.now()): Promise<boolean | null> {
    const apiBase = this.getApiBase();
    if (!apiBase) return null;
    const url = blocked
      ? `${apiBase}/api/users/${encodeURIComponent(userId)}/blocks`
      : `${apiBase}/api/users/${encodeURIComponent(userId)}/blocks/${encodeURIComponent(targetId)}`;
    const signed = await this.signAsMe('block', { id: userId }, { about: targetId, blocked } satisfies BlockWord, at);
    if (!signed) throw new Error('my keys are not loaded yet'); // asked again later: without them the hub would refuse it for good
    const response = await fetchWithTimeout(url, {
      method: blocked ? 'POST' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(blocked ? { targetId } : {}), signed }),
    });
    if (!response.ok) {
      const { newest } = await response.json().catch(() => ({})) as { newest?: unknown };
      if (typeof newest === 'number' && newest >= at) return this.updateBlockAtApi(userId, targetId, blocked, newest + 1); // as for the record
      const refused = response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status);
      throw new (refused ? HubRefusal : Error)(`Failed to ${blocked ? 'block' : 'unblock'} user: HTTP ${response.status}`);
    }
    return true;
  }

  async setFriendMark(mark: SignedFriendMark): Promise<number> {
    const apiBase = this.getApiBase();
    if (!apiBase) throw new Error('friend reputation requires the application service');
    const response = await fetchWithTimeout(
      `${apiBase}/api/users/${encodeURIComponent(mark.markerUserId)}/friend-marks/${encodeURIComponent(mark.targetUserId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mark),
      },
    );
    const body = await response.json().catch(() => ({})) as { friendsCount?: unknown; error?: unknown };
    if (!response.ok) throw new Error(String(body.error || `friend mark failed: HTTP ${response.status}`));
    return Math.max(0, Number(body.friendsCount) || 0);
  }

  async blockUser(userId: string, targetId: string): Promise<string[]> {
    if (!userId || !targetId) throw new Error('userId and targetId required');
    if (userId === targetId) throw new Error('Cannot block yourself');
    // TechSupport is unblockable (docs/TODO.md K6). Refuse before touching the API or
    // the SEA-private block list, so no half-written block edge can survive locally.
    assertBlockTargetAllowed(targetId);
    return this.setBlockState(userId, targetId, true);
  }

  async unblockUser(userId: string, targetId: string): Promise<string[]> {
    if (!userId || !targetId) throw new Error('userId and targetId required');
    return this.setBlockState(userId, targetId, false);
  }

  private readonly hubBlocks = new HubBlockOutbox((userId, targetId, blocked) => this.updateBlockAtApi(userId, targetId, blocked));

  /** Blocks an earlier session could not tell the hub; call it once the app's data, my keys and I are loaded. */
  resumeHubBlocks(): void { this.hubBlocks.resume(); }

  /**
   * The client's SEA-private `blockedUserIds` is the on-device source of truth (the server cannot
   * read it), so it is written first and the block holds offline. The hub's block-pairs graph
   * (non-enumerable, see block-pair.ts) is updated afterwards, in the background, with retries —
   * blocking used to wait on that request (no timeout) and, offline, never happen at all
   * (docs/testing/gui-responsiveness-audit.md F5).
   */
  private async setBlockState(userId: string, targetId: string, blocked: boolean): Promise<string[]> {
    if (this.getApiBase()) {
      const ids = await this.withPrivateDataLock(async () => {
        const user = await this.readOwnUser(userId);
        const next = blocked
          ? Array.from(new Set([...(user.blockedUserIds || []), targetId]))
          : (user.blockedUserIds || []).filter((candidate) => candidate !== targetId);
        await this.putPrivateUserData({ ...user, blockedUserIds: next });
        return next;
      });
      this.hubBlocks.say(userId, targetId, blocked);
      return ids;
    }
    // No application service: the block-pair and reputation edges are written to Gun directly.
    return await this.withPrivateDataLock(async () => {
      const user = await this.readOwnUser(userId);
      const wasBlocked = !!user.blockedUserIds?.includes(targetId);
      const blockedUserIds = blocked
        ? Array.from(new Set([...(user.blockedUserIds || []), targetId]))
        : (user.blockedUserIds || []).filter((candidate) => candidate !== targetId);
      if (wasBlocked !== blocked) {
        // Best effort: the target's public counter must never stop the block itself being saved.
        try {
          const targetUser = await this.getUser(targetId);
          await this.gunService.put(`users/${targetId}/reputation`, {
            ...targetUser.reputation,
            blockCount: Math.max(0, Number(targetUser.reputation?.blockCount || 0) + (blocked ? 1 : -1)),
          });
        } catch (error) {
          console.warn(`[block] could not update ${targetId}'s block count:`, error);
        }
      }
      await this.putNested([BLOCK_PAIRS_KEY, blockPairHash(userId, targetId)], blocked
        ? { blockerId: userId, targetId, blockedAt: new Date().toISOString() }
        : null);
      await this.putPrivateUserData({ ...user, blockedUserIds });
      return blockedUserIds;
    });
  }

  async updateTalkFilters(userId: string, talkFilters: TalkIntakeFilters): Promise<void> {
    await this.withPrivateDataLock(async () => {
      const user = await this.readOwnUser(userId);
      await this.putPublicTalkFilters(userId, talkFilters);
      await this.putPrivateUserData({ ...user, talkFilters });
    });
  }

  /**
   * TODO §J — apply an imported device-handoff archive's already-merged contacts/talk
   * filters (`mergeHandoffArchive`, shared/device-handoff.ts) in one locked write. The
   * caller has already resolved conflicts (local wins); this just persists the result —
   * mirrors updateTalkFilters's own public-path write since talk filters must stay
   * visible for delivery-time filtering.
   */
  async importHandoffData(
    userId: string,
    merge: { knownPeople?: KnownPerson[]; talkFilters?: TalkIntakeFilters },
  ): Promise<void> {
    await this.withPrivateDataLock(async () => {
      const user = await this.readOwnUser(userId);
      if (merge.talkFilters) await this.putPublicTalkFilters(userId, merge.talkFilters);
      await this.putPrivateUserData({
        ...user,
        ...(merge.knownPeople ? { knownPeople: merge.knownPeople } : {}),
        ...(merge.talkFilters ? { talkFilters: merge.talkFilters } : {}),
      });
    });
  }

  /** Only this field: the other numbers are other people's, and the hub's to count. */
  async updateReputationVisibility(userId: string, isHidden: boolean): Promise<void> {
    const me = this.currentUserProvider?.();
    if (me?.id === userId) {
      const changes = { reputation: { ...me.reputation, isHidden } };
      this.syncPublicUserToApiBestEffort({ ...me, ...changes }, changes);
    }
    await this.gunService.put(`users/${userId}/reputation`, { isHidden });
  }

  /** A signed rating or "is an adult" about another person; the hub counts one for each person. */
  async setPersonMark(mark: SignedPersonMark): Promise<void> {
    const response = await fetchWithTimeout(
      `${this.getApiBase()}/api/users/${encodeURIComponent(mark.markerUserId)}/person-marks/${encodeURIComponent(mark.targetUserId)}`,
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mark) },
    );
    if (!response.ok) throw new Error(`person mark failed: HTTP ${response.status}`);
  }

  // ---------------------------------------------------------------------------
  // P2P-W: Peer trust store — SEA-encrypted under the user's private Gun path
  // ---------------------------------------------------------------------------

  /**
   * Read the local peer trust store.  Returns an empty map when no data is
   * stored yet or when the user is not authenticated.
   */
  async getPeerTrustStore(): Promise<Map<string, import('../../shared/p2p-trust').PeerTrustRecord>> {
    const { importTrustStore } = await import('../../shared/p2p-trust');
    try {
      const raw = await this.gunService.getPrivate('peerTrustStore');
      if (!raw || !Array.isArray(raw)) return new Map();
      return importTrustStore(raw as import('../../shared/p2p-trust').PeerTrustRecord[]);
    } catch {
      return new Map();
    }
  }

  /**
   * Persist the peer trust store under the user's SEA-encrypted private path.
   */
  async putPeerTrustStore(
    store: Map<string, import('../../shared/p2p-trust').PeerTrustRecord>,
  ): Promise<void> {
    const { exportTrustStore } = await import('../../shared/p2p-trust');
    const records = exportTrustStore(store);
    await this.gunService.putPrivate('peerTrustStore', records);
  }
}
