import type { Talk } from '../../shared/types';
import type { BroadcastMember } from '../../core/talk-broadcast-effects';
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
  deliver(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean | TalkDeliveryOutcome>;
  consumerId?: string;
  now?: () => number;
  onError?: (message: string, error: unknown) => void;
};

/** Durable page-adapter runner for Talk mesh/graph fanout. */
export class DurableTalkDelivery {
  private readonly consumerId: string;
  private readonly now: () => number;
  private readonly capability = new DomainCapabilityProbe();
  private readonly owners: DomainClaimOwner;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableTalkDeliveryPorts) {
    this.consumerId = ports.consumerId ?? `talk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.owners = new DomainClaimOwner(this.consumerId);
    this.now = ports.now ?? Date.now;
  }

  resetCapability(): void { this.capability.reset(); }

  async deliver(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean> {
    const core = this.ports.core();
    if (!core || !(await this.supportsDomainCommands(core))) {
      const result = await this.ports.deliver(input, onDelivered);
      return result === true || result === 'offered';
    }
    const commandId = this.commandId(input);
    const executed = await core({
      name: 'domain.execute',
      command: {
        version: 1,
        commandId,
        aggregateId: `talk:${input.talkId}`,
        kind: 'stage-effects',
        intents: [{
          kind: 'mesh.deliver',
          recipientIds: input.receivers.map((receiver) => receiver.userId),
          frame: input as unknown as Record<string, unknown>,
        }],
      },
    });
    const intentId = executed.intentIds[0];
    if (!intentId) return true;
    const consumerId = this.owners.next();
    const claimed = await core({
      name: 'domain.pending',
      consumerId,
      intentId,
      kinds: ['mesh.deliver'],
      leaseMs: 120_000,
    });
    if (!claimed.length) return true;
    return this.deliverClaim(core, claimed[0]!, onDelivered, true, consumerId);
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
      name: 'domain.pending', consumerId, kinds: ['mesh.deliver'], limit, leaseMs: 120_000,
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
  ): Promise<boolean> {
    if (intent.kind !== 'mesh.deliver') return false;
    const input = intent.frame as unknown as TalkDeliveryInput;
    try {
      const result = await this.ports.deliver(input, onDelivered);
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

  private commandId(input: TalkDeliveryInput): string {
    // Cover every field stored in the intent, not only the Talk version and receiver IDs. The
    // graph offer remains responsible for suppressing duplicate delivery to the same recipient.
    return domainCommandId('talk-delivery', input);
  }
}
