/** OPEN-91 P5: the device core hosted by the embedded node, and the move from the WebView's worker. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { forgetDeviceSouls, localNodeToken, registerCoreRoutes, waitForRadiskTestBatches } from '../../server/routes/core-routes';
import { PeerHostService } from '../../node-app/peer-host-service';
import { CoreRuntime } from '../../core/core-runtime';
import { NEARBY_V3_STORAGE_KEY } from '../../core/nearby-v3-service';
import { PROTOCOL_MANIFEST_CHECKPOINT_STORAGE_KEY } from '../../shared/protocol-manifest-controller';
import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import { migrateWorkerCoreToNode, type CoreRequester } from '../../web/services/node-core-link';

const TOKEN = 'a'.repeat(64);

describe('the node core route', () => {
  function app() {
    const server = express();
    server.use(express.json());
    // A Gun stand-in is enough here: the route only builds the handler over it.
    registerCoreRoutes(server, { get: () => ({ once: () => undefined }) }, TOKEN, '/nonexistent-data-dir');
    return server;
  }

  it('does not exist without the shell’s secret, or with a wrong one', async () => {
    await request(app()).post('/api/core').send({ request: { name: 'exchanges.snapshot' } }).expect(404);
    await request(app()).post('/api/core').set('authorization', `Bearer ${'b'.repeat(64)}`).send({ request: { name: 'exchanges.snapshot' } }).expect(404);
  });

  it('answers with the secret (a fresh node: empty until its first write)', async () => {
    const response = await request(app()).post('/api/core').set('authorization', `Bearer ${TOKEN}`).send({ request: { name: 'exchanges.snapshot' } }).expect(200);
    expect(response.body).toEqual({ ok: true, value: [] });
    const bad = await request(app()).post('/api/core').set('authorization', `Bearer ${TOKEN}`).send({ request: { name: 'nope' } }).expect(400);
    expect(bad.body.ok).toBe(false);
  });

  it('keeps waiting-question reads compatible and permits only authenticated long polls', async () => {
    const server = express();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-node-waiting-'));
    const host = registerCoreRoutes(server, {}, TOKEN, dataDir, { peerHostApiBase: 'http://127.0.0.1:1' });
    try {
      await request(server).get('/api/peer/waiting').query({ since: 0, waitMs: 240_000 })
        .timeout(1_000).expect(200, { count: 0, latestAt: 0, matches: 0, matchedAt: 0 });
      await request(server).get('/api/peer/waiting').set('Authorization', `Bearer ${TOKEN}`)
        .query({ since: 0, waitMs: 5 }).expect(200, { count: 0, latestAt: 0, matches: 0, matchedAt: 0 });
      // Who matched is only for the app itself: any app on the phone can reach this address.
      const lastMatch = { userId: 'bob', talkId: 't1', people: 1 };
      jest.spyOn(PeerHostService.prototype, 'lastMatch').mockReturnValue(lastMatch);
      expect((await request(server).get('/api/peer/waiting').expect(200)).body).not.toHaveProperty('lastMatch');
      expect((await request(server).get('/api/peer/waiting').set('Authorization', `Bearer ${TOKEN}`).expect(200)).body).toMatchObject({ lastMatch });
    } finally {
      jest.restoreAllMocks();
      await host.wipe();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('forgets the device on a test wipe: its own cached souls go, shared ones stay (phone-path reset)', async () => {
    const server = express();
    server.use(express.json());
    const gun = { get: () => ({ once: () => undefined }), _: { next: { local: {}, 'local/device/x': {}, 'users/u1/private': {}, 'users/u1': {}, 'public/cards': {}, talks: {}, unreviewed: {}, '~pub/answers/private': {} } } };
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-node-host-'));
    try {
      fs.mkdirSync(path.join(dataDir, 'radata'));
      fs.writeFileSync(path.join(dataDir, 'radata', '!'), 'previous user');
      const core = registerCoreRoutes(server, gun, TOKEN, dataDir);
      await core.wipe();
      // Unknown/legacy Talk roots and signed private answer memory are device-local too.
      expect(Object.keys(gun._.next).sort()).toEqual(['public/cards', 'users/u1']);
      // The previous user's files are gone too; the store folder stays for the next write.
      expect(fs.readdirSync(path.join(dataDir, 'radata'))).toEqual([]);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
    const response = await request(server).post('/api/core').set('authorization', `Bearer ${TOKEN}`).send({ request: { name: 'exchanges.snapshot' } }).expect(200);
    expect(response.body.value).toEqual([]);
  });

  it('erases the device core for the page with the secret, and not without it (Settings → Erase)', async () => {
    const server = express();
    server.use(express.json());
    const gun = { get: () => ({ once: () => undefined }), _: { next: { 'local/collections/myTalks': {}, 'public/cards': {} } } };
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-node-erase-'));
    try {
      fs.mkdirSync(path.join(dataDir, 'radata'));
      fs.writeFileSync(path.join(dataDir, 'radata', '!'), 'previous person');
      let alsoWiped = 0;
      registerCoreRoutes(server, gun, TOKEN, dataDir, { alsoWipe: async () => { alsoWiped += 1; } });
      await request(server).post('/api/core/erase').expect(404);
      await request(server).post('/api/core/erase').set('authorization', `Bearer ${'b'.repeat(64)}`).expect(404);
      expect(fs.readdirSync(path.join(dataDir, 'radata'))).toEqual(['!']);
      const erased = await request(server).post('/api/core/erase').set('authorization', `Bearer ${TOKEN}`).expect(200);
      expect(erased.body).toEqual({ ok: true });
      expect(fs.readdirSync(path.join(dataDir, 'radata'))).toEqual([]);
      expect(Object.keys(gun._.next)).toEqual(['public/cards']);
      expect(alsoWiped).toBe(1);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('joins simultaneous erase requests and fences writes until the new host is ready', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-wipe-'));
    const file = path.join(dataDir, 'peer-host-storage.json');
    const resume = path.join(dataDir, 'peer-host-resume.json');
    const trust = { [PROTOCOL_MANIFEST_CHECKPOINT_STORAGE_KEY]: 'trust-checkpoint' };
    fs.writeFileSync(file, JSON.stringify({ ...trust, [NEARBY_V3_STORAGE_KEY]: 'private-list' }));
    fs.writeFileSync(resume, 'old identity');
    const alsoWipe = jest.fn(async () => undefined);
    const gun = { _: { opt: {} } };
    const host = registerCoreRoutes(express(), gun, TOKEN, dataDir, { alsoWipe, peerHostApiBase: 'http://127.0.0.1:1' });
    const reset = jest.fn();
    host.subscribe(reset);
    try {
      const before = await host.request({ name: 'peer.events', waitMs: 0 }) as { epoch: string };
      const erase = host.wipe();
      expect(host.wipe()).toBe(erase);
      await expect(host.request({ name: 'collection.upsert', collection: 'settings', entries: { stale: true } }))
        .rejects.toThrow('erase in progress');
      await expect(host.request({ name: 'peer.events', waitMs: 0 })).rejects.toThrow('erase in progress');
      await erase;
      expect(alsoWipe).toHaveBeenCalledTimes(1);
      expect(reset).toHaveBeenCalledTimes(1);
      expect(reset).toHaveBeenCalledWith({ revision: 1, targets: ['*'], reset: true });
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(trust);
      expect(fs.existsSync(resume)).toBe(false);
      const after = await host.request({ name: 'peer.events', waitMs: 0 }) as { epoch: string; events: unknown[] };
      expect(after.epoch).not.toBe(before.epoch);
      expect(after.events).toEqual([]);
      expect(await host.request({ name: 'collection.snapshot', collection: 'settings' })).toEqual({});
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('keeps the disk and core intact when an old write cannot drain', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-busy-'));
    const file = path.join(dataDir, 'radata', 'old');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, 'old record');
    const host = registerCoreRoutes(express(), {}, TOKEN, dataDir);
    const settled = jest.spyOn(CoreRuntime.prototype, 'settled').mockResolvedValueOnce(false);
    try {
      await expect(host.wipe()).rejects.toThrow('timed out');
      expect(fs.readFileSync(file, 'utf8')).toBe('old record');
      expect(host.snapshotReset().revision).toBe(0);
      await expect(host.request({ name: 'core.capabilities' })).resolves.toHaveProperty('features');
    } finally {
      settled.mockRestore();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('takes the secret from the shell only when it is long enough', () => {
    expect(localNodeToken({ IINPUBLIC_CORE_TOKEN: 'short' })).toBe('');
    expect(localNodeToken({ IINPUBLIC_BACKGROUND_AGENT_TOKEN: TOKEN })).toBe(TOKEN);
    expect(localNodeToken({ IINPUBLIC_CORE_TOKEN: TOKEN, IINPUBLIC_BACKGROUND_AGENT_TOKEN: 'x'.repeat(40) })).toBe(TOKEN);
  });

  it('waits for queued Radisk writes, including a batch queued while the first flushes', async () => {
    type Ack = (error?: unknown) => void;
    const first: Ack[] = [];
    const second: Ack[] = [];
    const rad: { disk: Record<string, { Q: Ack[] }> } = { disk: { first: { Q: first } } };
    let finished = false;
    const waiting = waitForRadiskTestBatches(rad, 1000).then(() => { finished = true; });
    expect(first).toHaveLength(1);
    delete rad.disk.first;
    rad.disk.second = { Q: second };
    first[0]!();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(finished).toBe(false);
    expect(second).toHaveLength(1);
    delete rad.disk.second;
    second[0]!();
    await waiting;
    expect(finished).toBe(true);
  });

  it('fails a test reset when a Radisk batch never acknowledges', async () => {
    await expect(waitForRadiskTestBatches({ disk: { page: { Q: [] } } }, 10)).rejects.toThrow('timed out');
  });

  it('fails a test reset when a queued Radisk write fails', async () => {
    const queue: Array<(error?: unknown) => void> = [];
    const waiting = waitForRadiskTestBatches({ disk: { page: { Q: queue } } }, 1000);
    queue[0]!('disk error');
    await expect(waiting).rejects.toThrow('Radisk test reset write failed: disk error');
  });
});

describe('moving the core from the WebView worker to the node', () => {
  const requester = (handle: ReturnType<typeof createCoreHandler>): CoreRequester => (r) => handle(r);

  it('copies what the node lacks once, keeps what it has, and marks it done', async () => {
    const worker = createCoreHandler(memoryGraphStore());
    const node = createCoreHandler(memoryGraphStore());
    await worker({ name: 'collection.upsert', collection: 'myTalks', entries: { t1: { title: 'old' }, t2: { title: 'two' } } });
    await worker({ name: 'exchanges.upsert', records: [{ peerId: 'ann', talkId: 't1', direction: 'sent', outcome: 'match', date: '2026-10-26T00:00:00Z', peerName: 'Ann', title: 'x' } as never] });
    await node({ name: 'collection.upsert', collection: 'myTalks', entries: { t1: { title: 'newer on the node' } } });

    expect(await migrateWorkerCoreToNode(requester(worker), requester(node))).toEqual({ migrated: true, records: 2 });
    expect(await node({ name: 'collection.snapshot', collection: 'myTalks' })).toEqual({ t1: { title: 'newer on the node' }, t2: { title: 'two' } });
    expect(await node({ name: 'exchanges.snapshot' })).toHaveLength(1);

    await worker({ name: 'collection.upsert', collection: 'myTalks', entries: { t3: {} } });
    expect(await migrateWorkerCoreToNode(requester(worker), requester(node))).toEqual({ migrated: false, records: 0 });
  });
});

// 2026-12-02 (phone-path/14 after /13 under test:all): the clear route empties `gun._.graph`, then
// the wipe waits a second for disk batches; the old core's records that came back into the graph in
// that second were never swept, and the next user's core started as the previous user.
describe('forgetDeviceSouls', () => {
  it('drops device-only souls from both the graph and the chain cache, keeping shared ones', () => {
    const graph: Record<string, unknown> = { 'local/identity': {}, 'users/u1': {} };
    const next: Record<string, unknown> = { 'local/identity': {}, 'users/u1': {} };
    forgetDeviceSouls({ _: { graph, next } });
    expect(Object.keys(graph)).toEqual(['users/u1']);
    expect(Object.keys(next)).toEqual(['users/u1']);
    expect(() => forgetDeviceSouls({})).not.toThrow();
  });
});

