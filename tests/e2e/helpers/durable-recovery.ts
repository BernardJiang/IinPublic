import { expect } from '@playwright/test';
import { DurableMailboxTransport } from '../../../src/web/services/durable-mailbox-transport';
import type { CoreRequester } from '../../../src/web/services/node-core-link';

/** A simulated accepting endpoint and a lost success receipt, against the supplied real host. */
export async function expectMailboxRecoveryAfterLostReceipt(core: CoreRequester): Promise<void> {
  let loseReceipt = true;
  let posts = 0;
  const accepted = new Set<string>();
  const requester = (async (value: any) => {
    if (value.name === 'domain.ack' && value.receipt.outcome === 'succeeded' && loseReceipt) {
      loseReceipt = false;
      throw new Error('injected lost receipt');
    }
    return core(value);
  }) as CoreRequester;
  const adapter = new DurableMailboxTransport({
    core: () => requester,
    transport: () => ({
      encryptForRecipient: async () => 'synthetic-ciphertext',
      postEnvelope: async (envelope) => { posts += 1; accepted.add(envelope.id); return { stored: true }; },
    }),
    consumerId: 'lost-receipt-test',
  });
  const envelope = { id: 'receipt-test-envelope', recipientId: 'synthetic-peer', ciphertext: 'synthetic-ciphertext' };
  await expect(adapter.postEnvelope(envelope)).resolves.toEqual({ stored: false, error: 'injected lost receipt' });
  await expect(adapter.postEnvelope(envelope)).resolves.toEqual({ stored: true, observation: { state: 'unknown' } });
  expect(posts).toBe(2);
  expect(accepted.size).toBe(1);
  expect(await core({ name: 'domain.pending', consumerId: 'receipt-audit', kinds: ['mailbox.deliver'] })).toEqual([]);
}
