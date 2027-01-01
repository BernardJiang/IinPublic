/**
 * The app's answers in the device graph (OPEN-106 step 1 of the switch-over): every answer the app
 * saves (`answerHistory`) becomes an answer event, whichever way it was given (by hand, by the
 * chatbot, a tag I answered myself), and the Me tab reads them back from the graph.
 *
 *   ix/app-answer/<graphTalkId> { sig, ev, sent? }  the app answers last written for this Talk
 *
 * The app knows a received Talk by its graph id (step 2e), and my own Talks through `own-talks.ts`
 * (a copy I sent is my graph Talk with the copied id as its `source`).
 *
 * An answer to a Talk that came over a graph link is sent to its author (`answerAndSend`); the
 * same answers saved again are not written twice. Talks the graph does not have (still sent as
 * frames) are left to the app's own history.
 */
import { portableSha256Hex } from '../../../shared/portable-sha256';
import type { BuiltInQuestionSpec } from '../../../shared/types';
import type { DeviceGraph } from '../device-graph';
import { canonicalJson } from '../keys';
import { linkSoul, type NodeStore } from '../node-store';
import { personIdOf } from '../people-graph';
import { forgetIndexFolders } from '../index-buckets';
import { forgetRecentAnswerShards, RECENT_ANSWER_INDEX } from '../recent-answer-index';
import type { AnswerStep, Reuse } from '../answers';
import { builtInValues, talkStructureKey, talkStructureOf, type Perspective, type TalkStructure } from '../talk-structure';
import { appAnswersOf, appTalkOf, type AppAnswer } from './graph-host';
import { createArrivalRetry } from '../../arrival-retry';
import type { createGraphSync } from './graph-sync';

/** How many arrivals `targets` reads side by side. */
const TARGET_READ_CHUNK = 16;
/** How many saved answer records `recordHistory` writes side by side. */
const RECORD_HISTORY_CONCURRENCY = 4;
/** Bound full-history reads while keeping several independent graph reads in flight. */
async function mapHistoryBatch<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const result: R[] = [];
  for (let i = 0; i < items.length; i += TARGET_READ_CHUNK) {
    result.push(...await Promise.all(items.slice(i, i + TARGET_READ_CHUNK).map(read)));
  }
  return result;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

const appAnswerSoul = (prefix: string, talkId: string) => `${prefix}ix/app-answer/${talkId}`;

/** `mode`: the answer dialog's choice for this answer (`auto`, `manual` = Just once, `whenever`). */
type AppAnswerInput = {
  questionId: string; answerId: string; typedValue?: unknown; mode?: string;
  /** A history item's question and chosen texts (`FlatAnswerHistoryItem`): the ids are those of
   *  the Talk the app showed, which may be another sender's copy of the record's Talk. */
  prompt?: string; choice?: string; kind?: string;
};

/** One answered Talk as the Me tab needs it: the Talk in the app's shape and my latest answers. */
export type AppAnswerRecord = {
  appTalkId: string;
  graphTalkId: string;
  eventId: string;
  when: number;
  mode: string;
  mine: boolean;
  withUser?: string;
  talk: Record<string, unknown>;
  answers: AppAnswer[];
  /** How my answer to someone's Talk came out when I sent it, if I sent it. */
  outcome?: 'match' | 'mismatch';
  activity?: {
    chatbotAt: Record<string, number>;
    changes: Record<string, { when: number; earlierChoices: string[] }>;
    partial: boolean;
  };
};

const reuseOf = (mode: unknown): Reuse => (mode === 'manual' ? 'once' : mode === 'whenever' ? 'whenever' : 'auto');
const isTyped = (answer: AppAnswerInput) => answer.typedValue !== undefined || String(answer.answerId).startsWith('typed:');

/**
 * The app's answers as graph steps, in answering order. My own Talk's answers are my declarations
 * (always reused); a built-in value I declared on it is that question answered Compatible, as my
 * own values are, so the questions after it are in the same situations as when I answer someone's
 * Talk asking it. Someone else's Talk's built-in values are compared each time, not answered.
 */
function stepsOf(answers: AppAnswerInput[], structure: TalkStructure, perspective: Perspective): AnswerStep[] {
  const steps: AnswerStep[] = [];
  for (const answer of answers) {
    const questionId = String(answer.questionId);
    if (isTyped(answer)) {
      const question = structure.questions.find((q) => q.id === questionId);
      const compatible = question?.answers.find((a) => a.id === `${questionId}_compatible`);
      if (perspective !== 'author' || !question?.builtIn || !compatible || steps.some((s) => s.questionId === questionId)) continue;
      // The app's value, not the graph Talk's: an edit's new version may not be written yet.
      const typed = builtInValues((answer.typedValue as BuiltInQuestionSpec | undefined) ?? question.builtIn);
      if (!typed) continue;
      steps.push({ questionId, answerIds: [compatible.id], typed, reuse: 'auto' });
      continue;
    }
    const reuse = perspective === 'author' ? 'auto' : reuseOf(answer.mode);
    const step = steps.find((s) => s.questionId === questionId);
    if (step) {
      step.answerIds!.push(String(answer.answerId));
    } else steps.push({ questionId, answerIds: [String(answer.answerId)], reuse });
  }
  // My own Talk's declarations are in the Talk's order (the app lists built-in values last).
  if (perspective === 'author') {
    const order = new Map(structure.questions.map((q, i) => [q.id, i]));
    steps.sort((a, b) => (order.get(a.questionId) ?? 0) - (order.get(b.questionId) ?? 0));
  }
  return steps;
}

/**
 * The app's answers as this Talk's choices: a history item names its question and choice by text
 * (the same content from another sender may order its choices, and so its ids, differently); an
 * answer without them is taken by id.
 */
function answersIn(talk: TalkStructure, answers: AppAnswerInput[]): AppAnswerInput[] {
  return answers.flatMap((answer) => {
    if (isTyped(answer) || answer.kind !== 'question' || !answer.prompt || !answer.choice) return [answer];
    const prompt = answer.prompt.trim();
    const question = talk.questions.find((q) => q.text.trim() === prompt);
    const match = question?.answers.find((a) => a.text.trim() === answer.choice!.trim());
    return match && question ? [{ ...answer, questionId: question.id, answerId: match.id }] : [answer];
  });
}

const signatureOf = (steps: AnswerStep[], mode: string) => portableSha256Hex(canonicalJson({ steps, mode }));

export function createAppAnswers(options: {
  store: NodeStore;
  graph: DeviceGraph;
  /** My own Talks: the graph id of an app id, and back. */
  ownTalks: { graphTalkId(appId: string): Promise<string | undefined>; appTalkId(talkId: string): Promise<string>; idle?(): Promise<void> };
  sync: () => ReturnType<typeof createGraphSync> | undefined;
  /**
   * The body the app keeps for a Talk that is not in the graph (a starter tag, a Talk shown only
   * on this device): answering it still teaches the chatbot (`myTalks`' `fullTalk`).
   */
  localTalk?: (appTalkId: string) => Promise<Record<string, any> | undefined>;
  log?: (message: string) => void;
  /** Delays before writing again an answer record that failed (tests). */
  retryDelaysMs?: number[];
}) {
  const { store, graph } = options;
  const prefix = graph.prefix;
  const recentBackfillSoul = `${prefix}ix/recent-answer-backfill-v2`;
  let recentBackfill: Promise<{ done: boolean; missing: number; scanned: number; usable?: boolean }> | null = null;
  const event = (id: string) => `${prefix}ev/${id}`;

  type Target = { talkId: string; talk: TalkStructure & Record<string, any>; perspective: Perspective; author?: string; local?: true };

  /** A Talk only the app has: answered under its app id, never sent. */
  async function local(appTalkId: string): Promise<Target | undefined> {
    const body = await options.localTalk?.(appTalkId).catch(() => undefined);
    if (!body || !Array.isArray(body.questions)) return undefined;
    try {
      return { talkId: appTalkId, talk: { ...talkStructureOf(body), title: String(body.title ?? '') } as any, perspective: 'responder', local: true };
    } catch {
      return undefined;
    }
  }

  /** A received Talk, from this author (any sender when none is given). */
  async function received(talkId: string, author?: string): Promise<Target | undefined> {
    const talk = await graph.arrivals.read(talkId);
    if (!talk) return undefined;
    const from = author ?? talk.senders[0];
    if (!from || !talk.senders.includes(from)) return undefined;
    return { talkId, talk: talk as any, perspective: 'responder', author: from };
  }

  async function ownTalk(appTalkId: string): Promise<Target | undefined> {
    const own = await options.ownTalks.graphTalkId(appTalkId);
    if (!own) return undefined;
    const state = await store.get(`${prefix}mine/talk/${own}`);
    if (!state || state.deleted === true) return undefined;
    const talk = await graph.talks.read(own);
    return talk ? { talkId: own, talk: talk as any, perspective: 'author' } : undefined;
  }

  /**
   * The graph Talks this app id stands for: the one I received, and the same Talk (same structure)
   * received from the other senders named — the app shows a Talk several people sent me as one row,
   * answered once (starter tags have the same content on every device). Else my own Talk.
   */
  async function targets(appTalkId: string, authors: string[] = []): Promise<Target[]> {
    const base = await received(appTalkId);
    if (!base) {
      const own = await ownTalk(appTalkId);
      if (own) return [own];
      const only = await local(appTalkId);
      return only ? [only] : [];
    }
    const out = [base];
    const others = new Set(authors.filter((author) => author !== base.author));
    if (!others.size) return out;
    const key = talkStructureKey(talkStructureOf(base.talk));
    // Read in chunks side by side, matched in list order as before: one read after another this
    // walked every arrival for each starter-tag answer, 27 s a call on a phone (2026-11-21).
    const incoming = (await graph.arrivals.incoming()).filter((talkId) => talkId !== base.talkId);
    for (let i = 0; i < incoming.length && others.size; i += TARGET_READ_CHUNK) {
      const chunk = incoming.slice(i, i + TARGET_READ_CHUNK);
      const talks = await Promise.all(chunk.map((talkId) => graph.arrivals.read(talkId)));
      chunk.forEach((talkId, index) => {
        const talk = talks[index];
        const author = talk?.senders.find((sender) => others.has(sender));
        if (!talk || !author || talkStructureKey(talkStructureOf(talk)) !== key) return;
        others.delete(author);
        out.push({ talkId, talk: talk as any, perspective: 'responder', author });
      });
    }
    return out;
  }

  // One write at a time per app Talk: the history save and the send can arrive together.
  const locks = new Map<string, Promise<unknown>>();
  function locked<T>(appTalkId: string, run: () => Promise<T>): Promise<T> {
    const previous = locks.get(appTalkId) ?? Promise.resolve();
    const next = previous.then(run, run);
    const settled = next.catch(() => undefined);
    locks.set(appTalkId, settled);
    void settled.then(() => { if (locks.get(appTalkId) === settled) locks.delete(appTalkId); });
    return next;
  }

  /** Write these answers unless they are already my latest answer event; returns its id. */
  async function write(target: Target, answers: AppAnswerInput[], mode: 'manual' | 'chatbot'): Promise<{ eventId: string; sent: boolean }> {
    const steps = stepsOf(answers, target.talk, target.perspective);
    if (!steps.length) return { eventId: '', sent: false };
    const sig = signatureOf(steps, mode);
    const known = await store.get(appAnswerSoul(prefix, target.talkId));
    const latest = await graph.answers.answered(target.talkId);
    if (known?.sig === sig && typeof known.ev === 'string' && known.ev === latest) return { eventId: known.ev, sent: known.sent === true };
    // Which version this answers (`re`): the latest arrival of someone's Talk, or my own latest
    // version. Whether the chatbot answered an edit already follows it (`answeredVersion`).
    const re = target.author
      ? (await graph.arrivals.latest(target.talkId))?.latestArrival
      : (await graph.talks.read(target.talkId))?.versionId;
    const eventId = await graph.answers.answer({
      talkId: target.talkId, structure: target.talk, steps, mode, perspective: target.perspective, title: String(target.talk.title ?? ''),
      ...(target.author ? { withUser: target.author } : {}),
      ...(latest ? { replaces: latest } : {}),
      ...(re ? { re } : {}),
    });
    await store.put(appAnswerSoul(prefix, target.talkId), { sig, ev: eventId, sent: false });
    return { eventId, sent: false };
  }

  // Answer history records whose graph write failed (a storage stall), by Talk: the newest only.
  const unrecorded = new Map<string, () => Promise<unknown>>();
  const retry = createArrivalRetry({ ...(options.log ? { log: options.log } : {}), ...(options.retryDelaysMs ? { delaysMs: options.retryDelaysMs } : {}) });

  // A built-in value is part of an answer (`stepsOf`); an answer of built-in values only is not
  // one, except on my own Talk, where those values are my declaration (`stepsOf`, spec §EE).
  const writable = (answers: AppAnswerInput[]) => answers.some((a) => !isTyped(a));

  return {
    /** The app saved its answer history (`answerHistory` records): each answer into the graph. */
    async recordHistory(records: Record<string, unknown>): Promise<void> {
      const recordOne = async (record: any): Promise<void> => {
        if (!record || typeof record.talkId !== 'string' || !Array.isArray(record.items)) return;
        if (record.supportMessage === true || record.supportChannel === true) return;
        const mode = record.answeredBy === 'chatbot' ? 'chatbot' : 'manual';
        if (!record.items.length) return;
        const senders = Array.isArray(record.senderIds) ? record.senderIds.map(String) : [];
        const attempt = () => locked(record.talkId, async () => {
            // My new Talk's history (or a local Talk's) can arrive before the Talk itself is
            // written (two app writes, handled side by side): wait for it a little.
            let found = await targets(record.talkId, senders);
            for (let tries = 0; !found.length && tries < 5; tries += 1) {
              await new Promise((resolve) => setTimeout(resolve, 200));
              await options.ownTalks.idle?.();
              found = await targets(record.talkId, senders);
            }
            for (const target of found) {
              if (target.perspective !== 'author' && !writable(record.items)) continue;
              await write(target, answersIn(target.talk, record.items), mode);
            }
          });
        try {
          await attempt();
          unrecorded.delete(record.talkId);
        } catch (error) {
          options.log?.(`[app-answers] ${record.talkId}: ${(error as Error).message}`);
          // Written again later (only the newest record per Talk): an answer that never reaches
          // the graph leaves the chatbot not knowing it, so a tag both people like was never
          // answered and never offered (four phones, 1.0.337 run 4: Cy's "houseplants").
          unrecorded.set(record.talkId, attempt);
          retry.later(record.talkId, async () => {
            const latest = unrecorded.get(record.talkId);
            if (!latest) return;
            await latest();
            if (unrecorded.get(record.talkId) === latest) unrecorded.delete(record.talkId);
          });
        }
      };
      // A few records side by side (each Talk keeps its own lock): one after another, a batch of
      // the chatbot's answers waited tens of seconds on a phone (2026-11-21).
      const list = Object.values(records);
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < list.length) await recordOne(list[next++]);
      };
      await Promise.all(Array.from({ length: Math.min(RECORD_HISTORY_CONCURRENCY, list.length) }, worker));
    },

    /** I answered a Talk that came over a graph link: write it once and send it to its author. */
    answerAndSend(talkId: string, authorId: string, answers: AppAnswerInput[], mode: 'manual' | 'chatbot', context?: Record<string, unknown>): Promise<{ sent: boolean; eventId?: string; reason?: string; talk?: Record<string, any> }> {
      return locked(talkId, async () => {
        const sync = options.sync();
        if (!sync) return { sent: false, reason: 'no graph identity yet' };
        if (!writable(answers)) return { sent: false, reason: 'built-in values only' };
        const target = await received(talkId, authorId);
        if (!target) return { sent: false, reason: 'Talk not received from this author' };
        const written = await write(target, answers, mode);
        if (!written.eventId) return { sent: false, reason: 'no answer steps' };
        await sync.sendAnswer(written.eventId, context ?? {});
        await store.put(appAnswerSoul(prefix, target.talkId), { sent: true, sentEv: written.eventId });
        return { sent: true, eventId: written.eventId, talk: target.talk };
      });
    },

    /**
     * The app removed my answers to a Talk (I removed it, or passed after a like): a deletion
     * event, sent to the author when the Talk came over a graph link (owner decision 7).
     */
    forget(appTalkId: string, senders: string[] = []): Promise<{ deleted: number; sent: number }> {
      return locked(appTalkId, async () => {
        let deleted = 0;
        let sent = 0;
        for (const target of await targets(appTalkId, senders)) {
          if (!(await graph.answers.answered(target.talkId))) continue;
          const known = await store.get(appAnswerSoul(prefix, target.talkId));
          const deletionId = await graph.answers.remove(target.talkId);
          await store.put(appAnswerSoul(prefix, target.talkId), { sig: null, ev: null, sent: null, sentEv: null });
          if (!deletionId) continue;
          deleted += 1;
          if (target.author) await graph.exchange.forgetAnswer(target.author, target.talkId).catch(() => undefined);
          const sync = options.sync();
          // The answer the author holds: my latest one may be a later save that was never sent
          // (the Me tab's, behind the dialog's send), and they refuse a deletion of one they lack.
          const held = typeof known?.sentEv === 'string' ? known.sentEv : known?.sent === true ? String(known.ev) : undefined;
          if (!target.author || !sync || !held) continue;
          await sync.sendAnswerDeletion(target.talkId, deletionId, held);
          sent += 1;
        }
        return { deleted, sent };
      });
    },

    /**
     * What I last answered a question with this text with: the Pair-tag side I was on (the match
     * veto, `checkIfMatch`'s `responderSelfTag`), and the most recent of my own Talks I answered
     * it on (which of my listings a match came through, docs/TODO.md §JJ).
     */
    async questionMemory(text: string, language = 'en'): Promise<{ selfTag?: string; sourceTalkId?: string }> {
      const norm = (value: unknown) => String(value ?? '').trim().toLowerCase();
      const out: { selfTag?: string; sourceTalkId?: string } = {};
      for (const row of await graph.answers.me()) {
        if (norm(row.text) !== norm(text)) continue;
        const question = await store.get(`${prefix}q/${row.questionKey}`);
        if (norm(question?.language || 'en') !== norm(language)) continue;
        if (typeof question?.selfTag === 'string' && question.selfTag) out.selfTag = question.selfTag;
        break;
      }
      // The source is looked up among my own Talks, not through my latest answer to the question:
      // the chatbot answering the same question on someone else's Talk replaces that answer's
      // pointer, and the listing was lost (e2e taxi §JJ: confirming one deal disabled both).
      // The newest answered of my Talks that asks this question. Reads run side by side (one after
      // another this was ~90 reads per arriving question, seconds on a phone, 2026-11-21); the
      // earliest Talk in list order wins a tie, as before.
      const talkIds = await graph.talks.list();
      const states = await Promise.all(talkIds.map(async (talkId, order) => {
        const mine = await store.get(`${prefix}mine/talk/${talkId}`);
        if (!mine || mine.deleted === true) return undefined;
        const answered = await graph.answers.answered(talkId);
        return answered ? { talkId, answered, order } : undefined;
      }));
      const candidates = states.filter((row): row is { talkId: string; answered: string; order: number } => !!row)
        .sort((a, b) => (a.answered === b.answered ? a.order - b.order : a.answered < b.answered ? 1 : -1));
      const talks = await Promise.all(candidates.map((row) => graph.talks.read(row.talkId)));
      const match = candidates.findIndex((_, i) => {
        const talk = talks[i];
        return !!talk && norm(talk.language || 'en') === norm(language) && talk.questions.some((q) => norm(q.text) === norm(text));
      });
      if (match >= 0) out.sourceTalkId = await options.ownTalks.appTalkId(candidates[match]!.talkId);
      return out;
    },

    /** Every Talk I answered, with my latest answers, newest first (the Me tab). */
    async history(options_: { months?: number; recentEventIds?: string[]; includeActivity?: boolean } = {}): Promise<AppAnswerRecord[]> {
      const rows = options_.recentEventIds ? [] : await graph.answers.me(options_);
      // Bounded parallel reads avoid both serial latency and an unbounded burst on large histories.
      const eventIds = options_.recentEventIds ?? [...new Set(rows.flatMap((row) => row.contexts.map(({ eventId }) => eventId)))];
      const talkOfEvent = new Map<string, string>();
      const nodes = await mapHistoryBatch(eventIds, (eventId) => store.get(event(eventId)));
      eventIds.forEach((eventId, i) => {
        const talkSoul = linkSoul(nodes[i]?.talk);
        if (talkSoul) talkOfEvent.set(eventId, talkSoul.slice(event('').length));
      });
      const records = await mapHistoryBatch([...new Set(talkOfEvent.values())], async (talkId): Promise<AppAnswerRecord | undefined> => {
        const eventId = await graph.answers.answered(talkId);
        if (!eventId) return undefined;
        const [node, mineState] = await Promise.all([store.get(event(eventId)), store.get(`${prefix}mine/talk/${talkId}`)]);
        if (!node) return undefined;
        const mine = !!mineState;
        const appTalkId = mine ? await options.ownTalks.appTalkId(talkId) : talkId;
        // The version my answer answered (`re`), not the latest: an edit that arrived since is a Talk
        // I have not answered, and reading it here made it look answered (its content then mapped
        // to my answer, so the chatbot skipped the edit: e2e stage3/05b, 2026-11-23). An answer
        // naming no version reads the latest, as before.
        const answeredVersion = await graph.answers.answeredVersion(eventId);
        const atVersion = answeredVersion ? await graph.talks.readVersion(talkId, answeredVersion) : undefined;
        // A Talk only the app has (a starter tag) is answered under its app id: its body is the app's.
        const talk = atVersion ?? (mine ? await graph.talks.read(talkId) : (await graph.arrivals.read(talkId)) ?? (await local(talkId))?.talk);
        const set = await graph.answers.answerSet(eventId);
        if (!talk || !set) return undefined;
        const mode = typeof node.mode === 'string' ? node.mode : 'manual';
        const withUser = personIdOf(prefix, linkSoul(node.with));
        // How my answer came out when I sent it (`response.commit`, with my Pair-tag side).
        const responded = withUser ? await graph.exchange.responded(talkId, withUser) : undefined;
        const answers = appAnswersOf(talk as any, set, mode, mine ? 'author' : 'responder');
        const activity = options_.includeActivity ? { chatbotAt: Object.create(null) as Record<string, number>,
          changes: Object.create(null) as NonNullable<AppAnswerRecord['activity']>['changes'], partial: false } : undefined;
        if (activity) {
          const perspective = mine ? 'author' : 'responder';
          const current = new Map(Object.entries(set).map(([context, answer]) => [
            context, appAnswersOf(talk, { [context]: answer }, mode, perspective),
          ]));
          const signature = (choices: AppAnswer[]): string => JSON.stringify(choices.map((choice) => [choice.answerId, choice.typedValue]));
          const keyFor = (answer: AppAnswer): string => JSON.stringify([answer.questionId, answer.answerId]);
          const equalSince = new Map([...current.keys()].map((context) => [context, Number(node.when) || 0]));
          const previousChoices = new Map<string, string>();
          const cutoff = Date.now() - 30 * 86_400_000;
          if (mode === 'chatbot' && Number(node.when) >= cutoff) {
            for (const answer of answers) activity.chatbotAt[keyFor(answer)] = Number(node.when);
          }
          let previousSoul = linkSoul(node.replaces);
          for (let depth = 0; previousSoul && depth < 16; depth++) {
            if (!previousSoul.startsWith(event(''))) { activity.partial = true; break; }
            const previousId = previousSoul.slice(event('').length);
            const previous = await store.get(previousSoul);
            if (!previous || linkSoul(previous.talk) !== event(talkId)) { activity.partial = true; break; }
            previousSoul = linkSoul(previous.replaces);
            const previousVersion = linkSoul(node.re) === linkSoul(previous.re)
              ? answeredVersion : await graph.answers.answeredVersion(previousId);
            if (previousVersion !== answeredVersion || (!answeredVersion && linkSoul(previous.re) !== linkSoul(node.re))) {
              activity.partial = true;
              break;
            }
            const previousSet = await graph.answers.answerSet(previousId);
            if (!previousSet) { activity.partial = true; break; }
            const previousMode = typeof previous.mode === 'string' ? previous.mode : 'manual';
            const when = Number(previous.when) || 0;
            for (const [context, latest] of current) {
              const entry = previousSet[context];
              const questionId = latest[0]?.questionId;
              if (!entry || !questionId) continue;
              const choices = appAnswersOf(talk, { [context]: entry }, previousMode, perspective);
              if (!choices.length) continue;
              if (previousMode === 'chatbot' && when >= cutoff) {
                for (const answer of latest) {
                  if (!activity.chatbotAt[keyFor(answer)] && choices.some((choice) => signature([choice]) === signature([answer]))) {
                    activity.chatbotAt[keyFor(answer)] = when;
                  }
                }
              }
              const prior = signature(choices);
              const last = previousChoices.get(context) ?? signature(latest);
              const change = activity.changes[questionId];
              const changedAt = equalSince.get(context);
              if (prior !== last && changedAt) {
                const label = choices.map((choice) => choice.answerText).join(', ');
                if (!change) activity.changes[questionId] = { when: changedAt, earlierChoices: [label] };
                else if (!change.earlierChoices.includes(label)) change.earlierChoices.push(label);
              } else if (!change) equalSince.set(context, when);
              previousChoices.set(context, prior);
            }
          }
          if (previousSoul) activity.partial = true;
        }
        return {
          appTalkId, graphTalkId: talkId, eventId, when: Number(node.when) || 0, mode, mine,
          ...(withUser ? { withUser } : {}),
          ...(responded ? { outcome: responded.outcome === 'matched' ? 'match' as const : 'mismatch' as const } : {}),
          talk: appTalkOf(talk as any),
          answers,
          ...(activity ? { activity } : {}),
        };
      });
      return records.filter((record): record is AppAnswerRecord => !!record).sort((a, b) => b.when - a.when);
    },

    async recentHistory(options_: { limit?: number; cursor?: { day: string; eventId: string } } = {}) {
      const page = await graph.answers.recentPage(options_);
      // Existing devices have not yet backfilled this index. Do not claim complete coverage.
      return { records: await this.history({ recentEventIds: page.eventIds }), coverage: 'partial' as const, ...(page.next ? { next: page.next } : {}) };
    },

    /** One resumable background migration slice, shared by concurrent callers. */
    backfillRecentHistory(restart = false): Promise<{ done: boolean; missing: number; scanned: number; usable?: boolean }> {
      if (recentBackfill) return recentBackfill;
      const run = (async () => {
        let checkpoint = await store.get(recentBackfillSoul);
        const lostDirectory = checkpoint?.indexPresent === true && !(await store.get(`${prefix}ix/${RECENT_ANSWER_INDEX}`));
        const usable = !lostDirectory && (checkpoint?.usable === true || (checkpoint?.done === true && Number(checkpoint.missing || 0) === 0));
        if (lostDirectory || (checkpoint?.done === true && restart)) {
          // A fresh audit or lost directory needs a new scan; forget remembered folder writes too.
          const indexPresent = lostDirectory ? null : checkpoint?.indexPresent ?? null;
          await store.put(recentBackfillSoul, { done: false, missing: 0, hour: null, eventId: null, indexPresent, usable });
          await store.durable?.();
          checkpoint = { usable, indexPresent };
          forgetIndexFolders(store);
          forgetRecentAnswerShards(store);
          // Let the GUI use a previously built index while the audit proceeds in the background.
          if (restart && usable) return { done: false, missing: 0, scanned: 0, usable: true };
        }
        const missing = Number(checkpoint?.missing) || 0;
        if (checkpoint?.done === true) return { done: true, missing, scanned: 0 };
        const cursor = typeof checkpoint?.hour === 'string' && typeof checkpoint.eventId === 'string'
          ? { hour: checkpoint.hour, eventId: checkpoint.eventId } : undefined;
        const page = await graph.answers.backfillRecentPage(cursor ? { cursor } : {});
        // Persist links before the checkpoint so an interrupted migration repeats work safely.
        await store.durable?.();
        const totalMissing = missing + page.missing;
        const currentUsable = usable && totalMissing === 0;
        const indexPresent = page.next ? checkpoint?.indexPresent ?? null : !!(await store.get(`${prefix}ix/${RECENT_ANSWER_INDEX}`));
        await store.put(recentBackfillSoul, {
          done: !page.next, missing: totalMissing,
          usable: currentUsable,
          indexPresent,
          hour: page.next?.hour ?? null, eventId: page.next?.eventId ?? null,
        });
        await store.durable?.();
        return { done: !page.next, missing: totalMissing, scanned: page.scanned, ...(currentUsable ? { usable: true } : {}) };
      })();
      recentBackfill = run;
      void run.finally(() => { if (recentBackfill === run) recentBackfill = null; }).catch(() => undefined);
      return run;
    },
  };
}

export type AppAnswers = ReturnType<typeof createAppAnswers>;
