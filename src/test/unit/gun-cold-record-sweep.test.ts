/** @jest-environment node */

// The device graph's write-once events stayed in Gun's memory for good (OPEN-125, 2026-12-12: a P30
// near four phones kept 124 more encounter events overnight, heap 59 → 73 MB). The sweep forgets
// cold, unwatched ones; they must still read back from disk. Runs in a child process: Gun needs
// Radisk to answer reads, and Radisk does not load under Jest.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
console.log = () => {};
const Gun = require('gun');
const { sweepColdGunRecords, COLD_AFTER_MS } = require(${JSON.stringify(path.join(ROOT, 'src/server/services/gun-cold-record-sweep.ts'))});
const [, , dir] = process.argv;
const gun = Gun({ file: dir + '/radata', peers: [], multicast: false, axe: false, localStorage: false, WebSocket: function () {} });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const once = (soul) => new Promise((resolve) => gun.get(soul).once((d) => resolve(d && d.when), { wait: 500 }));
(async () => {
  for (let i = 0; i < 5; i++) gun.get('local/ev/e' + i).put({ when: i, with: 'p' + i });
  gun.get('local/gps/e0').put({ lat: 1 });
  gun.get('local/rev/r0').put({ when: 7, type: 'flow' });
  gun.get('local/rev/r0/q/q1').put({ when: 8 });
  gun.get('local/q/k0').put({ when: 9, text: 'Tea?' });
  gun.get('local/a/h0').put({ when: 10, text: 'Yes' });
  gun.get('local/ix/person/p0').put({ n: 1 });
  let heard = 0;
  gun.get('local/ev/e4').on(() => { heard++; });
  await sleep(1500);
  // A finished read leaves Gun's ask[''] marker on the chain: not a listener (1.0.354 kept every read event).
  await once('local/ev/e1');
  const graph = gun._.graph;
  const out = {};
  out.recent = sweepColdGunRecords(gun, Date.now());
  out.swept = sweepColdGunRecords(gun, Date.now() + COLD_AFTER_MS + 1000);
  out.left = Object.keys(graph).filter((s) => s.startsWith('local/')).sort();
  out.readBack = await once('local/ev/e2');
  out.inGraphAgain = !!graph['local/ev/e2'];
  out.structure = [await once('local/rev/r0/q/q1'), await once('local/q/k0'), await once('local/a/h0')];
  gun.get('local/rev/r0').put({ when: null }); // redaction erases a structure that was forgotten
  await sleep(100);
  out.erased = await new Promise((resolve) => gun.get('local/rev/r0').once((d) => resolve(d && [d.when, d.type]), { wait: 500 }));
  gun.get('local/ev/e4').put({ when: 44 });
  await sleep(200);
  out.listenerStillHears = heard >= 2;
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
})().catch((e) => { process.stdout.write(JSON.stringify({ error: String(e) })); process.exit(1); });
`;

describe('sweepColdGunRecords', () => {
  it('forgets cold write-once records nobody watches, which still read back from disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-unit-cold-sweep-'));
    const script = path.join(dir, 'run.cjs');
    fs.writeFileSync(script, SCRIPT);
    try {
      const raw = execFileSync(process.execPath, ['--import', 'tsx', script, dir], {
        cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const out = JSON.parse(raw.slice(raw.indexOf('{')));
      expect(out.error).toBeUndefined();
      expect(out.recent).toBe(0); // nothing is cold yet
      expect(out.swept).toBe(9); // e0..e3, the gps sidecar, the structure (2) and its texts (2); e4 has a listener
      expect(out.left).toEqual(['local/ev/e4', 'local/ix/person/p0']);
      expect(out.readBack).toBe(2);
      expect(out.inGraphAgain).toBe(true);
      expect(out.structure).toEqual([8, 9, 10]);
      expect(out.erased).toEqual([null, 'flow']);
      expect(out.listenerStillHears).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
