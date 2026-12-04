import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import type { Talk } from '../../shared/types';
import { DurableTalkDelivery, type TalkDeliveryInput } from '../../web/services/durable-talk-delivery';
import type { CoreRequester } from '../../web/services/node-core-link';

const input = (): TalkDeliveryInput => ({
  talkId: 'talk-1',
  talk: { id: 'talk-1', title: 'Need a ride', type: 'survey', questions: [] } as unknown as Talk,
  receivers: [{ userId: 'p1', stageName: 'Pat' }, { userId: 'p2', stageName: 'Sam' }],
});

describe('DurableTalkDelivery', () => {
  it('does not replay an intent while its immediate delivery is still running', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    let finishEffect!: () => void;
    let notifyStaged!: () => void;
    let releaseClaim!: () => void;
    const staged = new Promise<void>((resolve) => { notifyStaged = resolve; });
    const blockClaim = new Promise<void>((resolve) => { releaseClaim = resolve; });
    const effect = new Promise<boolean>((resolve) => { finishEffect = () => resolve(true); });
    const core: CoreRequester = async (request) => {
      const result = await handle(request);
      if (request.name === 'domain.execute' && request.initialLease) { notifyStaged(); await blockClaim; }
      return result;
    };
    const deliver = jest.fn().mockReturnValueOnce(effect).mockResolvedValue(true);
    const owner = new DurableTalkDelivery({ core: () => core, deliver });
    const other = new DurableTalkDelivery({ core: () => core, deliver });
    const pending = owner.deliver(input());
    await staged;
    await other.drain();
    expect(deliver).toHaveBeenCalledTimes(1);
    releaseClaim(); finishEffect();
    await pending;
  });

  it('starts delivery while persistence is blocked and waits for durable completion', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    let release!: () => void;
    let staged!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const staging = new Promise<void>((resolve) => { staged = resolve; });
    const core: CoreRequester = async (request) => {
      if (request.name === 'domain.execute') { staged(); await blocked; }
      return handle(request);
    };
    const deliver = jest.fn(async () => true);
    const runtime = new DurableTalkDelivery({ core: () => core, deliver });
    const operation = runtime.deliver(input());
    await staging;
    expect(deliver).toHaveBeenCalledTimes(1);
    let finished = false;
    void operation.then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    release();
    await expect(operation).resolves.toBe(true);
  });

  it('does not fall back on transient capability errors and reprobes a replacement host', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const modern = jest.fn((request) => handle(request)) as unknown as CoreRequester;
    const old = jest.fn().mockRejectedValue(new Error('unknown request')) as unknown as CoreRequester;
    let core = old;
    const deliver = jest.fn(async () => true);
    const runtime = new DurableTalkDelivery({ core: () => core, deliver });
    await runtime.deliver(input());
    core = modern;
    await runtime.deliver(input());
    expect(modern).toHaveBeenCalledWith(expect.objectContaining({ name: 'domain.execute' }));
    core = jest.fn().mockRejectedValue(new Error('bridge closed')) as unknown as CoreRequester;
    await expect(runtime.deliver(input())).rejects.toThrow('bridge closed');
    expect(deliver).toHaveBeenCalledTimes(3);
  });
  it('persists fanout while delivering and allows a new broadcast', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const deliver = jest.fn(async (_input, onDelivered?: (count: number) => void) => {
      onDelivered?.(2);
      return true;
    });
    const runtime = new DurableTalkDelivery({ core: () => core, deliver, consumerId: 'window-a' });
    const progress = jest.fn();
    await expect(runtime.deliver(input(), progress)).resolves.toBe(true);
    expect(progress).toHaveBeenCalledWith(2);
    await expect(runtime.deliver(input())).resolves.toBe(true);
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it('accepts changed intent fields without colliding with an earlier Talk command', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const deliver = jest.fn(async () => true);
    const runtime = new DurableTalkDelivery({ core: () => core, deliver });
    const first = input();
    await runtime.deliver(first);
    await runtime.deliver({ ...first, batched: true });
    await runtime.deliver({ ...first, receivers: [{ userId: 'p1', stageName: 'Renamed' }, first.receivers[1]!] });
    await runtime.deliver({ ...first, talk: { ...first.talk, createdAt: new Date('2025-01-01T00:00:00Z') } });
    await runtime.deliver({ ...first, talk: { ...first.talk, createdAt: new Date('2025-01-02T00:00:00Z') } });
    await runtime.deliver(first);
    expect(deliver).toHaveBeenCalledTimes(6);
  });

  it('leaves older commands untouched until their migration is defined', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const oldInput = input();
    await core({ name: 'domain.execute', command: {
      version: 1, commandId: 'talk-delivery:legacy:123', aggregateId: 'talk:talk-1', kind: 'stage-effects',
      intents: [{ kind: 'mesh.deliver', recipientIds: ['p1', 'p2'], frame: oldInput as unknown as Record<string, unknown> }],
    } });
    const deliver = jest.fn(async () => true);
    const runtime = new DurableTalkDelivery({ core: () => core, deliver });
    await runtime.deliver(oldInput);
    await expect(runtime.drain()).resolves.toBe(0);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('leaves a failed fanout retryable and resumes it in a later page lifetime', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const failed = new DurableTalkDelivery({
      core: () => core,
      consumerId: 'old-window',
      deliver: async () => { throw new Error('mesh offline'); },
    });
    await expect(failed.deliver(input())).rejects.toThrow('mesh offline');
    const deliver = jest.fn(async () => true);
    const resumed = new DurableTalkDelivery({ core: () => core, consumerId: 'new-window', deliver });
    await expect(resumed.drain()).resolves.toBe(1);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ talkId: 'talk-1' }), undefined);
  });

  it('continues other claimed fanouts when one replay fails', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    for (const id of ['a', 'b']) {
      await core({ name: 'domain.execute', command: {
        version: 1, commandId: `talk-delivery-v3:${id}`, aggregateId: `talk:${id}`, kind: 'stage-effects',
        intents: [{ kind: 'mesh.deliver', recipientIds: ['p1'], frame: input() as unknown as Record<string, unknown> }],
      } });
    }
    const deliver = jest.fn().mockRejectedValueOnce(new Error('mesh unavailable')).mockResolvedValue('offered');
    const runtime = new DurableTalkDelivery({ core: () => core, deliver });
    await expect(runtime.drain()).resolves.toBe(1);
    expect(deliver).toHaveBeenCalledTimes(2);
    const report = await core({ name: 'domain.diagnostics' });
    expect(report.states).toEqual(expect.objectContaining({ pending: 1, succeeded: 1, 'in-flight': 0 }));
  });

  it('keeps a temporarily unavailable fanout pending and completes it on recovery', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const deliver = jest.fn().mockResolvedValue('offered').mockResolvedValueOnce('retry');
    const runtime = new DurableTalkDelivery({ core: () => core, deliver, consumerId: 'window-a' });
    await expect(runtime.deliver(input())).resolves.toBe(false);
    await expect(runtime.drain()).resolves.toBe(1);
    await expect(runtime.deliver(input())).resolves.toBe(true);
    expect(deliver).toHaveBeenCalledTimes(3);
  });

  it('finishes an inapplicable fanout without repeatedly retrying it', async () => {
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const deliver = jest.fn(async () => 'not-applicable' as const);
    const runtime = new DurableTalkDelivery({ core: () => core, deliver, consumerId: 'window-a' });
    await expect(runtime.deliver(input())).resolves.toBe(false);
    await expect(runtime.drain()).resolves.toBe(0);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('delivers directly on a core that lacks atomic initial leases', async () => {
    const core = jest.fn(async () => ({ protocolVersion: 2, features: ['domain-command-v1'] })) as unknown as CoreRequester;
    const deliver = jest.fn(async () => true);
    const runtime = new DurableTalkDelivery({ core: () => core, deliver });
    await expect(runtime.deliver(input())).resolves.toBe(true);
    expect(core).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'domain.execute' }));
  });

  it('falls back before staging when an old core has no command capability', async () => {
    const oldCore = jest.fn(async () => { throw new Error('unknown request'); }) as unknown as CoreRequester;
    const deliver = jest.fn(async () => false);
    const runtime = new DurableTalkDelivery({ core: () => oldCore, deliver, consumerId: 'window-a' });
    await expect(runtime.deliver(input())).resolves.toBe(false);
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});
