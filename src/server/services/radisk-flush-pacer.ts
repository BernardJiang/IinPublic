/**
 * How long an embedded node's Radisk gathers writes before it flushes them, chosen as it runs.
 *
 * Every acknowledged write in the node's device core waits for the flush that carries it, and one
 * core request often makes several writes one after another (a record, then its parent links; a
 * journaled mailbox post makes several). With a fixed 1 s wait (chosen 2026-11-21 because whole-file
 * rewrites were ~30 % of a C10's CPU under five-phone load), a conversation row took 1.1 s, a
 * journaled mailbox post 4–5 s, and an answer took 7 s to reach the other node (phone-path/28,
 * 2026-12-07). So: flush soon (100 ms) while the disk is quiet, and gather for 1 s only while
 * Radisk is rewriting a lot (≥ 4 MB in the last 2 s). A flush rewrites whole files, so the bytes
 * it writes are what it costs.
 */
export type RadiskFlushPacerOptions = {
  quickMs?: number;
  busyMs?: number;
  windowMs?: number;
  busyBytes?: number;
};

export class RadiskFlushPacer {
  private readonly quickMs: number;
  private readonly busyMs: number;
  private readonly windowMs: number;
  private readonly busyBytes: number;
  private readonly flushes: Array<{ at: number; bytes: number }> = [];
  private bytesInWindow = 0;

  constructor(options: RadiskFlushPacerOptions = {}) {
    this.quickMs = options.quickMs ?? 100;
    this.busyMs = options.busyMs ?? 1_000;
    this.windowMs = options.windowMs ?? 2_000;
    this.busyBytes = options.busyBytes ?? 4 * 1024 * 1024;
  }

  /** Radisk wrote a file of `bytes`. */
  flushed(bytes: number, now = Date.now()): void {
    this.flushes.push({ at: now, bytes });
    this.bytesInWindow += bytes;
    this.forget(now);
  }

  /** The wait for the next batch. */
  waitMs(now = Date.now()): number {
    this.forget(now);
    return this.bytesInWindow >= this.busyBytes ? this.busyMs : this.quickMs;
  }

  private forget(now: number): void {
    while (this.flushes.length && now - this.flushes[0]!.at > this.windowMs) {
      this.bytesInWindow -= this.flushes.shift()!.bytes;
    }
  }
}

/**
 * Pace a Gun instance's Radisk: Radisk reads `opt.until` each time it starts a batch, and writes
 * each file through `opt.store.put(file, text, cb)`. Returns false if this Gun has no Radisk store.
 */
export function installRadiskFlushPacer(gun: any, pacer = new RadiskFlushPacer()): boolean {
  const opt = gun?._?.opt;
  const store = opt?.store;
  if (!opt || !store || typeof store.put !== 'function' || store.__flushPaced) return false;
  const put = store.put.bind(store);
  store.put = (file: string, data: unknown, cb: (...args: unknown[]) => void) => {
    pacer.flushed(typeof data === 'string' ? data.length : 0);
    opt.until = pacer.waitMs();
    return put(file, data, cb);
  };
  store.__flushPaced = true;
  opt.until = pacer.waitMs();
  // Back to the quick wait once a busy spell is over, even if no flush comes to say so.
  const timer = setInterval(() => { opt.until = pacer.waitMs(); }, 500);
  timer.unref?.();
  return true;
}
