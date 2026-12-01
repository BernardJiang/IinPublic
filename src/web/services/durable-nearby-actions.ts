import type { DomainIntent } from '../../core/domain-command-kernel';
import type { CoreRequester } from './node-core-link';
import { DomainCapabilityProbe } from './domain-capability-probe';
import { DomainClaimOwner } from './domain-claim-owner';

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
  private readonly capability = new DomainCapabilityProbe();
  private readonly owners: DomainClaimOwner;
  private sequence = 0;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableNearbyActionPorts) {
    this.consumerId = ports.consumerId ?? `nearby-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.owners = new DomainClaimOwner(this.consumerId);
    this.now = ports.now ?? Date.now;
  }

  resetCapability(): void { this.capability.reset(); }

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
    const consumerId = this.owners.next();
    const claimed = await core({
      name: 'domain.pending',
      consumerId,
      intentId,
      kinds: ['nearby.apply'],
      leaseMs: 60_000,
    });
    if (claimed.length) await this.executeClaim(core, claimed[0]!, execute, true, consumerId);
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
    const consumerId = this.owners.next();
    const intents = await core({
      name: 'domain.pending', consumerId, kinds: ['nearby.apply'], limit, leaseMs: 60_000,
    });
    let completed = 0;
    for (const intent of intents) {
      if (intent.kind !== 'nearby.apply') continue;
      try {
        await this.executeClaim(core, intent, () => this.ports.resume(intent.action, intent.identityKey), false, consumerId);
        completed += 1;
      } catch (error) {
        // Other intents have already been leased; do not strand them behind one failed replay.
        this.ports.onError?.('[nearby] durable replay failed', error);
      }
    }
    return completed;
  }

  private async executeClaim(
    core: CoreRequester,
    intent: DomainIntent,
    execute: () => Promise<unknown> | unknown,
    immediate: boolean,
    consumerId: string,
  ): Promise<void> {
    try {
      await execute();
      await core({
        name: 'domain.ack',
        receipt: { intentId: intent.intentId, consumerId, outcome: 'succeeded' },
      });
    } catch (error) {
      await core({
        name: 'domain.ack',
        receipt: {
          intentId: intent.intentId,
          consumerId,
          outcome: 'retry',
          error: String((error as Error)?.message || error),
          retryAt: this.now() + (immediate ? 0 : Math.min(60_000, Math.max(3_000, intent.attempts * 3_000))),
        },
      });
      if (immediate) this.ports.onError?.('[nearby] durable action failed', error);
      throw error;
    }
  }

  private supportsDomainCommands(core: CoreRequester): Promise<boolean> {
    return this.capability.supports(core);
  }
}
