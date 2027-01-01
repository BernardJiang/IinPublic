import {
  aggregateByRegion,
  aggregateByTime,
  aggregateCrossQuestion,
  replyDetailKey,
  summarize,
  type StatsByRegion,
  type StatsByTime,
  type StatsSummary,
  type TalkResponse,
  type TalkResultActivity,
  type TalkStatsView,
  type TalkType,
} from '../../shared/talk-stats';
import {
  buildTalkResponsesFromExchanges,
  type LocalTalkExchange,
} from '../services/local-peer-derivation';
import { escapeHtml } from './ui-formatters';
import { bindGraphPageBack, graphPageHtml } from './graph-pages';
import { graphOpenAttrs, setReplyCohort } from './graph-open';
import type { ReplyScope } from './graph-focus';
import type { UiTranslationKey } from './ui-translations';
import { appBarIcon } from './app-bar-icons';
import { canShareIosTalk, shareIosTalk } from '../services/ios-app-ui';
import {
  buildSurveyFollowUpDraft,
  createSurveyQuestionLabel,
  formatKnownTalkActivity,
  questionsWithCounts,
  reconcileReplyDetails,
  renderStatisticsMetricCard,
  statisticsDayLabel,
  SURVEY_ANONYMITY_MIN_COUNT,
  toSurveyByDayCsv,
  toSurveyByRegionCsv,
  toSurveySummaryCsv,
  unansweredBranches,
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
  activity?: TalkStatsView | undefined;
  readActivity?: (isOpen: () => boolean, update: (activity: TalkResultActivity | undefined) => void) => void;
  allowLegacyEmptyCohort?: boolean;
  readExchanges?: () => LocalTalkExchange[];
  readRevision?: (versionId: string, show: (body: SurveyStatisticsEntry['fullTalk'] | null) => void) => void;
  hasUnreviewed?: (activity: TalkResultActivity) => boolean;
  review?: (activity: TalkResultActivity) => void;
  text: SurveyText;
  formatText: SurveyFormatText;
  downloadCsv: DownloadCsv;
  openFollowUp: (draft: SurveyFollowUpDraft) => void;
  /** What the Talk is, under its title: type, Broadcast, how long, how far. */
  facts?: (entry: SurveyStatisticsEntry) => string[];
  edit?: () => void;
};

export function updateTalkResultsActivity(
  element: HTMLElement,
  activity: TalkStatsView | undefined,
  text: SurveyText,
  formatText: SurveyFormatText,
): void {
  const label = formatKnownTalkActivity(activity, text, formatText);
  const detailCount = Number(element.dataset.replyDetailCount);
  const scope = label && detailCount !== activity?.knownResponders
    ? formatText('talkResultsAvailableDetails', { count: detailCount })
    : '';
  element.textContent = [label, scope].filter(Boolean).join(' · ');
  element.hidden = !label;
}

export type SurveyStatisticsDashboardOptions = {
  body: HTMLElement | null;
  summary: StatsSummary;
  byDay: StatsByTime;
  byRegion: StatsByRegion;
  questionLabel: (questionId: string) => string;
  title: string;
  /** The Talk as written, to show its questions and answers whether or not anyone chose them. */
  questions?: NonNullable<SurveyStatisticsEntry['fullTalk']>['questions'];
  allResponses?: TalkResponse[];
  verified?: boolean;
  /** Which version of the Talk was answered is known: only then can a branch be ruled out. */
  versionKnown?: boolean;
  text: SurveyText;
  formatText: SurveyFormatText;
  downloadCsv: DownloadCsv;
};

export function showSurveyStatisticsDialog(options: SurveyStatisticsDialogOptions): HTMLElement {
  const { talkId, entry, exchanges, text, formatText, downloadCsv, openFollowUp } = options;
  const title =
    String(entry?.title || text('surveyDefaultTitle')).trim() || text('surveyDefaultTitle');
  let questionLabel = createSurveyQuestionLabel(entry);
  const allResponses = buildTalkResponsesFromExchanges(talkId, exchanges);
  const talkType = (entry?.fullTalk?.type || entry?.type || allResponses[0]?.talkType || 'survey') as TalkType;
  // Every Talk type has results (tap the stats line on my row); only a Survey offers a follow-up.
  const isSurvey = talkType === 'survey';
  const modal = document.createElement('div');
  modal.className = 'modal-overlay graph-page';
  modal.dataset.testid = 'talk-results-dialog';
  // One page per Talk (UI-21): what I wrote, what came back, and Edit in the top bar. A tag has
  // nothing to edit: it is liked or passed.
  const canEdit = !!options.edit && talkType !== 'tag' && !!entry?.fullTalk && ['created', 'copied'].includes(String(entry.role));
  const shareLabel = escapeHtml(text('shareTalkLink'));
  const shareButton = entry?.role === 'created' && canShareIosTalk()
    ? `<button type="button" class="header-btn" id="share-talk-link-btn" aria-label="${shareLabel}">${appBarIcon('share')}</button>`
    : '';
  const editButton = canEdit ? `<button type="button" class="header-btn" id="talk-page-edit-btn" data-testid="talk-page-edit-btn" title="${text('editorEditTitle')}" aria-label="${text('editorEditTitle')}">✏️</button>` : '';
  modal.innerHTML = graphPageHtml({
    titleHtml: escapeHtml(title),
    subtitleHtml: escapeHtml((entry && options.facts?.(entry))?.filter(Boolean).join(' · ') || (isSurvey ? text('surveyAnalyticsTitle') : text('talksResults'))),
    barHtml: shareButton + editButton,
    backId: 'survey-stats-close-btn',
    backText: text('graphBack'),
    bodyId: 'survey-stats-body',
    ...(isSurvey ? { actionsHtml: `<button type="button" class="btn" id="survey-stats-followup-btn">${text('surveyCreateFollowUp')}</button>` } : {}),
  });
  document.body.appendChild(modal);
  const close = bindGraphPageBack(modal, 'survey-stats-close-btn');

  modal.querySelector('#talk-page-edit-btn')?.addEventListener('click', () => options.edit?.());

  let summary = summarize(talkId, talkType, allResponses);

  const followUpButton = modal.querySelector<HTMLButtonElement>('#survey-stats-followup-btn');
  if (followUpButton) {
    followUpButton.disabled = false;
    followUpButton.addEventListener('click', () => {
      close();
      openFollowUp(buildSurveyFollowUpDraft({ entry, summary, questionLabel, text, formatText }));
    });
  }

  const body = modal.querySelector<HTMLElement>('#survey-stats-body')!;
  const activity = document.createElement('p');
  activity.className = 'stats-note';
  activity.dataset.talkResultsActivity = talkId;
  activity.dataset.testid = 'talk-results-activity';
  const coverage = document.createElement('p');
  coverage.className = 'stats-note';
  coverage.setAttribute('role', 'status');
  const review = document.createElement('button');
  review.type = 'button';
  review.className = 'btn';
  review.textContent = text('talksReviewReplies');
  review.hidden = true;
  const revisionLabel = document.createElement('label');
  revisionLabel.textContent = text('talkResultsRevision');
  revisionLabel.hidden = true;
  const revision = document.createElement('select');
  revision.className = 'form-input';
  revision.dataset.testid = 'talk-results-revision';
  revisionLabel.append(' ', revision);
  const details = document.createElement('div');
  body.append(activity, coverage, review, revisionLabel, details);
  let current: TalkResultActivity | undefined;
  let grouped: Map<string, LocalTalkExchange[]> | undefined;
  const versionsRead = new Map<string, SurveyStatisticsEntry['fullTalk'] | null>();
  let rendered = '';
  const renderDetails = (): void => {
    const versionId = revision.value;
    const rows = grouped?.get(versionId) ?? (grouped ? [] : options.readExchanges?.() ?? exchanges);
    const isWrittenVersion = versionId === entry?.fullTalk?.graphVersionId;
    // Replies from before versions were kept name none: shown with the Talk as it is written now.
    const body = !grouped || !grouped.size || !versionId || isWrittenVersion ? entry?.fullTalk : versionsRead.get(versionId);
    const signature = JSON.stringify([versionId, grouped !== undefined, body, rows]);
    if (signature === rendered) return;
    rendered = signature;
    if (grouped && versionId && !isWrittenVersion && !versionsRead.has(versionId) && options.readRevision) {
      versionsRead.set(versionId, null);
      options.readRevision(versionId, (body) => {
        if (!activity.isConnected || !body || body.graphVersionId !== versionId) return;
        versionsRead.set(versionId, body);
        if (revision.value === versionId) renderDetails();
      });
    }
    questionLabel = createSurveyQuestionLabel(body ? { fullTalk: body } : undefined);
    const responses = buildTalkResponsesFromExchanges(talkId, rows);
    summary = summarize(talkId, talkType, responses);
    renderSurveyStatisticsDashboard({
      body: details,
      summary,
      byDay: aggregateByTime(talkId, responses, 'day'),
      byRegion: aggregateByRegion(talkId, responses),
      questionLabel,
      title,
      questions: body?.questions,
      allResponses: responses,
      verified: !!grouped,
      versionKnown: !!versionId,
      text,
      formatText,
      downloadCsv,
    });
  };
  const display = (next: TalkResultActivity | undefined): void => {
    if (next?.cohortPending) {
      coverage.textContent = text('talkResultsChecking');
      return;
    }
    current = next;
    grouped = next?.cohort && (!options.allowLegacyEmptyCohort || next.knownResponders)
      ? reconcileReplyDetails(talkId, options.readExchanges?.() ?? exchanges, next.cohort) : undefined;
    const covered = grouped ? [...grouped.values()].reduce((total, rows) => total + rows.length, 0) : allResponses.length;
    activity.dataset.replyDetailCount = String(covered);
    updateTalkResultsActivity(activity, next?.knownResponders === undefined ? options.activity : next, text, formatText);
    coverage.textContent = !grouped && options.readActivity && covered ? text('talkResultsUnverified') : '';
    const selected = revision.selectedIndex >= 0 ? revision.value : undefined;
    const versions = [...(grouped?.keys() ?? [])].sort((a, b) => b.localeCompare(a));
    const knownCount = versions.filter(Boolean).length;
    revision.replaceChildren(...versions.map((id, index) => new Option(
      id ? formatText('talkResultsRevisionNumber', { number: knownCount - index }) : text('talkResultsUnknownRevision'), id)));
    if (selected !== undefined && versions.includes(selected)) revision.value = selected;
    revisionLabel.hidden = versions.length < 2 && versions[0] !== '';
    review.hidden = !next?.cohort || !next.latestObservedAt || !options.hasUnreviewed?.(next);
    renderDetails();
  };
  revision.addEventListener('change', renderDetails);
  review.addEventListener('click', () => {
    if (!current || review.hidden) return;
    options.review?.(current);
    review.hidden = true;
  });
  if (options.readActivity) {
    coverage.textContent = text('talkResultsChecking');
    activity.hidden = true;
    options.readActivity(() => activity.isConnected, display);
  } else display(options.activity);
  if (shareButton) {
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    body.prepend(status);
    const button = modal.querySelector<HTMLButtonElement>('#share-talk-link-btn')!;
    button.addEventListener('click', () => {
      void shareIosTalk(talkId, button).catch(() => false).then((presented) => {
        status.textContent = presented ? '' : text('shareTalkUnavailable');
      });
    });
  }
  return activity;
}

export function renderSurveyStatisticsDashboard(options: SurveyStatisticsDashboardOptions): void {
  const {
    body,
    summary,
    byDay,
    byRegion,
    questionLabel,
    title,
    questions,
    allResponses = [],
    verified,
    versionKnown,
    text,
    formatText,
    downloadCsv,
  } = options;
  if (!body) return;
  const previousDays = Number(body.querySelector<HTMLSelectElement>('#survey-time-filter')?.value) || undefined;
  const previousMask = body.querySelector<HTMLInputElement>('#survey-anon-toggle')?.checked;
  const activeControlId = body.contains(document.activeElement) ? (document.activeElement as HTMLElement).id : '';
  const replyKeys = verified ? new Set(allResponses.map((row) => replyDetailKey(row.talkId, row.responderId, row.responseId, row.version))) : undefined;
  setReplyCohort(body, replyKeys);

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
    // A figure leads to the answers it counts; a survey's do not, they may stay anonymous (FR-SV-4).
    const leadsTo = (label: string, scope: ReplyScope, count = 1): string => (isSurvey || count === 0
      ? ''
      : ` ${graphOpenAttrs({ to: 'replies', label: [title, label].filter(Boolean).join(' · '), scope: { talkId: filteredSummary.talkId, ...(filterDays && { lastDays: filterDays }), ...scope } })}`);
    const minCount = isSurvey ? SURVEY_ANONYMITY_MIN_COUNT : 1;
    const cards = `
      <div class="stats-cards">
        ${renderStatisticsMetricCard(text('surveyResponses'), String(filteredSummary.total), leadsTo('', {}, filteredSummary.total))}
        ${isSurvey
          ? renderStatisticsMetricCard(text('surveyQuestions'), String(filteredSummary.byQuestion?.length || 0))
          : renderStatisticsMetricCard(text('statsCardMatches'), filteredSummary.matches > 0 ? `${filteredSummary.matches} · ${Math.round(matchRate)}%` : '0', leadsTo(text('statsCardMatches'), { outcome: 'match' }, filteredSummary.matches))}
        ${renderStatisticsMetricCard(text('surveyRegions'), String(filteredByRegion.series?.length || 0), filteredByRegion.series?.length ? 'data-places-below role="button" tabindex="0"' : '')}
        ${renderStatisticsMetricCard(text('surveyLatestDayBucket'), latestDay ? statisticsDayLabel(latestDay, text) : '—', latestDay ? leadsTo(statisticsDayLabel(latestDay, text), { day: latestDay }) : '')}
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
        ${isSurvey ? `<label>
          <input type="checkbox" id="survey-anon-toggle" ${maskSmallCounts ? 'checked' : ''}>
          <span>${formatText('surveyAnonymizeCohorts', { count: SURVEY_ANONYMITY_MIN_COUNT })}</span>
        </label>` : ''}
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
    const excludedBranches = verified && versionKnown && questions ? unansweredBranches(questions, responses, filteredSummary.talkType) : new Map<string, number>();
    const completionFor = (question: StatsSummary['byQuestion'][number]): number => {
      const denominator = filteredSummary.total - (excludedBranches.get(question.questionId) ?? 0);
      return denominator > 0 ? Math.round(question.total * 100 / denominator) : 0;
    };
    const completionFunnel =
      (filteredSummary.talkType === 'flow' || filteredSummary.talkType === 'route') && filteredSummary.byQuestion.length > 1
        ? `<div class="survey-completion-funnel"><div class="survey-chart-title">${text('surveyQuestionCompletion')}</div>${(
            filteredSummary.byQuestion || []
          )
            .map((question, index) => {
              const completion = completionFor(question);
              return `<div class="survey-funnel-step"><span>Q${index + 1}</span><div class="stats-bar-track"><i style="width:${completion}%"></i></div><b>${completion}%</b></div>`;
            })
            .join('')}</div>`
        : '';
    const written = new Map((questions ?? []).map((question) => [question?.id, question?.answers ?? []]));
    const shownQuestions = questionsWithCounts(questions, filteredSummary.byQuestion || []);
    if (shownQuestions.length === 0) {
      byQuestionParts.push(
        `<p style="color:var(--text-tertiary);font-size:0.92em;">${text('surveyNoQuestionBreakdown')}</p>`,
      );
    } else {
      for (const question of shownQuestions) {
        const hideQuestion = maskSmallCounts && question.total > 0 && question.total < SURVEY_ANONYMITY_MIN_COUNT;
        const answered = formatText(question.total === 1 ? 'surveyAnswersRecordedOne' : 'surveyAnswersRecorded', { count: question.total });
        const excluded = excludedBranches.get(question.questionId) ?? 0;
        const noAnswer = filteredSummary.total - question.total - excluded;
        const skipped = !hideQuestion && noAnswer > 0
          ? ` · ${formatText(filteredSummary.talkType === 'flow' || filteredSummary.talkType === 'route' ? 'surveyDidNotAnswer' : 'surveySkipped', { count: noAnswer })}` : '';
        const notReached = excluded ? ` · ${formatText('surveyBranchNotReached', { count: excluded })}` : '';
        const rows = hideQuestion
          ? `${(written.get(question.questionId) ?? []).map((answer) => `<div class="survey-answer-bar"><span>${escapeHtml(String(answer.text || ''))}</span></div>`).join('')}
             <div style="margin-top:8px;padding:10px;border-radius:8px;border:1px dashed var(--border-strong);background:var(--bg-subtle);color:var(--text-tertiary);">${formatText('surveyHiddenUntil', { count: SURVEY_ANONYMITY_MIN_COUNT })}</div>`
          : question.answers
              .map(
                (answer) => `
            <div class="survey-answer-bar"${leadsTo(answer.answerText || answer.answerId, { answers: [{ questionId: question.questionId, answerId: answer.answerId }] }, answer.count)}>
              <span>${escapeHtml(answer.answerText || answer.answerId)}</span>
              <strong>${answer.count} <em>· ${Math.round(answer.percentage)}%</em></strong>
              <i><b style="width:${answer.count === 0 ? 0 : Math.max(2, answer.percentage)}%"></b></i>
            </div>`,
              )
              .join('');
        byQuestionParts.push(`
          <div style="margin-top:16px;">
            <div style="font-weight:700;font-size:0.95em;color:var(--text-primary);margin-bottom:2px;">${escapeHtml(questionLabel(question.questionId))}</div>
            <div style="font-size:0.8em;color:var(--text-tertiary);">${answered}${skipped}${notReached}</div>
            ${rows}
          </div>`);
      }
    }

    const eligibleQuestions = (filteredSummary.byQuestion || []).filter(
      (question) => question.total >= minCount,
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
          (cell) => `<tr${cell.masked ? '' : leadsTo(`${cell.answerAText} + ${cell.answerBText}`, { answers: [{ questionId: questionA.questionId, answerId: cell.answerAId }, { questionId: questionB.questionId, answerId: cell.answerBId }] }, cell.count)}>
          <td style="padding:6px 8px;border-top:1px solid var(--border);">${cell.masked ? '—' : escapeHtml(cell.answerAText)}</td>
          <td style="padding:6px 8px;border-top:1px solid var(--border);">${cell.masked ? '—' : escapeHtml(cell.answerBText)}</td>
          <td style="padding:6px 8px;border-top:1px solid var(--border);text-align:right;background:rgba(124,58,237,${cell.masked ? 0 : Math.min(0.5, cell.percentage / 160)});">${cell.masked ? '—' : cell.count}</td>
          <td style="padding:6px 8px;border-top:1px solid var(--border);text-align:right;background:rgba(124,58,237,${cell.masked ? 0 : Math.min(0.5, cell.percentage / 160)});">${cell.masked ? '—' : `${cell.percentage}%`}</td>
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
      .map((item) => `<tr${leadsTo(statisticsDayLabel(item.bucket, text), { day: item.bucket })}><td>${escapeHtml(statisticsDayLabel(item.bucket, text))}</td><td>${item.count}</td></tr>`)
      .join('');
    const regionRows = (filteredByRegion.series || [])
      .map((item) => {
        const hidden = maskSmallCounts && item.count < SURVEY_ANONYMITY_MIN_COUNT;
        return `<tr${hidden ? '' : leadsTo(item.region || text('surveyUnknownRegion'), item.roomId ? { roomId: item.roomId } : { place: item.region || 'unknown' })}><td>${hidden ? text('surveyHiddenRegion') : escapeHtml(item.region || text('surveyUnknownRegion'))}</td><td>${hidden ? '—' : item.count}</td></tr>`;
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

    // Nobody answered yet: the page is the Talk as I wrote it, without empty figures.
    if (summary.total === 0 && shownQuestions.length > 0) {
      body.innerHTML = `${byQuestionParts.join('')}<p class="stats-note" data-testid="talk-page-no-answers">${text('surveyNoQuestionBreakdown')}</p>`;
      return;
    }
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
        <div data-places>${countTable('surveyResponsesByRegion', 'surveyRegion', regionRows, 'surveyNoRegionData')}</div>
      </div>
      ${isSurvey ? `<div style="margin-top:12px;padding:12px;border:1px dashed var(--border-strong);border-radius:8px;background:var(--bg-subtle);">
        <div style="font-weight:700;color:var(--text-primary);">${text('surveyFollowUpHandling')}</div>
        <p style="margin:8px 0 0;color:var(--text-tertiary);font-size:0.9em;">${escapeHtml(formatText('surveyFollowUpHelp', { title }))}</p>
        ${followUpHint}
      </div>` : ''}
      ${exportLine}
      <p class="stats-note">${text('surveyLocalData')}</p>`;

    // The places are listed further down this page.
    const placesCard = body.querySelector<HTMLElement>('[data-places-below]');
    const showPlaces = (): void => body.querySelector('[data-places]')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    placesCard?.addEventListener('click', showPlaces);
    placesCard?.addEventListener('keydown', (event) => { if (event.key === 'Enter') showPlaces(); });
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
        toSurveySummaryCsv(filteredSummary, questionLabel, maskSmallCounts),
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

  render(previousMask ?? (summary.talkType === 'survey' && summary.total < SURVEY_ANONYMITY_MIN_COUNT), previousDays);
  if (activeControlId) document.getElementById(activeControlId)?.focus({ preventScroll: true });
}
