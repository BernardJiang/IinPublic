/** @jest-environment node */
/**
 * The device graph's RAM copy (`gunNodeStore(..., { cacheInRam: true })`, five-phone starter tags
 * 2026-11-21): repeat reads come from RAM, a write through the store updates the copy, and a write
 * by anything else (the page, a test, a peer) evicts it, so no read is stale. Runs over real Radisk
 * in a child process, as on the phone (Jest's sandbox does not load Gun's storage plugins).
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
console.log = () => {};
const Gun = require('gun');
const { gunNodeStore } = require(${JSON.stringify(path.join(ROOT, 'src/core/device-graph/node-store.ts'))});
const dir = process.argv[2];
const gun = Gun({ file: dir + '/radata', peers: [], multicast: false, axe: false, localStorage: false, WebSocket: function () {} });
let reads = 0;
const realGet = gun.get.bind(gun);
// Writes Gun applies late (a busy browser's Gun): the next store writes wait these many ms first.
const putDelays = [];
const counted = Object.assign(Object.create(Object.getPrototypeOf(gun)), gun, { _: gun._, get: (soul) => {
  reads += 1;
  const ref = realGet(soul);
  if (!putDelays.length) return ref;
  const delay = putDelays.shift();
  return Object.assign(Object.create(ref), { put: (value, cb) => { setTimeout(() => ref.put(value, cb), delay); return ref; } });
} });
const store = gunNodeStore(counted, { missWaitMs: 0, cacheInRam: true });
const settle = () => new Promise((r) => setTimeout(r, 400));
const direct = (soul, v) => new Promise((ok) => gun.get(soul).put(v, () => ok()));
(async () => {
  const out = {};
  // 1. Repeat reads from RAM; own writes merged.
  await store.put('local/ix/a', { x: 1 });
  out.first = await store.get('local/ix/a');
  const before = reads;
  out.again = await store.get('local/ix/a');
  out.readsForRepeat = reads - before;
  await store.put('local/ix/a', { y: 2 });
  out.merged = await store.get('local/ix/a');
  // 2. Absent, until someone writes it.
  out.absent = await store.get('local/ix/deleted/t1');
  await direct('local/ix/deleted/t1', { ev: { '#': 'local/ev/1' } });
  await settle();
  out.created = await store.get('local/ix/deleted/t1');
  // 3. Someone else's write evicts: directly, then from a peer.
  await store.put('local/conv/c', { lastMessage: 'one' });
  await store.get('local/conv/c');
  await direct('local/conv/c', { lastMessage: 'tampered' });
  await settle();
  out.tampered = (await store.get('local/conv/c')).lastMessage;
  gun._.on('in', { '#': 'peer-1', put: { 'local/conv/c': { _: { '#': 'local/conv/c', '>': { lastMessage: Date.now() } }, lastMessage: 'from peer' } } });
  await settle();
  out.fromPeer = (await store.get('local/conv/c')).lastMessage;
  // 4. A read that overlapped a write is not kept.
  await direct('local/ix/b', { v: 'old' });
  const pending = store.get('local/ix/b');
  await direct('local/ix/b', { v: 'new' });
  await pending;
  await settle();
  out.overlap = (await store.get('local/ix/b')).v;
  // 5. Gun reports my earlier write after my newer one is in the copy (05b, 2026-11-23: an edited
  // Talk read as its old version): the copy is dropped, and the read must still see the newer write.
  await store.put('local/mine/talk/t', { latest: { '#': 'local/ev/v0' } });
  await settle();
  await store.get('local/mine/talk/t');
  putDelays.push(30, 600);
  await store.put('local/mine/talk/t', { latest: { '#': 'local/ev/v1' } });
  await store.put('local/mine/talk/t', { latest: { '#': 'local/ev/v2' } });
  await new Promise((r) => setTimeout(r, 150));
  out.pendingWrite = (await store.get('local/mine/talk/t')).latest;
  await new Promise((r) => setTimeout(r, 700));
  out.afterGun = (await store.get('local/mine/talk/t')).latest;
  // 6. A record under an id just made is in RAM from its write on.
  store.created('local/ev/new');
  await store.put('local/ev/new', { when: 7 });
  const beforeNew = reads;
  out.created1 = await store.get('local/ev/new');
  out.readsForCreated = reads - beforeNew;
  // 7. A read that ends before Gun has applied my first write to a node is not kept (2026-12-22: a
  // C10's list of events stayed empty until a restart, and every entry added later was hidden too).
  putDelays.push(150);
  await store.put('local/ix/day', { h1: { '#': 'local/ix/day/h1' } });
  await store.get('local/ix/day');
  await store.put('local/ix/day', { h2: { '#': 'local/ix/day/h2' } });
  await settle();
  out.lateFirstWrite = await store.get('local/ix/day');
  const beforeLate = reads;
  await store.get('local/ix/day');
  out.readsAfterLate = reads - beforeLate;
  process.stdout.write(JSON.stringify(out));
  setTimeout(() => process.exit(0), 300);
})();
`;

describe('device graph RAM cache', () => {
  it('serves repeat reads from RAM, keeps its own writes, and never returns a stale copy', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ram-cache-'));
    const script = path.join(dir, 'run.cjs');
    fs.writeFileSync(script, SCRIPT);
    try {
      const raw = execFileSync(process.execPath, ['--import', 'tsx', script, dir], {
        cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const out = JSON.parse(raw);
      expect(out.first).toEqual({ x: 1 });
      expect(out.again).toEqual({ x: 1 });
      expect(out.readsForRepeat).toBe(0);
      expect(out.merged).toEqual({ x: 1, y: 2 });
      expect(out.absent).toBeNull();
      expect(out.created).toEqual({ ev: { '#': 'local/ev/1' } });
      expect(out.tampered).toBe('tampered');
      expect(out.fromPeer).toBe('from peer');
      expect(out.overlap).toBe('new');
      expect(out.pendingWrite).toEqual({ '#': 'local/ev/v2' });
      expect(out.afterGun).toEqual({ '#': 'local/ev/v2' });
      expect(out.created1).toEqual({ when: 7 });
      expect(out.readsForCreated).toBe(0);
      expect(out.lateFirstWrite).toEqual({ h1: { '#': 'local/ix/day/h1' }, h2: { '#': 'local/ix/day/h2' } });
      expect(out.readsAfterLate).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
