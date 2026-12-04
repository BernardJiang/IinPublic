import type { KnownPerson } from '../../shared/types';
import type { UiTranslationKey } from './ui-translations';
import { deriveLocalPeers } from '../services/local-peer-derivation';
import { getPrunedPeerIds } from '../services/contacts-prune';
import type { PersonRowStats } from './person-row';

/** A contact's words and figures shared by Contacts and the Nearby list (person-row.ts). */

const RELATIONSHIP_LABEL_TRANSLATION_KEYS: Record<string, UiTranslationKey> = {
  friend: 'friends',
  relative: 'relatives',
  coworker: 'coworkers',
  acquaintance: 'acquaintances',
  partner: 'partners',
  custom: 'custom',
};

function formatSingleRelationshipLabel(label: string, deps: { text: (key: UiTranslationKey) => string }): string {
  const key = RELATIONSHIP_LABEL_TRANSLATION_KEYS[label];
  return key ? deps.text(key) : label;
}

/**
 * A contact can carry more than one `RelationshipLabel` at once (e.g. friend + coworker) —
 * called either with the raw `KnownPerson` (joins every label the contact has, comma-separated)
 * or with a single label string (e.g. rendering one checkbox's option text in the edit dialog).
 */
export function formatRelationshipLabel(
  relationship: KnownPerson | string | undefined,
  deps: { text: (key: UiTranslationKey) => string },
): string {
  if (typeof relationship === 'string') {
    return formatSingleRelationshipLabel(relationship, deps);
  }
  const labels = relationship?.labels || [];
  if (labels.length === 0) return deps.text('contactNoRelationship');
  return labels
    .map((label) => {
      if (label === 'custom') {
        const customLabel = String(relationship?.customLabel || '').trim();
        if (customLabel) return customLabel;
      }
      return formatSingleRelationshipLabel(label, deps);
    })
    .join(', ');
}

export type PersonRowSummary = {
  stats: PersonRowStats;
  relationship?: string;
  displayName?: string;
  /** The user's own label for this contact, when set. */
  nickname?: string;
  /** The contact's stage name as the exchange log knows it; absent when it has none. */
  stageName?: string;
};

/**
 * The name a row shows when another source also names the person (the Nearby list's signed card):
 * my nickname, else the name the exchange log knows, else that other source's name. The exchange
 * log often has no name for someone I only sent a Talk to; its "Unknown" must not replace the
 * card's name (stage2/95-nearby-screens, 2026-11-29).
 */
export function personRowName(summary: PersonRowSummary | undefined, otherName: string): string {
  return summary?.nickname || (isRealName(summary?.stageName) ? summary!.stageName! : '') || (isRealName(otherName) ? String(otherName).trim() : '') || summary?.displayName || 'Unknown';
}

/** A name someone chose, not empty and not the "Unknown" placeholder records are written with. */
function isRealName(name: unknown): boolean {
  const trimmed = String(name || '').trim();
  return trimmed !== '' && trimmed !== 'Unknown';
}

/**
 * Each contact's row figures exactly as Contacts shows them (same derivation): the Nearby list
 * draws its person rows from this so both tabs agree (person-row.ts).
 */
export function personRowSummaries(input: {
  currentUserId: string;
  conversations: Record<string, any>;
  knownPeople: KnownPerson[];
  text: (key: UiTranslationKey) => string;
}): Map<string, PersonRowSummary> {
  const known = new Map(input.knownPeople.map((entry) => [entry.userId, entry] as const));
  const pruned = getPrunedPeerIds();
  const rows = new Map<string, PersonRowSummary>();
  for (const peer of deriveLocalPeers(input)) {
    if (pruned.has(peer.peerId)) continue;
    const person = known.get(peer.peerId);
    rows.set(peer.peerId, {
      stats: {
        totalTalks: peer.stats.totalTalks,
        matches: peer.stats.mutualMatchedTalks,
        sent: peer.stats.sent.talks,
        received: peer.stats.received.talks,
      },
      ...(person?.labels?.length ? { relationship: formatRelationshipLabel(person, input) } : {}),
      ...(person?.nickname?.trim() || isRealName(peer.stageName)
        ? { displayName: buildDisplayName(peer.stageName, person) } : {}),
      ...(String(person?.nickname || '').trim() ? { nickname: String(person!.nickname).trim() } : {}),
      ...(isRealName(peer.stageName) ? { stageName: String(peer.stageName).trim() } : {}),
    });
  }
  return rows;
}

/**
 * A nickname is the user's own, private label for this contact — it defaults to
 * mirroring the contact's live stage name (empty `known.nickname` falls through to
 * `stageName` below) until the user deliberately sets one, at which point it's sticky:
 * shown alone, and no longer follows the contact's future stage-name changes.
 */
export function buildDisplayName(stageName: string, known?: KnownPerson): string {
  const nickname = String(known?.nickname || '').trim();
  const baseStageName = String(stageName || 'Unknown').trim() || 'Unknown';
  return nickname || baseStageName;
}
