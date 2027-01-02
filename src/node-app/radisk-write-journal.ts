/**
 * A write journal under an embedded node's Radisk (D10, 2026-12-23).
 *
 * Radisk gathers writes in memory for a second and then rewrites whole files, and only then
 * acknowledges them. A phone's process killed meanwhile lost everything in that second, and everything
 * queued behind it: five quick messages on screen, one kept (phone-path/26 killed at 1.2 s).
 *
 * Every write is now first appended to a small file, and acknowledged once it is there (milliseconds).
 * Radisk writes its own files as before; a journal file is deleted as soon as Radisk has written
 * all of it, so nothing deleted or erased lives on in it. What a killed process left behind is given to
 * Radisk again at the next start, before the first read is answered. Radisk never puts an older
 * value over a newer one (`patchRadiskLostWrites`), so replaying is safe in any order.
 *
 * A power cut takes what the system had not put on the disk yet, up to half a minute of files it had
 * reported written. So a journal line is confirmed only once it is forced to the disk (1-12 ms on the
 * test phones, 2026-12-24; writes that arrive meanwhile share the next one), and Radisk's own files are
 * forced too before the journal lines they replace go (`opt.sync`, scripts/patch-gun-radix.js).
 *
 * What a full disk refused stays in memory and is saved as soon as there is room (BUG-67, 2027-01-01).
 */
import fs from 'fs';
import path from 'path';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Done = (error?: unknown, ok?: unknown) => void;
type Segment = { file: string; fd: number; pending: number; openedAt: number; closed: boolean; failed: boolean };
type Line = { text: string; written: (segment: Segment | undefined) => void };

/** A journal file takes writes for this long, so that a busy node still finishes and deletes files. */
const SEGMENT_MS = 2_000;
/** A file whose replay never finished (the process died in it) is given up after this many starts. */
const MAX_REPLAYS = 3;
/** How often refused records are tried again, and the free space it takes: Radisk writes files of up to 1 MB. */
const RETRY_MS = 10_000;
const ROOM_BYTES = 5_000_000;
/** More refused records than this are not kept; the oldest go first. */
const MAX_HELD = 20_000;
/** Radisk's gathering time while it takes back what a killed process left. */
const REPLAY_FLUSH_MS = 10;

export type RadiskWriteJournal = {
  /** Radisk with the journal in front: use it in Radisk's place. */
  rad: any;
  /** Records taken back from a killed process at this start (0 after `wipe`). */
  replayed(): number;
  /** Resolves once Radisk has written everything it was given so far. */
  settled(timeoutMs: number): Promise<boolean>;
  /** Removes every journal file (Settings → Erase this device). */
  wipe(): Promise<void>;
};

const journals = new Map<string, RadiskWriteJournal>();

/** The journal of the Radisk that stores in `file` (Gun's `opt.file`), if it has one. */
export function radiskJournal(file: string): RadiskWriteJournal | undefined {
  return journals.get(file);
}

/** `opt` is the options object `rad` was made with: Radisk reads `opt.until` at each write. */
export function journalRadisk(rad: any, opt: { until?: number | undefined }, dir: string, log: (message: string) => void, retryMs = RETRY_MS): RadiskWriteJournal {
  let current: Segment | undefined;
  let waiting: Line[] = [];
  let writing = false;
  let serial = 0;
  let unsettled = 0;
  let idle: Array<() => void> = [];

  const remove = (segment: Segment): void => {
    segment.closed = true;
    if (current === segment) current = undefined;
    fs.close(segment.fd, () => undefined);
    try { fs.unlinkSync(segment.file); } catch { /* already gone */ }
  };
  const finish = (segment: Segment): void => {
    if (segment.pending === 0 && !segment.failed && !(segment === current && writing)) remove(segment);
  };
  const segmentForNow = (): Segment => {
    const now = Date.now();
    // A clock set back must not keep one file open for good.
    if (current && Math.abs(now - current.openedAt) < SEGMENT_MS) return current;
    const old = current;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${now}-${process.pid}-${(serial += 1)}.0.log`);
    current = { file, fd: fs.openSync(file, 'a', 0o600), pending: 0, openedAt: now, closed: false, failed: false };
    if (old) finish(old);
    return current;
  };
  const flush = (): void => {
    if (writing || waiting.length === 0) return;
    const lines = waiting;
    waiting = [];
    let segment: Segment;
    try {
      segment = segmentForNow();
    } catch (error) {
      log(`[journal] cannot open a file: ${String(error)}`);
      for (const line of lines) line.written(undefined);
      return;
    }
    segment.pending += lines.length;
    writing = true;
    const written = (error: Error | null | undefined): void => {
      writing = false;
      if (error) {
        log(`[journal] cannot write: ${String(error)}`);
        // These lines count as gone; a half-written one must not be followed by more.
        segment.pending -= lines.length;
        if (current === segment) current = undefined;
      }
      for (const line of lines) line.written(error ? undefined : segment);
      if (!segment.closed) finish(segment);
      flush();
    };
    fs.appendFile(segment.fd, lines.map((line) => line.text).join(''), (error) => {
      if (error) { written(error); return; }
      fs.fdatasync(segment.fd, (syncError) => {
        // Written, only not forced: still worth more than nothing, and Radisk stores it as well.
        if (syncError) log(`[journal] cannot force to disk: ${String(syncError)}`);
        written(undefined);
      });
    });
  };

  // --- what the disk refused ---
  const held = new Map<string, unknown>();
  let heldTimer: ReturnType<typeof setTimeout> | undefined;
  let era = 0; // an erase ends it: what was written before must not come back
  const writtenAt = (data: unknown): number => Number((data as { '>'?: unknown } | undefined)?.['>']) || 0;
  const room = (): boolean => {
    try {
      const disk = fs.statfsSync(path.dirname(dir));
      return disk.bavail * disk.bsize > ROOM_BYTES;
    } catch { return true; } // not known: the write itself will tell
  };
  const tryHeldLater = (): void => {
    if (heldTimer || held.size === 0) return;
    heldTimer = setTimeout(() => {
      heldTimer = undefined;
      if (room()) {
        const records = [...held];
        held.clear();
        for (const [key, data] of records) save(key, data, undefined, []);
      }
      tryHeldLater();
    }, retryMs);
    heldTimer.unref?.();
  };
  const hold = (key: string, data: unknown): void => {
    if (held.has(key) && writtenAt(held.get(key)) > writtenAt(data)) return;
    held.delete(key);
    held.set(key, data);
    if (held.size > MAX_HELD) held.delete(held.keys().next().value!);
    tryHeldLater();
  };

  const save = (key: string, data: unknown, cb: Done | undefined, rest: unknown[]): void => {
    let answered = false;
    const answer: Done = (error, ok) => { if (!answered) { answered = true; cb?.(error, ok); } };
    let segment: Segment | undefined;
    let journaled = false;
    let stored: { error?: unknown } | undefined;
    const began = era;
    unsettled += 1;
    const settle = (): void => {
      if (!segment || !stored) return;
      const mine = segment;
      segment = undefined;
      mine.pending -= 1;
      if (stored.error) mine.failed = true; // kept for the next start
      if (!mine.closed) finish(mine);
    };
    waiting.push({
      text: `${JSON.stringify([key, data])}\n`,
      written: (into) => {
        segment = into;
        journaled = !!into;
        if (into) answer(undefined, 1);
        else if (stored) answer(stored.error, 1);
        settle();
      },
    });
    flush();
    rad(key, data, (error: unknown, ok: unknown) => {
      if (stored) return;
      stored = { error };
      if (error) {
        log(`[journal] Radisk could not store a record: ${String(error)}`);
        if (began === era) hold(key, data);
      }
      // Not in the journal (or not yet): Radisk's own answer counts, as it always did.
      if (!journaled) answer(error, ok);
      settle();
      unsettled -= 1;
      if (unsettled === 0) for (const done of idle.splice(0)) done();
    }, ...rest);
  };

  // --- what a killed process left ---
  let heldReads: Array<() => void> | undefined;
  let replayed = 0;
  const replay = (): void => {
    let names: string[];
    try {
      names = fs.readdirSync(dir).filter((name) => /\.\d+\.log$/.test(name)).sort();
    } catch {
      return; // never written
    }
    let left = 1;
    const files: Array<{ file: string; failed: boolean }> = [];
    const flushMs = opt.until;
    const done = (): void => {
      if ((left -= 1) > 0) return;
      opt.until = flushMs;
      // Refused, as on a full disk: kept, and this start does not count. It counted until 1.0.545, and the
      // fourth start of a full phone deleted what it had confirmed (BUG-66).
      for (const { file, failed } of files) {
        try { if (failed) fs.renameSync(file, file.replace(/\.\d+\.log$/, '.0.log')); else fs.unlinkSync(file); } catch { /* already gone */ }
      }
      const reads = heldReads ?? [];
      heldReads = undefined;
      for (const read of reads) read();
      if (replayed) log(`[journal] took back ${replayed} record(s) the last run had not stored yet`);
    };
    heldReads = [];
    opt.until = REPLAY_FLUSH_MS;
    for (const name of names) {
      const tries = Number(/\.(\d+)\.log$/.exec(name)![1]) + 1;
      const from = path.join(dir, name);
      const entry = { file: path.join(dir, name.replace(/\.\d+\.log$/, `.${tries}.log`)), failed: false };
      let text: string;
      try {
        if (tries > MAX_REPLAYS) {
          log(`[journal] giving up on ${name}`);
          fs.unlinkSync(from);
          continue;
        }
        fs.renameSync(from, entry.file);
        text = fs.readFileSync(entry.file, 'utf8');
      } catch (error) {
        log(`[journal] cannot read ${name}: ${String(error)}`);
        continue;
      }
      files.push(entry);
      for (const line of text.split('\n')) {
        let record: [string, unknown];
        try {
          record = JSON.parse(line);
        } catch {
          continue; // the end of the file, or a line cut off by the kill (never acknowledged)
        }
        replayed += 1;
        left += 1;
        let once = false;
        rad(record[0], record[1], (error: unknown) => {
          if (once) return;
          once = true;
          if (error) { entry.failed = true; hold(record[0], record[1]); }
          done();
        });
      }
    }
    done();
  };
  replay();

  const journal: RadiskWriteJournal = {
    rad: new Proxy(rad, {
      apply: (_target, _self, args: any[]) => {
        const [key, data, cb, ...rest] = args;
        if (typeof data !== 'function') { save(key, data, cb, rest); return; }
        if (heldReads) heldReads.push(() => rad(...args)); else rad(...args);
      },
    }),
    replayed: () => replayed,
    settled: (timeoutMs) => new Promise((resolve) => {
      if (unsettled === 0) { resolve(true); return; }
      const timer = setTimeout(() => { idle = idle.filter((each) => each !== done); resolve(false); }, timeoutMs);
      const done = (): void => { clearTimeout(timer); resolve(true); };
      idle.push(done);
    }),
    wipe: async () => {
      era += 1;
      held.clear();
      // Never close a file that is being written: its number could already belong to another one.
      while (writing) await new Promise((resolve) => setTimeout(resolve, 5));
      // Records still on their way to Radisk no longer count on a file.
      if (current) { current.closed = true; fs.close(current.fd, () => undefined); current = undefined; }
      replayed = 0;
      await fs.promises.rm(dir, { recursive: true, force: true });
    },
  };
  return journal;
}

/**
 * Puts the journal in front of the node's own store (Gun's default folder, `radata`); a Gun made with
 * another `file` keeps plain Radisk. Call once, before `Gun(...)`. Gun's own store hook (gun/lib/store.js) runs after this one and
 * takes the Radisk already registered for the folder.
 */
export function installRadiskWriteJournal(Gun: any, log: (message: string) => void): void {
  Gun.on('create', function (this: any, root: any) {
    this.to.next(root);
    const opt = root.opt;
    const file = String(opt.file || 'radata');
    if (opt.radisk === false || opt.rad === false || opt.rfs === false || file !== 'radata' || journals.has(file)) return;
    /* eslint-disable @typescript-eslint/no-var-requires */
    const Radisk = require('gun/lib/radisk');
    const Store = require('gun/lib/rfs');
    /* eslint-enable @typescript-eslint/no-var-requires */
    opt.sync = true; // Radisk's files reach the disk before they take a journal line's place
    opt.store = opt.store || Store(opt);
    const journal = journalRadisk(Radisk(opt), opt, path.resolve(`${file}-journal`), log);
    journals.set(file, journal);
    Radisk.has[file] = journal.rad;
  });
}
