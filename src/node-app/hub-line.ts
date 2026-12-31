import { networkInterfaces } from 'os';
import { NEARBY_KNOCK_KEPT_MS } from '../shared/nearby-v3-knock';
import { QUIET_LINE_GRACE_MS, QuietLinePace } from '../shared/quiet-line-pace';
import type { NearbyKnockMailbox } from '../server/services/nearby-knock-mailbox';

/** The local listener asks again at least this often; silent for longer, it has stopped. */
const LISTENER_GONE_MS = 4 * 60_000;
/** Between two requests on the same line. */
const BETWEEN_MS = 15_000;
/** Lost sooner than this, a line was cut (another network, a restarted hub), not forgotten for being quiet. */
const QUIET_FOR_MS = 60_000;

export type HubLineKnocks = { channel: string; after: number };
export type HubLineAnswer = { knocks?: unknown[]; cursor?: number };
export type HubLineRequest = {
  waitMs: number;
  knocks?: HubLineKnocks;
  /** Aborts when the line is to be asked for anew. */
  signal: AbortSignal;
  /** The hub has the request. */
  onHeld: () => void;
  answered: (answer: HubLineAnswer) => Promise<void>;
  /** Returns whether to ask again at once, without a pause. */
  failed: () => boolean;
  /** Given up by us. */
  dropped: () => void;
};

type Open = { askedAt: number; waitMs: number; channel: string; held: boolean; end: AbortController; why: '' | 'renew' | 'overdue' };

/** Which network this phone is on, for this process only: the address range of each interface. */
function currentNetwork(): string {
  try {
    return Object.entries(networkInterfaces()).flatMap(([name, addresses]) => (addresses ?? [])
      .filter((address) => !address.internal && address.family === 'IPv4')
      .map((address) => `${name} ${address.address.replace(/\.\d+$/, '')}`)).sort().join(' ');
  } catch {
    return '';
  }
}

/**
 * The one request a phone keeps open at the hub while nothing happens (FEAT-12). It waits for mail
 * (`mailbox-routes.ts` asks) and brings contact requests on the same line; as long as the hub holds it,
 * nobody needs to ask whether the hub is there. How long it stays open: `QuietLinePace`.
 */
export class HubLine {
  private readonly pace: QuietLinePace;
  private readonly requests = new Set<Open>();
  private listener: { channel: string; at: number } | null = null;
  private after = 0;
  private endedWell: { at: number; channel: string } | null = null;
  private doubt = false;

  constructor(
    private readonly knocks: NearbyKnockMailbox,
    private readonly now: () => number = Date.now,
    private readonly network: () => string = currentNetwork,
  ) {
    this.pace = new QuietLinePace(now);
  }

  /** The hub holds my request, and nothing since has spoken against it. */
  get up(): boolean { return !this.doubt && this.channels().length > 0; }

  /** This node wants contact requests from `channel`; true if they come on the line. */
  listen(channel: string): boolean {
    const isNew = this.listener?.channel !== channel;
    this.listener = { channel, at: this.now() };
    if (isNew) { this.after = 0; this.renew(); }
    return this.channels().includes(channel);
  }

  /** Ask for the line anew: the user opened the app, or somebody else got no answer from the hub. */
  renew(why: 'renew' | 'overdue' = 'renew'): void {
    for (const open of this.requests) { open.why = why; open.end.abort(); }
  }

  /** Something else got no answer from the hub. */
  doubted(): void { this.doubt = true; }

  /** The hub answered somebody who asked because of the doubt. */
  confirmed(): void {
    if (!this.doubt) return;
    this.doubt = false;
    this.renew();
  }

  /** For an alarm: timers stand still while the phone sleeps, so a lost answer may not have been missed yet. */
  checkOverdue(): void {
    if ([...this.requests].some((open) => this.now() > open.askedAt + open.waitMs + QUIET_LINE_GRACE_MS)) this.renew('overdue');
  }

  ask(leftMs: number): HubLineRequest {
    const network = this.network();
    const listening = this.listener && this.now() - this.listener.at < LISTENER_GONE_MS ? this.listener.channel : '';
    const open: Open = {
      askedAt: this.now(), waitMs: Math.min(leftMs, this.pace.waitMs(network)), channel: listening, held: false, end: new AbortController(), why: '',
    };
    this.requests.add(open);
    return {
      waitMs: open.waitMs,
      ...(listening ? { knocks: { channel: listening, after: this.after } } : {}),
      signal: open.end.signal,
      onHeld: () => { open.held = true; this.doubt = false; },
      answered: async (answer) => {
        this.requests.delete(open);
        // A hub from before 1.0.526 says neither that it holds the request nor anything about contact requests.
        this.endedWell = open.held ? { at: this.now(), channel: open.channel } : null;
        if (this.now() - open.askedAt >= open.waitMs - 1_000) this.pace.ended(network, open.waitMs, true);
        if (!open.channel || open.channel !== this.listener?.channel) return;
        if (Number.isFinite(answer.cursor)) this.after = answer.cursor!;
        for (const knock of answer.knocks ?? []) await this.knocks.post(knock, NEARBY_KNOCK_KEPT_MS).catch(() => undefined);
      },
      failed: () => {
        this.requests.delete(open);
        if (open.why === 'renew') return true;
        const quietMs = this.now() - open.askedAt;
        if (open.held && quietMs >= QUIET_FOR_MS && network === this.network()) this.pace.ended(network, open.waitMs, false);
        this.endedWell = null;
        // Whoever waits here for contact requests asks the hub itself until the line is back.
        if (open.channel) this.knocks.wake(open.channel);
        return open.why === 'overdue';
      },
      dropped: () => {
        this.requests.delete(open);
        if (open.held) this.endedWell = { at: this.now(), channel: open.channel };
      },
    };
  }

  private channels(): string[] {
    const held = [...this.requests].filter((open) => open.held).map((open) => open.channel);
    if (this.endedWell && this.now() - this.endedWell.at < BETWEEN_MS) held.push(this.endedWell.channel);
    return held;
  }
}
