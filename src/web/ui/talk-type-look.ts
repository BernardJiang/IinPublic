import { settingsStorage } from '../services/core-storage';
import { escapeHtml } from './ui-formatters';

/**
 * How each Talk type looks, the same everywhere (owner 2026-12-23: icons alone had to be learned).
 * Shape first, color second:
 *   tag     small one-piece pill
 *   pair    pill of two halves in a double border
 *   flow    card with a strip of steps on a line
 *   survey  ruled paper with a strip of bars
 *   route   the largest card, with a strip that branches
 * The looks are in `main.css` ("Talk types"), on `talk-type-<type>` and `talk-type-pair`.
 * The type in words stands on a Talks row until the user has opened three Talks of that type
 * (UI-12); in Filters, the editor, templates and Statistics it stays.
 */
type CardType = 'flow' | 'survey' | 'route';
const cardType = (type: string): CardType => (type === 'survey' || type === 'route' ? type : 'flow');

export function talkTypeWordHtml(type: string, label: string): string {
  const known = ['tag', 'flow', 'survey', 'route'].includes(type) ? type : 'flow';
  return `<span class="talk-type-word is-${known}" data-testid="talk-type-word">${escapeHtml(label)}</span>`;
}

const OPENED_KEY = 'iinpublic_talk_types_opened_v1';
/** Talks of a type to open before its word leaves the rows. */
export const TYPE_WORD_UNTIL_OPENED = 3;

function openedTalks(): Record<string, string[]> {
  try {
    const value = JSON.parse(settingsStorage.getItem(OPENED_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}

/** I opened this Talk: remembered until its type is known, by Talk so that one Talk counts once. */
export function noteTalkOpened(type: string, talkId: string): void {
  const opened = openedTalks();
  const known = cardType(type);
  const ids = Array.isArray(opened[known]) ? opened[known] : [];
  if (!talkId || ids.length >= TYPE_WORD_UNTIL_OPENED || ids.includes(talkId)) return;
  settingsStorage.setItem(OPENED_KEY, JSON.stringify({ ...opened, [known]: [...ids, talkId] }));
}

/** I wrote a Talk of this type: after three the create window stops explaining the type (UI-17). */
export function noteTalkWritten(type: string, title: string): void {
  const opened = openedTalks();
  const key = `written-${type}`;
  const titles = Array.isArray(opened[key]) ? opened[key] : [];
  if (titles.length >= TYPE_WORD_UNTIL_OPENED || titles.includes(title)) return;
  settingsStorage.setItem(OPENED_KEY, JSON.stringify({ ...opened, [key]: [...titles, title] }));
}

export const writingLearned = (type: string): boolean =>
  (openedTalks()[`written-${type}`]?.length ?? 0) >= TYPE_WORD_UNTIL_OPENED;

/** I answered this Talk: after three the answer window stops explaining the two halves (UI-16). */
export function noteTalkAnswered(talkId: string): void {
  const opened = openedTalks();
  const ids = Array.isArray(opened.answered) ? opened.answered : [];
  if (!talkId || ids.length >= TYPE_WORD_UNTIL_OPENED || ids.includes(talkId)) return;
  settingsStorage.setItem(OPENED_KEY, JSON.stringify({ ...opened, answered: [...ids, talkId] }));
}

export const answeringLearned = (): boolean => (openedTalks().answered?.length ?? 0) >= TYPE_WORD_UNTIL_OPENED;

export const talkTypeLearned = (type: string): boolean =>
  (openedTalks()[cardType(type)]?.length ?? 0) >= TYPE_WORD_UNTIL_OPENED;

/** The type on a Talks row: in words at first, later for screen readers only. */
export function talkTypeRowWordHtml(type: string, label: string): string {
  return talkTypeLearned(type)
    ? `<span class="visually-hidden" data-testid="talk-type-word-hidden">${escapeHtml(label)}</span>`
    : talkTypeWordHtml(type, label);
}

/**
 * A Pair tag's two halves (owner, 2026-12-23): the question on the left half ("buy?"), my answer on
 * the right one ("sell"), each in the middle of its own color. Read together: "buy?sell".
 */
export function pairHalvesHtml(roles: { counterpartTag: string; authorTag: string }): string {
  const question = roles.counterpartTag.replace(/[?？]\s*$/, '');
  const long = Math.max(question.length + 1, roles.authorTag.length) > 10 ? ' is-long' : '';
  return `<span class="pair-halves${long}" data-testid="pair-halves"><span class="pair-half is-question"><span>${escapeHtml(question)}</span>?</span><span class="pair-half is-answer"><span>${escapeHtml(roles.authorTag)}</span></span></span>`;
}

const svg = (body: string): string =>
  `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${body}</svg>`;

/** The Talks tab's megaphone: filled while a Talk is broadcast, an outline crossed out while it is not. */
export const BROADCAST_ICON = svg('<path d="m2 7.3 11-3.3v8L2 9.8z"/><path d="M7.6 11.3a2 2 0 1 1-3.8-1"/>');

export const TALK_TYPE_ICONS: Record<CardType, string> = {
  flow: svg('<path d="M8 4.5v7"/><circle cx="8" cy="2.8" r="1.8" fill="currentColor"/><circle cx="8" cy="13.2" r="1.8" fill="currentColor"/>'),
  survey: svg('<path d="M2.5 3.5h11M2.5 8h6.5M2.5 12.5h9"/>'),
  route: svg('<path d="M4 4.5v8M4 6c0 3.5 8 2 8 6"/><circle cx="4" cy="2.8" r="1.8" fill="currentColor"/><circle cx="12" cy="13.2" r="1.8" fill="currentColor"/>'),
};

/** A Flow's, Survey's or Route's own icon: the same drawing as the strip on its card. */
export function talkTypeIconHtml(type: string, label: string): string {
  const known = cardType(type);
  return `<span class="talk-icon-badge talk-type-icon" data-testid="talk-type-icon" data-type="${known}" title="${escapeHtml(label)}" aria-hidden="true">${TALK_TYPE_ICONS[known]}</span>`;
}

export const DIRECTION_ARROWS = {
  in: svg('<path d="M12.5 3.5 4 12M4 5.5V12h6.5"/>'),
  out: svg('<path d="M3.5 12.5 12 4M5.5 4H12v6.5"/>'),
};

/**
 * Which way a row goes (UI-13), besides its side of the screen: an arrow, and one slanted edge.
 * Drawn as elements, not emoji (Android colors those) and not CSS `:has()` or `clip-path`, which
 * old WebViews skip or which cut the border off.
 */
export function talkDirectionHtml(direction: 'in' | 'out', label: string): string {
  return `<span class="talk-edge" aria-hidden="true"></span><span class="talk-arrow" data-testid="talk-arrow" data-direction="${direction}" title="${escapeHtml(label)}">${DIRECTION_ARROWS[direction]}<span class="visually-hidden">${escapeHtml(label)}</span></span>`;
}
