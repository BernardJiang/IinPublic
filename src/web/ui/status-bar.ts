import type { UiTranslationKey } from './ui-translations';

/**
 * Conversations that came from a match: they carry the matched Talk's id. Support channels and
 * plain DMs opened by tapping a person (talkId 'direct', rule N2a) are not matches — counting the
 * DM made one tap on a stranger show "1 match" on both people's status bars (phone-path 04,
 * 2026-10-14).
 */
export function countMatchConversations(conversations: Record<string, unknown>): number {
  return Object.values(conversations).filter((conversation) => {
    if (!conversation || typeof conversation !== 'object') return false;
    const { supportChannel, talkId } = conversation as { supportChannel?: unknown; talkId?: unknown };
    return supportChannel !== true && !!talkId && talkId !== 'direct';
  }).length;
}

export type UpdateStatusBarDeps = {
  tf: (key: UiTranslationKey, vars: Record<string, string | number>) => string;
  getTotalMatches: () => number;
  /** The scope's full count, such as "3 nearby · 14 online": the hover text. */
  baseText?: string;
  /** What the bar shows of it: "Near 3" (UI-15). */
  shortText?: string;
  /** Applied to the status element so E2E and accessibility checks can identify the summary. */
  baseTestId?: string;
};

/**
 * The top bar's first line says one thing, how many people are near me: "Near 3" (UI-15). The
 * full count and my matches are its hover text and its data attributes; what else is worth
 * knowing takes turns on the second line (status-facts-line.ts).
 */
export function updateStatusBar(
  _chatroomName: string,
  memberCount: number,
  totalMatches: number | undefined,
  deps: UpdateStatusBarDeps,
): void {
  const element = document.getElementById('status-bar-text');
  if (!element) return;
  const base = deps.baseText
    ?? deps.tf(memberCount === 1 ? 'statusBarUser' : 'statusBarUsers', { count: memberCount });
  element.dataset.statusBarBase = base;
  if (deps.baseTestId) element.setAttribute('data-testid', deps.baseTestId);
  else element.removeAttribute('data-testid');
  const metaEl = document.createElement('span');
  metaEl.className = 'status-bar-meta';
  metaEl.textContent = deps.shortText ?? base;
  element.replaceChildren(metaEl);
  showMatchCount(element, deps.getTotalMatches() || (totalMatches ?? 0), deps);
}

function showMatchCount(element: HTMLElement, matches: number, deps: UpdateStatusBarDeps): void {
  element.dataset.matchCount = String(matches);
  const base = element.dataset.statusBarBase || '';
  element.title = matches > 0
    ? `${base} · ${deps.tf(matches === 1 ? 'statusBarMatch' : 'statusBarMatches', { count: matches })}`
    : base;
}

/** Refreshes just the match count (e.g. after a change of mind); the head count stays as it is. */
export function syncStatusBarMatchCount(deps: UpdateStatusBarDeps): void {
  const element = document.getElementById('status-bar-text');
  if (element) showMatchCount(element, deps.getTotalMatches(), deps);
}
