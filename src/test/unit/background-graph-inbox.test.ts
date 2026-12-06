import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import SEA from 'gun/sea';
import { BackgroundGraphInbox, captureGraphPull } from '../../server/services/background-graph-inbox';
import { createPullBuffer, type GraphPull } from '../../core/device-graph/sync/graph-host';

describe('background graph handoff', () => {
  let directory: string;
  let pair: Awaited<ReturnType<typeof SEA.pair>>;
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'iinpublic-graph-inbox-'));
    pair = await SEA.pair();
  });
  afterEach(async () => { await fs.rm(directory, { recursive: true, force: true }); });

  const batch: GraphPull = {
    seq: 1,
    out: [{ to: 'peer', raw: 'private graph frame' }],
    events: [{ type: 'talk', talkId: 'talk', from: 'peer' }],
  };

  test('persists before acknowledging, recovers after restart and separates consumer completion', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    const acks: Array<number | undefined> = [];
    await captureGraphPull(inbox, 'core-1', async (ack) => { acks.push(ack); return batch; });
    expect(acks).toEqual([undefined]);
    const files = await fs.readdir(directory);
    const stored = await fs.readFile(path.join(directory, files[0]!), 'utf8');
    expect(stored).not.toContain('private graph frame');
    const restored = new BackgroundGraphInbox(directory, 'user', pair as any);
    await captureGraphPull(restored, 'core-1', async (ack) => { acks.push(ack); return { seq: 1, out: [], events: [] }; });
    expect(acks).toEqual([undefined, 1]);
    await restored.complete('core-1', 1, 'frames', [0]);
    expect(await restored.pending()).toMatchObject([{ frames: [], events: [{ index: 0, value: { talkId: 'talk' } }] }]);
    const restarted = new BackgroundGraphInbox(directory, 'user', pair as any);
    expect(await restarted.pending()).toHaveLength(1);
    await restarted.complete('core-1', 1, 'events', [0]);
    expect(await restarted.pending()).toMatchObject([{ frames: [], events: [], pageEvents: [{ index: 0 }] }]);
    await restarted.complete('core-1', 1, 'pageEvents', [0]);
    expect(await restarted.pending()).toEqual([]);
    expect(await restarted.cursor('core-1')).toBe(1);
  });

  test('retains a real graph pull buffer until the host inbox is committed', async () => {
    const buffer = createPullBuffer();
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    let pulls = 0;
    const graphPull = jest.fn(async (ack: number | undefined) => {
      pulls += 1;
      buffer.acknowledge(ack);
      return buffer.handOut(pulls === 1 ? batch.out : [], pulls === 1 ? batch.events : []);
    });
    const rename = jest.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('disk unavailable'));
    try { await expect(captureGraphPull(inbox, 'core-1', graphPull)).rejects.toThrow('disk unavailable'); }
    finally { rename.mockRestore(); }
    expect(buffer.held()).toBe(1);
    await captureGraphPull(inbox, 'core-1', graphPull);
    expect(buffer.held()).toBe(1);
    expect(graphPull).toHaveBeenCalledTimes(1);
    expect(await inbox.pending()).toHaveLength(1);
    await captureGraphPull(inbox, 'core-1', graphPull);
    expect(buffer.held()).toBe(0);
    expect(await inbox.pending()).toHaveLength(1);
  });

  test('does not reuse an old cursor after a core restart, and retains old pending work', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    await captureGraphPull(inbox, 'core-1', async () => batch);
    await inbox.activate('core-2');
    let ack: number | undefined = 99;
    await captureGraphPull(inbox, 'core-2', async (value) => { ack = value; return batch; });
    expect(ack).toBeUndefined();
    expect((await inbox.pending()).map((item) => item.generation)).toEqual(['core-1', 'core-2']);
    await expect(inbox.cursor('core-1')).rejects.toThrow('stale core generation');
  });

  test('does not advance the cursor when the encrypted inbox is full', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any, 160);
    await inbox.activate('core-1');
    const pull = jest.fn(async () => batch);
    await expect(captureGraphPull(inbox, 'core-1', pull)).rejects.toThrow('graph inbox full');
    await expect(captureGraphPull(inbox, 'core-1', pull)).rejects.toThrow('graph inbox full');
    expect(pull.mock.calls).toEqual([[undefined]]);
    expect(await inbox.pending()).toEqual([]);
  });

  test('refuses unsequenced or malformed batches without advancing the cursor', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    await expect(inbox.capture('core-1', { ...batch, seq: 0 })).rejects.toThrow('unsequenced');
    await expect(inbox.capture('core-1', { ...batch, out: [{ to: 'peer', raw: null as any }] })).rejects.toThrow('invalid graph batch');
    expect(await inbox.cursor('core-1')).toBeUndefined();
    expect(await inbox.pending()).toEqual([]);
  });

  test('retains the prior cursor if an atomic journal replacement fails', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    const rename = jest.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('disk unavailable'));
    try { await expect(inbox.capture('core-1', batch)).rejects.toThrow('disk unavailable'); }
    finally { rename.mockRestore(); }
    const restarted = new BackgroundGraphInbox(directory, 'user', pair as any);
    expect(await restarted.cursor('core-1')).toBeUndefined();
    expect(await restarted.pending()).toEqual([]);
    await restarted.capture('core-1', batch);
    expect(await restarted.cursor('core-1')).toBe(1);
  });

  test('serializes concurrent pulls and retries the captured cursor', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const acks: Array<number | undefined> = [];
    const first = captureGraphPull(inbox, 'core-1', async (ack) => { acks.push(ack); await gate; return batch; });
    const second = captureGraphPull(inbox, 'core-1', async (ack) => { acks.push(ack); return { seq: 1, out: [], events: [] }; });
    await new Promise((resolve) => setImmediate(resolve));
    expect(acks).toEqual([undefined]);
    release();
    await Promise.all([first, second]);
    expect(acks).toEqual([undefined, 1]);
    expect(await inbox.pending()).toHaveLength(1);
  });

  test('refuses a late batch after the host activates a different core', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const pulling = new Promise<void>((resolve) => { entered = resolve; });
    const old = captureGraphPull(inbox, 'core-1', async () => { entered(); await gate; return batch; });
    await pulling;
    await inbox.activate('core-2');
    release();
    await expect(old).rejects.toThrow('stale core generation');
    expect(await inbox.cursor('core-2')).toBeUndefined();
    expect(await inbox.pending()).toEqual([]);
  });

  test('isolates identities and refuses a corrupted journal', async () => {
    const inbox = new BackgroundGraphInbox(directory, 'user', pair as any);
    await inbox.activate('core-1');
    await inbox.capture('core-1', batch);
    expect(await new BackgroundGraphInbox(directory, 'other-user', pair as any).pending()).toEqual([]);
    const filename = (await fs.readdir(directory))[0]!;
    await fs.writeFile(path.join(directory, filename), 'corrupt');
    await expect(new BackgroundGraphInbox(directory, 'user', pair as any).pending()).rejects.toThrow('invalid encrypted graph inbox');
  });
});
