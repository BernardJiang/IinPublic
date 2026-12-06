import { NearbyLifecycleEffects, type NearbyLifecycleState } from '../../core/nearby-lifecycle-effects';
import { DurableNearbyActions } from './durable-nearby-actions';
import type { CoreRequester } from './node-core-link';

export interface NearbyConnectivityRuntimePorts<Runtime> {
  /** Optional durable journal; local Nearby effects do not wait for it. */
  core?(): CoreRequester | null;
  identityKey(): string | null;
  createRuntime(identityKey: string): Promise<Runtime | null>;
  startRuntime(runtime: Runtime): Promise<unknown> | void;
  stopRuntime(runtime: Runtime): Promise<unknown> | void;
  refreshRuntime(runtime: Runtime): Promise<unknown> | void;
  onError?(message: string, error: unknown): void;
}

/** Runs Nearby effects immediately and journals them in parallel. */
export class NearbyConnectivityRuntime<Runtime> {
  private readonly lifecycle: NearbyLifecycleEffects<Runtime>;
  private readonly actions: DurableNearbyActions;
  private desired: 'running' | 'stopped' | null = null;
  private desiredGeneration = 0;
  private refreshTail: Promise<void> = Promise.resolve();
  /** A start failed and no stop came after it: the next `drain()` tries again. */
  private startOwed = false;

  constructor(private readonly ports: NearbyConnectivityRuntimePorts<Runtime>) {
    const refresh = (runtime: Runtime): Promise<void> => {
      const identity = ports.identityKey();
      const work = this.refreshTail.then(async () => {
        if (!identity || ports.identityKey() !== identity || this.lifecycle.current() !== runtime || this.lifecycle.state() !== 'running') throw new Error('Nearby runtime is not ready for refresh');
        await ports.refreshRuntime(runtime);
        if (ports.identityKey() !== identity || this.lifecycle.current() !== runtime) throw new Error('Nearby runtime changed during refresh');
      });
      this.refreshTail = work.catch(() => undefined);
      return work;
    };
    this.actions = new DurableNearbyActions({
      core: () => ports.core?.() ?? null,
      ...(ports.onError ? { onError: ports.onError } : {}),
      resume: async (action, identityKey) => {
        if (this.desired === null) throw new Error('Nearby desired state is not ready');
        if (identityKey && identityKey !== ports.identityKey()) throw new Error('Nearby identity is not ready for replay');
        if ((action === 'stop' && this.desired !== 'stopped') || (action !== 'stop' && this.desired !== 'running')) return 'superseded';
        if (action === 'start') {
          if (!(await this.lifecycle.start())) throw new Error('Nearby start is not ready');
        } else if (action === 'stop') await this.lifecycle.stop();
        else {
          const runtime = this.lifecycle.current();
          if (!runtime) throw new Error('Nearby runtime is not ready for refresh');
          await refresh(runtime);
        }
        return 'applied';
      },
    });
    this.lifecycle = new NearbyLifecycleEffects({
      identityKey: ports.identityKey,
      createRuntime: ports.createRuntime,
      startRuntime: (runtime) => this.actions.apply('start', ports.identityKey() ?? undefined, () => ports.startRuntime(runtime)),
      stopRuntime: (runtime) => this.actions.apply('stop', ports.identityKey() ?? undefined, () => ports.stopRuntime(runtime)),
      refreshRuntime: (runtime) => this.actions.apply('refresh', ports.identityKey() ?? undefined, () => refresh(runtime)),
    });
  }

  state(): NearbyLifecycleState { return this.lifecycle.state(); }
  current(): Runtime | null { return this.lifecycle.current(); }

  async start(): Promise<Runtime | null> {
    this.desired = 'running';
    const generation = ++this.desiredGeneration;
    try {
      const runtime = await this.lifecycle.start();
      if (generation === this.desiredGeneration) this.startOwed = !runtime && this.ports.identityKey() !== null;
      return runtime;
    } catch (error) {
      if (generation === this.desiredGeneration) this.startOwed = true;
      this.ports.onError?.('[nearby] start failed', error);
      return null;
    }
  }

  stop(): Promise<void> {
    this.desired = 'stopped';
    this.desiredGeneration += 1;
    this.startOwed = false;
    return this.lifecycle.stop();
  }

  refresh(): Promise<void> { return this.lifecycle.refresh(); }

  resetCapability(): void { this.actions.resetCapability(); }

  async drain(): Promise<number> {
    let cleanupAttempts = 0;
    if (this.lifecycle.hasPendingStops()
      && (this.desired === 'stopped' || (this.desired === 'running' && this.lifecycle.state() === 'stopped'))) {
      cleanupAttempts = 1;
      try {
        await this.lifecycle.stop();
      } catch (error) { this.ports.onError?.('[nearby] stop retry failed', error); }
    }
    if (this.startOwed && this.desired === 'running' && this.lifecycle.state() !== 'running') {
      await this.start();
      return cleanupAttempts + 1 + await this.actions.drain();
    }
    return cleanupAttempts + await this.actions.drain();
  }
}
