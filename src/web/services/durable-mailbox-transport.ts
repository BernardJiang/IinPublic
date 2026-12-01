import type {
  MailboxDeliveryTransport,
  MailboxPostResult,
} from '../../core/mailbox-delivery';
import type { DomainIntent } from '../../core/domain-command-kernel';
import type { CoreRequester } from './node-core-link';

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
  private capability: Promise<boolean> | null = null;
  private drainPromise: Promise<number> | null = null;

  constructor(private readonly ports: DurableMailboxTransportPorts<SenderKey>) {
    this.consumerId = ports.consumerId ?? `mailbox-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.now = ports.now ?? Date.now;
  }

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
    const commandId = this.commandId(params.id, params.recipientId);
    let executed;
    try {
      executed = await core({
        name: 'domain.execute',
        command: {
          version: 1,
          commandId,
          aggregateId: `mailbox:${params.recipientId}`,
          kind: 'stage-effects',
          intents: [{ kind: 'mailbox.deliver', recipientId: params.recipientId, envelope: { ...params } }],
        },
      });
    } catch (error) {
      // This envelope id is already journaled, from a copy encrypted before (the DM outbox resends
      // a message whose first try reached this journal before the app was killed, native-app/45,
      // 2026-12-01). Encryption differs per copy, so the kernel sees other input; the journaled
      // copy is delivered by the drain, and refusing this one made every resend fail.
      if (/domain command id reused with different input/.test(String((error as Error)?.message ?? error))) {
        return { stored: true };
      }
      throw error;
    }
    const intentId = executed.intentIds[0];
    if (!intentId) return { stored: true };
    const claimed = await core({
      name: 'domain.pending',
      consumerId: this.consumerId,
      intentId,
      kinds: ['mailbox.deliver'],
      leaseMs: 60_000,
    });
    // Another window owns the live lease, or this idempotent command already completed. Either
    // way the durable core, not this caller, now owns eventual delivery.
    if (!claimed.length) return { stored: true };
    return this.deliverClaim(core, claimed[0]!, true);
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
    const intents = await core({
      name: 'domain.pending',
      consumerId: this.consumerId,
      kinds: ['mailbox.deliver'],
      limit,
      leaseMs: 60_000,
    });
    let stored = 0;
    for (const intent of intents) {
      const result = await this.deliverClaim(core, intent, false);
      if (result.stored) stored += 1;
    }
    return stored;
  }

  private async deliverClaim(core: CoreRequester, intent: DomainIntent, immediate: boolean): Promise<MailboxPostResult> {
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
          receipt: { intentId: intent.intentId, consumerId: this.consumerId, outcome: 'succeeded' },
        });
        return result;
      }
      await this.retry(core, intent, result.error || 'mailbox rejected envelope', immediate);
      return result;
    } catch (error) {
      const message = String((error as Error)?.message || error);
      await this.retry(core, intent, message, immediate);
      this.ports.onError?.('[mailbox] durable intent delivery failed', error);
      return { stored: false, error: message };
    }
  }

  private async retry(core: CoreRequester, intent: DomainIntent, error: string, immediate: boolean): Promise<void> {
    const backoff = immediate ? 0 : Math.min(60_000, Math.max(3_000, intent.attempts * 3_000));
    await core({
      name: 'domain.ack',
      receipt: {
        intentId: intent.intentId,
        consumerId: this.consumerId,
        outcome: 'retry',
        error,
        retryAt: this.now() + backoff,
      },
    });
  }

  private supportsDomainCommands(core: CoreRequester): Promise<boolean> {
    this.capability ??= core({ name: 'core.capabilities' })
      .then((result) => Array.isArray(result?.features) && result.features.includes('domain-command-v1'))
      .catch(() => false);
    return this.capability;
  }

  private commandId(envelopeId: string, recipientId: string): string {
    const raw = `mailbox:${envelopeId}:${recipientId}`.replace(/[^A-Za-z0-9._:@/-]/g, '_');
    if (raw.length <= 240) return raw;
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `${raw.slice(0, 220)}:${(hash >>> 0).toString(16)}`;
  }
}
