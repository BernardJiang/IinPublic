/** @jest-environment node */

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Start a new Node process at each boundary. A read from the writer's RAM copy cannot
// prove erasure survived a restart. Gun loads its real Radisk plugins outside Jest.
const probe = `
console.log = () => {};
const createGun = require('gun');
const { hostDeviceGraphNodeStore } = require('./src/core/device-graph/node-store.ts');
const { createDeviceGraph } = require('./src/core/device-graph/device-graph.ts');
const [phase, file] = process.argv.slice(1);
const gun = createGun({ file, peers: [], multicast: false, axe: false, stats: false, localStorage: false, WebSocket: function () {} });
const store = hostDeviceGraphNodeStore(gun, { cacheInRam: true });
const day = 86_400_000;
const base = Date.UTC(2026, 10, 1, 8);
const graph = createDeviceGraph(store, {
  randomBytes: n => new Uint8Array(n).fill(7), now: () => base + 32 * day,
});
const gps = { latitude: 32.71571, longitude: -117.16112, source: 'gps', accuracy: 5 };
const state = 'local/mine/track-state';
(async () => {
  if (phase === 'write') {
    graph.setChain({ pub: 'test', sign: async () => 'sig' });
    for (const d of [0, 29, 31]) await graph.locationTrack.record(gps, base + d * day);
    await store.put(state, { ...gps, when: base + 31 * day });
    await store.durable();
  } else if (phase === 'erase') {
    const expired = await graph.location.sweep();
    const erased = await graph.locationTrack.erasePrecise(base + 31 * day, base + 32 * day);
    process.stdout.write(JSON.stringify({ expired, erased }));
  } else {
    const anchor = await store.get(state);
    const { points, complete } = await graph.locationTrack.range(base, base + 32 * day);
    const exact = await Promise.all(points.map(p => graph.location.point(p.eventId).then(Boolean)));
    process.stdout.write(JSON.stringify({
      complete, exact, duplicate: anchor.latitude != null || anchor.longitude != null,
      precise: points.map(p => p.precise),
    }));
  }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
`;

it('erases legacy track coordinates and expired GPS on disk while preserving a different day', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-track-'));
  const run = (phase: string) => execFileSync(process.execPath,
    ['--import', 'tsx', '-e', probe, phase, path.join(dir, 'radata')],
    { cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', timeout: 20_000 });
  try {
    run('write');
    expect(JSON.parse(run('before'))).toEqual({
      complete: true, duplicate: true, exact: [true, true, true], precise: [true, true, true],
    });
    expect(JSON.parse(run('erase'))).toEqual({ expired: 1, erased: 1 });
    expect(JSON.parse(run('after'))).toEqual({
      complete: true, duplicate: false, exact: [false, true, false], precise: [false, true, false],
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);
