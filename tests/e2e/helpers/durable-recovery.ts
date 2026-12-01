import { expect } from '@playwright/test';
import { DurableMailboxTransport } from '../../../src/web/services/durable-mailbox-transport';
import { DurableTalkDelivery, type TalkDeliveryInput } from '../../../src/web/services/durable-talk-delivery';
import { DurableNearbyActions } from '../../../src/web/services/durable-nearby-actions';
import type { Talk } from '../../../src/shared/types';
import type { CoreRequester } from '../../../src/web/services/node-core-link';

function loseNextSuccessReceipt(core: CoreRequester): CoreRequester {
  let loseReceipt = true;
  return (async (value: any) => {
    if (value.name === 'domain.ack' && value.receipt.outcome === 'succeeded' && loseReceipt) {
      loseReceipt = false;
      throw new Error('injected lost receipt');
    }
    return core(value);
  }) as CoreRequester;
}

/** A simulated accepting endpoint and a lost success receipt, against the supplied real host. */
export async function expectMailboxRecoveryAfterLostReceipt(core: CoreRequester): Promise<void> {
  let posts = 0;
  const accepted = new Set<string>();
  const requester = loseNextSuccessReceipt(core);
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

/** The host retries a simulated Talk offer and Nearby action if their receipts were lost. */
export async function expectTalkAndNearbyRecoveryAfterLostReceipt(core: CoreRequester): Promise<void> {
  let offers = 0;
  const loseTalkReceipt = loseNextSuccessReceipt(core);
  const talk = new DurableTalkDelivery({
    core: () => loseTalkReceipt,
    deliver: async () => { offers += 1; return true; },
    consumerId: 'talk-receipt-test',
  });
  const input: TalkDeliveryInput = {
    talkId: 'receipt-test-talk',
    talk: { id: 'receipt-test-talk', title: 'Synthetic', type: 'survey', questions: [] } as unknown as Talk,
    receivers: [{ userId: 'synthetic-peer', stageName: 'Synthetic' }],
  };
  await expect(talk.deliver(input)).rejects.toThrow('injected lost receipt');
  await expect(talk.deliver(input)).resolves.toBe(true);
  expect(offers).toBe(2);
  expect(await core({ name: 'domain.pending', consumerId: 'talk-receipt-audit', kinds: ['mesh.deliver'] })).toEqual([]);

  const actions: string[] = [];
  const loseNearbyReceipt = loseNextSuccessReceipt(core);
  const nearby = new DurableNearbyActions({
    core: () => loseNearbyReceipt,
    resume: async (action, identity) => { actions.push(`${action}:${identity}`); },
    consumerId: 'nearby-receipt-test', now: () => 100,
  });
  await expect(nearby.apply('refresh', 'synthetic-user', () => { actions.push('refresh:synthetic-user'); }))
    .rejects.toThrow('injected lost receipt');
  await expect(nearby.drain()).resolves.toBe(1);
  expect(actions).toEqual(['refresh:synthetic-user', 'refresh:synthetic-user']);
  expect(await core({ name: 'domain.pending', consumerId: 'nearby-receipt-audit', kinds: ['nearby.apply'] })).toEqual([]);
}
