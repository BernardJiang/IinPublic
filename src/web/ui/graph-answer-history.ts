/**
 * The Me tab's answers from the device graph (OPEN-106): the core lists every Talk I answered with
 * my latest answers (`graph.answerHistory`), and each becomes the Me tab's record of it
 * (`answer-history-storage.ts` reads them, with what this page saved and the graph has not yet).
 */
import { checkIfMatch } from '../../shared/talk-engine';
import type { TypedAnswerValue } from '../../shared/typed-preference-store';
import { buildFlatAnswerHistoryRecord, type FlatAnswerHistoryRecord } from './answer-history-records';
import { coalesced } from '../services/coalesced-refresh';
import type { CoreRequester } from '../services/node-core-link';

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
let recentRequester: CoreRequester | null = null;
let recentRecords: FlatAnswerHistoryRecord[] | null = null;
let recentBackfillStarted = false;
let recentBackfillReady = false;
let recentGeneration = 0;
let recentQuerySeq = 0;
let recentReadyCallback: (() => void) | null = null;
let recentRefresh: Promise<boolean> | null = null;
let recentRefreshAgain = false;

/** The recent-Talk projection is independent of the question-oriented history above. */
export function setGraphRecentAnswerSource(request: CoreRequester | null): void {
  recentGeneration += 1;
  recentRequester = request;
  recentRecords = null;
  recentBackfillStarted = false;
  recentBackfillReady = false;
  recentReadyCallback = null;
  recentRefresh = null;
  recentRefreshAgain = false;
}

export function graphRecentAnswerRecords(): FlatAnswerHistoryRecord[] | null {
  return recentRecords;
}

/** Backfill runs in small yielding slices; the existing view remains available until it finishes. */
export function startGraphRecentBackfill(onReady: () => void): void {
  recentReadyCallback = onReady;
  if (!recentRequester || recentBackfillStarted) return;
  recentBackfillStarted = true;
  const request = recentRequester;
  const generation = recentGeneration;
  void (async () => {
    let first = true;
    for (;;) {
      if (generation !== recentGeneration) return;
      const progress = await request({ name: 'graph.backfillRecentAnswerHistory', ...(first ? { restart: true } : {}) });
      // A core without an attached graph returns no progress; keep the restart request until
      // the audit has actually begun, so an old completed checkpoint is not mistaken for this run.
      if (progress.done || progress.scanned > 0) first = false;
      if (generation !== recentGeneration) return;
      if (progress.missing > 0 && recentBackfillReady) {
        recentBackfillReady = false;
        recentRecords = null;
        recentQuerySeq += 1;
        recentRefresh = null;
        recentRefreshAgain = false;
        recentReadyCallback?.();
      }
      if (progress.usable && !recentBackfillReady) { recentBackfillReady = true; recentReadyCallback?.(); }
      if (progress.done) {
        if (progress.missing === 0) { recentBackfillReady = true; recentReadyCallback?.(); }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  })().catch(() => {
    // An older core or a temporary failure leaves the existing history view in place. Allow a
    // later view refresh to retry, but never reset an audit started for a replacement graph.
    if (generation === recentGeneration) recentBackfillStarted = false;
  });
}

export function refreshGraphRecentAnswers(): Promise<boolean> {
  if (!recentRequester || !recentBackfillReady) return Promise.resolve(false);
  if (recentRefresh) { recentRefreshAgain = true; return recentRefresh; }
  const request = recentRequester;
  const generation = recentGeneration;
  const querySeq = ++recentQuerySeq;
  const queryOnce = async () => {
    const records: FlatAnswerHistoryRecord[] = [];
    let cursor: { day: string; eventId: string } | undefined;
    while (records.length < 50) {
      const page = await request({ name: 'graph.recentAnswerHistory', limit: 50 - records.length, ...(cursor ? { cursor } : {}) });
      if (generation !== recentGeneration || querySeq !== recentQuerySeq) return false;
      for (const record of page.records as GraphAnswerRecord[]) {
        try { records.push(graphRecordToFlat(record)); } catch { /* Invalid record stays out. */ }
      }
      if (!page.next) break;
      if (cursor && (page.next.day > cursor.day || (page.next.day === cursor.day && page.next.eventId >= cursor.eventId))) break;
      cursor = page.next;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (generation !== recentGeneration || querySeq !== recentQuerySeq) return false;
    if (JSON.stringify(records) === JSON.stringify(recentRecords)) return false;
    recentRecords = records;
    return true;
  };
  const running = (async () => {
    let changed = false;
    do {
      recentRefreshAgain = false;
      changed = (await queryOnce()) || changed;
    } while (recentRefreshAgain && generation === recentGeneration);
    return changed;
  })();
  recentRefresh = running;
  void running.finally(() => { if (recentRefresh === running) recentRefresh = null; }).catch(() => undefined);
  return running;
}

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

/** The graph's records, one per Talk (the Me tab's history, `answer-history-storage.ts`). */
export function graphHistoryRecords(): FlatAnswerHistoryRecord[] {
  return [...byTalk.values()];
}

/** The bodies of the Talks the graph says I answered, by app id, and a counter of their changes. */
export function graphAnsweredBodies(): { revision: number; bodies: ReadonlyMap<string, Record<string, any>> } {
  return { revision, bodies };
}

/** Diagnostics for e2e specs: the Talks whose Me tab answers come from the graph. */
export function graphAnswerHistoryTalkIds(): string[] {
  return [...byTalk.keys()];
}
