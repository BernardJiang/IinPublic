import { buildAllLocalTalkResponses, readLocalTalkExchanges } from '../services/local-peer-derivation';
import { aggregatePeerReputationStats, buildStatsDashboard, DEFAULT_STATS_PRIVACY_POLICY, replyDetailKey, type TalkResultActivity } from '../../shared/talk-stats';
import { readExchangesForTalk } from '../services/exchange-view';
import { reconcileReplyDetails } from './survey-statistics-model';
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
  excludedResponders?: () => ReadonlySet<string>;
  readActivity?: (talkIds: string[], isOpen: () => boolean, show: (stats: Record<string, TalkResultActivity>) => void) => void;
};

export function displayContextualStatistics(elementId: string, prefix: string, deps: LocalStatisticsDeps): void {
  const element = document.getElementById(elementId);
  if (!element) return;
  try {
    const excluded = deps.excludedResponders?.();
    const exchanges = readLocalTalkExchanges().filter(({ peerId }) => !excluded?.has(peerId));
    const responsesByTalk = buildAllLocalTalkResponses(exchanges);
    const dashboard = buildStatsDashboard({
      responsesByTalk,
      ...(deps.currentUserId && { viewerId: deps.currentUserId }),
    });
    const totals = dashboard.totals || { talks: 0, responses: 0, matches: 0, ignores: 0, matchRate: 0 };
    const room = dashboard.chatrooms?.regions?.[0];
    const roomText = room
      ? deps.tf('contextualStatsRoom', { room: room.masked ? deps.t('contextualStatsHidden') : room.placeName || room.region })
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
function localTagRows(excluded?: ReadonlySet<string>): StatisticsTagRow[] {
  try {
    const graph = currentTagGraph();
    if (!graph) return [];
    return [...new Set(graph.tags.values())].map((node) => {
      const passerIds = [...node.passers.keys()].filter((id) => !excluded?.has(id));
      const likerIds = [...node.likers.keys()].filter((id) => !excluded?.has(id));
      return {
        label: node.label,
        likes: likerIds.length,
        passes: passerIds.length,
        likerIds,
        passerIds,
      };
    })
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
export function displayStatisticsDashboard(
  deps: LocalStatisticsDeps,
  container?: HTMLElement | null,
  activity?: Record<string, TalkResultActivity>,
): void {
  const target = container ?? document.getElementById('statistics-content');
  if (!target) return;
  const excluded = deps.excludedResponders?.();
  const exchanges = readLocalTalkExchanges().filter(({ peerId }) => !excluded?.has(peerId));
  const verified = Object.entries(activity ?? {}).filter(([, row]) => row.cohort !== undefined);
  const legacy = activity || !deps.readActivity ? exchanges.filter(({ talkId }) => activity?.[talkId]?.cohort === undefined) : [];
  const verifiedDetails = verified.flatMap(([talkId, stats]) =>
    [...reconcileReplyDetails(talkId, readExchangesForTalk(talkId).filter(({ peerId }) => !excluded?.has(peerId)), stats.cohort!).values()].flat());
  const counted = [...legacy, ...verifiedDetails];
  const knownResponders = verified.reduce((sum, [, row]) => sum + (row.knownResponders ?? 0), 0);
  const coverage = [
    deps.readActivity && !activity ? deps.t('talkResultsChecking') : '',
    knownResponders > 0 ? deps.tf('talkResultsMissingDetails', { count: verifiedDetails.length, total: knownResponders }) : '',
    deps.readActivity && legacy.some((r) => r.direction !== 'received')
      ? deps.t('talkResultsUnverified') : '',
  ].filter(Boolean).join(' · ');
  const responsesByTalk = buildAllLocalTalkResponses(counted);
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
    personName: (peerId) => shownName(peerId, names.get(peerId) || peerId.slice(0, 10)),
    myAnswerCount: answered.size,
    myAnsweredTalkIds: [...answered],
    answeredTalkIds: [...responsesByTalk.keys()],
    ...(activity ? { replyKeys: new Set([...responsesByTalk.values()].flatMap((rows) =>
      rows.map((row) => replyDetailKey(row.talkId, row.responderId, row.responseId, row.version)))) } : {}),
    coverage,
    tags: localTagRows(excluded),
  });
}

/** Talks AppBar ⋯ → 📊 Statistics: a page of its own (graph-pages.ts), left by its ‹. */
export function showStatisticsDialog(deps: LocalStatisticsDeps): () => void {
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
  const content = modal.querySelector<HTMLElement>('#statistics-content');
  displayStatisticsDashboard(deps, content);
  let generation = 0;
  const refresh = (): void => {
    if (!modal.isConnected || !deps.readActivity) return;
    const reading = ++generation;
    const ids = new Set(Object.entries(deps.myTalks?.() ?? {}).filter(([, row]) => row.role === 'created' || row.role === 'copied').map(([id]) => id));
    for (const row of readLocalTalkExchanges()) if (row.direction !== 'received') ids.add(row.talkId);
    const isCurrent = () => modal.isConnected && reading === generation;
    deps.readActivity([...ids], isCurrent, (activity) => {
      if (isCurrent()) displayStatisticsDashboard(deps, content, activity);
    });
  };
  refresh();
  return refresh;
}
