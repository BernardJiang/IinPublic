/** @jest-environment node */

// OPEN-96 (a): an answer whose send failed is kept in the device core's outbox and sent again when
// an identity or a link arrives — also by a new core over the same storage (after a restart) —
// instead of staying only on the answering device.

import { createAnswerOutbox, type AnswerRequest, type AnswerResult } from '../../core/answer-outbox';
import { DeliveryStore } from '../../core/delivery';
import { memoryGraphStore } from '../../core/graph-store';

const answer = (talkId: string, authorId: string, answerId = 'a1'): AnswerRequest => ({
  name: 'graph.answer', talkId, authorId, answers: [{ questionId: 'q1', answerId }], mode: 'chatbot',
  context: { responderName: 'journey-bob', isChatbotResponse: true },
});

function harness(store = memoryGraphStore(), delivery = new DeliveryStore(store)) {
  const clock = { now: 1_000_000 };
  /** Retry timers the outbox set, in order: [delay, run]. */
  const timers: Array<{ ms: number; run: () => void; cleared?: boolean }> = [];
  const sent: AnswerRequest[] = [];
  let next: (request: AnswerRequest) => Promise<AnswerResult> = async () => ({ sent: true });
  const outbox = createAnswerOutbox({
    delivery,
    send: async (request) => {
      const result = await next(request);
      if (result.sent) sent.push(request);
      return result;
    },
    now: () => clock.now,
    setTimer: (run, ms) => { timers.push({ ms, run }); return timers.length - 1; },
    clearTimer: (timer) => { timers[timer as number]!.cleared = true; },
  });
  /** Runs the newest retry timer and waits for the resend it starts. */
  const fireRetry = async () => {
    const timer = timers.at(-1)!;
    timer.run();
    await outbox.resend();
  };
  return { store, delivery, outbox, sent, clock, timers, fireRetry, failWith: (f: typeof next) => { next = f; } };
}

describe('answer outbox (OPEN-96 a)', () => {
  it('keeps an answer whose send threw and sends it on the next resend, after a restart too', async () => {
    const before = harness();
    before.failWith(async () => { throw new Error('no public keys for author-1'); });
    await expect(before.outbox.send(answer('talk-late', 'author-1'))).rejects.toThrow('no public keys');
    expect(await before.delivery.queuedAnswers()).toHaveLength(1);

    // The process restarts: a new core over the same storage, and the author's keys are known now.
    const after = harness(before.store);
    await after.outbox.resend();
    expect(after.sent.map((r) => [r.talkId, r.authorId, r.context?.responderName])).toEqual([['talk-late', 'author-1', 'journey-bob']]);
    expect(await after.delivery.queuedAnswers()).toEqual([]);
  });

  it('keeps an answer not sent for a reason that can change (no graph identity yet)', async () => {
    const h = harness();
    h.failWith(async () => ({ sent: false, reason: 'no graph identity yet' }));
    expect((await h.outbox.send(answer('t1', 'a1'))).sent).toBe(false);
    expect(await h.delivery.queuedAnswers()).toHaveLength(1);
    h.failWith(async () => ({ sent: true, eventId: 'ev1' }));
    await h.outbox.resend();
    expect(h.sent).toHaveLength(1);
    expect(await h.delivery.queuedAnswers()).toEqual([]);
  });

  it('drops an answer that can never be sent, and does not keep a sent one', async () => {
    const h = harness();
    h.failWith(async () => ({ sent: false, reason: 'built-in values only' }));
    await h.outbox.send(answer('t1', 'a1'));
    h.failWith(async () => ({ sent: true }));
    await h.outbox.send(answer('t2', 'a1'));
    expect(await h.delivery.queuedAnswers()).toEqual([]);
  });

  it('keeps an answer whose Talk did not read as received (a missed read under load), for ten minutes', async () => {
    // stage5 load 2026-11-14: Ben answered Fay's tag and recorded it; the read of Fay's Talk missed,
    // the answer was dropped, and Fay never recorded the exchange.
    const h = harness();
    h.failWith(async () => ({ sent: false, reason: 'Talk not received from this author' }));
    await h.outbox.send(answer('t1', 'a1'));
    expect(await h.delivery.queuedAnswers()).toHaveLength(1);
    h.clock.now += 5 * 60_000;
    await h.outbox.resend();
    expect(await h.delivery.queuedAnswers()).toHaveLength(1);
    h.failWith(async () => ({ sent: true, eventId: 'ev1' }));
    await h.outbox.resend();
    expect(h.sent.map((r) => r.talkId)).toEqual(['t1']);
    expect(await h.delivery.queuedAnswers()).toEqual([]);
  });

  it('gives up on an answer whose Talk still reads as not received after ten minutes', async () => {
    const h = harness();
    h.failWith(async () => ({ sent: false, reason: 'Talk not received from this author' }));
    await h.outbox.send(answer('t1', 'a1'));
    h.clock.now += 10 * 60_000;
    await h.outbox.resend();
    expect(await h.delivery.queuedAnswers()).toEqual([]);
  });

  it('a newer answer to the same Talk and author replaces the waiting one', async () => {
    const h = harness();
    h.failWith(async () => ({ sent: false, reason: 'no graph identity yet' }));
    await h.outbox.send(answer('t1', 'a1', 'first'));
    await h.outbox.send(answer('t1', 'a1', 'second'));
    const queued = await h.delivery.queuedAnswers();
    expect(queued).toHaveLength(1);
    expect((queued[0]!.request as unknown as AnswerRequest).answers[0]!.answerId).toBe('second');
  });

  it('a removed answer is not sent later', async () => {
    const h = harness();
    h.failWith(async () => ({ sent: false, reason: 'no graph identity yet' }));
    await h.outbox.send(answer('t1', 'a1'));
    await h.outbox.send(answer('t2', 'a1'));
    await h.outbox.forget('t1');
    h.failWith(async () => ({ sent: true }));
    await h.outbox.resend();
    expect(h.sent.map((r) => r.talkId)).toEqual(['t2']);
  });

  it('a resend asked for while one runs goes round once more', async () => {
    const h = harness();
    h.failWith(async () => ({ sent: false, reason: 'no graph identity yet' }));
    await h.outbox.send(answer('t1', 'a1'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    h.failWith(async () => { calls += 1; if (calls === 1) { await gate; return { sent: false, reason: 'no graph identity yet' }; } return { sent: true }; });
    const first = h.outbox.resend();
    const second = h.outbox.resend();
    release();
    await Promise.all([first, second]);
    expect(h.sent.map((r) => r.talkId)).toEqual(['t1']);
  });

  // native-app/43 on four phones, 2026-12-08: the M10's storage stopped answering during the
  // starter-tag burst; its answers failed and stayed queued, and nothing arrived afterwards to send
  // them again, so three phones never got one of its answers.
  it('tries a failed answer again on a timer, backing off, until it is sent', async () => {
    const h = harness();
    h.failWith(async () => { throw new Error('storage did not answer for local/ev/1'); });
    await expect(h.outbox.send(answer('t1', 'a1'))).rejects.toThrow('storage did not answer');
    expect(h.timers.map((t) => t.ms)).toEqual([5_000]);

    await h.fireRetry();
    expect(h.sent).toEqual([]);
    expect(h.timers.map((t) => t.ms)).toEqual([5_000, 15_000]);

    h.failWith(async () => ({ sent: true, eventId: 'ev1' }));
    await h.fireRetry();
    expect(h.sent.map((r) => r.talkId)).toEqual(['t1']);
    expect(await h.delivery.queuedAnswers()).toEqual([]);
    expect(h.timers).toHaveLength(2);
  });

  it('keeps an answer in memory when the outbox itself cannot save it, and sends it later', async () => {
    const store = memoryGraphStore();
    const delivery = new DeliveryStore(store);
    let saveFails = true;
    const queueAnswer = delivery.queueAnswer.bind(delivery);
    delivery.queueAnswer = async (...args) => {
      if (saveFails) throw new Error('storage did not acknowledge write for local/answerOutbox');
      return queueAnswer(...args);
    };
    const h = harness(store, delivery);
    h.failWith(async () => { throw new Error('storage did not answer for local/ev/2'); });
    await expect(h.outbox.send(answer('t2', 'a1'))).rejects.toThrow('storage did not answer');
    expect(await h.delivery.queuedAnswers()).toEqual([]);

    saveFails = false;
    h.failWith(async () => ({ sent: true, eventId: 'ev2' }));
    await h.fireRetry();
    expect(h.sent.map((r) => r.talkId)).toEqual(['t2']);
    expect(h.timers).toHaveLength(1);
  });

  it('sets no retry timer when every answer went out', async () => {
    const h = harness();
    await h.outbox.send(answer('t1', 'a1'));
    await h.outbox.resend();
    expect(h.timers).toEqual([]);
  });
});
