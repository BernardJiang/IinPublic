import type {
  MailboxDeliveryTransport,
  MailboxPostResult,
} from '../../core/mailbox-delivery';
import type { DomainExecuteResult, DomainIntent } from '../../core/domain-command-kernel';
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

/** Envelopes this page remembers having journaled. */
const JOURNALED_MAX = 500;

/**
 * Journals an already-encrypted mailbox envelope in the device core and posts it. The page
 * still supplies SEA and HTTP adapters, but a reload/offline transition no longer loses the send.
 *
 * A new envelope is posted while its journal entry is being written. In a browser that entry takes about
 * 3 s (IndexedDB needs 1.5 s to say that an id is new, and 0.25 s for each write), and a message to
 * someone without an open link stood still for as long (2026-12-25). Nothing is less safe for it: the entry
 * is begun as early as before, the hub keeps one envelope per id, and the caller hears "stored" only
 * once the entry is settled.
 */
export class DurableMailboxTransport<SenderKey> implements MailboxDeliveryTransport<SenderKey> {
  private readonly consumerId: string;
  private readonly now: () => number;
  private readonly capability = new DomainCapabilityProbe();
  private readonly owners: DomainClaimOwner;
  private readonly journaled = new Set<string>();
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

  async postEnvelope({ journal, ...params }: {
    id: string;
    recipientId: string;
    ciphertext: string;
    ttlMs?: number;
    journal?: boolean;
  }): Promise<MailboxPostResult> {
    if (journal === false) return this.ports.transport().postEnvelope(params);
    const core = this.ports.core();
    if (!core || !(await this.supportsDomainCommands(core))) {
      return this.ports.transport().postEnvelope(params);
    }
    const commandId = this.commandId(params);
    const consumerId = this.owners.next();
    // One journaled before may be delivered already, or be another window's: its entry decides.
    const isNew = !this.journaled.has(commandId);
    this.journaled.add(commandId);
    if (this.journaled.size > JOURNALED_MAX) this.journaled.delete(this.journaled.values().next().value as string);
    const posting = isNew ? this.post(params) : undefined;
    let executed: DomainExecuteResult;
    try {
      executed = await core({
        name: 'domain.execute',
        ...(isNew ? { initialLease: { consumerId, leaseMs: 60_000 } } : {}),
        command: {
          version: 1,
          commandId,
          aggregateId: `mailbox:${params.recipientId}`,
          kind: 'stage-effects',
          intents: [{ kind: 'mailbox.deliver', recipientId: params.recipientId, envelope: { ...params } }],
        },
      });
    } catch (error) {
      this.journaled.delete(commandId);
      const posted = await posting;
      if (!posted?.stored) throw error;
      // The hub has it: there is nothing left for the journal to resume.
      this.ports.onError?.('[mailbox] posted, but not journaled', error);
      return { ...posted, observation: posted.observation ?? { state: 'unknown' } };
    }
    const intentId = executed.intentIds[0];
    if (!intentId) return { stored: true, observation: { state: 'unknown' } };
    if (posting && !executed.replayed) {
      return this.settle(core, { intentId, attempts: 1 }, posting, true, consumerId);
    }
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
    return this.deliverClaim(core, claimed[0]!, true, consumerId, posting);
  }

  private post(params: Parameters<MailboxDeliveryTransport<SenderKey>['postEnvelope']>[0]): Promise<MailboxPostResult> {
    const posting = Promise.resolve().then(() => this.ports.transport().postEnvelope(params));
    void posting.catch(() => undefined); // read once the journal entry is there
    return posting;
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

  private async deliverClaim(core: CoreRequester, intent: DomainIntent, immediate: boolean, consumerId: string, posting?: Promise<MailboxPostResult>): Promise<MailboxPostResult> {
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
    return this.settle(core, intent, posting ?? this.post(params), immediate, consumerId);
  }

  /** Tell the journal how the post of an entry this caller has claimed ended. */
  private async settle(core: CoreRequester, intent: Pick<DomainIntent, 'intentId' | 'attempts'>, posting: Promise<MailboxPostResult>, immediate: boolean, consumerId: string): Promise<MailboxPostResult> {
    try {
      const result = await posting;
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

  private async retry(core: CoreRequester, intent: Pick<DomainIntent, 'intentId' | 'attempts'>, error: string, immediate: boolean, consumerId: string): Promise<void> {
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
