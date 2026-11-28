import type { DomainIntent } from '../../core/domain-command-kernel';
import type { CoreRequester } from './node-core-link';

export type NearbyAction = 'start' | 'stop' | 'refresh';

export type DurableNearbyActionPorts = {
  core(): CoreRequester | null;
  resume(action: NearbyAction, identityKey?: string): Promise<unknown> | void;
  consumerId?: string;
  now?: () => number;
  onError?: (message: string, error: unknown) => void;
};

/** Durable desired radio/runtime actions; platform APIs remain page/native adapters. */
export class DurableNearbyActions {
  private readonly consumerId: string;
  private readonly now: () => number;
  private capability: Promise<boolean> | null = null;
  private sequence = 0;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableNearbyActionPorts) {
    this.consumerId = ports.consumerId ?? `nearby-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.now = ports.now ?? Date.now;
  }

  async apply(action: NearbyAction, identityKey: string | undefined, execute: () => Promise<unknown> | unknown): Promise<void> {
    const core = this.ports.core();
    if (!core || !(await this.supportsDomainCommands(core))) {
      await execute();
      return;
    }
    const commandId = `nearby:${action}:${this.now()}:${++this.sequence}`;
    const executed = await core({
      name: 'domain.execute',
      command: {
        version: 1,
        commandId,
        aggregateId: 'nearby-runtime',
        kind: 'stage-effects',
        intents: [{ kind: 'nearby.apply', action, ...(identityKey ? { identityKey } : {}) }],
      },
    });
    const intentId = executed.intentIds[0];
    if (!intentId) return;
    const claimed = await core({
      name: 'domain.pending',
      consumerId: this.consumerId,
      intentId,
      kinds: ['nearby.apply'],
      leaseMs: 60_000,
    });
    if (claimed.length) await this.executeClaim(core, claimed[0]!, execute, true);
  }

  drain(limit = 20): Promise<number> {
    if (this.drainPromise) return this.drainPromise;
    const work = this.drainOnce(limit).finally(() => {
      if (this.drainPromise === work) this.drainPromise = null;
    });
    this.drainPromise = work;
    return work;
  }

  private async drainOnce(limit: number): Promise<number> {
    const core = this.ports.core();
    if (!core || !(await this.supportsDomainCommands(core))) return 0;
    const intents = await core({
      name: 'domain.pending', consumerId: this.consumerId, kinds: ['nearby.apply'], limit, leaseMs: 60_000,
    });
    let completed = 0;
    for (const intent of intents) {
      if (intent.kind !== 'nearby.apply') continue;
      await this.executeClaim(core, intent, () => this.ports.resume(intent.action, intent.identityKey), false);
      completed += 1;
    }
    return completed;
  }

  private async executeClaim(
    core: CoreRequester,
    intent: DomainIntent,
    execute: () => Promise<unknown> | unknown,
    immediate: boolean,
  ): Promise<void> {
    try {
      await execute();
      await core({
        name: 'domain.ack',
        receipt: { intentId: intent.intentId, consumerId: this.consumerId, outcome: 'succeeded' },
      });
    } catch (error) {
      await core({
        name: 'domain.ack',
        receipt: {
          intentId: intent.intentId,
          consumerId: this.consumerId,
          outcome: 'retry',
          error: String((error as Error)?.message || error),
          retryAt: this.now() + (immediate ? 0 : Math.min(60_000, Math.max(3_000, intent.attempts * 3_000))),
        },
      });
      this.ports.onError?.('[nearby] durable action failed', error);
      throw error;
    }
  }

  private supportsDomainCommands(core: CoreRequester): Promise<boolean> {
    this.capability ??= core({ name: 'core.capabilities' })
      .then((result) => Array.isArray(result?.features) && result.features.includes('domain-command-v1'))
      .catch(() => false);
    return this.capability;
  }
}
