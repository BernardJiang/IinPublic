/** @jest-environment node */

// A record Radisk confirmed as saved is on disk and stays there. Found 2026-12-22: on slow phones a
// few of 1,300 received Talks were missing after a restart; on the slow disk below Radisk lost 3-7 %
// of the records it had confirmed (scripts/patch-gun-radix.js, `patchRadiskLostWrites`, says why).
// Runs in a real Node child process: Radisk does not load under Jest.

import { execFile } from 'child_process';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const DISK = `// A slow disk with one write per file at a time, as rfs.js is patched to do. A read that began
// before a write ends with the old content.
const disk = (files, written) => {
  const newest = {}, busy = {};
  const later = (run) => setTimeout(run, rnd() < 0.2 ? 20 + rnd() * 40 : 1 + rnd() * 6);
  const put = (name, text, cb) => {
    newest[name] = text;
    if (busy[name]) { busy[name].text = text; busy[name].cbs.push(cb); return; }
    const mine = busy[name] = { cbs: [] };
    later(() => {
      files[name] = text;
      delete busy[name];
      if (mine.cbs.length) put(name, mine.text, (...a) => mine.cbs.forEach((done) => done(...a))); else delete newest[name];
      cb(undefined, 1);
      written();
    });
  };
  return {
    put,
    get: (name, cb) => { if (newest[name] !== undefined) return cb(undefined, newest[name]); const now = files[name]; later(() => cb(undefined, now)); },
    list: (cb) => { Object.keys(files).forEach((name) => cb(name)); cb(); },
  };
};
`;

const SCRIPT = `
const Radisk = require('gun/lib/radisk');
const say = console.log; console.log = () => {}; console.warn = () => {};
let x = Number(process.argv.pop()) * 7919 + 1;
const rnd = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
const pick = (list) => list[Math.floor(rnd() * list.length)];

${DISK}const open = (name, files) => Radisk({ file: name, store: disk(files, () => {}), log() {}, chunk: 3000, until: 3 });
const read = (rad, key) => new Promise((done) => { rad(key, (err, data) => done(data && data['>'])); setTimeout(() => done('no answer'), 5000).unref(); });
const newestLost = async (name, files, saved) => {
  const rad = open(name, files);
  let lost = 0;
  for (const [key, state] of Object.entries(saved)) { const got = await read(rad, key); if (!(got >= state)) lost += 1; }
  return lost;
};

(async () => {
  const files = {}, saved = {}, keys = [], waits = [], kills = [];
  const rad = open('live', files);
  let staleReads = 0;
  for (let i = 0; i < 1200; i += 1) {
    // New records, some whose name begins another's, and newer values of old ones.
    const key = i % 4 === 3 ? pick(keys) : 'ev/' + (i * 7919 % 1200).toString(36).padStart(4, '0') + '\\x1bv' + (i % 3 ? '' : 'v');
    keys.push(key);
    const state = i + 1;
    waits.push(new Promise((done) => rad(key, { ':': 'value ' + i, '>': state }, () => { saved[key] = Math.max(saved[key] || 0, state); done(); })));
    if (i % 5 === 0) rad('ev/', () => {}); // a list over several files
    if (i % 3 === 0) { const old = pick(keys), had = saved[old]; if (had) waits.push(read(rad, old).then((got) => { if (!(got >= had)) staleReads += 1; })); }
    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 1));
    if (i % 300 === 299) kills.push([{ ...files }, { ...saved }]); // the phone is killed here
  }
  await Promise.all(waits);
  await new Promise((r) => setTimeout(r, 300));
  const afterKill = await Promise.all(kills.map(([then, had], i) => newestLost('kill' + i, then, had)));
  const lost = await newestLost('end', { ...files }, saved);
  say(JSON.stringify({ files: Object.keys(files).length, saved: Object.keys(saved).length, lost, afterKill, staleReads }));
  process.exit(0);
})();
`;

const run = (seed: number, script = SCRIPT): Promise<any> => new Promise((resolve, reject) => {
  execFile(process.execPath, ['-e', script, '--', String(seed)], { cwd: ROOT, timeout: 50_000 }, (error, stdout, stderr) => {
    if (error) reject(new Error(`${error.message}\n${stderr}`)); else resolve(JSON.parse(stdout.trim().split('\n').pop()!));
  });
});

it('keeps every record it confirmed, also when killed or read meanwhile', async () => {
  const results = await Promise.all([1, 2, 3, 4].map((seed) => run(seed)));
  for (const result of results) {
    expect(result.files).toBeGreaterThan(15);
    expect(result).toMatchObject({ lost: 0, afterKill: [0, 0, 0, 0], staleReads: 0 });
  }
}, 60_000);

// One file that must split into several at once (many Talks arriving together): a lower half on disk before the one
// above it hid the confirmed records between them from an app killed right then (2026-12-28). Every write that ends is
// a possible last one.
const SPLIT_SCRIPT = `
const Radisk = require('gun/lib/radisk');
const say = console.log; console.log = () => {}; console.warn = () => {};
const rnd = Math.random;
${DISK}const open = (file, store) => Radisk({ file, store, log() {}, chunk: 1500, until: 1 });
const read = (rad, key) => new Promise((done) => rad(key, (err, data) => done(data && data['>'])));
const name = (i) => 'ev/' + (i * 7919 % 1000).toString(36).padStart(4, '0') + '\\x1bv';
const round = async (n) => {
  const files = {}, saved = {}, moments = [];
  const rad = open('live' + n, disk(files, () => moments.push([{ ...files }, { ...saved }])));
  const save = (from, to) => Promise.all(Array.from({ length: to - from }, (_, k) => new Promise((done) => {
    const key = name(from + k); rad(key, { ':': 'value', '>': 1 }, () => { saved[key] = 1; done(); });
  })));
  await save(0, 30);
  await save(30, 200);
  let hidden = 0;
  for (const [i, [then, had]] of moments.entries()) {
    const after = open('kill' + n + '-' + i, { put: (file, text, cb) => cb(undefined, 1), get: (file, cb) => cb(undefined, then[file]), list: (cb) => { Object.keys(then).forEach((file) => cb(file)); cb(); } });
    for (const key of Object.keys(had)) if (await read(after, key) !== 1) hidden += 1;
  }
  return { hidden, files: Object.keys(files).length };
};
(async () => {
  const rounds = await Promise.all(Array.from({ length: 12 }, (_, n) => round(n)));
  say(JSON.stringify({ hidden: rounds.reduce((sum, r) => sum + r.hidden, 0), files: Math.min(...rounds.map((r) => r.files)) }));
  process.exit(0);
})();
`;

it('a file that splits into several never hides a confirmed record in between', async () => {
  const result = await run(1, SPLIT_SCRIPT);
  expect(result.files).toBeGreaterThan(4);
  expect(result.hidden).toBe(0);
}, 60_000);
