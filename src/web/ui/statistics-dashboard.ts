import type { StatsDashboard } from '../../shared/talk-stats';
import { escapeHtml } from './ui-formatters';
import { renderStatisticsMetricCard, statisticsDayLabel } from './survey-statistics-model';
import { talkTypeWordHtml } from './talk-type-look';
import type { UiTranslationKey } from './ui-translations';

export type StatisticsDashboardText = (key: UiTranslationKey) => string;
export type StatisticsDashboardFormat = (key: UiTranslationKey, values: Record<string, string | number>) => string;

/** A tag I know of, counted from my own exchanges (OPEN-113 `tagPopularity`, no hub counts). */
export type StatisticsTagRow = { label: string; likes: number; passes: number };

export interface StatisticsDashboardOptions {
  container: HTMLElement;
  dashboard: StatsDashboard;
  text: StatisticsDashboardText;
  formatText: StatisticsDashboardFormat;
  /** A Talk's title (my Talk or the exchange's copy); the id only as a last resort. */
  talkTitle: (talkId: string) => string;
  /** A person's name as I know it. */
  personName: (peerId: string) => string;
  /** How many other people's Talks I have answered (my side of the exchanges). */
  myAnswerCount: number;
  tags: StatisticsTagRow[];
  /** Tap on a Talk row: that Talk's results. */
  onOpenTalk?: (talkId: string) => void;
}

const TYPE_WORDS = { tag: 'talkTypeTag', flow: 'talkTypeFlow', survey: 'talkTypeSurvey', route: 'talkTypeRoute' } as const;

/** Matches and their share in one cell ("5 · 100%"), so that a row fits a phone. */
const matchesCell = (matches: number, rate: number): string => `<td>${matches}${matches > 0 ? ` <small>· ${Math.round(rate)}%</small>` : ''}</td>`;

function section(title: string, headers: string[], rows: string, empty: string, extra = ''): string {
  const table = rows
    ? `<table class="stats-table">
        <thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
        <tbody>${rows}</tbody>
      </table>`
    : '';
  return `
    <div class="stats-section">
      <div class="stats-section-title">${escapeHtml(title)}</div>
      ${extra}${table || (extra ? '' : `<p class="stats-note">${escapeHtml(empty)}</p>`)}
    </div>`;
}

function sparkline(rows: Array<{ bucket: string; count: number }>): string {
  if (rows.length < 2) return '';
  const width = 280;
  const height = 56;
  const max = Math.max(...rows.map((row) => row.count), 1);
  const points = rows.map((row, index) => {
    const x = (index / (rows.length - 1)) * width;
    const y = height - 6 - ((row.count / max) * (height - 14));
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return `<div class="stats-sparkline"><svg viewBox="0 0 ${width} ${height}" role="img" aria-hidden="true"><polyline points="${points}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></polyline></svg></div>`;
}

/** One line per tag: its likes as a bar, and how many passed it when somebody did. */
function bars(rows: StatisticsTagRow[], formatText: StatisticsDashboardFormat): string {
  if (rows.length === 0) return '';
  const max = Math.max(...rows.map((row) => row.likes), 1);
  return `<div class="stats-bar-list">${rows.map((row) => {
    const width = Math.max(2, Math.round((row.likes / max) * 100));
    const passes = row.passes > 0 ? ` <small>${escapeHtml(formatText('statsTagPasses', { count: row.passes }))}</small>` : '';
    return `<div class="stats-bar-row"><span title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span><div class="stats-bar-track"><i style="width:${width}%"></i></div><b>♡ ${row.likes}${passes}</b></div>`;
  }).join('')}</div>`;
}

/**
 * The cross-Talk statistics (Talks AppBar ⋯ → 📊 Statistics): what this device has seen of the
 * answers to my Talks, by Talk, person, place, day and tag. Rows name Talks and people, never ids;
 * a Talk row opens that Talk's results. No buttons inside: the dialog's own Close is the only one.
 */
export function renderStatisticsDashboard(options: StatisticsDashboardOptions): void {
  const { container, dashboard, text, formatText, talkTitle, personName, myAnswerCount, tags, onOpenTalk } = options;
  const totals = dashboard.totals || { talks: 0, responses: 0, matches: 0, ignores: 0, matchRate: 0 };
  const empty = text('statsNoData');

  const talkRows = (dashboard.topTalks || []).slice(0, 20).map((row) => `
      <tr class="stats-talk-row" data-talk-id="${escapeHtml(row.talkId)}" data-testid="stats-talk-row" role="button" tabindex="0"><td title="${escapeHtml(talkTitle(row.talkId))}">${escapeHtml(talkTitle(row.talkId))}</td><td>${row.responses}</td>${matchesCell(row.matches, row.matchRate)}</tr>`).join('');
  const typeRows = (dashboard.byTalkType || []).map((row) => {
    const type = (Object.keys(TYPE_WORDS) as Array<keyof typeof TYPE_WORDS>).find((known) => known === row.talkType) ?? 'flow';
    return `
      <tr><td>${talkTypeWordHtml(type, text(TYPE_WORDS[type]))}</td><td>${row.responses}</td>${matchesCell(row.matches, row.matchRate)}</tr>`;
  }).join('');
  const peerRows = (dashboard.peers?.peers || []).slice(0, 10).map((row) => `
      <tr><td title="${escapeHtml(personName(row.peerId))}">${escapeHtml(personName(row.peerId))}</td><td>${row.responses}</td>${matchesCell(row.matches, row.matchRate)}</tr>`).join('');
  const minCohort = dashboard.privacy?.minCohortSize ?? 3;
  const placeRows = (dashboard.chatrooms?.regions || []).slice(0, 8).map((row) => (row.masked
    ? `
      <tr><td>${escapeHtml(formatText('statsHiddenPlace', { count: minCohort }))}</td><td>—</td><td>—</td></tr>`
    : `
      <tr><td title="${escapeHtml(row.region)}">${escapeHtml(row.region)}</td><td>${row.count}</td>${matchesCell(row.matchCount, row.matchRate)}</tr>`)).join('');
  const days = (dashboard.timeSeries?.day || []).slice(-14);
  const dayRows = days.slice().reverse().map((item) => `
      <tr><td>${escapeHtml(statisticsDayLabel(item.bucket, text))}</td><td>${item.count}</td></tr>`).join('');
  const answersAndMatches = [text('statsColAnswers'), text('statsColMatches')];

  container.innerHTML = `
    <div class="stats-dashboard" data-testid="stats-dashboard">
      <p class="stats-note">${escapeHtml(text('statsLocalNote'))}</p>
      <div class="stats-cards">
        ${renderStatisticsMetricCard(text('statsCardTalks'), String(totals.talks))}
        ${renderStatisticsMetricCard(text('statsCardAnswers'), String(totals.responses))}
        ${renderStatisticsMetricCard(text('statsCardMatches'), totals.matches > 0 ? `${totals.matches} · ${Math.round(totals.matchRate)}%` : '0')}
        ${renderStatisticsMetricCard(text('statsCardMyAnswers'), String(myAnswerCount))}
      </div>
      <div class="stats-sections">
        ${section(text('statsTopTalksHeader'), [text('statsColTalk'), ...answersAndMatches], talkRows, text('statsLocalEmpty'),
          talkRows ? `<p class="stats-note">${escapeHtml(text('statsTapTalkHint'))}</p>` : '')}
        ${section(text('statsPeerHeader'), [text('statsColPerson'), ...answersAndMatches], peerRows, empty)}
        ${section(text('statsTimeTrendHeader'), [text('statsColDay'), text('statsColAnswers')], dayRows, empty, sparkline(days))}
        ${section(text('statsBroadcastTagsHeader'), [], '', empty, bars(tags.slice(0, 8), formatText))}
        ${section(text('statsByTypeHeader'), [text('statsColType'), ...answersAndMatches], typeRows, empty)}
        ${section(text('statsChatroomHeader'), [text('statsColPlace'), ...answersAndMatches], placeRows, empty)}
      </div>
    </div>`;

  if (onOpenTalk) {
    container.querySelectorAll<HTMLElement>('.stats-talk-row').forEach((row) => {
      const open = (): void => { const id = row.dataset.talkId; if (id) onOpenTalk(id); };
      row.addEventListener('click', open);
      row.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
    });
  }
}
