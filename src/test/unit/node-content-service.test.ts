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
import { WebContentNodeService } from '../../web/services/web-content-node-service';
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
      },
      pins: {
        add: async function* (cid) { disk.pins.add(String(cid)); yield cid; },
        rm: async function* (cid) { disk.pins.delete(String(cid)); yield cid; },
        isPinned: async (cid) => disk.pins.has(String(cid)),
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
    page.unpinTalkAttachments('t2');
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(disk.pins.has(published.cid)).toBe(false);

    await after.wipe();
    expect(fs.existsSync(path.join(dataDir, 'ipfs'))).toBe(false);
  });
});
