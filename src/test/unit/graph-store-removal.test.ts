/** @jest-environment node */
/**
 * An entry removed while it is still being saved stays removed, after a restart too. A save writes
 * the content first and lists the entry once that is stored; the second step used to list an entry
 * removed in between again (20 of 20 on real storage, 2026-12-24: a tag liked and undone at once
 * came back, a setting switched off went on again). Over real Radisk in child processes, one per
 * start of the app (Jest's sandbox does not load Gun's storage plugins).
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
console.log = () => {};
const Gun = require('gun');
const { gunGraphStore } = require(${JSON.stringify(path.join(ROOT, 'src/core/graph-store.ts'))});
const { CollectionStore } = require(${JSON.stringify(path.join(ROOT, 'src/core/collections.ts'))});
const { ExchangeStore } = require(${JSON.stringify(path.join(ROOT, 'src/core/exchanges.ts'))});
const [dir, part] = process.argv.slice(2);
const gun = Gun({ file: dir + '/radata', peers: [], multicast: false, axe: false, localStorage: false, WebSocket: function () {} });
const store = gunGraphStore(gun, { missWaitMs: 0 });
const collections = new CollectionStore(store);
const exchanges = new ExchangeStore(store);
const met = (peerId) => ({ peerId, peerName: peerId, talkId: 't', title: 'T', outcome: 'match', direction: 'sent', date: '2026-12-24' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let out = {};
  if (part === 'write') {
    await collections.upsert('settings', { stays: 'x' });
    await Promise.all(Array.from({ length: 10 }, async (_, i) => {
      const key = 'gone-' + i;
      const save = collections.upsert('settings', { [key]: 'old' });
      await wait(i);
      await Promise.all([save, collections.remove('settings', [key])]);
    }));
    // Saved again after the removal, all three on their way at once: the last one counts.
    await Promise.all([
      collections.upsert('settings', { again: 'old' }),
      collections.remove('settings', ['again']),
      collections.upsert('settings', { again: 'new' }),
    ]);
    await collections.upsert('settings', { settled: 'old' });
    await collections.remove('settings', ['settled']);
    // The same for the exchange log, which looks up a person's entries before it removes them.
    await exchanges.upsert([met('stays'), met('settled')]);
    await Promise.all([
      ...Array.from({ length: 10 }, async (_, i) => {
        const save = exchanges.upsert([met('gone-' + i)]);
        await wait(i);
        await Promise.all([save, exchanges.removePeers(['gone-' + i])]);
      }),
      exchanges.removePeers(['settled']),
    ]);
    await wait(800);
  } else {
    // One entry asked for before the whole collection was read.
    out.settled = (await collections.get('settings', 'settled')) ?? null;
    out.again = await collections.get('settings', 'again');
  }
  out.all = await collections.all('settings');
  out.people = (await exchanges.all()).map((record) => record.peerId);
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
})().catch((error) => { process.stderr.write(String(error && error.stack)); process.exit(1); });
`;

describe('a removal while the entry is being saved', () => {
  it('stays removed, now and after a restart; a later save counts', () => {
    const base = path.join(os.tmpdir(), 'iinpublic-e2e-radata');
    fs.mkdirSync(base, { recursive: true });
    const dir = fs.mkdtempSync(path.join(base, 'graph-store-removal-'));
    const script = path.join(dir, 'run.cjs');
    fs.writeFileSync(script, SCRIPT);
    const run = (part: string) => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', script, dir, part], {
      cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
    }));
    try {
      const written = run('write');
      expect(written.all).toEqual({ stays: 'x', again: 'new' });
      expect(written.people).toEqual(['stays']);
      const restarted = run('read');
      expect(restarted.all).toEqual({ stays: 'x', again: 'new' });
      expect(restarted.people).toEqual(['stays']);
      expect(restarted.again).toBe('new');
      expect(restarted.settled).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);
});
