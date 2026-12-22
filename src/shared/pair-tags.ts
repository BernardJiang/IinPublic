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
