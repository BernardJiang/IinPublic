import { DurableMailboxTransport } from '../../web/services/durable-mailbox-transport';
import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import type { CoreRequester } from '../../web/services/node-core-link';

describe('DurableMailboxTransport', () => {
  const params = { id: 'env-1', recipientId: 'peer-1', ciphertext: '{"ct":"secret"}', ttlMs: 5_000 };

  it('commits a host intent before posting and acknowledges successful delivery', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = {
      encryptForRecipient: jest.fn(async () => 'ciphertext'),
      postEnvelope: jest.fn(async () => ({ stored: true })),
    };
    const transport = new DurableMailboxTransport({ core: () => core, transport: () => raw, consumerId: 'window-a' });
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true });
    expect(raw.postEnvelope).toHaveBeenCalledWith(params);
    await expect(core({ name: 'domain.pending', consumerId: 'window-b', kinds: ['mailbox.deliver'] }))
      .resolves.toEqual([]);
    // Same deterministic envelope is a replay, not another HTTP post.
    await expect(transport.postEnvelope(params)).resolves.toEqual({ stored: true });
    expect(raw.postEnvelope).toHaveBeenCalledTimes(1);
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
  it('counts an envelope already journaled from another encryption as stored, without posting it again', async () => {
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
      .resolves.toEqual({ stored: true });
    expect(raw.postEnvelope).toHaveBeenCalledTimes(1);
  });
});
