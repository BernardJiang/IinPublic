/**
 * Talks that arrive while no window is open (owner direction 2026-12-06, step 3): the app's node
 * takes them in and lets the chatbot answer, so a phone in a pocket still exchanges.
 *
 * The same rules as the window, from the same places: the intake policy the window gave
 * (`backgroundTalkPassesPolicy`: filters, contacts, age gate), a block either way, and the
 * chatbot's answers from the device graph (`graph.chatbot`, as the window's chatbot asks). The
 * answer is committed and sent with the portable `ResponseSubmitEffects`; what only the window
 * keeps (its exchange records, a conversation on a match, toasts) waits for it: an
 * `unattended-answered` event tells it what was answered, and it does those with `skipSend`.
 *
 * Not done here (left for the window when it returns): a passed tag (`pass`) and a Talk the
 * chatbot cannot answer yet (`wait`) stay in the incoming list; the strangers-per-minute budget.
 */
import type { GraphEvent } from '../core/device-graph/sync/graph-host';
import { encryptPairResponse, type SeaPort } from '../core/pair-response-crypto';
import type { CoreRequest } from '../core/protocol';
import { ANSWER_RETRY_DELAYS_MS } from '../core/answer-outbox';
import { ResponseSubmitEffects } from '../core/response-submit-effects';
import { backgroundTalkPassesPolicy, type BackgroundTalkAgentConfig } from '../shared/background-talk-agent';
import { portableSha256Hex } from '../shared/portable-sha256';
import { filterTalkForRecipient } from '../shared/tag-identity';
import type { P2PMeshTalkBodyPayload } from '../shared/p2p-mesh-protocol';
import type { TalkIntakeFilters } from '../shared/types';
import type { PeerHostIdentity } from './peer-host';

/** What the window allows the node to do with Talks while it is gone. */
export type UnattendedPolicy = {
  chatbotEnabled: boolean;
  intakeFilters: TalkIntakeFilters;
  knownContactIds: string[];
  travelerIds: string[];
  ageVerified: boolean;
  locationConsent: boolean;
};

export type UnattendedAnswered = {
  type: 'unattended-answered';
  talkId: string;
  authorId: string;
  authorName: string;
  talkData: Record<string, unknown>;
  answers: Array<Record<string, unknown>>;
  outcome: 'match' | 'mismatch';
};

/** The core collection holding each `UnattendedAnswered` until the window has done its part. */
export const UNATTENDED_ANSWERS_COLLECTION = 'unattendedAnswers';
export const unattendedAnswerKey = (talkId: string, authorId: string): string => `${talkId}|${authorId}`;

export type UnattendedOutcome = 'answered' | 'declined' | 'kept' | 'answered-before' | 'skipped';

export type UnattendedTalksPorts = {
  core: (request: CoreRequest) => Promise<any>;
  identity: () => PeerHostIdentity | null;
  policy: () => UnattendedPolicy | null;
  sea: SeaPort;
  /** A person's encryption key (the hint from their Talk first). */
  peerEpub: (userId: string, hint?: string) => Promise<string>;
  /** Either of us blocked the other (an unanswered lookup is not a block). */
  blocked: (authorId: string) => Promise<boolean>;
  emit: (event: UnattendedAnswered) => void;
  log?: (message: string) => void;
  now?: () => number;
};

type TalkEvent = Extract<GraphEvent, { type: 'talk' }>;

export class UnattendedTalks {
  private readonly submitter: ResponseSubmitEffects;
  /** Talk versions handled here once (a queued event is looked at again on every check). */
  private readonly seen = new Set<string>();
  /** Talks whose handling failed (no key for their author yet, storage not answering), by version. */
  private readonly retries = new Map<string, { event: GraphEvent; attempts: number; dueAt: number }>();
  /** `keyOf` per event object: the same queued event is asked about every 2 s. */
  private readonly keys = new WeakMap<GraphEvent, string>();
  /** Why the answer being submitted did not go out, when it can still go out later. */
  private unsent: unknown;
  readonly stats = { answered: 0, declined: 0, kept: 0, answeredBefore: 0 };

  constructor(private readonly ports: UnattendedTalksPorts) {
    const me = () => ports.identity();
    const noop = () => undefined;
    this.submitter = new ResponseSubmitEffects({
      currentUser: () => {
        const identity = me();
        return identity ? { id: identity.userId, stageName: identity.stageName, epub: identity.pair.epub } : undefined;
      },
      // The intake check already applied the contact policy.
      acceptsAuthor: () => true,
      resolveSelfTag: (talkData, answers) => this.selfTag(talkData, answers),
      shouldSkipDelivery: () => false,
      encrypt: async (authorId, content, authorEpub) => {
        const identity = me();
        return encryptPairResponse(ports.sea, identity?.pair ?? null, authorId, await ports.peerEpub(authorId, authorEpub), content);
      },
      commit: (input) => ports.core({ name: 'response.commit', input } as CoreRequest),
      ensureGraphLinks: async () => undefined,
      sendGraphAnswer: (params) => ports.core({ name: 'graph.answer', ...params } as CoreRequest),
      showExchangeActivity: noop,
      recordDelivery: async (responseId, authorId) => {
        await ports.core({ name: 'delivery.record', input: { objectId: responseId, recipientId: authorId, objectKind: 'talk-response', state: 'sent' } } as CoreRequest)
          .catch(() => undefined);
      },
      isRetracted: async (talkId) => (await ports.core({ name: 'graph.deletedAt', talkId } as CoreRequest).catch(() => null)) != null,
      otherSenders: () => [],
      refreshExchangeState: noop,
      recordAnsweredLedger: noop,
      answeredRow: () => undefined,
      recordExchange: noop,
      // The window opens the conversation when it hears of the answer (`skipSend`).
      createConversation: async () => '',
      recordNeed: noop,
      resolveResponderSourceTalkId: async () => undefined,
      recordDealTalk: noop,
      showSafetyToast: noop,
      upsertConversation: noop,
      transportMode: () => 'direct-p2p',
      setMemberMatched: noop,
      recordMatchLedger: noop,
      onEvent: (event) => {
        // Nothing was committed or queued for sending: this answer must not count as given.
        if (event.type === 'encryption-failed') this.unsent = event.error ?? new Error('could not encrypt');
        if (event.type === 'not-sent' || event.type === 'delivery-failed' || event.type === 'encryption-failed') {
          this.log(`[unattended] answer ${event.type} to ${String((event as { authorId?: string }).authorId || '').slice(0, 8)}`);
        }
      },
    });
  }

  /** Forget what was handled (a new identity). */
  reset(): void { this.seen.clear(); this.retries.clear(); }

  /** A window is back: what failed here is its to decide. */
  dropRetries(): void { this.retries.clear(); }

  /** Failed Talks whose next try is due (one caught up from the graph is in no queue). */
  dueRetries(): GraphEvent[] {
    return [...this.retries.values()].filter((retry) => retry.dueAt <= this.now()).map((retry) => retry.event);
  }

  /** This version of the Talk was handled (an edit keeps its Talk's id, and is new work). */
  handled(event: GraphEvent): boolean { return event.type === 'talk' && this.seen.has(this.keyOf(event)); }

  /** talkId|author|what it asks: an edited Talk keeps the first two. */
  keyOf(event: TalkEvent): string {
    let key = this.keys.get(event);
    if (key === undefined) {
      const { title, questions } = (event.talk ?? {}) as Record<string, unknown>;
      key = `${event.talkId}|${event.from}|${portableSha256Hex(JSON.stringify([title, questions]) ?? '').slice(0, 16)}`;
      this.keys.set(event, key);
    }
    return key;
  }

  private now(): number { return (this.ports.now ?? Date.now)(); }

  async handle(event: GraphEvent): Promise<UnattendedOutcome> {
    if (event.type !== 'talk' || !event.talk) return 'skipped';
    const me = this.ports.identity();
    const policy = this.ports.policy();
    if (!me || !policy || event.from === me.userId) return 'skipped';
    const key = this.keyOf(event);
    const failed = this.retries.get(key);
    if (this.seen.has(key) || (failed && failed.dueAt > this.now())) return 'skipped';
    this.seen.add(key);
    try {
      const outcome = await this.take(event as TalkEvent, me, policy);
      this.retries.delete(key);
      return outcome;
    } catch (error) {
      // Tried again later (5 s … 2 min), here or by a window that opens first.
      this.seen.delete(key);
      const attempts = (failed?.attempts ?? 0) + 1;
      const delayMs = ANSWER_RETRY_DELAYS_MS[Math.min(attempts, ANSWER_RETRY_DELAYS_MS.length) - 1]!;
      this.retries.set(key, { event, attempts, dueAt: this.now() + delayMs });
      this.log(`[unattended] ${event.talkId} from ${event.from.slice(0, 8)} failed, again in ${delayMs / 1000} s: ${String(error)}`);
      return 'skipped';
    }
  }

  private async take(event: TalkEvent, me: PeerHostIdentity, policy: UnattendedPolicy): Promise<UnattendedOutcome> {
    const context = (event.context ?? {}) as Record<string, unknown>;
    let talk = event.talk as Record<string, any>;
    if (Array.isArray(context.omit) && context.omit.length) {
      const trimmed = filterTalkForRecipient(talk, new Set(context.omit.map(String)));
      if (!trimmed) return this.count('kept');
      talk = trimmed.filtered as Record<string, any>;
    }
    const authorName = String(context.authorName || talk.authorName || 'Unknown');
    const talkData = { ...talk, id: event.talkId, authorId: event.from, authorName };
    const payload = {
      roomId: typeof context.roomId === 'string' ? context.roomId : '',
      broadcastAt: typeof context.broadcastAt === 'string' ? context.broadcastAt : new Date().toISOString(),
      talkId: event.talkId,
      authorId: event.from,
      authorName,
      title: String(talk.title || 'Talk'),
      isAdult: talk.isAdult === true,
      talkData,
    } as unknown as P2PMeshTalkBodyPayload;
    const config: BackgroundTalkAgentConfig = {
      version: 1, enabled: true, userId: me.userId, stageName: me.stageName, activeRoomId: payload.roomId,
      autoAnswerEnabled: policy.chatbotEnabled, answerRules: [], chatbotTemplates: {}, authoredTalks: {},
      intakeFilters: policy.intakeFilters, knownContactIds: policy.knownContactIds, travelerIds: policy.travelerIds,
      ageVerified: policy.ageVerified,
    };
    if (!backgroundTalkPassesPolicy(config, payload) || await this.ports.blocked(event.from)) {
      // As the window does: the author's record of passing it to me goes, so it can come again.
      await this.ports.core({ name: 'graph.declineArrival', talkId: event.talkId, from: event.from } as CoreRequest).catch(() => undefined);
      return this.count('declined');
    }
    if (!policy.chatbotEnabled) return this.count('kept');
    const view = await this.ports.core({ name: 'graph.chatbot', talk: talkData, talkId: event.talkId, locationConsent: policy.locationConsent } as CoreRequest) as
      { answers: Array<Record<string, unknown>> | null; answered: boolean } | null;
    if (view?.answered) return this.count('answered-before');
    if (!view?.answers?.length) return this.count('kept');
    const answers = view.answers;
    // The note is kept in the device core before the answer goes out: the event queue lives only in
    // this process, and the window's part (its records, a conversation on a match) must survive a
    // node restart, even one right after the send. The outcome follows once known.
    const key = unattendedAnswerKey(event.talkId, event.from);
    const keep = (note: Omit<UnattendedAnswered, 'outcome'> & { outcome?: UnattendedAnswered['outcome'] }) =>
      this.ports.core({ name: 'collection.upsert', collection: UNATTENDED_ANSWERS_COLLECTION, entries: { [key]: note } } as CoreRequest);
    const note = { type: 'unattended-answered' as const, talkId: event.talkId, authorId: event.from, authorName, talkData, answers };
    await keep(note);
    let result: Awaited<ReturnType<ResponseSubmitEffects['submit']>>;
    this.unsent = undefined;
    try {
      result = await this.submitter.submit({
        talkId: event.talkId, talkData, answers, isChatbotResponse: true, authorId: event.from, authorName, isAutoResponse: true,
      });
      if (this.unsent !== undefined) throw this.unsent;
    } catch (error) {
      await this.forget(key);
      throw error;
    }
    if (result !== 'match' && result !== 'mismatch') {
      await this.forget(key);
      return this.count('kept');
    }
    this.log(`[unattended] answered ${event.talkId.slice(0, 12)} from ${event.from.slice(0, 8)} with no window open (${result})`);
    const answered: UnattendedAnswered = { ...note, outcome: result };
    await keep(answered).catch(() => undefined); // the window takes the outcome from its own commit if this is lost
    this.ports.emit(answered);
    this.stats.answered += 1;
    return 'answered';
  }

  private async selfTag(talkData: any, answers: any[]): Promise<string | undefined> {
    if (!Array.isArray(talkData?.questions) || !talkData.questions.some((q: any) => q?.pairTag)) return undefined;
    const last = answers?.[answers.length - 1];
    const question = talkData.questions.find((q: any) => q.id === last?.questionId);
    if (!question?.text) return undefined;
    const memory = await this.ports.core({ name: 'graph.questionMemory', text: question.text, language: String(talkData.language || 'en').toLowerCase() } as CoreRequest)
      .catch(() => ({})) as { selfTag?: string };
    return memory.selfTag;
  }

  /** Nothing went out: no note for the window. */
  private async forget(key: string): Promise<void> {
    await this.ports.core({ name: 'collection.remove', collection: UNATTENDED_ANSWERS_COLLECTION, keys: [key] } as CoreRequest).catch(() => undefined);
  }

  private count(outcome: 'declined' | 'kept' | 'answered-before'): UnattendedOutcome {
    if (outcome === 'answered-before') this.stats.answeredBefore += 1;
    else this.stats[outcome] += 1;
    return outcome;
  }

  private log(message: string): void { (this.ports.log ?? console.warn)(message); }
}
