/**
 * Says that this device has no storage space left (BUG-67, 2027-01-01). On a full phone everything
 * looked as usual: a message showed as sent, reached the other person, and was gone here after a restart.
 * Called wherever a write to the device core fails; one notice in ten minutes.
 */
const FULL = /ENOSPC|EDQUOT|QuotaExceeded/i;
const AGAIN_MS = 10 * 60_000;

let tell: (() => void) | undefined;
let toldAt: number | undefined;

export function onStorageFull(listener: () => void): void {
  tell = listener;
  toldAt = undefined;
}

export function noteFailedWrite(error: unknown): void {
  if (!tell || !FULL.test(String(error))) return;
  const now = Date.now();
  // A clock set back must not silence it.
  if (toldAt !== undefined && Math.abs(now - toldAt) < AGAIN_MS) return;
  toldAt = now;
  tell();
}
