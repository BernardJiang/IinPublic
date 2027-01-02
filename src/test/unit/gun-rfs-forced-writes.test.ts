/** @jest-environment node */

// Writes forced to the disk go one at a time: a forced write holds one of Node's four file threads, and
// a Radisk flush of dozens of files left none for reads and the journal ("storage did not answer" 49
// times while 1,300 Talks arrived on the M10, 2026-12-24; scripts/patch-gun-radix.js,
// `patchRfsOneForcedWrite`). Runs in a real Node child process, on real files.

import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
const fs = require('fs');
const [dir, sync] = process.argv.slice(-2);
const say = console.log; console.log = () => {};
const Store = require('gun/lib/rfs');
const writeFile = fs.writeFile;
let now = 0, most = 0;
const written = [];
fs.writeFile = (file, data, options, cb) => {
  now += 1; most = Math.max(most, now); written.push(data);
  writeFile(file, data, options, (error) => setTimeout(() => { now -= 1; cb(error); }, 5));
};
const store = Store({ file: dir + '/radata', sync: sync === 'sync', log() {} });
const put = (name, data) => new Promise((done) => store.put(name, data, (error) => done(error ? String(error) : 'ok')));
const get = (name) => new Promise((done) => store.get(name, (error, data) => done(String(data))));
(async () => {
  const names = Array.from({ length: 12 }, (_, i) => 'f' + i);
  const first = names.map((name) => put(name, name + ' v1'));
  // Written again before their turn (and, for f0, while it is being written).
  const again = ['f0', 'f7', 'f7'].map((name, i) => put(name, name + ' v' + (i + 2)));
  const meanwhile = await Promise.all(['f0', 'f7', 'f11'].map(get));
  const answers = await Promise.all([...first, ...again]);
  const after = await Promise.all(['f0', 'f7', 'f11'].map((name) => fs.promises.readFile(dir + '/radata/' + name, 'utf8')));
  const read = await get('f7');
  say(JSON.stringify({ most, writes: written.length, f7: written.filter((data) => data.startsWith('f7')), answers, meanwhile, after, read }));
})();
`;

function run(mode: 'sync' | 'plain'): Promise<any> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-rfs-'));
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ['-e', SCRIPT, '--', dir, mode], { cwd: ROOT, timeout: 30_000 }, (error, stdout, stderr) => {
      fs.rmSync(dir, { recursive: true, force: true });
      if (error) reject(new Error(`${error.message}\n${stderr}`)); else resolve(JSON.parse(stdout.trim().split('\n').pop()!));
    });
  });
}

describe("Radisk's files on disk", () => {
  it('are forced one at a time, each with its newest content, and every write is answered', async () => {
    const result = await run('sync');
    expect(result.most).toBe(1);
    // f7 was changed twice before its turn: one write. f0 changed while it was written: a second one.
    expect(result.f7).toEqual(['f7 v4']);
    expect(result.writes).toBe(13);
    expect(result.answers).toEqual(Array(15).fill('ok'));
    expect(result.meanwhile).toEqual(['f0 v2', 'f7 v4', 'f11 v1']);
    expect(result.after).toEqual(['f0 v2', 'f7 v4', 'f11 v1']);
    expect(result.read).toBe('f7 v4');
  });

  it('are written side by side, as before, when nothing is forced', async () => {
    const result = await run('plain');
    expect(result.most).toBeGreaterThan(1);
    expect(result.answers).toEqual(Array(15).fill('ok'));
    expect(result.after).toEqual(['f0 v2', 'f7 v4', 'f11 v1']);
  });

  // BUG-66 (2027-01-01): on a full phone each refused write left its half-written copy until the next start.
  it('leave nothing behind when the disk refuses one, and the next write goes through', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-rfs-'));
    const script = `
const fs = require('fs'); const dir = process.argv[process.argv.length - 1]; const say = console.log; console.log = () => {};
const Store = require('gun/lib/rfs'); const writeFile = fs.writeFile; let full = true;
fs.writeFile = (file, data, options, cb) => writeFile(file, full ? data.slice(0, 2) : data, options, (error) => cb(full ? Object.assign(new Error('no space'), { code: 'ENOSPC' }) : error));
const store = Store({ file: dir + '/radata', sync: true, log() {} });
const put = (data) => new Promise((done) => store.put('f', data, (error) => done(error ? error.code : 'ok')));
(async () => {
  const refused = [await put('one'), await put('two')];
  await new Promise((done) => setTimeout(done, 100));
  const left = fs.readdirSync(dir); full = false;
  say(JSON.stringify({ refused, left, then: await put('three'), file: fs.readFileSync(dir + '/radata/f', 'utf8') }));
})();`;
    const out = await new Promise<string>((resolve, reject) => execFile(process.execPath, ['-e', script, '--', dir], { cwd: ROOT, timeout: 30_000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout))));
    fs.rmSync(dir, { recursive: true, force: true });
    expect(JSON.parse(out.trim().split('\n').pop()!)).toEqual({ refused: ['ENOSPC', 'ENOSPC'], left: ['radata'], then: 'ok', file: 'three' });
  });
});
