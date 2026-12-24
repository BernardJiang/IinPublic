/** @jest-environment node */

// Gun throws away a storage answer that comes after it stopped waiting (`opt.lack`, 9 s), and never asks
// for that record again. Written meanwhile, as an arriving Talk does, it then counted as still loading
// for good: five received Talks were on disk, missing from the list and unreadable until the app was
// restarted (tablet, 2026-12-24; scripts/patch-gun-radix.js `patchStoreAnswered`). The real reader over
// real radisk, in a child process (Jest's module sandbox loads Gun's storage plugins differently).

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const SOUL = 'local/ix/received/talk-1';

const SCRIPT = `
console.log = () => {};
const Gun = require('gun');
const { gunNodeReader } = require(${JSON.stringify(path.join(ROOT, 'src/core/graph-store.ts'))});
const phase = process.argv[2], dir = process.argv[3], soul = ${JSON.stringify(SOUL)};
const options = { file: dir + '/radata', peers: [], multicast: false, axe: false, localStorage: false, WebSocket: function () {} };
(async () => {
  if (phase === 'write') {
    await new Promise((ok) => Gun(options).get(soul).put({ sender: 'event-1', other: 'event-2' }, ok));
    setTimeout(() => process.exit(0), 1000);
    return;
  }
  const Rfs = require('gun/lib/rfs');
  const disk = Rfs({ file: options.file });
  let slow = true, asks = 0;
  const seen = [], started = Date.now();
  const note = (what) => { if (seen.length < 30) seen.push((Date.now() - started) + ' ms: ' + what); };
  // The first answers come 400 ms late; Gun gives up on them after 100 ms.
  const store = { ...disk, get: (file, cb) => setTimeout(() => disk.get(file, (err, data) => { note('disk answers ' + file); cb(err, data); }), slow ? 400 : 0) };
  const gun = Gun({ ...options, store, lack: 100 });
  gun._.on('get', function (msg) {
    if (msg && msg.get && msg.get['#'] === soul) {
      asks += 1;
      const chain = gun._.next && gun._.next[soul];
      note('ask, in memory ' + !!(chain && chain.put) + ', read from disk ' + !!(chain && chain.rad));
    }
    this.to.next(msg);
  });
  gun._.on('in', function (msg) { if (msg && msg._ && msg._.rad) note('Gun passes the storage answer on'); this.to.next(msg); });
  const read = gunNodeReader(gun, { missWaitMs: 0, getTimeoutMs: 1500 });
  const announce = gun._.opt.storageAnswered;
  if (announce) gun._.opt.storageAnswered = (id, put, more, err) => { note('store answers ' + Object.keys((put || {})[soul] || {}) + (more ? ' (more)' : '')); return announce(id, put, more, err); };
  // An arriving Talk writes the record while its read is still waiting for the disk.
  if (process.argv[4] === 'written') gun.get(soul).put({ third: 'event-3' });
  const first = await read(soul).then((d) => d, (e) => String(e));
  slow = false;
  const asksBefore = asks;
  const second = await read(soul).then((d) => d, (e) => String(e));
  process.stdout.write(JSON.stringify({ first: typeof first === 'string' ? first : Object.keys(first || {}).sort(), second: typeof second === 'string' ? second : Object.keys(second || {}).sort(), asksBefore, asks, seen }));
  process.exit(0);
})().catch((e) => { process.stdout.write(JSON.stringify({ error: String(e && e.stack || e) })); process.exit(1); });
`;

it.each([
  ['only read', 'plain', ['_', 'other', 'sender']],
  ['written while it was read', 'written', ['_', 'other', 'sender', 'third']],
])('a record whose storage answer came after Gun stopped waiting can still be read (%s)', (_name, mode, fields) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gun-late-answer-'));
  try {
    const script = path.join(dir, 'run.cjs');
    fs.writeFileSync(script, SCRIPT);
    const node = (phase: string): string => execFileSync(process.execPath, ['--import', 'tsx', script, phase, dir, mode], {
      cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
    node('write');
    const result = JSON.parse(node('read'));
    expect(result).toEqual(expect.objectContaining({ second: fields }));
    // Not one ask per millisecond while it waits.
    expect(result.asks).toBeLessThan(40);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
