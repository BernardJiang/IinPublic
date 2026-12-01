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

/** Keep the adapters across a page/host replacement, injecting transient capability failures. */
export function capabilityRecoveryJourney(initialHost: CoreRequester) {
  let host = initialHost;
  let failProbe = false;
  let probes = 0;
  let commits = 0;
  let effects = 0;
  const requester = (async (request: any) => {
    if (request.name === 'core.capabilities') {
      probes += 1;
      if (failProbe) { failProbe = false; throw new Error('injected transient probe failure'); }
    }
    if (request.name === 'domain.execute') commits += 1;
    return host(request);
  }) as CoreRequester;
  const mailbox = new DurableMailboxTransport({
    core: () => requester,
    transport: () => ({
      encryptForRecipient: async () => 'synthetic',
      postEnvelope: async () => { effects += 1; return { stored: true }; },
    }),
  });
  const talk = new DurableTalkDelivery({ core: () => requester, deliver: async () => { effects += 1; return true; } });
  const nearby = new DurableNearbyActions({ core: () => requester, resume: async () => { effects += 1; } });
  const send = (phase: string) => [
    () => mailbox.postEnvelope({ id: `probe-${phase}`, recipientId: 'synthetic-peer', ciphertext: 'synthetic' }),
    () => talk.deliver({
      talkId: `probe-${phase}`,
      talk: { id: `probe-${phase}`, title: 'Synthetic', type: 'survey', questions: [] } as unknown as Talk,
      receivers: [{ userId: 'synthetic-peer', stageName: 'Synthetic' }],
    }),
    () => nearby.apply('refresh', 'synthetic-user', () => { effects += 1; }),
  ];
  return {
    async beforeReplacement(): Promise<void> {
      for (const run of send('before')) {
        failProbe = true;
        const priorEffects = effects;
        await expect(run()).rejects.toThrow('injected transient probe failure');
        expect(effects).toBe(priorEffects);
        await run();
      }
      expect(commits).toBe(3);
      expect(effects).toBe(3);
    },
    async afterReplacement(replacement: CoreRequester): Promise<void> {
      host = replacement;
      mailbox.resetCapability(); talk.resetCapability(); nearby.resetCapability();
      const priorProbes = probes;
      const priorCommits = commits;
      for (const run of send('after')) await run();
      expect(probes - priorProbes).toBe(3);
      expect(commits - priorCommits).toBe(3);
      expect(effects).toBe(6);
    },
  };
}
