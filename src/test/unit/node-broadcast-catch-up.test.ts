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
  let blocked = async (peerId: string): Promise<boolean | null> => peerId === 'unknown' ? null : peerId === 'blocked';
  const catchUp = new BroadcastCatchUp({
    host: () => host, identity: () => ({ userId: 'me', stageName: 'Me' }) as PeerHostIdentity,
    allowed: () => true, settings: () => settings, core,
    blocked: (_me, peerId) => blocked(peerId),
    offered, log: jest.fn(),
  });
  return { catchUp, core, offered, mesh, setRoom: (room: string) => { roomId = room; },
    setLinkOpen: (open: () => Promise<boolean>) => { (host.graph.open as jest.Mock).mockImplementation(open); },
    setBlocked: (value: typeof blocked) => { blocked = value; },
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

  // Eight of ten Talks never arrived on a real phone (2026-12-26): the link was replaced just as the first
  // batch of eight was due, the second went out, and the person counted as served.
  it('offers a batch again that was due while the link was down', async () => {
    const d = setup();
    d.setRoom('room_private');
    const talks = Array.from({ length: 10 }, (_, i) => `talk-${i + 1}`);
    const answer = d.core.getMockImplementation()!;
    d.core.mockImplementation(async (request, guard) => request.name === 'graph.broadcastIds' ? talks as never : answer(request, guard));
    let batches = 0;
    let down = true;
    // `steady` keeps its link. The one to `flaky` is gone while the first batch is checked.
    d.mesh.isLiveNeighbor.mockImplementation(((id: string) => id !== 'flaky' || !(down && batches === 1)) as never);
    d.setBlocked(async (peerId) => { if (peerId === 'flaky') batches += 1; return false; });
    const got = (peer: string) => [...new Set(d.offered.mock.calls.filter(([, , peers]) => peers.includes(peer)).map(([, talkId]) => talkId))];
    d.catchUp.roomJoined('room_private', [{ userId: 'steady' }, { userId: 'flaky' }]);
    await jest.advanceTimersByTimeAsync(500);
    expect(got('steady')).toHaveLength(10);
    expect(got('flaky')).toEqual(['talk-9', 'talk-10']);
    down = false;
    d.catchUp.linkOpened('flaky');
    await jest.advanceTimersByTimeAsync(500);
    expect(got('flaky')).toHaveLength(10);
    // Served now: nothing more goes to anybody.
    await jest.advanceTimersByTimeAsync(20_000);
    const calls = d.offered.mock.calls.length;
    await jest.advanceTimersByTimeAsync(120_000);
    expect(d.offered).toHaveBeenCalledTimes(calls);
    d.catchUp.leaveRoom();
  });

  it('does not try again for somebody who is blocked', async () => {
    const d = setup();
    d.setRoom('room_private');
    d.catchUp.roomJoined('room_private', [{ userId: 'blocked' }]);
    await jest.advanceTimersByTimeAsync(120_000);
    expect(d.offered).not.toHaveBeenCalled();
    expect(d.core.mock.calls.filter(([request]) => request.name === 'graph.broadcastIds')).toHaveLength(1);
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

  // P30 and PH-1 on mobile data, 2026-12-24: three Talks of five took 16 s over a link that was up.
  // Each was written while the short pass for a new link ran, and then waited for the retry timer.
  it('sends a Talk written during the pass for a new link at once, not at the next retry', async () => {
    const d = setup();
    d.setRoom('room_private');
    d.mesh.isLiveNeighbor.mockReturnValue(false);
    d.catchUp.roomJoined('room_private', [{ userId: 'friend' }]);
    await jest.advanceTimersByTimeAsync(500); // no link: tried again in 15 s
    d.mesh.isLiveNeighbor.mockReturnValue(true);
    let finish: () => void = () => undefined;
    d.core.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(['old talk'] as never); }) as never);
    d.catchUp.linkOpened('friend');
    await jest.advanceTimersByTimeAsync(500);
    d.catchUp.recheck();
    finish();
    await jest.advanceTimersByTimeAsync(1_000);
    expect(d.offered).toHaveBeenLastCalledWith('room_private', 'talk', ['friend'], expect.any(String));
    d.catchUp.leaveRoom();
  });

  it('sends a Talk written during a full pass at once, although somebody in it did not answer', async () => {
    const d = setup();
    d.setRoom('room_private');
    let answered: (open: boolean) => void = () => undefined;
    d.setLinkOpen(() => new Promise<boolean>((resolve) => { answered = resolve; }));
    d.catchUp.roomJoined('room_private', [{ userId: 'friend' }]);
    await jest.advanceTimersByTimeAsync(500);
    d.catchUp.recheck();
    d.setLinkOpen(async () => true);
    answered(false);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(d.offered).toHaveBeenCalledWith('room_private', 'talk', ['friend'], expect.any(String));
    d.catchUp.leaveRoom();
  });

  // Two real phones, 2026-12-29: a third one had just left, and a new Talk reached the person I was
  // linked to only after 11 s. Writing it and switching it on were two passes, and each first
  // waited 5 s for the one who was gone.
  it('gives a new Talk at once to who is linked, whoever else cannot be reached', async () => {
    const d = setup();
    d.setBlocked(async () => false);
    d.setEntries([member('gone'), member('bob')].map((m) => ({ card: { ...m.card, pub: `pub-${m.card.userId}` } })) as never);
    d.mesh.isLiveNeighbor.mockImplementation(((id: string) => id === 'bob') as never);
    Object.assign(d.mesh, { neighborPub: (id: string) => `pub-${id}` });
    d.mesh.openPersonalLink.mockImplementation(((_id: string, ms: number) => new Promise((resolve) => { setTimeout(() => resolve(false), ms); })) as never);
    const answer = d.core.getMockImplementation()!;
    let on = false;
    d.core.mockImplementation(async (request, guard) => request.name === 'graph.broadcastIds' ? (on ? ['new'] : ['old']) as never : answer(request, guard));
    d.catchUp.roomJoined(nearby, []);
    await jest.advanceTimersByTimeAsync(30_000);

    d.catchUp.recheck(); // the Talk is written
    await jest.advanceTimersByTimeAsync(600);
    on = true;
    const switchedOnAt = Date.now();
    d.catchUp.recheck(); // and switched on
    let took = -1;
    for (let i = 0; i < 200 && took < 0; i += 1) {
      await jest.advanceTimersByTimeAsync(100);
      if (d.offered.mock.calls.some(([, talkId, peers]) => talkId === 'new' && peers.includes('bob'))) took = Date.now() - switchedOnAt;
    }
    expect(took).toBeGreaterThan(0);
    expect(took).toBeLessThanOrEqual(1_000);
    d.catchUp.leaveRoom();
  });

  it('serves each person as soon as their own link opens, a few links at a time', async () => {
    const d = setup();
    d.setBlocked(async () => false);
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    d.setEntries(ids.map((id) => ({ card: { ...member(id).card, pub: `pub-${id}` } })) as never);
    const live = new Set<string>();
    d.mesh.isLiveNeighbor.mockImplementation(((id: string) => live.has(id)) as never);
    Object.assign(d.mesh, { neighborPub: (id: string) => `pub-${id}` });
    let open = 0;
    let most = 0;
    // p2 answers after 1 s, the others never.
    d.mesh.openPersonalLink.mockImplementation(((id: string, ms: number) => new Promise((resolve) => {
      open += 1;
      most = Math.max(most, open);
      setTimeout(() => { open -= 1; if (id === 'p2') live.add(id); resolve(id === 'p2'); }, id === 'p2' ? 1_000 : ms);
    })) as never);
    d.catchUp.roomJoined(nearby, []);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(d.offered.mock.calls.map(([, , peers]) => peers)).toEqual([['p2']]);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(new Set(d.mesh.openPersonalLink.mock.calls.map(([id]) => id as unknown as string))).toEqual(new Set(ids));
    expect(d.mesh.openPersonalLink).toHaveBeenCalledTimes(ids.length); // nobody twice before the next try
    expect(most).toBe(4);
    // Leaving the room ends it: nobody who still waited for their turn is dialed.
    await jest.advanceTimersByTimeAsync(3_600);
    const calls = d.mesh.openPersonalLink.mock.calls.length;
    expect(calls).toBeGreaterThan(ids.length);
    d.catchUp.leaveRoom();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(d.mesh.openPersonalLink).toHaveBeenCalledTimes(calls);
  });

  it('serves the next room at once when a pass of the last one is still running', async () => {
    const d = setup();
    d.setRoom('room_first');
    d.mesh.isLiveNeighbor.mockReturnValue(false);
    let answered: (open: boolean) => void = () => undefined;
    d.catchUp.roomJoined('room_first', [{ userId: 'friend' }]);
    d.setLinkOpen(() => new Promise<boolean>((resolve) => { answered = resolve; }));
    d.mesh.isLiveNeighbor.mockReturnValue(true);
    await jest.advanceTimersByTimeAsync(500); // the pass waits for the link's keys
    d.setRoom('room_next');
    d.catchUp.roomJoined('room_next', [{ userId: 'friend' }]);
    d.setLinkOpen(async () => true);
    answered(false);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(d.offered).toHaveBeenCalledWith('room_next', 'talk', ['friend'], expect.any(String));
    d.catchUp.leaveRoom();
  });
});
