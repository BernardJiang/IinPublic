/**
 * "Erase my data, keep my ID" on the node's disk (FEAT-14). Where each person's log stood is written to a
 * file before anything is deleted: a process that dies in between would otherwise start with an empty store
 * and lose its place in every exchange for good (`kept-logs.ts`). The file also says that an erase was
 * running, so the next start finishes it.
 */
import fs from 'fs';
import path from 'path';
import type { KeptLogs } from '../core/device-graph/sync/kept-logs';

const ERASING = 'erasing.json';
/** What this node keeps of the person, beside the key (the page's) and settings of the node itself. */
const DATA = ['radata', 'radata-journal', 'ipfs', 'hub-outbox', 'peer-host-storage.json', 'peer-host-resume.json', 'background-agent-journal.sea', 'restore-ready', 'moved.json'];
/** `erased`: nothing is left to delete, the logs only have to go back into the store. */
type Erasing = { logs: KeptLogs; erased?: true };

function read(dataDir: string): Erasing | undefined {
  try {
    const erasing = JSON.parse(fs.readFileSync(path.join(dataDir, ERASING), 'utf8')) as Partial<Erasing>;
    return erasing?.logs && typeof erasing.logs === 'object' ? erasing as Erasing : undefined;
  } catch { return undefined; }
}

function write(dataDir: string, erasing: Erasing): void {
  const file = path.join(dataDir, ERASING);
  fs.mkdirSync(dataDir, { recursive: true });
  const open = fs.openSync(`${file}.new`, 'w', 0o600);
  try { fs.writeSync(open, JSON.stringify(erasing)); fs.fsyncSync(open); } finally { fs.closeSync(open); }
  fs.renameSync(`${file}.new`, file);
}

/** Asked again after an erase that failed halfway, the store may hold less than the file: both count. */
export function beginKeptErase(dataDir: string, logs: KeptLogs): void {
  write(dataDir, { logs: { ...read(dataDir)?.logs, ...logs } });
}

export function markKeptErased(dataDir: string): void {
  const erasing = read(dataDir);
  if (erasing) write(dataDir, { ...erasing, erased: true });
}

/** The logs of an erase that has begun and not ended. */
export function keptEraseLogs(dataDir: string): KeptLogs | undefined { return read(dataDir)?.logs; }

export function endKeptErase(dataDir: string): void {
  fs.rmSync(path.join(dataDir, ERASING), { force: true });
}

/** Before the store opens: the app was stopped in the middle of an erase the person had confirmed. */
export function finishKeptErase(dataDir: string, log: (message: string) => void = () => undefined): boolean {
  const erasing = read(dataDir);
  if (!erasing || erasing.erased) return false;
  for (const name of DATA) fs.rmSync(path.join(dataDir, name), { recursive: true, force: true });
  write(dataDir, { ...erasing, erased: true });
  log('[erase] finished the erase the app was stopped in');
  return true;
}
