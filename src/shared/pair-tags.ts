export type PairTagQuestion = {
  text?: string;
  pairTag?: boolean;
  answers?: Array<{ text?: string; isIgnore?: boolean }>;
};

/** The single choice that carries the other half of a tag declaration. */
export function singleNonIgnoreAnswer<Answer extends { isIgnore?: boolean }>(
  question: { answers?: Answer[] } | undefined,
): Answer | undefined {
  const real = Array.isArray(question?.answers) ? question.answers.filter((answer) => answer && !answer.isIgnore) : [];
  return real?.length === 1 ? real[0] : undefined;
}

export function pairTagRoles(question: PairTagQuestion | undefined):
  { counterpartTag: string; authorTag: string } | undefined {
  if (!question?.pairTag || typeof question.text !== 'string') return undefined;
  const answer = singleNonIgnoreAnswer(question);
  if (typeof answer?.text !== 'string') return undefined;
  return { counterpartTag: question.text, authorTag: answer.text };
}

/** Identify retired drafts or offers so they cannot enter the ordinary question path. */
export function isRetiredPairTag(question: unknown): boolean {
  return !!question && typeof question === 'object' && 'reciprocalTagContext' in question
    && !!question.reciprocalTagContext;
}

export function hasRetiredPairTags(talk: { questions?: unknown } | null | undefined): boolean {
  const questions = talk?.questions;
  if (Array.isArray(questions)) return questions.some(isRetiredPairTag);
  return !!questions && typeof questions === 'object' && Object.values(questions).some(isRetiredPairTag);
}

export function isRetiredPairTagCopy(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const { fullTalk, fullTalkRest, talkData } = value as Record<string, { questions?: unknown } | undefined>;
  return hasRetiredPairTags(fullTalk) || hasRetiredPairTags(fullTalkRest) || hasRetiredPairTags(talkData);
}

/** Recover an authored draft saved before its body reached the graph. */
export function replaceRetiredAuthoredDraft(value: unknown, key: string): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { fullTalk, fullTalkRest: _rest, fullTalkDrop: _drop, completedAnswers: _completed, ...row } = value as Record<string, unknown>;
  if (row.role !== 'created' || row.graphVersion || !fullTalk || typeof fullTalk !== 'object' ||
      !('questions' in fullTalk) || !Array.isArray(fullTalk.questions)) return undefined;
  let replaced = false;
  const questions: Record<string, unknown>[] = [];
  for (const raw of fullTalk.questions) {
    if (!raw || typeof raw !== 'object') return undefined;
    if (!isRetiredPairTag(raw)) {
      questions.push(raw);
      continue;
    }
    const { reciprocalTagContext: _retired, ...question } = raw as {
      reciprocalTagContext: boolean;
      text: string;
      answers: Array<{ text: string; isIgnore?: boolean }>;
    };
    const role = singleNonIgnoreAnswer(question);
    if (typeof role?.text !== 'string' || !role.text.trim() || typeof question.text !== 'string' || !question.text.trim()) return undefined;
    questions.push({
      ...question, text: role.text, pairTag: true,
      answers: question.answers.map((answer) => answer === role ? { ...answer, text: question.text } : answer),
    });
    replaced = true;
  }
  return replaced ? { ...row, talkId: row.talkId ?? key, fullTalk: { ...fullTalk, questions } } : undefined;
}
