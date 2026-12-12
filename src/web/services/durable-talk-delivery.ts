import type { Talk } from '../../shared/types';
import type { BroadcastMember, TalkOfferReport } from '../../core/talk-broadcast-effects';
import type { DomainIntent } from '../../core/domain-command-kernel';
import { domainCommandId } from './domain-command-id';
import type { CoreRequester } from './node-core-link';
import { DomainCapabilityProbe } from './domain-capability-probe';
import { DomainClaimOwner } from './domain-claim-owner';
import type { TalkDeliveryOutcome } from './talk-transport-runtime';

export type TalkDeliveryInput = {
  talkId: string;
  talk: Talk;
  receivers: BroadcastMember[];
  eligibleIds?: string[];
  batched?: boolean;
};

export type DurableTalkDeliveryPorts = {
  core(): CoreRequester | null;
  deliver(input: TalkDeliveryInput, onDelivered?: (count: number, report?: TalkOfferReport) => void): Promise<boolean | TalkDeliveryOutcome>;
  consumerId?: string;
  now?: () => number;
  onError?: (message: string, error: unknown) => void;
};

/** Durable page-adapter runner for Talk mesh/graph fanout. */
export class DurableTalkDelivery {
  private readonly consumerId: string;
  private readonly now: () => number;
  private readonly capability = new DomainCapabilityProbe('domain-initial-lease-v1');
  private readonly owners: DomainClaimOwner;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableTalkDeliveryPorts) {
    this.consumerId = ports.consumerId ?? `talk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.owners = new DomainClaimOwner(this.consumerId);
    this.now = ports.now ?? Date.now;
  }

  resetCapability(): void { this.capability.reset(); }

  async deliver(input: TalkDeliveryInput, onDelivered?: (count: number, report?: TalkOfferReport) => void): Promise<boolean> {
    // Delivery and persistence start together. A successful return still waits for the journal;
    // if persistence fails, the remote outcome may be unknown to the caller.
    const effect = Promise.resolve().then(() => this.ports.deliver(input, onDelivered));
    const staging = (async () => {
      const core = this.ports.core();
      if (!core || !(await this.supportsDomainCommands(core))) return null;
      const consumerId = this.owners.next();
      const commandId = this.commandId(input, consumerId);
      const executed = await core({
        name: 'domain.execute', initialLease: { consumerId, leaseMs: 120_000 }, command: {
          version: 1, commandId, aggregateId: `talk:${input.talkId}`, kind: 'stage-effects',
          intents: [{ kind: 'mesh.deliver', recipientIds: input.receivers.map((receiver) => receiver.userId), frame: input as unknown as Record<string, unknown> }],
        },
      });
      const intentId = executed.intentIds[0];
      if (!intentId) throw new Error('Talk delivery intent was not recorded');
      const intent = { kind: 'mesh.deliver', intentId, attempts: 1, frame: input } as unknown as DomainIntent;
      return { core, consumerId, intent };
    })();
    const [saved, sent] = await Promise.allSettled([staging, effect]);
    if (saved.status === 'rejected') throw saved.reason;
    if (!saved.value) {
      if (sent.status === 'rejected') throw sent.reason;
      return sent.value === true || sent.value === 'offered';
    }
    if (!saved.value.intent) {
      if (sent.status === 'rejected') throw sent.reason;
      return sent.value === true || sent.value === 'offered';
    }
    return this.deliverClaim(saved.value.core, saved.value.intent, undefined, true, saved.value.consumerId,
      () => sent.status === 'fulfilled' ? Promise.resolve(sent.value) : Promise.reject(sent.reason));
  }

  drain(limit = 10): Promise<number> {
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
      name: 'domain.pending', consumerId, kinds: ['mesh.deliver'], commandPrefix: 'talk-delivery-v3:', limit, leaseMs: 120_000,
    });
    let completed = 0;
    for (const intent of intents) {
      try {
        if (await this.deliverClaim(core, intent, undefined, false, consumerId)) completed += 1;
      } catch (error) {
        // The remaining batch is already leased and must not wait for this intent's expiry.
        this.ports.onError?.('[talk] durable replay failed', error);
      }
    }
    return completed;
  }

  private async deliverClaim(
    core: CoreRequester,
    intent: DomainIntent,
    onDelivered: ((count: number) => void) | undefined,
    immediate: boolean,
    consumerId: string,
    execute?: () => Promise<boolean | TalkDeliveryOutcome>,
  ): Promise<boolean> {
    if (intent.kind !== 'mesh.deliver') return false;
    const input = intent.frame as unknown as TalkDeliveryInput;
    try {
      const result = await (execute ? execute() : this.ports.deliver(input, onDelivered));
      if (result === false || result === 'retry') {
        await core({
          name: 'domain.ack',
          receipt: {
            intentId: intent.intentId, consumerId, outcome: 'retry',
            error: 'Talk delivery temporarily unavailable',
            retryAt: this.now() + (immediate ? 0 : Math.min(60_000, Math.max(3_000, intent.attempts * 3_000))),
          },
        });
        return false;
      }
      await core({
        name: 'domain.ack',
        receipt: { intentId: intent.intentId, consumerId, outcome: 'succeeded' },
      });
      return result === true || result === 'offered';
    } catch (error) {
      const message = String((error as Error)?.message || error);
      await core({
        name: 'domain.ack',
        receipt: {
          intentId: intent.intentId,
          consumerId,
          outcome: 'retry',
          error: message,
          retryAt: this.now() + (immediate ? 0 : Math.min(60_000, Math.max(3_000, intent.attempts * 3_000))),
        },
      });
      if (immediate) this.ports.onError?.('[talk] durable delivery failed', error);
      throw error;
    }
  }

  private supportsDomainCommands(core: CoreRequester): Promise<boolean> {
    return this.capability.supports(core);
  }

  private commandId(input: TalkDeliveryInput, operation: string): string {
    // Cover every field stored in the intent, not only the Talk version and receiver IDs. The
    // graph offer remains responsible for suppressing duplicate delivery to the same recipient.
    return domainCommandId('talk-delivery', { input, operation }).replace('talk-delivery-v2:', 'talk-delivery-v3:');
  }
}
