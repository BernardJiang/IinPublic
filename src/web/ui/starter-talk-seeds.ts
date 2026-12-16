import {
  STARTER_TAGS_CONTACT_ID,
  STARTER_TAGS_SOURCE_ID,
  STARTER_TAGS_VERSION,
  detachStarterTagTalk,
  isStarterTagTalk,
  starterTagTalk,
  starterTagsFor,
} from '../../shared/starter-tags';
import { getMyTalk, patchMyTalk } from './my-talks-storage';
import { starterTalkCatalog } from './starter-talk-catalog';
import type { KnownPerson } from '../../shared/types';
import type { MyTalkMap } from './my-talks-storage';
import type { UiLanguage } from './ui-translations';
import { settingsStorageAsStorage } from '../services/core-storage';

/**
 * Starter Talks (owner, 2026-12-15; they replace the four demo-bot contacts): a new identity gets
 * complete Talks in My Talks (`starter-talk-catalog.ts`), its own, with Broadcast Off. The user turns
 * them on, edits or deletes them like any Talk; they carry no starter mark (spec §3.6.1a, §12.4).
 */
export const STARTER_TALKS_VERSION = 1;
const talksStateKey = (userId: string): string => `iinpublic_starter_talks_v${STARTER_TALKS_VERSION}:${userId}`;
// Device-wide opt-out set by the E2E harness (tests/e2e/helpers/clear-database.ts) so starter
// tags and Talks don't collide with the titles and counts that ordinary specs assert on.
export const STARTER_CONTACTS_DISABLED_KEY = 'iinpublic_starter_contacts_disabled';
const lang = (locale?: UiLanguage): UiLanguage => locale === 'zh' ? 'zh' : 'en';

/** The starter Talks' content in the UI language: drafts with no author or id. */
export function starterTalkDrafts(locale: UiLanguage): any[] {
  return starterTalkCatalog(lang(locale));
}

type StarterTalksState = { seeded: true; talkIds: string[] };

function readTalksState(userId: string, storage: Storage): StarterTalksState | null {
  try {
    const parsed = JSON.parse(storage.getItem(talksStateKey(userId)) || 'null');
    return parsed?.seeded === true ? { seeded: true, talkIds: Array.isArray(parsed.talkIds) ? parsed.talkIds.map(String) : [] } : null;
  } catch {
    return null;
  }
}

/** The ids of the starter Talks seeded for this identity (still the user's untouched starters). */
export function seededStarterTalkIds(userId: string, storage: Storage = settingsStorageAsStorage): string[] {
  return userId ? readTalksState(userId, storage)?.talkIds ?? [] : [];
}

/**
 * Claims the one-time seeding for a new identity: true at most once per identity (remembered
 * before the Talks are made, so a second render cannot seed twice, and a deleted starter Talk
 * never comes back).
 */
export function claimStarterTalkSeeding(userId: string, eligible: boolean, storage: Storage = settingsStorageAsStorage): boolean {
  if (!userId || !eligible) return false;
  try {
    if (storage.getItem(STARTER_CONTACTS_DISABLED_KEY) === 'true') return false;
    if (readTalksState(userId, storage)) return false;
    storage.setItem(talksStateKey(userId), JSON.stringify({ seeded: true, talkIds: [] }));
    return true;
  } catch {
    return false;
  }
}

/** Notes the ids the seeded starter Talks got, so they do not make the identity look established. */
export function recordSeededStarterTalks(userId: string, talkIds: string[], storage: Storage = settingsStorageAsStorage): void {
  if (!userId) return;
  storage.setItem(talksStateKey(userId), JSON.stringify({ seeded: true, talkIds }));
}

/**
 * A new identity: no Talks of its own (its seeded starter Talks aside), no Contacts and no
 * conversation but TechSupport's.
 */
export function isStarterContactEligible(
  myTalks: MyTalkMap,
  conversations: Record<string, any>,
  knownPeople: KnownPerson[],
  starterTalkIds: string[] = [],
): boolean {
  const starters = new Set(starterTalkIds);
  const realConversations = Object.values(conversations).filter((conversation: any) => conversation?.supportChannel !== true);
  return Object.keys(myTalks).every((talkId) => starters.has(talkId))
    && realConversations.length === 0
    && knownPeople.length === 0;
}

const interestStateKey = (userId: string): string =>
  `iinpublic_starter_interests_v${STARTER_TAGS_VERSION}:${userId}`;

/**
 * Starter interest tags (OPEN-87) for this identity, as incoming tag clusters from the local starter
 * source. Enrollment needs a new identity (no real Talks, contacts or conversations) and is
 * remembered per user, so answering a tag does not make the rest disappear. Catalog order is kept
 * (first = newest `updatedAt`).
 */
export function starterInterestClusters(
  userId: string,
  locale: UiLanguage,
  eligible: boolean,
  storage: Storage = settingsStorageAsStorage,
): any[] {
  if (!userId) return [];
  try {
    if (storage.getItem(STARTER_CONTACTS_DISABLED_KEY) === 'true') return [];
    if (storage.getItem(interestStateKey(userId)) !== 'enrolled') {
      if (!eligible) return [];
      storage.setItem(interestStateKey(userId), 'enrolled');
    }
  } catch {
    if (!eligible) return [];
  }
  // One set per UI language (content written for that audience); groups are headings only.
  const newest = Date.UTC(2026, 0, 2);
  return starterTagsFor(lang(locale)).map((tag, index) => {
    const talk = starterTagTalk(tag);
    return {
      identityKey: talk.id,
      latestTalkId: talk.id,
      title: talk.title,
      type: talk.type,
      language: talk.language,
      updatedAt: new Date(newest - index * 60_000).toISOString(),
      isAnswered: false,
      latestTalk: talk,
      senders: {
        [STARTER_TAGS_SOURCE_ID]: {
          senderId: STARTER_TAGS_SOURCE_ID,
          senderName: 'IinPublic',
          lastTalkId: talk.id,
          starterContactId: STARTER_TAGS_CONTACT_ID,
        },
      },
      talkIds: { [talk.id]: talk.createdAt },
      starterContactId: STARTER_TAGS_CONTACT_ID,
      starterTagId: tag.id,
      starterGroup: { id: tag.group.id, icon: tag.group.icon, label: tag.group.label },
    };
  });
}

/**
 * The local starter seeds for one identity: the starter interest tags for the incoming list, and
 * whether its starter Talks are still to be made (once, for a new identity). Enrollment needs a new
 * identity with no real Talks, contacts or conversations; once enrolled it is remembered per user.
 */
export function starterSeedsFor(
  userId: string,
  locale: UiLanguage,
  state: { myTalks: MyTalkMap; conversations: Record<string, any>; knownPeople: KnownPerson[]; incoming?: any[]; storedDataLoaded?: boolean },
): { clusters: any[]; slots: Map<string, any>; seedStarterTalks: boolean } {
  // Someone with only the untouched starter Talks is still starting out: an identity enrolled
  // before the starter tags (or a new version of them) gets them too.
  const eligible = isStarterContactEligible(state.myTalks, state.conversations, state.knownPeople, seededStarterTalkIds(userId));
  // Once a real person has sent the same tag, theirs is the row: answering it must reach them.
  const sentByPeople = new Set((state.incoming || []).map((cluster) => String(cluster?.identityKey || '')));
  const allInterests = starterInterestClusters(userId, locale, eligible);
  const interests = allInterests.filter((cluster) => !sentByPeople.has(cluster.identityKey));
  // The person's row keeps the starter tag's place (group, order, passed by a Like below it).
  const slots = new Map(allInterests.filter((cluster) => sentByPeople.has(cluster.identityKey)).map((cluster) => [cluster.identityKey, cluster]));
    // Only once the stored Talks and conversations are read: before that an established identity
  // looks new and would be given starter Talks.
  const seedStarterTalks = state.storedDataLoaded !== false && claimStarterTalkSeeding(userId, eligible);
  return { clusters: interests, slots, seedStarterTalks };
}

/** The starter Talk a list row stands for, by talk id or identity key. */
export function findStarterTalk(clusters: any[], talkId: string, identityKeyFallback?: string): any | null {
  const cluster = clusters.find((candidate) =>
    String(candidate?.latestTalkId || '') === String(talkId || '')
    || String(candidate?.identityKey || '') === String(identityKeyFallback || ''));
  return cluster?.latestTalk || null;
}

/**
 * After a starter interest tag is answered with the normal tag logic: a Like's copy in My Talks
 * becomes the user's own Talk (no starter author or marker, same content and identity key) so it is
 * delivered to Nearby and answered like any Talk.
 */
export function adoptLikedStarterTag(talk: any, author: { id: string; name: string }): void {
  if (!isStarterTagTalk(talk) || !author.id) return;
  const entry = getMyTalk(talk.id);
  if (!entry?.fullTalk) return;
  patchMyTalk(talk.id, { fullTalk: detachStarterTagTalk(entry.fullTalk, author) });
}

/**
 * A tag a person sent that is also a starter tag stays in the starter list where that tag sits:
 * its group, its order and the pass-by-Like-below all apply, while answering it still reaches
 * the person (it is not a starter cluster, so no delivery is skipped).
 */
export function placeInStarterSlot(cluster: any, slots: Map<string, any>): any {
  const slot = slots.get(String(cluster?.identityKey || ''));
  if (!slot || cluster?.isAnswered) return cluster;
  return { ...cluster, starterSlot: true, starterTagId: slot.starterTagId, starterGroup: slot.starterGroup, starterSlotAt: slot.updatedAt };
}

/** Where an incoming row sorts by time: a starter slot sorts with the starter list. */
export function incomingSortTime(cluster: any): number {
  return new Date(cluster?.starterSlotAt || cluster?.updatedAt || 0).getTime();
}
