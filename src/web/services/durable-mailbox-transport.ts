import type {
  MailboxDeliveryTransport,
  MailboxPostResult,
} from '../../core/mailbox-delivery';
import type { DomainIntent } from '../../core/domain-command-kernel';
import { domainCommandId } from './domain-command-id';
import type { CoreRequester } from './node-core-link';
import { DomainCapabilityProbe } from './domain-capability-probe';
import { DomainClaimOwner } from './domain-claim-owner';

export type DurableMailboxTransportPorts<SenderKey> = {
  core(): CoreRequester | null;
  transport(): MailboxDeliveryTransport<SenderKey>;
  consumerId?: string;
  now?: () => number;
  onError?: (message: string, error: unknown) => void;
};

/**
 * Journals an already-encrypted mailbox envelope in the device core before posting it. The page
 * still supplies SEA and HTTP adapters, but a reload/offline transition no longer loses the send.
 */
export class DurableMailboxTransport<SenderKey> implements MailboxDeliveryTransport<SenderKey> {
  private readonly consumerId: string;
  private readonly now: () => number;
  private readonly capability = new DomainCapabilityProbe();
  private readonly owners: DomainClaimOwner;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableMailboxTransportPorts<SenderKey>) {
    this.consumerId = ports.consumerId ?? `mailbox-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.owners = new DomainClaimOwner(this.consumerId);
    this.now = ports.now ?? Date.now;
  }

  resetCapability(): void { this.capability.reset(); }

  encryptForRecipient(recipientEpub: string, senderKey: SenderKey, payload: unknown): Promise<string> {
    return this.ports.transport().encryptForRecipient(recipientEpub, senderKey, payload);
  }

  async postEnvelope(params: {
    id: string;
    recipientId: string;
    ciphertext: string;
    ttlMs?: number;
  }): Promise<MailboxPostResult> {
    const core = this.ports.core();
    if (!core || !(await this.supportsDomainCommands(core))) {
      return this.ports.transport().postEnvelope(params);
    }
    const commandId = this.commandId(params);
    const executed = await core({
      name: 'domain.execute',
      command: {
        version: 1,
        commandId,
        aggregateId: `mailbox:${params.recipientId}`,
        kind: 'stage-effects',
        intents: [{ kind: 'mailbox.deliver', recipientId: params.recipientId, envelope: { ...params } }],
      },
    });
    const intentId = executed.intentIds[0];
    if (!intentId) return { stored: true, observation: { state: 'unknown' } };
    const consumerId = this.owners.next();
    const claimed = await core({
      name: 'domain.pending',
      consumerId,
      intentId,
      kinds: ['mailbox.deliver'],
      leaseMs: 60_000,
    });
    // Another window owns the live lease, or this idempotent command already completed. Either
    // way the durable core, not this caller, now owns eventual delivery.
    if (!claimed.length) return { stored: true, observation: { state: 'journaled' } };
    return this.deliverClaim(core, claimed[0]!, true, consumerId);
  }

  /** Resume envelopes left pending by a reload or a temporary network failure. */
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
      name: 'domain.pending',
      consumerId,
      kinds: ['mailbox.deliver'],
      limit,
      leaseMs: 60_000,
    });
    let stored = 0;
    for (const intent of intents) {
      try {
        const result = await this.deliverClaim(core, intent, false, consumerId);
        if (result.stored) stored += 1;
      } catch (error) {
        // A failed receipt leaves this lease for recovery, but must not strand the rest of the batch.
        this.ports.onError?.('[mailbox] durable replay failed', error);
      }
    }
    return stored;
  }

  private async deliverClaim(core: CoreRequester, intent: DomainIntent, immediate: boolean, consumerId: string): Promise<MailboxPostResult> {
    if (intent.kind !== 'mailbox.deliver') return { stored: false, error: 'not a mailbox intent' };
    const envelope = intent.envelope as {
      id?: unknown;
      recipientId?: unknown;
      ciphertext?: unknown;
      ttlMs?: unknown;
    };
    const params = {
      id: String(envelope.id || ''),
      recipientId: String(envelope.recipientId || intent.recipientId),
      ciphertext: String(envelope.ciphertext || ''),
      ...(typeof envelope.ttlMs === 'number' ? { ttlMs: envelope.ttlMs } : {}),
    };
    try {
      const result = await this.ports.transport().postEnvelope(params);
      if (result.stored) {
        await core({
          name: 'domain.ack',
          receipt: { intentId: intent.intentId, consumerId, outcome: 'succeeded' },
        });
        return { ...result, observation: result.observation ?? { state: 'unknown' } };
      }
      await this.retry(core, intent, result.error || 'mailbox rejected envelope', immediate, consumerId);
      return result;
    } catch (error) {
      const message = String((error as Error)?.message || error);
      await this.retry(core, intent, message, immediate, consumerId);
      this.ports.onError?.('[mailbox] durable intent delivery failed', error);
      return { stored: false, error: message };
    }
  }

  private async retry(core: CoreRequester, intent: DomainIntent, error: string, immediate: boolean, consumerId: string): Promise<void> {
    const backoff = immediate ? 0 : Math.min(60_000, Math.max(3_000, intent.attempts * 3_000));
    await core({
      name: 'domain.ack',
      receipt: {
        intentId: intent.intentId,
        consumerId,
        outcome: 'retry',
        error,
        retryAt: this.now() + backoff,
      },
    });
  }

  private supportsDomainCommands(core: CoreRequester): Promise<boolean> {
    return this.capability.supports(core);
  }

  private commandId(envelope: { id: string; recipientId: string; ciphertext: string; ttlMs?: number }): string {
    // The remote mailbox still deduplicates by envelope ID. Distinct ciphertexts for that same
    // logical envelope need distinct journal commands because the kernel fingerprints all input.
    return domainCommandId('mailbox', envelope);
  }
}
