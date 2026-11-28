import type { Talk } from '../../shared/types';
import type { BroadcastMember } from '../../core/talk-broadcast-effects';
import type { DomainIntent } from '../../core/domain-command-kernel';
import type { CoreRequester } from './node-core-link';

export type TalkDeliveryInput = {
  talkId: string;
  talk: Talk;
  receivers: BroadcastMember[];
  eligibleIds?: string[];
  batched?: boolean;
};

export type DurableTalkDeliveryPorts = {
  core(): CoreRequester | null;
  deliver(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean>;
  consumerId?: string;
  now?: () => number;
  onError?: (message: string, error: unknown) => void;
};

/** Durable page-adapter runner for Talk mesh/graph fanout. */
export class DurableTalkDelivery {
  private readonly consumerId: string;
  private readonly now: () => number;
  private capability: Promise<boolean> | null = null;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableTalkDeliveryPorts) {
    this.consumerId = ports.consumerId ?? `talk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.now = ports.now ?? Date.now;
  }

  async deliver(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean> {
    const core = this.ports.core();
    if (!core || !(await this.supportsDomainCommands(core))) return this.ports.deliver(input, onDelivered);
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
    const claimed = await core({
      name: 'domain.pending',
      consumerId: this.consumerId,
      intentId,
      kinds: ['mesh.deliver'],
      leaseMs: 120_000,
    });
    if (!claimed.length) return true;
    return this.deliverClaim(core, claimed[0]!, onDelivered, true);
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
    const intents = await core({
      name: 'domain.pending', consumerId: this.consumerId, kinds: ['mesh.deliver'], limit, leaseMs: 120_000,
    });
    let completed = 0;
    for (const intent of intents) {
      await this.deliverClaim(core, intent, undefined, false);
      completed += 1;
    }
    return completed;
  }

  private async deliverClaim(
    core: CoreRequester,
    intent: DomainIntent,
    onDelivered: ((count: number) => void) | undefined,
    immediate: boolean,
  ): Promise<boolean> {
    if (intent.kind !== 'mesh.deliver') return false;
    const input = intent.frame as unknown as TalkDeliveryInput;
    try {
      const sent = await this.ports.deliver(input, onDelivered);
      await core({
        name: 'domain.ack',
        receipt: { intentId: intent.intentId, consumerId: this.consumerId, outcome: 'succeeded' },
      });
      return sent;
    } catch (error) {
      const message = String((error as Error)?.message || error);
      await core({
        name: 'domain.ack',
        receipt: {
          intentId: intent.intentId,
          consumerId: this.consumerId,
          outcome: 'retry',
          error: message,
          retryAt: this.now() + (immediate ? 0 : Math.min(60_000, Math.max(3_000, intent.attempts * 3_000))),
        },
      });
      this.ports.onError?.('[talk] durable delivery failed', error);
      throw error;
    }
  }

  private supportsDomainCommands(core: CoreRequester): Promise<boolean> {
    this.capability ??= core({ name: 'core.capabilities' })
      .then((result) => Array.isArray(result?.features) && result.features.includes('domain-command-v1'))
      .catch(() => false);
    return this.capability;
  }

  private commandId(input: TalkDeliveryInput): string {
    const talk = input.talk as unknown as Record<string, unknown>;
    const body = JSON.stringify([
      input.talkId,
      talk.versionId ?? talk.updatedAt ?? input.talk.createdAt ?? '',
      input.receivers.map((receiver) => receiver.userId).sort(),
      [...(input.eligibleIds ?? [])].sort(),
    ]);
    let hash = 2166136261;
    for (let i = 0; i < body.length; i++) {
      hash ^= body.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `talk-delivery:${input.talkId.replace(/[^A-Za-z0-9._:@/-]/g, '_').slice(0, 180)}:${(hash >>> 0).toString(16)}`;
  }
}
