import type { KnownPerson } from '../../shared/types';
import { graphOpenAttrs } from './graph-open';
import { avatarInnerHtml } from './profile-avatar';
import type { UiTranslationKey } from './ui-translations';

/**
 * One person row, the same on Contacts and in the Nearby list: avatar; name with the online dot
 * and, on Contacts, when we last exchanged something; then one line (UI-14): what we have in
 * common, how alike we are, our matches. How many Talks went each way stands on the person's page
 * and in the line's hover text. Each tab keeps its own classes and data attributes (its click
 * handlers, tests and effects use them); the look comes from `.person-row` in main.css.
 */
export type PersonRowStats = {
  totalTalks: number;
  matches: number;
  sent: number;
  received: number;
};

export type PersonRowText = {
  stranger: string;
  sent: string;
  received: string;
  /** '{count} talk' / '{count} talks' and the same for matches. */
  talkOne: string;
  talkMany: string;
  matchOne: string;
  matchMany: string;
  online: string;
  away: string;
};

export type PersonRowInput = {
  kind: 'contact' | 'nearby';
  userId: string;
  displayName: string;
  headshot?: string | null;
  online: boolean;
  /** Relationship label text ("Friend"); a stranger when absent. */
  relationship?: string;
  stats?: PersonRowStats | null;
  /** Already-escaped HTML appended to the meta line (a sort's own figure). */
  metaExtraHtml?: string;
  /** Already-escaped HTML that starts the line (the tags-in-common chip), or ''. */
  chipHtml?: string;
  /** Already-escaped HTML at the end of the name's line (Contacts: the last exchange's time). */
  whenHtml?: string;
  /** Already-escaped HTML after the name (Blocked badge). */
  nameBadgesHtml?: string;
  /** Already-escaped HTML over the avatar's corner (Traveler ✈). */
  avatarBadgeHtml?: string;
  /** Already-escaped HTML before the › (pin badge). */
  trailingHtml?: string;
  /** Extra classes and attributes for the row element. */
  rowClass: string;
  rowAttrs: string;
  /** Contacts: the name is its own tap target (opens the DM). */
  nameTitle?: string;
  text: PersonRowText;
  escapeHtml: (value: string) => string;
};

const count = (value: number, one: string, many: string): string =>
  (value === 1 ? one : many).replace('{count}', String(value));

/** "Friend · 16 matches"; Talks when nothing matched yet, "Stranger" when nothing was exchanged. */
export function personMetaLineHtml(input: Pick<PersonRowInput, 'relationship' | 'stats' | 'text' | 'escapeHtml'> & Partial<Pick<PersonRowInput, 'userId' | 'displayName'>>): string {
  const { text, escapeHtml, stats, userId, displayName } = input;
  const parts = input.relationship ? [escapeHtml(input.relationship)] : [];
  if (stats && stats.totalTalks + stats.sent + stats.received > 0) {
    const words = escapeHtml(stats.matches > 0
      ? count(stats.matches, text.matchOne, text.matchMany)
      : count(stats.totalTalks, text.talkOne, text.talkMany));
    // The number leads to those Talks (UI-19).
    parts.push(userId && stats.totalTalks > 0
      ? `<span class="graph-link person-row-count" data-testid="person-matches-link" ${graphOpenAttrs({
        to: 'personTalks', id: userId, label: stats.matches > 0 ? `${displayName} · ${count(stats.matches, text.matchOne, text.matchMany)}` : displayName || '',
        ...(stats.matches > 0 && { outcome: 'match' as const }),
      })}>${words}</span>`
      : words);
  }
  return parts.join(' · ') || escapeHtml(text.stranger);
}

/** Everything the line leaves out, for a hover: "16 matches · 16 talks · Sent 14 · Received 16". */
function personLineTitle({ stats, text }: Pick<PersonRowInput, 'stats' | 'text'>): string {
  if (!stats) return '';
  return [count(stats.matches, text.matchOne, text.matchMany), count(stats.totalTalks, text.talkOne, text.talkMany),
    `${text.sent} ${stats.sent}`, `${text.received} ${stats.received}`].join(' · ');
}

export function personRowHtml(input: PersonRowInput): string {
  const { escapeHtml, text } = input;
  const contact = input.kind === 'contact';
  const initial = (input.displayName.trim().charAt(0) || '?').toUpperCase();
  const presence = `<span class="presence-indicator ${input.online ? 'online' : 'away'}" data-user-id="${escapeHtml(input.userId)}" aria-label="${input.online ? text.online : text.away}"></span>`;
  const nameClass = contact ? 'person-row-name person-row-name-dm contact-item-name' : 'person-row-name chatroom-member-name';
  const metaClass = contact ? 'person-row-meta contact-item-meta' : 'person-row-meta chatroom-member-status';
  const avatarClass = contact ? 'person-row-avatar contact-item-avatar' : 'person-row-avatar chatroom-member-avatar';
  return `
    <div class="person-row ${input.rowClass}" ${input.rowAttrs}>
      <div class="person-row-avatar-wrap">
        <span class="${avatarClass}">${avatarInnerHtml(input.headshot ?? undefined, initial, escapeHtml)}</span>${input.avatarBadgeHtml ?? ''}
      </div>
      <div class="person-row-info">
        <div class="person-row-title"><span class="${nameClass}"${input.nameTitle ? ` title="${escapeHtml(input.nameTitle)}"` : ''}>${escapeHtml(input.displayName)}</span>${presence}${input.nameBadgesHtml ?? ''}${input.whenHtml ?? ''}</div>
        <div class="person-row-line one-line" title="${escapeHtml(personLineTitle(input))}">${input.chipHtml ? `${input.chipHtml} · ` : ''}<span class="${metaClass}">${personMetaLineHtml(input)}${input.metaExtraHtml ?? ''}</span></div>
      </div>
      ${input.trailingHtml ?? ''}
      <span class="person-row-arrow" aria-hidden="true">›</span>
    </div>`;
}

/** The relationship label for a person row: "Friend", "Friend, Coworker"; undefined for a stranger. */
export function relationshipLabelOf(known: KnownPerson | undefined, format: (known: KnownPerson) => string): string | undefined {
  return known?.labels?.length ? format(known) : undefined;
}

/** The row's words from the UI translations (Contacts and Nearby pass their own `text`). */
export function personRowText(t: (key: UiTranslationKey) => string): PersonRowText {
  return {
    stranger: t('stranger'),
    sent: t('sent'),
    received: t('received'),
    talkOne: t('contactsTalkCountOne'),
    talkMany: t('contactsTalkCount'),
    matchOne: t('contactsMatchCountOne'),
    matchMany: t('contactsMatchCount'),
    online: t('presenceOnline'),
    away: t('presenceAway'),
  };
}
