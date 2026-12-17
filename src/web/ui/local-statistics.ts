import { buildAllLocalTalkResponses, readLocalTalkExchanges } from '../services/local-peer-derivation';
import { buildStatsDashboard } from '../../shared/talk-stats';
import { tagPopularity } from '../../core/tag-stats';
import { currentTagGraph } from './graph-focus';
import { renderStatisticsDashboard, type StatisticsTagRow } from './statistics-dashboard';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

export type LocalStatisticsDeps = {
  apiBase: string;
  currentUserId: string;
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
  /** My Talks (`myTalks`): their titles name the rows. */
  myTalks?: () => Record<string, any>;
  /** Tap on a Talk row: that Talk's results. */
  openTalkResults?: (talkId: string) => void;
};

export function displayContextualStatistics(elementId: string, prefix: string, deps: LocalStatisticsDeps): void {
  const element = document.getElementById(elementId);
  if (!element) return;
  try {
    const exchanges = readLocalTalkExchanges();
    const responsesByTalk = buildAllLocalTalkResponses(exchanges);
    const dashboard = buildStatsDashboard({
      responsesByTalk,
      ...(deps.currentUserId && { viewerId: deps.currentUserId }),
    });
    const totals = dashboard.totals || { talks: 0, responses: 0, matches: 0, ignores: 0, matchRate: 0 };
    const room = dashboard.chatrooms?.regions?.[0];
    const roomText = room
      ? deps.tf('contextualStatsRoom', { room: room.masked ? deps.t('contextualStatsHidden') : room.region })
      : '';
    element.textContent = prefix + deps.tf('contextualStatsSummary', {
      responses: totals.responses,
      matches: totals.matches,
      rate: totals.matchRate,
      room: roomText,
    });
  } catch {
    element.textContent = prefix + deps.t('contextualStatsEmpty');
  }
}

/** Tags I know of with their likes and passes, most liked first (the OPEN-113 tag graph). */
function localTagRows(): StatisticsTagRow[] {
  try {
    const graph = currentTagGraph();
    if (!graph) return [];
    return Array.from(tagPopularity(graph).entries())
      .map(([node, stats]) => ({ label: node.label, likes: stats.likes, passes: stats.passes }))
      .filter((row) => row.likes + row.passes > 0)
      .sort((a, b) => b.likes - a.likes || b.passes - a.passes || a.label.localeCompare(b.label));
  } catch {
    return [];
  }
}

/**
 * Draws the cross-Talk statistics into `container` (default `#statistics-content`), all from this
 * device: the answers to my Talks, the Talks I answered and the tags I know of. No hub call.
 */
export function displayStatisticsDashboard(deps: LocalStatisticsDeps, container?: HTMLElement | null): void {
  const target = container ?? document.getElementById('statistics-content');
  if (!target) return;
  const exchanges = readLocalTalkExchanges();
  const responsesByTalk = buildAllLocalTalkResponses(exchanges);
  const dashboard = buildStatsDashboard({
    responsesByTalk,
    ...(deps.currentUserId && { viewerId: deps.currentUserId }),
  });
  const myTalks = deps.myTalks?.() ?? {};
  const titles = new Map<string, string>();
  const names = new Map<string, string>();
  const answered = new Set<string>();
  for (const exchange of exchanges) {
    const title = String(exchange.title || '').trim();
    if (title && !titles.has(exchange.talkId)) titles.set(exchange.talkId, title);
    const name = String(exchange.peerName || '').trim();
    if (name) names.set(exchange.peerId, name);
    if (exchange.direction === 'received') answered.add(exchange.talkId);
  }
  renderStatisticsDashboard({
    container: target,
    dashboard,
    text: deps.t,
    formatText: deps.tf,
    talkTitle: (talkId) => String(myTalks[talkId]?.title || '').trim() || titles.get(talkId) || talkId,
    personName: (peerId) => names.get(peerId) || peerId.slice(0, 10),
    myAnswerCount: answered.size,
    tags: localTagRows(),
    ...(deps.openTalkResults && { onOpenTalk: deps.openTalkResults }),
  });
}

/** Talks AppBar ⋯ → 📊 Statistics: the dashboard in a full-screen dialog with one Close. */
export function showStatisticsDialog(deps: LocalStatisticsDeps): void {
  document.getElementById('statistics-dialog')?.remove();
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'statistics-dialog';
  modal.dataset.testid = 'statistics-dialog';
  modal.innerHTML = `
    <div class="modal-content size-l modal-fullscreen" style="max-width:960px;">
      <div class="modal-header"><h2 class="modal-title">📊 ${escapeHtml(deps.t('statsLocalDashboard'))}</h2></div>
      <div id="statistics-content" style="min-height:120px;"></div>
      <div class="modal-actions">
        <button type="button" class="btn" id="statistics-close-btn" data-testid="statistics-close-btn" style="background:var(--text-tertiary);">${escapeHtml(deps.t('surveyClose'))}</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const close = (): void => modal.remove();
  modal.querySelector('#statistics-close-btn')?.addEventListener('click', close);
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  displayStatisticsDashboard({
    ...deps,
    ...(deps.openTalkResults && {
      openTalkResults: (talkId: string) => { close(); deps.openTalkResults!(talkId); },
    }),
  }, modal.querySelector<HTMLElement>('#statistics-content'));
}
