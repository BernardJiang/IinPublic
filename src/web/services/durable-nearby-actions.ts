import type { CoreRequester } from './node-core-link';
import { DomainCapabilityProbe } from './domain-capability-probe';
import { DomainClaimOwner } from './domain-claim-owner';

export type NearbyAction = 'start' | 'stop' | 'refresh';
export type DurableNearbyActionPorts = {
  core(): CoreRequester | null;
  resume(action: NearbyAction, identityKey?: string): Promise<'applied' | 'superseded'>;
  consumerId?: string;
  now?: () => number;
  onError?: (message: string, error: unknown) => void;
};

/** Run the local effect immediately while its versioned journal intent is written. */
export class DurableNearbyActions {
  private readonly now: () => number;
  private readonly capability = new DomainCapabilityProbe('domain-initial-lease-v1');
  private readonly owners: DomainClaimOwner;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableNearbyActionPorts) {
    this.owners = new DomainClaimOwner(ports.consumerId ?? `nearby-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    this.now = ports.now ?? Date.now;
  }

  resetCapability(): void { this.capability.reset(); }

  apply(action: NearbyAction, identityKey: string | undefined, execute: () => Promise<unknown> | unknown): Promise<void> {
    // Invoke stop synchronously: the closing page may not survive a later microtask.
    let result: Promise<unknown> | unknown;
    try { result = execute(); } catch (error) { result = Promise.reject(error); }
    const effect = Promise.resolve(result);
    const stage = (async () => {
      const core = this.ports.core();
      if (!core || !(await this.capability.supports(core))) return null;
      const consumerId = this.owners.next();
      const commandId = `nearby-v3:${action}:${consumerId}`;
      const saved = await core({ name: 'domain.execute', initialLease: { consumerId, leaseMs: 60_000 }, command: {
        version: 1, commandId, aggregateId: 'nearby-runtime', kind: 'stage-effects',
        intents: [{ kind: 'nearby.apply', action, ...(identityKey ? { identityKey } : {}) }],
      } });
      const intentId = saved.intentIds[0];
      if (!intentId) throw new Error('Nearby intent was not recorded');
      return { core, consumerId, intentId };
    })();
    void Promise.allSettled([stage, effect]).then(async ([saved, done]) => {
      if (saved.status === 'rejected') { this.ports.onError?.('[nearby] journal write failed', saved.reason); return; }
      if (!saved.value) return;
      const { core, consumerId, intentId } = saved.value;
      if (done.status === 'fulfilled') {
        try { await core({ name: 'domain.ack', receipt: { intentId, consumerId, outcome: 'succeeded' } }); }
        catch (error) {
          await core({ name: 'domain.ack', receipt: { intentId, consumerId, outcome: 'retry', error: String(error), retryAt: this.now() } });
        }
      } else await core({ name: 'domain.ack', receipt: { intentId, consumerId, outcome: 'retry', error: String(done.reason), retryAt: this.now() } });
    }).catch((error) => this.ports.onError?.('[nearby] journal receipt failed', error));
    return effect.then(() => undefined);
  }

  drain(limit = 20): Promise<number> {
    if (this.drainPromise) return this.drainPromise;
    const work = this.drainOnce(limit).finally(() => { if (this.drainPromise === work) this.drainPromise = null; });
    this.drainPromise = work;
    return work;
  }

  private async drainOnce(limit: number): Promise<number> {
    const core = this.ports.core();
    if (!core || !(await this.capability.supports(core))) return 0;
    const consumerId = this.owners.next();
    const intents = await core({ name: 'domain.pending', consumerId, kinds: ['nearby.apply'], commandPrefix: 'nearby-v3:', limit, leaseMs: 60_000 });
    let completed = 0;
    for (const intent of intents) {
      if (intent.kind !== 'nearby.apply') continue;
      try {
        const result = await this.ports.resume(intent.action, intent.identityKey);
        await core({ name: 'domain.ack', receipt: { intentId: intent.intentId, consumerId, outcome: result === 'superseded' ? 'abandoned' : 'succeeded' } });
        completed += 1;
      } catch (error) {
        try { await core({ name: 'domain.ack', receipt: { intentId: intent.intentId, consumerId, outcome: 'retry', error: String(error), retryAt: this.now() + Math.min(60_000, Math.max(3_000, intent.attempts * 3_000)) } }); }
        catch (receiptError) { this.ports.onError?.('[nearby] journal receipt failed', receiptError); }
        this.ports.onError?.('[nearby] durable replay failed', error);
      }
    }
    return completed;
  }
}
