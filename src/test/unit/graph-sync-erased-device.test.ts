/** @jest-environment node */

// "Erase my data, keep my ID" (FEAT-14): the same person with an empty device. The log with each person is
// numbered and each entry names the one before, so starting again at 0 made the others refuse it for good,
// and their logs, read from the start, brought every erased Talk back.
import Gun from 'gun';
import { listSouls } from '../../core/gun-soul-list';
import { logPositionPrefix, readLogPositions, writeKeptLogs, type KeptLogs } from '../../core/device-graph/sync/kept-logs';
import { installSharingPolicy } from '../../core/sharing-policy';
import { crypto, device, installMemoryStore, tennis, until } from '../support/graph-sync-devices';

type Device = Awaited<ReturnType<typeof device>>;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

jest.setTimeout(60_000);
beforeAll(() => { installSharingPolicy(Gun); installMemoryStore(Gun); });

/** A failed test leaves its line up; Jest would then never end. */
const open: Array<() => void> = [];
afterEach(() => { for (const stop of open.splice(0)) stop(); });

/** A direct line between two devices; `cut` ends it. `lose` takes frames off the line. */
async function line(a: Device, b: Device, lose: (from: Device, frame: any) => boolean = () => false): Promise<{ cut: () => Promise<void> }> {
  let running = true;
  const carry = async (from: Device, to: Device) => {
    while (running) {
      for (const { raw } of await from.sync.pull(0)) if (!lose(from, JSON.parse(raw))) to.sync.hear(from.userId, raw);
      await pause(5);
    }
  };
  await Promise.all([a.sync.open(b.userId), b.sync.open(a.userId)]);
  open.push(() => { running = false; });
  const work = [carry(a, b), carry(b, a)];
  return { cut: async () => { running = false; await Promise.all(work); a.sync.close(b.userId); b.sync.close(a.userId); } };
}

const walk = (name: string) => {
  const talk = tennis(`Walk ${name}`);
  talk.questions[0]!.text = `Would you join the walk to ${name}?`;
  return talk;
};
async function offer(from: Device, to: Device, name: string): Promise<string> {
  const id = await from.graph.talks.create(walk(name));
  await from.sync.offerTalk(id, [to.userId]);
  return id;
}
const holds = async (who: Device, id: string) => Boolean(await who.graph.arrivals.read(id));
const talksFrom = (who: Device, from: string) => who.events.filter(([kind, , by]) => kind === 'talk' && by === from).map(([, id]) => id);
const settled = (a: Device, b: Device) => until(() => a.sync.owed().length === 0 && b.sync.owed().length === 0);

/** The device after the erase: the same keys, and of the records only where the logs stood. */
async function erased(old: Device): Promise<{ back: Device; kept: KeptLogs }> {
  old.sync.dispose();
  const { pair } = old.backup();
  const kept = await readLogPositions(old.store, await listSouls(old.gun, logPositionPrefix()), pair.epriv);
  const back = await device(old.userId, crypto, {}, { pair, graph: {}, saved: {} });
  await writeKeptLogs(back.store, kept);
  return { back, kept };
}

it('goes on with a person: nothing old comes back, and both sides get what is new', async () => {
  const [eva, max] = [await device('eva-e1'), await device('max-e1')];
  const first = await line(eva, max);
  const mine = [await offer(eva, max, 'the lake'), await offer(eva, max, 'the hill')];
  const theirs = [await offer(max, eva, 'the harbor'), await offer(max, eva, 'the mill')];
  await until(async () => await holds(max, mine[1]!) && await holds(eva, theirs[1]!));
  await settled(eva, max);
  await first.cut();
  // Written for me while I was away, and not read before the erase.
  const waiting = await offer(max, eva, 'the bridge');

  const { back, kept } = await erased(eva);
  // Whose logs they are is not to be seen in what stays.
  expect(JSON.stringify(kept)).not.toContain('max-e1');
  const apart = await offer(back, max, 'the tower');
  const second = await line(back, max);
  await until(async () => await holds(max, apart) && await holds(back, waiting));
  const [linked, answered] = [await offer(back, max, 'the garden'), await offer(max, back, 'the station')];
  await until(async () => await holds(max, linked) && await holds(back, answered));
  await settled(back, max);
  expect(talksFrom(back, 'max-e1')).toEqual([waiting, answered]);
  expect(talksFrom(max, 'eva-e1')).toEqual([...mine, apart, linked]);
  expect(await max.sync.status('eva-e1')).not.toHaveProperty('broken');
  expect(await back.sync.status('max-e1')).not.toHaveProperty('broken');
  await second.cut();
  // And after the next start of the app.
  await back.restartSync();
  const third = await line(back, max);
  const later = await offer(back, max, 'the island');
  await until(() => holds(max, later));
  await third.cut();
});

it('lets a person go on who had not read everything: what was erased is skipped', async () => {
  const [eva, max] = [await device('eva-e2'), await device('max-e2')];
  const first = await line(eva, max);
  const read = await offer(eva, max, 'the lake');
  await until(() => holds(max, read));
  await settled(eva, max);
  await first.cut();
  const unread = [await offer(eva, max, 'the hill'), await offer(eva, max, 'the bridge')];
  const { back } = await erased(eva);
  expect(back.sync.owed()).toEqual([]);
  const second = await line(back, max);
  const next = await offer(back, max, 'the tower');
  await until(() => holds(max, next));
  await settled(back, max);
  expect(talksFrom(max, 'eva-e2')).toEqual([read, next]);
  for (const id of unread) expect(await holds(max, id)).toBe(false);
  expect(await max.sync.status('eva-e2')).not.toHaveProperty('broken');
  await second.cut();
});

it('lets a person go on who has an offer of mine but not yet the Talk itself', async () => {
  const [eva, max] = [await device('eva-e3'), await device('max-e3')];
  // The Talk's content never arrives: they hold the entry and wait.
  const first = await line(eva, max, (from, frame) => from === eva && frame.t === 'blob');
  const stuck = await offer(eva, max, 'the lake');
  await until(async () => ((await max.sync.status('eva-e3')).theirHead ?? -1) >= 0);
  await pause(300);
  await first.cut();
  expect(await holds(max, stuck)).toBe(false);
  const { back } = await erased(eva);
  const second = await line(back, max);
  const next = await offer(back, max, 'the tower');
  await until(() => holds(max, next), 40_000);
  expect(await holds(max, stuck)).toBe(false);
  expect(await max.sync.status('eva-e3')).not.toHaveProperty('broken');
  await second.cut();
});

it('takes no harm from what others still say about erased Talks', async () => {
  const [eva, max] = [await device('eva-e4'), await device('max-e4')];
  const first = await line(eva, max);
  const mine = await offer(eva, max, 'the lake');
  const theirs = await offer(max, eva, 'the harbor');
  await until(async () => await holds(max, mine) && await holds(eva, theirs));
  await settled(eva, max);
  await first.cut();
  // While I am not there: an answer to my Talk, and their own Talk taken back.
  const talk = (await max.graph.arrivals.read(mine))!;
  await max.sync.sendAnswer(await max.graph.answers.answer({ talkId: mine, structure: talk, withUser: 'eva-e4', mode: 'manual', steps: [{ questionId: 'q_0', answerIds: ['a_0_1'] }] }));
  await max.sync.sendTalkDeletion(theirs, (await max.graph.talks.remove(theirs))!);
  const { back } = await erased(eva);
  const second = await line(back, max);
  const next = await offer(max, back, 'the mill');
  await until(() => holds(back, next));
  // That a Talk was taken back is noted (others may still pass it on), and that is all.
  expect(back.events.map(([kind, id]) => [kind, id])).toEqual([['talk-deleted', theirs], ['talk', next]]);
  expect(await holds(back, theirs)).toBe(false);
  expect(await back.graph.talks.read(mine)).toBeUndefined();
  await second.cut();
});

it('keeps the positions of people not met between two erases', async () => {
  const [eva, max, ada] = [await device('eva-e5'), await device('max-e5'), await device('ada-e5')];
  const ids: string[] = [];
  for (const peer of [max, ada]) {
    const link = await line(eva, peer);
    ids.push(await offer(eva, peer, 'the lake'), await offer(peer, eva, 'the harbor'));
    await until(async () => await holds(peer, ids.at(-2)!) && await holds(eva, ids.at(-1)!));
    await settled(eva, peer);
    await link.cut();
  }
  const once = (await erased(eva)).back;
  const between = await line(once, max);
  const met = await offer(once, max, 'the tower');
  await until(() => holds(max, met));
  await settled(once, max);
  await between.cut();
  const { back, kept } = await erased(once);
  expect(Object.keys(kept)).toHaveLength(2);
  for (const peer of [max, ada]) {
    const link = await line(back, peer);
    const last = await offer(back, peer, 'the garden');
    await until(() => holds(peer, last));
    await settled(back, peer);
    expect(await peer.sync.status('eva-e5')).not.toHaveProperty('broken');
    expect(talksFrom(back, peer.userId)).toEqual([]);
    await link.cut();
  }
});
