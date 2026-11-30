import { NearbyLifecycleEffects, type NearbyLifecycleState } from '../../core/nearby-lifecycle-effects';
import type { CoreRequester } from './node-core-link';

export interface NearbyConnectivityRuntimePorts<Runtime> {
  /** Kept for callers; Nearby actions are not journaled (see the class comment). */
  core?(): CoreRequester | null;
  identityKey(): string | null;
  createRuntime(identityKey: string): Promise<Runtime | null>;
  startRuntime(runtime: Runtime): Promise<unknown> | void;
  stopRuntime(runtime: Runtime): Promise<unknown> | void;
  refreshRuntime(runtime: Runtime): Promise<unknown> | void;
  onError?(message: string, error: unknown): void;
}

/**
 * One owner for the race-safe Nearby runtime lifecycle.
 *
 * Start, stop and refresh run at once, on the caller's turn. They were journaled as durable domain
 * intents (f7382f05, 2026-11-28), which put two device-core round trips before every
 * `runtime.stop()`: a closing page died before its stop ran, so no leave went out and the others
 * waited out the card lease (phone-path/04 J-ROOM-03 took 7.5 min); and unacknowledged start/stop
 * intents from an earlier page lifetime were replayed at the next start, so a stale stop could turn
 * Nearby off again (stage2/01, stage3/02 headcounts, stage1/54 map, stage2/00e, stage4/05 failed;
 * bisected 2026-11-29). Nearby's desired state is recomputed at every start, so nothing needs to
 * survive a restart; `drain()` only retries a start that failed in this page lifetime.
 */
export class NearbyConnectivityRuntime<Runtime> {
  private readonly lifecycle: NearbyLifecycleEffects<Runtime>;
  /** A start failed and no stop came after it: the next `drain()` tries again. */
  private startOwed = false;

  constructor(private readonly ports: NearbyConnectivityRuntimePorts<Runtime>) {
    this.lifecycle = new NearbyLifecycleEffects({
      identityKey: ports.identityKey,
      createRuntime: ports.createRuntime,
      startRuntime: ports.startRuntime,
      stopRuntime: ports.stopRuntime,
      refreshRuntime: ports.refreshRuntime,
    });
  }

  state(): NearbyLifecycleState { return this.lifecycle.state(); }
  current(): Runtime | null { return this.lifecycle.current(); }

  async start(): Promise<Runtime | null> {
    try {
      const runtime = await this.lifecycle.start();
      this.startOwed = !runtime && this.ports.identityKey() !== null;
      return runtime;
    } catch (error) {
      this.startOwed = true;
      this.ports.onError?.('[nearby] start failed', error);
      return null;
    }
  }

  stop(): Promise<void> {
    this.startOwed = false;
    return this.lifecycle.stop();
  }

  refresh(): Promise<void> { return this.lifecycle.refresh(); }

  /** Retries a start that failed earlier in this page lifetime. Returns how many it retried. */
  async drain(): Promise<number> {
    if (!this.startOwed || this.lifecycle.state() === 'running') return 0;
    await this.start();
    return 1;
  }
}
