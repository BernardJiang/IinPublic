/**
 * Tiny marks on a person's avatar, each partly over its rim (owner, 2026-12-28): ✈ top right for a Traveler, everywhere;
 * 🤖 bottom right in the lists a Talk's numbers open, when that person's chatbot answered that Talk. They stand next to
 * the avatar in its wrap.
 */
import { readExchanges } from '../services/exchange-view';
import { avatarInnerHtml, nameInitial } from './profile-avatar';
import { escapeHtml } from './ui-formatters';

type MarkText = (key: 'chatroomTraveler' | 'answeredByTheirChatbot') => string;

export function travelerBadgeHtml(label: string): string {
  return `<span class="avatar-badge chatroom-member-traveler-badge" role="img" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">✈</span>`;
}

export function chatbotBadgeHtml(label: string): string {
  return `<span class="avatar-badge avatar-chatbot-badge" role="img" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">🤖</span>`;
}

let travelers: ReadonlySet<string> = new Set();

/** The Travelers of the room I am in, for the pages that do not list the room (Contacts, a person's page). */
export function setTravelers(userIds: ReadonlySet<string>): void {
  travelers = userIds;
}

/**
 * Whose chatbot answered this Talk of mine (`talkIds`: its ids); with several Talks behind one question the latest answer
 * counts. Not for a survey, which names nobody (FR-SV-4).
 */
export function answeredByChatbot(talkIds: Iterable<string>): ReadonlySet<string> {
  const ids = new Set(talkIds);
  const latest = new Map<string, { at: number; auto: boolean }>();
  for (const exchange of ids.size ? readExchanges() : []) {
    if (!ids.has(exchange.talkId) || exchange.direction === 'received' || exchange.type === 'survey' || !exchange.answers?.length) continue;
    const at = Date.parse(exchange.respondedAt || exchange.date) || 0;
    if (at >= (latest.get(exchange.peerId)?.at ?? 0)) latest.set(exchange.peerId, { at, auto: exchange.answerMode === 'auto' });
  }
  return new Set([...latest].filter(([, answer]) => answer.auto).map(([peerId]) => peerId));
}

/** The marks of this person's avatar. `traveler`: from the person's own card where the caller has it; `chatbot`: in the list of one Talk's people. */
export function avatarMarksHtml(userId: string, text: MarkText, { traveler = travelers.has(userId), chatbot = false }: { traveler?: boolean; chatbot?: boolean } = {}): string {
  return `${traveler ? travelerBadgeHtml(text('chatroomTraveler')) : ''}${chatbot ? chatbotBadgeHtml(text('answeredByTheirChatbot')) : ''}`;
}

/** A small avatar with its marks, for lists of names. */
export function smallAvatarHtml(name: string, marksHtml: string, headshot?: string | null): string {
  return `<span class="chatroom-member-avatar-wrap is-small"><span class="chatroom-member-avatar">${
    avatarInnerHtml(headshot ?? undefined, nameInitial(name), escapeHtml)}</span>${marksHtml}</span>`;
}
