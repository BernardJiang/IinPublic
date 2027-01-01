/**
 * The Me tab's answers from the device graph (OPEN-106): the core lists every Talk I answered with
 * my latest answers (`graph.answerHistory`), and each becomes the Me tab's record of it
 * (`answer-history-storage.ts` reads them, with what this page saved and the graph has not yet).
 */
import { checkIfMatch } from '../../shared/talk-engine';
import type { TypedAnswerValue } from '../../shared/typed-preference-store';
import { buildFlatAnswerHistoryRecord, type FlatAnswerHistoryRecord } from './answer-history-records';
import { coalesced } from '../services/coalesced-refresh';
import type { CoreChangeSource } from '../../core/core-runtime';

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
  activity?: FlatAnswerHistoryRecord['activity'];
};

let requester: ((includeActivity: boolean) => Promise<unknown>) | null = null;
let includeActivity = false;
let byTalk = new Map<string, FlatAnswerHistoryRecord>();
/** Each answered Talk's body, by app id: "already answered" by content (`answered-talks.ts`). */
let bodies = new Map<string, Record<string, any>>();
let signature = '';
let revision = 0;
let sourceGeneration = 0;
let stopChanges: (() => void) | undefined;
let refreshedAt: number | undefined;
let refresh = newHistoryRefresh();

// Also revisit the full history eventually when the app hosts an older core or a maintenance
// write comes from a different process. Ordinary redraws within the window share the snapshot.
const HISTORY_CACHE_MS = 30_000;

/** Set by the app once the core can answer `graph.answerHistory`; null turns the graph source off. */
export function setGraphAnswerHistorySource(
  request: ((includeActivity: boolean) => Promise<unknown>) | null,
  changes?: CoreChangeSource | null,
  onChanged?: () => void,
): void {
  if (request === requester) return;
  stopChanges?.();
  requester = request;
  resetGraphAnswerHistory();
  stopChanges = request ? changes?.onCoreChange((change) => {
    if (!change.reset && !change.targets.includes('*') && !change.targets.includes('answerHistory')) return;
    if (change.reset) resetGraphAnswerHistory();
    else invalidateGraphAnswerHistory();
    if (change.reset) onChanged?.();
    void ensureGraphAnswerHistory().then((changed) => { if (changed) onChanged?.(); }, () => undefined);
  }) : undefined;
}

function resetGraphAnswerHistory(): void {
  invalidateGraphAnswerHistory();
  refresh = newHistoryRefresh();
  byTalk = new Map(); bodies = new Map(); signature = ''; revision += 1;
}

function invalidateGraphAnswerHistory(): void {
  sourceGeneration += 1;
  refreshedAt = undefined;
}

export function setGraphAnswerActivityIncluded(included: boolean): void {
  if (includeActivity === included) return;
  includeActivity = included;
  if (included) invalidateGraphAnswerHistory();
}

/** One graph answer record as the app's history record. */
export function graphRecordToFlat(record: GraphAnswerRecord): FlatAnswerHistoryRecord {
  const talk = { ...record.talk, id: record.appTalkId };
  const outcome = record.outcome
    ?? (record.mine
      ? (record.answers.some((a) => a.isMatch && !a.typedValue) ? 'match' : 'mismatch')
      : (checkIfMatch(talk, record.answers) ? 'match' : 'mismatch'));
  const flat = buildFlatAnswerHistoryRecord(
    record.appTalkId, talk,
    record.answers.map((a) => ({
      questionId: a.questionId, answerId: a.answerId, answerText: a.answerText,
      ...(a.mode ? { mode: a.mode } : {}), ...(a.typedValue ? { typedValue: a.typedValue } : {}),
    })),
    outcome, record.withUser ? [record.withUser] : [],
    { ...(record.mode === 'chatbot' ? { answeredBy: 'chatbot' as const } : {}), answeredAt: record.when },
  );
  return record.activity ? { ...flat, activity: record.activity } : flat;
}

/** Ask the core again; true when the records changed (the caller then redraws). A burst of calls
 * shares one read in flight and one more after a short gap (`coalesced`). */
export function refreshGraphAnswerHistory(): Promise<boolean> { return refresh(); }

function newHistoryRefresh(): () => Promise<boolean> {
  const read: () => Promise<boolean> = coalesced(() => read === refresh ? readGraphAnswerHistory() : Promise.resolve(false),
    1_500, (earlier, later) => earlier || later);
  return read;
}

let ensuring: Promise<boolean> | undefined;
let ensuringGeneration = -1;
export function ensureGraphAnswerHistory(): Promise<boolean> {
  if (ensuring && ensuringGeneration === sourceGeneration) return ensuring;
  if (!requester || (refreshedAt !== undefined && Date.now() - refreshedAt < HISTORY_CACHE_MS)) {
    return Promise.resolve(false);
  }
  ensuringGeneration = sourceGeneration;
  const requested = refreshGraphAnswerHistory();
  const wrapped = requested.finally(() => { if (ensuring === wrapped) ensuring = undefined; });
  ensuring = wrapped;
  return wrapped;
}

async function readGraphAnswerHistory(): Promise<boolean> {
  if (!requester) return false;
  const generation = sourceGeneration;
  const records = await requester(includeActivity);
  if (generation !== sourceGeneration) return false;
  if (!Array.isArray(records)) return false;
  refreshedAt = Date.now();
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

/** Counts up with every change of the records, whoever asked for them. */
export function graphAnswerHistoryRevision(): number {
  return revision;
}

/** Diagnostics for e2e specs: the Talks whose Me tab answers come from the graph. */
export function graphAnswerHistoryTalkIds(): string[] {
  return [...byTalk.keys()];
}
