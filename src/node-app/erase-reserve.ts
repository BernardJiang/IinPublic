/**
 * Room for an erase on a full phone (BUG-68, 2027-01-01). Before an erase deletes anything it notes a few
 * things in small files: where each person's log stood, and the signed manifest. With no space left that
 * failed, so a full phone could not be erased. The node holds 1 MB for it and lets go as the erase begins.
 */
import fs from 'fs';
import path from 'path';

const RESERVE = 'erase-reserve';
const RESERVE_BYTES = 1024 * 1024;
/** With less than this left, others need the room more. */
const PLENTY_BYTES = 20 * 1024 * 1024;

export function holdEraseReserve(dataDir: string): void {
  const file = path.join(dataDir, RESERVE);
  try {
    if (fs.existsSync(file) && fs.statSync(file).size === RESERVE_BYTES) return;
    const disk = fs.statfsSync(dataDir);
    if (disk.bavail * disk.bsize < PLENTY_BYTES) return;
    fs.writeFileSync(file, Buffer.alloc(RESERVE_BYTES, 1));
  } catch (error) {
    console.warn('[erase] no reserve:', (error as Error)?.message ?? error);
    freeEraseReserve(dataDir); // half of it helps nobody
  }
}

export function freeEraseReserve(dataDir: string): void {
  try { fs.rmSync(path.join(dataDir, RESERVE), { force: true }); } catch { /* the erase says what it lacks */ }
}
