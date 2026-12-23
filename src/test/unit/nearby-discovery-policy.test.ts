import {
  DiscoveryDutyMetrics,
  decideDiscovery,
  discoveryProviderAvailability,
  hubDiscoveryPathAllowed,
  NEARBY_REGISTRY_MAX_PEERS,
  NearbyCandidateRegistry,
  type DiscoveryPolicyInput,
} from '../../shared/nearby-discovery-policy';
import { NEARBY_ID_EPOCH_MS, planOfflineGroup, rotatingNearbyId, type NearbyRecord } from '../../shared/nearby-offline';

const T0 = 10 * NEARBY_ID_EPOCH_MS;
const input = (overrides: Partial<DiscoveryPolicyInput> = {}): DiscoveryPolicyInput => ({
  lan: true,
  wifiDirect: true,
  bluetooth: true,
  hubForDiscovery: true,
  roomPeerCount: 0,
  radioPeers: 0,
  groupCandidates: 0,
  inGroup: false,
  ...overrides,
});

describe('discovery provider availability', () => {
  const ready = { permission: true, bluetoothPermission: true, wifiEnabled: true, locationEnabled: true, bluetoothEnabled: true, wifiDirect: true, joinByCredential: true, ble: true };
  const env = (readiness = ready, permissionDenied = false) => ({ nativeBridge: true, readiness, permissionDenied });

  it('marks every provider unsupported in an ordinary browser (web-without-native-bridge)', () => {
    for (const kind of ['cellular', 'lan', 'wifi-direct', 'bluetooth'] as const) {
      expect(discoveryProviderAvailability(kind, true, { nativeBridge: false, readiness: null, permissionDenied: false })).toBe('unsupported');
    }
  });

  it('defaults every supported provider on and honors each switch independently', () => {
    for (const kind of ['cellular', 'lan', 'wifi-direct', 'bluetooth'] as const) {
      expect(discoveryProviderAvailability(kind, true, env())).toBe('on');
      expect(discoveryProviderAvailability(kind, false, env())).toBe('off');
    }
  });

  it('disables only the affected provider for missing capability, permission, or radio', () => {
    expect(discoveryProviderAvailability('wifi-direct', true, env({ ...ready, joinByCredential: false }))).toBe('unsupported');
    expect(discoveryProviderAvailability('bluetooth', true, env({ ...ready, joinByCredential: false }))).toBe('unsupported');
    expect(discoveryProviderAvailability('lan', true, env({ ...ready, joinByCredential: false }))).toBe('on');
    expect(discoveryProviderAvailability('bluetooth', true, env({ ...ready, ble: false }))).toBe('unsupported');
    expect(discoveryProviderAvailability('wifi-direct', true, env({ ...ready, ble: false }))).toBe('on');
    expect(discoveryProviderAvailability('wifi-direct', true, env(ready, true))).toBe('permission-denied');
    expect(discoveryProviderAvailability('wifi-direct', true, env({ ...ready, permission: false }))).toBe('permission-denied');
    expect(discoveryProviderAvailability('bluetooth', true, env({ ...ready, bluetoothPermission: false }))).toBe('permission-denied');
    expect(discoveryProviderAvailability('bluetooth', true, env({ ...ready, bluetoothEnabled: false }))).toBe('radio-off');
    expect(discoveryProviderAvailability('wifi-direct', true, env({ ...ready, bluetoothEnabled: false }))).toBe('on');
    expect(discoveryProviderAvailability('lan', true, env({ ...ready, wifiEnabled: false }))).toBe('radio-off');
    expect(discoveryProviderAvailability('cellular', true, env({ ...ready, wifiEnabled: false }))).toBe('on');
  });

  it('Cellular switch off excludes only a cellular-only path', () => {
    expect(hubDiscoveryPathAllowed({ transports: ['cellular'] }, true)).toBe(true);
    expect(hubDiscoveryPathAllowed({ transports: ['cellular'] }, false)).toBe(false);
    expect(hubDiscoveryPathAllowed({ transports: ['wifi'] }, false)).toBe(true);
    expect(hubDiscoveryPathAllowed({ transports: ['wifi', 'cellular'] }, false)).toBe(true);
    expect(hubDiscoveryPathAllowed({ transports: ['ethernet'] }, false)).toBe(true);
    expect(hubDiscoveryPathAllowed(null, false)).toBe(true);
    expect(hubDiscoveryPathAllowed({ connected: false, transports: ['wifi'] }, true)).toBe(false);
    // Android never validated this Wi-Fi, but the hub answers over it (Honor FRD, 2026-12-23).
    expect(hubDiscoveryPathAllowed({ connected: true, validated: false, transports: ['wifi'] }, true)).toBe(true);
  });
});

describe('discovery policy: always looking (owner, 2026-12-23)', () => {
  it('Wi-Fi and Bluetooth search is on in every situation: alone or not, internet or not, in a group or not', () => {
    for (const hubForDiscovery of [true, false]) for (const roomPeerCount of [0, 5]) for (const inGroup of [true, false]) {
      expect(decideDiscovery(input({ hubForDiscovery, roomPeerCount, inGroup })))
        .toMatchObject({ lanNsd: true, bleAdvertise: true, bleScan: true });
    }
  });

  it('Wi-Fi Direct looks all the time without the hub; with it, only once somebody nearby needs it', () => {
    expect(decideDiscovery(input({ hubForDiscovery: false }))).toMatchObject({ stage: 'offline-searching', wifiDirectDiscovery: true, groupFormation: false });
    expect(decideDiscovery(input({ hubForDiscovery: false, radioPeers: 1, groupCandidates: 1 }))).toMatchObject({ stage: 'offline-peers', groupFormation: true });
    expect(decideDiscovery(input())).toMatchObject({ stage: 'online-singleton', wifiDirectDiscovery: false });
  });

  it('measures per-provider commanded duty without payload or identity data', () => {
    const metrics = new DiscoveryDutyMetrics(T0);
    metrics.record({ lanNsd: false, bleAdvertise: true, bleScan: true, wifiDirectDiscovery: false }, T0);
    metrics.record({ lanNsd: true, bleAdvertise: true, bleScan: false, wifiDirectDiscovery: true }, T0 + 30_000);
    const snapshot = metrics.snapshot(T0 + 90_000);
    expect(snapshot.elapsedMs).toBe(90_000);
    expect(snapshot.providers.bleAdvertise).toMatchObject({ active: true, activeMs: 90_000, dutyCycle: 1, starts: 1 });
    expect(snapshot.providers.bleScan).toMatchObject({ active: false, activeMs: 30_000, starts: 1 });
    expect(snapshot.providers.lanNsd).toMatchObject({ active: true, activeMs: 60_000, starts: 1 });
    expect(snapshot.providers.wifiDirectDiscovery).toMatchObject({ active: true, activeMs: 60_000, starts: 1 });
  });

  it('second same-room member online: LAN NSD stays on, no Wi-Fi Direct while nobody needs it', () => {
    expect(decideDiscovery(input({ roomPeerCount: 1 }))).toMatchObject({ stage: 'online-peers', lanNsd: true, wifiDirectDiscovery: false, groupFormation: false });
    // An online phone near another online phone: no candidate (the hub is their route).
    expect(decideDiscovery(input({ roomPeerCount: 1, radioPeers: 1, groupCandidates: 0 }))).toMatchObject({ wifiDirectDiscovery: false, groupFormation: false });
  });

  it('network-free: an online phone links with an offline same-room phone to exchange Talks', () => {
    const decision = decideDiscovery(input({ radioPeers: 1, groupCandidates: 1 }));
    expect(decision).toMatchObject({ stage: 'online-peers', wifiDirectDiscovery: true, groupFormation: true, lanNsd: true });
  });

  it('unknown roster keeps LAN on (older callers)', () => {
    expect(decideDiscovery(input({ roomPeerCount: null })).lanNsd).toBe(true);
  });

  it('no empty Wi-Fi Direct group: never group formation without a candidate, in any stage', () => {
    for (const hub of [true, false]) {
      for (const radioPeers of [0, 3]) {
        expect(decideDiscovery(input({ hubForDiscovery: hub, radioPeers, groupCandidates: 0 })).groupFormation).toBe(false);
      }
    }
  });

  it('a switched-off provider never runs', () => {
    const decision = decideDiscovery(input({ hubForDiscovery: false, lan: false, bluetooth: false, wifiDirect: false, radioPeers: 2, groupCandidates: 2 }));
    expect(decision).toMatchObject({ lanNsd: false, bleAdvertise: false, bleScan: false, wifiDirectDiscovery: false, groupFormation: false });
  });
});

describe('NearbyCandidateRegistry', () => {
  const ROOM = 'a'.repeat(32);
  const registry = () => new NearbyCandidateRegistry({ ttlMs: 90_000, lanTtlMs: 20 * 60_000 });
  const rec = (id: string, overrides: Partial<NearbyRecord> = {}): NearbyRecord => ({ id, port: 8088, joinByCredential: true, hostScore: 1, seenAt: T0, ...overrides });

  it('merges LAN, BLE and DNS-SD sightings of one rotating id into one logical peer', () => {
    const r = registry();
    r.observe({ source: 'lan', discoveryId: 'cccccccccccc', seenAt: T0, roomVerified: false, route: 'http://192.168.1.5:8088/gun' });
    r.observe({ source: 'ble', discoveryId: 'cccccccccccc', seenAt: T0, roomVerified: true, record: rec('cccccccccccc') });
    r.observe({ source: 'dns-sd', discoveryId: 'cccccccccccc', seenAt: T0, roomVerified: true, route: 'aa:bb:cc:dd:ee:ff', record: rec('cccccccccccc') });
    const peers = r.list(T0);
    expect(peers).toHaveLength(1);
    expect(peers[0]).toMatchObject({ onLan: true, eligible: true });
    expect(peers[0]!.sources.sort()).toEqual(['ble', 'dns-sd', 'lan']);
    expect(r.freshCount(T0)).toBe(1);
  });

  it('binds rotating ids to SEA identity from the signed roster and merges across id epochs', async () => {
    const r = registry();
    const oldId = await rotatingNearbyId('peer-pub', T0 - NEARBY_ID_EPOCH_MS, ROOM);
    const newId = await rotatingNearbyId('peer-pub', T0, ROOM);
    expect(oldId).not.toBe(newId);
    // LAN saw the previous epoch's id; BLE now reports the new one — before the roster is known
    // they look like two phones.
    r.observe({ source: 'lan', discoveryId: oldId, seenAt: T0 - 1_000, roomVerified: false, route: 'http://192.168.1.5:8088/gun' });
    r.observe({ source: 'ble', discoveryId: newId, seenAt: T0, roomVerified: false, record: rec(newId) });
    expect(r.list(T0)).toHaveLength(2);
    r.bindRoster(['peer-pub', 'someone-else'], ROOM, T0);
    const peers = r.list(T0);
    expect(peers).toHaveLength(1);
    expect(peers[0]).toMatchObject({ key: 'sea:peer-pub', seaPub: 'peer-pub', onLan: true, eligible: true });
    // So the phone is already on the LAN under either id: no Wi-Fi Direct group is needed.
    expect(r.lanIds(T0).has(newId)).toBe(true);
  });

  it('hides a stale unbound LAN id that resolves to a roster-bound phone address (OPEN-50)', async () => {
    const r = registry();
    const liveId = await rotatingNearbyId('peer-pub', T0, ROOM);
    const route = 'http://192.168.1.5:8088/gun';
    // A killed earlier process left `999999999999` in the mDNS cache; it resolves to the same phone.
    r.observe({ source: 'lan', discoveryId: '999999999999', seenAt: T0, roomVerified: false, route });
    r.observe({ source: 'lan', discoveryId: liveId, seenAt: T0, roomVerified: false, route });
    r.observe({ source: 'lan', discoveryId: '888888888888', seenAt: T0, roomVerified: false, route: 'http://192.168.1.9:8088/gun' });
    expect(r.list(T0)).toHaveLength(3);
    r.bindRoster(['peer-pub'], ROOM, T0);
    const ids = r.list(T0).map((peer) => peer.discoveryIds[0]);
    expect(ids.sort()).toEqual(['888888888888', liveId].sort());
    expect(r.lanIds(T0).has('999999999999')).toBe(false);
  });

  it('a prefix-only (legacy) sighting of an unknown phone is never eligible for a group', () => {
    const r = registry();
    r.observe({ source: 'ble', discoveryId: 'dddddddddddd', seenAt: T0, roomVerified: false, record: rec('dddddddddddd') });
    expect(r.list(T0)[0]!.eligible).toBe(false);
    expect(r.eligibleRecords(T0)).toEqual([]);
    expect(r.freshCount(T0)).toBe(1);
  });

  it('expires radio sightings and LAN sightings on their own clocks', () => {
    const r = registry();
    r.observe({ source: 'ble', discoveryId: 'eeeeeeeeeeee', seenAt: T0, roomVerified: true, record: rec('eeeeeeeeeeee') });
    r.observe({ source: 'lan', discoveryId: 'ffffffffffff', seenAt: T0, roomVerified: false });
    r.prune(T0 + 90_001);
    expect(r.list(T0 + 90_001).map((peer) => peer.discoveryIds[0])).toEqual(['ffffffffffff']);
    r.prune(T0 + 20 * 60_000 + 1);
    expect(r.list(T0 + 20 * 60_000 + 1)).toEqual([]);
  });

  it('stays bounded by the room capacity under a flood of sightings (over-C crowd)', () => {
    const r = registry();
    for (let i = 0; i < NEARBY_REGISTRY_MAX_PEERS + 250; i += 1) {
      r.observe({ source: 'ble', discoveryId: i.toString(16).padStart(12, '0'), seenAt: T0 + i, roomVerified: true });
    }
    expect(r.list(T0).length).toBe(NEARBY_REGISTRY_MAX_PEERS);
  });

  it('three or more eligible phones elect exactly one host', () => {
    const ids = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc', 'dddddddddddd'];
    const plans = ids.map((id) => planOfflineGroup({
      self: { id, canHost: true, joinByCredential: true, hostScore: 1 },
      records: ids.filter((other) => other !== id).map((other) => rec(other, { roomVerified: true })),
      lanIds: new Set(),
      now: T0,
    }));
    expect(plans.filter((plan) => plan.action === 'host')).toHaveLength(1);
    expect(plans.filter((plan) => plan.action === 'wait')).toHaveLength(ids.length - 1);
  });
});
