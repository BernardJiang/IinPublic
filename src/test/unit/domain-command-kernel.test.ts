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

  it('serializes a late receipt with lease reclamation', async () => {
    let now = 1_000;
    const base = memoryGraphStore();
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const writing = new Promise<void>((resolve) => { entered = resolve; });
    const store: GraphStore = { ...base, put: async (path, value) => {
      if (value && path.startsWith(`${DOMAIN_INTENTS_PATH}/`) && JSON.parse(String(value.json)).state === 'succeeded') {
        entered();
        await blocked;
      }
      await base.put(path, value);
    } };
    const kernel = new DomainCommandKernel(store, () => now);
    await kernel.execute(command({ intents: [command().intents[0]!] }));
    await kernel.pending({ consumerId: 'a', leaseMs: 1_000, now });
    const receipt = kernel.ack({ intentId: 'cmd-1:0', consumerId: 'a', outcome: 'succeeded' });
    await writing;
    now = 2_001;
    const reclaimed = kernel.pending({ consumerId: 'b', now });
    const early = await Promise.race([reclaimed.then(() => 'claimed'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 20))]);
    release();
    expect(early).toBe('waiting');
    await receipt;
    await expect(reclaimed).resolves.toEqual([]);
  });

  it('does not block receipts for unrelated commands behind a slow receipt', async () => {
    const base = memoryGraphStore();
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const writing = new Promise<void>((resolve) => { entered = resolve; });
    const store: GraphStore = { ...base, put: async (path, value) => {
      if (path.endsWith(encodeURIComponent('cmd-1:0')) && value && JSON.parse(String(value.json)).state === 'succeeded') {
        entered();
        await blocked;
      }
      await base.put(path, value);
    } };
    const kernel = new DomainCommandKernel(store, () => 1_000);
    await kernel.execute(command({ intents: [command().intents[0]!] }));
    await kernel.execute(command({ commandId: 'cmd-2', intents: [command().intents[0]!] }));
    await kernel.pending({ consumerId: 'a', now: 1_000 });
    const slow = kernel.ack({ intentId: 'cmd-1:0', consumerId: 'a', outcome: 'succeeded' });
    await writing;
    const fast = kernel.ack({ intentId: 'cmd-2:0', consumerId: 'a', outcome: 'succeeded' });
    const result = await Promise.race([fast.then(() => 'done'), new Promise((resolve) => setTimeout(() => resolve('blocked'), 50))]);
    release();
    expect(result).toBe('done');
    await slow;
    await fast;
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
      features: ['live-core-changes', 'domain-command-v1', 'domain-diagnostics-v1'],
    });
    await expect(core({ name: 'domain.execute', command: command({ intents: [] }) }))
      .resolves.toEqual(expect.objectContaining({ replayed: false, intentIds: [] }));
  });

  it('reports bounded aggregate diagnostics without returning payloads, errors or owner identities', async () => {
    let now = 1_000;
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => now);
    await kernel.execute(command());
    const [first] = await kernel.pending({ consumerId: 'private-owner', limit: 1, now });
    await kernel.ack({ intentId: first!.intentId, consumerId: 'private-owner', outcome: 'retry', error: 'network secret peer-1' });
    await kernel.pending({ consumerId: 'private-owner', limit: 1, now });
    now = 2_000;
    const report = await kernel.diagnostics();
    expect(report).toEqual(expect.objectContaining({
      scanned: 2, activeLeases: 1, distinctLeaseOwners: 1, maxAttempts: 2,
      oldestPendingAgeMs: 1_000, unknownPendingAgeCount: 0, oldestPendingSinceUpdateMs: 1_000,
      errors: { timeout: 0, network: 1, other: 0 },
    }));
    expect(JSON.stringify(report)).not.toMatch(/secret|peer-1|private-owner/);
    expect((await kernel.diagnostics(1)).truncated).toBe(true);
  });

  it('reports legacy intent creation time as unknown', async () => {
    const store = memoryGraphStore();
    const kernel = new DomainCommandKernel(store, () => 1_000);
    await kernel.execute(command({ intents: [command().intents[0]!] }));
    const path = `${DOMAIN_INTENTS_PATH}/${encodeURIComponent('cmd-1:0')}`;
    const node = await store.get(path);
    const old = JSON.parse(String(node?.json));
    delete old.createdAt;
    await store.put(path, { json: JSON.stringify(old) });
    expect(await kernel.diagnostics()).toEqual(expect.objectContaining({
      oldestPendingAgeMs: null, unknownPendingAgeCount: 1,
    }));
  });
});
