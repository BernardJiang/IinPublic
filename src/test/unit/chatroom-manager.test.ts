import { ChatroomManager } from '../../server/services/chatroom-manager';
import type { GunService } from '../../server/services/gun-service';
import { ROOM_MEMBERSHIP_TTL_SECONDS } from '../../shared/p2p-runtime';
import { createSignedPlaceDescriptor } from '../../shared/place-descriptor';
import SEA from 'gun/sea';
import {
  DEFAULT_VISIT_COUNTER_MAX_SLOTS,
  prunedVisitAggregatePath,
  readPrunedVisitAggregate,
  readVisitCounterState,
  visitCounterMapPath,
  visitTotalsWithPruned,
} from '../../shared/visit-counter';

class MemoryGunService {
  private state: Record<string, any> = {};

  async getPath(path: string[]): Promise<any> {
    return path.reduce<any>((value, segment) => value?.[segment], this.state);
  }

  async putPath(path: string[], value: any): Promise<void> {
    let target = this.state;
    path.slice(0, -1).forEach((segment) => {
      target[segment] = target[segment] || {};
      target = target[segment];
    });
    target[path[path.length - 1]] = value;
  }

  getGun(): any {
    const readPath = (path: string[]) => path.reduce<any>((value, segment) => value?.[segment], this.state);
    const makeRef = (path: string[]): any => ({
      get: (segment: string) => makeRef([...path, segment]),
      map: () => ({
        on: (callback: (data: unknown, key: string) => void) => {
          const node = readPath(path);
          if (node && typeof node === 'object') {
            for (const [key, value] of Object.entries(node)) {
              callback(value, key);
            }
          }
        },
        off: jest.fn(),
      }),
    });
    return makeRef([]);
  }
}

describe('ChatroomManager visit accounting', () => {
  function buildManager(): ChatroomManager {
    return new ChatroomManager(new MemoryGunService() as unknown as GunService);
  }

  it('does not count duplicate active joins and preserves lifetime counters after leaving', async () => {
    const manager = buildManager();
    await manager.createChatroom({ id: 'room_1', name: 'Room', type: 'custom', createdBy: 'owner' });

    await manager.joinChatroom('room_1', 'user_1', 'Tom');
    await manager.joinChatroom('room_1', 'user_1', 'Tom');
    expect(await manager.getActiveMembersWithStageName('room_1')).toEqual([{ userId: 'user_1', stageName: 'Tom' }]);
    expect(await (manager as any).gunService.getPath(['public', 'room-member-counts', 'room_1']))
      .toMatchObject({ count: 1 });
    expect(await manager.getChatroom('room_1')).toMatchObject({ visitCount: 1, uniqueVisitorCount: 1 });

    await manager.leaveChatroom('room_1', 'user_1');
    expect(await manager.getActiveMembersWithStageName('room_1')).toEqual([]);
    expect(await (manager as any).gunService.getPath(['public', 'room-member-counts', 'room_1']))
      .toMatchObject({ count: 0 });
    expect(await manager.getChatroom('room_1')).toMatchObject({ visitCount: 1, uniqueVisitorCount: 1 });

    await manager.joinChatroom('room_1', 'user_1', 'Tom');
    expect(await manager.getChatroom('room_1')).toMatchObject({ visitCount: 2, uniqueVisitorCount: 1 });
  });

  it('persists optional public chatroom coordinates in list and detail metadata', async () => {
    const manager = buildManager();
    await manager.createChatroom({
      id: 'room_mapped',
      name: 'Mapped Room',
      type: 'custom',
      createdBy: 'owner',
      location: { latitude: 48.8566, longitude: 2.3522 },
    });

    expect(await manager.getChatroom('room_mapped')).toMatchObject({
      location: { latitude: 48.8566, longitude: 2.3522 },
    });
    expect(await manager.getAllChatrooms()).toContainEqual(
      expect.objectContaining({
        id: 'room_mapped',
        location: { latitude: 48.8566, longitude: 2.3522 },
      }),
    );
  });

  it('triggers a prune the moment recordVisit pushes a room past the slot threshold', async () => {
    const manager = buildManager();
    const gunService = (manager as any).gunService as MemoryGunService;
    await manager.createChatroom({ id: 'room_flood', name: 'Flood Room', type: 'custom', createdBy: 'owner' });

    // Seed one slot over the default threshold directly (fast) rather than driving
    // DEFAULT_VISIT_COUNTER_MAX_SLOTS+1 real joins through the manager.
    for (let i = 0; i < DEFAULT_VISIT_COUNTER_MAX_SLOTS; i++) {
      const ts = new Date(2026, 6, 25, 0, 0, i).toISOString();
      await gunService.putPath(['chatrooms', 'room_flood', 'visitCounter', `u${i}`], {
        userId: `u${i}`,
        count: 1,
        firstVisitedAt: ts,
        lastVisitedAt: ts,
      });
    }
    const beforeTotals = visitTotalsWithPruned(
      readVisitCounterState(await gunService.getPath(visitCounterMapPath('room_flood'))),
      undefined,
    );
    expect(beforeTotals).toEqual({ visitCount: DEFAULT_VISIT_COUNTER_MAX_SLOTS, uniqueVisitorCount: DEFAULT_VISIT_COUNTER_MAX_SLOTS });

    // The (DEFAULT_VISIT_COUNTER_MAX_SLOTS + 1)th visitor's own join is what crosses the
    // threshold — recordVisit fires the prune check itself, same as production.
    await manager.joinChatroom('room_flood', 'newest_user', 'Newest');
    await new Promise((resolve) => setTimeout(resolve, 0)); // let the fire-and-forget prune settle

    const liveState = readVisitCounterState(await gunService.getPath(visitCounterMapPath('room_flood')));
    expect(Object.keys(liveState)).toHaveLength(DEFAULT_VISIT_COUNTER_MAX_SLOTS);
    // The oldest slot (u0, earliest lastVisitedAt) must be the one pruned away.
    expect(liveState.u0).toBeUndefined();
    expect(liveState.newest_user).toBeDefined();

    const prunedAggregate = readPrunedVisitAggregate(await gunService.getPath(prunedVisitAggregatePath('room_flood')));
    expect(prunedAggregate.count).toBe(1);
    expect(prunedAggregate.uniqueCount).toBe(1);

    // The lifetime badge is numerically identical across the prune: still
    // DEFAULT_VISIT_COUNTER_MAX_SLOTS + 1 total visits/visitors, split live vs. pruned.
    const afterTotals = visitTotalsWithPruned(liveState, prunedAggregate);
    expect(afterTotals).toEqual({
      visitCount: DEFAULT_VISIT_COUNTER_MAX_SLOTS + 1,
      uniqueVisitorCount: DEFAULT_VISIT_COUNTER_MAX_SLOTS + 1,
    });
    expect(await manager.getChatroom('room_flood')).toMatchObject(afterTotals);
  });

  it('does not prune anything when the room is still under the threshold', async () => {
    const manager = buildManager();
    const gunService = (manager as any).gunService as MemoryGunService;

    await manager.joinChatroom('room_small', 'user_1', 'Tom');
    await new Promise((resolve) => setTimeout(resolve, 0));

    const liveState = readVisitCounterState(await gunService.getPath(visitCounterMapPath('room_small')));
    expect(Object.keys(liveState)).toEqual(['user_1']);
    const prunedAggregate = await gunService.getPath(prunedVisitAggregatePath('room_small'));
    expect(prunedAggregate).toBeUndefined();
  });

  it('expires stale active room memberships and republishes the public count', async () => {
    const manager = buildManager();
    const gunService = (manager as any).gunService as MemoryGunService;
    const old = new Date(Date.now() - (ROOM_MEMBERSHIP_TTL_SECONDS + 5) * 1000).toISOString();
    const fresh = new Date().toISOString();

    await gunService.putPath(['chatrooms', 'room_ttl', 'users', 'stale_user'], {
      userId: 'stale_user',
      stageName: 'Stale',
      isActive: true,
      joinedAt: old,
      lastSeen: old,
    });
    await gunService.putPath(['chatroomMembers', 'room_ttl', 'stale_user'], {
      stageName: 'Stale',
      isActive: true,
      joinedAt: old,
      lastSeen: old,
    });
    await gunService.putPath(['chatrooms', 'room_ttl', 'users', 'fresh_user'], {
      userId: 'fresh_user',
      stageName: 'Fresh',
      isActive: true,
      joinedAt: fresh,
      lastSeen: fresh,
    });

    expect(await manager.getActiveMembersWithStageName('room_ttl')).toEqual([
      { userId: 'fresh_user', stageName: 'Fresh' },
    ]);
    expect(await gunService.getPath(['chatrooms', 'room_ttl', 'users', 'stale_user']))
      .toMatchObject({ isActive: false, stalePresenceExpired: true });
    expect(await gunService.getPath(['chatroomMembers', 'room_ttl', 'stale_user']))
      .toMatchObject({ isActive: false, stalePresenceExpired: true });
    expect(await gunService.getPath(['public', 'room-member-counts', 'room_ttl']))
      .toMatchObject({ count: 1 });
  });

  it('creates custom rooms as local places: anchored to the blurred cell, id encodes it', async () => {
    const manager = buildManager();
    await expect(manager.createChatroom({ name: 'Nowhere', type: 'custom', createdBy: 'owner' }))
      .rejects.toThrow('anchorCell');
    const room = await manager.createChatroom({ name: 'Bean There Café', type: 'business', createdBy: 'owner', anchorCell: 'region_32.71_-117.17' });
    expect(room.id).toMatch(/^place_32\.71_-117\.17_[0-9a-f]{24}$/);
    expect(room).toMatchObject({ anchorCell: 'region_32.71_-117.17', location: { latitude: 32.71, longitude: -117.17 } });
  });

  it.each([
    { latitude: 32.71, adjacent: 32.72 },
    { latitude: 37.41, adjacent: 37.4 },
  ])('indexes a signed content-addressed Place at $latitude only in its matching public map cell', async ({ latitude, adjacent }) => {
    const manager = buildManager();
    const gunService = (manager as any).gunService as MemoryGunService;
    const pair = await SEA.pair();
    const anchorCell = `region_${latitude}_-117.17`;
    const descriptor = await createSignedPlaceDescriptor({
      name: 'Bean There Café',
      placeType: 'business',
      location: { latitude, longitude: -117.17 },
      pair,
      createdAt: '2026-10-08T12:00:00.000Z',
    });

    const room = await manager.createChatroom({
      name: descriptor.name,
      type: descriptor.placeType,
      createdBy: 'creator',
      anchorCell,
      descriptor,
    });
    expect(room.id).toBe(descriptor.id);
    await expect(gunService.getPath(['places', 'by-id', descriptor.id, 'descriptor']))
      .resolves.toEqual(descriptor);
    await expect(gunService.getPath([
      'places', 'by-map-cell', anchorCell, descriptor.id, 'reference',
    ])).resolves.toMatchObject({ id: descriptor.id });

    await expect(manager.createChatroom({
      name: descriptor.name,
      type: descriptor.placeType,
      createdBy: 'creator',
      anchorCell: `region_${adjacent}_-117.17`,
      descriptor,
    })).rejects.toThrow('anchor cell');
  });

  it('refuses a second live Place per creator and a same-name Place in one cell', async () => {
    // Backdating the signed createdAt cannot dodge the limit (the hub's receipt time counts).
    const backdated = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const manager = buildManager();
    const place = async (pair: Awaited<ReturnType<typeof SEA.pair>>, name: string) => {
      const descriptor = await createSignedPlaceDescriptor({
        name, placeType: 'business', location: { latitude: 32.71, longitude: -117.17 }, pair, createdAt: backdated,
      });
      return manager.createChatroom({
        name, type: 'business', createdBy: 'creator', anchorCell: 'region_32.71_-117.17', descriptor,
      });
    };
    const alice = await SEA.pair();
    const bob = await SEA.pair();
    await place(alice, 'Bean There');
    await expect(place(alice, 'Second Shop')).rejects.toMatchObject({
      conflict: { code: 'PLACE_CREATOR_LIMIT', existingName: 'Bean There' },
    });
    await expect(place(bob, '  bean THERE ')).rejects.toMatchObject({
      conflict: { code: 'PLACE_NAME_TAKEN', existingName: 'Bean There' },
    });
    await expect(place(bob, 'Other Shop')).resolves.toMatchObject({ name: 'Other Shop' });
  });

  it('an entry moves a quiet Place\'s lastActiveAt forward so it stays listed', async () => {
    const manager = buildManager();
    const pair = await SEA.pair();
    const createdAt = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const descriptor = await createSignedPlaceDescriptor({
      name: 'Old Shop', placeType: 'business', location: { latitude: 32.71, longitude: -117.17 }, pair, createdAt,
    });
    const room = await manager.createChatroom({
      name: 'Old Shop', type: 'business', createdBy: 'creator', anchorCell: 'region_32.71_-117.17', descriptor,
    });
    // A backdated signed createdAt does not expire a new Place: the hub's receipt time counts.
    const fresh = (await manager.getAllChatrooms()).find((row) => row.id === room.id);
    expect(Date.now() - Date.parse(fresh?.lastActiveAt)).toBeLessThan(60_000);
    // Age it, then an entry moves it forward again.
    const meta = (manager as any).roomMetaCache.get(room.id);
    (manager as any).roomMetaCache.set(room.id, { ...meta, lastActiveAt: createdAt });
    expect((await manager.getAllChatrooms()).find((row) => row.id === room.id)?.lastActiveAt).toBe(createdAt);
    await manager.addMemberFast(room.id, 'visitor', 'Visitor');
    await new Promise((resolve) => setImmediate(resolve));
    const listed = (await manager.getAllChatrooms()).find((row) => row.id === room.id);
    expect(Date.now() - Date.parse(listed?.lastActiveAt)).toBeLessThan(60_000);
  });

  it('retains visitor history because participants cannot delete an immutable room', async () => {
    const manager = buildManager();
    await manager.createChatroom({ id: 'room_2', name: 'Retired Room', type: 'custom', createdBy: 'owner' });
    await manager.joinChatroom('room_2', 'user_1', 'Tom');
    await expect(manager.deleteChatroom('room_2', 'owner')).rejects.toThrow('no owner');

    expect(await manager.getAllChatrooms()).toEqual([expect.objectContaining({ id: 'room_2' })]);
    expect(await manager.getChatroom('room_2')).toMatchObject({
      isActive: true,
      visitCount: 1,
      uniqueVisitorCount: 1,
    });
  });
});

describe('ChatroomManager has no TechSupport room authority', () => {
  function buildManager(): ChatroomManager {
    return new ChatroomManager(new MemoryGunService() as unknown as GunService);
  }

  it('does not expose a TechSupport room-seeding operation', () => {
    const manager = buildManager();
    expect((manager as any).seedTechSupportGlobalMembership).toBeUndefined();
  });

  it('refuses new TechSupport membership and hides an active legacy row', async () => {
    const manager = buildManager();
    await manager.addMemberFast('legacy-global', 'iinpublic-root-techsupport', 'TechSupport');
    expect((manager as any).fastActiveMembers.get('legacy-global')).toBeUndefined();
    const gun = (manager as any).gunService as MemoryGunService;
    for (const path of [
      ['chatrooms', 'legacy-global', 'users', 'iinpublic-root-techsupport'],
      ['chatroomMembers', 'legacy-global', 'iinpublic-root-techsupport'],
    ]) {
      await gun.putPath(path, {
        userId: 'iinpublic-root-techsupport',
        stageName: 'TechSupport',
        isActive: true,
        joinedAt: new Date().toISOString(),
        lastSeen: new Date().toISOString(),
      });
    }
    expect(await manager.getActiveMembersWithStageName('legacy-global')).toEqual([]);
  });

  it('publishes and clears traveler membership through the fast presence roster', async () => {
    const manager = buildManager();
    await manager.addMemberFast('remote-room', 'visitor', 'Visitor', true);
    expect(await manager.getActiveMembersWithStageName('remote-room')).toEqual([
      { userId: 'visitor', stageName: 'Visitor', isTraveler: true },
    ]);

    await manager.touchMemberFast('remote-room', 'visitor', {
      isTraveler: false,
      lastSeen: new Date().toISOString(),
    });
    expect(await manager.getActiveMembersWithStageName('remote-room')).toEqual([
      { userId: 'visitor', stageName: 'Visitor', isTraveler: false },
    ]);
  });
});

describe('ChatroomManager durable-presence reconciliation vs. renames', () => {
  const nowIso = () => new Date().toISOString();

  function buildWithDurable(durableMembers: any[]) {
    const gun = new MemoryGunService();
    const presenceStore = {
      getActiveMembers: jest.fn(async () => durableMembers),
      upsertMember: jest.fn(async () => undefined),
      markLeft: jest.fn(async () => undefined),
    };
    const manager = new ChatroomManager(gun as unknown as GunService, presenceStore as any);
    return { manager, gun };
  }

  it('does not revert a renamed member to the older name the durable store still holds', async () => {
    const seen = nowIso();
    const { manager, gun } = buildWithDurable([
      { userId: 'tom', stageName: 'User7bj3rd42tpj0um', isActive: true, joinedAt: seen, lastSeen: seen },
    ]);
    // In-process roster already carries the rename (what touchMemberFast does on the rename PATCH).
    await manager.addMemberFast('global', 'tom', 'User7bj3rd42tpj0um');
    await manager.touchMemberFast('global', 'tom', { stageName: 'Tom' });

    await (manager as any).reconcilePresenceFromDurableStore('global');

    const written = await gun.getPath(['chatrooms', 'global', 'users', 'tom']);
    expect(written.stageName).toBe('Tom');
    (manager as any).staleMemberCountSweepTimer && clearInterval((manager as any).staleMemberCountSweepTimer);
  });

  it('still restores a durable member the in-process roster no longer knows (its actual purpose)', async () => {
    const seen = nowIso();
    const { manager, gun } = buildWithDurable([
      { userId: 'ghost-after-restart', stageName: 'Ann', isActive: true, joinedAt: seen, lastSeen: seen },
    ]);
    await (manager as any).reconcilePresenceFromDurableStore('global');

    const written = await gun.getPath(['chatrooms', 'global', 'users', 'ghost-after-restart']);
    expect(written.stageName).toBe('Ann');
    (manager as any).staleMemberCountSweepTimer && clearInterval((manager as any).staleMemberCountSweepTimer);
  });

  it('does not revive a member the in-process roster just pruned as stale (OPEN-43)', async () => {
    const freshSeen = nowIso();
    // The durable copy still carries Bob's last real heartbeat: its write of the backdated
    // lastSeen hasn't landed yet when the sweep runs.
    const { manager, gun } = buildWithDurable([
      { userId: 'bob', stageName: 'Bob', isActive: true, joinedAt: freshSeen, lastSeen: freshSeen },
    ]);
    await manager.addMemberFast('global', 'bob', 'Bob');
    await manager.touchMemberFast('global', 'bob', { lastSeen: new Date(Date.now() - 10 * 60 * 1000).toISOString() });

    await manager.sweepStaleMembersNow();

    const written = await gun.getPath(['chatrooms', 'global', 'users', 'bob']);
    const revivedAsFresh = written?.isActive === true && Date.parse(String(written.lastSeen)) > Date.now() - 60_000;
    expect(revivedAsFresh).toBe(false);
    (manager as any).staleMemberCountSweepTimer && clearInterval((manager as any).staleMemberCountSweepTimer);
  });

  it('lets a pruned member back in when they rejoin', async () => {
    const { manager } = buildWithDurable([]);
    await manager.addMemberFast('global', 'bob', 'Bob');
    await manager.touchMemberFast('global', 'bob', { lastSeen: new Date(Date.now() - 10 * 60 * 1000).toISOString() });
    await manager.sweepStaleMembersNow();
    // A pruned member's plain heartbeat is ignored by design; an explicit join re-admits them.
    await manager.addMemberFast('global', 'bob', 'Bob');

    expect((manager as any).stalePrunedAt.get('global')?.has('bob')).toBe(false);
    expect((manager as any).fastActiveMembers.get('global')?.has('bob')).toBe(true);
    (manager as any).staleMemberCountSweepTimer && clearInterval((manager as any).staleMemberCountSweepTimer);
  });
});

describe('ChatroomManager.getChatroomMeta (room list lookups)', () => {
  it('returns name and location without reading the visit counters', async () => {
    const gun = new MemoryGunService();
    const manager = new ChatroomManager(gun as unknown as GunService);
    await manager.createChatroom({ id: 'room_meta', name: 'Bean There', type: 'custom', createdBy: 'owner' });
    const reads: string[][] = [];
    const getPath = gun.getPath.bind(gun);
    gun.getPath = async (path: string[]) => {
      reads.push(path);
      return getPath(path);
    };
    const meta = await manager.getChatroomMeta('room_meta');
    expect(meta?.name).toBe('Bean There');
    const counterPaths = [visitCounterMapPath('room_meta'), prunedVisitAggregatePath('room_meta')].map((p) => p.join('/'));
    expect(reads.map((p) => p.join('/')).filter((p) => counterPaths.includes(p))).toEqual([]);
  });
});

describe('ChatroomManager.getActiveMembersWithStageName (Gun fallback, OPEN-58)', () => {
  function build(): { gun: MemoryGunService; manager: ChatroomManager } {
    const gun = new MemoryGunService();
    const manager = new ChatroomManager(gun as unknown as GunService);
    clearInterval((manager as any).staleMemberCountSweepTimer);
    return { gun, manager };
  }

  it('reads both rosters at once, so an empty room costs one map window, not three', async () => {
    const { manager } = build();
    const startedAt = Date.now();
    await expect(manager.getActiveMembersWithStageName('place_empty')).resolves.toEqual([]);
    // One 500 ms map window plus one retry gap; the old sequential read took about 1.3 s here.
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it('drops and marks stale members, and falls back to API joins when the browser roster is empty', async () => {
    const { gun, manager } = build();
    const now = new Date().toISOString();
    const old = new Date(Date.now() - (ROOM_MEMBERSHIP_TTL_SECONDS + 60) * 1000).toISOString();
    await gun.putPath(['chatroomMembers', 'room_a', 'fresh'], { isActive: true, stageName: 'Fresh', lastSeen: now });
    await gun.putPath(['chatroomMembers', 'room_a', 'ghost'], { isActive: true, stageName: 'Ghost', lastSeen: old });
    await expect(manager.getActiveMembersWithStageName('room_a')).resolves.toEqual([{ userId: 'fresh', stageName: 'Fresh' }]);
    expect((await gun.getPath(['chatroomMembers', 'room_a', 'ghost'])).isActive).toBe(false);
  });
});

describe('ChatroomManager.dropRelayedMembers (phone node mirror of the hub roster)', () => {
  it('drops members who left at the hub and republishes the room count', async () => {
    const gun = new MemoryGunService();
    const manager = new ChatroomManager(gun as unknown as GunService);
    clearInterval((manager as any).staleMemberCountSweepTimer);
    await manager.touchMemberFast('place_x', 'alice', { stageName: 'Alice', lastSeen: new Date().toISOString() });
    await manager.dropRelayedMembers('place_x', ['alice']);
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(manager.listActiveRooms().map((room) => room.roomId)).not.toContain('place_x');
    expect((await gun.getPath(['public', 'room-member-counts', 'place_x']))?.count).toBe(0);
  });
});

describe('ChatroomManager.getAllChatrooms (room list read budget, OPEN-58)', () => {
  it('reads the chatroomMeta mirror with short waits, not the 2 s / 3 s defaults', async () => {
    const gun = new MemoryGunService();
    const manager = new ChatroomManager(gun as unknown as GunService);
    clearInterval((manager as any).staleMemberCountSweepTimer);
    const waits: Array<{ path: string; waitMs: number | undefined; timeoutMs: number | undefined }> = [];
    gun.getPath = async (path: string[], waitMs?: number, timeoutMs?: number) => {
      waits.push({ path: path.join('/'), waitMs, timeoutMs });
      return undefined;
    };
    await expect(manager.getAllChatrooms()).resolves.toEqual([]);
    expect(waits.length).toBeGreaterThan(0);
    for (const call of waits) {
      expect(call.waitMs).toBeLessThanOrEqual(300);
      expect(call.timeoutMs).toBeLessThanOrEqual(500);
    }
  });
});
