/** @jest-environment node */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Writable } from 'stream';
import { randomBytes } from 'crypto';
import { applyRestore, commitRestore, forgetRestore, movedAt, restoredAt, setMoved, stageRestore, writeBackup } from '../../node-app/device-backup';

const identity = { pub: 'p.p', priv: 'secret-signing-key', epub: 'e.e', epriv: 'secret-pair-key' };
const PASSWORD = 'пароль 密码 correct horse';
let dirs: string[] = [];
const dir = () => { const made = fs.mkdtempSync(path.join(os.tmpdir(), 'iin-backup-')); dirs.push(made); return made; };
afterEach(() => { for (const made of dirs) fs.rmSync(made, { recursive: true, force: true }); dirs = []; });

const put = (root: string, name: string, bytes: Buffer | string) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), bytes);
};
const tree = (root: string): Record<string, string> => Object.fromEntries(
  (fs.readdirSync(root, { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort()
    .map((file) => [path.relative(root, file), fs.readFileSync(file).toString('base64')]),
);
async function backup(dataDir: string, password = PASSWORD): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await writeBackup({ dataDir, password, identity, app: '1.0.462', now: 1_000, out: new Writable({ write(chunk, _e, done) { chunks.push(Buffer.from(chunk)); done(); } }) });
  return Buffer.concat(chunks);
}
async function* inPieces(bytes: Buffer, size: number): AsyncGenerator<Buffer> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}
const stage = (dataDir: string, bytes: Buffer, password = PASSWORD, size = 50_000, app = '1.0.462') => stageRestore({ dataDir, password, app, source: inPieces(bytes, size) });
const filled = () => {
  const root = dir();
  put(root, 'radata/%1C', 'index');
  put(root, 'radata/!', '');
  put(root, 'radata/local%2Fmine', randomBytes(300_000));
  put(root, 'ipfs/blocks/AB/CD.data', randomBytes(64 * 1024));
  put(root, 'ipfs/pinned', '');
  put(root, 'peer-host-storage.json', '{"a":"1"}');
  return root;
};

it('carries everything to an empty device, and only after the change-over', async () => {
  const from = filled();
  put(from, 'node-last-crash.log', 'not part of a backup');
  const bytes = await backup(from);
  expect(bytes.includes('secret')).toBe(false);
  const to = dir();
  put(to, 'radata/%1C', 'the new install');
  put(to, 'radata/local%2Fother', 'the new install');
  put(to, 'radata-journal/1.0.log', 'a write of the new install');
  const before = tree(to);
  // The pieces a phone reads a file in do not line up with anything.
  await expect(stage(to, bytes, PASSWORD, 777)).resolves.toEqual({ identity, at: 1_000, app: '1.0.462' });
  expect(Object.keys(tree(to)).filter((name) => !name.startsWith('restore-ready'))).toEqual(Object.keys(before));
  commitRestore(to, 5_000);
  expect(applyRestore(to)).toBe(true);
  const { 'restored.json': mark, ...after } = tree(to);
  const { 'node-last-crash.log': _log, ...expected } = tree(from);
  expect(after).toEqual(expected);
  expect(mark).toBeDefined();
  expect(restoredAt(to)).toBe(5_000);
  expect(applyRestore(to)).toBe(false);
});

it('leaves the device as it was when the app closed before the change-over', async () => {
  const to = dir();
  put(to, 'radata/%1C', 'mine');
  await stage(to, await backup(filled()));
  expect(applyRestore(to)).toBe(false);
  expect(Object.keys(tree(to))).toEqual(['radata/%1C']);
  expect(restoredAt(to)).toBeUndefined();
});

it('goes on after being stopped halfway through the change-over', async () => {
  const from = filled();
  const to = dir();
  put(to, 'radata/%1C', 'mine');
  put(to, 'ipfs/old', 'mine');
  await stage(to, await backup(from));
  commitRestore(to, 5_000);
  const rename = fs.renameSync;
  let left = 3;
  const spy = jest.spyOn(fs, 'renameSync').mockImplementation((a, b) => { if ((left -= 1) < 0) throw new Error('stopped'); rename(a, b); });
  expect(() => applyRestore(to)).toThrow('stopped');
  spy.mockRestore();
  expect(applyRestore(to)).toBe(true);
  const { 'restored.json': _mark, ...after } = tree(to);
  expect(after).toEqual(tree(from));
});

it('says what is wrong with a file, and keeps nothing of it', async () => {
  const bytes = await backup(filled());
  const to = dir();
  const code = (work: Promise<unknown>) => work.then(() => 'opened', (error: { code?: string }) => error.code);
  expect(await code(stage(to, bytes, 'wrong password'))).toBe('password');
  expect(await code(stage(to, Buffer.from('a holiday picture')))).toBe('not-a-backup');
  expect(await code(stage(to, randomBytes(100_000)))).toBe('not-a-backup');
  expect(await code(stage(to, Buffer.from(bytes.toString('latin1').replace('"v":1', '"v":2'), 'latin1')))).toBe('newer');
  // Made by a newer app: this one may not understand its data. An older app's file is fine.
  expect(await code(stage(to, bytes, PASSWORD, 50_000, '1.0.461'))).toBe('newer');
  expect(await code(stage(dir(), bytes, PASSWORD, 50_000, '1.0.500'))).toBe('opened');
  // Cut short at a block's end and elsewhere, one byte changed, something added.
  const headerEnd = bytes.indexOf(10) + 1;
  const firstBlock = headerEnd + 4 + bytes.readUInt32BE(headerEnd);
  for (const damaged of [bytes.subarray(0, bytes.length - 1), bytes.subarray(0, firstBlock + 4 + bytes.readUInt32BE(firstBlock)), Buffer.concat([bytes, Buffer.from('x')])]) {
    expect(await code(stage(to, damaged))).toBe('damaged');
  }
  const changed = Buffer.from(bytes);
  changed[firstBlock + 100]! ^= 1;
  expect(await code(stage(to, changed))).toBe('damaged');
  expect(tree(to)).toEqual({});
});

it('remembers that the data moved on, until the app is used again or erased', () => {
  const root = dir();
  expect(movedAt(root)).toBeUndefined();
  setMoved(root, 7);
  expect(movedAt(root)).toBe(7);
  setMoved(root, null);
  expect(movedAt(root)).toBeUndefined();
  setMoved(root, 8);
  fs.writeFileSync(path.join(root, 'restored.json'), '{"at":3}');
  forgetRestore(root);
  expect([movedAt(root), restoredAt(root)]).toEqual([undefined, undefined]);
});
