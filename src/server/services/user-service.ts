import { User, Reputation, GPSCoordinate, TalkIntakeFilters, QuestionAnswer, Tag } from '../../shared/types';
import { GunService } from './gun-service';
import { UserKeyRegistry } from './user-key-registry';
import { OlderOwnWordError, ForeignUserKeysError, OwnWordBook, UnsignedOwnWordError } from './own-word-book';
import { generateRandomStageName } from '../../shared/user-utils';
import { getDefaultTalkIntakeFilters, normalizeCustomBlockedTerms } from '../../shared/talk-intake-filters';
import { CONFIG } from '../../shared/config';
import { filterProfileAttributesForViewer } from '../../shared/profile-privacy';
import { v4 as uuidv4 } from 'uuid';
import { assertBlockTargetAllowed, assertStageNameAllowed, TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { buildUserTagsEnvelope, USER_TAGS_KEY } from '../../shared/user-tags';
import { blockPairHash } from '../../shared/block-pair';
import type { BlockWord } from '../../shared/own-word';
import { LocationPrivacy } from '../../shared/location';
import {
  FRIEND_MARK_COUNTS_KEY,
  friendMarkPairHash,
  verifySignedFriendMark,
} from '../../shared/friend-mark';
import {
  PERSON_MARKS_KEY, creditFromPersonMarks, personMarkPairHash, verifySignedPersonMark, type StoredPersonMark,
} from '../../shared/person-mark';
import { roomCreationCredit, type RoomCreationCredit } from '../../shared/room-creation-credit';

const PUBLIC_TALK_FILTERS_KEY = 'user-talk-filters';
const PUBLIC_PROFILE_FOUNDATION_KEY = 'user-public-profile';
// Non-enumerable existence marker per block relationship — see src/shared/block-pair.ts.
// Replaces the old open `user-blocks/<blocker>/<target>` / `user-blocked-by/<target>/<blocker>`
// maps, which let anyone reaching the relay enumerate a user's entire block list via `.map()`.
const BLOCK_PAIRS_KEY = 'block-pairs';
const AGE_VERIF_KEY = 'user-age-verification';

/** The public read's limit on the age-verification record. */
export const AGE_VERIFICATION_PUBLIC_READ_MS = 500;

export class UserService {
  private readonly recentBlockMutations = new Map<string, boolean>();
  private readonly recentPublicProfileFoundations = new Map<string, {
    headshot?: string | null;
    languagesJson?: string;
    profileJson?: string;
    fullProfileJson?: string;
    interestsJson?: string;
  }>();
  private readonly recentPublicUsers = new Map<string, User>();
  /** The credit numbers this hub counted itself, over whatever the graph holds. */
  private readonly recentReputationWrites = new Map<string, Partial<Reputation>>();
  private readonly recentAgeVerificationWrites = new Map<string, { votes: number; verified: boolean }>();
  private readonly recentFriendMarkStates = new Map<string, Map<string, { active: boolean; updatedAt: string }>>();
  private readonly recentPersonMarks = new Map<string, Map<string, StoredPersonMark>>();

  /** Block changes per target, one at a time (see serializeBlockChange). */
  private readonly blockChangeQueue = new Map<string, Promise<unknown>>();

  private readonly ownWords: OwnWordBook;

  constructor(
    private gunService: GunService,
    private readonly userKeys = new UserKeyRegistry({ dir: null }),
  ) {
    this.ownWords = new OwnWordBook(userKeys);
  }

  /** E2E / test-only: in-memory block overrides survive Gun graph clears. */
  resetBlockMutationsForTesting(): void {
    this.recentBlockMutations.clear();
    this.recentPublicProfileFoundations.clear();
    this.recentPublicUsers.clear();
    this.recentReputationWrites.clear();
    this.recentAgeVerificationWrites.clear();
    this.recentFriendMarkStates.clear();
    this.recentPersonMarks.clear();
    this.userKeys.resetForTesting();
    this.ownWords.resetForTesting();
  }

  private parseJsonArray<T>(value: unknown, fallback: T[]): T[] {
    if (typeof value !== 'string') return fallback;
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed as T[] : fallback;
    } catch {
      return fallback;
    }
  }

  /** Legacy server routes can receive the full local User. Never mirror its private rows or
   * relationship list into the public Gun user record. */
  private publicUserRecord(user: User): User {
    return {
      ...user,
      profile: (user.profile || []).filter((entry) => (entry.visibility || 'public') === 'public'),
      knownPeople: [],
    };
  }

private static readonly DEFAULT_REPUTATION: Reputation = {
    questionsAnswered: 0, talksSent: 0, matchesFound: 0, friendsCount: 0,
    mutualFriendsCount: 0, likedCount: 0, dislikedCount: 0, starRating: 3.0,
    reviewCount: 0, ageVerified: false, ageVerificationVotes: 0, blockCount: 0, isHidden: false,
  };

  /**
   * Read the reputation sub-node via getPath(['users/id', 'reputation']).
   * getPath chains gun.get('users/id').get('reputation') which follows Gun's
   * linked sub-node reference regardless of how the data was originally stored.
   * Returns defaults if the node is not found or times out.
   */
  private async readReputation(userId: string): Promise<Reputation> {
    const recent = this.recentReputationWrites.get(userId);
    const cached = this.recentPublicUsers.get(userId)?.reputation;
    const fallback = { ...UserService.DEFAULT_REPUTATION, ...cached, ...recent };
    try {
      const data = await this.gunService.getPath([`users/${userId}`, 'reputation'], 300, 500);
      if (!data || typeof data !== 'object') return fallback;
      const { _, ...rest } = data as any;
      // Gun may wrap stored objects under a nested `#` key; unwrap for stable reads.
      const repCandidate = rest && typeof rest === 'object' && (rest['#'] && typeof rest['#'] === 'object')
        ? rest['#']
        : rest;
      return { ...UserService.DEFAULT_REPUTATION, ...(repCandidate as any), ...recent } as Reputation;
    } catch {
      return fallback;
    }
  }

  /**
   * Keep the credit numbers this hub counted, and nothing else: a whole record written back from an
   * older copy wiped the ratings given in between and the owner's "hide my credit" (2026-12-25).
   * No ack wait: Gun's in-memory put is synchronous.
   */
  private setCredit(userId: string, counted: Partial<Reputation>): void {
    this.recentReputationWrites.set(userId, { ...this.recentReputationWrites.get(userId), ...counted });
    this.gunService.getGun().get(`users/${userId}`).get('reputation').put(counted);
  }

  private async applyBlockCountDelta(targetUserId: string, delta: number): Promise<void> {
    const blockCount = Number(this.recentReputationWrites.get(targetUserId)?.blockCount
      ?? (await this.readReputation(targetUserId)).blockCount ?? 0);
    const nextValue = Math.max(0, blockCount + delta);
    if (nextValue !== blockCount) this.setCredit(targetUserId, { blockCount: nextValue });
  }

  private async countFriendMarks(targetUserId: string): Promise<number> {
    const states = new Map<string, { active: boolean; updatedAt: string }>();
    const stored = await this.gunService
      .getPath([FRIEND_MARK_COUNTS_KEY, targetUserId], 500, 800)
      .catch(() => null) as Record<string, unknown> | null;
    if (stored && typeof stored === 'object') {
      for (const [pairHash, value] of Object.entries(stored)) {
        if (pairHash === '_' || !value || typeof value !== 'object') continue;
        const record = value as { active?: unknown; updatedAt?: unknown };
        if (typeof record.active !== 'boolean' || typeof record.updatedAt !== 'string') continue;
        states.set(pairHash, { active: record.active, updatedAt: record.updatedAt });
      }
    }
    for (const [pairHash, value] of this.recentFriendMarkStates.get(targetUserId) || []) {
      states.set(pairHash, value);
    }
    return Array.from(states.values()).filter((state) => state.active).length;
  }

  /**
   * Apply one signed, directed Friend status. The per-pair slot is idempotent, so saving the same
   * relationship repeatedly cannot inflate the target's public friend counter. The stored value
   * deliberately omits the marker identity; somebody who does not already know both public keys
   * cannot enumerate who marked the target as a Friend.
   */
  async setFriendMark(value: unknown): Promise<{ changed: boolean; friendsCount: number }> {
    const verified = await verifySignedFriendMark(value);
    if (!verified.ok) throw new Error(verified.reason);
    const mark = verified.mark;
    const [marker, target] = await Promise.all([
      this.getUser(mark.markerUserId),
      this.getUser(mark.targetUserId),
    ]);
    if (marker.pub !== mark.markerPub || target.pub !== mark.targetPub) {
      throw new Error('friend mark identity binding does not match the public user record');
    }
    const pairHash = friendMarkPairHash(mark.markerPub, mark.targetPub);
    const recent = this.recentFriendMarkStates.get(mark.targetUserId)?.get(pairHash);
    const stored = recent ?? await this.gunService
      .getPath([FRIEND_MARK_COUNTS_KEY, mark.targetUserId, pairHash], 300, 500)
      .catch(() => null) as { active?: unknown; updatedAt?: unknown } | null;
    const previousTime = typeof stored?.updatedAt === 'string' ? Date.parse(stored.updatedAt) : NaN;
    const nextTime = Date.parse(mark.updatedAt);
    if (Number.isFinite(previousTime) && nextTime < previousTime) {
      const friendsCount = await this.countFriendMarks(mark.targetUserId);
      return { changed: false, friendsCount };
    }
    const previousActive = stored?.active === true;
    const changed = previousActive !== mark.active;
    const state = { active: mark.active, updatedAt: mark.updatedAt };
    await this.gunService.putPath([FRIEND_MARK_COUNTS_KEY, mark.targetUserId, pairHash], state);
    const targetStates = this.recentFriendMarkStates.get(mark.targetUserId) ?? new Map();
    targetStates.set(pairHash, state);
    this.recentFriendMarkStates.set(mark.targetUserId, targetStates);
    const friendsCount = await this.countFriendMarks(mark.targetUserId);
    this.setCredit(mark.targetUserId, { friendsCount });
    return { changed, friendsCount };
  }

  /**
   * One signed rating or "is an adult" (`shared/person-mark.ts`): one slot for each pair and kind,
   * the newer word replacing the older one.
   */
  async setPersonMark(value: unknown): Promise<Partial<Reputation>> {
    const verified = await verifySignedPersonMark(value);
    if (!verified.ok) throw new Error(verified.reason);
    const mark = verified.mark;
    const [marker, target] = await Promise.all([this.getUser(mark.markerUserId), this.getUser(mark.targetUserId)]);
    if (marker.pub !== mark.markerPub || target.pub !== mark.targetPub) {
      throw new Error('person mark identity binding does not match the public user record');
    }
    const marks = await this.readPersonMarks(mark.targetUserId);
    const pairHash = personMarkPairHash(mark);
    if (!(Date.parse(marks.get(pairHash)?.updatedAt ?? '') > Date.parse(mark.updatedAt))) {
      const stored: StoredPersonMark = { about: mark.about, value: mark.value, updatedAt: mark.updatedAt };
      marks.set(pairHash, stored);
      const recent = this.recentPersonMarks.get(mark.targetUserId) ?? new Map<string, StoredPersonMark>();
      this.recentPersonMarks.set(mark.targetUserId, recent.set(pairHash, stored));
      await this.gunService.putPath([PERSON_MARKS_KEY, mark.targetUserId, pairHash], stored);
    }
    const credit = creditFromPersonMarks(marks.values(), CONFIG.AGE_VERIFICATION_THRESHOLD);
    this.setCredit(mark.targetUserId, credit);
    if (mark.about === 'adult') {
      const votes = { votes: credit.ageVerificationVotes!, verified: credit.ageVerified! };
      this.recentAgeVerificationWrites.set(mark.targetUserId, votes);
      await this.gunService.putPath([AGE_VERIF_KEY, mark.targetUserId], votes);
    }
    return credit;
  }

  private async readPersonMarks(targetUserId: string): Promise<Map<string, StoredPersonMark>> {
    const stored = await this.gunService.getPath([PERSON_MARKS_KEY, targetUserId], 500, 800).catch(() => null);
    const marks = Object.entries((stored ?? {}) as Record<string, StoredPersonMark>)
      .filter(([pairHash, mark]) => pairHash !== '_' && typeof mark?.value === 'number' && typeof mark.updatedAt === 'string');
    return new Map([...marks, ...this.recentPersonMarks.get(targetUserId) ?? []]);
  }

  /** Authoritative room-creation credit: signed incoming Friend slots plus the received block count. */
  async getRoomCreationCredit(userId: string, creatorPub: string): Promise<RoomCreationCredit> {
    // This endpoint gates Place creation, but it only needs the creator binding, reputation, and
    // Friend count. Hydrating the complete public profile through getUser() stacks unrelated Gun
    // reads (profile foundation, age verification, etc.) and made the phone relay miss its budget.
    // Read the minimal identity record alongside the Friend slots; freshly published users take
    // the in-memory path and avoid storage latency entirely.
    const cached = this.recentPublicUsers.get(userId);
    const [stored, friendMarks] = await Promise.all([
      cached
        ? Promise.resolve(cached)
        : this.gunService.getOptional(`users/${userId}`, 500) as Promise<User | null>,
      this.countFriendMarks(userId),
    ]);
    const user = stored;
    if (!user?.pub || user.pub !== creatorPub) {
      throw new Error('room creator identity does not match the signed descriptor');
    }
    const counted = this.recentReputationWrites.get(userId);
    const reputation = {
      ...(cached?.reputation ?? user.reputation ?? (counted ? {} : await this.readReputation(userId))),
      ...counted,
    } as Reputation;
    return roomCreationCredit(reputation, friendMarks, {
      minFriendMarks: CONFIG.PLACE_CREATE_MIN_FRIEND_MARKS,
      maxBlocksExclusive: CONFIG.PLACE_CREATE_MAX_BLOCKS_EXCLUSIVE,
    });
  }

  private parseTalkFilters(value: unknown, seedLanguages?: string[]): TalkIntakeFilters {
    const fallback = getDefaultTalkIntakeFilters(seedLanguages);
    if (typeof value !== 'string') return fallback;
    try {
      const parsed = JSON.parse(value) as Partial<TalkIntakeFilters>;
      return {
        ...fallback,
        ...parsed,
        allowedLanguages: Array.isArray(parsed.allowedLanguages) && parsed.allowedLanguages.length > 0
          ? parsed.allowedLanguages
          : fallback.allowedLanguages,
        allowedTalkTypes: Array.isArray(parsed.allowedTalkTypes) && parsed.allowedTalkTypes.length > 0
          ? parsed.allowedTalkTypes
          : fallback.allowedTalkTypes,
        customBlockedTerms: normalizeCustomBlockedTerms(
          parsed.customBlockedTerms ?? fallback.customBlockedTerms,
        ),
      };
    } catch {
      return fallback;
    }
  }

  async createUser(userData: Partial<User>): Promise<User> {
    // Server-side user creation logic
    const id = userData.id || uuidv4();
    const stageName = userData.stageName || generateRandomStageName();
    assertStageNameAllowed(stageName, {
      allowTechSupportRoot: id === TECHSUPPORT_ROOT_USER_ID,
    });
    const user: User = {
      id,
      stageName,
      ...(userData.headshot && { headshot: userData.headshot }),
      profile: userData.profile || [],
      reputation: userData.reputation || {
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
      createdAt: new Date(),
      lastActive: new Date(),
      knownPeople: userData.knownPeople ?? [],
      ...(userData.pub ? { pub: userData.pub } : {}),
      ...(userData.epub ? { epub: userData.epub } : {}),
      ...(userData.networkRole ? { networkRole: userData.networkRole } : {}),
      ...(userData.supportMuted ? { supportMuted: userData.supportMuted } : {}),
    };

    await this.gunService.put(`users/${user.id}`, this.publicUserRecord(user));
    await this.gunService.put(`${PUBLIC_TALK_FILTERS_KEY}/${user.id}`, {
      filtersJson: JSON.stringify(userData.talkFilters || getDefaultTalkIntakeFilters(user.languages)),
    });
    for (const blockedUserId of user.blockedUserIds || []) {
      await this.gunService.putPath([BLOCK_PAIRS_KEY, blockPairHash(user.id, blockedUserId)], {
        blockerId: user.id,
        targetId: blockedUserId,
        blockedAt: new Date().toISOString(),
      });
    }
    return user;
  }

  /**
   * A person's public record as they signed it (src/shared/own-word.ts). The whole record is theirs: it replaces what
   * was known, profile and tags too.
   */
  async takeSignedRecord(userId: string, signed: unknown, from: 'app' | 'graph' = 'app'): Promise<User> {
    const said = await this.ownWords.take<Partial<User>>('record', userId, signed, '', from);
    const user = this.storePublicUser({ ...said.content, id: userId, ...said.keys }, { signed, headshot: said.content.headshot || '' });
    this.keepPublicProfileFoundation(userId, said.content);
    return user;
  }

  /** A copy of it in the shared graph, from whoever has one: how a server that was restarted gets the records back. */
  async hearSignedRecord(userId: string, signed: string): Promise<void> {
    if (!this.ownWords.knows('record', userId, signed)) await this.takeSignedRecord(userId, signed, 'graph');
  }

  /** For what comes without a signature: throws when this person's app signs what it says. */
  assertUnsignedAllowed(userId: string): void {
    this.ownWords.assertUnsignedAllowed(userId);
  }

  /** The record of an app before 1.0.519, which does not sign it. */
  async upsertPublicUser(userData: Partial<User>): Promise<User> {
    if (userData.id) this.ownWords.assertUnsignedAllowed(userData.id);
    return this.storePublicUser(userData);
  }

  /** `alsoInGraph`: fields for the shared graph only, where whoever reads the record can check its signature. */
  private storePublicUser(userData: Partial<User>, alsoInGraph: Record<string, unknown> = {}): User {
    const id = userData.id || uuidv4();
    const stageName = userData.stageName || generateRandomStageName();
    assertStageNameAllowed(stageName, {
      allowTechSupportRoot: id === TECHSUPPORT_ROOT_USER_ID,
    });
    if (!this.userKeys.accepts(id, userData)) throw new ForeignUserKeysError();
    const user: User = {
      id,
      stageName,
      ...(userData.headshot ? { headshot: userData.headshot } : {}),
      profile: userData.profile || [],
      reputation: userData.reputation || {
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
      createdAt: userData.createdAt || new Date(),
      lastActive: new Date(),
      knownPeople: userData.knownPeople ?? [],
      ...(userData.pub ? { pub: userData.pub } : {}),
      ...(userData.epub ? { epub: userData.epub } : {}),
      ...this.userKeys.of(id),
      ...(userData.networkRole ? { networkRole: userData.networkRole } : {}),
      ...(userData.supportMuted ? { supportMuted: userData.supportMuted } : {}),
    };
    const publicUser = this.publicUserRecord(user);
    this.recentPublicUsers.set(user.id, publicUser);
    this.gunService.putFast(`users/${user.id}`, { ...publicUser, ...alsoInGraph });
    return publicUser;
  }

  /**
   * @param view Omit for internal/server callers that need the full stored profile.
   * The public HTTP route always passes `{ viewerId: null }`; caller-supplied viewer IDs are
   * unauthenticated. Internal callers can still request a viewer-specific compatibility view.
  */
  async getUser(userId: string, view?: { viewerId: string | null }): Promise<User> {
    // recentPublicUsers makes a freshly-created user readable before its Gun write settles,
    // but it is only written at creation time — served as-is it masks every later
    // browser-side update to `users/<id>` (stage-name edits especially: peers resolve names
    // through this endpoint via getPublicUser's HTTP fast path, so a stale cache here made
    // renamed users show their original generated name everywhere, forever). Overlay fresh
    // primitive fields from the live graph on top of the cached record; nested fields keep
    // the cached shape (Gun returns soul refs for children, which must not clobber them).
    const hadPublicProfile = this.recentPublicProfileFoundations.has(userId);
    // These two Gun reads don't depend on each other's result — running them sequentially
    // (as this used to) stacked their timeouts additively, which was the bulk of a slow
    // getUser call. Fire both at once; see the reputation/blockCount pair below for the other
    // half of the same fix. Wait budget is 500ms, not the original 1200ms: confirmed live
    // (2026-09-02/03) that a radisk-backed flat-key Gun read resolves genuinely-present data
    // in ~100-300ms, so 1200ms was mostly paid on every call to a *missing* key waiting out
    // the full budget for nothing — and this endpoint is on the critical path for
    // peer-mesh-service.ts's resolveUserPub, whose own 900ms client-side timeout this
    // server-side stage was silently exceeding on its own (~1200ms) before the second stage
    // even ran, so P2P mesh connections between devices could never learn each other's public
    // key and never formed at all. Still generous headroom above the confirmed resolve time.
    // The age-verification read waits out its own not-found time for most people (500 ms); it
    // ran after the two reads below, so a new user's public read took ~1.1 s (2026-12-03).
    const ageVerificationRead = this.recentAgeVerificationWrites.has(userId) ? undefined : this.readPublicAgeVerification(userId);
    const [fromGun, publicProfileFromGun] = await Promise.all([
      this.gunService.getOptional(`users/${userId}`, 500) as Promise<Record<string, unknown> | null>,
      hadPublicProfile
        ? Promise.resolve(null)
        : (this.gunService.getOptional(`${PUBLIC_PROFILE_FOUNDATION_KEY}/${userId}`, 500) as Promise<
            | {
                headshot?: string | null;
                languagesJson?: string;
                profileJson?: string;
                fullProfileJson?: string;
                interestsJson?: string;
              }
            | null
          >),
    ]);
    if (fromGun) delete fromGun.signed;
    // Read after the graph: asking it can bring in the person's signed record.
    const cached = this.recentPublicUsers.get(userId) as User | undefined;
    const cachedPublicProfile = this.recentPublicProfileFoundations.get(userId);
    let user: User | null = cached ?? (fromGun as User | null);
    if (cached && fromGun && typeof fromGun === 'object' && !this.ownWords.hasSigned(userId)) {
      const overlay: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(fromGun)) {
        if (key === '_' || key === 'id') continue;
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          overlay[key] = value;
        }
      }
      user = { ...cached, ...overlay } as User;
      this.recentPublicUsers.set(userId, user);
    }
    if (!user) {
      throw new Error(`No data found for key: users/${userId}`);
    }
    user = { ...user, ...this.userKeys.of(userId) };
    const publicProfile = cachedPublicProfile ?? publicProfileFromGun;
    let profile = publicProfile
      ? this.parseJsonArray(publicProfile.fullProfileJson ?? publicProfile.profileJson, user.profile || [])
      : user.profile || [];
    if (view !== undefined) {
      const raw = view.viewerId;
      const v = typeof raw === 'string' ? raw.trim() : '';
      if (!v || v !== userId) {
        const viewerIsContact = v.length > 0 ? await this.isKnownPerson(userId, v) : false;
        profile = filterProfileAttributesForViewer(profile, { viewerIsContact });
      }
    }

    if (!publicProfile) {
      // blockCount is carried on the reputation object itself now — applyBlockCountDelta is
      // the sole writer (see its own doc comment), so no separate scan/reconciliation is needed.
      const reputation = await this.mergeAgeVerificationIntoReputation(
        userId,
        await this.reputationOf(userId, user),
        ageVerificationRead,
      );
      return {
        ...user,
        profile,
        reputation,
      };
    }

    // Server reputation updates are written to `users/<id>/reputation`.
    // Ensure we always resolve that sub-node into the returned object.
    const reputation = await this.mergeAgeVerificationIntoReputation(
      userId,
      await this.reputationOf(userId, user),
      ageVerificationRead,
    );
    const { headshot: _storedHeadshot, ...userWithoutStaleHeadshot } = user;
    return {
      ...userWithoutStaleHeadshot,
      reputation,
      ...(publicProfile.headshot ? { headshot: publicProfile.headshot } : {}),
      languages: this.parseJsonArray(publicProfile.languagesJson, user.languages || ['en']),
      profile,
      interests: this.parseJsonArray(publicProfile.interestsJson, user.interests || []),
    };
  }

  async updatePublicProfileFoundation(
    userId: string,
    updates: { headshot?: string; languages?: string[]; profile?: QuestionAnswer[]; interests?: Tag[] },
  ): Promise<void> {
    const { kept, inGraph } = this.publicProfileNodes(updates);
    await this.gunService.put(`${PUBLIC_PROFILE_FOUNDATION_KEY}/${userId}`, inGraph);
    await this.gunService.put(`${USER_TAGS_KEY}/${userId}`, buildUserTagsEnvelope(updates.interests));
    // Internal callers may still supply a full profile; the unauthenticated HTTP route filters
    // it to public rows before calling this method.
    this.recentPublicProfileFoundations.set(userId, kept);
  }

  /** The same from a signed record, without waiting for the graph. */
  private keepPublicProfileFoundation(userId: string, record: Partial<User>): void {
    const publicRows = (Array.isArray(record.profile) ? record.profile : []).filter((entry) => (entry?.visibility || 'public') === 'public');
    const { kept, inGraph } = this.publicProfileNodes({ ...record, profile: publicRows });
    this.recentPublicProfileFoundations.set(userId, kept);
    this.gunService.putFast(`${PUBLIC_PROFILE_FOUNDATION_KEY}/${userId}`, inGraph);
    this.gunService.putFast(`${USER_TAGS_KEY}/${userId}`, buildUserTagsEnvelope(record.interests));
  }

  private publicProfileNodes(updates: { headshot?: string; languages?: string[]; profile?: QuestionAnswer[]; interests?: Tag[] }) {
    const kept = {
      headshot: updates.headshot || '',
      languagesJson: JSON.stringify(Array.isArray(updates.languages) ? updates.languages : ['en']),
      profileJson: JSON.stringify(Array.isArray(updates.profile) ? updates.profile : []),
      fullProfileJson: JSON.stringify(Array.isArray(updates.profile) ? updates.profile : []),
      interestsJson: JSON.stringify(Array.isArray(updates.interests) ? updates.interests : []),
    };
    const publicProfile = (updates.profile || []).filter((entry) =>
      String((entry as QuestionAnswer & { visibility?: string }).visibility || 'public') === 'public',
    );
    return {
      kept,
      inGraph: {
        ...kept,
        profileJson: JSON.stringify(publicProfile),
        // Tombstone the old plaintext field on update; omission leaves an earlier Gun value intact.
        fullProfileJson: null,
      },
    };
  }

  /** True if `ownerId` has saved `candidateId` under knownPeople (public Gun path). */
  async isKnownPerson(ownerId: string, candidateId: string): Promise<boolean> {
    if (!ownerId || !candidateId) return false;
    const node = await this.gunService.getPath(['users', ownerId, 'knownPeople', candidateId], 300, 500);
    return !!(node && typeof node === 'object' && (node as { userId?: string }).userId);
  }

  /**
   * Block and unblock read the current state, write, then adjust the target's blockCount. Two
   * overlapping requests (a client retrying a block whose first request it gave up on, or two
   * people blocking the same person) both read the old state and both counted
   * (spec 21a, test:all 2026-11-09). Changes for one target now run one after another.
   */
  private serializeBlockChange<T>(targetId: string, change: () => Promise<T>): Promise<T> {
    const previous = this.blockChangeQueue.get(targetId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(change);
    this.blockChangeQueue.set(targetId, next);
    void next.catch(() => undefined).then(() => {
      if (this.blockChangeQueue.get(targetId) === next) this.blockChangeQueue.delete(targetId);
    });
    return next;
  }

  private blockMutationKey(blockerId: string, targetId: string): string {
    return `${blockerId}\0${targetId}`;
  }

  private async readEffectiveBlockState(blockerId: string, targetId: string): Promise<boolean> {
    const key = this.blockMutationKey(blockerId, targetId);
    const recentMutation = this.recentBlockMutations.get(key);
    if (recentMutation !== undefined) return recentMutation;
    return this.isBlocked(blockerId, targetId);
  }

  /**
   * Specific-pair check only — by design, there is no enumeration primitive left (no
   * `getBlockedUserIds`). A caller who doesn't already know both ids learns nothing.
   */
  async isBlocked(blockerId: string, targetId: string): Promise<boolean> {
    if (!blockerId || !targetId) return false;
    const recentMutation = this.recentBlockMutations.get(this.blockMutationKey(blockerId, targetId));
    if (recentMutation !== undefined) return recentMutation;
    const node = (await this.gunService.getPath(
      [BLOCK_PAIRS_KEY, blockPairHash(blockerId, targetId)],
      300,
      500,
    )) as { blockerId?: string; targetId?: string } | null;
    return !!node && node.blockerId === blockerId && node.targetId === targetId;
  }

  async getBlockStatus(viewerId: string, targetId: string): Promise<{
    blocked: boolean;
    blockedBy: boolean;
    eitherBlocked: boolean;
  }> {
    const [blocked, blockedBy] = await Promise.all([
      this.isBlocked(viewerId, targetId),
      this.isBlocked(targetId, viewerId),
    ]);
    return {
      blocked,
      blockedBy,
      eitherBlocked: blocked || blockedBy,
    };
  }

  /** `signed`: the blocker's own word (src/shared/own-word.ts); without it only for an app that does not sign yet. */
  async blockUser(blockerId: string, targetId: string, signed?: string): Promise<{ changed: boolean }> {
    if (!blockerId || !targetId) {
      throw new Error('blockerId and targetId required');
    }
    if (blockerId === targetId) {
      throw new Error('Cannot block yourself');
    }
    // TechSupport is unblockable (docs/TODO.md K6). Refuse before any edge is written.
    assertBlockTargetAllowed(targetId);
    if (!await this.takeBlockWord(blockerId, targetId, true, signed)) return { changed: false };
    return this.serializeBlockChange(targetId, () => this.applyBlock(blockerId, targetId));
  }

  private async applyBlock(blockerId: string, targetId: string): Promise<{ changed: boolean }> {
    const alreadyBlocked = await this.readEffectiveBlockState(blockerId, targetId);
    const blockedAt = new Date().toISOString();
    // A single node now holds the whole pair relationship (see src/shared/block-pair.ts), so
    // there is no longer a "forward edge without reverse edge" partial-write state to heal —
    // writing it again when already blocked is just an idempotent no-op refresh of blockedAt.
    await this.gunService.putPath([BLOCK_PAIRS_KEY, blockPairHash(blockerId, targetId)], {
      blockerId,
      targetId,
      blockedAt,
    });
    // Gun propagation can lag the subsequent API request; reflect confirmed writes immediately.
    this.recentBlockMutations.set(this.blockMutationKey(blockerId, targetId), true);
    if (alreadyBlocked) {
      return { changed: false };
    }
    await this.applyBlockCountDelta(targetId, 1);
    return { changed: true };
  }

  /** False when there is a newer word already. Throws when it is not the blocker's. */
  private async takeBlockWord(blockerId: string, targetId: string, blocked: boolean, signed?: string): Promise<boolean> {
    if (!signed) {
      this.ownWords.assertUnsignedAllowed(blockerId);
      return true;
    }
    try {
      const said = await this.ownWords.take<BlockWord>('block', blockerId, signed, targetId);
      if (said.content.blocked !== blocked) throw new UnsignedOwnWordError();
      return true;
    } catch (error) {
      if (error instanceof OlderOwnWordError) return false;
      throw error;
    }
  }

  async unblockUser(blockerId: string, targetId: string, signed?: string): Promise<{ changed: boolean }> {
    if (!blockerId || !targetId) {
      throw new Error('blockerId and targetId required');
    }
    if (!await this.takeBlockWord(blockerId, targetId, false, signed)) return { changed: false };
    return this.serializeBlockChange(targetId, () => this.applyUnblock(blockerId, targetId));
  }

  private async applyUnblock(blockerId: string, targetId: string): Promise<{ changed: boolean }> {
    const alreadyBlocked = await this.readEffectiveBlockState(blockerId, targetId);
    if (!alreadyBlocked) {
      return { changed: false };
    }
    await this.gunService.putPath([BLOCK_PAIRS_KEY, blockPairHash(blockerId, targetId)], null);
    this.recentBlockMutations.set(this.blockMutationKey(blockerId, targetId), false);
    await this.applyBlockCountDelta(targetId, -1);
    return { changed: true };
  }

  async getUserTalkFilters(userId: string): Promise<TalkIntakeFilters> {
    const userNode = (await this.gunService.getOptional(`users/${userId}`, 1000)) as Partial<User> | null;
    const filtersNode = (await this.gunService.getOptional(`${PUBLIC_TALK_FILTERS_KEY}/${userId}`, 800)) as
      | { filtersJson?: string }
      | null;
    return this.parseTalkFilters(filtersNode?.filtersJson, userNode?.languages);
  }

  /** Normalize a public blurred-grid location into its approximate centre for distance rules. */
  private parseStoredLocationForDelivery(raw: unknown): GPSCoordinate | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const o = raw as Record<string, unknown>;
    return typeof o.region === 'string'
      ? LocationPrivacy.coordinateFromRegion(o.region) ?? undefined
      : undefined;
  }

  async getUserDeliveryContext(userId: string): Promise<{
    talkFilters: TalkIntakeFilters;
    ageVerified: boolean;
    location?: GPSCoordinate;
    /** Normalized lowercase interest names (profile) for bulk-send tag targeting overlap. */
    interestTokens: string[];
  }> {
    const userNode = (await this.gunService.getOptional(`users/${userId}`, 1200)) as Partial<User> | null;
    const filtersNode = (await this.gunService.getOptional(`${PUBLIC_TALK_FILTERS_KEY}/${userId}`, 800)) as
      | { filtersJson?: string }
      | null;
    const talkFilters = this.parseTalkFilters(filtersNode?.filtersJson, userNode?.languages);
    const interestTokens =
      userNode && Array.isArray(userNode.interests) && userNode.interests.length > 0
        ? userNode.interests
            .map((t) => (typeof t?.name === 'string' ? t.name.trim().toLowerCase() : ''))
            .filter(Boolean)
        : [];
    let location = this.parseStoredLocationForDelivery((userNode as { location?: unknown } | null)?.location as unknown);
    if (!location) {
      const locNode = await this.gunService.getOptional(`users/${userId}/location`, 800);
      location = this.parseStoredLocationForDelivery(locNode);
    }
    const ageVerified = await this.readAgeVerified(userId);
    return {
      talkFilters,
      ageVerified,
      interestTokens,
      ...(location ? { location } : {}),
    };
  }

  async updateUserLocation(userId: string, location: GPSCoordinate): Promise<void> {
    await this.gunService.put(`users/${userId}/location`, LocationPrivacy.blurLocation(location));
  }

  async setUserOffline(userId: string): Promise<void> {
    await this.gunService.put(`users/${userId}/status`, 'offline');
  }

  /**
   * Read age-verified flag from the server-owned path that the browser never writes to,
   * avoiding Gun peer-sync races with the user's reputation sub-node.
   */
  private readAgeVerified(userId: string): Promise<boolean> {
    const recent = this.recentAgeVerificationWrites.get(userId);
    if (recent) return Promise.resolve(recent.verified);
    return this.gunService
      .getPath([AGE_VERIF_KEY, userId], 300, 3000)
      .then((data) => !!(data as { verified?: boolean } | undefined)?.verified)
      .catch(() => false);
  }

  /** Votes live on `user-age-verification`; merge into API reputation for GET /users/:id. */
  /** The age-verification record for a public read (null when there is none or it times out). */
  private readPublicAgeVerification(userId: string): Promise<{ votes?: number; verified?: boolean } | null> {
    // Every public user read waits on this, and most people have no record, so it must stay well
    // under an embedded node's 2.5 s relay limit. The age gate keeps its own longer read.
    return (this.gunService.getPath([AGE_VERIF_KEY, userId], 300, AGE_VERIFICATION_PUBLIC_READ_MS) as Promise<{ votes?: number; verified?: boolean } | null>)
      .catch(() => null);
  }

  /** The record's own reputation under the numbers this hub counted. */
  private async reputationOf(userId: string, user: Pick<User, 'reputation'>): Promise<Reputation> {
    if (!user.reputation) return this.readReputation(userId);
    return { ...UserService.DEFAULT_REPUTATION, ...user.reputation, ...this.recentReputationWrites.get(userId) };
  }

  private async mergeAgeVerificationIntoReputation(
    userId: string,
    reputation: Reputation,
    /** Started earlier, beside the user's own reads (`getUser`). */
    read?: Promise<{ votes?: number; verified?: boolean } | null>,
  ): Promise<Reputation> {
    const ageVerifNode = this.recentAgeVerificationWrites.get(userId) ?? (await (read ?? this.readPublicAgeVerification(userId)));
    return {
      ...reputation,
      ageVerified: !!ageVerifNode?.verified,
      ageVerificationVotes: Number(ageVerifNode?.votes ?? reputation.ageVerificationVotes ?? 0),
    };
  }

  async vouchAgeVerified(targetUserId: string): Promise<void> {
    // Read current votes from the server-owned path (browser never writes here).
    const current = this.recentAgeVerificationWrites.get(targetUserId)
      ?? await this.gunService.getPath([AGE_VERIF_KEY, targetUserId]).catch(() => null);
    const votes = Number(current?.votes || 0) + 1;
    const verified = votes >= CONFIG.AGE_VERIFICATION_THRESHOLD;
    await this.gunService.putPath([AGE_VERIF_KEY, targetUserId], { votes, verified });
    // The hub's Gun read can lag a completed local put. Keep the server-owned decision
    // monotonic in this process so consecutive votes and delivery checks see the same state.
    this.recentAgeVerificationWrites.set(targetUserId, { votes, verified });
  }
}
