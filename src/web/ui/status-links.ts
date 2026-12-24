import { readLocalTalkExchanges } from '../services/local-peer-derivation';
import { STARTER_TAGS_SOURCE_ID } from '../../shared/starter-tags';
import { isNearbyRoomId, NEARBY_V3_ROOM_ID } from '../../shared/nearby-rooms';
import type { StatusFact } from '../../core/status-facts';
import { showStatusFacts, stopStatusFacts } from './status-facts-line';
import {
  answeredTalkIds,
  answersLinkHtml,
  bindGraphLinks,
  getContactsFocus,
  getMeFocus,
  getPlaceFocus,
  getTalksFocus,
  peopleWhoExchanged,
  placeLinksHtml,
} from './graph-focus';
import type { UiTranslationKey } from './ui-translations';

/**
 * The AppBar's second line. On a page narrowed to something (a tag, a person's Talks, a Place) it
 * says in words what that narrowing holds, each part a link that opens another tab at the same
 * scope (owner, 2026-11-16):
 *
 * - Chatrooms, a Place: met here → Contacts · Talks here → Talks · answered here → Me
 * - Contacts: 2 near you · Talks with these people → Talks · answered → Me
 * - Talks:    the people these Talks reached → Contacts · answered → Me
 * - Me:       the people I exchanged these with → Contacts · the Talks → Talks
 *
 * Otherwise it shows one fact at a time (UI-15, status-facts-line.ts); the plain totals said
 * nothing the bottom bar does not. Everything is counted on this device.
 */
export type StatusLinksDeps = {
  escapeHtml: (text: string) => string;
  text: (key: UiTranslationKey) => string;
  /** The Chatrooms tab's current scope (Nearby or a Place) and its name. */
  currentChatroom?: string;
  currentChatroomName?: string;
  /** The people on my Nearby list now. */
  nearIds?: ReadonlySet<string>;
  /** What to tell on a page that is not narrowed. */
  facts?: () => StatusFact[];
};

type Exchange = { peerId: string; talkId: string };

function exchanges(): Exchange[] {
  return readLocalTalkExchanges()
    .map((exchange) => ({ peerId: String(exchange?.peerId || ''), talkId: String(exchange?.talkId || '') }))
    .filter((exchange) => exchange.peerId && exchange.talkId && exchange.peerId !== STARTER_TAGS_SOURCE_ID);
}

function count(deps: StatusLinksDeps, key: UiTranslationKey, n: number): string {
  return deps.escapeHtml(deps.text(key).replace('{count}', String(n)));
}

function peopleLink(deps: StatusLinksDeps, topic: string, peerIds: string[]): string {
  if (!peerIds.length) return '';
  return `<span class="graph-link graph-people-link" data-testid="status-link-people" data-topic="${deps.escapeHtml(topic)}" data-peer-ids="${deps.escapeHtml(peerIds.join(' '))}" role="link" tabindex="0">${count(deps, peerIds.length === 1 ? 'statusLinkPeopleOne' : 'statusLinkPeople', peerIds.length)}</span>`;
}

function talksLink(deps: StatusLinksDeps, topic: string, talkIds: string[]): string {
  if (!talkIds.length) return '';
  return `<span class="graph-link graph-talks-link" data-testid="status-link-talks" data-topic="${deps.escapeHtml(topic)}" data-talk-ids="${deps.escapeHtml(talkIds.join(' '))}" role="link" tabindex="0">${count(deps, talkIds.length === 1 ? 'statusLinkTalksOne' : 'statusLinkTalks', talkIds.length)}</span>`;
}

function answeredLink(deps: StatusLinksDeps, topic: string, talkIds: string[]): string {
  return answersLinkHtml(topic, talkIds, deps, undefined, 'statusLinkAnswered').replace('✍️ ', '').replace('data-testid="graph-my-answers"', 'data-testid="status-link-answered" data-drop="1"');
}

const joined = (parts: string[]): string => parts.filter(Boolean).join('<span class="status-link-dot" aria-hidden="true"> · </span>')
    // The part a narrow bar leaves out goes with its dot.
    .replace(/<span class="status-link-dot"([^>]*>[^<]*<\/span><span [^>]*data-drop="1")/, '<span data-drop="1" class="status-link-dot"$1');

/** The links for one tab; '' when it is not narrowed to anything. */
export function statusLinksHtml(view: string, deps: StatusLinksDeps): string {
  if (view === 'chatrooms') {
    // A Place's history panel carries its own links; those of the Place I am in are here.
    if (getPlaceFocus() || isNearbyRoomId(deps.currentChatroom || NEARBY_V3_ROOM_ID)) return '';
    const html = placeLinksHtml(deps.currentChatroom!, deps.currentChatroomName || '', deps);
    return html.replace(/(👥|💬|✍️) /gu, '').replace(/<\/span><span class="graph-link/g, '</span><span class="status-link-dot" aria-hidden="true"> · </span><span class="graph-link');
  }
  let parts: string[] = [];
  if (view === 'contacts') {
    const focus = getContactsFocus();
    if (!focus) return '';
    const peers = new Set(focus.peerIds);
    const talkIds = [...new Set(exchanges().filter((exchange) => peers.has(exchange.peerId)).map((exchange) => exchange.talkId))];
    const near = focus.peerIds.filter((peerId) => deps.nearIds?.has(peerId)).length;
    parts = [
      near ? `<span class="status-near-you" data-testid="status-near-you">${count(deps, 'statusNearYou', near)}</span>` : '',
      talksLink(deps, focus.label, talkIds),
      answeredLink(deps, focus.label, talkIds),
    ];
  } else if (view === 'talks') {
    const focus = getTalksFocus();
    if (!focus) return '';
    parts = [peopleLink(deps, focus.label, peopleWhoExchanged(focus.talkIds, false)), answeredLink(deps, focus.label, focus.talkIds)];
  } else if (view === 'me') {
    const focus = getMeFocus();
    if (!focus) return '';
    const known = answeredTalkIds();
    const talkIds = focus.talkIds.filter((id) => known.has(id));
    parts = [peopleLink(deps, focus.label, peopleWhoExchanged(talkIds, false)), talksLink(deps, focus.label, talkIds)];
  }
  const html = joined(parts);
  return html ? `<span class="status-scope-links" data-view="${deps.escapeHtml(view)}">${html}</span>` : '';
}

/** Draws #status-bar-links for the tab now shown; hides the line when it is empty. */
export function renderStatusLinks(view: string, deps: StatusLinksDeps): void {
  const element = document.getElementById('status-bar-links');
  if (!element) return;
  bindGraphLinks();
  element.dataset.view = view;
  let html = '';
  try {
    html = statusLinksHtml(view, deps);
  } catch {
    html = '';
  }
  // Waiting Talks are what the Talks tab itself shows; a Place's page and Settings have their own business.
  const facts = html || view === 'settings' ? [] : (deps.facts?.() ?? []).filter((fact) => view !== 'talks' || fact.id !== 'waiting');
  element.classList.toggle('is-facts', facts.length > 0);
  if (facts.length) {
    showStatusFacts(element, facts, deps.text);
    return;
  }
  if (element.dataset.facts) stopStatusFacts(element);
  if (element.dataset.drawn !== html) {
    element.innerHTML = html;
    element.dataset.drawn = html;
  }
  element.hidden = !html;
}
