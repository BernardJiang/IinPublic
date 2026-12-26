/**
 * The Me tab's answers from the device graph (OPEN-106): the core lists every Talk I answered with
 * my latest answers (`graph.answerHistory`), and each becomes the Me tab's record of it
 * (`answer-history-storage.ts` reads them, with what this page saved and the graph has not yet).
 */
import { checkIfMatch } from '../../shared/talk-engine';
import type { TypedAnswerValue } from '../../shared/typed-preference-store';
import { buildFlatAnswerHistoryRecord, type FlatAnswerHistoryRecord } from './answer-history-records';
import { coalesced } from '../services/coalesced-refresh';

/* eslint-disable @typescript-eslint/no-explicit-any */

type GraphAnswerRecord = {
  appTalkId: string;
  when: number;
  mode: string;
  mine: boolean;
  withUser?: string;
  talk: Record<string, any>;
  answers: Array<{ questionId: string; answerId: string; answerText: string; isMatch?: boolean; isIgnore?: boolean; mode?: string; typedValue?: TypedAnswerValue }>;
  /** How my answer came out when I sent it (the graph's `ix/responded`). */
  outcome?: 'match' | 'mismatch';
};

let requester: (() => Promise<unknown>) | null = null;
let byTalk = new Map<string, FlatAnswerHistoryRecord>();
/** Each answered Talk's body, by app id: "already answered" by content (`answered-talks.ts`). */
let bodies = new Map<string, Record<string, any>>();
let signature = '';
let revision = 0;
let sourceGeneration = 0;

/** Set by the app once the core can answer `graph.answerHistory`; null turns the graph source off. */
export function setGraphAnswerHistorySource(request: (() => Promise<unknown>) | null): void {
  if (request === requester) return;
  sourceGeneration += 1;
  requester = request;
  byTalk = new Map(); bodies = new Map(); signature = ''; revision += 1;
}

/** One graph answer record as the app's history record. */
export function graphRecordToFlat(record: GraphAnswerRecord): FlatAnswerHistoryRecord {
  const talk = { ...record.talk, id: record.appTalkId };
  const outcome = record.outcome
    ?? (record.mine
      ? (record.answers.some((a) => a.isMatch && !a.typedValue) ? 'match' : 'mismatch')
      : (checkIfMatch(talk, record.answers) ? 'match' : 'mismatch'));
  return buildFlatAnswerHistoryRecord(
    record.appTalkId, talk,
    record.answers.map((a) => ({
      questionId: a.questionId, answerId: a.answerId, answerText: a.answerText,
      ...(a.mode ? { mode: a.mode } : {}), ...(a.typedValue ? { typedValue: a.typedValue } : {}),
    })),
    outcome, record.withUser ? [record.withUser] : [],
    { ...(record.mode === 'chatbot' ? { answeredBy: 'chatbot' as const } : {}), answeredAt: record.when },
  );
}

/** Ask the core again; true when the records changed (the caller then redraws). A burst of calls
 * shares one read in flight and one more after a short gap (`coalesced`). */
export const refreshGraphAnswerHistory: () => Promise<boolean> = coalesced(() => readGraphAnswerHistory(), 1_500, (a, b) => a || b);

async function readGraphAnswerHistory(): Promise<boolean> {
  if (!requester) return false;
  const generation = sourceGeneration;
  const records = await requester();
  if (generation !== sourceGeneration) return false;
  if (!Array.isArray(records)) return false;
  const next = new Map<string, FlatAnswerHistoryRecord>();
  const nextBodies = new Map<string, Record<string, any>>();
  for (const record of records as GraphAnswerRecord[]) {
    if (!record?.appTalkId || !record.talk || !Array.isArray(record.answers) || !record.answers.length) continue;
    try {
      next.set(record.appTalkId, graphRecordToFlat(record));
      // Someone else's Talk I answered. My own Talk's self-answers are not an answer to the same
      // content from someone else (the Dating template: their Talk can read exactly like mine).
      if (!record.mine) nextBodies.set(record.appTalkId, { ...record.talk, id: record.appTalkId });
    } catch { /* a Talk the app cannot show */ }
  }
  // Text, mode, outcome and Talk bodies can change without answer IDs or times changing.
  // Both consumers must see those updates, including the body used by answered-talk matching.
  const nextSignature = JSON.stringify([[...next.entries()], [...nextBodies.entries()]]);
  if (nextSignature === signature) return false;
  signature = nextSignature;
  byTalk = next;
  bodies = nextBodies;
  revision += 1;
  return true;
}

/** The graph's records keyed by Talk so local edits can be merged with direct lookups. */
export function graphHistoryRecordsByTalk(): ReadonlyMap<string, FlatAnswerHistoryRecord> {
  return byTalk;
}

/** The bodies of the Talks the graph says I answered, by app id, and a counter of their changes. */
export function graphAnsweredBodies(): { revision: number; bodies: ReadonlyMap<string, Record<string, any>> } {
  return { revision, bodies };
}

/** Diagnostics for e2e specs: the Talks whose Me tab answers come from the graph. */
export function graphAnswerHistoryTalkIds(): string[] {
  return [...byTalk.keys()];
}
