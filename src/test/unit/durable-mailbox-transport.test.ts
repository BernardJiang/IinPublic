import { DurableMailboxTransport } from '../../web/services/durable-mailbox-transport';
import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import type { CoreRequester } from '../../web/services/node-core-link';
import { MailboxDeliveryService } from '../../core/mailbox-delivery';

describe('DurableMailboxTransport', () => {
  const params = { id: 'env-1', recipientId: 'peer-1', ciphertext: '{"ct":"secret"}', ttlMs: 5_000 };

  it('does not bypass the journal after a transient probe failure or host replacement', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const modern = jest.fn((request) => handle(request)) as unknown as CoreRequester;
    const old = jest.fn().mockRejectedValue(new Error('Unknown core request: core.capabilities')) as unknown as CoreRequester;
    let current = old;
    const raw = { encryptForRecipient: jest.fn(), postEnvelope: jest.fn(async () => ({ stored: true })) };
    const transport = new DurableMailboxTransport({ core: () => current, transport: () => raw });
    await transport.postEnvelope(params);
    current = modern;
    await transport.postEnvelope({ ...params, id: 'env-2' });
    expect(modern).toHaveBeenCalledWith(expect.objectContaining({ name: 'domain.execute' }));

    const flaky = jest.fn().mockRejectedValueOnce(new Error('bridge closed')).mockImplementation((request) => handle(request)) as unknown as CoreRequester;
    current = flaky;
    await expect(transport.postEnvelope({ ...params, id: 'env-3' })).rejects.toThrow('bridge closed');
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
    await transport.postEnvelope({ ...params, id: 'env-3' });
    expect(flaky).toHaveBeenCalledWith(expect.objectContaining({ name: 'domain.execute' }));
  });

  it('posts at once, while the journal entry is still being written, and says "stored" only after it', async () => {
    // In a browser the entry takes about 3 s, and the message waited for it (2026-12-25).
    const handle = createCoreHandler(memoryGraphStore());
    let write: () => void = () => undefined;
    const slowDisk = new Promise<void>((resolve) => { write = resolve; });
    const requests: string[] = [];
    const core: CoreRequester = async (request) => {
      requests.push(request.name);
      if (request.name === 'domain.execute') await slowDisk;
      return handle(request);
    };
    const raw = { encryptForRecipient: jest.fn(), postEnvelope: jest.fn(async () => ({ stored: true })) };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    let settled = false;
    const sending = transport.postEnvelope(params).finally(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(raw.postEnvelope).toHaveBeenCalledTimes(1);
    expect(requests).toContain('domain.execute'); // begun no later than the post
    expect(settled).toBe(false);
    write();
    await expect(sending).resolves.toEqual({ stored: true, observation: { state: 'unknown' } });
    // Claimed as it was written: no second step, and nothing left for another window.
    expect(requests).not.toContain('domain.pending');
    const report = await core({ name: 'domain.diagnostics' });
    expect(report.states).toEqual(expect.objectContaining({ succeeded: 1 }));
  });

  it('leaves no journal entry for a message its sender keeps itself (`journal: false`)', async () => {
    // Each try of the DM outbox is encrypted anew: a phone hours without a network made one a minute.
    const handle = createCoreHandler(memoryGraphStore());
    const core = jest.fn((request) => handle(request)) as unknown as CoreRequester;
    const raw = { encryptForRecipient: jest.fn(async () => '{"ct":"again"}'), postEnvelope: jest.fn(async () => ({ stored: false, error: 'offline' })) };
    const durable = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    const service = new MailboxDeliveryService({ senderKey: () => 'key', resolveRecipientEpub: async () => 'epub', transport: () => durable });
    const result = await service.deliver({ envelopeId: 'env-dm', recipientId: 'peer-1', payload: {}, maxAttempts: 2, journal: false });
    expect(result.stored).toBe(false);
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
    expect(raw.postEnvelope).toHaveBeenCalledWith({ id: 'env-dm', recipientId: 'peer-1', ciphertext: '{"ct":"again"}' });
    expect(core).not.toHaveBeenCalled();
  });

  it('a post that failed while the entry was written stays in the journal', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = { encryptForRecipient: jest.fn(), postEnvelope: jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ stored: true }) };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: false, error: 'offline' });
    // The next start of the app finds it.
    const later = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await expect(later.drain()).resolves.toBe(1);
    expect(raw.postEnvelope).toHaveBeenLastCalledWith(params);
  });

  it('counts as stored what the hub took, also when the journal could not be written', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = async (request) => {
      if (request.name === 'domain.execute') throw new Error('storage did not acknowledge write');
      return handle(request);
    };
    const raw = { encryptForRecipient: jest.fn(), postEnvelope: jest.fn().mockResolvedValueOnce({ stored: true }).mockResolvedValue({ stored: false, error: 'offline' }) };
    const onError = jest.fn();
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw, onError });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true, observation: { state: 'unknown' } });
    expect(onError).toHaveBeenCalledTimes(1);
    // Neither journaled nor taken by the hub: the caller must hear of it, and may try again.
    await expect(transport.postEnvelope({ ...params, id: 'env-2' })).rejects.toThrow('storage did not acknowledge write');
  });

  it('acknowledges successful delivery, and does not post the same envelope twice', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = {
      encryptForRecipient: jest.fn(async () => 'ciphertext'),
      postEnvelope: jest.fn(async () => ({ stored: true })),
    };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw, consumerId: 'window-a' });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true, observation: { state: 'unknown' } });
    expect(raw.postEnvelope).toHaveBeenCalledWith(params);
    await expect(core({ name: 'domain.pending', consumerId: 'window-b', kinds: ['mailbox.deliver'] }))
      .resolves.toEqual([]);
    // Same deterministic envelope is a replay, not another HTTP post.
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true, observation: { state: 'journaled' } });
    expect(raw.postEnvelope).toHaveBeenCalledTimes(1);
  });

  it('accepts a new ciphertext for the same logical envelope without a command collision', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = { encryptForRecipient: jest.fn(), postEnvelope: jest.fn(async () => ({ stored: true })) };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    await transport.postEnvelope(params);
    await expect(transport.postEnvelope({ ...params, ciphertext: 'new-encryption' }))
      .resolves.toEqual({ stored: true, observation: { state: 'unknown' } });
    await transport.postEnvelope(params);
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
  });

  it('retries safely if remote acceptance succeeds but the success receipt is lost', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    let failReceipt = true;
    const core: CoreRequester = async (request) => {
      if (request.name === 'domain.ack' && request.receipt.outcome === 'succeeded' && failReceipt) {
        failReceipt = false;
        throw new Error('connection lost before receipt');
      }
      return handle(request);
    };
    const stored = new Set<string>();
    const raw = {
      encryptForRecipient: jest.fn(),
      postEnvelope: jest.fn(async (envelope: { id: string }) => { stored.add(envelope.id); return { stored: true }; }),
    };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: false, error: 'connection lost before receipt' });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true, observation: { state: 'unknown' } });
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
    expect(stored.size).toBe(1);
  });

  it('preserves the transport\'s evidence instead of upgrading it to mailbox storage', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = {
      encryptForRecipient: jest.fn(),
      postEnvelope: jest.fn()
        .mockResolvedValueOnce({ stored: true, observation: { state: 'journaled' } })
        .mockResolvedValueOnce({ stored: true, observation: { state: 'mailbox-stored' } }),
    };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true, observation: { state: 'journaled' } });
    await expect(transport.postEnvelope({ ...params, id: 'second' })).resolves.toEqual({
      stored: true, observation: { state: 'mailbox-stored' },
    });
  });

  it('does not let a late receipt acknowledge a newer lease from the same adapter', async () => {
    let now = 1_000;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const handle = createCoreHandler(memoryGraphStore());
      const core: CoreRequester = (request) => handle(request);
      const completions: Array<(result: { stored: boolean }) => void> = [];
      const started: Array<() => void> = [];
      const waitForStart = () => new Promise<void>((resolve) => { started.push(resolve); });
      const raw = {
        encryptForRecipient: jest.fn(),
        postEnvelope: jest.fn(() => new Promise<{ stored: boolean }>((resolve) => {
          completions.push(resolve);
          started.shift()?.();
        })),
      };
      const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw, consumerId: 'same-page' });
      const firstStarted = waitForStart();
      const first = transport.postEnvelope(params).catch((error: unknown) => error);
      await firstStarted;
      await new Promise((resolve) => setImmediate(resolve)); // the journal entry, written meanwhile
      now += 60_001;
      const secondStarted = waitForStart();
      const second = transport.drain();
      await secondStarted;
      completions[0]!({ stored: true });
      expect(await first).toEqual(expect.objectContaining({ message: expect.stringContaining('not leased') }));
      // The second lease is still active; the old receipt did not complete it.
      await expect(core({ name: 'domain.pending', consumerId: 'auditor', kinds: ['mailbox.deliver'] })).resolves.toEqual([]);
      completions[1]!({ stored: true });
      await expect(second).resolves.toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('continues other claimed envelopes when a receipt cannot reach the core', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => {
      if (request.name === 'domain.ack' && request.receipt.intentId === 'a:0') {
        return Promise.reject(new Error('receipt unavailable'));
      }
      return handle(request);
    };
    for (const id of ['a', 'b']) {
      await core({ name: 'domain.execute', command: {
        version: 1, commandId: id, aggregateId: `mailbox:${id}`, kind: 'stage-effects',
        intents: [{ kind: 'mailbox.deliver', recipientId: id, envelope: { ...params, id, recipientId: id } }],
      } });
    }
    const raw = { encryptForRecipient: jest.fn(), postEnvelope: jest.fn(async () => ({ stored: true })) };
    const runtime = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    await expect(runtime.drain()).resolves.toBe(1);
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
    const report = await core({ name: 'domain.diagnostics' });
    expect(report.states).toEqual(expect.objectContaining({ 'in-flight': 1, succeeded: 1 }));
  });

  it('requeues a rejected post and can resume it later', async () => {
    let now = 1_000;
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = {
      encryptForRecipient: jest.fn(async () => 'ciphertext'),
      postEnvelope: jest.fn()
        .mockResolvedValueOnce({ stored: false, error: 'offline' })
        .mockResolvedValueOnce({ stored: true }),
    };
    const transport = new DurableMailboxTransport({
      core: () => core, transport: () => raw, consumerId: 'window-a', now: () => now,
    });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: false, error: 'offline' });
    now += 1;
    await expect(transport.drain()).resolves.toBe(1);
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
  });

  it('retries a journaled envelope using the same ciphertext after a rejected post', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = {
      encryptForRecipient: jest.fn().mockResolvedValueOnce('ciphertext-1').mockResolvedValue('ciphertext-2'),
      postEnvelope: jest.fn().mockResolvedValueOnce({ stored: false, error: 'offline' }).mockResolvedValue({ stored: true }),
    };
    const durable = new DurableMailboxTransport({ core: () => core, transport: () => raw });
    const service = new MailboxDeliveryService({
      senderKey: () => 'sender-key', resolveRecipientEpub: async () => 'recipient-key', transport: () => durable,
    });
    const result = await service.deliver({
      envelopeId: 'env-retry', recipientId: 'peer-1', payload: { message: 'hello' }, maxAttempts: 2,
    });
    expect(result).toEqual(expect.objectContaining({ stored: true, attempts: 2 }));
    expect(raw.encryptForRecipient).toHaveBeenCalledTimes(1);
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
  });

  it('uses the legacy page transport when the host lacks the capability', async () => {
    const raw = {
      encryptForRecipient: jest.fn(async () => 'ciphertext'),
      postEnvelope: jest.fn(async () => ({ stored: true })),
    };
    const oldCore = jest.fn(async () => { throw new Error('unknown request'); }) as unknown as CoreRequester;
    const transport = new DurableMailboxTransport({ core: () => oldCore, transport: () => raw, consumerId: 'window-a' });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true });
    expect(raw.postEnvelope).toHaveBeenCalledWith(params);
  });

  it('drains an envelope staged by an earlier page lifetime', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    await core({
      name: 'domain.execute',
      command: {
        version: 1,
        commandId: 'mailbox:env-old:peer-1',
        aggregateId: 'mailbox:peer-1',
        kind: 'stage-effects',
        intents: [{ kind: 'mailbox.deliver', recipientId: 'peer-1', envelope: { ...params, id: 'env-old' } }],
      },
    });
    const raw = {
      encryptForRecipient: jest.fn(async () => 'ciphertext'),
      postEnvelope: jest.fn(async () => ({ stored: true })),
    };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw, consumerId: 'new-window' });
    await expect(transport.drain()).resolves.toBe(1);
    expect(raw.postEnvelope).toHaveBeenCalledWith({ ...params, id: 'env-old' });
  });

  // native-app/45 (2026-12-01): the DM outbox resent a message whose first copy was already
  // journaled before the app was killed; the new copy's ciphertext differs.
  it('journals a newly encrypted copy of the same envelope without a command collision', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = {
      encryptForRecipient: jest.fn(async () => 'ciphertext'),
      postEnvelope: jest.fn()
        .mockResolvedValueOnce({ stored: false, error: 'offline' })
        .mockResolvedValue({ stored: true }),
    };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw, consumerId: 'window-a' });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: false, error: 'offline' });
    await expect(transport.postEnvelope({ ...params, ciphertext: '{"ct":"same message, new encryption"}' }))
      .resolves.toEqual({ stored: true, observation: { state: 'unknown' } });
    expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
  });
});
