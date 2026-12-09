/**
 * A Talk that arrived over a graph link is in the device graph at once, but the window's intake
 * (its incoming row, the chatbot's answer) can fail when the phone's storage stops answering for a
 * few seconds under load. Nothing else brings that arrival back while a window is open, so the
 * chatbot never answered it: on four phones swapping starter tags one shared tag stayed missing on
 * both sides (native-app/43, 1.0.334 run 3, 2026-12-08: "[graph-link] incoming Talk failed:
 * storage did not answer"). The intake is tried again later, backing off as the answer outbox does.
 */
import { ANSWER_RETRY_DELAYS_MS } from './answer-outbox';

export type ArrivalRetry = {
  /** Run `take` again after a delay, and again on each failure, until the delays are used up. */
  later(key: string, take: () => Promise<unknown>): void;
  /** Keys still waiting for a retry. */
  pending(): string[];
  stop(): void;
};

export function createArrivalRetry(deps: {
  delaysMs?: number[];
  log?: (message: string) => void;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
} = {}): ArrivalRetry {
  const delays = deps.delaysMs ?? ANSWER_RETRY_DELAYS_MS;
  const setTimer = deps.setTimer ?? ((run, ms) => {
    const timer = setTimeout(run, ms);
    (timer as { unref?: () => void }).unref?.();
    return timer;
  });
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const waiting = new Map<string, unknown>();

  const schedule = (key: string, take: () => Promise<unknown>, attempt: number): void => {
    if (attempt >= delays.length) {
      deps.log?.(`[arrival-retry] ${key}: gave up after ${attempt} tries`);
      waiting.delete(key);
      return;
    }
    waiting.set(key, setTimer(() => {
      void Promise.resolve().then(take).then(
        () => { waiting.delete(key); deps.log?.(`[arrival-retry] ${key}: taken on try ${attempt + 1}`); },
        () => schedule(key, take, attempt + 1),
      );
    }, delays[attempt]!));
  };

  return {
    later(key, take) {
      // One retry chain per arrival: a second failure report while one waits changes nothing.
      if (waiting.has(key)) return;
      schedule(key, take, 0);
    },
    pending: () => [...waiting.keys()],
    stop() {
      for (const timer of waiting.values()) clearTimer(timer);
      waiting.clear();
    },
  };
}
