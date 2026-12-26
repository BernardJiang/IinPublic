/** @jest-environment node */

// A device restored from a backup file (BUG-8): the backup may be older than what the others hold. My log
// with each person is numbered and each entry names the one before, so going on from an old copy would
// give them an entry that does not follow, and they would refuse my log for good.
import Gun from 'gun';
import { installSharingPolicy } from '../../core/sharing-policy';
import { crypto, device, installMemoryStore, tennis, until } from '../support/graph-sync-devices';

type Device = Awaited<ReturnType<typeof device>>;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

jest.setTimeout(60_000);
beforeAll(() => { installSharingPolicy(Gun); installMemoryStore(Gun); });

/** A direct line between two devices; `cut` ends it. */
async function line(a: Device, b: Device): Promise<{ cut: () => Promise<void> }> {
  let running = true;
  const carry = async (from: Device, to: Device) => {
    while (running) {
      for (const { raw } of await from.sync.pull(0)) to.sync.hear(from.userId, raw);
      await pause(5);
    }
  };
  await Promise.all([a.sync.open(b.userId), b.sync.open(a.userId)]);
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
const restored = async (backup: ReturnType<Device['backup']>, userId: string) => {
  await pause(5);
  const at = Date.now();
  await pause(5);
  return device(userId, crypto, { restoredAt: at }, backup);
};

it('goes on after what the other person already read, with a backup older than that', async () => {
  const [eva, max] = [await device('eva-old'), await device('max-old')];
  const first = await line(eva, max);
  const before = await offer(eva, max, 'the lake');
  const theirs = await offer(max, eva, 'the harbor');
  await until(async () => await holds(max, before) && await holds(eva, theirs) && eva.sync.owed().length === 0 && max.sync.owed().length === 0);
  const backup = eva.backup();
  // Written after the backup was made: the restored device knows nothing of these.
  const lost = [await offer(eva, max, 'the hill'), await offer(eva, max, 'the bridge')];
  const missed = await offer(max, eva, 'the mill');
  await until(async () => await holds(max, lost[1]!) && await holds(eva, missed) && eva.sync.owed().length === 0 && max.sync.owed().length === 0);
  await first.cut();

  const back = await restored(backup, 'eva-old');
  expect(await holds(back, theirs)).toBe(true);
  // Two entries written before anyone is there, with the numbers the lost ones had.
  const apart = [await offer(back, max, 'the tower'), await offer(back, max, 'the garden'), await offer(back, max, 'the station')];
  const second = await line(back, max);
  await until(async () => (await Promise.all(apart.map((id) => holds(max, id)))).every(Boolean));
  const linked = await offer(back, max, 'the market');
  await until(async () => await holds(max, linked) && back.sync.owed().length === 0);
  // What reached the old copy after the backup comes again.
  await until(() => holds(back, missed));
  expect(await max.sync.status('eva-old')).not.toHaveProperty('broken');
  expect(max.events.filter(([kind]) => kind === 'talk').map(([, id]) => id)).toEqual([before, ...lost, ...apart, linked]);
  await second.cut();
  // And after the next break as well.
  const third = await line(back, max);
  const later = await offer(back, max, 'the island');
  await until(() => holds(max, later));
  await third.cut();
});

it('simply goes on when nothing happened after the backup', async () => {
  const [eva, max] = [await device('eva-move'), await device('max-move')];
  const first = await line(eva, max);
  const before = await offer(eva, max, 'the lake');
  await until(async () => await holds(max, before) && eva.sync.owed().length === 0);
  await first.cut();
  const waiting = await offer(eva, max, 'the hill');
  const back = await restored(eva.backup(), 'eva-move');
  expect(back.sync.owed()).toEqual(['max-move']);
  const after = await offer(back, max, 'the tower');
  const second = await line(back, max);
  await until(async () => await holds(max, waiting) && await holds(max, after) && back.sync.owed().length === 0);
  expect(max.events.filter(([kind]) => kind === 'talk').map(([, id]) => id)).toEqual([before, waiting, after]);
  expect(await max.sync.status('eva-move')).not.toHaveProperty('broken');
  await second.cut();
});

it('reaches a person first met after the backup, and one never met', async () => {
  const [eva, max, ada] = [await device('eva-new'), await device('max-new'), await device('ada-new')];
  await eva.graph.talks.create(walk('the lake'));
  const backup = eva.backup();
  const first = await line(eva, max);
  const lost = [await offer(eva, max, 'the hill'), await offer(eva, max, 'the bridge')];
  await until(async () => await holds(max, lost[1]!) && eva.sync.owed().length === 0);
  await first.cut();
  const back = await restored(backup, 'eva-new');
  for (const peer of [max, ada]) {
    const link = await line(back, peer);
    const ids = [await offer(back, peer, 'the tower'), await offer(back, peer, 'the garden'), await offer(back, peer, 'the station')];
    await until(async () => (await Promise.all(ids.map((id) => holds(peer, id)))).every(Boolean) && back.sync.owed().length === 0);
    expect(await peer.sync.status('eva-new')).not.toHaveProperty('broken');
    await link.cut();
  }
});
