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
  // test:all 2026-12-14: commands queued on one aggregate (two writes each, ~2 s apiece on a phone
  // node) outlasted the erase's wait, and every phone-path reset after a Nearby action failed.
  it('close() refuses queued commands, lets the running one finish, and reopen() accepts work again', async () => {
    const base = memoryGraphStore();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let first = true;
    const store: GraphStore = {
      ...base,
      put: async (path, value) => {
        if (first) { first = false; await gate; }
        return base.put(path, value);
      },
    };
    const kernel = new DomainCommandKernel(store, () => 1_000);
    const running = kernel.execute(command({ commandId: 'run-1', aggregateId: 'nearby-runtime' }));
    const queued = kernel.execute(command({ commandId: 'queued-1', aggregateId: 'nearby-runtime' }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    kernel.close();
    release();
    await expect(running).resolves.toEqual(expect.objectContaining({ commandId: 'run-1' }));
    await expect(queued).rejects.toThrow('device erase in progress');
    await expect(kernel.execute(command({ commandId: 'late-1' }))).rejects.toThrow('device erase in progress');
    kernel.reopen();
    await expect(kernel.execute(command({ commandId: 'after-1' }))).resolves.toEqual(expect.objectContaining({ replayed: false }));
  });

  it('stages intents once and replays the durable result for the same command', async () => {
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => 1_000);
    await expect(kernel.execute(command())).resolves.toEqual({
      commandId: 'cmd-1', replayed: false, intentIds: ['cmd-1:0', 'cmd-1:1'], result: { accepted: true },
    });
    await expect(kernel.execute(command())).resolves.toEqual(expect.objectContaining({ replayed: true }));
    await expect(kernel.execute(command({ result: { accepted: false } })))
      .rejects.toThrow('command id reused with different input');
  });

  it('recovers the JSON-persisted intent when a structured-clone caller supplies Dates', async () => {
    const store = memoryGraphStore();
    const createdAt = new Date('2026-12-01T12:00:00Z');
    const request = command({ intents: [{ kind: 'mesh.deliver', recipientIds: ['peer'], frame: { createdAt } }] });
    const first = new DomainCommandKernel(store, () => 1_000);
    await first.execute(request);
    const restarted = new DomainCommandKernel(store, () => 2_000);
    await expect(restarted.execute(request)).resolves.toEqual(expect.objectContaining({ replayed: true }));
    const claimed = await restarted.pending({ consumerId: 'replacement' });
    expect(claimed).toEqual([expect.objectContaining({ frame: { createdAt: createdAt.toISOString() } })]);
    await expect(restarted.ack({ intentId: claimed[0]!.intentId, consumerId: 'replacement', outcome: 'succeeded' }))
      .resolves.toEqual({ ok: true, commandCompleted: true });
  });

  it('overlaps distinct ID reads without letting a failed lookup release the aggregate early', async () => {
    const base = memoryGraphStore();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const reads: string[] = [];
    const writes: string[] = [];
    const kernel = new DomainCommandKernel({
      ...base,
      get: async (path) => {
        const id = path.split('/').pop()!;
        reads.push(id);
        if (id === 'first') await blocked;
        if (id === 'second') throw new Error('storage unavailable');
        return base.get(path);
      },
      put: async (path, value) => {
        if (path.startsWith(`${DOMAIN_COMMANDS_PATH}/`)) writes.push(path.split('/').pop()!);
        await base.put(path, value);
      },
    });
    const submit = (commandId: string) => kernel.execute(command({ commandId, intents: [] }));
    const first = submit('first');
    const second = expect(submit('second')).rejects.toThrow('storage unavailable');
    const third = submit('third');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reads).toEqual(['first', 'second', 'third']);
    expect(writes).toEqual([]);
    release();
    await Promise.all([first, second, third]);
    expect(writes).toEqual(['first', 'third']);
  });

  it('rejects concurrent reuse of a command ID across different aggregates', async () => {
    const base = memoryGraphStore();
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const writing = new Promise<void>((resolve) => { entered = resolve; });
    let blockFirst = true;
    const store: GraphStore = { ...base, put: async (path, value) => {
      if (blockFirst && path.startsWith(`${DOMAIN_INTENTS_PATH}/`)) {
        blockFirst = false;
        entered();
        await blocked;
      }
      await base.put(path, value);
    } };
    const kernel = new DomainCommandKernel(store, () => 1_000);
    const first = kernel.execute(command({ aggregateId: 'first', intents: [command().intents[0]!] }));
    await writing;
    const second = kernel.execute(command({ aggregateId: 'second', intents: [command().intents[0]!] }));
    const secondResult = second.then(() => 'accepted', (error: Error) => error.message);
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    await first;
    expect(await secondResult).toContain('command id reused with different input');
  });

  it('accepts a command whose ID and aggregate ID are identical', async () => {
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => 1_000);
    await expect(kernel.execute(command({ commandId: 'same', aggregateId: 'same', intents: [] })))
      .resolves.toEqual(expect.objectContaining({ replayed: false }));
  });

  it('atomically reserves new work and lets another consumer reclaim it after expiry', async () => {
    let now = 1_000;
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => now);
    await kernel.execute(command({ intents: [command().intents[0]!] }), { consumerId: 'sender', leaseMs: 1000 });
    await expect(kernel.pending({ consumerId: 'other', now })).resolves.toEqual([]);
    now = 2_000;
    await expect(kernel.pending({ consumerId: 'other', now })).resolves.toEqual([
      expect.objectContaining({ intentId: 'cmd-1:0', attempts: 2, leaseOwner: 'other' }),
    ]);
  });

  it('filters new recovery work without leasing legacy commands', async () => {
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => 1_000);
    await kernel.execute(command({ commandId: 'legacy', intents: [command().intents[0]!] }));
    await kernel.execute(command({ commandId: 'new:v3', intents: [command().intents[0]!] }));
    const onlyNew = await kernel.pending({ consumerId: 'new-client', commandPrefix: 'new:', now: 1_000 });
    expect(onlyNew.map((intent) => intent.commandId)).toEqual(['new:v3']);
    const legacy = await kernel.pending({ consumerId: 'old-client', now: 1_000 });
    expect(legacy.map((intent) => intent.commandId)).toEqual(['legacy']);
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

  it.each(['receipt', 'command'])('repairs an interrupted command completion on a repeated %s after restart', async (retry) => {
    const base = memoryGraphStore();
    const store: GraphStore = {
      ...base,
      put: async (path, value) => {
        if (path.startsWith(`${DOMAIN_COMMANDS_PATH}/`) && value && JSON.parse(String(value.json)).state === 'completed') {
          throw new Error('completion write interrupted');
        }
        await base.put(path, value);
      },
    };
    const kernel = new DomainCommandKernel(store, () => 1_000);
    const request = command({ intents: [command().intents[0]!] });
    await kernel.execute(request);
    const [intent] = await kernel.pending({ consumerId: 'runner' });
    const receipt = { intentId: intent!.intentId, consumerId: 'runner', outcome: 'succeeded' as const };
    await expect(kernel.ack(receipt)).rejects.toThrow('completion write interrupted');

    const restarted = new DomainCommandKernel(base, () => 2_000);
    expect(await restarted.pending({ consumerId: 'replacement' })).toEqual([]);
    if (retry === 'receipt') await expect(restarted.ack(receipt)).resolves.toEqual({ ok: true, commandCompleted: true });
    else await expect(restarted.execute(request)).resolves.toEqual(expect.objectContaining({ replayed: true }));
    const record = await base.get(`${DOMAIN_COMMANDS_PATH}/cmd-1`);
    expect(JSON.parse(String(record?.json)).state).toBe('completed');
  });

  it('rejects a receipt for an intent whose command never committed', async () => {
    const base = memoryGraphStore();
    const kernel = new DomainCommandKernel({
      ...base,
      put: async (path, value) => {
        if (path.startsWith(`${DOMAIN_COMMANDS_PATH}/`)) throw new Error('command write interrupted');
        await base.put(path, value);
      },
    }, () => 1_000);
    await expect(kernel.execute(command(), { consumerId: 'runner', leaseMs: 60_000 })).rejects.toThrow('command write interrupted');
    await expect(new DomainCommandKernel(base).ack({
      intentId: 'cmd-1:0', consumerId: 'runner', outcome: 'succeeded',
    })).rejects.toThrow('does not match its committed command');
  });

  it('does not use an overwritten terminal intent to complete a command', async () => {
    const store = memoryGraphStore();
    const kernel = new DomainCommandKernel(store, () => 1_000);
    await kernel.execute(command());
    await kernel.pending({ consumerId: 'runner' });
    await kernel.ack({ intentId: 'cmd-1:1', consumerId: 'runner', outcome: 'succeeded' });
    const path = `${DOMAIN_INTENTS_PATH}/${encodeURIComponent('cmd-1:1')}`;
    const intent = JSON.parse(String((await store.get(path))?.json));
    await store.put(path, { json: JSON.stringify({ ...intent, action: 'stop' }) });
    await expect(kernel.ack({ intentId: 'cmd-1:0', consumerId: 'runner', outcome: 'succeeded' }))
      .resolves.toEqual({ ok: true, commandCompleted: false });
    await expect(kernel.ack({ intentId: 'cmd-1:1', consumerId: 'runner', outcome: 'succeeded' }))
      .rejects.toThrow('does not match its committed command');
    const record = await store.get(`${DOMAIN_COMMANDS_PATH}/cmd-1`);
    expect(JSON.parse(String(record?.json)).state).toBe('ready');
  });

  it('gives later ready intents a turn when early work is repeatedly retried', async () => {
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => 1_000);
    for (const id of ['a', 'b', 'c']) {
      await kernel.execute(command({ commandId: id, aggregateId: id, intents: [command().intents[0]!] }));
    }
    const [first] = await kernel.pending({ consumerId: 'runner', limit: 1, now: 1_000 });
    expect(first?.commandId).toBe('a');
    await kernel.ack({ intentId: first!.intentId, consumerId: 'runner', outcome: 'retry', retryAt: 1_000 });
    const [second] = await kernel.pending({ consumerId: 'runner', limit: 1, now: 1_000 });
    expect(second?.commandId).toBe('b');
    await kernel.ack({ intentId: second!.intentId, consumerId: 'runner', outcome: 'succeeded' });
    const [third] = await kernel.pending({ consumerId: 'runner', limit: 1, now: 1_000 });
    expect(third?.commandId).toBe('c');
  });

  it('keeps independent rotation for different adapter kinds and targeted claims', async () => {
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => 1_000);
    for (const id of ['a', 'b']) {
      await kernel.execute(command({ commandId: id, aggregateId: id, intents: [command().intents[0]!] }));
    }
    await kernel.execute(command({ commandId: 'z', aggregateId: 'z', intents: [{ kind: 'nearby.apply', action: 'refresh' }] }));
    const [first] = await kernel.pending({ consumerId: 'mailbox', kinds: ['mailbox.deliver'], limit: 1, now: 1_000 });
    await kernel.ack({ intentId: first!.intentId, consumerId: 'mailbox', outcome: 'retry', retryAt: 1_000 });
    await kernel.pending({ consumerId: 'nearby', kinds: ['nearby.apply'], limit: 1, now: 1_000 });
    await kernel.pending({ consumerId: 'target', intentId: 'not-present:0', now: 1_000 });
    const [next] = await kernel.pending({ consumerId: 'mailbox', kinds: ['mailbox.deliver'], limit: 1, now: 1_000 });
    expect(next?.commandId).toBe('b');
  });

  it('reaches work beyond a full batch of repeatedly retrying intents', async () => {
    const kernel = new DomainCommandKernel(memoryGraphStore(), () => 1_000);
    for (let index = 0; index < 25; index += 1) {
      const id = `item-${String(index).padStart(2, '0')}`;
      await kernel.execute(command({ commandId: id, aggregateId: id, intents: [command().intents[0]!] }));
    }
    const batch = await kernel.pending({ consumerId: 'first', kinds: ['mailbox.deliver'], limit: 20, now: 1_000 });
    expect(batch).toHaveLength(20);
    for (const intent of batch) {
      await kernel.ack({ intentId: intent.intentId, consumerId: 'first', outcome: 'retry', retryAt: 1_000 });
    }
    const later = await kernel.pending({ consumerId: 'second', kinds: ['mailbox.deliver'], limit: 5, now: 1_000 });
    expect(later.map((intent) => intent.commandId)).toEqual(['item-20', 'item-21', 'item-22', 'item-23', 'item-24']);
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
    expect((await kernel.diagnostics()).invalidRecords).toEqual({ uncommitted: 2, mismatched: 0 });
  });

  it('does not claim leftover intents absent from a later committed command', async () => {
    const base = memoryGraphStore();
    const failing: GraphStore = { ...base, put: async (path, value) => {
      if (path.startsWith(`${DOMAIN_COMMANDS_PATH}/`)) throw new Error('disk full');
      await base.put(path, value);
    } };
    await expect(new DomainCommandKernel(failing, () => 1_000).execute(command())).rejects.toThrow('disk full');
    const restarted = new DomainCommandKernel(base, () => 2_000);
    await restarted.execute(command({ intents: [command().intents[0]!] }));
    const claimed = await restarted.pending({ consumerId: 'runner' });
    expect(claimed.map((intent) => intent.intentId)).toEqual(['cmd-1:0']);
    await expect(restarted.pending({ consumerId: 'other', intentId: 'cmd-1:1' })).resolves.toEqual([]);
    expect((await restarted.diagnostics()).invalidRecords).toEqual({ uncommitted: 0, mismatched: 1 });
  });

  it('does not claim an intent whose stored payload differs from the committed command', async () => {
    const store = memoryGraphStore();
    const kernel = new DomainCommandKernel(store, () => 1_000);
    await kernel.execute(command({ intents: [command().intents[0]!] }));
    const path = `${DOMAIN_INTENTS_PATH}/${encodeURIComponent('cmd-1:0')}`;
    const intent = JSON.parse(String((await store.get(path))?.json));
    intent.envelope = { ciphertext: 'stale' };
    await store.put(path, { json: JSON.stringify(intent) });
    await expect(kernel.pending({ consumerId: 'runner' })).resolves.toEqual([]);
    const report = await kernel.diagnostics();
    expect(report.invalidRecords).toEqual({ uncommitted: 0, mismatched: 1 });
    expect(JSON.stringify(report)).not.toContain('stale');
  });

  it('waits for all failed-command writes to settle before accepting a retry', async () => {
    const base = memoryGraphStore();
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let failing = true;
    const store: GraphStore = { ...base, put: async (path, value) => {
      if (failing && path === `${DOMAIN_INTENTS_PATH}/${encodeURIComponent('cmd-1:0')}`) {
        entered();
        await blocked;
      } else if (failing && path === `${DOMAIN_INTENTS_PATH}/${encodeURIComponent('cmd-1:1')}`) {
        throw new Error('disk full');
      }
      await base.put(path, value);
    } };
    const kernel = new DomainCommandKernel(store, () => 1_000);
    const first = kernel.execute(command()).then(() => 'ok', () => 'failed');
    await started;
    let finished = false;
    void first.then(() => { finished = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const finishedBeforeRelease = finished;
    failing = false;
    const retry = kernel.execute(command({ intents: [{ kind: 'mailbox.deliver', recipientId: 'p1', envelope: { ciphertext: 'new' } }] }));
    release();
    expect(await first).toBe('failed');
    expect(finishedBeforeRelease).toBe(false);
    await retry;
    const [intent] = await kernel.pending({ consumerId: 'runner' });
    expect(intent).toEqual(expect.objectContaining({ envelope: { ciphertext: 'new' } }));
  });

  it('repairs partial intent writes on retry after the host restarts', async () => {
    const base = memoryGraphStore();
    let failOnce = true;
    const failing: GraphStore = { ...base, put: async (path, value) => {
      if (failOnce && path === `${DOMAIN_INTENTS_PATH}/${encodeURIComponent('cmd-1:1')}`) {
        failOnce = false;
        throw new Error('disk full');
      }
      await base.put(path, value);
    } };
    await expect(new DomainCommandKernel(failing, () => 1_000).execute(command())).rejects.toThrow('disk full');
    await expect(new DomainCommandKernel(base, () => 2_000).pending({ consumerId: 'reader' })).resolves.toEqual([]);
    const restarted = new DomainCommandKernel(base, () => 2_000);
    await expect(restarted.execute(command())).resolves.toEqual(expect.objectContaining({ replayed: false }));
    const intents = await restarted.pending({ consumerId: 'reader' });
    expect(intents.map((intent) => intent.kind).sort()).toEqual(['mailbox.deliver', 'nearby.apply']);
    expect(intents.every((intent) => intent.attempts === 1)).toBe(true);
  });

  it('is exposed through the versioned core protocol', async () => {
    const core = createCoreHandler(memoryGraphStore());
    await expect(core({ name: 'core.capabilities' })).resolves.toEqual({
      protocolVersion: 2,
      features: ['live-core-changes', 'domain-command-v1', 'domain-diagnostics-v1', 'domain-initial-lease-v1'],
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
    await kernel.pending({ consumerId: 'private-owner', intentId: first!.intentId, now });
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

  describe('finished commands (BUG-7)', () => {
    const DAY = 24 * 60 * 60_000;
    const counted = () => {
      const base = memoryGraphStore();
      const count = { reads: 0 };
      const store: GraphStore = { ...base, get: (path) => { count.reads += 1; return base.get(path); } };
      return { store, count };
    };
    const run = async (kernel: DomainCommandKernel, commandId: string, outcome: 'succeeded' | 'abandoned' | 'retry' | null) => {
      const { intentIds } = await kernel.execute(command({ commandId, intents: [{ kind: 'nearby.apply', action: 'refresh' }] }), { consumerId: 'me', leaseMs: 60_000 });
      if (outcome) await kernel.ack({ intentId: intentIds[0]!, consumerId: 'me', outcome });
    };
    const kept = async (store: GraphStore) => [
      (await store.childKeys(DOMAIN_COMMANDS_PATH)).map(decodeURIComponent).sort(), (await store.childKeys(DOMAIN_INTENTS_PATH)).map(decodeURIComponent).sort(),
    ];

    it('are read once at most by the looks for work, also after a restart', async () => {
      const { store, count } = counted();
      const kernel = new DomainCommandKernel(store);
      for (let i = 0; i < 30; i += 1) await run(kernel, `done-${i}`, 'succeeded');
      count.reads = 0;
      await kernel.pending({ consumerId: 'x', kinds: ['nearby.apply'] });
      expect(count.reads).toBe(0);
      const restarted = new DomainCommandKernel(store);
      for (const kind of ['nearby.apply', 'mesh.deliver', 'mailbox.deliver'] as const) await restarted.pending({ consumerId: 'x', kinds: [kind] });
      expect(count.reads).toBe(30);
    });

    it('go after a day, those that still wait stay and are delivered', async () => {
      let at = 1_000;
      const { store } = counted();
      const kernel = new DomainCommandKernel(store, () => at);
      await run(kernel, 'done', 'succeeded');
      await run(kernel, 'given-up', 'abandoned');
      await run(kernel, 'again', 'retry');
      await run(kernel, 'crashed', null);
      at += DAY - 1_000;
      await kernel.pending({ consumerId: 'x', kinds: ['mesh.deliver'] });
      await kernel.removeFinished();
      expect((await kept(store))[0]).toEqual(['again', 'crashed', 'done', 'given-up']);
      at += 2_000;
      for (const host of [kernel, new DomainCommandKernel(store, () => at)]) {
        await host.pending({ consumerId: 'x', kinds: ['mesh.deliver'] });
        await host.removeFinished();
        expect(await kept(store)).toEqual([['again', 'crashed'], ['again:0', 'crashed:0']]);
      }
      expect((await kernel.pending({ consumerId: 'x', kinds: ['nearby.apply'] })).map((intent) => intent.commandId).sort()).toEqual(['again', 'crashed']);
      // The same command later is a new one.
      await run(kernel, 'done', null);
      at += 61_000;
      expect((await kernel.pending({ consumerId: 'y', kinds: ['nearby.apply'] })).map((intent) => intent.commandId)).toContain('done');
    });

    it('stay while another effect of the same command waits', async () => {
      let at = 1_000;
      const { store } = counted();
      const kernel = new DomainCommandKernel(store, () => at);
      await kernel.execute(command(), { consumerId: 'me', leaseMs: 1_000 });
      await kernel.ack({ intentId: 'cmd-1:0', consumerId: 'me', outcome: 'succeeded' });
      at += 2 * DAY;
      await kernel.removeFinished();
      const [open] = await kernel.pending({ consumerId: 'x' });
      expect(open).toMatchObject({ intentId: 'cmd-1:1' });
      await kernel.ack({ intentId: 'cmd-1:1', consumerId: 'x', outcome: 'succeeded' });
      at += 2 * DAY;
      await kernel.removeFinished();
      expect(await kept(store)).toEqual([[], []]);
    });

    it('a crash or a failed write halfway leaves nothing that is done again, and the rest goes later', async () => {
      let at = 1_000;
      const { store: base } = counted();
      let fail = '';
      const store: GraphStore = { ...base, put: async (path, value) => {
        if (fail && value === null && path.startsWith(fail)) throw new Error('storage did not acknowledge write');
        return base.put(path, value);
      } };
      const first = new DomainCommandKernel(store, () => at);
      await run(first, 'done', 'succeeded');
      at += 2 * DAY;
      for (const path of [DOMAIN_COMMANDS_PATH, DOMAIN_INTENTS_PATH]) {
        fail = path;
        await first.removeFinished();
        expect(await new DomainCommandKernel(store, () => at).pending({ consumerId: 'x' })).toEqual([]);
      }
      expect((await kept(store))[1]).toEqual(['done:0']);
      fail = '';
      const restarted = new DomainCommandKernel(store, () => at);
      await restarted.pending({ consumerId: 'x' });
      await restarted.removeFinished();
      expect(await kept(store)).toEqual([[], []]);
    });
  });
});
