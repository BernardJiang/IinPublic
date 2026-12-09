/**
 * A graph arrival whose intake failed (storage stall) is taken again later, backing off, until it
 * works or the delays are used up (src/core/arrival-retry.ts; native-app/43 run 3, 2026-12-08).
 */
import { createArrivalRetry } from '../../core/arrival-retry';

function fakeTimers() {
  const timers: Array<{ run: () => void; ms: number }> = [];
  return {
    timers,
    setTimer: (run: () => void, ms: number) => { const timer = { run, ms }; timers.push(timer); return timer; },
    clearTimer: (timer: unknown) => { const index = timers.indexOf(timer as never); if (index >= 0) timers.splice(index, 1); },
    /** Fire the oldest waiting timer and let its promise chain settle. */
    async fire() {
      const timer = timers.shift();
      if (!timer) throw new Error('no timer waiting');
      timer.run();
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      return timer.ms;
    },
  };
}

describe('createArrivalRetry', () => {
  it('takes the arrival again after a delay, backing off on each failure', async () => {
    const clock = fakeTimers();
    const lines: string[] = [];
    const retry = createArrivalRetry({ delaysMs: [5, 15, 30], setTimer: clock.setTimer, clearTimer: clock.clearTimer, log: (l) => lines.push(l) });
    let calls = 0;
    const take = jest.fn(async () => { calls += 1; if (calls < 3) throw new Error('storage did not answer'); });
    retry.later('bob|qa_1', take);
    expect(await clock.fire()).toBe(5);
    expect(await clock.fire()).toBe(15);
    expect(await clock.fire()).toBe(30);
    expect(take).toHaveBeenCalledTimes(3);
    expect(retry.pending()).toEqual([]);
    expect(clock.timers).toEqual([]);
    expect(lines).toEqual(['[arrival-retry] bob|qa_1: taken on try 3']);
  });

  it('gives up once the delays are used up', async () => {
    const clock = fakeTimers();
    const lines: string[] = [];
    const retry = createArrivalRetry({ delaysMs: [5, 15], setTimer: clock.setTimer, clearTimer: clock.clearTimer, log: (l) => lines.push(l) });
    const take = jest.fn(async () => { throw new Error('still stalled'); });
    retry.later('bob|qa_1', take);
    await clock.fire();
    await clock.fire();
    expect(take).toHaveBeenCalledTimes(2);
    expect(retry.pending()).toEqual([]);
    expect(lines).toEqual(['[arrival-retry] bob|qa_1: gave up after 2 tries']);
  });

  it('keeps one retry chain per arrival, and stop() clears every timer', async () => {
    const clock = fakeTimers();
    const retry = createArrivalRetry({ delaysMs: [5], setTimer: clock.setTimer, clearTimer: clock.clearTimer });
    const take = jest.fn(async () => undefined);
    retry.later('bob|qa_1', take);
    retry.later('bob|qa_1', take);
    retry.later('ann|qa_2', take);
    expect(clock.timers).toHaveLength(2);
    expect(retry.pending().sort()).toEqual(['ann|qa_2', 'bob|qa_1']);
    retry.stop();
    expect(clock.timers).toEqual([]);
    expect(retry.pending()).toEqual([]);
    expect(take).not.toHaveBeenCalled();
  });
});
