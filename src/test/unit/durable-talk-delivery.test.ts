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
  it('stages fanout before the adapter runs and suppresses a completed replay', async () => {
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

  it('falls back before staging when an old core has no command capability', async () => {
    const oldCore = jest.fn(async () => { throw new Error('unknown request'); }) as unknown as CoreRequester;
    const deliver = jest.fn(async () => false);
    const runtime = new DurableTalkDelivery({ core: () => oldCore, deliver, consumerId: 'window-a' });
    await expect(runtime.deliver(input())).resolves.toBe(false);
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});
