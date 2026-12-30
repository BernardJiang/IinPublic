/**
 * Whether Gun's storage has finished answering for a record. `once(cb, { wait })` calls back `wait`
 * ms after the first data, whole or not, and data comes in pieces when
 *   - the record spans several Radisk files: one answer per file, all but the last marked `%`;
 *   - a new entry is already in Gun's memory while the older ones are still on disk.
 * On a busy phone the rest came later than `wait`: a day's list of 1,300 received Talks read as 469
 * to 875 after a restart, and the RAM copy kept it so (2026-12-22). Nothing was lost on disk.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export type StorageReads = {
  /** A read of this soul begins; `end` when it is answered or given up. */
  begin(soul: string): void;
  end(soul: string): void;
  /** Let the next Gun read reach storage again if the first read has not finished. */
  retry(soul: string, intervalMs: number): void;
  /** Storage finished answering this exact record, even if its fields are still merging. */
  answered(soul: string): boolean;
  /** `data` holds everything storage has for this soul (or storage was not asked for it). */
  whole(soul: string, data: unknown): boolean;
};

const NO_STORAGE: StorageReads = { begin: () => undefined, end: () => undefined, retry: () => undefined, answered: () => false, whole: () => true };
const trackers = new WeakMap<object, StorageReads>();

/** Gun merges an answer into its memory some time after announcing it: on a busy phone seconds
 * later. The merge is waited for; only a field Gun never takes is given up after this long and this
 * many looks (looks, because a busy phone can stand still for longer than any time limit). */
const MERGE_WAIT_MS = 30_000;
const MERGE_LOOKS = 30;
/** How often an answer nobody reads any more is checked for its merge, to forget it. */
const FORGET_CHECK_MS = 2_000;

export function storageReads(gun: any): StorageReads {
  const root = gun?._;
  if (!root || typeof root.on !== 'function') return NO_STORAGE;
  const known = trackers.get(root);
  if (known) return known;
  const opt = root.opt ?? {};
  const tracker = opt.store && opt.radisk !== false && opt.rad !== false ? track(root) : NO_STORAGE;
  trackers.set(root, tracker);
  return tracker;
}

type Asked = { ids: Set<string>; fields: Set<string>; doneAt?: number; retriedAt?: number; looks: number };

function track(root: any): StorageReads {
  const soulOf = new Map<string, string>();
  /** Reads of this app's own; the others are a peer's, whose answers Gun only passes on. */
  const own = new Set<string>();
  const asked = new Map<string, Asked>();
  const readers = new Map<string, number>();
  const forget = (soul: string): void => {
    for (const id of asked.get(soul)?.ids ?? []) { soulOf.delete(id); own.delete(id); }
    asked.delete(soul);
  };
  const holds = (node: any, fields: Set<string>): boolean => {
    for (const field of fields) if (!node || !(field in node)) return false;
    return true;
  };
  /** Forgets an answer nobody reads once Gun holds all of it. Not before: the next read would take
   * what is in memory for the whole record (a gap at entry 23 of a complete history, 2026-12-22). */
  const forgetMerged = (soul: string, entry: Asked): void => {
    if (asked.get(soul) !== entry || readers.has(soul) || entry.doneAt === undefined) return;
    if (holds(root.graph?.[soul], entry.fields) || Date.now() - entry.doneAt >= MERGE_WAIT_MS) { forget(soul); return; }
    const timer: any = setTimeout(() => forgetMerged(soul, entry), FORGET_CHECK_MS);
    timer?.unref?.();
  };
  root.on('get', function (this: any, msg: any) {
    const soul = msg?.get?.['#'];
    const id = msg?.['#'];
    // Whole records only. One already read from storage is not read again (gun/lib/store.js).
    if (typeof soul === 'string' && typeof id === 'string' && msg.get['.'] === undefined) {
      const chain = root.next?.[soul];
      if (!(chain?.put && chain.rad)) {
        soulOf.set(id, soul);
        if (!msg._?.via) own.add(id);
        const entry = asked.get(soul);
        if (entry) entry.ids.add(id); else asked.set(soul, { ids: new Set([id]), fields: new Set(), looks: 0 });
      }
    }
    this.to.next(msg);
  });
  const note = (id: unknown, put: any, more: unknown, err: unknown): void => {
    const soul = typeof id === 'string' ? soulOf.get(id) : undefined;
    const entry = soul === undefined ? undefined : asked.get(soul);
    if (!entry || err) return;
    const node = put?.[soul!] ?? {};
    // A field whose time is in the future (the phone's clock was set back) is held back by Gun until then.
    const latest = Date.now() + 1_000;
    for (const field of Object.keys(node)) if (field !== '_' && !(node._?.['>']?.[field] > latest)) entry.fields.add(field);
    if (more || entry.doneAt !== undefined) return;
    entry.doneAt = Date.now();
    const timer: any = setTimeout(() => forgetMerged(soul!, entry), FORGET_CHECK_MS);
    timer?.unref?.();
  };
  // The store itself tells us first (`patchStoreAnswered`, scripts/patch-gun-radix.js), and merges the
  // answer to a read of ours even when Gun no longer waits for it (9 s, a busy phone). Gun dropped it,
  // and the record stayed unreadable until the app was restarted (five received Talks, 2026-12-24).
  root.opt.storageAnswered = (id: unknown, put: any, more: unknown, err: unknown): boolean => {
    const ours = own.has(String(id));
    note(id, put, more, err);
    return ours;
  };
  root.on('in', function (this: any, msg: any) {
    // `_.rad`: the answer is storage's, not one from Gun's memory or a peer. `%`: more parts follow.
    if (msg?.['@'] !== undefined && msg._?.rad) note(msg['@'], msg.put, msg['%'], msg.err);
    this.to.next(msg);
  });
  return {
    begin: (soul) => { readers.set(soul, (readers.get(soul) ?? 0) + 1); },
    end(soul) {
      const left = (readers.get(soul) ?? 1) - 1;
      if (left > 0) readers.set(soul, left);
      else {
        readers.delete(soul);
        // Given up while storage still owes the answer: remembered, or the next read would take the
        // few entries already in memory for the whole record (0 of 1,300 Talks listed, 2026-12-22).
        const entry = asked.get(soul);
        if (entry) forgetMerged(soul, entry);
      }
    },
    retry(soul, intervalMs) {
      const entry = asked.get(soul);
      if (entry?.doneAt !== undefined) return;
      const chain = root.next?.[soul];
      if (!chain?.put || chain.rad || !chain.ask?.['']) return;
      const now = Date.now();
      if (entry?.retriedAt !== undefined && now - entry.retriedAt < intervalMs) return;
      // Gun reuses its RAM copy once a whole-record GET has been sent. Reopen the GET if
      // storage has not confirmed that copy, including a write after an earlier empty read.
      delete chain.ask[''];
      if (entry) entry.retriedAt = now;
    },
    answered(soul) {
      const entry = asked.get(soul);
      if (entry) return entry.doneAt !== undefined;
      const chain = root.next?.[soul];
      return !!(chain?.put && chain.rad);
    },
    whole(soul, data) {
      const entry = asked.get(soul);
      if (!entry) return true;
      if (entry.doneAt === undefined) return false;
      const merged = holds(data && typeof data === 'object' ? data : {}, entry.fields);
      entry.looks += 1;
      if (!merged && (Date.now() - entry.doneAt < MERGE_WAIT_MS || entry.looks < MERGE_LOOKS)) return false;
      forget(soul);
      return true;
    },
  };
}
