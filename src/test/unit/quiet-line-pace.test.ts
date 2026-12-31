import { QUIET_LINE, QuietLinePace } from '../../shared/quiet-line-pace';

/** A quiet phone on a network that forgets a connection after `forgetsAfterMs`: what it asks, and how long it is deaf. */
function quietHours(hours: number, forgetsAfterMs: number) {
  let now = 0;
  const pace = new QuietLinePace(() => now);
  const asked: number[] = [];
  let deafMs = 0;
  while (now < hours * 3_600_000) {
    const waitMs = pace.waitMs('home');
    const kept = waitMs < forgetsAfterMs;
    asked.push(waitMs);
    now += waitMs;
    if (!kept) deafMs += waitMs - forgetsAfterMs;
    pace.ended('home', waitMs, kept);
  }
  return { asked, deafMs };
}

describe('how long a quiet line to the hub stays open', () => {
  it('grows to almost ten minutes where the network allows it: some 60 requests a night, not 1,500', () => {
    const { asked, deafMs } = quietHours(8.7, Infinity);
    expect(asked[0]).toBe(210_000);
    expect(asked.at(-1)).toBe(580_000);
    expect(asked.length).toBeGreaterThan(50);
    expect(asked.length).toBeLessThan(75);
    expect(deafMs).toBe(0);
  });

  it('settles just below what a network that forgets after five minutes allows, after two lost rounds', () => {
    const { asked, deafMs } = quietHours(24, 300_000);
    const lost = asked.filter((waitMs) => waitMs >= 300_000);
    expect(lost).toEqual([330_000, 330_000]);
    expect(asked.at(-1)).toBe(250_000);
    expect(deafMs).toBe(60_000);
  });

  it('stays at the shortest wait on a network that forgets even sooner', () => {
    expect(new Set(quietHours(2, 60_000).asked)).toEqual(new Set([QUIET_LINE.minMs]));
  });

  it('tries longer again after a week, and learns for each network by itself', () => {
    let now = 0;
    const pace = new QuietLinePace(() => now);
    pace.ended('office', 210_000, false);
    pace.ended('office', 210_000, false);
    for (let i = 0; i < 20; i += 1) pace.ended('office', 210_000, true);
    expect(pace.waitMs('office')).toBe(210_000);
    for (let i = 0; i < 5; i += 1) pace.ended('home', 210_000, true);
    expect(pace.waitMs('home')).toBe(270_000);
    now += QUIET_LINE.settledForMs;
    for (let i = 0; i < 5; i += 1) pace.ended('office', 210_000, true);
    expect(pace.waitMs('office')).toBe(270_000);
  });

  it('learns nothing from a wait that was asked for less', () => {
    const pace = new QuietLinePace();
    for (let i = 0; i < 20; i += 1) pace.ended('home', 60_000, true);
    expect(pace.waitMs('home')).toBe(210_000);
  });
});
