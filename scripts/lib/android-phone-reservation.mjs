import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RESERVED = 'IINPUBLIC_ANDROID_RESERVED_SERIALS';
const OWNER = 'IINPUBLIC_ANDROID_RESERVATION_PID';

function inheritedReservation() {
  const pid = Number(process.env[OWNER]);
  if (!Number.isInteger(pid) || pid <= 0) return new Set();
  try {
    process.kill(pid, 0);
    return new Set((process.env[RESERVED] || '').split(',').filter(Boolean));
  } catch {
    return new Set();
  }
}

/** Hold kernel locks across workspaces for the lifetime of the sweep process. */
export function reserveAndroidPhones(serials, { directory = path.join(os.tmpdir(), 'iinpublic-android-phone-locks') } = {}) {
  const requested = [...new Set(serials)].sort();
  const inherited = inheritedReservation();
  const previousOwner = process.env[OWNER];
  if (requested.every((serial) => inherited.has(serial))) return () => {};

  // The macOS lockf and Linux flock utilities can lock an inherited file descriptor. The lock
  // persists on the same open file description in Node, and the kernel releases it on exit.
  // Keep the lock files themselves: unlinking a locked inode would allow a second owner.
  const utility = process.platform === 'darwin' ? 'lockf' : process.platform === 'linux' ? 'flock' : null;
  if (!utility) {
    console.warn('[android-reservation] host-level device locks unavailable on this platform');
    return () => {};
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const descriptors = [];
  const release = () => {
    for (const fd of descriptors.splice(0)) fs.closeSync(fd);
    if (inherited.size) {
      process.env[RESERVED] = [...inherited].join(',');
      process.env[OWNER] = previousOwner;
    } else {
      delete process.env[RESERVED];
      delete process.env[OWNER];
    }
  };
  try {
    for (const serial of requested.filter((serial) => !inherited.has(serial))) {
      const file = path.join(directory, createHash('sha256').update(serial).digest('hex'));
      const fd = fs.openSync(file, 'a', 0o600);
      descriptors.push(fd);
      const args = utility === 'lockf' ? ['-t', '0', '3'] : ['-n', '-E', '75', '3'];
      const locked = spawnSync(utility, args, { stdio: ['ignore', 'ignore', 'pipe', fd], timeout: 5_000 });
      if (locked.error?.code === 'ENOENT') {
        release();
        console.warn(`[android-reservation] ${utility} unavailable; host-level device locks disabled`);
        return () => {};
      }
      if (locked.status === 75) throw new Error(`Android phone ${serial} is reserved by another sweep on this host.`);
      if (locked.status !== 0) throw new Error(`Could not reserve Android phone ${serial}: ${locked.error?.message || locked.stderr?.toString().trim() || `exit ${locked.status}`}`);
    }
  } catch (error) {
    release();
    throw error;
  }
  process.env[RESERVED] = [...new Set([...inherited, ...requested])].join(',');
  process.env[OWNER] = String(process.pid);
  return release;
}
