/** @jest-environment node */

// Gun 0.2020.1241 kept every read's callback (OPEN-125): `.off()` cleared the parent's listeners
// but not the chain's own, and `.map().once()` never removed its listener from the map chain. Each
// kept callback kept what it closed over; five phone nodes grew ~0.11 MB/min idle overnight
// (2026-12-09). Runs in a child process: Gun needs Radisk to answer reads, and Radisk does not load
// under Jest; `--expose-gc` lets the check count callbacks still alive after a collection.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
console.log = () => {};
const Gun = require('gun');
const { installGunListenerRelease, MAP_ONCE_LISTENER_MS } = require(${JSON.stringify(path.join(ROOT, 'src/shared/gun-listener-release.ts'))});
const [, , patched, dir] = process.argv;
// The delayed listener drop runs after 200 ms here (Gun's once fires after 99 ms), not 30 s.
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms === MAP_ONCE_LISTENER_MS ? 200 : ms, ...rest);
Object.assign(global.setTimeout, realSetTimeout); // Gun keeps helpers on setTimeout (each, turn, poll)
if (patched === '1') installGunListenerRelease(Gun);
const gun = Gun({ file: dir + '/radata', peers: [], multicast: false, axe: false, localStorage: false, WebSocket: function () {} });
const sleep = (ms) => new Promise((r) => realSetTimeout(r, ms));
for (const k of ['a', 'b', 'c']) gun.get('set').get(k).put({ k });
gun.get('root').get('one').put({ v: 1 });
async function kept(open) {
  const refs = [];
  for (let i = 0; i < 10; i++) { const held = { big: new Array(1000).fill(i) }; refs.push(new WeakRef(held)); await open(held); }
  await sleep(500); global.gc(); await sleep(50); global.gc();
  return refs.filter((r) => r.deref()).length;
}
(async () => {
  await sleep(300);
  const out = {};
  out.onOff = await kept(async (h) => { const ref = gun.get('root').get('one'); ref.on(() => h.big.length); await sleep(20); ref.off(); });
  out.mapOnOff = await kept(async (h) => { const m = gun.get('set').map(); m.on(() => h.big.length); await sleep(20); m.off(); });
  const seen = [];
  out.mapOnce = await kept(async (h) => { gun.get('set').map().once((d) => { h.big.length; seen.push(d.k); }); await sleep(20); });
  out.mapOnceHeard = [...new Set(seen)].sort().join('');
  const late = [];
  gun.get('set').map().on((d) => late.push(d.k));
  gun.get('set').get('d').put({ k: 'd' });
  await sleep(100);
  out.liveAfterOff = late.includes('d');
  let after = 0;
  const one = gun.get('root').get('one');
  one.on((d) => { if (d.v === 2) after++; }); await sleep(20); one.off();
  gun.get('root').get('one').put({ v: 2 });
  await sleep(100);
  out.calledAfterOff = after;
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
})().catch((e) => { process.stdout.write(JSON.stringify({ error: String(e) })); process.exit(1); });
`;

function run(patched: boolean): Record<string, any> {
  const dir = path.join(os.tmpdir(), `iinpublic-unit-gun-listener-release-${patched ? 'on' : 'off'}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, 'run.cjs');
  fs.writeFileSync(script, SCRIPT);
  try {
    const out = execFileSync(process.execPath, ['--expose-gc', '--import', 'tsx', script, patched ? '1' : '0', dir], {
      cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(out.slice(out.indexOf('{')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('Gun listener release (OPEN-125)', () => {
  jest.setTimeout(90_000);

  it('without the patch Gun keeps every read callback (the Gun bug)', () => {
    // Documents what the patch works around; if a Gun upgrade fixes it, this flips.
    const out = run(false);
    expect(out.onOff).toBe(10);
    expect(out.mapOnOff).toBe(10);
    expect(out.mapOnce).toBe(10);
  });

  it('with the patch off() and map().once() let their callbacks go; reads and later subscriptions still work', () => {
    const out = run(true);
    expect(out.error).toBeUndefined();
    expect(out.onOff).toBeLessThanOrEqual(1);
    expect(out.mapOnOff).toBeLessThanOrEqual(1);
    expect(out.mapOnce).toBeLessThanOrEqual(1);
    expect(out.mapOnceHeard).toBe('abc');
    expect(out.liveAfterOff).toBe(true);
    expect(out.calledAfterOff).toBe(0);
  });
});
