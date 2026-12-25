import { readExchanges } from '../services/exchange-view';
import type { GraphTopic } from './graph-focus';
import { getMyTalks } from './my-talks-storage';

/**
 * What each person answered to the question Contacts is narrowed to (UI-20): their answers to my
 * Talks, the latest one per person. A question names its own answer; a Talk's title all of them.
 * Not for a tag (its likers all said the same) nor a survey, which names nobody (FR-SV-4).
 */
export function answersToTopic(topic: Pick<GraphTopic, 'label' | 'talkIds' | 'isTag'> | null): Map<string, string> {
  const answers = new Map<string, string>();
  if (!topic || topic.isTag || topic.talkIds.length === 0) return answers;
  const wanted = topic.label.trim().toLowerCase();
  const ids = new Set(topic.talkIds);
  const myTalks = getMyTalks();
  const questionIds = new Set<string>();
  for (const id of ids) {
    const questions = (myTalks[id]?.fullTalk?.questions ?? []) as Array<{ id?: string; text?: string }>;
    for (const question of questions) if (question.id && String(question.text || '').trim().toLowerCase() === wanted) questionIds.add(question.id);
  }
  const latest = new Map<string, number>();
  for (const exchange of readExchanges()) {
    if (!ids.has(exchange.talkId) || exchange.direction === 'received' || exchange.type === 'survey') continue;
    const given = (exchange.answers ?? []).filter((answer) => questionIds.size === 0 || questionIds.has(answer.questionId));
    const text = given.map((answer) => String(answer.answerText || '').trim()).filter(Boolean).join(', ');
    const at = Date.parse(String(exchange.date || '')) || 0;
    if (!text || at < (latest.get(exchange.peerId) ?? -1)) continue;
    latest.set(exchange.peerId, at);
    answers.set(exchange.peerId, text);
  }
  return answers;
}
