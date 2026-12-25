/** @jest-environment node */

// Which file holds a record (`patchRadiskFind`, scripts/patch-gun-radix.js): the names in order give
// the same answer as Radisk's own walk through its directory, also after files came and went.
// Runs in a real Node child process: Radisk does not load under Jest.

import { execFile } from 'child_process';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
const Radisk = require('gun/lib/radisk');
const Radix = Radisk.Radix;
const say = console.log; console.log = () => {}; console.warn = () => {};
const errors = []; console.error = (e) => errors.push(String(e && e.message));
let x = 12345;
const rnd = (n) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n; };
const word = () => Array.from({ length: 1 + rnd(5) }, () => 'ab/~\\x1b\\u00e9\\uffee0'[rnd(9)]).join('');
const files = {};
const rad = Radisk({ file: 'live', log() {}, store: {
  put: (name, text, cb) => { files[name] = text; setImmediate(() => cb(undefined, 1)); },
  get: (name, cb) => setImmediate(() => cb(undefined, files[name])),
  list: (cb) => cb(),
} });
// Gun 0.2020's own lookup.
const walk = (key) => { let found; Radix.map(rad.list, (val, name) => { if (!val) return; found = name; return true; }, { reverse: 1, end: key }); return found || '!'; };
const find = (key) => { let found = []; rad.find(key, (file) => { found.push(file); }); return found; };
(async () => {
  await new Promise((done) => rad('first', { ':': 1, '>': 1 }, done));
  let asked = 0; const wrong = [], names = [];
  for (let i = 0; i < 400; i += 1) {
    const name = word();
    if (rnd(5) === 0 && names.length) rad.find.bad(names[rnd(names.length)]); else { names.push(name); rad.find.add(name, () => {}); }
    for (const key of ['', undefined, name, name + 'a', word(), word(), word()]) {
      const got = find(key); asked += 1;
      if (got.length !== 1 || got[0] !== walk(key)) wrong.push([key, got, walk(key)]);
    }
  }
  let calls = 0;
  rad.find('b', () => { calls += 1; throw new Error('of the caller'); });
  say(JSON.stringify({ asked, files: names.length, wrong: wrong.slice(0, 5), calls, errors }));
  process.exit(0);
})();
`;

it('finds the same file as a walk through the directory', async () => {
  const result = await new Promise<any>((resolve, reject) => {
    execFile(process.execPath, ['-e', SCRIPT], { cwd: ROOT, timeout: 50_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${error.message}\n${stderr}`)); else resolve(JSON.parse(stdout.trim().split('\n').pop()!));
    });
  });
  expect(result).toMatchObject({ asked: 2_800, wrong: [], calls: 1, errors: ['of the caller'] });
  expect(result.files).toBeGreaterThan(200);
}, 60_000);
