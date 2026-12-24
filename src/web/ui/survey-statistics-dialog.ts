import {
  aggregateByRegion,
  aggregateByTime,
  aggregateCrossQuestion,
  summarize,
  type StatsByRegion,
  type StatsByTime,
  type StatsSummary,
  type TalkResponse,
  type TalkType,
} from '../../shared/talk-stats';
import {
  buildTalkResponsesFromExchanges,
  type LocalTalkExchange,
} from '../services/local-peer-derivation';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';
import {
  buildSurveyFollowUpDraft,
  createSurveyQuestionLabel,
  renderStatisticsMetricCard,
  statisticsDayLabel,
  SURVEY_ANONYMITY_MIN_COUNT,
  toSurveyByDayCsv,
  toSurveyByRegionCsv,
  toSurveySummaryCsv,
  type SurveyFollowUpDraft,
  type SurveyFormatText,
  type SurveyStatisticsEntry,
  type SurveyText,
} from './survey-statistics-model';

type DownloadCsv = (filename: string, csvBody: string) => void;

export type SurveyStatisticsDialogOptions = {
  talkId: string;
  entry: SurveyStatisticsEntry | undefined;
  exchanges: LocalTalkExchange[];
  text: SurveyText;
  formatText: SurveyFormatText;
  downloadCsv: DownloadCsv;
  openFollowUp: (draft: SurveyFollowUpDraft) => void;
};

export type SurveyStatisticsDashboardOptions = {
  body: HTMLElement | null;
  summary: StatsSummary;
  byDay: StatsByTime;
  byRegion: StatsByRegion;
  questionLabel: (questionId: string) => string;
  title: string;
  allResponses?: TalkResponse[];
  text: SurveyText;
  formatText: SurveyFormatText;
  downloadCsv: DownloadCsv;
};

export function showSurveyStatisticsDialog(options: SurveyStatisticsDialogOptions): void {
  const { talkId, entry, exchanges, text, formatText, downloadCsv, openFollowUp } = options;
  const title =
    String(entry?.title || text('surveyDefaultTitle')).trim() || text('surveyDefaultTitle');
  const questionLabel = createSurveyQuestionLabel(entry);
  const allResponses = buildTalkResponsesFromExchanges(talkId, exchanges);
  const talkType = (entry?.fullTalk?.type || entry?.type || allResponses[0]?.talkType || 'survey') as TalkType;
  // Every Talk type has results (tap the stats line on my row); only a Survey offers a follow-up.
  const isSurvey = talkType === 'survey';
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.dataset.testid = 'talk-results-dialog';
  modal.innerHTML = `
    <div class="modal-content size-l modal-fullscreen" style="max-width:860px;">
      <div class="modal-header">
        <h2 class="modal-title">📊 ${isSurvey ? text('surveyAnalyticsTitle') : text('talksResults')}</h2>
        <p style="margin:0;color:var(--text-tertiary);font-size:0.92em;">${escapeHtml(title)}</p>
      </div>
      <div id="survey-stats-body" style="padding:8px 0 16px;min-height:120px;">
        <p style="text-align:center;color:var(--text-tertiary);">${text('surveyLoading')}</p>
      </div>
      <div class="modal-actions">
        ${isSurvey ? `<button type="button" class="btn" id="survey-stats-followup-btn">${text('surveyCreateFollowUp')}</button>` : ''}
        <button type="button" class="btn" id="survey-stats-close-btn">${text('surveyClose')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const close = (): void => {
    if (document.body.contains(modal)) document.body.removeChild(modal);
  };
  modal.querySelector('#survey-stats-close-btn')?.addEventListener('click', close);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });

  const summary = summarize(talkId, talkType, allResponses);
  const byDay = aggregateByTime(talkId, allResponses, 'day');
  const byRegion = aggregateByRegion(talkId, allResponses);

  const followUpButton = modal.querySelector<HTMLButtonElement>('#survey-stats-followup-btn');
  if (followUpButton) {
    followUpButton.disabled = false;
    followUpButton.addEventListener('click', () => {
      close();
      openFollowUp(buildSurveyFollowUpDraft({ entry, summary, questionLabel, text, formatText }));
    });
  }

  renderSurveyStatisticsDashboard({
    body: modal.querySelector<HTMLElement>('#survey-stats-body'),
    summary,
    byDay,
    byRegion,
    questionLabel,
    title,
    allResponses,
    text,
    formatText,
    downloadCsv,
  });
}

export function renderSurveyStatisticsDashboard(options: SurveyStatisticsDashboardOptions): void {
  const {
    body,
    summary,
    byDay,
    byRegion,
    questionLabel,
    title,
    allResponses = [],
    text,
    formatText,
    downloadCsv,
  } = options;
  if (!body) return;

  const render = (maskSmallCounts: boolean, filterDays?: number): void => {
    const responses = filterDays
      ? allResponses.filter(
          (response) => response.createdAt >= Date.now() - filterDays * 86_400_000,
        )
      : allResponses;
    const wasFiltered = responses.length !== allResponses.length;
    const filteredSummary = wasFiltered
      ? summarize(summary.talkId, summary.talkType, responses)
      : summary;
    const filteredByDay = wasFiltered ? aggregateByTime(summary.talkId, responses, 'day') : byDay;
    const filteredByRegion = wasFiltered ? aggregateByRegion(summary.talkId, responses) : byRegion;
    const matchRate =
      filteredSummary.total > 0
        ? +((filteredSummary.matches * 100) / filteredSummary.total).toFixed(1)
        : 0;
    const latestDay = filteredByDay.series?.[filteredByDay.series.length - 1]?.bucket;
    const isSurvey = filteredSummary.talkType === 'survey';
    const cards = `
      <div class="stats-cards">
        ${renderStatisticsMetricCard(text('surveyResponses'), String(filteredSummary.total))}
        ${isSurvey
          ? renderStatisticsMetricCard(text('surveyQuestions'), String(filteredSummary.byQuestion?.length || 0))
          : renderStatisticsMetricCard(text('statsCardMatches'), filteredSummary.matches > 0 ? `${filteredSummary.matches} · ${Math.round(matchRate)}%` : '0')}
        ${renderStatisticsMetricCard(text('surveyRegions'), String(filteredByRegion.series?.length || 0))}
        ${renderStatisticsMetricCard(text('surveyLatestDayBucket'), latestDay ? statisticsDayLabel(latestDay, text) : '—')}
      </div>`;
    const filterOptions = [
      { value: '', label: text('surveyFilterAll') },
      { value: '7', label: text('surveyFilterDays7') },
      { value: '30', label: text('surveyFilterDays30') },
      { value: '90', label: text('surveyFilterDays90') },
    ];
    // What is shown, above the figures; the files, below them.
    const optionsLine = `<div class="stats-options">
        <label><span>${text('surveyFilterLabel')}</span>
          <select id="survey-time-filter" class="form-input">
            ${filterOptions.map((option) => `<option value="${option.value}" ${filterDays?.toString() === option.value || (!filterDays && option.value === '') ? 'selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}
          </select>
        </label>
        <label>
          <input type="checkbox" id="survey-anon-toggle" ${maskSmallCounts ? 'checked' : ''}>
          <span>${formatText('surveyAnonymizeCohorts', { count: SURVEY_ANONYMITY_MIN_COUNT })}</span>
        </label>
      </div>`;
    const exportLine = `<div class="stats-section">
        <div class="stats-section-title">${text('surveyExportTitle')}</div>
        <div class="stats-export">
          <button type="button" class="btn" id="survey-export-summary-btn">${text('surveyExportSummary')}</button>
          <button type="button" class="btn" id="survey-export-day-btn">${text('surveyExportDay')}</button>
          <button type="button" class="btn" id="survey-export-region-btn">${text('surveyExportRegion')}</button>
        </div>
      </div>`;

    const byQuestionParts: string[] = [];
    const completionFunnel =
      (filteredSummary.talkType === 'flow' || filteredSummary.talkType === 'route') && filteredSummary.byQuestion.length > 1
        ? `<div class="survey-completion-funnel"><div class="survey-chart-title">${text('surveyQuestionCompletion')}</div>${(
            filteredSummary.byQuestion || []
          )
            .map((question, index) => {
              const width = Math.max(2, Math.round(question.completionRate));
              return `<div class="survey-funnel-step"><span>Q${index + 1}</span><div class="stats-bar-track"><i style="width:${width}%"></i></div><b>${Math.round(question.completionRate)}%</b></div>`;
            })
            .join('')}</div>`
        : '';
    if (!filteredSummary.byQuestion || filteredSummary.byQuestion.length === 0) {
      byQuestionParts.push(
        `<p style="color:var(--text-tertiary);font-size:0.92em;">${text('surveyNoQuestionBreakdown')}</p>`,
      );
    } else {
      for (const question of filteredSummary.byQuestion) {
        const hideQuestion = maskSmallCounts && question.total < SURVEY_ANONYMITY_MIN_COUNT;
        const answered = formatText(question.total === 1 ? 'surveyAnswersRecordedOne' : 'surveyAnswersRecorded', { count: question.total });
        const skipped = !hideQuestion && question.skipCount > 0 ? ` · ${formatText('surveySkipped', { count: question.skipCount })}` : '';
        const rows = hideQuestion
          ? `<div style="margin-top:8px;padding:10px;border-radius:8px;border:1px dashed var(--border-strong);background:var(--bg-subtle);color:var(--text-tertiary);">${formatText('surveyHiddenUntil', { count: SURVEY_ANONYMITY_MIN_COUNT })}</div>`
          : question.answers
              .map(
                (answer) => `
            <div class="survey-answer-bar">
              <span>${escapeHtml(answer.answerText || answer.answerId)}</span>
              <strong>${answer.count} <em>· ${Math.round(answer.percentage)}%</em></strong>
              <i><b style="width:${Math.max(2, answer.percentage)}%"></b></i>
            </div>`,
              )
              .join('');
        byQuestionParts.push(`
          <div style="margin-top:16px;">
            <div style="font-weight:700;font-size:0.95em;color:var(--text-primary);margin-bottom:2px;">${escapeHtml(questionLabel(question.questionId))}</div>
            <div style="font-size:0.8em;color:var(--text-tertiary);">${answered}${skipped}</div>
            ${rows}
          </div>`);
      }
    }

    const eligibleQuestions = (filteredSummary.byQuestion || []).filter(
      (question) => question.total >= SURVEY_ANONYMITY_MIN_COUNT,
    );
    let crossQuestionSection = '';
    if (eligibleQuestions.length >= 2) {
      const questionA = eligibleQuestions[0]!;
      const questionB = eligibleQuestions[1]!;
      const cross = aggregateCrossQuestion(
        filteredSummary.talkId,
        responses,
        questionA.questionId,
        questionB.questionId,
        maskSmallCounts ? SURVEY_ANONYMITY_MIN_COUNT : 1,
      );
      const crossRows = cross.cells
        .map(
          (cell) => `<tr>
          <td style="padding:6px 8px;border-top:1px solid var(--border);">${cell.masked ? '—' : escapeHtml(cell.answerAText)}</td>
          <td style="padding:6px 8px;border-top:1px solid var(--border);">${cell.masked ? '—' : escapeHtml(cell.answerBText)}</td>
          <td style="padding:6px 8px;border-top:1px solid var(--border);text-align:right;background:rgba(15,118,110,${cell.masked ? 0 : Math.min(0.5, cell.percentage / 160)});">${cell.masked ? '—' : cell.count}</td>
          <td style="padding:6px 8px;border-top:1px solid var(--border);text-align:right;background:rgba(15,118,110,${cell.masked ? 0 : Math.min(0.5, cell.percentage / 160)});">${cell.masked ? '—' : `${cell.percentage}%`}</td>
        </tr>`,
        )
        .join('');
      crossQuestionSection = `
        <div style="margin-top:12px;padding:12px;border:1px solid var(--border);border-radius:8px;">
          <div style="font-weight:700;color:var(--text-primary);margin-bottom:4px;">${text('surveyCrossQuestion')}</div>
          <div style="font-size:0.82em;color:var(--text-tertiary);margin-bottom:8px;">${escapeHtml(questionLabel(questionA.questionId))} × ${escapeHtml(questionLabel(questionB.questionId))}</div>
          <table class="survey-heatmap">
            <thead><tr>
              <th style="text-align:left;padding:6px 8px;">${escapeHtml(questionLabel(questionA.questionId).slice(0, 20))}</th>
              <th style="text-align:left;padding:6px 8px;">${escapeHtml(questionLabel(questionB.questionId).slice(0, 20))}</th>
              <th style="text-align:right;padding:6px 8px;">${text('surveyCount')}</th>
              <th style="text-align:right;padding:6px 8px;">%</th>
            </tr></thead>
            <tbody>${crossRows || `<tr><td colspan="4" style="padding:8px;color:var(--text-tertiary);">${text('surveyNoResponses')}</td></tr>`}</tbody>
          </table>
        </div>`;
    } else if ((filteredSummary.byQuestion || []).length >= 2) {
      crossQuestionSection = `
        <div style="margin-top:12px;padding:10px;border:1px dashed var(--border-strong);border-radius:8px;background:var(--bg-subtle);font-size:0.88em;color:var(--text-tertiary);">
          ${formatText('surveyCrossQuestionEmpty', { count: SURVEY_ANONYMITY_MIN_COUNT })}
        </div>`;
    }

    const dayRows = (filteredByDay.series || [])
      .map((item) => `<tr><td>${escapeHtml(statisticsDayLabel(item.bucket, text))}</td><td>${item.count}</td></tr>`)
      .join('');
    const regionRows = (filteredByRegion.series || [])
      .map((item) => {
        const hidden = maskSmallCounts && item.count < SURVEY_ANONYMITY_MIN_COUNT;
        return `<tr><td>${hidden ? text('surveyHiddenRegion') : escapeHtml(item.region || text('surveyUnknownRegion'))}</td><td>${hidden ? '—' : item.count}</td></tr>`;
      })
      .join('');
    const countTable = (heading: UiTranslationKey, column: UiTranslationKey, rows: string, empty: UiTranslationKey): string => `
        <div class="stats-section">
          <div class="stats-section-title">${text(heading)}</div>
          ${rows
            ? `<table class="stats-table"><thead><tr><th>${text(column)}</th><th>${text('surveyCount')}</th></tr></thead><tbody>${rows}</tbody></table>`
            : `<p class="stats-note">${text(empty)}</p>`}
        </div>`;
    const followUpCandidates = (filteredSummary.byQuestion || []).filter(
      (question) =>
        question.total > 0 &&
        question.total <
          Math.max(SURVEY_ANONYMITY_MIN_COUNT, Math.ceil(filteredSummary.total * 0.6)),
    );
    const followUpHint =
      followUpCandidates.length === 0
        ? `<p style="margin:8px 0 0;color:var(--text-tertiary);font-size:0.9em;">${text('surveyNoFollowUpGaps')}</p>`
        : `<p style="margin:8px 0 0;color:var(--text-primary);font-size:0.9em;">${escapeHtml(
            formatText('surveyFollowUpCandidates', {
              questions: followUpCandidates
                .map((question) => questionLabel(question.questionId))
                .join(', '),
            }),
          )}</p>`;

    body.innerHTML = `
      ${cards}
      ${optionsLine}
      <div class="stats-section">
        <div class="stats-section-title">${text('surveyQuestionDistribution')}</div>
        ${completionFunnel}
        ${byQuestionParts.join('')}
      </div>
      ${crossQuestionSection}
      <div class="stats-sections">
        ${countTable('surveyResponsesByDay', 'surveyBucket', dayRows, 'surveyNoResponses')}
        ${countTable('surveyResponsesByRegion', 'surveyRegion', regionRows, 'surveyNoRegionData')}
      </div>
      ${isSurvey ? `<div style="margin-top:12px;padding:12px;border:1px dashed var(--border-strong);border-radius:8px;background:var(--bg-subtle);">
        <div style="font-weight:700;color:var(--text-primary);">${text('surveyFollowUpHandling')}</div>
        <p style="margin:8px 0 0;color:var(--text-tertiary);font-size:0.9em;">${escapeHtml(formatText('surveyFollowUpHelp', { title }))}</p>
        ${followUpHint}
      </div>` : ''}
      ${exportLine}
      <p class="stats-note">${text('surveyLocalData')}</p>`;

    body.querySelector('#survey-anon-toggle')?.addEventListener('change', (event) => {
      const checked = Boolean((event.target as HTMLInputElement | null)?.checked);
      render(checked, filterDays);
    });
    body.querySelector('#survey-time-filter')?.addEventListener('change', (event) => {
      const value = (event.target as HTMLSelectElement | null)?.value || '';
      render(maskSmallCounts, value ? parseInt(value, 10) : undefined);
    });
    body.querySelector('#survey-export-summary-btn')?.addEventListener('click', () => {
      downloadCsv(
        `survey-summary-${filteredSummary.talkId}.csv`,
        toSurveySummaryCsv(filteredSummary, questionLabel),
      );
    });
    body.querySelector('#survey-export-day-btn')?.addEventListener('click', () => {
      downloadCsv(`survey-by-day-${filteredSummary.talkId}.csv`, toSurveyByDayCsv(filteredByDay));
    });
    body.querySelector('#survey-export-region-btn')?.addEventListener('click', () => {
      downloadCsv(
        `survey-by-region-${filteredSummary.talkId}.csv`,
        toSurveyByRegionCsv(filteredByRegion, maskSmallCounts),
      );
    });
  };

  render(summary.total < SURVEY_ANONYMITY_MIN_COUNT);
}
