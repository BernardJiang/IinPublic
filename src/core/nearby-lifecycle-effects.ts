/** Race-safe lifecycle for a host-created Nearby runtime. */
export type NearbyLifecycleState = 'stopped' | 'starting' | 'running';

export type NearbyLifecycleEvent =
  | { type: 'state'; state: NearbyLifecycleState }
  | { type: 'start-failed'; error: unknown }
  | { type: 'refresh-failed'; error: unknown };

export interface NearbyLifecycleEffectsPorts<Runtime> {
  /** Stable identity for the runtime that may run now; null means Nearby is ineligible. */
  identityKey(): string | null;
  createRuntime(identityKey: string): Promise<Runtime | null>;
  startRuntime(runtime: Runtime): Promise<unknown> | void;
  stopRuntime(runtime: Runtime): Promise<unknown> | void;
  refreshRuntime(runtime: Runtime): Promise<unknown> | void;
  onEvent?(event: NearbyLifecycleEvent): void;
}

export class NearbyLifecycleEffects<Runtime> {
  private runtime: Runtime | null = null;
  private stateValue: NearbyLifecycleState = 'stopped';
  private generation = 0;
  private startPromise: Promise<Runtime | null> | null = null;
  private refreshPromise: Promise<void> | null = null;
  private refreshQueued = false;
  private readonly pendingStops = new Set<Runtime>();
  private readonly stopPromises = new Map<Runtime, Promise<void>>();

  constructor(private readonly ports: NearbyLifecycleEffectsPorts<Runtime>) {}

  state(): NearbyLifecycleState {
    return this.stateValue;
  }

  current(): Runtime | null {
    return this.runtime;
  }

  hasPendingStops(): boolean {
    return this.pendingStops.size > 0;
  }

  private setState(state: NearbyLifecycleState): void {
    if (this.stateValue === state) return;
    this.stateValue = state;
    this.ports.onEvent?.({ type: 'state', state });
  }

  private stopRuntime(runtime: Runtime): Promise<void> {
    this.pendingStops.add(runtime);
    const inFlight = this.stopPromises.get(runtime);
    if (inFlight) return inFlight;
    let result: Promise<unknown> | unknown;
    try { result = this.ports.stopRuntime(runtime); }
    catch (error) { result = Promise.reject(error); }
    const work = Promise.resolve(result).then(() => {
      this.pendingStops.delete(runtime);
    }).finally(() => {
      if (this.stopPromises.get(runtime) === work) this.stopPromises.delete(runtime);
    });
    this.stopPromises.set(runtime, work);
    return work;
  }

  start(): Promise<Runtime | null> {
    if (this.startPromise) return this.startPromise;
    if (this.runtime) return Promise.resolve(this.runtime);
    const identityKey = this.ports.identityKey();
    if (!identityKey) return Promise.resolve(null);
    const generation = this.generation;
    this.setState('starting');

    const start = (async () => {
      try {
        // Do not create a replacement while a previous runtime still needs to be stopped.
        if (this.pendingStops.size) {
          await Promise.all([...this.pendingStops].map((pending) => this.stopRuntime(pending)));
        }
        if (generation !== this.generation || this.ports.identityKey() !== identityKey) return null;
        const runtime = await this.ports.createRuntime(identityKey);
        if (!runtime) return null;
        if (generation !== this.generation || this.ports.identityKey() !== identityKey) {
          await this.stopRuntime(runtime);
          return null;
        }
        this.runtime = runtime;
        try {
          await this.ports.startRuntime(runtime);
        } catch (error) {
          if (this.runtime === runtime) this.runtime = null;
          // A concurrent stop can finish before a failing start finishes changing
          // the runtime. Do not coalesce its cleanup with that earlier stop.
          const stopping = this.stopPromises.get(runtime);
          if (stopping) await stopping.catch(() => undefined);
          await this.stopRuntime(runtime);
          throw error;
        }
        if (generation !== this.generation || this.ports.identityKey() !== identityKey || this.runtime !== runtime) {
          if (this.runtime === runtime) this.runtime = null;
          // A stop may have run while startRuntime was still in flight. Wait for it,
          // then stop again: startup may have reactivated the runtime afterwards.
          const stopping = this.stopPromises.get(runtime);
          if (stopping) await stopping;
          await this.stopRuntime(runtime);
          return null;
        }
        this.setState('running');
        return runtime;
      } catch (error) {
        this.ports.onEvent?.({ type: 'start-failed', error });
        return null;
      } finally {
        this.startPromise = null;
        if (!this.runtime) {
          this.refreshQueued = false;
          this.setState('stopped');
        }
        if (this.runtime && this.refreshQueued) void this.refresh();
      }
    })();
    this.startPromise = start;
    return start;
  }

  async stop(): Promise<void> {
    this.generation += 1;
    this.refreshQueued = false;
    const runtime = this.runtime;
    this.runtime = null;
    this.setState('stopped');
    if (runtime) this.pendingStops.add(runtime);
    await Promise.all([...this.pendingStops].map((pending) => this.stopRuntime(pending)));
  }

  refresh(): Promise<void> {
    this.refreshQueued = true;
    if (!this.runtime) {
      // Preserve one refresh requested while an async start is choosing identity/mesh.
      if (!this.startPromise) this.refreshQueued = false;
      return Promise.resolve();
    }
    if (this.refreshPromise) return this.refreshPromise;
    const runtime = this.runtime;
    const refresh = (async () => {
      while (this.refreshQueued && this.runtime === runtime) {
        this.refreshQueued = false;
        try {
          await this.ports.refreshRuntime(runtime);
        } catch (error) {
          this.ports.onEvent?.({ type: 'refresh-failed', error });
        }
      }
    })().finally(() => {
      this.refreshPromise = null;
    });
    this.refreshPromise = refresh;
    return refresh;
  }
}
