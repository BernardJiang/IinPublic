/**
 * What the phone's node still has to tell the hub (BUG-15). The node answers the app at once and passes the
 * request on; without a network that second step used to be dropped, so somebody blocked in the subway was
 * never blocked at the hub. Each such request is a small file here until the hub has it: it survives a kill,
 * and it goes out when the hub answers again.
 *
 * One entry per key, the newest wins: block, then unblock, both offline, sends the unblock only. Every call
 * here may arrive twice (an answer that got lost), so only calls that say the same thing twice belong here.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { EmbeddedHubRelayRequestError, type EmbeddedHubRelayClientLike } from './embedded-hub-relay-client';

type HubCalls = Required<Pick<EmbeddedHubRelayClientLike,
  'setBlock' | 'postSupportMessage' | 'postDelegateRequest' | 'postTargetedDelegateInvite' | 'postFaqEntry' | 'postFaqBundle' | 'putGraphBlob'>>;
export type HubCall = keyof HubCalls;
const CALLS: readonly HubCall[] = [
  'setBlock', 'postSupportMessage', 'postDelegateRequest', 'postTargetedDelegateInvite', 'postFaqEntry', 'postFaqBundle', 'putGraphBlob',
];
type Entry = { key: string; call: HubCall; args: unknown[]; seq: number };

const RETRY_MS = 2_000;
const RETRY_MAX_MS = 60_000;
const MAX_ENTRIES = 1_000;

/** The hub has read the request and says no: asking again changes nothing. */
const isRefusal = (error: unknown): boolean => error instanceof EmbeddedHubRelayRequestError
  && error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status);

export const blockKey = (blockerId: string, targetId: string): string => `block/${blockerId}/${targetId}`;

export class HubOutbox {
  private readonly entries = new Map<string, Entry>();
  private readonly running = new Map<string, Promise<unknown>>();
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pauseMs = RETRY_MS;
  private draining = false;

  /** `dir`: where the entries are kept; without one they last as long as the process (tests). */
  constructor(private readonly hub: Partial<HubCalls>, private readonly dir?: string) {
    this.load();
    if (this.entries.size) this.retryLater();
  }

  /**
   * Hand a request to the hub. `sent`: the hub has it. `waiting`: it is kept and tried again. Throws when
   * the hub refuses it.
   */
  async send<C extends HubCall>(key: string, call: C, ...args: Parameters<HubCalls[C]>): Promise<'sent' | 'waiting'> {
    const entry: Entry = { key, call, args, seq: this.seq += 1 };
    this.entries.set(key, entry);
    this.save(entry);
    // An older request for the same thing that is still on its way must not arrive last.
    const before = this.running.get(key);
    const run = (async () => { await before?.catch(() => undefined); return this.attempt(entry); })();
    this.running.set(key, run);
    try {
      return await run;
    } finally {
      if (this.running.get(key) === run) this.running.delete(key);
    }
  }

  /** As `send`, for what the app is not asked about again: a refusal is only logged. */
  async offer<C extends HubCall>(key: string, call: C, ...args: Parameters<HubCalls[C]>): Promise<void> {
    await this.send(key, call, ...args).catch((error) => {
      console.warn(`[hub-outbox] the hub refused ${call}:`, (error as Error)?.message ?? error);
    });
  }

  /** The hub does not have my latest word on this yet, so what it says about it is out of date. */
  isWaiting(key: string): boolean { return this.entries.has(key); }

  waiting(): number { return this.entries.size; }

  /** The hub answered some request: what waits can go now. */
  hubAnswered(): void {
    if (this.timer && !this.draining) void this.drain();
  }

  /** Erase this device: the last owner's requests go with it. */
  wipe(): void {
    this.entries.clear();
    this.stop();
    if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true });
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async attempt(entry: Entry): Promise<'sent' | 'waiting'> {
    if (this.entries.get(entry.key) !== entry) return 'sent'; // a newer one took its place
    try {
      const call = this.hub[entry.call] as ((...args: unknown[]) => Promise<void>) | undefined;
      await call?.apply(this.hub, entry.args);
    } catch (error) {
      if (isRefusal(error)) { this.forget(entry); throw error; }
      if (this.entries.get(entry.key) === entry) this.retryLater();
      return 'waiting';
    }
    this.forget(entry);
    return 'sent';
  }

  private retryLater(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { void this.drain(); }, this.pauseMs);
    this.timer.unref?.();
    this.pauseMs = Math.min(this.pauseMs * 2, RETRY_MAX_MS);
  }

  /** Everything that waits, oldest first; stops at the first one that finds no hub. */
  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    this.stop();
    try {
      for (const entry of [...this.entries.values()].sort((a, b) => a.seq - b.seq)) {
        if (this.running.has(entry.key) || this.entries.get(entry.key) !== entry) continue;
        const run = this.attempt(entry);
        this.running.set(entry.key, run);
        try {
          if (await run === 'waiting') return;
        } catch (error) {
          console.warn(`[hub-outbox] the hub refused ${entry.call}:`, (error as Error)?.message ?? error);
        } finally {
          if (this.running.get(entry.key) === run) this.running.delete(entry.key);
        }
      }
      this.pauseMs = RETRY_MS;
    } finally {
      this.draining = false;
      if (this.entries.size) this.retryLater();
    }
  }

  private forget(entry: Entry): void {
    if (this.entries.get(entry.key) !== entry) return;
    this.entries.delete(entry.key);
    if (this.dir) fs.rmSync(this.file(entry.key), { force: true });
  }

  private file(key: string): string {
    return path.join(this.dir!, `${crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
  }

  private save(entry: Entry): void {
    if (this.entries.size > MAX_ENTRIES) {
      const oldest = [...this.entries.values()].reduce((a, b) => (a.seq < b.seq ? a : b));
      console.warn(`[hub-outbox] ${MAX_ENTRIES} requests wait for the hub, the oldest is dropped: ${oldest.call}`);
      this.forget(oldest);
    }
    if (!this.dir) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const file = this.file(entry.key);
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(entry));
      fs.renameSync(`${file}.tmp`, file);
    } catch (error) {
      console.warn('[hub-outbox] could not save a request, it lasts until the app stops:', (error as Error)?.message ?? error);
    }
  }

  private load(): void {
    if (!this.dir || !fs.existsSync(this.dir)) return;
    for (const name of fs.readdirSync(this.dir)) {
      const file = path.join(this.dir, name);
      try {
        if (!name.endsWith('.json')) throw new Error('unfinished');
        const entry = JSON.parse(fs.readFileSync(file, 'utf8')) as Entry;
        if (!entry.key || !CALLS.includes(entry.call) || !Array.isArray(entry.args)) throw new Error('unknown request');
        this.entries.set(entry.key, entry);
        this.seq = Math.max(this.seq, Number(entry.seq) || 0);
      } catch {
        fs.rmSync(file, { force: true }); // cut off while it was written: the app was never told it is kept
      }
    }
  }
}
