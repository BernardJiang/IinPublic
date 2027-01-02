/**
 * What stays when a person erases their data and keeps their ID (FEAT-14), on its way over the wipe. The
 * user ID is a random number that exists nowhere else, so it is written to a small database of its own
 * before anything is deleted, and leaves it only once the emptied app has it again: a process that dies in
 * between would otherwise come back as somebody else.
 */
import type { User } from '../../shared/types';
import type { KeptLogs } from '../../core/device-graph/sync/kept-logs';

export type KeptAfterErase = {
  v: 1;
  /** Whose: a backup of someone else may have been put in place since. */
  pub: string;
  at: number;
  /** Everything else is gone. Before that the erase still has to be done or finished. */
  wiped: boolean;
  /** A start of the app has tried to finish it. It is not tried for ever: there may be new data by then. */
  tried?: boolean;
  user: User;
  settings: Record<string, string>;
  appData: Record<string, string>;
  /** Where the logs with the others stood (`kept-logs.ts`); in the app its node keeps them itself. */
  logs?: KeptLogs;
};

/**
 * The names that stay; everything stored under another name goes, also one that is added later.
 * `kept-after-erase.test.ts` asks for a decision about each new name. A name ending in `:` or `_v` stands
 * for all that begin with it.
 */
export const KEPT_SETTINGS = [
  // How the app looks and behaves.
  'iinpublic_ui_language', 'iinpublic_color_scheme', 'iinpublic_text_color', 'iinpublic_distance_unit', 'iinpublic_room_list_sort', 'iinpublic_nearby_people_sort',
  'chatbotEnabled', 'iinpublic_auto_answer_scope', 'keepOldTalkOnEdit', 'iinpublic_match_collection_enabled_v1',
  'iinpublic_connectivity_settings_v1', 'iinpublic_nearby_wifi_direct', 'iinpublic_nearby_lan', 'iinpublic_nearby_cellular',
  'iinpublic_nearby_bluetooth', 'iinpublic_wifi_direct_link',
  // What I allowed or forbade about my location. Without my quiet places I would be shown at home.
  'iinpublic_quiet_settings_v1', 'locationAutoMatchConsent', 'iinpublic_whereabouts_tracking_v1', 'iinpublic_closed_location_v1',
  'iinpublic_encounter_location_v1',
  // What the app has explained or offered already.
  'tipsSeen', 'iinpublic_walkthrough_seen', 'iinpublic_actionable_guide_seen_v1', 'iinpublic_starter_contacts_disabled',
  'iinpublic_starter_talks_v', 'iinpublic_dismissed_announcement:', 'iinpublic_update_reminder_dismissed_version',
  'iinpublic_support_notifications_muted:',
  // Belongs to the ID, or to the network.
  'iinpublic_attestation_credential_v1', 'iinpublic_techsupport_delegate_optin_v1', 'iinpublic_techsupport_delegate_grants_v1',
  'iinpublic_techsupport_handled_invites_v1', 'iinpublic_techsupport_targeted_invites_v1', 'iinpublic_techsupport_recovery_anchor_v1',
  'iinpublic_protocol_manifest_archive_v1', 'iinpublic_protocol_manifest_checkpoint_v1',
] as const;
export const KEPT_APP_DATA = [
  'iinpublic_talk_intake_filters', 'iinpublic_talk_intake_filters_owner', 'iinpublic_contacts_cap_v1',
  // Which messages I had, so that they are not sent to me again (`erased-messages.ts`).
  'iinpublic_erased_messages_v1:',
] as const;
/** Never copied, only left where they are: the key itself, and which restored backup this page has seen. */
export const KEPT_IN_PLACE = [
  'iinpublic_key_custody_v1', 'iinpublic_key_custody_device_secret_v1', 'iinpublic_techsupport_keypair_v1', 'iinpublic_restored_at',
] as const;

export function staysAfterErase(name: string, list: readonly string[]): boolean {
  return list.some((kept) => (kept.endsWith(':') || kept.endsWith('_v') ? name.startsWith(kept) : name === kept));
}

export function keptValues(all: Record<string, string>, list: readonly string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(all)
    .filter(([name, value]) => typeof value === 'string' && staysAfterErase(name, list))
    // Made once for this ID and not again; which Talks they were is erased with the Talks.
    .map(([name, value]) => [name, name.startsWith('iinpublic_starter_talks_v') ? JSON.stringify({ seeded: true, talkIds: [] }) : value]));
}

/** I stay, without answers, tags and contacts. Whom I block stays blocked, with a name to know them by. */
export function keptUser(user: User, nameOf: (userId: string) => string | undefined): User {
  const known = new Map((user.knownPeople ?? []).map((person) => [person.userId, person]));
  const blocked = user.blockedUserIds ?? [];
  return {
    ...user,
    profile: [],
    interests: [],
    receivedBlockSignals: {},
    sharedBlockSignals: {},
    blockedUserIds: blocked,
    knownPeople: blocked.map((userId) => {
      const { identityPub, identityEpub, identityPinnedAt, nickname, addedAt } = known.get(userId) ?? {};
      const name = nickname || nameOf(userId);
      return {
        userId, labels: ['acquaintance' as const], addedAt: addedAt ?? new Date(),
        ...(name ? { nickname: name } : {}), ...(identityPub ? { identityPub } : {}),
        ...(identityEpub ? { identityEpub } : {}), ...(identityPinnedAt ? { identityPinnedAt } : {}),
      };
    }),
  };
}

/** What the server may still show of someone who erased everything: a name for the friends who have it, nothing else. */
export const goneUser = (user: User): User =>
  ({ ...keptUser(user, () => undefined), headshot: '', languages: [], knownPeople: [], blockedUserIds: [] });

/* ── The record itself ─────────────────────────────────────────────────────── */

export const KEPT_AFTER_ERASE_DATABASE = 'iinpublic-kept-after-erase';
const STORE = 'kept';
const KEY = 'now';

function open(create: boolean): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(KEPT_AFTER_ERASE_DATABASE, 1);
    let missing = false;
    request.onupgradeneeded = () => {
      if (create) { request.result.createObjectStore(STORE); return; }
      // Nearly every start: there is none, and looking leaves none behind.
      missing = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { if (missing) resolve(null); else reject(request.error ?? new Error('Could not open what stays after an erase')); };
  });
}

export async function readKeptAfterErase(): Promise<KeptAfterErase | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await open(false);
  if (!db) return null;
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const kept = typeof value === 'string' ? JSON.parse(value) as KeptAfterErase : null;
    return kept?.v === 1 && kept.user?.id ? kept : null;
  } finally { db.close(); }
}

/** Resolves once the disk has it. */
export async function writeKeptAfterErase(kept: KeptAfterErase): Promise<void> {
  const db = (await open(true))!;
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite', { durability: 'strict' });
      transaction.objectStore(STORE).put(JSON.stringify(kept), KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error('Could not note what stays after the erase'));
    });
  } finally { db.close(); }
}

export function dropKeptAfterErase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(KEPT_AFTER_ERASE_DATABASE);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}
