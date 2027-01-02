/** @jest-environment node */

// D10 (2026-12-23): a write an embedded node confirmed survives the process being killed right then.
// Radisk alone held it in memory for a second (phone-path/26 killed at 1.2 s kept 1 of 5 messages).
// The first test runs the real Gun in child processes, as Radisk does not load under Jest.

import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { journalRadisk, type RadiskWriteJournal } from '../../node-app/radisk-write-journal';

const ROOT = path.resolve(__dirname, '../../..');
const dir = path.join(os.tmpdir(), 'iinpublic-e2e-radata', 'journal-unit');
const bundle = `${dir}-bundle.cjs`;
const files = () => { try { return fs.readdirSync(path.join(dir, 'radata-journal')); } catch { return []; } };
beforeAll(() => {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync(path.join(ROOT, 'node_modules/.bin/esbuild'), [
    '--bundle', '--platform=node', '--packages=external', '--format=cjs', `--outfile=${bundle}`, '--loader=ts',
  ], { cwd: ROOT, input: "export * from './src/node-app/radisk-write-journal'; export { gunNodeStore } from './src/core/device-graph/node-store';" });
});
beforeEach(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(bundle, { force: true }); });

const OPEN = `
const say = (line) => process.stdout.write(line + '\\n'); console.log = () => {};
const Db = require('gun'); // not "Gun": gun.js would see it as a global not set yet
const { installRadiskWriteJournal, radiskJournal, gunNodeStore } = require(${JSON.stringify(bundle)});
if (process.env.JOURNAL !== '0') installRadiskWriteJournal(Db, (line) => say('log ' + line));
const gun = Db({ peers: [], axe: false, multicast: false, localStorage: false, until: 1000 });
`;
const WRITE = `${OPEN}
let left = 40;
for (let i = 0; i < 40; i += 1) gun.get('local/ev/' + i).put({ text: 'message ' + i, n: i }, (ack) => { if (ack.err) say('err ' + ack.err); if (!(left -= 1)) say('saved'); });
setTimeout(() => {}, 60000);
`;
const READ = `${OPEN}
const read = (i) => new Promise((done) => gun.get('local/ev/' + i).once((v) => done(v && v.text === 'message ' + i && v.n === i), { wait: 50 }));
Promise.all(Array.from({ length: 40 }, (_, i) => read(i))).then(async (got) => {
  say('kept ' + got.filter(Boolean).length);
  if (radiskJournal('radata')) await radiskJournal('radata').settled(5000);
  setTimeout(() => process.exit(0), 100);
});
`;

/** Runs a script on the store; killed outright at its first `until` line. */
function run(script: string, until?: string, env: Record<string, string> = {}): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script], { cwd: dir, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules'), ...env } });
    let out = ''; let errors = '';
    child.stdout.on('data', (data) => { out += data; if (until && out.includes(`${until}\n`)) child.kill('SIGKILL'); });
    child.stderr.on('data', (data) => { errors += data; });
    child.on('error', reject);
    child.on('exit', (code) => (code ? reject(new Error(errors)) : resolve(out.trim().split('\n'))));
  });
}

it('keeps every confirmed write when the process is killed at once', async () => {
  expect(await run(WRITE, 'saved')).toContain('saved');
  expect(files().length).toBeGreaterThan(0);
  const again = await run(READ);
  expect(again).toContain('kept 40');
  expect(again.join()).toContain('took back 80 record(s)');
  // Stored for good now, and nothing stays in the journal.
  expect(files()).toEqual([]);
  expect(await run(READ, undefined, { JOURNAL: '0' })).toContain('kept 40');
}, 60_000);

// BUG-1 (2026-12-24): Radisk's files take the journal's place, so they must be on the disk by then too
// (scripts/patch-gun-radix.js). A store without the journal, such as the hub's, writes as before.
it("forces Radisk's own files to the disk before they replace the journal", async () => {
  const flushed = async (env: Record<string, string> = {}) => {
    const lines = await run(`
const fs = require('fs'); const write = fs.writeFile; const seen = [];
fs.writeFile = (file, data, options, cb) => { if (String(file).startsWith('radata-')) seen.push(!!options.flush); return write(file, data, options, cb); };
${OPEN}
gun.get('local/ev/1').put({ text: 'hi' }, () => setTimeout(() => { say('flushed ' + [...new Set(seen)].join()); process.exit(0); }, 1500));
`, undefined, env);
    return lines.filter((line) => line.startsWith('flushed'));
  };
  expect(await flushed()).toEqual(['flushed true']);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  expect(await flushed({ JOURNAL: '0' })).toEqual(['flushed false']);
}, 30_000);

// Every message a phone saved took 1.5 s, the most `durable()` waits, not the time storage needs.
it('the node store hears about each kind of write without waiting out its limit', async () => {
  const cases = `{
    'a new record': [['a', { text: 'hi', n: 1 }]],
    'a link to a record written along with it': [['b/ev', { text: 'hi' }], ['b/mark', { ev: { '#': 'local/b/ev' } }]],
    'a link to a record never written': [['c', { with: { '#': 'local/c/nobody' } }]],
    'the same value again': [['d', { n: 1 }], ['d', { n: 1 }]],
    'a removed field': [['e', { n: 1 }], ['e', { n: null }]],
    'an empty record': [['f', {}]],
  }`;
  const lines = await run(`${OPEN}
const store = gunNodeStore(gun, { missWaitMs: 0, cacheInRam: true });
(async () => {
  for (const [name, writes] of Object.entries(${cases})) {
    for (const [soul, value] of writes) store.put('local/' + soul, value);
    const at = Date.now();
    await store.durable();
    say((Date.now() - at < 700 ? 'quick ' : 'SLOW ') + name);
  }
  process.exit(0);
})();
`);
  expect(lines.filter((line) => !line.startsWith('quick '))).toEqual([]);
  expect(lines).toHaveLength(6);
}, 30_000);

describe('the journal itself', () => {
  type Saved = { key: string; data: any; cb: (error?: unknown, ok?: unknown) => void };
  const at = path.join(dir, 'radata-journal');
  const until = async (ready: () => boolean): Promise<void> => { for (let i = 0; i < 400 && !ready(); i += 1) await new Promise((r) => setTimeout(r, 5)); expect(ready()).toBe(true); };
  const open = (retryMs?: number) => {
    const saves: Saved[] = []; const reads: string[] = [];
    const rad = (key: string, data: any, cb: any) => { if (typeof data === 'function') { reads.push(key); data(); } else saves.push({ key, data, cb }); };
    const log: string[] = [];
    const journal: RadiskWriteJournal = journalRadisk(rad, { until: 1000 }, at, (line) => log.push(line), retryMs);
    return { saves, reads, log, journal };
  };

  it('confirms before Radisk has written, and forgets a file once Radisk has', async () => {
    const { saves, journal } = open();
    const acks: unknown[] = [];
    journal.rad('a', { ':': 1, '>': 1 }, (error: unknown) => acks.push(error));
    await until(() => acks.length === 1);
    expect(acks).toEqual([undefined]);
    expect(files()).toHaveLength(1);
    expect(await journal.settled(10)).toBe(false);
    saves[0]!.cb(undefined, 1);
    expect(files()).toEqual([]);
    expect(acks).toHaveLength(1);
    expect(await journal.settled(10)).toBe(true);
  });

  // BUG-1 (2026-12-24): what is only handed to the system is lost in a power cut.
  it('confirms a line only once it is forced to the disk; a disk that refuses still confirms it', async () => {
    const forced: Array<(error?: Error | null) => void> = [];
    const sync = jest.spyOn(fs, 'fdatasync').mockImplementation(((_fd: number, cb: (error?: Error | null) => void) => { forced.push(cb); }) as never);
    try {
      const { saves, journal, log } = open();
      const acks: string[] = [];
      journal.rad('a', { ':': 1, '>': 1 }, (error: unknown) => acks.push(`a ${String(error)}`));
      await until(() => forced.length === 1);
      // Lines that arrive meanwhile share the next one.
      journal.rad('b', { ':': 2, '>': 1 }, (error: unknown) => acks.push(`b ${String(error)}`));
      journal.rad('c', { ':': 3, '>': 1 }, (error: unknown) => acks.push(`c ${String(error)}`));
      await new Promise((r) => setTimeout(r, 20));
      expect(acks).toEqual([]);
      expect(fs.readFileSync(path.join(at, files()[0]!), 'utf8')).toBe('["a",{":":1,">":1}]\n');
      forced[0]!(null);
      expect(acks).toEqual(['a undefined']);
      await until(() => forced.length === 2);
      forced[1]!(new Error('no such call'));
      expect(acks).toEqual(['a undefined', 'b undefined', 'c undefined']);
      expect(log.join()).toContain('cannot force to disk');
      for (const { cb } of saves) cb(undefined, 1);
      expect(files()).toEqual([]);
    } finally {
      sync.mockRestore();
    }
  });

  it('keeps a record Radisk failed to store for the next start, and reads wait for it', async () => {
    const first = open();
    let acked = false;
    first.journal.rad('a', { ':': 'x', '>': 5 }, () => { acked = true; });
    await until(() => acked);
    first.saves[0]!.cb('disk full');
    expect(files()).toHaveLength(1);

    fs.appendFileSync(path.join(at, files()[0]!), '["b",{":":"cut o'); // killed in the middle of a line
    const second = open();
    second.journal.rad('a', () => undefined);
    expect(second.saves.map(({ key, data }) => [key, data])).toEqual([['a', { ':': 'x', '>': 5 }]]);
    expect(second.journal.replayed()).toBe(1);
    expect(second.reads).toEqual([]);
    second.saves[0]!.cb(undefined, 1);
    expect(second.reads).toEqual(['a']);
    expect(files()).toEqual([]);
  });

  // BUG-66 (2027-01-01): each start of a full phone counted as a failed one, and the fourth deleted the file.
  it('keeps what it confirmed through any number of starts on a full disk', async () => {
    const first = open();
    let acked = false;
    first.journal.rad('a', { ':': 'x', '>': 5 }, () => { acked = true; });
    await until(() => acked);
    first.saves[0]!.cb('disk full');
    for (let i = 0; i < 6; i += 1) {
      const start = open();
      expect(start.saves.map(({ key }) => key)).toEqual(['a']);
      start.saves[0]!.cb('disk full');
      expect(files()).toHaveLength(1);
    }
    const room = open();
    room.saves[0]!.cb(undefined, 1);
    expect(files()).toEqual([]);
  });

  // BUG-67 (2027-01-01): my own message sent from a full phone showed as sent and was gone after a restart.
  it('saves what the disk refused as soon as it takes it, the newest value only', async () => {
    fs.writeFileSync(at, 'not a folder'); // the journal cannot be written either
    const { saves, journal } = open(20);
    const acks: unknown[] = [];
    journal.rad('a', { ':': 'old', '>': 1 }, (error: unknown) => acks.push(error));
    journal.rad('a', { ':': 'new', '>': 2 }, (error: unknown) => acks.push(error));
    await new Promise((r) => setTimeout(r, 20));
    saves[1]!.cb('disk full'); saves[0]!.cb('disk full');
    expect(acks).toEqual(['disk full', 'disk full']);
    await until(() => saves.length === 3);
    expect(saves[2]!.data).toEqual({ ':': 'new', '>': 2 });
    saves[2]!.cb('disk full'); // still full
    fs.unlinkSync(at);
    await until(() => saves.length === 4);
    saves[3]!.cb(undefined, 1);
    await new Promise((r) => setTimeout(r, 60));
    expect(saves).toHaveLength(4);
    expect(acks).toHaveLength(2);
  });

  it('an erase also forgets what the disk refused', async () => {
    const { saves, journal } = open(20);
    journal.rad('a', { ':': 'x', '>': 1 }, () => undefined);
    journal.rad('b', { ':': 'y', '>': 1 }, () => undefined);
    await until(() => files().length === 1);
    saves[0]!.cb('disk full');
    await journal.wipe();
    saves[1]!.cb('disk full'); // its answer comes after the erase
    await new Promise((r) => setTimeout(r, 80));
    expect(saves).toHaveLength(2);
  });

  it('gives up on a file whose replay never finishes', async () => {
    const first = open();
    let acked = false;
    first.journal.rad('a', { ':': 'x', '>': 5 }, () => { acked = true; });
    await until(() => acked);
    for (let i = 0; i < 3; i += 1) expect(open().saves).toHaveLength(1); // each start dies in it
    const last = open();
    expect(last.saves).toHaveLength(0);
    expect(files()).toEqual([]);
  });

  it('an erase leaves nothing to bring back', async () => {
    const { journal } = open();
    let acked = false;
    journal.rad('a', { ':': 'x', '>': 5 }, () => { acked = true; });
    await until(() => acked);
    await journal.wipe();
    expect(files()).toEqual([]);
    expect(open().saves).toEqual([]);
  });

  it('falls back to Radisk\'s own answer when the journal cannot be written', async () => {
    fs.writeFileSync(at, 'not a folder');
    const { saves, journal } = open();
    const acks: unknown[] = [];
    journal.rad('a', { ':': 1, '>': 1 }, (error: unknown) => acks.push(error));
    await new Promise((r) => setTimeout(r, 20));
    expect(acks).toEqual([]);
    saves[0]!.cb('disk full');
    expect(acks).toEqual(['disk full']);
  });
});
