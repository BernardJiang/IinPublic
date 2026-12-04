import type { Talk } from '../../shared/types';
import { TalkDelivery, type TalkDeliveryInput } from '../../web/services/talk-delivery';

const input = (): TalkDeliveryInput => ({
  talkId: 'talk-1',
  talk: { id: 'talk-1', title: 'Need a ride', type: 'survey', questions: [] } as unknown as Talk,
  receivers: [{ userId: 'p1', stageName: 'Pat' }, { userId: 'p2', stageName: 'Sam' }],
});

describe('TalkDelivery', () => {
  it('delivers at once and reports progress', async () => {
    const deliver = jest.fn(async (_input: TalkDeliveryInput, onDelivered?: (count: number) => void) => {
      onDelivered?.(2);
      return true;
    });
    const progress = jest.fn();
    await expect(new TalkDelivery({ deliver }).deliver(input(), progress)).resolves.toBe(true);
    expect(progress).toHaveBeenCalledWith(2);
  });

  // 2026-11-29: a journal keyed by Talk + receivers suppressed the second broadcast as a "replay"
  // and rejected a changed frame ("broadcastTalk fallback ack timeout" across the web suite).
  it('a second broadcast of the same Talk, also with a changed frame, delivers again', async () => {
    const deliver = jest.fn(async () => true);
    const runtime = new TalkDelivery({ deliver });
    await runtime.deliver(input());
    const changed = { ...input(), batched: true };
    await runtime.deliver(changed);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(deliver).toHaveBeenLastCalledWith(expect.objectContaining({ batched: true }), undefined);
  });

  it('a failed delivery reports its error to the caller', async () => {
    const runtime = new TalkDelivery({ deliver: async () => { throw new Error('mesh offline'); } });
    await expect(runtime.deliver(input())).rejects.toThrow('mesh offline');
  });
});
