import {
  DOMAIN_COMMANDS_PATH,
  DOMAIN_INTENTS_PATH,
  DomainCommandKernel,
  type DomainCommand,
} from '../../core/domain-command-kernel';
import { memoryGraphStore, type GraphStore } from '../../core/graph-store';
import { createCoreHandler } from '../../core/core-handler';

const command = (overrides: Partial<DomainCommand> = {}): DomainCommand => ({
  version: 1,
  commandId: 'cmd-1',
  aggregateId: 'talk:t1',
  kind: 'stage-effects',
  intents: [
    { kind: 'mailbox.deliver', recipientId: 'p1', envelope: { ciphertext: 'secret' } },
    { kind: 'nearby.apply', action: 'refresh' },
  ],
  result: { accepted: true },
  ...overrides,
});

describe('DomainCommandKernel', () => {
  it('stages intents once and replays the durable result for the same command', async () => {
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => 1_000);
    await expect(kernel.execute(command())).resolves.toEqual({
      commandId: 'cmd-1', replayed: false, intentIds: ['cmd-1:0', 'cmd-1:1'], result: { accepted: true },
    });
    await expect(kernel.execute(command())).resolves.toEqual(expect.objectContaining({ replayed: true }));
    await expect(kernel.execute(command({ result: { accepted: false } })))
      .rejects.toThrow('command id reused with different input');
  });

  it('leases each intent to one consumer and recovers it after a crashed consumer expires', async () => {
    let now = 1_000;
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => now);
    await kernel.execute(command({ intents: [command().intents[0]!] }));
    const first = await kernel.pending({ consumerId: 'window-a', leaseMs: 1_000, now });
    expect(first).toEqual([expect.objectContaining({ intentId: 'cmd-1:0', attempts: 1, leaseOwner: 'window-a' })]);
    await expect(kernel.pending({ consumerId: 'window-b', now })).resolves.toEqual([]);

    now = 2_001;
    const recovered = await kernel.pending({ consumerId: 'window-b', leaseMs: 1_000, now });
    expect(recovered).toEqual([expect.objectContaining({ intentId: 'cmd-1:0', attempts: 2, leaseOwner: 'window-b' })]);
    await expect(kernel.ack({ intentId: 'cmd-1:0', consumerId: 'window-a', outcome: 'succeeded' }))
      .rejects.toThrow('not leased by window-a');
    await expect(kernel.ack({ intentId: 'cmd-1:0', consumerId: 'window-b', outcome: 'succeeded' }))
      .resolves.toEqual({ ok: true, commandCompleted: true });
    await expect(kernel.pending({ consumerId: 'window-c', now: 5_000 })).resolves.toEqual([]);
  });

  it('replays committed work after the host object restarts', async () => {
    let now = 1_000;
    const store = memoryGraphStore();
    const staged = command({ intents: [command().intents[0]!] });
    const firstHost = new DomainCommandKernel(store, () => now);
    await firstHost.execute(staged);
    await expect(firstHost.pending({ consumerId: 'window-a', leaseMs: 1_000, now }))
      .resolves.toEqual([expect.objectContaining({ intentId: 'cmd-1:0', leaseOwner: 'window-a' })]);

    now = 2_001;
    const restartedHost = new DomainCommandKernel(store, () => now);
    const [recovered] = await restartedHost.pending({ consumerId: 'window-b', leaseMs: 1_000, now });
    expect(recovered).toEqual(expect.objectContaining({ intentId: 'cmd-1:0', attempts: 2 }));
    await restartedHost.ack({ intentId: recovered!.intentId, consumerId: 'window-b', outcome: 'succeeded' });

    const nextHost = new DomainCommandKernel(store, () => now);
    await expect(nextHost.execute(staged)).resolves.toEqual(expect.objectContaining({ replayed: true }));
    await expect(nextHost.pending({ consumerId: 'window-c', now })).resolves.toEqual([]);
  });

  it('applies retry backoff and completes only after every intent is terminal', async () => {
    let now = 10_000;
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => now);
    await kernel.execute(command());
    const [first, second] = await kernel.pending({ consumerId: 'runner', now });
    await expect(kernel.ack({
      intentId: first!.intentId, consumerId: 'runner', outcome: 'retry', retryAt: 20_000, error: 'offline',
    })).resolves.toEqual({ ok: true, commandCompleted: false });
    await expect(kernel.ack({ intentId: second!.intentId, consumerId: 'runner', outcome: 'abandoned' }))
      .resolves.toEqual({ ok: true, commandCompleted: false });
    await expect(kernel.pending({ consumerId: 'runner', now: 19_999 })).resolves.toEqual([]);
    now = 20_000;
    const [retried] = await kernel.pending({ consumerId: 'runner', now });
    expect(retried).toEqual(expect.objectContaining({ attempts: 2, lastError: 'offline' }));
    await expect(kernel.ack({ intentId: retried!.intentId, consumerId: 'runner', outcome: 'succeeded' }))
      .resolves.toEqual({ ok: true, commandCompleted: true });
  });

  it('never exposes intents whose command record did not commit', async () => {
    const base = memoryGraphStore();
    const failing: GraphStore = {
      ...base,
      put: async (path, value) => {
        if (path.startsWith(`${DOMAIN_COMMANDS_PATH}/`)) throw new Error('disk full');
        await base.put(path, value);
      },
    };
    const kernel = new DomainCommandKernel(failing, () => 1_000);
    await expect(kernel.execute(command())).rejects.toThrow('disk full');
    expect(await base.childKeys(DOMAIN_INTENTS_PATH)).toHaveLength(2);
    await expect(kernel.pending({ consumerId: 'runner', now: 1_000 })).resolves.toEqual([]);
  });

  it('is exposed through the versioned core protocol', async () => {
    const core = createCoreHandler(memoryGraphStore());
    await expect(core({ name: 'core.capabilities' })).resolves.toEqual({
      protocolVersion: 2,
      features: ['live-core-changes', 'domain-command-v1'],
    });
    await expect(core({ name: 'domain.execute', command: command({ intents: [] }) }))
      .resolves.toEqual(expect.objectContaining({ replayed: false, intentIds: [] }));
  });
});
