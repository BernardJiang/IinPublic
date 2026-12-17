import type { StatsDashboard } from '../../shared/talk-stats';
import { escapeHtml } from './ui-formatters';
import { renderStatisticsMetricCard } from './survey-statistics-model';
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

const CELL = 'padding:6px 8px;border-top:1px solid var(--border);';
const NUM = `${CELL}text-align:right;white-space:nowrap;`;

function section(title: string, headers: string[], rows: string, empty: string, extra = ''): string {
  return `
    <div class="stats-section" style="padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--surface);overflow:auto;">
      <div style="font-weight:700;color:var(--text-primary);margin-bottom:8px;">${escapeHtml(title)}</div>
      ${extra}
      <table style="width:100%;border-collapse:collapse;font-size:0.88em;">
        <thead><tr>${headers.map((header, index) => `<th style="text-align:${index === 0 ? 'left' : 'right'};padding:6px 8px;">${escapeHtml(header)}</th>`).join('')}</tr></thead>
        <tbody>${rows || `<tr><td colspan="${headers.length}" style="padding:8px;color:var(--text-tertiary);">${escapeHtml(empty)}</td></tr>`}</tbody>
      </table>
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

function bars(rows: StatisticsTagRow[]): string {
  if (rows.length === 0) return '';
  const max = Math.max(...rows.map((row) => row.likes), 1);
  return `<div class="stats-bar-list">${rows.map((row) => {
    const width = Math.max(2, Math.round((row.likes / max) * 100));
    return `<div class="stats-bar-row"><span title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span><div class="stats-bar-track"><i style="width:${width}%"></i></div><b>${row.likes}</b></div>`;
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
      <tr class="stats-talk-row" data-talk-id="${escapeHtml(row.talkId)}" data-testid="stats-talk-row" role="button" tabindex="0" style="cursor:pointer;">
        <td style="${CELL}max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--accent-text);">${escapeHtml(talkTitle(row.talkId))}</td>
        <td style="${NUM}">${row.responses}</td>
        <td style="${NUM}">${row.matches}</td>
        <td style="${NUM}">${row.matchRate}%</td>
      </tr>`).join('');
  const typeRows = (dashboard.byTalkType || []).map((row) => `
      <tr><td style="${CELL}">${escapeHtml(row.talkType)}</td><td style="${NUM}">${row.responses}</td><td style="${NUM}">${row.matches}</td><td style="${NUM}">${row.matchRate}%</td></tr>`).join('');
  const peerRows = (dashboard.peers?.peers || []).slice(0, 10).map((row) => `
      <tr><td style="${CELL}max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(personName(row.peerId))}</td><td style="${NUM}">${row.responses}</td><td style="${NUM}">${row.matches}</td><td style="${NUM}">${row.ignores}</td></tr>`).join('');
  const minCohort = dashboard.privacy?.minCohortSize ?? 3;
  const placeRows = (dashboard.chatrooms?.regions || []).slice(0, 8).map((row) => `
      <tr><td style="${CELL}">${row.masked ? escapeHtml(formatText('statsHiddenPlace', { count: minCohort })) : escapeHtml(row.region)}</td><td style="${NUM}">${row.masked ? '—' : row.count}</td><td style="${NUM}">${row.masked ? '—' : `${row.matchRate}%`}</td></tr>`).join('');
  const topTags = tags.slice(0, 8);
  const tagRows = topTags.map((row) => `
      <tr><td style="${CELL}">${escapeHtml(row.label)}</td><td style="${NUM}">${row.likes}</td><td style="${NUM}">${row.passes}</td></tr>`).join('');
  const days = (dashboard.timeSeries?.day || []).slice(-14);
  const dayRows = days.slice().reverse().map((item) => `
      <tr><td style="${CELL}">${escapeHtml(item.bucket)}</td><td style="${NUM}">${item.count}</td></tr>`).join('');

  container.innerHTML = `
    <div class="stats-dashboard" data-testid="stats-dashboard" style="padding:4px 0 8px;">
      <p style="margin:0 0 12px;color:var(--text-tertiary);font-size:0.88em;">${escapeHtml(text('statsLocalNote'))}</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-bottom:14px;">
        ${renderStatisticsMetricCard(text('statsCardTalks'), String(totals.talks))}
        ${renderStatisticsMetricCard(text('statsCardAnswers'), String(totals.responses))}
        ${renderStatisticsMetricCard(text('statsCardMatches'), String(totals.matches))}
        ${renderStatisticsMetricCard(text('statsCardMatchRate'), `${totals.matchRate}%`)}
        ${renderStatisticsMetricCard(text('statsCardMyAnswers'), String(myAnswerCount))}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">
        ${section(text('statsTopTalksHeader'), [text('statsColTalk'), text('statsColAnswers'), text('statsColMatches'), text('statsColRate')], talkRows, text('statsLocalEmpty'),
          talkRows ? `<div style="font-size:0.8em;color:var(--text-tertiary);margin-bottom:6px;">${escapeHtml(text('statsTapTalkHint'))}</div>` : '')}
        ${section(text('statsPeerHeader'), [text('statsColPerson'), text('statsColAnswers'), text('statsColMatches'), text('statsColPasses')], peerRows, empty)}
        ${section(text('statsTimeTrendHeader'), [text('statsColDay'), text('statsColAnswers')], dayRows, empty, sparkline(days))}
        ${section(text('statsBroadcastTagsHeader'), [text('statsColTag'), text('statsColLikes'), text('statsColPasses')], tagRows, empty, bars(topTags))}
        ${section(text('statsByTypeHeader'), [text('statsColType'), text('statsColAnswers'), text('statsColMatches'), text('statsColRate')], typeRows, empty)}
        ${section(text('statsChatroomHeader'), [text('statsColPlace'), text('statsColAnswers'), text('statsColRate')], placeRows, empty)}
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
