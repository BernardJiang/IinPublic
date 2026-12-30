/** @jest-environment node */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

// "Erase my data, keep my ID" (FEAT-14) on a real disk, each phase in its own process as after a restart.
const probe = `
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const [dir, phase] = process.argv.slice(1);
const { finishKeptErase } = require('./src/node-app/kept-erase.ts');
finishKeptErase(dir);
const createGun = require('gun');
const Radisk = require('gun/lib/radisk');
const { registerCoreRoutes } = require('./src/server/routes/core-routes.ts');
const { gunNodeStore } = require('./src/core/device-graph/node-store.ts');
const { keptLogs } = require('./src/core/device-graph/sync/kept-logs.ts');
const { listSouls } = require('./src/core/gun-soul-list.ts');
const file = path.join(dir, 'radata');
const gun = createGun({ file, peers: [], multicast: false, axe: false, stats: false, localStorage: false, WebSocket: function () {} });
const host = registerCoreRoutes(require('express')(), gun, 'a'.repeat(64), dir, { peerHostApiBase: 'http://127.0.0.1:1' });
const store = gunNodeStore(gun, { missWaitMs: 0 });
const read = (key) => host.request({ name: 'private.get', key });
const PEOPLE = 40;
const key = 'the-private-key';
const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));
async function positions() {
  const kept = keptLogs(store, key);
  for (let i = 0; i < PEOPLE; i++) {
    const cut = [];
    await kept.takeUp('person ' + i, async (last) => { cut.push(last); });
    assert.deepEqual(cut, [{ n: i + 5, hash: 'mine' + i }]);
    assert.deepEqual(await store.get('local/sync/out/person%20' + i), { n: i + 5, hash: 'mine' + i });
    assert.deepEqual(await store.get('local/sync/in/person%20' + i), { next: i + 9, hash: 'theirs' + i });
  }
}
(async () => {
  if (phase === 'write') {
    await host.request({ name: 'private.put', key: 'marker', value: 'previous' });
    for (let i = 0; i < PEOPLE; i++) {
      await store.put('local/sync/out/person%20' + i, { n: i + 5, hash: 'mine' + i });
      await store.put('local/sync/in/person%20' + i, { next: i + 9, hash: 'theirs' + i });
    }
    fs.writeFileSync(path.join(dir, 'restored.json'), '{"at":1}');
    await settle();
  } else if (phase === 'erase') {
    // Nothing of the store is in memory yet: the list of people comes from the disk.
    await host.wipe(key);
    assert.equal(await read('marker'), null);
    assert.equal(fs.existsSync(path.join(dir, 'erasing.json')), false);
  } else if (phase === 'die') {
    // Stopped once the files are gone and before anything is written back.
    const rm = fs.rmSync;
    fs.rmSync = (name, options) => { rm(name, options); if (name === file) process.exit(0); };
    await host.wipe(key);
    assert.fail('should have stopped in the erase');
  } else if (phase === 'die-early') {
    // Stopped right after the logs were noted: the erase was confirmed, so the next start ends it.
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => { rename(from, to); if (String(to).endsWith('erasing.json')) process.exit(0); };
    await host.wipe(key);
    assert.fail('should have stopped in the erase');
  } else if (phase === 'verify') {
    assert.equal(await read('marker'), null);
    assert.equal(fs.existsSync(path.join(dir, 'erasing.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'restored.json')), true);
    const rad = Radisk.has[file];
    const names = await listSouls(gun, 'local/sync/', rad, Radisk.Radix);
    assert.equal(names.some((name) => name.includes('person')), false, 'no one is named');
    assert.equal(names.length, PEOPLE + 1);
    await positions();
    await settle();
  } else if (phase === 'full' || phase === 'full-with-note') {
    // The storage had not taken the logs back yet, so the note of the earlier erase is still there.
    if (phase === 'full-with-note') fs.writeFileSync(path.join(dir, 'erasing.json'), JSON.stringify({ logs: { someone: { n: 1, hash: 'x' } }, erased: true }));
    await host.wipe();
    await settle();
    assert.equal(fs.existsSync(path.join(dir, 'erasing.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'restored.json')), false);
    assert.deepEqual(await listSouls(gun, 'local/sync/', Radisk.has[file], Radisk.Radix), []);
  }
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
`;

async function run(dir: string, phases: string[]): Promise<void> {
  for (const phase of phases) {
    await promisify(execFile)(process.execPath, ['--import', 'tsx', '-e', probe, dir, phase], {
      cwd: path.resolve(__dirname, '../../..'), timeout: 60_000,
    });
  }
}

// Side by side: nearly all of the time is each process waiting for its own disk.
it.concurrent.each([
  ['the erase ran to its end', ['write', 'erase', 'verify']],
  ['the app was stopped with the store gone', ['write', 'die', 'verify']],
  ['the app was stopped before anything was deleted', ['write', 'die-early', 'verify']],
  ['everything is erased after all', ['write', 'erase', 'full']],
  ['everything is erased while the logs still wait to go back', ['write', 'erase', 'full-with-note']],
])('keeps where each log stood and nothing else: %s', async (_name, phases) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iin-kept-erase-'));
  try { await run(dir, phases); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}, 190_000);
