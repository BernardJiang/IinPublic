import { NEARBY_KNOCK_KEPT_MS, NEARBY_KNOCK_LIFETIME_MS, nearbyKnockChannel, verifyNearbyKnock, type NearbyKnock } from '../../shared/nearby-v3-knock';

/**
 * The hub's knock mailbox (§3.7 "Knocks"). A phone's embedded node reaches the hub over HTTP only,
 * so a knock written to Gun's `p2p-signal` never leaves the knocker's phone. Knocks for one key wait
 * here until its holder reads them with a long poll: for a minute, and one that nobody took for
 * `NEARBY_KNOCK_KEPT_MS`. Kept in memory only; a knock carries a signed card and nothing else.
 */
export const NEARBY_KNOCK_MAILBOX_PER_CHANNEL = 32;
const MAX_CHANNELS = 100_000;
/** The longest long poll that proxies and browsers let through as a rule (RFC 6202, 5.5). */
export const NEARBY_KNOCK_MAX_WAIT_MS = 120_000;

/** `taken`: its reader asked for what comes after it, so the answer had arrived. */
type Stored = { seq: number; atMs: number; knock: NearbyKnock; taken?: boolean };

export class NearbyKnockMailbox {
  /**
   * Counts on from the clock, so a cursor never fits another count by chance: not that of the hub
   * after a restart, nor, on a phone, the hub's own against its node's.
   */
  private seq: number;
  private readonly channels = new Map<string, Stored[]>();
  private readonly waiters = new Map<string, Set<() => void>>();

  constructor(private readonly now: () => number = Date.now) { this.seq = now(); }

  /** Verify and keep a knock for its recipient. Throws when it does not verify, or is older than `maxAgeMs`. */
  async post(value: unknown, maxAgeMs = NEARBY_KNOCK_LIFETIME_MS): Promise<void> {
    const toPub = typeof (value as { toPub?: unknown } | null)?.toPub === 'string' ? (value as { toPub: string }).toPub : '';
    const verification = await verifyNearbyKnock(value, { localPub: toPub, now: new Date(this.now()), maxAgeMs });
    if (!verification.ok) throw new Error(verification.reason);
    const channel = nearbyKnockChannel(toPub);
    const nowMs = this.now();
    const kept = this.live(channel, nowMs);
    kept.push({ seq: ++this.seq, atMs: nowMs, knock: verification.knock });
    while (kept.length > NEARBY_KNOCK_MAILBOX_PER_CHANNEL) kept.shift();
    this.channels.delete(channel);
    this.channels.set(channel, kept);
    while (this.channels.size > MAX_CHANNELS) this.channels.delete(this.channels.keys().next().value as string);
    this.wake(channel);
  }

  /** Whoever waits for this channel looks again now. */
  wake(channel: string): void {
    for (const wake of [...this.waiters.get(channel) ?? []]) wake();
  }

  /** `woken` is called at each knock for the channel until the returned function is. */
  watch(channel: string, woken: () => void): () => void {
    const waiters = this.waiters.get(channel) ?? new Set<() => void>();
    waiters.add(woken);
    this.waiters.set(channel, waiters);
    return () => {
      waiters.delete(woken);
      if (!waiters.size && this.waiters.get(channel) === waiters) this.waiters.delete(channel);
    };
  }

  /**
   * Knocks for `channel` after `cursor`; waits up to `waitMs` for one when there are none. The
   * cursor in the answer is where the next read starts.
   */
  async read(channel: string, cursor: number, waitMs: number): Promise<{ knocks: NearbyKnock[]; cursor: number }> {
    // A cursor from before a hub restart is ahead of the new count: read from the start.
    if (cursor > this.seq) cursor = 0;
    for (const entry of this.channels.get(channel) ?? []) if (entry.seq <= cursor) entry.taken = true;
    const ready = () => this.live(channel, this.now()).filter((entry) => entry.seq > cursor);
    let found = ready();
    if (!found.length && waitMs > 0) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); stop(); resolve(); };
        const timer = setTimeout(done, Math.min(waitMs, NEARBY_KNOCK_MAX_WAIT_MS));
        const stop = this.watch(channel, done);
      });
      found = ready();
    }
    return {
      knocks: found.map((entry) => entry.knock),
      cursor: found.length ? found[found.length - 1]!.seq : Math.max(cursor, 0),
    };
  }

  clear(): void {
    this.channels.clear();
  }

  private live(channel: string, nowMs: number): Stored[] {
    const kept = (this.channels.get(channel) ?? []).filter((entry) => nowMs - entry.atMs < (entry.taken ? NEARBY_KNOCK_LIFETIME_MS : NEARBY_KNOCK_KEPT_MS));
    if (kept.length) this.channels.set(channel, kept);
    else this.channels.delete(channel);
    return kept;
  }
}
