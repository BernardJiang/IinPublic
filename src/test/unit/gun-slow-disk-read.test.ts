/** @jest-environment node */

// A record whose storage answer comes in parts, or later than Gun's own memory, reads back whole.
// Found 2026-12-22 on real phones with 1,300 received Talks: the day's list spans two Radisk files;
// on a busy phone the second came more than 30 ms after the first, the reader took the first part
// for the whole record, and the RAM copy kept it (875, 819, 469 Talks listed after a restart; all
// 1,300 were on disk). Runs in a real Node child process over real Radisk with a slow disk.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
console.log = () => {};
const Gun = require('gun');
const fs = require('fs');
const rfs = require('gun/lib/rfs');
const { gunNodeStore } = require(${JSON.stringify(path.join(ROOT, 'src/core/device-graph/node-store.ts'))});
const file = process.argv[2] + '/radata';
const open = (delayMs) => {
  const disk = rfs({ file });
  const store = { ...disk, get: (name, cb) => disk.get(name, (err, data) => setTimeout(() => cb(err, data), delayMs)) };
  return Gun({ file, store, chunk: 16 * 1024, peers: [], multicast: false, axe: false, localStorage: false, WebSocket: function () {} });
};
const N = 900;
const key = (i) => 'entry-' + String(i).padStart(5, '0') + '-263a4dbe41488fb87214b0032339dbb9';
const mode = process.argv[3];
const count = (node) => (node ? Object.keys(node).length : null);
(async () => {
  const out = {};
  if (mode === 'write') {
    const w = open(0);
    const all = Object.fromEntries(Array.from({ length: N }, (_, i) => [key(i), { '#': 'ev/' + key(i) }]));
    await new Promise((ok) => w.get('local/ix/list').put(all, ok));
    await new Promise((r) => setTimeout(r, 300));
    const directory = fs.readFileSync(file + '/%1C');
    await new Promise((ok) => w.get('local/ix/other').put(all, ok));
    await new Promise((r) => setTimeout(r, 500));
    const names = fs.readdirSync(file);
    out.files = names.length;
    // Radisk's directory of its files names each of them (a file it leaves out is out of reach).
    const listed = new Set();
    (function walk(tree, pre) {
      for (const [k, v] of Object.entries(tree)) if (k === '') { if (v) listed.add(pre); } else if (v && typeof v === 'object') walk(v, pre + k);
    })(JSON.parse(fs.readFileSync(file + '/%1C', 'utf8')), '');
    out.unlisted = names.map((name) => decodeURIComponent(name)).filter((name) => name !== String.fromCharCode(28) && !listed.has(name)).length;
    // What a phone killed at the wrong moment had: a directory older than the files.
    if (process.argv[4] === 'old-directory') fs.writeFileSync(file + '/%1C', directory);
  } else if (mode === 'give-up') {
    // The disk needs longer than a read waits (400 ms), and a new entry is already in memory: a
    // read after the one that gave up is told "no answer" too, or gets the whole record.
    const store = gunNodeStore(open(300), { missWaitMs: 0, getTimeoutMs: 400, cacheInRam: false });
    await store.put('local/ix/list', { new: 1 });
    out.reads = [];
    for (let i = 0; i < 12; i += 1) out.reads.push(await store.get('local/ix/list').then(count, () => 'no answer'));
  } else if (mode === 'frozen') {
    // The phone stands still for longer than the limit just before the answer: that is not a miss.
    const store = gunNodeStore(open(60), { missWaitMs: 0, getTimeoutMs: 1000, cacheInRam: false });
    const read = store.get('local/ix/list').then(count, () => 'no answer');
    setTimeout(() => { const until = Date.now() + 1500; while (Date.now() < until); }, 100);
    out.read = await read;
  } else {
    const store = gunNodeStore(open(120), { missWaitMs: 0, cacheInRam: mode === 'ram' });
    // 1. In parts: every file takes 120 ms.
    out.parts = [count(await store.get('local/ix/list')), count(await store.get('local/ix/list'))];
    // 2. A new entry is in memory before the old ones were read.
    await store.put('local/ix/other', { new: 1 });
    out.written = count(await store.get('local/ix/other'));
    // 3. Absent is still absent, and does not wait for the timeout.
    const t = Date.now();
    out.absent = [await store.get('local/ix/none'), Date.now() - t < 3000];
  }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
})().catch((e) => { process.stdout.write(JSON.stringify({ error: String(e) })); process.exit(1); });
`;

function inFolder(check: (run: (mode: string, ...more: string[]) => any) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-disk-'));
  const script = path.join(dir, 'run.cjs');
  fs.writeFileSync(script, SCRIPT);
  try {
    const run = (mode: string, ...more: string[]) => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', script, dir, mode, ...more], {
      cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
    }));
    check(run);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Each step is a process of its own, as after a restart: Radisk keeps what it read for the process.
const WHOLE = { parts: [900, 900], written: 901, absent: [null, true] };

it('reads a record whole from a slow disk: in parts, and with a newer entry already in memory', () => {
  inFolder((run) => {
    const written = run('write');
    expect(written.files).toBeGreaterThan(5);
    // Files made at almost the same time: an older directory must not be the last one written.
    expect(written.unlisted).toBe(0);
    expect(run('ram')).toEqual(WHOLE);
    expect(run('plain')).toEqual(WHOLE); // also sees the entry the run before wrote
  });
}, 70_000);

it('a read after one that gave up does not take what is in memory for the whole record', () => {
  inFolder((run) => {
    run('write');
    const { reads } = run('give-up');
    expect(reads[0]).toBe('no answer');
    expect(reads.at(-1)).toBe(901);
    expect(reads.filter((read: unknown) => read !== 'no answer' && read !== 901)).toEqual([]);
  });
}, 70_000);

it('does not count time the phone stood still as waiting for the disk', () => {
  inFolder((run) => {
    run('write');
    expect(run('frozen')).toEqual({ read: 900 });
  });
}, 70_000);

it('finds files again that the directory on disk does not name', () => {
  inFolder((run) => {
    run('write', 'old-directory');
    expect(run('ram')).toEqual(WHOLE);
    expect(run('plain')).toEqual(WHOLE);
  });
}, 70_000);
