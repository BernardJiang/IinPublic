/** @jest-environment node */

// Many Talks over a line that is slow and breaks again and again (a weak mobile signal): what was
// sent must not have to be sent again and again, and the exchange must end.
import Gun from 'gun';
import { installSharingPolicy } from '../../core/sharing-policy';
import { device, installMemoryStore, tennis, until } from '../support/graph-sync-devices';

/* eslint-disable @typescript-eslint/no-explicit-any */

jest.setTimeout(90_000);

type Device = Awaited<ReturnType<typeof device>>;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Carries the frames of two devices as an ordered data channel does: one after the other, each way
 * `charsPerSecond`. After `upMs` the line breaks: a frame that is not completely over is lost, with
 * all behind it, and both sides see the link close; `downMs` later it opens again.
 */
function badLine(a: Device, b: Device, line: { charsPerSecond: number; upMs: number; downMs: number }) {
  const carried = { chars: 0, lostChars: 0, breaks: 0 };
  let running = true;
  let up = true;
  const oneWay = async (from: Device, to: Device): Promise<void> => {
    let queue: string[] = [];
    let part = 0; // how much of the first frame is over
    let last = performance.now();
    while (running) {
      await pause(5);
      const now = performance.now();
      let budget = ((now - last) / 1000) * line.charsPerSecond;
      last = now;
      const frames = (await from.sync.pull(0)).map(({ raw }) => raw);
      if (!up) { queue = []; carried.lostChars += part; part = 0; continue; }
      queue.push(...frames);
      while (queue.length && budget > 0) {
        const step = Math.min(budget, queue[0]!.length - part);
        part += step; budget -= step; carried.chars += step;
        if (part >= queue[0]!.length) { to.sync.hear(from.userId, queue.shift()!); part = 0; }
      }
    }
  };
  const breaking = async (): Promise<void> => {
    while (running) {
      await pause(line.upMs);
      up = false;
      carried.breaks += 1;
      a.sync.close(b.userId); b.sync.close(a.userId);
      await pause(line.downMs);
      up = true;
      await Promise.all([a.sync.open(b.userId), b.sync.open(a.userId)]);
    }
  };
  const work = [oneWay(a, b), oneWay(b, a), breaking()];
  return { carried, stop: async () => { running = false; await Promise.all(work); } };
}

beforeAll(() => { installSharingPolicy(Gun); installMemoryStore(Gun); });

/** A Talk with words of its own, so its content has to cross too. */
const walk = (i: number) => {
  const talk = tennis(`Walk ${i}`);
  talk.questions[0]!.text = `Would you join walk number ${i}?`;
  return talk;
};

it('130 Talks arrive over a line that breaks before 60 KB are over', async () => {
  const [eva, max] = [await device('eva-line'), await device('max-line')];
  await Promise.all([eva.sync.open('max-line'), max.sync.open('eva-line')]);
  const ids = await Promise.all(Array.from({ length: 130 }, (_, i) => eva.graph.talks.create(walk(i))));
  const line = badLine(eva, max, { charsPerSecond: 100_000, upMs: 500, downMs: 60 });
  const started = Date.now();
  await Promise.all(ids.map((id) => eva.sync.offerTalk(id, ['max-line'])));
  const got = async () => (await Promise.all(ids.map((id) => max.graph.arrivals.read(id)))).filter(Boolean).length;
  try {
    await until(async () => (await got()) === ids.length, 45_000);
  } finally {
    await line.stop();
    process.stdout.write(`${await got()} Talks in ${Date.now() - started} ms, ${JSON.stringify(line.carried)}, ${Math.round(line.carried.chars / ids.length)} chars per Talk\n`);
  }
});
