/**
 * The IPFS content service in the app's node (REQ-MOBILE-BG-02, §25.4): the page publishes and
 * fetches through it, encryption stays in the page, and pinned blocks stay with the node — on its
 * disk, available after a restart, gone after Erase.
 */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
// The page's service first: it loads `gun` before `gun/sea`, which is how SEA attaches to Gun.
import { TALK_DRAFT_FILES_PREFIX, WebContentNodeService } from '../../web/services/web-content-node-service';
import SEA from 'gun/sea';
import { ContentNodeService, type ContentCids, type ContentNode } from '../../node-app/content-node-service';

/** Helia as far as the service uses it, with its blocks and pins in maps shared across "restarts". */
function fakeHelia(disk: { blocks: Map<string, Uint8Array>; pins: Set<string> }, network = new Map<string, Uint8Array>()) {
  let started = 0;
  const factory = async (): Promise<ContentNode> => {
    started += 1;
    return {
      blockstore: {
        put: async (cid, bytes) => { disk.blocks.set(String(cid), bytes); },
        get: async (cid) => {
          const bytes = disk.blocks.get(String(cid)) ?? network.get(String(cid));
          if (!bytes) throw new Error('not found');
          disk.blocks.set(String(cid), bytes);
          return bytes;
        },
        has: async (cid) => disk.blocks.has(String(cid)),
        delete: async (cid) => {
          if (disk.pins.has(String(cid))) throw new Error('pinned'); // as Helia's store does
          disk.blocks.delete(String(cid));
        },
      },
      pins: {
        add: async function* (cid) { disk.pins.add(String(cid)); yield cid; },
        rm: async function* (cid) { disk.pins.delete(String(cid)); yield cid; },
        isPinned: async (cid) => disk.pins.has(String(cid)),
        ls: async function* () { yield* [...disk.pins].map((cid) => ({ cid })); },
      },
      stop: async () => undefined,
    };
  };
  return { factory, startedCount: () => started };
}

const cids = async (): Promise<ContentCids> => ({
  create: async (bytes) => `bafk${crypto.createHash('sha256').update(bytes).digest('hex')}`,
  parse: (cid) => {
    if (!cid.startsWith('bafk')) throw new Error('not a cid');
    return cid;
  },
});

describe('the content service in the app node', () => {
  let dataDir = '';
  beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-content-')); });
  afterEach(() => { fs.rmSync(dataDir, { recursive: true, force: true }); });

  test('the page publishes a private attachment through the node; the node keeps only ciphertext, pinned, and the page decrypts it', async () => {
    const disk = { blocks: new Map<string, Uint8Array>(), pins: new Set<string>() };
    const helia = fakeHelia(disk);
    const node = new ContentNodeService({ dataDir, factory: helia.factory, cids });
    const page = new WebContentNodeService(async () => { throw new Error('the page must not start its own Helia'); });
    page.useHost((request) => node.handle(request));

    const alice = await SEA.pair();
    const bob = await SEA.pair();
    const photo = new TextEncoder().encode('a private photo');
    const published = await page.publishAttachmentBytes({
      talkId: 't1',
      attachment: { cid: 'pending', name: 'p.jpg', mimeType: 'image/jpeg', sizeBytes: photo.length, enc: 'sea-pair' },
      bytes: photo,
      senderPair: alice as any,
      recipientEpub: bob.epub,
    });

    expect(disk.pins.has(published.cid)).toBe(true);
    expect(new TextDecoder().decode(disk.blocks.get(published.cid)!)).not.toContain('a private photo');
    expect(Buffer.from((await page.readLocalBlock(published.cid))!)).toEqual(Buffer.from(disk.blocks.get(published.cid)!));
    const opened = await page.fetchAttachmentBytes({ cid: published.cid, enc: 'sea-pair', senderEpub: alice.epub, recipientPair: bob as any });
    expect(new TextDecoder().decode(opened!)).toBe('a private photo');
    expect(helia.startedCount()).toBe(1);
  });

  test('a block another peer holds is fetched through the node; a local-only read does not go out', async () => {
    const network = new Map<string, Uint8Array>();
    const bytes = new TextEncoder().encode('public file');
    const cid = await (await cids()).create(bytes);
    network.set(cid, bytes);
    const node = new ContentNodeService({ dataDir, factory: fakeHelia({ blocks: new Map(), pins: new Set() }, network).factory, cids });
    const page = new WebContentNodeService(async () => ({}));
    page.useHost((request) => node.handle(request));

    expect(await page.readLocalBlock(cid)).toBeNull();
    expect(new TextDecoder().decode((await page.fetchAttachmentBytes({ cid, enc: 'none' }))!)).toBe('public file');
    expect(await page.readLocalBlock(cid)).not.toBeNull();
    expect(await page.readLocalBlock('not-a-cid')).toBeNull();
  });

  test('pinned content starts Helia at node start with no window; nothing pinned stays lazy; retraction unpins; Erase removes it', async () => {
    const disk = { blocks: new Map<string, Uint8Array>(), pins: new Set<string>() };
    const first = fakeHelia(disk);
    const before = new ContentNodeService({ dataDir, factory: first.factory, cids });
    before.startIfPinned(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(first.startedCount()).toBe(0);

    const page = new WebContentNodeService(async () => ({}));
    page.useHost((request) => before.handle(request));
    const published = await page.publishAttachmentBytes({
      talkId: 't2',
      attachment: { cid: 'pending', name: 'a.txt', mimeType: 'text/plain', sizeBytes: 3, enc: 'none' },
      bytes: 'abc',
      publicOptIn: true,
    });
    await before.stop();

    const restarted = fakeHelia(disk);
    const after = new ContentNodeService({ dataDir, factory: restarted.factory, cids });
    after.startIfPinned(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(restarted.startedCount()).toBe(1);
    expect(await after.status()).toMatchObject({ started: true });

    page.useHost((request) => after.handle(request));
    await page.unpinTalkAttachments('t2');
    expect(disk.pins.has(published.cid)).toBe(false);
    // Bitswap answers from the block store, pinned or not: the bytes must go too.
    expect(disk.blocks.has(published.cid)).toBe(false);
    // Nothing is shared any more: the next node start does not start Helia for it.
    await after.stop();
    const idle = fakeHelia(disk);
    new ContentNodeService({ dataDir, factory: idle.factory, cids }).startIfPinned(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(idle.startedCount()).toBe(0);

    await after.wipe();
    expect(fs.existsSync(path.join(dataDir, 'ipfs'))).toBe(false);
  });

  const publish = (page: WebContentNodeService, talkId: string, text: string) => page.publishAttachmentBytes({
    talkId,
    attachment: { cid: 'pending', name: 'a.txt', mimeType: 'text/plain', sizeBytes: text.length, enc: 'none' },
    bytes: text,
    publicOptIn: true,
  });

  test('a Talk turned off keeps its file for me but offers it to nobody, also after a restart; turned on, it is offered again', async () => {
    const disk = { blocks: new Map<string, Uint8Array>(), pins: new Set<string>() };
    let node = new ContentNodeService({ dataDir, factory: fakeHelia(disk).factory, cids });
    const page = new WebContentNodeService(async () => ({}));
    page.useHost((request) => node.handle(request));
    const { cid, ...file } = await publish(page, 't1', 'abc');

    await page.unpinTalkAttachments('t1', { keep: true });
    expect(disk.blocks.has(cid)).toBe(false); // bitswap has nothing to send
    expect(await node.get(cid, { localOnly: true })).toBeNull(); // nor does a DM request
    expect(new TextDecoder().decode((await page.readLocalBlock(cid))!)).toBe('abc'); // my own chat shows it

    await node.stop();
    node = new ContentNodeService({ dataDir, factory: fakeHelia(disk).factory, cids });
    page.pinTalkAttachments('t1', [{ cid, ...file }]);
    await page.settled();
    expect(disk.pins.has(cid)).toBe(true);
    expect(new TextDecoder().decode(disk.blocks.get(cid)!)).toBe('abc');

    // Turned off and then deleted: gone for good.
    await page.unpinTalkAttachments('t1', { keep: true });
    await page.unpinTalkAttachments('t1');
    expect(await page.readLocalBlock(cid)).toBeNull();
  });

  test('a file another Talk or chat still uses stays when one Talk is deleted', async () => {
    const disk = { blocks: new Map<string, Uint8Array>(), pins: new Set<string>() };
    const node = new ContentNodeService({ dataDir, factory: fakeHelia(disk).factory, cids });
    const page = new WebContentNodeService(async () => ({}));
    page.useHost((request) => node.handle(request));
    const { cid } = await publish(page, 't1', 'same photo');
    await publish(page, 'conv-1', 'same photo');
    await publish(page, 'conv-1', 'a second photo in the chat'); // does not replace the first
    await page.unpinTalkAttachments('t1');
    expect(disk.pins.has(cid)).toBe(true);
    await publish(page, 't2', 'same photo');
    await page.unpinTalkAttachments('conv-1');
    await page.unpinTalkAttachments('t2', { keep: true });
    expect(disk.blocks.has(cid)).toBe(false);
    expect(await page.readLocalBlock(cid)).not.toBeNull();
  });

  test('deleting my copy of a Talk keeps the file its author sent me, but no longer offers it', async () => {
    const disk = { blocks: new Map<string, Uint8Array>(), pins: new Set<string>() };
    const node = new ContentNodeService({ dataDir, factory: fakeHelia(disk).factory, cids });
    const bytes = new TextEncoder().encode('their photo');
    const cid = await node.cidOf(bytes);
    expect(await node.keepReceived(cid, new TextEncoder().encode('something else'))).toBe(false);
    expect(await node.keepReceived(cid, bytes)).toBe(true);
    const page = new WebContentNodeService(async () => ({}));
    page.useHost((request) => node.handle(request));
    // The copy carries the author's file; it has no record of its own here.
    await page.unpinTalkAttachments('my-copy', { attachments: [{ cid, name: 'p.png', mimeType: 'image/png', sizeBytes: bytes.length, enc: 'none' }] });
    expect(disk.blocks.has(cid)).toBe(false);
    expect(await page.readLocalBlock(cid)).toEqual(bytes);
  });

  test('the record a file had before its Talk was made does not keep it offered', async () => {
    const disk = { blocks: new Map<string, Uint8Array>(), pins: new Set<string>() };
    const node = new ContentNodeService({ dataDir, factory: fakeHelia(disk).factory, cids });
    const page = new WebContentNodeService(async () => ({}));
    page.useHost((request) => node.handle(request));
    // The editor stores the file first; the Talk gets its id after (talk-event-handlers.ts).
    const file = await publish(page, `${TALK_DRAFT_FILES_PREFIX}me:1`, 'menu');
    page.pinTalkAttachments('t1', [file]);
    await page.settled();
    await page.unpinTalkAttachments('t1', { keep: true });
    expect(disk.blocks.has(file.cid)).toBe(false);
    // One left by an earlier version of the app goes with the Talk too.
    const old = await publish(page, `${TALK_DRAFT_FILES_PREFIX}me:2`, 'old menu');
    await page.unpinTalkAttachments('t-old', { attachments: [old] });
    expect(disk.blocks.has(old.cid)).toBe(false);
  });

  test('a removal the node did not take is done when the node is back', async () => {
    const disk = { blocks: new Map<string, Uint8Array>(), pins: new Set<string>() };
    const node = new ContentNodeService({ dataDir, factory: fakeHelia(disk).factory, cids });
    const page = new WebContentNodeService(async () => ({}));
    page.useHost((request) => node.handle(request));
    const { cid } = await publish(page, 't1', 'abc');
    page.useHost(async () => { throw new Error('node restarting'); });
    await page.unpinTalkAttachments('t1');
    expect(disk.blocks.has(cid)).toBe(true);
    page.useHost((request) => node.handle(request));
    await page.settled();
    expect(disk.blocks.has(cid)).toBe(false);
  });
});
