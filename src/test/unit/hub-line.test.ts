import { HubLine } from '../../node-app/hub-line';
import { NearbyKnockMailbox } from '../../server/services/nearby-knock-mailbox';

const CHANNEL = 'a'.repeat(64);
const HOUR = 3_600_000;

describe('the one line a phone keeps open at the hub', () => {
  let now: number;
  let network: string;
  let knocks: NearbyKnockMailbox;
  let line: HubLine;
  beforeEach(() => {
    now = 1_000_000;
    network = 'wlan0 10.0.0';
    knocks = new NearbyKnockMailbox(() => now);
    line = new HubLine(knocks, () => now, () => network);
  });

  it('stands for the hub only while the hub holds the request', async () => {
    const first = line.ask(HOUR);
    expect(line.up).toBe(false);
    first.onHeld();
    expect(line.up).toBe(true);
    now += first.waitMs;
    await first.answered({});
    expect(line.up).toBe(true); // the next one is on its way
    now += 20_000;
    expect(line.up).toBe(false); // nobody asked again
  });

  it('somebody else without an answer makes it doubtful, until the hub answers again', () => {
    line.ask(HOUR).onHeld();
    line.doubted();
    expect(line.up).toBe(false);
    const dead = line.ask(HOUR);
    line.confirmed();
    expect(line.up).toBe(true);
    expect(dead.signal.aborted).toBe(true); // asked for anew: it may be the line that is dead
    expect(dead.failed()).toBe(true);
    line.confirmed();
  });

  it('takes contact requests along once somebody here wants them, and lets go of them when the line breaks', async () => {
    const plain = line.ask(HOUR);
    plain.onHeld();
    expect(plain.knocks).toBeUndefined();
    expect(line.listen(CHANNEL)).toBe(false);
    expect(plain.signal.aborted).toBe(true);
    expect(plain.failed()).toBe(true);
    const carrying = line.ask(HOUR);
    expect(carrying.knocks).toEqual({ channel: CHANNEL, after: 0 });
    carrying.onHeld();
    expect(line.listen(CHANNEL)).toBe(true);
    await carrying.answered({ cursor: 77 });
    expect(line.listen(CHANNEL)).toBe(true);
    const next = line.ask(HOUR);
    expect(next.knocks).toEqual({ channel: CHANNEL, after: 77 });
    next.onHeld();
    const waiting = knocks.read(CHANNEL, 0, 60_000);
    expect(next.failed()).toBe(false);
    expect((await waiting).knocks).toEqual([]); // told at once, so it asks the hub itself
    expect(line.listen(CHANNEL)).toBe(false);
    now += 5 * 60_000;
    expect(line.ask(HOUR).knocks).toBeUndefined(); // nobody listens any more
  });

  const quietRound = async (kept: boolean) => {
    const request = line.ask(HOUR);
    request.onHeld();
    now += request.waitMs;
    if (kept) await request.answered({}); else { now += 20_000; request.failed(); }
    return request.waitMs;
  };

  it('stays open longer after good rounds, shorter after two lost ones', async () => {
    for (let i = 0; i < 5; i += 1) expect(await quietRound(true)).toBe(210_000);
    expect(await quietRound(true)).toBe(270_000);
    await quietRound(false);
    expect(await quietRound(false)).toBe(270_000);
    expect(await quietRound(true)).toBe(210_000);
  });

  it('a change of network or a quick cut says nothing about quiet lines', async () => {
    for (let i = 0; i < 5; i += 1) await quietRound(true);
    for (let i = 0; i < 4; i += 1) {
      const request = line.ask(HOUR);
      request.onHeld();
      now += i % 2 ? 5_000 : 100_000;
      if (i % 2 === 0) network = `wlan0 10.0.${i + 1}`;
      request.failed();
      network = 'wlan0 10.0.0';
    }
    expect(line.ask(HOUR).waitMs).toBe(270_000);
  });

  it('an alarm finds the line whose answer is long overdue', () => {
    const request = line.ask(HOUR);
    request.onHeld();
    now += request.waitMs + 10_000;
    line.checkOverdue();
    expect(request.signal.aborted).toBe(false);
    now += 15_000;
    line.checkOverdue();
    expect(request.signal.aborted).toBe(true);
    expect(request.failed()).toBe(true);
  });
});
