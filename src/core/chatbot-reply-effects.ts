/** Portable chatbot orchestration; hosts provide graph reads, response transport and rendering. */
import { buildTalkIdentityKey } from '../shared/cid';
import { talkRevisionPairKey } from './talk-rules';
import type { ChatbotReplyDecision } from './chatbot-reply';
import { ANSWER_RETRY_DELAYS_MS } from './answer-outbox';

export type ChatbotDecisionWithAnswers = ChatbotReplyDecision & { answers?: any[] | null };

export type ChatbotReplyParams = {
  talkId: string;
  talkData: any;
  authorId: string;
  authorName: string;
};

export type ChatbotReplyEvent =
  | { type: 'skipped'; reason: string; talkId: string; authorId: string; retries?: number }
  | { type: 'passed'; talkId: string; authorId: string }
  | { type: 'triggered'; talkId: string; contentId: string; authorId: string; authorName: string }
  /** The reply threw (a storage stall): tried again after `delayMs`, or given up after `tries`. */
  | { type: 'retrying'; talkId: string; authorId: string; tries: number; delayMs: number }
  | { type: 'gave-up'; talkId: string; authorId: string; tries: number };

export interface ChatbotReplyEffectsPorts {
  currentUserId(): string | undefined;
  decide(params: ChatbotReplyParams): Promise<ChatbotDecisionWithAnswers>;
  recordPass(params: ChatbotReplyParams): void;
  resolveAnswers(params: ChatbotReplyParams, graphAnswers: any[] | null): Promise<any[] | null>;
  /** False means the response was not accepted; an exception likewise leaves it unanswered. */
  submitAnswer(params: ChatbotReplyParams, answers: any[]): void | boolean | Promise<void | boolean>;
  classifyOutcome(params: ChatbotReplyParams, answers: any[]): Promise<'match' | 'mismatch'>;
  recordAnswer(params: ChatbotReplyParams, answers: any[], outcome: 'match' | 'mismatch'): void;
  incomingRows(): Promise<Array<Record<string, any>>>;
  talkBody(talkId: string): Promise<Record<string, any> | null>;
  schedule(task: () => void, delayMs: number): void;
  onEvent?(event: ChatbotReplyEvent): void;
  onFailure?(error: unknown): void;
}

export type ChatbotReplyEffectsOptions = {
  fastRetries?: number;
  slowRetries?: number;
  fastDelayMs?: number;
  slowDelayMs?: number;
  /** Delays before trying again a reply that threw; its length is the number of retries. */
  failureDelaysMs?: readonly number[];
};

export class ChatbotReplyEffects {
  private readonly handledPairs = new Set<string>();
  private readonly retryCounts = new Map<string, number>();
  private readonly retryScheduled = new Set<string>();
  private readonly failures = new Map<string, number>();
  private readonly failureDelaysMs: readonly number[];
  private readonly fastRetries: number;
  private readonly slowRetries: number;
  private readonly fastDelayMs: number;
  private readonly slowDelayMs: number;

  constructor(
    private readonly ports: ChatbotReplyEffectsPorts,
    options: ChatbotReplyEffectsOptions = {},
  ) {
    this.fastRetries = options.fastRetries ?? 20;
    this.slowRetries = options.slowRetries ?? 30;
    this.fastDelayMs = options.fastDelayMs ?? 500;
    this.slowDelayMs = options.slowDelayMs ?? 5_000;
    this.failureDelaysMs = options.failureDelaysMs ?? ANSWER_RETRY_DELAYS_MS;
  }

  private pairKey(talkId: string, authorId: string, talkData: any): string {
    return talkRevisionPairKey(talkId, authorId, talkData);
  }

  isHandled(talkId: string, authorId: string, talkData: any): boolean {
    return this.handledPairs.has(this.pairKey(talkId, authorId, talkData));
  }

  markHandled(talkId: string, authorId: string, talkData: any): void {
    const pairKey = this.pairKey(talkId, authorId, talkData);
    this.handledPairs.add(pairKey);
    this.retryCounts.delete(pairKey);
  }

  async reply(
    params: ChatbotReplyParams,
    known?: ChatbotDecisionWithAnswers,
  ): Promise<'answered' | 'passed' | 'waiting' | 'skipped' | 'failed'> {
    const pairKey = this.pairKey(params.talkId, params.authorId, params.talkData);
    const decision = known ?? await this.ports.decide(params);
    if (decision.act === 'skip') {
      if (decision.reason !== 'self') {
        this.ports.onEvent?.({
          type: 'skipped',
          reason: decision.reason,
          talkId: params.talkId,
          authorId: params.authorId,
        });
      }
      return 'skipped';
    }

    if (decision.act === 'pass') {
      this.markHandled(params.talkId, params.authorId, params.talkData);
      this.ports.recordPass(params);
      this.ports.onEvent?.({ type: 'passed', talkId: params.talkId, authorId: params.authorId });
      return 'passed';
    }

    if (decision.act === 'wait') {
      const retries = this.retryCounts.get(pairKey) ?? 0;
      const retryLimit = this.fastRetries + this.slowRetries;
      if (retries >= retryLimit) {
        this.retryCounts.delete(pairKey);
        this.ports.onEvent?.({
          type: 'skipped',
          reason: 'no reusable template',
          talkId: params.talkId,
          authorId: params.authorId,
          retries,
        });
        return 'skipped';
      }
      if (!this.retryScheduled.has(pairKey)) {
        this.retryCounts.set(pairKey, retries + 1);
        this.retryScheduled.add(pairKey);
        this.ports.schedule(() => {
          this.retryScheduled.delete(pairKey);
          void this.reply(params).catch((error) => this.ports.onFailure?.(error));
        }, retries < this.fastRetries ? this.fastDelayMs : this.slowDelayMs);
      }
      return 'waiting';
    }

    this.retryCounts.delete(pairKey);
    this.handledPairs.add(pairKey);
    this.ports.onEvent?.({
      type: 'triggered',
      talkId: params.talkId,
      contentId: decision.contentId,
      authorId: params.authorId,
      authorName: params.authorName,
    });
    let threw = false;
    const answered = await this.tryReply(params, decision.answers ?? null).catch((error) => {
      this.ports.onFailure?.(error);
      threw = true;
      return false;
    });
    if (answered) { this.failures.delete(pairKey); return 'answered'; }
    this.handledPairs.delete(pairKey);
    // A reply that threw met a storage stall (it never reached the answer outbox): nothing else
    // asks again, so a tag both people like stayed unexchanged (four phones, 1.0.336 run 3). A
    // refused answer (`false`) is not tried again.
    if (threw) {
      const tries = (this.failures.get(pairKey) ?? 0) + 1;
      const delayMs = this.failureDelaysMs[tries - 1];
      if (delayMs !== undefined && !this.retryScheduled.has(pairKey)) {
        this.failures.set(pairKey, tries);
        this.retryScheduled.add(pairKey);
        this.ports.onEvent?.({ type: 'retrying', talkId: params.talkId, authorId: params.authorId, tries, delayMs });
        this.ports.schedule(() => {
          this.retryScheduled.delete(pairKey);
          void this.reply(params).catch((error) => this.ports.onFailure?.(error));
        }, delayMs);
        return 'waiting';
      }
      this.failures.delete(pairKey);
      this.ports.onEvent?.({ type: 'gave-up', talkId: params.talkId, authorId: params.authorId, tries });
    }
    return 'failed';
  }

  async tryReply(params: ChatbotReplyParams, graphAnswers: any[] | null = null): Promise<boolean> {
    const answers = await this.ports.resolveAnswers(params, graphAnswers);
    if (!answers?.length || !this.ports.currentUserId()) return false;
    if (await this.ports.submitAnswer(params, answers) === false) return false;
    const outcome = await this.ports.classifyOutcome(params, answers);
    this.ports.recordAnswer(params, answers, outcome);
    return true;
  }

  /**
   * Every other sender of this content (one Talks row, several people's copies): the chatbot
   * answers each copy not answered yet. Also run on my answer event (the app, once my answer is in
   * the graph), however late I answer: the ~2.6 min wait below is for answers still being saved,
   * not for me, and a copy whose wait ran out was never answered (OPEN-81 walk 2026-12-14: the
   * first sender of "Like cats?" never got the answer the others did; owner: count my late answers).
   */
  async answerSendersOfStarterTag(starterTalk: any): Promise<number> {
    const currentUserId = this.ports.currentUserId();
    if (!currentUserId) return 0;
    let identity: string;
    try {
      identity = buildTalkIdentityKey(starterTalk);
    } catch {
      return 0;
    }

    let answered = 0;
    const rows = await this.ports.incomingRows();
    for (const row of rows) {
      if (String(row?.identityKey || '') !== identity) continue;
      for (const sender of Object.values<any>(row?.senders ?? {})) {
        const authorId = String(sender?.senderId || '');
        const talkId = String(sender?.lastTalkId || '');
        if (!authorId || !talkId || authorId === currentUserId) continue;
        const body = await this.ports.talkBody(talkId);
        if (!body || this.isHandled(talkId, authorId, { ...body, authorId })) continue;
        const outcome = await this.reply({
          talkId,
          talkData: { ...body, authorId },
          authorId,
          authorName: String(sender?.senderName || 'Unknown'),
        });
        if (outcome === 'answered' || outcome === 'passed') answered += 1;
      }
    }
    return answered;
  }
}
