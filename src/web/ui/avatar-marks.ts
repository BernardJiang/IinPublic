/**
 * Tiny marks on a person's avatar, each partly over its rim (owner, 2026-12-28): ✈ top right for a Traveler, 🤖 bottom
 * right when their chatbot gave the answer. They stand next to the avatar in its wrap.
 */
import { exchangesRevision, readExchanges } from '../services/exchange-view';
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

let chatbotAnswers: { revision: number; people: ReadonlySet<string> } | null = null;

/** Whose latest answer to a Talk of mine was given by their chatbot. */
export function peopleAnsweringByChatbot(): ReadonlySet<string> {
  const revision = exchangesRevision();
  if (chatbotAnswers?.revision === revision) return chatbotAnswers.people;
  const latest = new Map<string, { at: number; auto: boolean }>();
  for (const exchange of readExchanges()) {
    if (exchange.direction === 'received' || !exchange.answers?.length) continue;
    const at = Date.parse(exchange.respondedAt || exchange.date) || 0;
    if (at >= (latest.get(exchange.peerId)?.at ?? 0)) latest.set(exchange.peerId, { at, auto: exchange.answerMode === 'auto' });
  }
  const people = new Set([...latest].filter(([, answer]) => answer.auto).map(([peerId]) => peerId));
  chatbotAnswers = { revision, people };
  return people;
}

/** The marks of this person's avatar. `known`: what the caller knows better (the person's own card, one single answer). */
export function avatarMarksHtml(userId: string, text: MarkText, known: { traveler?: boolean; chatbot?: boolean } = {}): string {
  const { traveler = travelers.has(userId), chatbot = peopleAnsweringByChatbot().has(userId) } = known;
  return `${traveler ? travelerBadgeHtml(text('chatroomTraveler')) : ''}${chatbot ? chatbotBadgeHtml(text('answeredByTheirChatbot')) : ''}`;
}

/** A small avatar with its marks, for lists of names. */
export function smallAvatarHtml(name: string, marksHtml: string, headshot?: string | null): string {
  return `<span class="chatroom-member-avatar-wrap is-small"><span class="chatroom-member-avatar">${
    avatarInnerHtml(headshot ?? undefined, nameInitial(name), escapeHtml)}</span>${marksHtml}</span>`;
}
