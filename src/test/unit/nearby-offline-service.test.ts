import { deriveOfflineGroupCredentials, encodeBlePresence, encodeNearbyTxt, rotatingNearbyId } from '../../shared/nearby-offline';
import { activeRoomScope, BASELINE_ROOM_PROTOCOL_CHECKPOINT } from '../../shared/active-exchange-room';
import { NearbyOfflineService, type NearbyOfflineBridge } from '../../node-app/nearby-offline-service';
import type { NearbySightings } from '../../node-app/nearby-close-people';
import type { NearbyReadinessGap } from '../../shared/nearby-local-search';
import type { WifiDirectNative, WifiDirectNativeState } from '../../shared/wifi-direct-link';
import type { WifiDirectGroupCredentials } from '../../shared/wifi-direct-link';

class FakeNative implements WifiDirectNative {
  state: WifiDirectNativeState = { state: 'idle' };
  joinByCredential = true;
  permission = true;
  created: WifiDirectGroupCredentials[] = [];
  joined: WifiDirectGroupCredentials[] = [];
  left = 0;
  permissionRequests = 0;
  private listeners = new Set<(state: WifiDirectNativeState) => void>();
  capabilities() { return { wifiDirect: true, joinByCredential: this.joinByCredential, hostScore: 1 }; }
  async requestPermission() { this.permissionRequests += 1; return this.permission; }
  createGroup(credentials: WifiDirectGroupCredentials) { this.created.push(credentials); this.set({ state: 'forming' }); }
  joinGroup(credentials: WifiDirectGroupCredentials) { this.joined.push(credentials); this.set({ state: 'joining' }); }
  leaveGroup() { this.left += 1; this.set({ state: 'idle' }); }
  getState() { return this.state; }
  onState(listener: (state: WifiDirectNativeState) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  set(state: WifiDirectNativeState) { this.state = state; for (const listener of this.listeners) listener(state); }
}

type Readiness = { permission: boolean; wifiEnabled: boolean; wifiJoining?: boolean; locationEnabled: boolean; bluetoothPermission?: boolean; bluetoothEnabled?: boolean };

function fakeBridge(readiness: Readiness = { permission: true, wifiEnabled: true, locationEnabled: true }) {
  const calls: string[] = [];
  const advertised: Array<Record<string, string>> = [];
  const bridge: NearbyOfflineBridge = {
    startLanDiscovery: (port, id, roomTokenPrefix) => { calls.push(`lan:${port}:${id}:${roomTokenPrefix}`); },
    stopLanDiscovery: () => { calls.push('lan-stop'); },
    advertiseWifiDirectService: (txt) => { advertised.push(JSON.parse(txt)); },
    startWifiDirectServiceDiscovery: () => { calls.push('wd-start'); },
    stopWifiDirectServiceDiscovery: () => { calls.push('wd-stop'); },
    nearbyReadiness: () => JSON.stringify(readiness),
    startBlePresence: (payload, scan) => { calls.push(`ble:${payload}${scan ? '' : ':no-scan'}`); },
    stopBlePresence: () => { calls.push('ble-stop'); },
  };
  return { bridge, calls, advertised };
}

const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
const relayServer = { urls: ['turn:127.0.0.1:3478?transport=udp'], username: 'u', credential: 'c' };
const hostGroup = { networkName: 'DIRECT-ab-IinPublic', passphrase: '0123456789abcdef0123456789abcdef', frequencyMhz: 5765 };
const TEST_ROOM_SCOPE = activeRoomScope({
  version: 1,
  roomId: 'test-room',
  enteredAt: new Date(1_000_000).toISOString(),
  transitionId: 'test',
  neighborLimit: 12,
  exchangeState: 'active',
  ...BASELINE_ROOM_PROTOCOL_CHECKPOINT,
}, 1_000_000);
const TEST_GROUP_CREDENTIALS = deriveOfflineGroupCredentials(TEST_ROOM_SCOPE, 1_000_000);
const scopedTxt = (input: Parameters<typeof encodeNearbyTxt>[0]) => encodeNearbyTxt({ ...input, roomToken: TEST_ROOM_SCOPE.roomToken });
const scopedBle = (input: Parameters<typeof encodeBlePresence>[0]) => encodeBlePresence({ ...input, roomToken: TEST_ROOM_SCOPE.roomToken });

// A test that fails before its own dispose() would leave the service's tick interval running and
// keep Jest from ever exiting (a `jest src/test/unit/nearby-offline` hung for a day, 2026-12-05).
const liveServices = new Set<NearbyOfflineService>();
afterEach(() => {
  for (const service of liveServices) {
    if (!(service as unknown as { disposed: boolean }).disposed) service.dispose();
  }
  liveServices.clear();
});

function setup(options: { hubReachable?: boolean; readiness?: Readiness; wifiDirectAllowed?: boolean; roomPeers?: { count: number; pubs: string[] } | null; tickMs?: number } = {}) {
  const events = new EventTarget();
  const native = new FakeNative();
  const { bridge, calls, advertised } = fakeBridge(options.readiness);
  const gunPeers: string[] = [];
  const iceServers: Array<RTCIceServer | null> = [];
  const relayStarts: string[] = [];
  const gaps: NearbyReadinessGap[] = [];
  const sightings: NearbySightings[] = [];
  let now = 1_000_000;
  let hubReachable = options.hubReachable ?? false;
  let hubChecks = 0;
  let roomPeers = options.roomPeers;
  const service = new NearbyOfflineService({
    localPub: 'local-pub',
    getRoomScope: () => TEST_ROOM_SCOPE,
    port: 8088,
    bridge,
    native,
    localRelay: { start: async (address) => { relayStarts.push(address); return relayServer; }, stop: async () => undefined },
    addGunPeer: (url) => gunPeers.push(url),
    setLocalLinkIceServer: (server) => iceServers.push(server),
    hubReachable: async () => { hubChecks += 1; return hubReachable; },
    requestPermission: () => native.requestPermission(),
    wifiDirectAllowed: options.wifiDirectAllowed ?? true,
    ...(options.roomPeers !== undefined ? { getRoomPeers: () => roomPeers ?? null } : {}),
    onReadinessGap: (gap) => gaps.push(gap),
    onSightings: (heard) => sightings.push(heard),
    events,
    now: () => now,
    tickMs: options.tickMs ?? 60_000_000,
    random: () => 0,
  });
  liveServices.add(service);
  return {
    service, events, native, calls, advertised, gunPeers, iceServers, relayStarts, gaps, sightings,
    hubChecks: () => hubChecks,
    setHub: (value: boolean) => { hubReachable = value; },
    setRoomPeers: (value: { count: number; pubs: string[] } | null) => { roomPeers = value; },
    advance: (ms: number) => { now += ms; },
    tick: () => (service as unknown as { tick(): Promise<void> }).tick(),
    emitLan: (transportId: string, endpoint: string, roomTokenPrefix = TEST_ROOM_SCOPE.roomToken.slice(0, 8)) => events.dispatchEvent(new CustomEvent('iinpublic-nearby-candidate', {
      detail: { source: 'mdns', transportId, endpoint, capabilities: ['ip', 'gun-websocket', `room-token:${roomTokenPrefix}`] },
    })),
    emitPeers: (peers: Array<{ address: string; groupOwner: boolean; type: string }>) => events.dispatchEvent(new CustomEvent('iinpublic-nearby-wd-peers', { detail: { peers } })),
    emitBle: (payload: string) => events.dispatchEvent(new CustomEvent('iinpublic-nearby-ble', { detail: { payload, rssi: -50 } })),
    emitRecord: (txt: Record<string, string>) => events.dispatchEvent(new CustomEvent('iinpublic-nearby-wd-service', { detail: { deviceAddress: 'aa:bb:cc:dd:ee:ff', txt } })),
  };
}

describe('NearbyOfflineService', () => {
  it('checks every 5 s offline but only every 30 s while the hub is reachable (OPEN-124)', async () => {
    jest.useFakeTimers();
    try {
      const t = setup({ hubReachable: true, tickMs: 5_000 });
      await t.service.start();
      expect((t.service as any).lastDecision?.stage).toBe('online-peers');
      // Count the checks the timer starts (each one reads the bridge and asks the node about the hub).
      const internals = t.service as unknown as { tick: () => Promise<void>; lastTickAt: number; hubOnline: boolean };
      let ticks = 0;
      internals.tick = async () => { ticks += 1; internals.lastTickAt = (t.service as any).now(); };
      const step = (n: number) => { for (let i = 0; i < n; i += 1) { t.advance(5_000); jest.advanceTimersByTime(5_000); } };
      step(12);
      expect(ticks).toBe(2); // 60 s online: every 30 s, not every 5 s
      internals.hubOnline = false;
      ticks = 0;
      step(3);
      expect(ticks).toBe(3); // offline: every 5 s
      t.service.dispose();
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves a room group from an earlier room token so the current group can form', async () => {
    const t = setup();
    // The OS keeps a Wi-Fi Direct group after the app is killed or its data cleared.
    t.native.set({ state: 'owner', networkName: 'DIRECT-iP-364d6efa71ae0ea9', clientCount: 1 });
    await t.service.start();
    expect(t.native.left).toBe(1);
    expect(t.native.state.state).toBe('idle');
    t.service.dispose();
  });

  it('keeps the current room group and other apps\' Wi-Fi Direct groups', async () => {
    const ours = setup();
    ours.native.set({ state: 'owner', networkName: TEST_GROUP_CREDENTIALS.networkName, clientCount: 1 });
    await ours.service.start();
    expect(ours.native.left).toBe(0);
    ours.service.dispose();

    const foreign = setup();
    foreign.native.set({ state: 'client', networkName: 'DIRECT-xy-ScreenMirror' });
    await foreign.service.start();
    expect(foreign.native.left).toBe(0);
    foreign.service.dispose();
  });

  it('starts LAN discovery with the rotating id and, offline, peers Gun with each LAN phone once', async () => {
    const t = setup();
    await t.service.start();
    const id = await rotatingNearbyId('local-pub', 1_000_000, TEST_ROOM_SCOPE.roomToken);
    expect(t.calls).toContain(`lan:8088:${id}:${TEST_ROOM_SCOPE.roomToken.slice(0, 8)}`);
    t.emitLan('cccccccccccc', 'http://192.168.10.71:8088/gun');
    t.emitLan('cccccccccccc', 'http://192.168.10.71:8088/gun');
    t.emitLan(id, 'http://192.168.10.35:8088/gun');
    t.emitLan(`iinpublic-v1-${id}`, 'http://192.168.10.34:8088/gun');
    t.emitLan('dddddddddddd', 'http://8.8.8.8:8088/gun');
    t.emitLan('eeeeeeeeeeee', 'http://192.168.10.72:8088/gun', 'ffffffff');
    expect(t.gunPeers).toEqual(['http://192.168.10.71:8088/gun']);
    t.service.dispose();
  });

  it('says who is close by: phones on this Wi-Fi to call, and people heard over Bluetooth by name (NEAR-1)', async () => {
    const t = setup({ hubReachable: true, roomPeers: { count: 1, pubs: ['bob-pub'] } });
    await t.service.start();
    const bobId = await rotatingNearbyId('bob-pub', 1_000_000, TEST_ROOM_SCOPE.roomToken);
    t.emitLan('cccccccccccc', 'http://192.168.10.71:8088/gun');
    expect(t.sightings.at(-1)).toEqual({ pubs: [], phones: [{ url: 'http://192.168.10.71:8088/gun' }] });
    t.emitBle(scopedBle({ id: bobId, canHost: true, joinByCredential: true, hostScore: 1, hosting: false, online: true }));
    await t.tick();
    expect(t.sightings.at(-1)).toEqual({ pubs: ['bob-pub'], phones: [{ url: 'http://192.168.10.71:8088/gun' }] });
    // Known by name on this Wi-Fi: the call carries it, so nobody asks for a card they have.
    t.emitLan(bobId, 'http://192.168.10.72:8088/gun');
    expect(t.sightings.at(-1)!.phones).toContainEqual({ url: 'http://192.168.10.72:8088/gun', pub: 'bob-pub' });
    // The Wi-Fi switch off: phones on the Wi-Fi no longer count; Bluetooth still does.
    t.service.updateSettings({ wifiDirect: true, bluetooth: true, lan: false });
    for (let i = 0; i < 100 && t.sightings.at(-1)!.phones.length; i += 1) { await new Promise((resolve) => setTimeout(resolve, 5)); await t.tick(); }
    expect(t.sightings.at(-1)).toEqual({ pubs: ['bob-pub'], phones: [] });
    t.advance(2 * 60_000);
    await t.tick();
    expect(t.sightings.at(-1)!.pubs).toEqual([]);
    t.service.dispose();
  });

  it('keeps Wi-Fi Direct off while the hub is reachable', async () => {
    const t = setup({ hubReachable: true });
    await t.service.start();
    expect(t.calls).not.toContain('wd-start');
    expect(t.native.permissionRequests).toBe(0);
    t.service.dispose();
  });

  it('never exposes group credentials or the room capability in diagnostics', async () => {
    const t = setup();
    await t.service.start();
    t.emitRecord(scopedTxt({
      id: '000000000000',
      canHost: true,
      joinByCredential: true,
      hostScore: 3,
      port: 9090,
      group: hostGroup,
    }));
    await t.tick();

    let serialized = JSON.stringify(t.service.getDiagnostics());
    expect(serialized).not.toContain(TEST_GROUP_CREDENTIALS.passphrase);
    expect(serialized).not.toContain(TEST_ROOM_SCOPE.roomToken);
    expect(serialized).toContain('"action":"join"');

    t.native.set({
      state: 'owner',
      networkName: TEST_GROUP_CREDENTIALS.networkName,
      passphrase: TEST_GROUP_CREDENTIALS.passphrase,
      localIp: '192.168.49.1',
    });
    serialized = JSON.stringify(t.service.getDiagnostics());
    expect(serialized).not.toContain(TEST_GROUP_CREDENTIALS.passphrase);
    expect(serialized).toContain(TEST_GROUP_CREDENTIALS.networkName);
    t.service.dispose();
  });

  it('goes offline: asks for permission in context, advertises, and hosts for a peer', async () => {
    const t = setup({ readiness: { permission: false, wifiEnabled: true, locationEnabled: false } });
    await t.service.start();
    expect(t.native.permissionRequests).toBe(1);
    expect(t.calls).toContain('wd-start');
    expect(t.gaps).toEqual(['location']);
    expect(t.advertised.at(-1)).toMatchObject({ v: '1', p: '8088', j: '1' });
    // A peer with a higher id appears: this phone (lower id wins ties) hosts.
    t.emitRecord(scopedTxt({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, port: 8088 }));
    await t.tick();
    expect(t.native.created).toEqual([TEST_GROUP_CREDENTIALS]);
    // Formed: relay on the group address and a host hint is advertised, never credentials.
    t.native.set({ state: 'owner', localIp: '192.168.49.1', ownerIp: '192.168.49.1', clientCount: 0, ...t.native.created[0]!, frequencyMhz: 5765 });
    await flush();
    expect(t.relayStarts).toEqual(['192.168.49.1']);
    expect(t.iceServers.at(-1)).toEqual(relayServer);
    expect(t.advertised.at(-1)).toMatchObject({ h: '1', r: TEST_ROOM_SCOPE.roomToken.slice(0, 8) });
    expect(t.advertised.at(-1)).not.toHaveProperty('n');
    expect(t.advertised.at(-1)).not.toHaveProperty('k');
    t.service.dispose();
    expect(t.native.left).toBe(1);
    expect(t.iceServers.at(-1)).toBeNull();
  });

  it('neither makes nor joins a group while the phone is joining a Wi-Fi network', async () => {
    const readiness: Readiness = { permission: true, wifiEnabled: true, locationEnabled: true, wifiJoining: true };
    const t = setup({ readiness });
    await t.service.start();
    t.emitRecord(scopedTxt({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, port: 8088 }));
    await t.tick();
    expect(t.native.created).toEqual([]);
    // No network after all, or one without the others: now the group is made.
    readiness.wifiJoining = false;
    t.advance(5_000);
    await t.tick();
    expect(t.native.created).toEqual([]); // in a network now: a moment for the hub and the phones there to be found
    t.advance(5_000);
    await t.tick();
    expect(t.native.created).toEqual([TEST_GROUP_CREDENTIALS]);

    const joiner = setup({ readiness: { ...readiness, wifiJoining: true } });
    await joiner.service.start();
    joiner.emitRecord(scopedTxt({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 3, port: 8088, group: hostGroup }));
    await joiner.tick();
    expect(joiner.native.joined).toEqual([]);
  });

  it('does not make the one-way observer compete with the peer it is waiting for', async () => {
    const t = setup();
    await t.service.start();
    // This peer wins the normal election, but never reports that it started hosting. This models
    // A hearing B while B missed A and entered singleton backoff on real hardware.
    const silentWinner = () => t.emitBle(scopedBle({
      id: '000000000000',
      canHost: true,
      joinByCredential: true,
      hostScore: 3,
      hosting: false,
    }));
    silentWinner();
    await t.tick();
    expect(t.native.created).toHaveLength(0);

    t.advance(44_999);
    silentWinner();
    await t.tick();
    expect(t.native.created).toHaveLength(0);

    t.advance(1);
    silentWinner();
    await t.tick();
    expect(t.native.created).toHaveLength(0);
    t.service.dispose();
  });

  it('joins an advertised group and peers Gun with the owner node', async () => {
    const t = setup();
    await t.service.start();
    t.emitRecord(scopedTxt({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 1, port: 9090, group: hostGroup }));
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    t.native.set({ state: 'client', networkName: hostGroup.networkName, localIp: '192.168.49.185', ownerIp: '192.168.49.1' });
    await flush();
    expect(t.gunPeers).toEqual(['http://192.168.49.1:9090/gun']);
    expect(t.relayStarts).toEqual(['192.168.49.185']);
    t.native.set({ state: 'idle', reason: 'group-removed' });
    await flush();
    expect(t.iceServers.at(-1)).toBeNull();
    t.service.dispose();
  });

  it('does not form a group with a phone it already reaches over the LAN', async () => {
    const t = setup();
    await t.service.start();
    t.emitLan('ffffffffffff', 'http://192.168.10.71:8088/gun');
    t.emitRecord(scopedTxt({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, port: 8088 }));
    await t.tick();
    expect(t.native.created).toHaveLength(0);
    t.service.dispose();
  });

  it('reports a denied permission once and stops trying Wi-Fi Direct', async () => {
    const t = setup({ readiness: { permission: false, wifiEnabled: true, locationEnabled: true } });
    t.native.permission = false;
    await t.service.start();
    await t.tick();
    expect(t.gaps).toEqual(['permission']);
    expect(t.native.permissionRequests).toBe(1);
    expect(t.calls).not.toContain('wd-start');
    t.service.dispose();
  });

  it('respects an explicit opt-out of Wi-Fi Direct', async () => {
    const t = setup({ wifiDirectAllowed: false });
    await t.service.start();
    expect(t.calls).not.toContain('wd-start');
    t.service.dispose();
  });

  it('an owner without clients removes its group after a while', async () => {
    const t = setup();
    await t.service.start();
    t.emitRecord(scopedTxt({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, port: 8088 }));
    await t.tick();
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 0, ...t.native.created[0]! });
    await flush();
    await t.tick();
    t.advance(3 * 60_000 + 1);
    await t.tick();
    expect(t.native.left).toBe(1);
    t.service.dispose();
  });

  it('stops Wi-Fi Direct discovery once the hub is back (outside a group)', async () => {
    const t = setup();
    await t.service.start();
    expect(t.calls).toContain('wd-start');
    t.setHub(true);
    await t.tick();
    expect(t.calls).toContain('wd-stop');
    t.service.dispose();
  });
});

describe('NearbyOfflineService BLE presence', () => {
  it.each(['owner', 'client'] as const)('keeps an online %s scanning without restarting BLE on each discovery tick', async (state) => {
    const t = setup({ hubReachable: true, roomPeers: { count: 0, pubs: [] } });
    try {
      await t.service.start();
      t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 0, hosting: false }));
      await t.tick();
      t.native.set({ state, localIp: '192.168.49.1', clientCount: 1, ...TEST_GROUP_CREDENTIALS });
      await flush();
      await t.tick();
      const lastBeacon = t.calls.filter((call) => call.startsWith('ble:')).at(-1);
      expect(lastBeacon).toBeDefined();
      expect(lastBeacon).not.toContain(':no-scan');
      t.calls.length = 0;
      for (let i = 0; i < 3; i += 1) {
        t.advance(1_000);
        await t.tick();
      }
      expect(t.calls.filter((call) => call.startsWith('ble:'))).toEqual([]);
      // Without the hub the group member goes on looking for the next person too.
      t.setHub(false);
      await t.tick();
      expect(t.calls.some((call) => call.endsWith(':no-scan'))).toBe(false);
    } finally {
      t.service.dispose();
    }
  });

  it('advertises BLE presence while offline and flips the hosting bit once it owns a group', async () => {
    const t = setup();
    await t.service.start();
    const id = await rotatingNearbyId('local-pub', 1_000_000, TEST_ROOM_SCOPE.roomToken);
    expect(t.calls).toContain(`ble:${scopedBle({ id, canHost: true, joinByCredential: true, hostScore: 1, hosting: false })}`);
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 0, ...TEST_GROUP_CREDENTIALS });
    await flush();
    // Owner of a group nobody joined yet: advertising as host and still scanning, so it can hear
    // another owner (field 2026-11-09: two owners with scans off never met).
    expect(t.calls.at(-1)).toBe(`ble:${scopedBle({ id, canHost: true, joinByCredential: true, hostScore: 1, hosting: true })}`);
    // Someone joined: still looking for the next one.
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 1, ...TEST_GROUP_CREDENTIALS });
    await flush();
    expect(t.calls.at(-1)).toBe(`ble:${scopedBle({ id, canHost: true, joinByCredential: true, hostScore: 1, hosting: true })}`);
    t.service.dispose();
    expect(t.calls).toContain('ble-stop');
  });

  it('two owners settle on one: the higher id leaves its group and joins the other', async () => {
    const t = setup();
    await t.service.start();
    // Both phones hosted before hearing each other (the singleton probe, or a missed hosting flag).
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 0, ...TEST_GROUP_CREDENTIALS });
    await flush();
    t.emitBle(scopedBle({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 0, hosting: true }));
    await t.tick();
    expect(t.native.left).toBe(1);
    expect(t.native.state.state).toBe('idle');
    t.advance(3_001);
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    t.service.dispose();
  });

  it('two owners settle on one: the lower id keeps hosting, whatever the host scores say', async () => {
    const t = setup();
    await t.service.start();
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 0, ...TEST_GROUP_CREDENTIALS });
    await flush();
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 3, hosting: true }));
    await t.tick();
    expect(t.native.left).toBe(0);
    expect(t.native.joined).toEqual([]);
    t.service.dispose();
  });

  it('the owner that keeps hosting yields after a minute to a rival that never leaves (it cannot hear us), even with clients', async () => {
    const t = setup();
    await t.service.start();
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 2, ...TEST_GROUP_CREDENTIALS });
    await flush();
    const rival = () => t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, hosting: true }));
    rival();
    await t.tick();
    t.advance(59_000);
    rival();
    await t.tick();
    expect(t.native.left).toBe(0);
    t.advance(1_000);
    rival();
    await t.tick();
    expect(t.native.left).toBe(1);
    t.advance(3_001);
    rival();
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    t.service.dispose();
  });

  it('keeps hosting when the rival owner leaves within the minute', async () => {
    const t = setup();
    await t.service.start();
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 1, ...TEST_GROUP_CREDENTIALS });
    await flush();
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, hosting: true }));
    await t.tick();
    t.advance(30_000);
    // The rival left its group and is now an ordinary (joining) phone.
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, hosting: false }));
    await t.tick();
    t.advance(40_000);
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, hosting: false }));
    await t.tick();
    expect(t.native.left).toBe(0);
    t.service.dispose();
  });

  it('keeps its group through the day change and leaves it a day later (native-app/30, 2026-12-04)', async () => {
    const t = setup();
    t.native.set({ state: 'owner', networkName: TEST_GROUP_CREDENTIALS.networkName, clientCount: 1 });
    await t.service.start();
    // Every phone used to leave a working group on each 15-minute token change.
    t.advance(20 * 60_000);
    await t.tick();
    t.advance(24 * 60 * 60_000);
    await t.tick();
    expect(t.native.left).toBe(0);
    t.advance(24 * 60 * 60_000);
    await t.tick();
    expect(t.native.left).toBe(1);
    t.service.dispose();
  });

  it('joins a host whose group is on yesterday\'s credentials', async () => {
    const t = setup();
    await t.service.start();
    t.advance(24 * 60 * 60_000);
    t.emitBle(scopedBle({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 1, hosting: true, groupAge: 1 }));
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    t.service.dispose();
  });

  it('joins the room-scoped rotating group when a BLE peer says it is hosting', async () => {
    const t = setup();
    await t.service.start();
    t.emitBle(scopedBle({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 1, hosting: true }));
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    t.service.dispose();
  });

  it('hosts the room-scoped rotating group when it wins the election against a BLE peer', async () => {
    const t = setup();
    await t.service.start();
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, hosting: false }));
    await t.tick();
    expect(t.native.created).toEqual([TEST_GROUP_CREDENTIALS]);
    t.service.dispose();
  });

  it('reports Bluetooth switched off', async () => {
    const t = setup({ readiness: { permission: true, wifiEnabled: true, locationEnabled: true, bluetoothEnabled: false } });
    await t.service.start();
    expect(t.gaps).toEqual(['bluetooth']);
    t.service.dispose();
  });
});

describe('NearbyOfflineService Wi-Fi-only fallback', () => {
  const phone = (address: string, groupOwner = false) => ({ address, groupOwner, type: '10-0050F204-5' });

  it('uses a visible owner only to attempt the current room-derived credential', async () => {
    const t = setup();
    await t.service.start();
    t.emitPeers([phone('aa:bb:cc:00:00:01', true)]);
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    expect(t.native.created).toHaveLength(0);
    t.service.dispose();
  });

  it('after a failed join with today\'s credentials, tries yesterday\'s, then cools down', async () => {
    const t = setup();
    await t.service.start();
    const yesterday = deriveOfflineGroupCredentials(TEST_ROOM_SCOPE, 1_000_000, 1);
    const attempt = async () => {
      t.emitPeers([phone('aa:bb:cc:00:00:01', true)]);
      await t.tick();
    };
    await attempt();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    t.native.set({ state: 'failed', reason: 'join-timeout' });
    await flush();
    t.advance(25_000);
    await attempt();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS, yesterday]);
    t.native.set({ state: 'failed', reason: 'join-timeout' });
    await flush();
    t.advance(25_000);
    await attempt();
    expect(t.native.joined).toHaveLength(2);
    t.service.dispose();
  });

  it('never hosts or joins from an unverified non-owner sighting', async () => {
    const t = setup();
    await t.service.start();
    const emitRawPeer = () => t.emitPeers([phone('aa:bb:cc:00:00:01')]);
    emitRawPeer();
    await t.tick();
    t.advance(45_000);
    emitRawPeer();
    await t.tick();
    expect(t.native.joined).toHaveLength(0);
    expect(t.native.created).toHaveLength(0);
    t.service.dispose();
  });

  it('a visible owner is tried before hosting a second group (Bluetooth-off phone, native-app/30 2026-12-04)', async () => {
    const t = setup();
    await t.service.start();
    // This phone hears a non-hosting room peer (it would win the election) but not the host's
    // record — only the host's bare Wi-Fi Direct sighting.
    const emit = () => {
      t.emitPeers([phone('aa:bb:cc:00:00:01', true)]);
      t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, hosting: false }));
    };
    emit();
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    expect(t.native.created).toHaveLength(0);
    t.service.dispose();
  });

  it('a phone waiting on the elected peer joins a visible owner instead of waiting forever', async () => {
    const t = setup();
    await t.service.start();
    // The elected winner already joined the owner as a client, so its record never says hosting.
    t.emitPeers([phone('aa:bb:cc:00:00:01', true)]);
    t.emitBle(scopedBle({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 3, hosting: false }));
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    expect(t.native.created).toHaveLength(0);
    t.service.dispose();
  });

  it('hosts after a visible owner refused both days\' credentials (not a room group)', async () => {
    const t = setup();
    await t.service.start();
    const emit = () => {
      t.emitPeers([phone('aa:bb:cc:00:00:01', true)]);
      t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 1, hosting: false }));
    };
    for (let i = 0; i < 2; i += 1) {
      emit();
      await t.tick();
      t.native.set({ state: 'failed', reason: 'join-timeout' });
      await flush();
      t.advance(25_000);
    }
    expect(t.native.joined).toHaveLength(2);
    emit();
    await t.tick();
    expect(t.native.created).toEqual([TEST_GROUP_CREDENTIALS]);
    t.service.dispose();
  });
});

describe('NearbyOfflineService back online', () => {
  it('leaves the offline group after the hub has been reachable for a minute', async () => {
    const t = setup();
    await t.service.start();
    t.native.set({ state: 'client', localIp: '192.168.49.185', ownerIp: '192.168.49.1', ...TEST_GROUP_CREDENTIALS });
    await flush();
    t.setHub(true);
    await t.tick();
    expect(t.native.left).toBe(0);
    t.advance(60_000);
    await t.tick();
    expect(t.native.left).toBe(1);
    expect(t.calls).toContain('wd-stop');
    t.service.dispose();
  });

  it('keeps a group that is not the offline group', async () => {
    const t = setup({ hubReachable: true });
    await t.service.start();
    t.native.set({ state: 'owner', localIp: '192.168.49.1', networkName: 'DIRECT-ab-IinPublic', passphrase: 'x'.repeat(32) });
    await flush();
    await t.tick();
    t.advance(120_000);
    await t.tick();
    expect(t.native.left).toBe(0);
    t.service.dispose();
  });
});

describe('NearbyOfflineService settings switches and status', () => {
  it('reports a denied Wi-Fi Direct permission and resumes after Android Settings grants it', async () => {
    const readiness: Readiness = { permission: false, wifiEnabled: true, locationEnabled: true };
    const t = setup({ readiness });
    t.native.permission = false;
    await t.service.start();
    expect(t.service.getStatus()).toEqual({ kind: 'blocked', gap: 'permission', lanPhones: 0 });
    expect(t.calls).not.toContain('wd-start');
    readiness.permission = true;
    await t.tick();
    expect(t.calls).toContain('wd-start');
    expect(t.service.getStatus().kind).toBe('searching');
    t.service.dispose();
  });

  it('waits for Wi-Fi and Location instead of claiming to search with those radios off', async () => {
    const readiness: Readiness = { permission: true, wifiEnabled: false, locationEnabled: true };
    const t = setup({ readiness });
    await t.service.start();
    expect(t.service.getStatus()).toEqual({ kind: 'blocked', gap: 'wifi', lanPhones: 0 });
    expect(t.calls).not.toContain('wd-start');
    readiness.wifiEnabled = true;
    readiness.locationEnabled = false;
    await t.tick();
    expect(t.service.getStatus()).toEqual({ kind: 'blocked', gap: 'location', lanPhones: 0 });
    expect(t.calls).not.toContain('wd-start');
    readiness.locationEnabled = true;
    await t.tick();
    expect(t.calls).toContain('wd-start');
    t.service.dispose();
  });

  it('can use Wi-Fi Direct without the optional Bluetooth permission', async () => {
    const t = setup({ readiness: { permission: true, bluetoothPermission: false, wifiEnabled: true, locationEnabled: true } });
    await t.service.start();
    expect(t.calls).toContain('wd-start');
    expect(t.calls.some((call) => call.startsWith('ble:'))).toBe(false);
    t.service.dispose();
  });

  it('turning Wi-Fi Direct off leaves the offline group and stops discovery right away', async () => {
    const t = setup();
    await t.service.start();
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 2, ...TEST_GROUP_CREDENTIALS });
    await flush();
    expect(t.service.getStatus()).toEqual({ kind: 'wifi-direct', online: false, hosting: true, phones: 2, lanPhones: 0 });
    t.service.updateSettings({ wifiDirect: false, bluetooth: true });
    expect(t.native.left).toBe(1);
    expect(t.calls).toContain('wd-stop');
    expect(t.service.getStatus().kind).toBe('off');
    // Stays off on later ticks even while offline.
    const before = t.calls.length;
    await t.tick();
    expect(t.calls.slice(before)).not.toContain('wd-start');
    t.service.dispose();
  });

  it('turning Bluetooth off stops the beacon but keeps Wi-Fi discovery', async () => {
    const t = setup();
    await t.service.start();
    t.service.updateSettings({ wifiDirect: true, bluetooth: false });
    expect(t.calls.at(-1)).not.toMatch(/^ble:/);
    expect(t.calls).toContain('ble-stop');
    expect(t.calls).not.toContain('wd-stop');
    t.service.dispose();
  });

  it('reports searching while offline, standby while online, and LAN phones', async () => {
    const offline = setup();
    await offline.service.start();
    expect(offline.service.getStatus()).toEqual({ kind: 'searching', lanPhones: 0 });
    offline.service.dispose();
    const online = setup({ hubReachable: true });
    await online.service.start();
    online.emitLan('cccccccccccc', 'http://192.168.10.71:8088/gun');
    expect(online.service.getStatus()).toEqual({ kind: 'standby', lanPhones: 1 });
    online.service.dispose();
  });
});

describe('NearbyOfflineService on Android 7–9', () => {
  it('never starts offline Wi-Fi Direct (no prompt, no scanning, no group)', async () => {
    const t = setup();
    t.native.joinByCredential = false;
    await t.service.start();
    t.emitBle(scopedBle({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 1, hosting: true }));
    await t.tick();
    expect(t.native.permissionRequests).toBe(0);
    expect(t.calls).not.toContain('wd-start');
    expect(t.native.joined).toHaveLength(0);
    expect(t.native.created).toHaveLength(0);
    t.service.dispose();
  });
});

describe('NearbyOfflineService join retry', () => {
  it('retries a failed join even while native keeps re-sending the failed state', async () => {
    const t = setup();
    await t.service.start();
    const host = () => t.emitBle(scopedBle({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 1, hosting: true }));
    host();
    await t.tick();
    expect(t.native.joined).toHaveLength(1);
    t.native.set({ state: 'failed', reason: 'join-timeout' });
    await flush();
    for (let i = 0; i < 3; i += 1) {
      t.advance(10_000);
      t.native.set({ state: 'failed', reason: 'join-timeout' });
      await flush();
      host();
      await t.tick();
    }
    expect(t.native.joined.length).toBeGreaterThanOrEqual(2);
    t.service.dispose();
  });
});

describe('NearbyOfflineService keeps Gun peers alive', () => {
  it('online, sees LAN phones but leaves their Gun links to the hub until the hub is lost', async () => {
    const t = setup({ hubReachable: true });
    await t.service.start();
    t.emitLan('cccccccccccc', 'http://192.168.10.71:8088/gun');
    expect(t.service.getStatus()).toEqual({ kind: 'standby', lanPhones: 1 });
    await t.tick();
    expect(t.gunPeers).toEqual([]);
    t.setHub(false);
    await t.tick();
    expect(t.gunPeers).toEqual(['http://192.168.10.71:8088/gun']);
    t.setHub(true);
    await t.tick();
    t.gunPeers.length = 0;
    await t.tick();
    expect(t.gunPeers).toEqual([]);
    t.service.dispose();
  });

  it('re-asserts LAN peers and the group owner every tick, but not a stale group URL', async () => {
    const t = setup();
    await t.service.start();
    t.emitLan('cccccccccccc', 'http://192.168.10.71:8088/gun');
    t.native.set({ state: 'client', localIp: '192.168.49.185', ownerIp: '192.168.49.1', ...TEST_GROUP_CREDENTIALS });
    await flush();
    t.gunPeers.length = 0;
    await t.tick();
    expect(t.gunPeers.sort()).toEqual(['http://192.168.10.71:8088/gun', 'http://192.168.49.1:8088/gun']);
    t.native.set({ state: 'idle', reason: 'group-removed' });
    await flush();
    t.gunPeers.length = 0;
    await t.tick();
    expect(t.gunPeers).toEqual(['http://192.168.10.71:8088/gun']);
    t.service.dispose();
  });
});

describe('NearbyOfflineService staged discovery', () => {
  const legacyBle = (id: string, hosting = false) => `02${id}${TEST_ROOM_SCOPE.roomToken.slice(0, 8)}${(hosting ? 1 : 0 | 2 | 4).toString(16).padStart(2, '0')}`;

  it('LAN NSD runs whether or not the hub knows anybody else', async () => {
    const t = setup({ hubReachable: true, roomPeers: { count: 0, pubs: [] } });
    await t.service.start();
    expect(t.calls.filter((call) => call.startsWith('lan:'))).toHaveLength(1);
    t.setRoomPeers({ count: 1, pubs: ['peer-pub'] });
    await t.tick();
    t.setRoomPeers({ count: 0, pubs: [] });
    await t.tick();
    expect(t.calls.filter((call) => call.startsWith('lan:'))).toHaveLength(1);
    expect(t.calls).not.toContain('lan-stop');
    t.service.dispose();
  });

  it('online with permission: advertises an online-flagged beacon, never Wi-Fi Direct', async () => {
    const t = setup({ hubReachable: true, roomPeers: { count: 0, pubs: [] } });
    await t.service.start();
    const ble = t.calls.filter((call) => call.startsWith('ble:'));
    expect(ble).toHaveLength(1);
    const flags = parseInt(ble[0]!.slice(4 + 22, 4 + 24), 16);
    expect(flags & 16).toBe(16);
    expect(t.calls).not.toContain('wd-start');
    expect(t.native.permissionRequests).toBe(0);
    t.service.dispose();
  });

  it('online without a granted permission: no beacon and no prompt', async () => {
    const t = setup({ hubReachable: true, readiness: { permission: false, wifiEnabled: true, locationEnabled: true } });
    await t.service.start();
    expect(t.calls.some((call) => call.startsWith('ble:'))).toBe(false);
    expect(t.native.permissionRequests).toBe(0);
    t.service.dispose();
  });

  it('a lone offline phone never stops looking, and hosts for a bounded time so others can find it', async () => {
    const t = setup({ roomPeers: { count: 0, pubs: [] } });
    await t.service.start();
    expect(t.calls).toContain('wd-start');
    t.advance(30_000);
    await t.tick();
    expect(t.service.getStatus().kind).toBe('searching');
    expect(t.native.created).toHaveLength(0);
    t.advance(30_000);
    await t.tick();
    expect(t.calls).not.toContain('wd-stop');
    expect(t.calls.some((call) => call.endsWith(':no-scan'))).toBe(false);
    expect(t.native.created).toEqual([TEST_GROUP_CREDENTIALS]);
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 0, ...TEST_GROUP_CREDENTIALS });
    await flush();
    await t.tick();
    t.advance(60_000);
    await t.tick();
    expect(t.native.left).toBe(1);
    t.service.dispose();
  });

  it('never forms a group for a prefix-only (legacy) sighting of an unknown phone', async () => {
    const t = setup({ roomPeers: { count: 0, pubs: [] } });
    await t.service.start();
    t.emitBle(legacyBle('000000000000'));
    t.emitBle(legacyBle('ffffffffffff', true));
    await t.tick();
    expect(t.native.created).toHaveLength(0);
    expect(t.native.joined).toHaveLength(0);
    t.service.dispose();
  });

  it('a roster-bound legacy sighting is eligible (mixed-release window)', async () => {
    const peerId = await rotatingNearbyId('peer-pub', 1_000_000, TEST_ROOM_SCOPE.roomToken);
    const t = setup({ roomPeers: { count: 1, pubs: ['peer-pub'] } });
    await t.service.start();
    t.emitBle(legacyBle(peerId));
    await t.tick();
    const localId = await rotatingNearbyId('local-pub', 1_000_000, TEST_ROOM_SCOPE.roomToken);
    const expectHost = [localId, peerId].sort()[0] === localId;
    expect(t.native.created).toHaveLength(expectHost ? 1 : 0);
    t.service.dispose();
  });

  it('network-free: an offline phone links with a nearby online phone to exchange Talks', async () => {
    const t = setup({ roomPeers: { count: 0, pubs: [] } });
    await t.service.start();
    // Id 000… outranks any local id, so the online phone is the elected host and we wait for it.
    t.emitBle(scopedBle({ id: '000000000000', canHost: true, joinByCredential: true, hostScore: 3, hosting: true, online: true }));
    await t.tick();
    expect(t.native.joined).toEqual([TEST_GROUP_CREDENTIALS]);
    t.service.dispose();
  });

  it('two online phones never form a Wi-Fi Direct group; the hub is their route', async () => {
    const t = setup({ hubReachable: true, roomPeers: { count: 1, pubs: [] } });
    await t.service.start();
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 0, hosting: false, online: true }));
    await t.tick();
    expect(t.native.created).toHaveLength(0);
    expect(t.calls).not.toContain('wd-start');
    t.service.dispose();
  });

  it('an online phone links with an offline same-room phone it sees nearby, then frees the radio when it leaves', async () => {
    const t = setup({ hubReachable: true, roomPeers: { count: 0, pubs: [] } });
    await t.service.start();
    expect(t.calls).not.toContain('wd-start');
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 0, hosting: false }));
    await t.tick();
    expect(t.calls).toContain('wd-start');
    expect(t.native.created).toEqual([TEST_GROUP_CREDENTIALS]);
    t.native.set({ state: 'owner', localIp: '192.168.49.1', clientCount: 1, ...TEST_GROUP_CREDENTIALS });
    await flush();
    expect(t.service.getStatus()).toMatchObject({ kind: 'wifi-direct', online: true, hosting: true });
    // Still serving: the offline phone's beacon stays fresh.
    t.advance(60_000);
    t.emitBle(scopedBle({ id: 'ffffffffffff', canHost: true, joinByCredential: true, hostScore: 0, hosting: false }));
    await t.tick();
    expect(t.native.left).toBe(0);
    // Gone: its sightings expire, then after the dwell the bridge leaves the group.
    t.advance(120_000);
    await t.tick();
    t.advance(60_000);
    await t.tick();
    expect(t.native.left).toBe(1);
    t.service.dispose();
  });

  it('turning the LAN switch off stops NSD right away', async () => {
    const t = setup({ hubReachable: true, roomPeers: { count: 2, pubs: [] } });
    await t.service.start();
    expect(t.calls.some((call) => call.startsWith('lan:'))).toBe(true);
    t.service.updateSettings({ wifiDirect: true, bluetooth: true, lan: false });
    expect(t.calls).toContain('lan-stop');
    await t.tick();
    expect(t.calls.filter((call) => call.startsWith('lan:'))).toHaveLength(1);
    t.service.dispose();
  });
});
