import { BroadcastCatchUp } from '../../node-app/broadcast-catch-up';
import type { CoreBroadcastGuard } from '../../core/core-runtime';
import type { CoreRequest } from '../../core/protocol';
import type { PeerHost, PeerHostIdentity } from '../../peer-host/peer-host';
import type { PeerHostSettings } from '../../peer-host/protocol';
import { NEARBY_V3_DEFAULTS } from '../../shared/nearby-v3-config';

const nearby = 'nearby-v3';
const member = (userId: string, traveler = false) => ({ card: {
  userId, scope: 'nearby', traveler, expiresAt: new Date(Date.now() + 60_000).toISOString(),
} });

function setup() {
  let roomId = nearby;
  let entries = [member('resident'), member('blocked'), member('unknown'), member('traveler', true)];
  const settings = {
    nearbyConfig: { ...NEARBY_V3_DEFAULTS }, position: { scope: 'nearby' },
    unattended: { intakeFilters: { residentsOnlyTalks: true }, knownContactIds: [], travelerIds: [] },
  } as unknown as PeerHostSettings;
  const mesh = { isLiveNeighbor: jest.fn(() => true), openPersonalLink: jest.fn(), getRoomId: () => roomId };
  const host = {
    mesh,
    graph: { open: jest.fn(async () => true), isOpen: () => true },
    nearby: { service: { card: () => ({ scope: 'nearby' }), entries: () => entries } },
  } as unknown as PeerHost;
  const core = jest.fn(async (request: CoreRequest, eligible?: CoreBroadcastGuard) => {
    if (request.name === 'graph.broadcastIds') return ['talk'];
    if (request.name !== 'graph.broadcastOn') throw new Error('unexpected request');
    return { results: request.offers.map((offer) => ({ sent: offer.recipients.filter(eligible!), waiting: [], skipped: {} })) };
  });
  const offered = jest.fn();
  const catchUp = new BroadcastCatchUp({
    host: () => host, identity: () => ({ userId: 'me', stageName: 'Me' }) as PeerHostIdentity,
    allowed: () => true, settings: () => settings, core,
    blocked: async (_me, peerId) => peerId === 'unknown' ? null : peerId === 'blocked',
    offered, log: jest.fn(),
  });
  return { catchUp, core, offered, mesh, setRoom: (room: string) => { roomId = room; },
    setEntries: (value: typeof entries) => { entries = value; } };
}

describe('Node-owned Broadcast On', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('uses my current list and filters blocks, unknown block status and Travelers', async () => {
    const { catchUp, offered, core } = setup();
    catchUp.roomJoined(nearby, [{ userId: 'knocked-but-off-list' }]);
    await jest.advanceTimersByTimeAsync(500);
    expect(offered).toHaveBeenCalledTimes(1);
    expect(offered).toHaveBeenCalledWith(nearby, 'talk', ['resident'], expect.any(String));
    catchUp.leaveRoom();
    expect(core).toHaveBeenCalledTimes(2);
  });

  it('rejects an old room or no-longer-eligible recipient at the durable offer boundary', async () => {
    const d = setup();
    d.core.mockImplementationOnce(async () => ['talk']).mockImplementationOnce(async (_request, guard) => {
      expect(guard?.('resident')).toBe(true);
      d.setEntries([]);
      expect(guard?.('resident')).toBe(false);
      d.setRoom('place_elsewhere');
      d.catchUp.roomJoined('place_elsewhere', []);
      expect(guard?.('resident')).toBe(false);
      return { results: [{ sent: [], skipped: { resident: 'ineligible' }, waiting: [] }] };
    });
    d.catchUp.roomJoined(nearby, []);
    await jest.advanceTimersByTimeAsync(1000);
    expect(d.offered).not.toHaveBeenCalled();
    d.catchUp.leaveRoom();
  });

  // Measured on mobile data, 2026-12-24: the Talk went out before the link was up, and three runs of
  // three then waited out the 15 s retry although the link opened after 6 to 10 s.
  it('serves a person as soon as their link opens, not at the next retry', async () => {
    const d = setup();
    d.setRoom('room_private');
    d.mesh.isLiveNeighbor.mockReturnValue(false);
    d.catchUp.roomJoined('room_private', [{ userId: 'friend' }]);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(d.offered).not.toHaveBeenCalled();
    d.mesh.isLiveNeighbor.mockReturnValue(true);
    d.catchUp.linkOpened('friend');
    await jest.advanceTimersByTimeAsync(500);
    expect(d.offered).toHaveBeenCalledTimes(1);
    expect(d.offered).toHaveBeenCalledWith('room_private', 'talk', ['friend'], expect.any(String));
    await jest.advanceTimersByTimeAsync(60_000);
    expect(d.offered).toHaveBeenCalledTimes(1);
    d.catchUp.leaveRoom();
  });

  it('remembers a link that opens while a pass is running', async () => {
    const d = setup();
    d.setRoom('room_private');
    d.mesh.isLiveNeighbor.mockReturnValue(false);
    let release: (ids: string[]) => void = () => undefined;
    d.core.mockImplementationOnce(() => new Promise((resolve) => { release = resolve as typeof release; }) as never);
    d.catchUp.roomJoined('room_private', [{ userId: 'friend' }, { userId: 'away' }]);
    await jest.advanceTimersByTimeAsync(500);
    d.catchUp.linkOpened('friend');
    await jest.advanceTimersByTimeAsync(500);
    release(['talk']);
    await jest.advanceTimersByTimeAsync(0);
    d.mesh.isLiveNeighbor.mockImplementation(((id: string) => id === 'friend') as never);
    d.catchUp.linkOpened('friend');
    await jest.advanceTimersByTimeAsync(1_000);
    expect(d.offered).toHaveBeenCalledTimes(1);
    expect(d.offered).toHaveBeenCalledWith('room_private', 'talk', ['friend'], expect.any(String));
    d.catchUp.leaveRoom();
  });

  it('does not dial everybody else again because one link opened', async () => {
    const d = setup();
    d.setEntries([member('resident'), member('silent')]);
    d.mesh.isLiveNeighbor.mockReturnValue(false);
    d.mesh.openPersonalLink.mockResolvedValue(undefined);
    d.setEntries([member('resident'), member('silent')].map((entry) => ({ card: { ...entry.card, pub: `pub-${entry.card.userId}` } })));
    d.catchUp.roomJoined(nearby, []);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(d.mesh.openPersonalLink).toHaveBeenCalledTimes(2);
    d.mesh.isLiveNeighbor.mockImplementation(((id: string) => id === 'resident') as never);
    d.catchUp.linkOpened('resident');
    await jest.advanceTimersByTimeAsync(1_000);
    expect(d.mesh.openPersonalLink).toHaveBeenCalledTimes(2);
    // The one who did not answer is still tried again, at the usual time.
    await jest.advanceTimersByTimeAsync(15_000);
    expect(d.mesh.openPersonalLink).toHaveBeenCalledTimes(3);
    d.catchUp.leaveRoom();
  });
});
