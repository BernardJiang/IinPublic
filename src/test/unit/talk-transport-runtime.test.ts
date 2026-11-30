import type { GraphOfferRequest, GraphOfferResult } from '../../core/protocol';
import type { Talk, User } from '../../shared/types';
import { TalkTransportRuntime, type TalkTransportRuntimePorts } from '../../web/services/talk-transport-runtime';

const talk = (authorId = 'author'): Talk => ({
  id: 'talk-1', authorId, title: 'Need a ride', type: 'survey', questions: [],
} as unknown as Talk);

const ports = (overrides: Partial<TalkTransportRuntimePorts> = {}) => {
  const offerResult: GraphOfferResult = {
    offered: 1, known: true, sent: ['peer-1'], skipped: {}, omitted: {}, waiting: [],
  };
  const value: TalkTransportRuntimePorts = {
    currentUser: () => ({ id: 'me', stageName: 'Me', knownPeople: [] } as unknown as User),
    currentRoomId: () => 'room-1',
    travelerIds: () => new Set(),
    intakeFilters: () => ({}) as TalkTransportRuntimePorts['intakeFilters'] extends () => infer T ? T : never,
    isExpired: () => false,
    ensureMesh: () => ({ joinRoom: jest.fn(), cacheTalkBody: jest.fn(), offeredTo: jest.fn() }),
    ensureGraphDelivery: async () => true,
    offer: jest.fn(async () => offerResult),
    retryLater: jest.fn(),
    resetRetry: jest.fn(),
    noteDelivery: jest.fn(),
    showOutgoing: jest.fn(),
    addWaiting: jest.fn(),
    refreshExchangeState: jest.fn(),
    suppressLedger: () => false,
    unlimitedForTesting: () => false,
    log: jest.fn(),
    ...overrides,
  };
  return value;
};

describe('TalkTransportRuntime', () => {
  it('filters self, blocked peers, and the author before offering', async () => {
    const host = ports({
      currentUser: () => ({ id: 'me', stageName: 'Me', blockedUserIds: ['blocked'] } as unknown as User),
    });
    const runtime = new TalkTransportRuntime(host);

    await expect(runtime.deliver('talk-1', talk('author'), [
      { userId: 'me', stageName: 'Me' },
      { userId: 'blocked', stageName: 'Blocked' },
      { userId: 'author', stageName: 'Author' },
      { userId: 'peer-1', stageName: 'Peer' },
    ])).resolves.toBe(true);

    const request = (host.offer as jest.Mock).mock.calls[0]![0] as GraphOfferRequest;
    expect(request.recipients).toEqual(['peer-1']);
    expect(host.noteDelivery).toHaveBeenCalledWith('talk-1', 'peer-1');
    expect(host.showOutgoing).toHaveBeenCalledWith(['peer-1']);
  });

  it('keeps the Talk pending when graph delivery is unavailable', async () => {
    const host = ports({ ensureGraphDelivery: async () => false });
    const runtime = new TalkTransportRuntime(host);

    await expect(runtime.deliver('talk-1', talk(), [{ userId: 'peer-1', stageName: 'Peer' }]))
      .resolves.toBe(false);
    expect(host.offer).not.toHaveBeenCalled();
    await expect(runtime.deliverWithOutcome('talk-1', talk(), [{ userId: 'peer-1', stageName: 'Peer' }]))
      .resolves.toBe('retry');
  });

  it('distinguishes an ineligible audience from temporarily unavailable transport', async () => {
    const runtime = new TalkTransportRuntime(ports());
    await expect(runtime.deliverWithOutcome('talk-1', talk(), [])).resolves.toBe('not-applicable');
    const offline = new TalkTransportRuntime(ports({ ensureMesh: () => null }));
    await expect(offline.deliverWithOutcome('talk-1', talk(), [{ userId: 'peer-1', stageName: 'Peer' }]))
      .resolves.toBe('retry');
  });

  it('schedules retry after an indeterminate core offer', async () => {
    const host = ports({ offer: jest.fn(async () => null) });
    const runtime = new TalkTransportRuntime(host);

    await expect(runtime.deliver('talk-1', talk(), [{ userId: 'peer-1', stageName: 'Peer' }]))
      .resolves.toBe(false);
    expect(host.retryLater).toHaveBeenCalledWith(['peer-1']);
  });
});
