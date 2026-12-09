/**
 * The answer outbox (OPEN-96 a): `graph.answer` requests kept until the answer is in its author's
 * pair log, which then carries it (re-sent while the author owes an acknowledgement, graph-sync).
 *
 * Before it, an answer whose send failed stayed only on this device: the author's keys or my graph
 * identity not known yet (the "not sent" warning), an error, or the process killed between saving
 * the answer and writing the log entry. On the 2026-10-31 walk PH-1 recorded a late chatbot answer
 * that its author never received. A kept answer is sent again when an identity or a link arrives,
 * also after a restart, since the outbox is in the device core's storage (`local/`, never shared).
 */
import type { CoreRequest } from './protocol';
import type { DeliveryStore } from './delivery';

export type AnswerRequest = Extract<CoreRequest, { name: 'graph.answer' }>;
export type AnswerResult = { sent: boolean; eventId?: string; reason?: string };

/** `answerAndSend` reasons that will not change on a later try: the answer is dropped, not kept. */
export const ANSWER_NOT_SENDABLE = new Set(['built-in values only', 'no answer steps']);

/**
 * "Talk not received from this author" can be a storage read that missed under load (the Talk had
 * arrived: I answered it). Such an answer is kept and tried again for this long, then dropped. Before
 * (stage5 load, 2026-11-14) it was dropped at once: I recorded the exchange, its author never did.
 */
export const ANSWER_NOT_RECEIVED = 'Talk not received from this author';
export const ANSWER_NOT_RECEIVED_KEEP_MS = 10 * 60_000;

/**
 * A waiting answer is also tried again on a timer, not only when an identity, a link or a Talk
 * arrives. On four phones (native-app/43, 2026-12-08) a slow phone's storage stopped answering for a
 * while during the starter-tag burst: its answers failed, stayed queued, and once the burst was over
 * nothing arrived to send them again, so their authors never got them. The last delay repeats.
 */
export const ANSWER_RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 120_000];

type Timer = { unref?: () => void } | number;

export function createAnswerOutbox(deps: {
  delivery: DeliveryStore;
  send: (request: AnswerRequest) => Promise<AnswerResult>;
  log?: (message: string) => void;
  now?: () => number;
  retryDelaysMs?: number[];
  setTimer?: (run: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
}) {
  const now = deps.now ?? Date.now;
  const { delivery } = deps;
  const delays = deps.retryDelaysMs ?? ANSWER_RETRY_DELAYS_MS;
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms) as unknown as Timer);
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as unknown as ReturnType<typeof setTimeout>));
  const keyOf = (talkId: string, authorId: string) => `${talkId}\u0000${authorId}`;
  /** Answers the outbox could not save (its storage did not answer): kept here until sent. */
  const unsaved = new Map<string, AnswerRequest>();
  let retryTimer: Timer | undefined;
  let retryAttempt = 0;

  function retryLater(): void {
    if (retryTimer !== undefined || delays.length === 0) return;
    const ms = delays[Math.min(retryAttempt, delays.length - 1)];
    retryAttempt++;
    const timer = setTimer(() => { retryTimer = undefined; void resend(); }, ms);
    if (typeof timer === 'object') timer.unref?.();
    retryTimer = timer;
  }

  async function send(request: AnswerRequest): Promise<AnswerResult> {
    // A newer answer to the same Talk and author replaces a waiting one.
    const kept = request as AnswerRequest & { firstTriedAt?: number };
    const firstTriedAt = typeof kept.firstTriedAt === 'number' ? kept.firstTriedAt : now();
    const stamped = { ...request, firstTriedAt } as AnswerRequest;
    const key = keyOf(request.talkId, request.authorId);
    try {
      await delivery.queueAnswer(request.talkId, request.authorId, stamped as unknown as Record<string, unknown>);
      unsaved.delete(key);
    } catch {
      unsaved.set(key, stamped);
    }
    let result: AnswerResult;
    try {
      result = await deps.send(request);
    } catch (error) {
      retryLater();
      throw error;
    }
    const gaveUp = result.reason === ANSWER_NOT_RECEIVED && now() - firstTriedAt >= ANSWER_NOT_RECEIVED_KEEP_MS;
    if (result.sent || !result.reason || ANSWER_NOT_SENDABLE.has(result.reason) || gaveUp) {
      unsaved.delete(key);
      await delivery.unqueueAnswer(request.talkId, request.authorId).catch(() => undefined);
      if (result.sent) retryAttempt = 0;
    } else {
      retryLater();
    }
    return result;
  }

  let running: Promise<void> | undefined;
  let again = false;
  /** Send every waiting answer once; a call while one runs makes it go round once more. */
  function resend(): Promise<void> {
    if (running) { again = true; return running; }
    running = (async () => {
      let waiting = 0;
      do {
        again = false;
        waiting = 0;
        let saved: Array<{ talkId: string; authorId: string; request: Record<string, unknown> }> = [];
        let readFailed = false;
        try { saved = await delivery.queuedAnswers(); } catch { readFailed = true; }
        const queue = new Map<string, AnswerRequest>(unsaved);
        for (const queued of saved) {
          const key = keyOf(queued.talkId, queued.authorId);
          if (!queue.has(key)) queue.set(key, queued.request as unknown as AnswerRequest);
        }
        for (const request of queue.values()) {
          const result = await send(request)
            .catch((error: Error) => ({ sent: false, reason: error.message }) as AnswerResult);
          if (result.sent) deps.log?.(`[answer-outbox] sent a waiting answer to ${request.authorId.slice(0, 8)} for ${request.talkId.slice(-8)}`);
          else if (result.reason && !ANSWER_NOT_SENDABLE.has(result.reason)) waiting++;
        }
        if (readFailed) waiting++;
      } while (again);
      if (waiting > 0 || unsaved.size > 0) retryLater();
      else retryAttempt = 0;
    })().finally(() => { running = undefined; });
    return running;
  }

  /** My answers to this Talk were removed: a waiting one is not sent any more. */
  async function forget(talkId: string): Promise<void> {
    for (const key of [...unsaved.keys()]) if (unsaved.get(key)?.talkId === talkId) unsaved.delete(key);
    for (const queued of await delivery.queuedAnswers()) {
      if (queued.talkId === talkId) await delivery.unqueueAnswer(queued.talkId, queued.authorId);
    }
  }

  /** Stops the retry timer (a core shutting down). */
  function stop(): void {
    if (retryTimer !== undefined) clearTimer(retryTimer);
    retryTimer = undefined;
  }

  return { send, resend, forget, stop };
}
