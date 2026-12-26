import { buildAllLocalTalkResponses, readLocalTalkExchanges } from '../services/local-peer-derivation';
import { aggregatePeerReputationStats, buildStatsDashboard, DEFAULT_STATS_PRIVACY_POLICY } from '../../shared/talk-stats';
import { tagPopularity } from '../../core/tag-stats';
import { currentTagGraph } from './graph-focus';
import { shownName } from './person-names';
import { renderStatisticsDashboard, type StatisticsTagRow } from './statistics-dashboard';
import { bindGraphPageBack, graphPageHtml } from './graph-pages';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

export type LocalStatisticsDeps = {
  apiBase: string;
  currentUserId: string;
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
  /** My Talks (`myTalks`): their titles name the rows. */
  myTalks?: () => Record<string, any>;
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
      .map(([node, stats]) => ({
        label: node.label, likes: stats.likes, passes: stats.passes,
        talkIds: node.talkIds.length ? node.talkIds : [node.key], passerIds: [...node.passers.keys()],
      }))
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
  // Only I see this, and a place leads to whom I met there: nothing to hide (UI-19).
  const dashboard = buildStatsDashboard({
    responsesByTalk,
    ...(deps.currentUserId && { viewerId: deps.currentUserId }),
    privacy: { ...DEFAULT_STATS_PRIVACY_POLICY, minCohortSize: 1 },
  });
  // Who answered: not for a survey, whose answers may stay anonymous to me (FR-SV-4).
  const named = [...responsesByTalk.values()].flat().filter((response) => response.talkType !== 'survey');
  dashboard.peers = aggregatePeerReputationStats(named, deps.currentUserId || undefined);
  const myTalks = deps.myTalks?.() ?? {};
  const titles = new Map<string, string>();
  const names = new Map<string, string>();
  const answered = new Set<string>();
  const rooms = new Map<string, string>();
  for (const exchange of exchanges) {
    const title = String(exchange.title || '').trim();
    if (title && !titles.has(exchange.talkId)) titles.set(exchange.talkId, title);
    const name = String(exchange.peerName || '').trim();
    if (name) names.set(exchange.peerId, name);
    if (exchange.direction === 'received') answered.add(exchange.talkId);
    const place = String(exchange.roomName || '').trim();
    if (place && exchange.roomId) rooms.set(place, exchange.roomId);
  }
  renderStatisticsDashboard({
    container: target,
    dashboard,
    text: deps.t,
    formatText: deps.tf,
    talkTitle: (talkId) => String(myTalks[talkId]?.title || '').trim() || titles.get(talkId) || talkId,
    personName: (peerId) => shownName(peerId, names.get(peerId) || peerId.slice(0, 10)),
    myAnswerCount: answered.size,
    myAnsweredTalkIds: [...answered],
    answeredTalkIds: [...responsesByTalk.keys()],
    placeRoomId: (place) => rooms.get(place),
    tags: localTagRows(),
  });
}

/** Talks AppBar ⋯ → 📊 Statistics: a page of its own (graph-pages.ts), left by its ‹. */
export function showStatisticsDialog(deps: LocalStatisticsDeps): void {
  document.getElementById('statistics-dialog')?.remove();
  const modal = document.createElement('div');
  modal.className = 'modal-overlay graph-page';
  modal.id = 'statistics-dialog';
  modal.dataset.testid = 'statistics-dialog';
  modal.innerHTML = graphPageHtml({
    titleHtml: `📊 ${escapeHtml(deps.t('statsLocalDashboard'))}`,
    backId: 'statistics-close-btn',
    backText: escapeHtml(deps.t('graphBack')),
    bodyId: 'statistics-content',
  });
  document.body.appendChild(modal);
  bindGraphPageBack(modal, 'statistics-close-btn');
  displayStatisticsDashboard(deps, modal.querySelector<HTMLElement>('#statistics-content'));
}
