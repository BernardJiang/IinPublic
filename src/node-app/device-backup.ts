/**
 * The backup file (BUG-8, owner 2026-12-25): everything this device holds of its person, in one file
 * locked with a password. A website install and a Play install have different signers, so changing over
 * means an uninstall, which deletes the app's data; the file carries it across, to a new phone too.
 *
 * What is in it: the node's store (`radata`), shared files (`ipfs`), Nearby's list state, and the identity
 * with its private key: without the key the next install would be a new person to everyone. Hence the
 * password, asked for each time and never stored; without it nobody, including us, can open the file.
 *
 * Form: one line of JSON (how the key is derived; it names nobody), then blocks of up to 64 KB, each its
 * length and AES-256-GCM ciphertext. A block's nonce is its number and whether it is the last one, and
 * the first line is authenticated with every block: a file cut short, changed or put together from two
 * does not open. Inside is a gzip stream of records: a length, `{ n: name, s: size }`, the bytes.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable, Transform, type TransformCallback } from 'stream';
import { pipeline } from 'stream/promises';
import zlib from 'zlib';
import { isNewerVersion } from '../shared/semver-compare';

export type BackupIdentity = { pub: string; priv: string; epub: string; epriv: string };
export type BackupHeader = { iinpublic: 'backup'; v: 1; kdf: 'scrypt'; N: number; r: number; p: number; salt: string; at: number; app: string };

export const BACKUP_VERSION = 1;
const BLOCK = 64 * 1024;
const TAG = 16;
const HEADER_MAX = 1024;
/** OWASP's scrypt setting that needs 32 MB at a time: the oldest test phone has 2 GB of memory. */
const SCRYPT = { N: 32_768, r: 8, p: 3 } as const;
/** What a backup holds of the node's data folder; anything else in a file is refused. */
const FOLDERS = ['radata', 'ipfs'] as const;
const FILES = ['peer-host-storage.json'] as const;
const IDENTITY = 'identity.json';
const END = 'end';

/** A restore waits here, complete and marked, until the node's next start puts it in place. */
const STAGING = 'restore-ready';
const STAGING_MARK = 'complete.json';
/** When this device was restored (`graph-sync.ts` `restoredAt`). */
const RESTORED = 'restored.json';
/** The data went into a backup file and this copy has stopped. */
const MOVED = 'moved.json';

export class BackupError extends Error {
  constructor(readonly code: 'password' | 'not-a-backup' | 'newer' | 'damaged') { super(code); }
}

const deriveKey = (password: string, header: BackupHeader): Promise<Buffer> => new Promise((resolve, reject) => {
  const { N, r, p } = header;
  crypto.scrypt(password, Buffer.from(header.salt, 'base64'), 32, { N, r, p, maxmem: 256 * N * r }, (error, key) => (error ? reject(error) : resolve(key)));
});
function nonce(block: number, last: boolean): Buffer {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32BE(block, 7);
  bytes[11] = last ? 1 : 0;
  return bytes;
}

/** Cuts a stream into blocks and locks each; the last one says so. */
class Lock extends Transform {
  private held: Buffer = Buffer.alloc(0);
  private block = 0;
  constructor(private readonly key: Buffer, private readonly line: Buffer) { super(); this.push(line); }
  private lock(plain: Buffer, last: boolean): void {
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, nonce(this.block, last));
    cipher.setAAD(this.line);
    const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    this.push(Buffer.concat([length, body]));
    this.block += 1;
  }
  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.held = this.held.length ? Buffer.concat([this.held, chunk]) : chunk;
    // One byte more than a block waits: whether a block is the last one is known only at the end.
    while (this.held.length > BLOCK) { this.lock(this.held.subarray(0, BLOCK), false); this.held = this.held.subarray(BLOCK); }
    done();
  }
  override _flush(done: TransformCallback): void { this.lock(this.held, true); done(); }
}

/** Reads exactly what it is asked for from a stream. */
class Reader {
  private readonly source: AsyncIterator<Buffer>;
  private held: Buffer[] = [];
  private size = 0;
  constructor(source: AsyncIterable<Buffer | string>) { this.source = source[Symbol.asyncIterator]() as AsyncIterator<Buffer>; }
  private async more(): Promise<boolean> {
    const { value, done } = await this.source.next();
    if (done) return false;
    const chunk = Buffer.from(value);
    this.held.push(chunk);
    this.size += chunk.length;
    return true;
  }
  /** `size` bytes, or fewer at the end. */
  async take(size: number): Promise<Buffer> {
    while (this.size < size && await this.more()) { /* goes on */ }
    const all = this.held.length === 1 ? this.held[0]! : Buffer.concat(this.held);
    const taken = all.subarray(0, size);
    this.held = [all.subarray(taken.length)];
    this.size = this.held[0]!.length;
    return taken;
  }
  async line(max: number): Promise<Buffer | undefined> {
    for (;;) {
      const all = Buffer.concat(this.held);
      this.held = [all];
      const end = all.indexOf(10);
      if (end >= 0 && end < max) return this.take(end + 1);
      if (all.length >= max || !await this.more()) return undefined;
    }
  }
}

function headerOf(line: Buffer | undefined): BackupHeader {
  let header: Partial<BackupHeader> = {};
  try { header = JSON.parse(line?.toString('utf8') ?? '') as Partial<BackupHeader>; } catch { /* below */ }
  if (header?.iinpublic !== 'backup') throw new BackupError('not-a-backup');
  if (header.v !== BACKUP_VERSION) throw new BackupError('newer');
  const { N, r, p } = header;
  // A file from anywhere names these: no more work than one of ours asks for.
  if (header.kdf !== 'scrypt' || typeof header.salt !== 'string' || !Number.isInteger(Math.log2(N ?? 0)) || N! < 2 || N! > 131_072 || r !== 8 || !Number.isInteger(p) || p! < 1 || p! > 4) {
    throw new BackupError('damaged');
  }
  return header as BackupHeader;
}

async function* unlock(reader: Reader, key: Buffer, line: Buffer): AsyncGenerator<Buffer> {
  let next = await reader.take(4);
  for (let block = 0; ; block += 1) {
    const length = next.length === 4 ? next.readUInt32BE(0) : 0;
    if (length < TAG || length > BLOCK + TAG) throw new BackupError('damaged');
    const body = await reader.take(length);
    if (body.length !== length) throw new BackupError('damaged');
    next = await reader.take(4);
    const last = next.length === 0;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce(block, last));
    decipher.setAAD(line);
    decipher.setAuthTag(body.subarray(length - TAG));
    let plain: Buffer;
    // The first block tells a wrong password; past it the password is right and the file is not.
    try { plain = Buffer.concat([decipher.update(body.subarray(0, length - TAG)), decipher.final()]); } catch { throw new BackupError(block === 0 ? 'password' : 'damaged'); }
    yield plain;
    if (last) return;
  }
}

async function* filesIn(dataDir: string, folder: string): AsyncGenerator<string> {
  const entries = await fs.promises.readdir(path.join(dataDir, folder), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const name = `${folder}/${entry.name}`;
    if (entry.isDirectory()) yield* filesIn(dataDir, name);
    else if (entry.isFile() && !name.endsWith('.tmp')) yield name;
  }
}

const record = (name: string, size: number): Buffer => {
  const about = Buffer.from(JSON.stringify({ n: name, s: size }));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(about.length);
  return Buffer.concat([length, about]);
};

async function* records(dataDir: string, identity: BackupIdentity): AsyncGenerator<Buffer> {
  const own = Buffer.from(JSON.stringify(identity));
  yield record(IDENTITY, own.length);
  yield own;
  const names: string[] = [...FILES.filter((name) => fs.existsSync(path.join(dataDir, name)))];
  for (const folder of FOLDERS) for await (const name of filesIn(dataDir, folder)) names.push(name);
  for (const name of names) {
    const file = await fs.promises.open(path.join(dataDir, name), 'r');
    try {
      const { size } = await file.stat();
      yield record(name, size);
      let left = size;
      while (left > 0) {
        const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(BLOCK, left)), 0, Math.min(BLOCK, left));
        if (!bytesRead) throw new Error(`${name} changed while it was read`);
        left -= bytesRead;
        yield buffer.subarray(0, bytesRead);
      }
    } finally {
      await file.close();
    }
  }
  yield record(END, names.length);
}

/** Writes the backup into `out`. The node must have stopped writing (`core-routes.ts` `halt`). */
export async function writeBackup(options: { dataDir: string; password: string; identity: BackupIdentity; app: string; out: NodeJS.WritableStream; now?: number }): Promise<void> {
  const header: BackupHeader = {
    iinpublic: 'backup', v: BACKUP_VERSION, kdf: 'scrypt', ...SCRYPT,
    salt: crypto.randomBytes(16).toString('base64'), at: options.now ?? Date.now(), app: options.app,
  };
  const line = Buffer.from(`${JSON.stringify(header)}\n`);
  const key = await deriveKey(options.password, header);
  await pipeline(Readable.from(records(options.dataDir, options.identity)), zlib.createGzip({ level: 4 }), new Lock(key, line), options.out);
}

/** Where a record of a backup goes, or undefined for a name that no backup of ours has. */
function placeOf(name: string, into: string): string | undefined {
  if ((FILES as readonly string[]).includes(name)) return path.join(into, name);
  const parts = name.split('/');
  if (parts.length < 2 || parts.length > 8 || !(FOLDERS as readonly string[]).includes(parts[0]!)) return undefined;
  if (parts.some((part) => !part || part === '.' || part === '..' || part.length > 255 || /[\\\0]/.test(part))) return undefined;
  return path.join(into, ...parts);
}

/**
 * Opens a backup and lays it ready beside the node's data. Nothing the device holds is touched:
 * `commitRestore` marks it, and the next start puts it in place. Returns whose backup it is.
 */
export async function stageRestore(options: { dataDir: string; password: string; source: AsyncIterable<Buffer | string>; app?: string }): Promise<{ identity: BackupIdentity; at: number; app: string }> {
  const staging = path.join(options.dataDir, STAGING);
  await fs.promises.rm(staging, { recursive: true, force: true });
  await fs.promises.mkdir(staging, { recursive: true });
  try {
    const reader = new Reader(options.source);
    const line = await reader.line(HEADER_MAX);
    const header = headerOf(line);
    // A newer app may keep its data in a way this one does not know.
    if (options.app && isNewerVersion(String(header.app ?? ''), options.app)) throw new BackupError('newer');
    const key = await deriveKey(options.password, header);
    const gunzip = zlib.createGunzip();
    const feeding = pipeline(Readable.from(unlock(reader, key, line!)), gunzip);
    let identity: BackupIdentity | undefined;
    let ended = false;
    const unpack = async (): Promise<void> => {
      const plain = new Reader(gunzip);
      let count = 0;
      while (!ended) {
        const length = await plain.take(4);
        const about = length.length === 4 && length.readUInt32BE(0) <= 4096 ? await plain.take(length.readUInt32BE(0)) : undefined;
        const { n: name, s: size } = JSON.parse(about?.toString('utf8') ?? 'null') as { n: string; s: number };
        if (typeof name !== 'string' || !Number.isSafeInteger(size) || size < 0) throw new BackupError('damaged');
        if (name === END) { ended = size === count; break; }
        if (name === IDENTITY) {
          if (size > 4096) throw new BackupError('damaged');
          identity = JSON.parse((await plain.take(size)).toString('utf8')) as BackupIdentity;
          continue;
        }
        const place = placeOf(name, staging);
        if (!place) throw new BackupError('damaged');
        await fs.promises.mkdir(path.dirname(place), { recursive: true });
        const file = await fs.promises.open(place, 'wx', 0o600);
        try {
          for (let left = size; left > 0;) {
            const bytes = await plain.take(Math.min(BLOCK, left));
            if (!bytes.length) throw new BackupError('damaged');
            await file.write(bytes);
            left -= bytes.length;
          }
        } finally {
          await file.close();
        }
        count += 1;
      }
    };
    await Promise.all([feeding, unpack()]).catch((error) => {
      if (error instanceof BackupError || (error as NodeJS.ErrnoException)?.code === 'ENOSPC') throw error;
      throw new BackupError('damaged');
    });
    if (!ended || !identity || (['pub', 'priv', 'epub', 'epriv'] as const).some((part) => typeof identity![part] !== 'string' || !identity![part])) throw new BackupError('damaged');
    return { identity, at: header.at, app: String(header.app ?? '') };
  } catch (error) {
    await fs.promises.rm(staging, { recursive: true, force: true });
    throw error;
  }
}

/** The page holds the identity now: the next start of the node takes the laid out data. */
export function commitRestore(dataDir: string, now = Date.now()): void {
  const mark = path.join(dataDir, STAGING, STAGING_MARK);
  const file = fs.openSync(mark, 'w', 0o600);
  try { fs.writeSync(file, JSON.stringify({ at: now })); fs.fsyncSync(file); } finally { fs.closeSync(file); }
}

/** Before the node opens its store: puts a committed restore in place. Stopped halfway, the next start goes on. */
export function applyRestore(dataDir: string, log: (message: string) => void = () => undefined): boolean {
  const staging = path.join(dataDir, STAGING);
  if (!fs.existsSync(staging)) return false;
  let at: number;
  try {
    at = Number((JSON.parse(fs.readFileSync(path.join(staging, STAGING_MARK), 'utf8')) as { at: number }).at);
  } catch {
    // Never committed: the app was closed between the password and the change-over.
    fs.rmSync(staging, { recursive: true, force: true });
    return false;
  }
  // First of all, so that no start in between runs on this data without knowing it was restored.
  fs.writeFileSync(path.join(dataDir, RESTORED), JSON.stringify({ at }), { mode: 0o600 });
  const old = path.join(dataDir, 'restore-replaced');
  for (const name of [...FOLDERS, 'radata-journal', 'peer-host-resume.json', 'background-agent-journal.sea', ...FILES]) {
    const [from, to] = [path.join(staging, name), path.join(dataDir, name)];
    const taken = path.join(staging, `${name}.taken`);
    if (fs.existsSync(taken)) continue;
    fs.rmSync(old, { recursive: true, force: true });
    if (fs.existsSync(to)) fs.renameSync(to, old);
    if (fs.existsSync(from)) fs.renameSync(from, to);
    fs.writeFileSync(taken, '');
  }
  fs.rmSync(old, { recursive: true, force: true });
  fs.rmSync(path.join(dataDir, MOVED), { force: true });
  fs.rmSync(staging, { recursive: true, force: true });
  log('[backup] this device was restored from a backup file');
  return true;
}

/** Making a backup, or moved on: nothing in this process may take in or change the person's data. */
export const deviceState = { stopped: false };

const readAt = (file: string): number | undefined => {
  try {
    const at = Number((JSON.parse(fs.readFileSync(file, 'utf8')) as { at: number }).at);
    return Number.isFinite(at) ? at : undefined;
  } catch { return undefined; }
};
export const restoredAt = (dataDir: string): number | undefined => readAt(path.join(dataDir, RESTORED));
export const movedAt = (dataDir: string): number | undefined => readAt(path.join(dataDir, MOVED));
export function setMoved(dataDir: string, at: number | null): void {
  const file = path.join(dataDir, MOVED);
  if (at === null) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, JSON.stringify({ at }), { mode: 0o600 });
}
/** An erased device is a new one. */
export function forgetRestore(dataDir: string, options: { sameDevice?: boolean } = {}): void {
  // Erased with the ID kept (FEAT-14) this is still the device that was restored: someone not met since
  // the restore may be further in my log than I know (`graph-sync.ts` `restoredAt`).
  for (const name of options.sameDevice ? [MOVED, STAGING] : [RESTORED, MOVED, STAGING]) fs.rmSync(path.join(dataDir, name), { recursive: true, force: true });
}
