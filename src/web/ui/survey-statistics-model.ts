import type { StatsByRegion, StatsByTime, StatsSummary } from '../../shared/talk-stats';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

export const SURVEY_ANONYMITY_MIN_COUNT = 3;

export type SurveyText = (key: UiTranslationKey) => string;
export type SurveyFormatText = (
  key: UiTranslationKey,
  values: Record<string, string | number>,
) => string;

type SurveyAnswerSource = {
  id?: string;
  text?: string;
};

type SurveyQuestionSource = {
  id?: string;
  text?: string;
  answers?: SurveyAnswerSource[];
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
): string {
  const lines = ['question_id,question,answer_id,answer,count,percentage'];
  for (const question of summary.byQuestion || []) {
    for (const answer of question.answers || []) {
      lines.push(
        [
          question.questionId,
          questionLabel(question.questionId),
          answer.answerId,
          answer.answerText || answer.answerId,
          String(answer.count),
          String(answer.percentage),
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
