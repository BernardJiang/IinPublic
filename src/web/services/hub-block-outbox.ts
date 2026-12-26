/**
 * Blocks and unblocks the hub has not heard of yet (BUG-15). My own device refuses the person at once; the hub
 * has to know as well, because it tells the other person's devices. Kept with the app's data, so a block made
 * without a network goes out later, also after a restart. On a phone the node takes it at once and keeps it itself.
 */
import { appStorage } from './core-storage';

type Waiting = { userId: string; targetId: string; blocked: boolean };
const STORAGE_KEY = 'blocksForHub';
const RETRY_MS = 2_000;
const RETRY_MAX_MS = 60_000;

/** Thrown by `tell` when the hub has read it and says no: asking again changes nothing. */
export class HubRefusal extends Error {}

export class HubBlockOutbox {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pauseMs = RETRY_MS;
  private sending = false;

  constructor(
    private readonly tell: (userId: string, targetId: string, blocked: boolean) => Promise<unknown>,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = appStorage,
  ) {
    if (typeof window !== 'undefined') window.addEventListener?.('online', () => { if (this.timer) void this.flush(); });
  }

  /** The newest word about a person replaces the last one. */
  say(userId: string, targetId: string, blocked: boolean): void {
    this.write([...this.read().filter((item) => item.targetId !== targetId || item.userId !== userId), { userId, targetId, blocked }]);
    void this.flush();
  }

  /** What an earlier session left; call it once the app's data is loaded. */
  resume(): void {
    if (this.read().length) void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      for (let next = this.read()[0]; next; next = this.read()[0]) {
        try {
          await this.tell(next.userId, next.targetId, next.blocked);
        } catch (error) {
          if (!(error instanceof HubRefusal)) {
            this.timer = setTimeout(() => { void this.flush(); }, this.pauseMs);
            this.pauseMs = Math.min(this.pauseMs * 2, RETRY_MAX_MS);
            return;
          }
          console.warn('[block] the hub refused:', error.message);
        }
        this.pauseMs = RETRY_MS;
        const sent = next;
        // Unless I changed my mind while it was on its way.
        this.write(this.read().filter((item) => item.userId !== sent.userId || item.targetId !== sent.targetId || item.blocked !== sent.blocked));
      }
    } finally {
      this.sending = false;
    }
  }

  private read(): Waiting[] {
    try {
      const list = JSON.parse(this.storage.getItem(STORAGE_KEY) ?? '[]') as Waiting[];
      return Array.isArray(list) ? list.filter((item) => item?.userId && item.targetId) : [];
    } catch {
      return [];
    }
  }

  private write(list: Waiting[]): void {
    if (list.length) this.storage.setItem(STORAGE_KEY, JSON.stringify(list));
    else this.storage.removeItem(STORAGE_KEY);
  }
}
