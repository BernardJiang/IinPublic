/** @jest-environment node */

// BUG-53: an entry and the question for it are both lost while a link is being replaced, and more
// Talks keep coming. Each of them put off asking again and doubled the wait, so the entry (and all
// behind it) stayed away until half a minute after the last one, or until the next connection.
import Gun from 'gun';
import { installSharingPolicy } from '../../core/sharing-policy';
import { device, installMemoryStore, tennis, until } from '../support/graph-sync-devices';

type Device = Awaited<ReturnType<typeof device>>;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

jest.setTimeout(60_000);
beforeAll(() => { installSharingPolicy(Gun); installMemoryStore(Gun); });

/** A failed test leaves its line up; Jest would then never end. */
const open: Array<() => void> = [];
afterEach(() => { for (const stop of open.splice(0)) stop(); });

/** A direct line between two devices that loses the frames `lose` names. */
async function line(a: Device, b: Device, lose: (from: Device, frame: any) => boolean): Promise<void> {
  let running = true;
  open.push(() => { running = false; });
  await Promise.all([a.sync.open(b.userId), b.sync.open(a.userId)]);
  const carry = async (from: Device, to: Device) => {
    while (running) {
      for (const { raw } of await from.sync.pull(0)) if (!lose(from, JSON.parse(raw))) to.sync.hear(from.userId, raw);
      await pause(5);
    }
  };
  void carry(a, b);
  void carry(b, a);
}

async function offer(from: Device, to: Device, name: string): Promise<string> {
  const talk = tennis(`Walk ${name}`);
  talk.questions[0]!.text = `Would you join the walk to ${name}?`;
  const id = await from.graph.talks.create(talk);
  await from.sync.offerTalk(id, [to.userId]);
  return id;
}
const holds = async (who: Device, id: string) => Boolean(await who.graph.arrivals.read(id));

describe('an entry lost while more keep coming', () => {
  it('is asked for again in between, not only once they have stopped', async () => {
    const [nia, oto] = [await device('nia-gap'), await device('oto-gap')];
    let entryLost = 0;
    const asked: number[] = [];
    await line(nia, oto, (from, frame) => {
      if (from === nia) return frame.t === 'log' && frame.from === 1 && entryLost++ === 0;
      if (frame.t !== 'hi' || frame.next !== 1) return false;
      asked.push(Date.now());
      return asked.length === 1; // the first question is lost too
    });
    const first = await offer(nia, oto, 'the lake');
    await until(() => holds(oto, first));

    const lost = await offer(nia, oto, 'the mill');
    let arrivedAfter = 0;
    for (let more = 1; more <= 20; more += 1) {
      await offer(nia, oto, `hill ${more}`);
      if (!arrivedAfter && await holds(oto, lost)) arrivedAfter = more;
      await pause(250);
    }
    expect(entryLost).toBeGreaterThan(0);
    expect(asked.length).toBeGreaterThan(1);
    // Asked again about a second after the first time: long before the last of them.
    expect(arrivedAfter).toBeGreaterThan(0);
    expect(arrivedAfter).toBeLessThan(12);
  });
});
