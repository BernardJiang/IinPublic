import {
  encodeBlePresence,
  encodeNearbyTxt,
  deriveOfflineGroupCredentials,
  offlineGroupAge,
  OFFLINE_GROUP_EPOCH_MS,
  parseBlePresence,
  isPrivateIpv4,
  lanGunPeerUrl,
  NEARBY_ID_EPOCH_MS,
  NEARBY_RECORD_TTL_MS,
  nearbyRoomProof,
  parseNearbyTxt,
  planOfflineGroup,
  planOwnerConflict,
  verifyNearbyTxtProof,
  planWifiOnlyFallback,
  rotatingNearbyId,
  type NearbyRecord,
  type NearbySelf,
} from '../../shared/nearby-offline';
import { activeRoomScope, BASELINE_ROOM_PROTOCOL_CHECKPOINT } from '../../shared/active-exchange-room';

const NOW = 1_000_000;
const self = (overrides: Partial<NearbySelf> = {}): NearbySelf => ({ id: 'bbbbbbbbbbbb', canHost: true, joinByCredential: true, hostScore: 1, ...overrides });
const record = (overrides: Partial<NearbyRecord> = {}): NearbyRecord => ({ id: 'cccccccccccc', port: 8088, joinByCredential: true, hostScore: 1, seenAt: NOW, ...overrides });
const group = { networkName: 'DIRECT-ab-IinPublic', passphrase: '0123456789abcdef0123456789abcdef', frequencyMhz: 5765 };

describe('nearby offline records', () => {
  const roomScope = activeRoomScope({
    version: 1,
    roomId: 'hall-a',
    enteredAt: new Date(NOW).toISOString(),
    transitionId: 'test',
    neighborLimit: 12,
    exchangeState: 'active',
    ...BASELINE_ROOM_PROTOCOL_CHECKPOINT,
  }, NOW);

  it('round-trips a TXT record without exposing group credentials', () => {
    const plain = encodeNearbyTxt({ ...self(), port: 8088 });
    expect(parseNearbyTxt(plain, NOW, 'aa:bb')).toEqual({ id: 'bbbbbbbbbbbb', port: 8088, joinByCredential: true, hostScore: 1, seenAt: NOW, deviceAddress: 'aa:bb' });
    const hosting = encodeNearbyTxt({ ...self({ joinByCredential: false, hostScore: 7 }), port: 8088, group });
    expect(hosting.s).toBe('3');
    expect(hosting).not.toHaveProperty('n');
    expect(hosting).not.toHaveProperty('k');
    expect(parseNearbyTxt(hosting, NOW)).toMatchObject({ joinByCredential: false, hostScore: 3, hostingHint: true });
  });

  it('rejects malformed records and ignores malformed credentials', () => {
    expect(parseNearbyTxt(null, NOW)).toBeNull();
    expect(parseNearbyTxt({ v: '2', id: 'bbbbbbbbbbbb', p: '8088' }, NOW)).toBeNull();
    expect(parseNearbyTxt({ v: '1', id: 'not-hex', p: '8088' }, NOW)).toBeNull();
    expect(parseNearbyTxt({ v: '1', id: 'bbbbbbbbbbbb', p: '70000' }, NOW)).toBeNull();
    const badGroup = parseNearbyTxt({ v: '1', id: 'bbbbbbbbbbbb', p: '8088', n: 'HomeWifi', k: 'short' }, NOW);
    expect(badGroup).not.toBeNull();
    expect(badGroup?.group).toBeUndefined();
  });

  it('rejects legacy unscoped BLE and ignores credentials injected into TXT', () => {
    const payload = encodeBlePresence({ ...self({ hostScore: 3 }), hosting: true });
    expect(payload).toMatch(/^[0-9a-f]{16}$/);
    expect(parseBlePresence(payload, NOW, 8088)).toBeNull();
    expect(parseBlePresence(encodeBlePresence({ ...self({ joinByCredential: false, hostScore: 0 }), hosting: false }), NOW, 8088))
      .toBeNull();
    expect(parseBlePresence('03bbbbbbbbbbbb00', NOW, 8088)).toBeNull();
    expect(parseBlePresence('01bbbb', NOW, 8088)).toBeNull();
    expect(parseNearbyTxt({ v: '1', id: 'bbbbbbbbbbbb', p: '8088', n: group.networkName, k: group.passphrase }, NOW)?.group)
      .toBeUndefined();
  });

  it('rotates the nearby id per epoch', async () => {
    const a = await rotatingNearbyId('pub', 0);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(await rotatingNearbyId('pub', NEARBY_ID_EPOCH_MS - 1)).toBe(a);
    expect(await rotatingNearbyId('pub', NEARBY_ID_EPOCH_MS)).not.toBe(a);
    expect(await rotatingNearbyId('other', 0)).not.toBe(a);
  });

  it('derives different room credentials and rejects another room BLE token', () => {
    const otherScope = { ...roomScope, roomId: 'hall-b', roomToken: 'f'.repeat(32) };
    expect(deriveOfflineGroupCredentials(roomScope, NOW)).not.toEqual(deriveOfflineGroupCredentials(otherScope, NOW));
    expect(deriveOfflineGroupCredentials(roomScope).networkName).not.toContain(roomScope.roomId);
    const payload = encodeBlePresence({ ...self(), hosting: true, roomToken: roomScope.roomToken });
    expect(parseBlePresence(payload, NOW, 8088, roomScope.roomToken)?.roomToken).toBe(roomScope.roomToken);
    expect(parseBlePresence(payload, NOW, 8088, otherScope.roomToken)).toBeNull();
  });

  it('keeps group credentials through the 15-minute token change; a group lasts into the next day (native-app/30, 2026-12-04)', () => {
    const day = OFFLINE_GROUP_EPOCH_MS;
    const formed = 5 * day + 10 * 60_000;
    const name = deriveOfflineGroupCredentials(roomScope, formed).networkName;
    // The rendezvous token changes every 15 minutes; the group name must not.
    const laterScope = activeRoomScope({ version: 1, roomId: 'hall-a', enteredAt: new Date(formed).toISOString(), transitionId: 'test',
      neighborLimit: 12, exchangeState: 'active', ...BASELINE_ROOM_PROTOCOL_CHECKPOINT }, formed + 20 * 60_000);
    expect(laterScope.roomToken).not.toBe(activeRoomScope({ version: 1, roomId: 'hall-a', enteredAt: new Date(formed).toISOString(), transitionId: 'test',
      neighborLimit: 12, exchangeState: 'active', ...BASELINE_ROOM_PROTOCOL_CHECKPOINT }, formed).roomToken);
    expect(deriveOfflineGroupCredentials(laterScope, formed + 20 * 60_000).networkName).toBe(name);
    expect(offlineGroupAge(laterScope, name, formed + 20 * 60_000)).toBe(0);
    // Across the day change it is still the room's group (yesterday's credentials), then not.
    expect(offlineGroupAge(roomScope, name, 6 * day + 1)).toBe(1);
    expect(deriveOfflineGroupCredentials(roomScope, 6 * day + 1, 1).networkName).toBe(name);
    expect(offlineGroupAge(roomScope, name, 7 * day + 1)).toBeNull();
    expect(offlineGroupAge({ ...roomScope, roomId: 'hall-b' }, name, formed)).toBeNull();
    expect(offlineGroupAge(roomScope, 'DIRECT-xy-Printer', formed)).toBeNull();
  });

  it('a host flags a group on yesterday\'s credentials over TXT and BLE', () => {
    const txt = encodeNearbyTxt({ ...self(), port: 8088, roomToken: roomScope.roomToken, group, groupAge: 1 });
    expect(txt.h).toBe('2');
    expect(parseNearbyTxt(txt, NOW)).toMatchObject({ hostingHint: true, groupAge: 1 });
    expect(parseNearbyTxt(encodeNearbyTxt({ ...self(), port: 8088, roomToken: roomScope.roomToken, group }), NOW)?.groupAge).toBeUndefined();
    const ble = encodeBlePresence({ ...self(), hosting: true, groupAge: 1, roomToken: roomScope.roomToken });
    expect(parseBlePresence(ble, NOW, 8088, roomScope.roomToken)).toMatchObject({ hostingHint: true, groupAge: 1 });
    const today = parseBlePresence(encodeBlePresence({ ...self(), hosting: true, roomToken: roomScope.roomToken }), NOW, 8088, roomScope.roomToken);
    expect(today).toMatchObject({ hostingHint: true });
    expect(today?.groupAge).toBeUndefined();
    // Not hosting: the age bit means nothing.
    expect(parseBlePresence(encodeBlePresence({ ...self(), hosting: false, groupAge: 1, roomToken: roomScope.roomToken }), NOW, 8088, roomScope.roomToken)?.hostingHint).toBeUndefined();
  });

  it('BLE v3 carries a full-token proof bound to the rotating id; v2 prefix sightings are ignored', () => {
    const v3 = encodeBlePresence({ ...self(), hosting: false, roomToken: roomScope.roomToken });
    expect(v3).toMatch(/^03[0-9a-f]{22}$/);
    expect(v3).not.toContain(roomScope.roomToken.slice(0, 8));
    expect(parseBlePresence(v3, NOW, 8088, roomScope.roomToken)).toMatchObject({ id: 'bbbbbbbbbbbb', roomVerified: true });
    // The same proof replayed under another id fails.
    expect(parseBlePresence(`03cccccccccccc${v3.slice(14)}`, NOW, 8088, roomScope.roomToken)).toBeNull();
    // Another room's proof fails (cross-room candidate rejected).
    expect(parseBlePresence(v3, NOW, 8088, 'f'.repeat(32))).toBeNull();
    const legacy = `02bbbbbbbbbbbb${roomScope.roomToken.slice(0, 8)}06`;
    expect(parseBlePresence(legacy, NOW, 8088, roomScope.roomToken)).toBeNull();
  });

  it('BLE flag bit 4 marks an online phone (proximity only)', () => {
    const online = encodeBlePresence({ ...self(), hosting: false, roomToken: roomScope.roomToken, online: true });
    expect(parseBlePresence(online, NOW, 8088, roomScope.roomToken)).toMatchObject({ online: true, joinByCredential: true, hostScore: 1 });
    expect(parseBlePresence(encodeBlePresence({ ...self(), hosting: false, roomToken: roomScope.roomToken }), NOW, 8088, roomScope.roomToken)?.online).toBeUndefined();
  });

  it('TXT q proves the full room token for the advertised id', () => {
    const txt = encodeNearbyTxt({ ...self(), port: 8088, roomToken: roomScope.roomToken });
    expect(txt.q).toBe(nearbyRoomProof(roomScope.roomToken, 'bbbbbbbbbbbb').slice(0, 16));
    const parsed = parseNearbyTxt(txt, NOW)!;
    expect(verifyNearbyTxtProof(parsed, roomScope.roomToken)).toBe(true);
    expect(verifyNearbyTxtProof(parsed, 'f'.repeat(32))).toBe(false);
    expect(verifyNearbyTxtProof({ ...parsed, id: 'cccccccccccc' }, roomScope.roomToken)).toBe(false);
    const { q: _q, ...legacy } = txt;
    expect(verifyNearbyTxtProof(parseNearbyTxt(legacy, NOW)!, roomScope.roomToken)).toBe(false);
    expect(parseNearbyTxt({ ...txt, q: 'nothex' }, NOW)).toBeNull();
  });

  it('accepts only private IPv4 Gun endpoints', () => {
    expect(isPrivateIpv4('192.168.10.71')).toBe(true);
    expect(isPrivateIpv4('172.20.0.1')).toBe(true);
    expect(isPrivateIpv4('8.8.8.8')).toBe(false);
    expect(lanGunPeerUrl('http://192.168.10.71:8088/gun')).toBe('http://192.168.10.71:8088/gun');
    expect(lanGunPeerUrl('http://8.8.8.8:8088/gun')).toBeNull();
    expect(lanGunPeerUrl('https://192.168.10.71:8088/gun')).toBeNull();
    expect(lanGunPeerUrl('http://192.168.10.71:8088/evil')).toBeNull();
    expect(lanGunPeerUrl('http://192.168.10.71:99999/gun')).toBeNull();
    // Wi-Fi Direct group addresses are not "same Wi-Fi".
    expect(lanGunPeerUrl('http://192.168.49.185:8088/gun')).toBeNull();
  });
});

describe('planOfflineGroup', () => {
  const plan = (s: NearbySelf, records: NearbyRecord[], lanIds: string[] = []) =>
    planOfflineGroup({ self: s, records, lanIds: new Set(lanIds), now: NOW });

  it('does nothing without fresh peers that are off the LAN', () => {
    expect(plan(self(), [])).toEqual({ action: 'none', reason: 'no-offline-peers' });
    expect(plan(self(), [record({ seenAt: NOW - NEARBY_RECORD_TTL_MS - 1 })]).action).toBe('none');
    expect(plan(self(), [record()], ['cccccccccccc']).action).toBe('none');
    expect(plan(self(), [record({ id: 'bbbbbbbbbbbb' })]).action).toBe('none');
  });

  it('joins an advertised group, preferring the best-ranked host', () => {
    const result = plan(self(), [
      record({ id: 'dddddddddddd', group: { ...group, networkName: 'DIRECT-dd-IinPublic' } }),
      record({ id: 'cccccccccccc', group }),
    ]);
    expect(result).toMatchObject({ action: 'join', record: { id: 'cccccccccccc', group } });
  });

  it('never joins by credential from Android 7–9', () => {
    expect(plan(self({ joinByCredential: false }), [record({ group })])).toEqual({ action: 'none', reason: 'cannot-join-by-credential' });
  });

  it('elects exactly one host among two Android 10+ phones', () => {
    const a = self({ id: 'aaaaaaaaaaaa' });
    const b = self({ id: 'bbbbbbbbbbbb' });
    expect(plan(a, [record({ id: b.id })])).toEqual({ action: 'host' });
    expect(plan(b, [record({ id: a.id })])).toEqual({ action: 'wait', reason: 'peer-hosts' });
  });

  it('prefers a higher host score', () => {
    expect(plan(self({ id: 'bbbbbbbbbbbb', hostScore: 3 }), [record({ id: 'aaaaaaaaaaaa', hostScore: 1 })]).action).toBe('host');
    expect(plan(self({ id: 'aaaaaaaaaaaa', hostScore: 1 }), [record({ id: 'bbbbbbbbbbbb', hostScore: 3 })]).action).toBe('wait');
  });

  it('Android 7–9 phones sit out offline Wi-Fi Direct and are never waited on', () => {
    // They cannot set the app-wide credentials as host nor join by them.
    expect(plan(self({ joinByCredential: false }), [record()])).toEqual({ action: 'none', reason: 'cannot-join-by-credential' });
    expect(plan(self({ joinByCredential: false }), [record({ joinByCredential: false })]).action).toBe('none');
    // An Android 10+ phone that only sees an Android 7–9 phone has nobody to link with.
    expect(plan(self(), [record({ joinByCredential: false })])).toEqual({ action: 'none', reason: 'no-offline-peers' });
    // ...and never defers to one in the election.
    expect(plan(self({ id: 'ffffffffffff' }), [record({ id: '000000000000', joinByCredential: false, hostScore: 3 }), record({ id: 'eeeeeeeeeeee' })]).action).toBe('wait');
    expect(plan(self({ id: 'aaaaaaaaaaaa' }), [record({ id: '000000000000', joinByCredential: false, hostScore: 3 }), record({ id: 'eeeeeeeeeeee' })]).action).toBe('host');
  });

  it('waits when this phone cannot host', () => {
    expect(plan(self({ canHost: false }), [record()])).toEqual({ action: 'wait', reason: 'cannot-host' });
  });
});

describe('planOwnerConflict', () => {
  const owner = (id: string, extra: Partial<NearbyRecord> = {}): NearbyRecord => ({
    id, port: 8088, joinByCredential: true, hostScore: 1, seenAt: NOW, group: { networkName: 'DIRECT-iP-x', passphrase: 'p'.repeat(32) }, ...extra,
  });
  const decide = (selfId: string, records: NearbyRecord[], lanIds: string[] = []) =>
    planOwnerConflict({ selfId, records, lanIds: new Set(lanIds), now: NOW });

  it('exactly one of two owners yields: the higher id, to the lowest-id owner', () => {
    const a = '111111111111'; const b = '222222222222'; const c = '333333333333';
    expect(decide(a, [owner(b)]).action).toBe('keep');
    expect(decide(b, [owner(a)])).toMatchObject({ action: 'yield', record: { id: a } });
    expect(decide(c, [owner(b), owner(a)])).toMatchObject({ action: 'yield', record: { id: a } });
  });

  it('the owner that keeps names the rival it waits on, and none when alone', () => {
    const a = '111111111111'; const b = '222222222222';
    expect(decide(a, [owner(b)])).toMatchObject({ action: 'keep', rival: { id: b } });
    expect(decide(a, [])).toEqual({ action: 'keep' });
  });

  it('ignores host scores, non-owners, stale records, LAN phones and its own id', () => {
    const self = '555555555555';
    expect(decide(self, [owner('111111111111', { hostScore: 0 })]).action).toBe('yield');
    expect(decide(self, [record({ id: '111111111111' })]).action).toBe('keep');
    expect(decide(self, [owner('111111111111', { seenAt: NOW - NEARBY_RECORD_TTL_MS - 1 })]).action).toBe('keep');
    expect(decide(self, [owner('111111111111')], ['111111111111']).action).toBe('keep');
    expect(decide(self, [owner(self)]).action).toBe('keep');
    expect(decide(self, [owner('111111111111', { joinByCredential: false })]).action).toBe('keep');
  });
});

describe('planWifiOnlyFallback', () => {
  const phone = (address: string, groupOwner = false, seenAt = NOW) => ({ address, groupOwner, type: '10-0050F204-5', seenAt });
  const base = { state: 'idle' as const, clientCount: 0, peers: [], cooldownUntil: new Map<string, number>(), phonesSince: null, emptySince: null, hostDelayMs: 30_000, leaveDelayMs: 20_000, now: NOW };

  it('joins a visible phone-type group owner, skipping cooled-down and non-phone owners', () => {
    expect(planWifiOnlyFallback({ ...base, peers: [phone('bb:00:00:00:00:02', true), phone('aa:00:00:00:00:01', true)] }))
      .toEqual({ action: 'join', address: 'aa:00:00:00:00:01' });
    expect(planWifiOnlyFallback({ ...base, peers: [phone('aa:00:00:00:00:01', true)], cooldownUntil: new Map([['aa:00:00:00:00:01', NOW + 1]]) }))
      .toEqual({ action: 'none' });
    expect(planWifiOnlyFallback({ ...base, peers: [{ address: 'cc:00:00:00:00:03', groupOwner: true, type: '7-0050F204-1', seenAt: NOW }] }))
      .toEqual({ action: 'none' });
  });

  it('hosts once phones have been around for the random delay', () => {
    const peers = [phone('aa:00:00:00:00:01')];
    expect(planWifiOnlyFallback({ ...base, peers, phonesSince: NOW - 29_999 })).toEqual({ action: 'none' });
    expect(planWifiOnlyFallback({ ...base, peers, phonesSince: NOW - 30_000 })).toEqual({ action: 'host' });
    expect(planWifiOnlyFallback({ ...base, peers: [phone('aa:00:00:00:00:01', false, NOW - 31_000)], phonesSince: NOW - 60_000 })).toEqual({ action: 'none' });
  });

  it('an empty owner that sees another owner leaves after its delay; a used group stays', () => {
    const owner = { ...base, state: 'owner' as const, peers: [phone('aa:00:00:00:00:01', true)] };
    expect(planWifiOnlyFallback({ ...owner, emptySince: NOW - 19_999 })).toEqual({ action: 'none' });
    expect(planWifiOnlyFallback({ ...owner, emptySince: NOW - 20_000 })).toEqual({ action: 'leave-and-join', address: 'aa:00:00:00:00:01' });
    expect(planWifiOnlyFallback({ ...owner, clientCount: 1, emptySince: NOW - 60_000 })).toEqual({ action: 'none' });
  });
});
