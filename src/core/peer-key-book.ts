/**
 * The one memory for other people's keys. A user ID's keys never change, so what is known for sure is never replaced
 * by what somebody merely says. From strong to weak:
 *   - the ID itself, when it was made from its keys (src/shared/user-key-id.ts), and a contact's keys as first pinned;
 *   - `record`: the hub's public record of that user, the first one seen (the hub keeps an ID's first keys too);
 *   - `hint`: a key that came along with a Talk, an answer, a letter or a room list. Good enough to use at once.
 * TechSupport is not kept to its first key: it can be given a new one, and what it sends is checked by signature.
 */
import { TECHSUPPORT_ROOT_USER_ID } from '../shared/techsupport';
import { userIdProvesKeys, type UserKeys } from '../shared/user-key-id';

export type PeerKeySource = 'hint' | 'record';
export type PeerKeyEntry = { epub: string; pub?: string; rank: 1 | 2 | 3 };

const MAX_KEY = 512;
const clean = (value: unknown): string => (typeof value === 'string' && value.length <= MAX_KEY ? value.trim() : '');

export class PeerKeyBook {
  private readonly entries: Map<string, PeerKeyEntry>;
  private readonly asked = new Set<string>();

  constructor(private readonly options: {
    initial?: Iterable<[string, PeerKeyEntry]>;
    max?: number;
    /** A contact's keys as pinned when they became one. */
    pinned?: (userId: string) => Partial<UserKeys> | undefined;
    save?: (entries: ReadonlyMap<string, PeerKeyEntry>) => void;
    onRefused?: (userId: string, source: PeerKeySource) => void;
  } = {}) {
    this.entries = new Map(options.initial ?? []);
  }

  epub(userId: string): string | undefined {
    return this.options.pinned?.(userId)?.epub || this.entries.get(userId)?.epub;
  }

  /** Is this person's key more than a hint? */
  isSure(userId: string): boolean {
    return Boolean(this.options.pinned?.(userId)?.epub) || (this.entries.get(userId)?.rank ?? 1) > 1;
  }

  /** Only what is more than a hint; also what a direct link's other end is checked against. */
  surePub(userId: string): string | undefined {
    if (userId === TECHSUPPORT_ROOT_USER_ID) return this.options.pinned?.(userId)?.pub;
    const entry = this.entries.get(userId);
    return this.options.pinned?.(userId)?.pub || (entry && entry.rank > 1 ? entry.pub : undefined);
  }

  /** Take a key in. False if it is not this person's; what is known stays then. */
  learn(rawId: string, given: { pub?: unknown; epub?: unknown }, source: PeerKeySource): boolean {
    const userId = String(rawId || '').trim();
    const pub = clean(given.pub);
    const epub = clean(given.epub);
    if (!userId || userId.length > 256 || !epub) return false;
    const pinned = this.options.pinned?.(userId);
    const known = this.entries.get(userId);
    const proven = pub ? userIdProvesKeys(userId, { pub, epub }) : null;
    if (proven === false || (pinned?.epub && pinned.epub !== epub) || (pinned?.pub && pub && pinned.pub !== pub)) return this.refuse(userId, source);
    const rank = proven ? 3 : source === 'record' && pub ? 2 : 1;
    const same = known?.epub === epub && (!pub || !known.pub || known.pub === pub);
    if (known && !same && known.rank >= rank && known.rank > 1 && userId !== TECHSUPPORT_ROOT_USER_ID) return this.refuse(userId, source);
    const keptPub = pub || (same ? known?.pub : '');
    this.entries.delete(userId); // the bounded book keeps who was met last
    this.entries.set(userId, { epub, ...(keptPub ? { pub: keptPub } : {}), rank: same && known && known.rank > rank ? known.rank : rank });
    while (this.entries.size > (this.options.max ?? 1_000)) this.entries.delete(this.entries.keys().next().value as string);
    this.options.save?.(this.entries);
    return true;
  }

  /**
   * A public record as it may be used: with the keys known for this ID, or without any where the record's own are
   * not that person's. A record from the hub is learned on the way.
   */
  checked<T extends object>(userId: string, record: T & { pub?: unknown; epub?: unknown }): T {
    if (!record.epub || this.learn(userId, record, 'record')) return record;
    const { pub: _pub, epub: _epub, ...rest } = record;
    const pub = this.surePub(userId);
    const epub = this.epub(userId);
    return { ...rest, ...(pub ? { pub } : {}), ...(pub && epub ? { epub } : {}) } as T;
  }

  /**
   * The key to encrypt with. One that is only a hint is compared with the hub's record first, once per run and with
   * a short wait, so that without a network it is used as it is.
   */
  async confirmed(userId: string, readRecord: (userId: string) => Promise<unknown>, waitMs = 1_500): Promise<string | undefined> {
    if (this.epub(userId) && !this.isSure(userId) && !this.asked.has(userId)) {
      this.asked.add(userId);
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        readRecord(userId).catch(() => undefined),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs); }),
      ]);
      clearTimeout(timer);
    }
    return this.epub(userId);
  }

  /** Entries as stored; a plain text is a key from an app before 1.0.516, good for a hint. */
  static parse(value: unknown): Array<[string, PeerKeyEntry]> {
    if (!value || typeof value !== 'object') return [];
    const entries: Array<[string, PeerKeyEntry]> = [];
    for (const [userId, raw] of Object.entries(value as Record<string, unknown>)) {
      const entry = (typeof raw === 'string' ? { epub: raw, rank: 1 } : raw) as Partial<PeerKeyEntry> | null;
      const epub = clean(entry?.epub);
      const pub = clean(entry?.pub);
      if (!userId || userId.length > 256 || !epub) continue;
      entries.push([userId, { epub, ...(pub ? { pub } : {}), rank: entry?.rank === 3 || entry?.rank === 2 ? entry.rank : 1 }]);
    }
    return entries;
  }

  private refuse(userId: string, source: PeerKeySource): false {
    this.options.onRefused?.(userId, source);
    return false;
  }
}
