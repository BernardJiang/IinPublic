import { NearbyLifecycleEffects, type NearbyLifecycleState } from '../../core/nearby-lifecycle-effects';
import { DurableNearbyActions } from './durable-nearby-actions';
import type { CoreRequester } from './node-core-link';

export interface NearbyConnectivityRuntimePorts<Runtime> {
  core(): CoreRequester | null;
  identityKey(): string | null;
  createRuntime(identityKey: string): Promise<Runtime | null>;
  startRuntime(runtime: Runtime): Promise<unknown> | void;
  stopRuntime(runtime: Runtime): Promise<unknown> | void;
  refreshRuntime(runtime: Runtime): Promise<unknown> | void;
  onError?(message: string, error: unknown): void;
}

/** One owner for durable Nearby desired actions and the race-safe runtime lifecycle. */
export class NearbyConnectivityRuntime<Runtime> {
  private readonly actions: DurableNearbyActions;
  private readonly lifecycle: NearbyLifecycleEffects<Runtime>;

  constructor(ports: NearbyConnectivityRuntimePorts<Runtime>) {
    // Normal refreshes and journal replays share one execution queue. A replay must report the
    // real platform result, rather than the lifecycle's intentionally contained UI error.
    let refreshTail: Promise<void> = Promise.resolve();
    const refreshRuntime = (runtime: Runtime): Promise<void> => {
      const identity = ports.identityKey();
      const run = refreshTail.then(async () => {
        if (!identity || ports.identityKey() !== identity
          || this.lifecycle.current() !== runtime || this.lifecycle.state() !== 'running') {
          throw new Error('Nearby runtime is not ready for refresh');
        }
        await ports.refreshRuntime(runtime);
        if (ports.identityKey() !== identity || this.lifecycle.current() !== runtime) {
          throw new Error('Nearby runtime changed during refresh');
        }
      });
      refreshTail = run.catch(() => undefined);
      return run;
    };
    this.actions = new DurableNearbyActions({
      core: ports.core,
      resume: async (action, identityKey) => {
        const currentIdentity = ports.identityKey();
        if (identityKey && currentIdentity !== identityKey) throw new Error('Nearby identity is not ready for replay');
        if (action === 'start') {
          if (!currentIdentity || !(await this.start())) throw new Error('Nearby runtime is not ready for replay');
        } else if (action === 'stop') await this.stop();
        else {
          const runtime = this.lifecycle.current();
          if (!runtime) throw new Error('Nearby runtime is not ready for refresh');
          await refreshRuntime(runtime);
        }
      },
      ...(ports.onError ? { onError: ports.onError } : {}),
    });
    this.lifecycle = new NearbyLifecycleEffects({
      identityKey: ports.identityKey,
      createRuntime: ports.createRuntime,
      startRuntime: (runtime) => this.actions.apply('start', ports.identityKey() ?? undefined, () => ports.startRuntime(runtime)),
      stopRuntime: (runtime) => this.actions.apply('stop', ports.identityKey() ?? undefined, () => ports.stopRuntime(runtime)),
      refreshRuntime: (runtime) => this.actions.apply('refresh', ports.identityKey() ?? undefined, () => refreshRuntime(runtime)),
    });
  }

  state(): NearbyLifecycleState { return this.lifecycle.state(); }
  current(): Runtime | null { return this.lifecycle.current(); }
  start(): Promise<Runtime | null> { return this.lifecycle.start(); }
  stop(): Promise<void> { return this.lifecycle.stop(); }
  refresh(): Promise<void> { return this.lifecycle.refresh(); }
  resetCapability(): void { this.actions.resetCapability(); }
  drain(limit?: number): Promise<number> { return this.actions.drain(limit); }
}
