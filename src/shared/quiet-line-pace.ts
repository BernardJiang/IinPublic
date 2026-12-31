/**
 * How long one waiting request may stay open while nothing happens, learned per network.
 *
 * Whatever arrives is told at once, so this decides only how often an idle phone uses its radio, and
 * how long a line can be dead before anybody notices: routers and mobile networks forget a quiet
 * connection without saying so, some after minutes, some after hours. The way and the numbers are
 * those of Mars, the network library WeChat published (mars/stn/config.h, smart_heartbeat.cc): start
 * short, stay longer after a run of good rounds, step back when two in a row were lost, and try
 * again a week later.
 */
export const QUIET_LINE = {
  minMs: 210_000,
  maxMs: 580_000,
  stepMs: 60_000,
  backMs: 80_000,
  goodRounds: 5,
  lostRounds: 2,
  settledForMs: 7 * 24 * 60 * 60_000,
} as const;
/** An answer later than this after its time counts as lost. */
export const QUIET_LINE_GRACE_MS = 20_000;
const MAX_NETWORKS = 32;

type NetworkPace = { waitMs: number; good: number; lost: number; settledAt: number | null };

export class QuietLinePace {
  private readonly networks = new Map<string, NetworkPace>();

  constructor(private readonly now: () => number = Date.now) {}

  waitMs(network: string): number { return this.of(network).waitMs; }

  /** A request on this network was open for `askedMs` and ended with (`kept`) or without its answer. */
  ended(network: string, askedMs: number, kept: boolean): void {
    const pace = this.of(network);
    if (!kept) {
      pace.good = 0;
      pace.lost += 1;
      if (pace.lost < QUIET_LINE.lostRounds) return;
      pace.lost = 0;
      pace.waitMs = Math.max(QUIET_LINE.minMs, pace.waitMs - QUIET_LINE.backMs);
      pace.settledAt = this.now();
      return;
    }
    // One that was asked for less says nothing about a wait this long.
    if (askedMs < pace.waitMs) return;
    pace.lost = 0;
    if (pace.settledAt !== null) {
      if (this.now() - pace.settledAt < QUIET_LINE.settledForMs) return;
      pace.settledAt = null;
    }
    pace.good += 1;
    if (pace.good < QUIET_LINE.goodRounds) return;
    pace.good = 0;
    pace.waitMs = Math.min(QUIET_LINE.maxMs, pace.waitMs + QUIET_LINE.stepMs);
  }

  private of(network: string): NetworkPace {
    const known = this.networks.get(network) ?? { waitMs: QUIET_LINE.minMs, good: 0, lost: 0, settledAt: null };
    this.networks.delete(network); // the one used last goes to the end
    this.networks.set(network, known);
    if (this.networks.size > MAX_NETWORKS) this.networks.delete(this.networks.keys().next().value as string);
    return known;
  }
}
