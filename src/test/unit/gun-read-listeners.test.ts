/** @jest-environment node */

// Gun removes a once() listener only when an answer comes. gunNodeReader asks again while storage
// is silent and gives up after its timeout, and it used to leave every such listener on the chain:
// an idle web worker kept ~10,000 on one soul after a day and grew to 1.9 GB, each new read walking
// all of them (2026-12-18). Real Gun in a child process, as gun-radisk-concurrent-miss does.

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

// No storage and no peers: a read of an absent soul is never answered, which is what a lost
// radisk answer looks like to the reader.
const SCRIPT = `
console.log = () => {};
const Gun = require('gun');
const { gunNodeReader } = require(${JSON.stringify(path.join(ROOT, 'src/core/graph-store.ts'))});
const { runGunRpc, createGunRpcSession } = require(${JSON.stringify(path.join(ROOT, 'src/core/gun-rpc.ts'))});
const gun = Gun({ radisk: false, file: false, localStorage: false, peers: [], multicast: false, axe: false, WebSocket: function () {} });
const listeners = (soul) => Object.keys(gun.get(soul)._.any || {}).length;
(async () => {
  gun.get('present').put({ a: 1 }); // no storage, so no acknowledgement comes; the node is in memory
  const read = gunNodeReader(gun, { getTimeoutMs: 120, readWaitMs: 5, missWaitMs: 0, reaskMs: 10 });
  const outcomes = [];
  for (let i = 0; i < 20; i++) outcomes.push(await read('absent').then(() => 'answered', () => 'no answer'));
  for (let i = 0; i < 20; i++) outcomes.push(await read('present').then((d) => (d ? 'found' : 'absent'), () => 'no answer'));
  // The GUI's reads through the worker (gun-rpc): once, map().once, and a subscription ended unheard.
  gun.get('dir').put({ a: { '#': 'dir/a' } }); gun.get('dir/a').put({ x: 1 });
  const session = createGunRpcSession(() => {});
  for (let i = 0; i < 10; i++) {
    await runGunRpc(gun, { op: 'once', path: ['rpc-absent'], timeoutMs: 40 });
    await runGunRpc(gun, { op: 'once', path: ['dir'], map: true, waitMs: 20 });
    await runGunRpc(gun, { op: 'once', path: ['rpc-absent-dir'], map: true, waitMs: 20 });
    await runGunRpc(gun, { op: 'on', path: ['quiet'], sub: 's' + i }, session);
    await runGunRpc(gun, { op: 'off', sub: 's' + i }, session);
  }
  await new Promise((ok) => setTimeout(ok, 50));
  process.stdout.write(JSON.stringify({
    rpc: [listeners('rpc-absent'), Object.keys(gun.get('dir').map()._.any || {}).length,
      Object.keys(gun.get('rpc-absent-dir').map()._.any || {}).length, listeners('quiet')],
    absentNoAnswer: outcomes.slice(0, 20).filter((o) => o === 'no answer').length,
    presentFound: outcomes.slice(20).filter((o) => o === 'found').length,
    absentListeners: listeners('absent'),
    presentListeners: listeners('present'),
  }));
  process.exit(0);
})().catch((e) => { process.stdout.write(JSON.stringify({ error: String(e) })); process.exit(1); });
`;

describe('the worker\'s Gun reads leave no listeners behind', () => {
  it('takes off every ask, answered or never answered', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gun-read-listeners-'));
    try {
      const script = path.join(dir, 'run.cjs');
      fs.writeFileSync(script, SCRIPT);
      const out = execFileSync(process.execPath, ['--import', 'tsx', script], {
        cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const result = JSON.parse(out);
      expect(result.error).toBeUndefined();
      // The reads behaved as before: the absent soul times out, the present one is found.
      expect(result.absentNoAnswer).toBe(20);
      expect(result.presentFound).toBe(20);
      // 20 timed-out reads asked several times each: without the fix, dozens of listeners stay.
      expect(result.absentListeners).toBe(0);
      expect(result.presentListeners).toBe(0);
      // gun-rpc: unanswered once, answered and unanswered map().once, an `on` ended before any event
      // (each left 10 before 2026-12-19).
      expect(result.rpc).toEqual([0, 0, 0, 0]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
