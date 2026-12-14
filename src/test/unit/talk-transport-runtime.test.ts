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

  it('reports distinct offer outcomes and never passes ineligible people to the mesh', async () => {
    const joinRoom = jest.fn();
    const host = ports({
      currentUser: () => ({ id: 'me', stageName: 'Me', blockedUserIds: ['blocked'] } as unknown as User),
      ensureMesh: () => ({ joinRoom, cacheTalkBody: jest.fn(), offeredTo: jest.fn() }),
      offer: jest.fn(async () => ({
        known: true, offered: 1, sent: ['offered'], waiting: ['waiting'],
        skipped: { known: 'sent', limited: 'daily_talk_send_rate_limit' }, omitted: {},
      })),
    });
    const runtime = new TalkTransportRuntime(host);
    const report = jest.fn();
    const members = ['offered', 'waiting', 'known', 'limited', 'blocked', 'offered']
      .map((userId) => ({ userId, stageName: userId }));
    await expect(runtime.deliverWithOutcome('talk-1', talk(), members, undefined, report)).resolves.toBe('offered');
    expect(report).toHaveBeenCalledWith(1, {
      offered: 1, needsLink: 1, alreadyKnown: 1, limited: 1, ineligible: 1, other: 0,
    });
    expect(joinRoom).toHaveBeenCalledWith('room-1', [
      { userId: 'me', stageName: 'Me' }, ...members.slice(0, 4),
    ]);
  });

  it('tells match collections everyone the Talk was offered to, sent or waiting for a link', async () => {
    const noteOffered = jest.fn();
    const host = ports({
      noteOffered,
      offer: jest.fn(async () => ({
        known: true, offered: 1, sent: ['near'], waiting: ['away'], skipped: { known: 'sent' }, omitted: {},
      })),
    });
    const members = ['near', 'away', 'known'].map((userId) => ({ userId, stageName: userId }));
    await new TalkTransportRuntime(host).deliver('talk-1', talk(), members);
    // Not `known`: it was offered before, so that offer already recorded it.
    expect(noteOffered).toHaveBeenCalledWith('talk-1', ['near', 'away']);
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

  it('reports when every selected recipient has become ineligible', async () => {
    const report = jest.fn();
    const host = ports({ currentUser: () => ({ id: 'me', stageName: 'Me', blockedUserIds: ['blocked'] } as unknown as User) });
    const runtime = new TalkTransportRuntime(host);
    expect(await runtime.deliverWithOutcome('talk-1', talk(), [{ userId: 'blocked', stageName: 'Blocked' }], undefined, report)).toBe('not-applicable');
    expect(report).toHaveBeenCalledWith(0, expect.objectContaining({ offered: 0, ineligible: 1 }));
    expect(host.offer).not.toHaveBeenCalled();
  });

  it('schedules retry after an indeterminate core offer', async () => {
    const host = ports({ offer: jest.fn(async () => null) });
    const runtime = new TalkTransportRuntime(host);

    await expect(runtime.deliver('talk-1', talk(), [{ userId: 'peer-1', stageName: 'Peer' }]))
      .resolves.toBe(false);
    expect(host.retryLater).toHaveBeenCalledWith(['peer-1']);
  });
});
