/**
 * The pages that are no tab: one of my Talks (its questions, results and Edit), the statistics of
 * all my Talks, and the replies to a Talk. Each is a stop on the way back (graph-focus.ts): its ‹ stands at the top, a number in it
 * leads to what it counts, and ‹ there leads back to the page.
 */
import { configureGraphPages, getGraphPage, goBackAlongGraph, type GraphPage, type ReplyScope } from './graph-focus';
import { bindGraphOpen } from './graph-open';
import { bindBackKey } from './back-key';
import { activateModalAccessibility } from './modal-accessibility';
import { watchDayAndNight } from './day-and-night';
import { watchSoftKeyboard } from './soft-keyboard';
import { appBarIcon } from './app-bar-icons';

export type GraphPageDeps = {
  showResults: (talkId: string) => void;
  showStatistics: () => void;
  /** The replies' scope changes, then the list is drawn; null once the page is left. */
  showReplies: (page: { label: string; scope: ReplyScope } | null) => void;
  openChat: (conversationId: string, talkId?: string) => void;
};

const REPLIES_PANEL_ID = 'creator-replies-panel';

function drawReplies(page: GraphPage | null, deps: GraphPageDeps): void {
  const panel = document.getElementById(REPLIES_PANEL_ID);
  const replies = page?.kind === 'replies' ? page : null;
  if (!panel || (!replies && panel.style.display === 'none')) return;
  panel.style.display = replies ? 'block' : 'none';
  // One thing per page: the Talks list and its filters wait behind the replies.
  document.getElementById('talks-view')?.classList.toggle('showing-replies', !!replies);
  deps.showReplies(replies);
}

export function setupGraphPages(deps: GraphPageDeps): void {
  bindBackKey();
  bindGraphOpen();
  watchSoftKeyboard();
  watchDayAndNight();
  configureGraphPages((page, scrollTop) => {
    document.querySelectorAll('.graph-page').forEach((element) => element.remove());
    drawReplies(page, deps);
    if (page?.kind === 'results') deps.showResults(page.talkId);
    else if (page?.kind === 'statistics') deps.showStatistics();
    const content = document.querySelector('.graph-page .modal-content');
    if (content && scrollTop) content.scrollTop = scrollTop;
  }, deps.openChat);
}

/** A page's frame: ‹ and the title stay at the top while the figures scroll. */
export function graphPageHtml(input: { titleHtml: string; subtitleHtml?: string; backId: string; backText: string; bodyId: string; barHtml?: string; actionsHtml?: string }): string {
  return `
    <div class="modal-content modal-fullscreen" role="dialog" aria-modal="true" aria-labelledby="${input.bodyId}-title">
      <div class="graph-page-header">
        <button type="button" class="app-bar-back-btn" id="${input.backId}" data-testid="${input.backId}" title="${input.backText}" aria-label="${input.backText}">${appBarIcon('back')}</button>
        <div class="graph-page-title">
          <h2 class="modal-title" id="${input.bodyId}-title">${input.titleHtml}</h2>
          ${input.subtitleHtml ? `<p class="one-line">${input.subtitleHtml}</p>` : ''}
        </div>
        ${input.barHtml ?? ''}
      </div>
      <div id="${input.bodyId}" class="graph-page-body"></div>
      ${input.actionsHtml ? `<div class="modal-actions">${input.actionsHtml}</div>` : ''}
    </div>`;
}

/** The page's ‹ (and Escape) lead back; returns what to call to leave the page. */
export function bindGraphPageBack(page: HTMLElement, backId: string): () => void {
  const button = page.querySelector<HTMLElement>(`#${backId}`);
  const back = (): void => {
    release();
    if (getGraphPage()) goBackAlongGraph();
    page.remove();
  };
  button?.addEventListener('click', back);
  const release = activateModalAccessibility(page, { initialFocus: button, onEscape: back });
  return back;
}
