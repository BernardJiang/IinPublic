import type { StatsByRegion, StatsByTime, StatsSummary, TalkResponse, TalkResultActivity, TalkStatsView } from '../../shared/talk-stats';
import { unnumberedResponseId, type ExchangeRecord } from '../../core/exchanges';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

export const SURVEY_ANONYMITY_MIN_COUNT = 3;

/** Join the reply currently indexed for each respondent to precisely that saved reply. */
export function reconcileReplyDetails(
  talkId: string,
  exchanges: ExchangeRecord[],
  cohort: NonNullable<TalkResultActivity['cohort']>,
): Map<string, ExchangeRecord[]> {
  const byRevision = new Map<string, ExchangeRecord[]>();
  for (const row of exchanges) {
    if (row.talkId !== talkId || row.direction === 'received' || !Object.hasOwn(cohort, row.peerId)) continue;
    const record = cohort[row.peerId]!;
    if ((row.responseId || unnumberedResponseId(talkId, row.peerId)) !== record.responseId || (row.version ?? 1) !== record.version) continue;
    const revision = record.talkVersionId ?? '';
    if (row.talkVersionId && record.talkVersionId && row.talkVersionId !== record.talkVersionId) continue;
    if (!byRevision.has(revision)) byRevision.set(revision, []);
    byRevision.get(revision)!.push({ ...row, responseId: record.responseId, version: record.version });
  }
  return byRevision;
}

export type SurveyText = (key: UiTranslationKey) => string;
export type SurveyFormatText = (
  key: UiTranslationKey,
  values: Record<string, string | number>,
) => string;

export function formatKnownTalkActivity(
  stats: TalkStatsView | undefined,
  text: SurveyText,
  format: SurveyFormatText,
): string {
  if (stats?.knownResponders === undefined) return '';
  const count = format('talksKnownResponders', { count: stats.knownResponders });
  if (stats.latestObservedAt) {
    const key = stats.unknownReceiptCount ? 'talksLatestKnownReceivedPartial' : 'talksLatestKnownReceived';
    return [count, format(key, { date: new Date(stats.latestObservedAt).toLocaleString() })].join(' · ');
  }
  return stats.knownResponders > 0 ? [count, text('talksLatestReceivedUnknown')].join(' · ') : count;
}

export function formatTalkOfferCoverage(activity: TalkResultActivity | undefined, format: SurveyFormatText): string {
  if (!activity?.offerCoverage?.offered) return '';
  const delivery = activity.offerCoverage;
  const confirmed = new Set(delivery.confirmed);
  const coverage = format('talkResultsAcknowledgedOffers', { confirmed: confirmed.size, offered: delivery.offered });
  const cohort = Object.entries(activity.cohort ?? {});
  if (delivery.next || activity.cohortPending || confirmed.size !== delivery.offered || cohort.length !== activity.knownResponders
    || cohort.some(([, record]) => !record.talkVersionId)) return coverage;
  const responders = cohort.filter(([, record]) => record.talkVersionId === delivery.versionId);
  if (responders.some(([peer]) => !confirmed.has(peer))) return coverage;
  return coverage + ' · ' + format('talkResultsReachedReplyRate', {
    answered: responders.length, rate: Math.round(100 * responders.length / confirmed.size),
  });
}

type SurveyAnswerSource = {
  id?: string;
  text?: string;
  nextQuestionId?: string;
  isTerminal?: boolean;
};

type SurveyQuestionSource = {
  id?: string;
  text?: string;
  answers?: SurveyAnswerSource[];
  contextPath?: Array<{ questionId: string; answerId: string }>;
};

export type SurveyStatisticsEntry = {
  title?: string;
  type?: string;
  role?: string;
  disabled?: boolean | undefined;
  expiresAt?: number | undefined;
  locationRadiusMiles?: number | undefined;
  fullTalk?: {
    type?: string;
    graphVersionId?: string;
    questions?: SurveyQuestionSource[];
  };
};

export type SurveyFollowUpDraft = {
  title: string;
  type: 'survey';
  questions: Array<{
    id: string;
    text: string;
    answers: Array<{
      id: string;
      text: string;
      isTerminal: true;
      counter: 0;
    }>;
  }>;
};

export function createSurveyQuestionLabel(
  entry: SurveyStatisticsEntry | undefined,
): (questionId: string) => string {
  return (questionId: string): string => {
    const questions = entry?.fullTalk?.questions;
    if (!Array.isArray(questions)) return questionId;
    const question = questions.find((candidate) => candidate?.id === questionId);
    const text = String(question?.text || '').trim();
    return text || questionId;
  };
}

type CountedQuestion = StatsSummary['byQuestion'][number];

/** Count only branch exclusions supported by the retained reply and its own revision. */
export function unansweredBranches(
  questions: SurveyQuestionSource[],
  responses: TalkResponse[],
  type: StatsSummary['talkType'],
): Map<string, number> {
  const counts = new Map<string, number>();
  const byId = new Map(questions.map((question) => [question.id, question]));
  for (const row of responses) {
    const selections = new Map<string, Set<string>>();
    for (const answer of row.answers) {
      if (!selections.has(answer.questionId)) selections.set(answer.questionId, new Set());
      selections.get(answer.questionId)!.add(answer.answerId);
    }
    let reachedTerminal = false;
    const walked = new Set<string>();
    if (type === 'flow') {
      let id = questions[0]?.id;
      while (id && !walked.has(id)) {
        walked.add(id);
        const options = selections.get(id);
        if (options?.size !== 1) break;
        const choice = byId.get(id)?.answers?.find((item) => item.id && options.has(item.id));
        if (!choice) break;
        if (choice.isTerminal && !choice.nextQuestionId) { reachedTerminal = true; break; }
        id = choice.nextQuestionId;
      }
    }
    for (const question of questions) {
      const id = question.id;
      if (!id || selections.has(id)) continue;
      const excluded = (reachedTerminal && !walked.has(id))
        || (type === 'route' && question.contextPath?.some((step) => {
          const given = selections.get(step.questionId);
          return !!given?.size && !given.has(step.answerId);
        }));
      if (excluded) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The Talk as written, every question with every answer in its order, each with what was counted.
 * What people answered before an edit took it out of the Talk comes after.
 */
export function questionsWithCounts(questions: SurveyQuestionSource[] | undefined, counted: CountedQuestion[]): CountedQuestion[] {
  const byId = new Map(counted.map((question) => [question.questionId, question]));
  const written = (Array.isArray(questions) ? questions : []).filter((question) => question?.id).map((question) => {
    const count = byId.get(question.id!);
    byId.delete(question.id!);
    const answers = new Map((count?.answers ?? []).map((answer) => [answer.answerId, answer]));
    const asWritten = (question.answers ?? []).filter((answer) => answer?.id).map((answer) => {
      const given = answers.get(answer.id!);
      answers.delete(answer.id!);
      return { answerId: answer.id!, answerText: String(answer.text || given?.answerText || ''), count: given?.count ?? 0, percentage: given?.percentage ?? 0 };
    });
    return { questionId: question.id!, total: count?.total ?? 0, skipCount: count?.skipCount ?? 0, completionRate: count?.completionRate ?? 0, answers: [...asWritten, ...answers.values()] };
  });
  return [...written, ...byId.values()];
}

/** One figure; `attrs` (graphOpenAttrs) makes it lead to what it counts. */
export function renderStatisticsMetricCard(label: string, value: string, attrs = ''): string {
  return `<div class="stats-card"${attrs ? ` ${attrs}` : ''}><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;
}

/** A day of the statistics ("2026-12-23") in the reader's words ("Dec 23"); anything else as it is. */
export function statisticsDayLabel(bucket: string, text: SurveyText): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bucket)) return bucket;
  const day = new Date(`${bucket}T00:00:00Z`);
  const year = day.getUTCFullYear() === new Date().getUTCFullYear() ? {} : { year: 'numeric' as const };
  return day.toLocaleDateString(text('statsDateLocale') === 'zh-CN' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...year });
}

export function escapeSurveyCsvCell(value: string): string {
  const text = String(value ?? '');
  const escaped = text.replace(/"/g, '""');
  return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
}

export function toSurveySummaryCsv(
  summary: StatsSummary,
  questionLabel: (questionId: string) => string,
  maskSmallCounts = false,
): string {
  const lines = ['question_id,question,answer_id,answer,count,percentage'];
  for (const question of summary.byQuestion || []) {
    for (const answer of question.answers || []) {
      const hidden = maskSmallCounts && answer.count < SURVEY_ANONYMITY_MIN_COUNT;
      lines.push(
        [
          question.questionId,
          questionLabel(question.questionId),
          answer.answerId,
          answer.answerText || answer.answerId,
          hidden ? '' : String(answer.count),
          hidden ? '' : String(answer.percentage),
        ]
          .map(escapeSurveyCsvCell)
          .join(','),
      );
    }
  }
  return lines.join('\n');
}

export function toSurveyByDayCsv(byDay: StatsByTime): string {
  const lines = ['bucket,count'];
  for (const item of byDay.series || []) {
    lines.push([item.bucket, String(item.count)].map(escapeSurveyCsvCell).join(','));
  }
  return lines.join('\n');
}

export function toSurveyByRegionCsv(byRegion: StatsByRegion, maskSmallCounts: boolean): string {
  const lines = ['region,count'];
  for (const item of byRegion.series || []) {
    const hide = maskSmallCounts && item.count < SURVEY_ANONYMITY_MIN_COUNT;
    lines.push(
      [hide ? 'hidden_region' : item.region || 'unknown', hide ? '' : String(item.count)]
        .map(escapeSurveyCsvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}

export function buildSurveyFollowUpDraft(options: {
  entry: SurveyStatisticsEntry | undefined;
  summary: StatsSummary;
  questionLabel: (questionId: string) => string;
  text: SurveyText;
  formatText: SurveyFormatText;
}): SurveyFollowUpDraft {
  const { entry, summary, questionLabel, text, formatText } = options;
  const sourceQuestions = Array.isArray(entry?.fullTalk?.questions) ? entry.fullTalk.questions : [];
  const copiedQuestions = sourceQuestions
    .slice(0, 4)
    .map((question, questionIndex) => ({
      id: `q_${questionIndex}`,
      text: String(
        question?.text || questionLabel(String(question?.id || `q_${questionIndex}`)) || '',
      ).trim(),
      answers: Array.isArray(question?.answers)
        ? question.answers.slice(0, 6).map((answer, answerIndex) => ({
            id: `a_${questionIndex}_${answerIndex}`,
            text: String(answer?.text || '').trim() || `Option ${answerIndex + 1}`,
            isTerminal: true as const,
            counter: 0 as const,
          }))
        : [],
    }))
    .filter((question) => question.text && question.answers.length > 0);

  if (copiedQuestions.length === 0) {
    copiedQuestions.push({
      id: 'q_0',
      text: text('surveyFollowUpQuestion'),
      answers: [
        {
          id: 'a_0_0',
          text: text('surveyFollowUpDetails'),
          isTerminal: true,
          counter: 0,
        },
        {
          id: 'a_0_1',
          text: text('surveyNoFollowUpNeeded'),
          isTerminal: true,
          counter: 0,
        },
      ],
    });
  }

  return {
    title: formatText('surveyFollowUpTitle', {
      title: String(entry?.title || summary.talkId).trim(),
    }),
    type: 'survey',
    questions: copiedQuestions,
  };
}
