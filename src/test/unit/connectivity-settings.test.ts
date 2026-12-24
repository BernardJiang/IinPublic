import { applyConnectivityPreset, backgroundTalkAgentEnabled, connectivityDiagnosticsText, connectivityStatusText, defaultConnectivitySettings, loadConnectivitySettings, nearbyAreaMode, routePreferencesFromSettings, saveConnectivitySettings, takeLegacyPrivacyMigration } from '../../web/ui/connectivity-settings';
import { DEFAULT_FORWARDING_SETTINGS, MeshForwardingPolicy } from '../../shared/mesh-forwarding-policy';
import { ConnectionManager, pathScore, type PathInfo } from '../../shared/connection-manager';
import { publicLocationPrecisionMeters } from '../../shared/public-location';
import type { P2PMeshFrame } from '../../shared/p2p-mesh-protocol';

describe('connectivity UI settings', () => {
  beforeEach(() => localStorage.clear());
  test('the node switch is on by default, and the radios\' mode follows a saved switch', () => {
    expect(defaultConnectivitySettings()).toEqual(expect.objectContaining({ backgroundNode: true, nearbyMode: 'always' }));
    expect(loadConnectivitySettings().nearbyMode).toBe('always');
    for (const backgroundNode of [false, true]) {
      saveConnectivitySettings({ ...defaultConnectivitySettings(), backgroundNode });
      expect(loadConnectivitySettings()).toEqual(expect.objectContaining({ backgroundNode, nearbyMode: backgroundNode ? 'always' : 'while-open' }));
    }
  });
  test('supports all presets and safe forwarding defaults', () => {
    expect(defaultConnectivitySettings()).toMatchObject({ nearbyPrivacyMode: 'neighborhood', meteredPermission: 'wait-for-free', forwarding: { enabled: false, wifiForwarding: true, cellularForwarding: false, lowBatteryPause: true, cellularByteBudget: 0 } });
    expect(applyConnectivityPreset('data-saver')).toMatchObject({ freeFirst: true, batteryAware: true, meteredPermission: 'wait-for-free', forwarding: { wifiForwarding: true, cellularForwarding: false, cellularByteBudget: 0 } });
    expect(applyConnectivityPreset('fastest')).toMatchObject({ freeFirst: false, directFirst: true, batteryAware: false });
    expect(applyConnectivityPreset('local-event')).toMatchObject({ nearbyPrivacyMode: 'close-nearby', wifiOnlyForwarding: true });
    expect(applyConnectivityPreset('private').forwarding.enabled).toBe(false);
    // Private: the widest area (Contacts only is now a Talk audience, not a location).
    expect(applyConnectivityPreset('private').nearbyPrivacyMode).toBe('regional');
    for (const preset of ['automatic', 'data-saver', 'fastest', 'local-event', 'private', 'advanced'] as const) expect(applyConnectivityPreset(preset).preset).toBe(preset);
  });
  test('presets preserve device-local choices and advanced preserves the manual policy', () => {
    const current = {
      ...defaultConnectivitySettings(),
      preset: 'advanced' as const,
      nearbyMode: 'always' as const,
      locationSource: 'traveler' as const,
      forwarding: {
        ...defaultConnectivitySettings().forwarding,
        enabled: true,
        cellularForwarding: true,
        cellularByteBudget: 4096,
      },
    };
    expect(applyConnectivityPreset('local-event', current)).toEqual(expect.objectContaining({
      nearbyMode: 'always',
      locationSource: 'traveler',
      nearbyPrivacyMode: 'close-nearby',
    }));
    expect(applyConnectivityPreset('private', current)).toEqual(expect.objectContaining({
      nearbyMode: 'always',
      locationSource: 'traveler',
      nearbyPrivacyMode: 'regional',
      meteredPermission: 'wait-for-free',
      forwarding: expect.objectContaining({ enabled: false, cellularForwarding: false, cellularByteBudget: 0 }),
    }));
    expect(applyConnectivityPreset('advanced', current)).toEqual(current);
  });
  test('persists policy without transport identities', () => {
    const value = applyConnectivityPreset('advanced'); value.forwarding.cellularForwarding = true; value.forwarding.cellularByteBudget = 1024;
    saveConnectivitySettings(value); expect(loadConnectivitySettings()).toEqual(value);
    expect(localStorage.getItem('iinpublic_connectivity_settings_v1')).not.toMatch(/peerId|radioId|12D3/);
  });
  test('migrates the legacy Wi-Fi forwarding checkbox into the live forwarding policy', () => {
    localStorage.setItem('iinpublic_connectivity_settings_v1', JSON.stringify({
      ...defaultConnectivitySettings(),
      wifiOnlyForwarding: true,
      forwarding: { ...DEFAULT_FORWARDING_SETTINGS, wifiForwarding: false },
    }));
    expect(loadConnectivitySettings().forwarding.wifiForwarding).toBe(true);
  });
  test('migrates missing or invalid nearby privacy values to Neighborhood', () => {
    localStorage.setItem('iinpublic_connectivity_settings_v1', JSON.stringify({
      ...defaultConnectivitySettings(), nearbyPrivacyMode: 'exact-home-location',
    }));
    expect(loadConnectivitySettings().nearbyPrivacyMode).toBe('neighborhood');
    localStorage.setItem('iinpublic_connectivity_settings_v1', JSON.stringify({ preset: 'automatic' }));
    expect(loadConnectivitySettings().nearbyPrivacyMode).toBe('neighborhood');
    localStorage.setItem('iinpublic_connectivity_settings_v1', JSON.stringify({
      ...defaultConnectivitySettings(), nearbyPrivacyMode: 'radio-nearby',
    }));
    expect(loadConnectivitySettings().nearbyPrivacyMode).toBe('neighborhood');
  });
  // Test phones on the public hub kept matching with a real person there (2026-12-24).
  test('a page opened with ?nearby=off publishes no point, whatever area size is saved', () => {
    saveConnectivitySettings({ ...defaultConnectivitySettings(), nearbyPrivacyMode: 'citywide' });
    expect(nearbyAreaMode('')).toBe('citywide');
    expect(nearbyAreaMode('?nearby_lan=0&nearby=on')).toBe('citywide');
    expect(nearbyAreaMode('?nearby_lan=0&nearby=off')).toBe('contacts-only');
    expect(publicLocationPrecisionMeters(nearbyAreaMode('?nearby=off'))).toBeNull();
    expect(loadConnectivitySettings().nearbyPrivacyMode).toBe('citywide'); // the saved choice is untouched
  });

  test('persists broad area sizes and the Traveler location source', () => {
    for (const nearbyPrivacyMode of ['citywide', 'regional'] as const) {
      saveConnectivitySettings({ ...defaultConnectivitySettings(), nearbyPrivacyMode, locationSource: 'traveler' });
      expect(loadConnectivitySettings()).toEqual(expect.objectContaining({ nearbyPrivacyMode, locationSource: 'traveler' }));
    }
  });
  test('migrates retired Location off to Traveler and Contacts only to the Talk audience', () => {
    localStorage.setItem('iinpublic_connectivity_settings_v1', JSON.stringify({
      ...defaultConnectivitySettings(), nearbyPrivacyMode: 'location-off',
    }));
    expect(loadConnectivitySettings()).toEqual(expect.objectContaining({ nearbyPrivacyMode: 'neighborhood', locationSource: 'traveler' }));
    expect(takeLegacyPrivacyMigration()).toBe('location-off');
    expect(loadConnectivitySettings().locationSource).toBe('traveler');
    expect(takeLegacyPrivacyMigration()).toBeNull();

    localStorage.setItem('iinpublic_connectivity_settings_v1', JSON.stringify({
      ...defaultConnectivitySettings(), nearbyPrivacyMode: 'contacts-only',
    }));
    expect(loadConnectivitySettings()).toEqual(expect.objectContaining({ nearbyPrivacyMode: 'neighborhood', locationSource: 'resident' }));
    expect(takeLegacyPrivacyMigration()).toBe('contacts-only');
  });
  test('formats compact active status', () => {
    expect(connectivityStatusText({ directness: 'direct', interface: 'wifi', metered: false })).toBe('direct; wifi; free');
  });
  test('formats accessible advanced diagnostics and labels routes as non-identity data', () => {
    const text = connectivityDiagnosticsText({
      providers: [{ providerId: 'local-mdns', source: 'mdns', state: 'degraded', candidateCount: 2, lastError: 'permission denied' }],
      candidateCount: 2,
      verifiedSeaBindingCount: 1,
      activePath: { pathId: '12D3-route-only', transport: 'libp2p', interface: 'wifi', directness: 'direct', metered: false, latencyMs: 12, bandwidthKbps: 1000, batteryClass: 'high', stability: 90, health: 'healthy' },
      recentFailures: [{ component: 'mDNS', reason: 'permission denied', at: '2026-08-12T00:00:00Z' }],
    });
    expect(text).toContain('mdns (degraded); 2 candidates; failure: permission denied');
    expect(text).toContain('Verified SEA connectivity bindings: 1');
    expect(text).toContain('Active route (transport, not identity): direct wifi/libp2p');
    expect(text).toContain('mDNS: permission denied');
  });
  test('persisted forwarding setting changes live policy without exposing an ID as identity', () => {
    const settings = applyConnectivityPreset('private'); saveConnectivitySettings(settings);
    const policy = new MeshForwardingPolicy(loadConnectivitySettings().forwarding);
    const frame = { version: 1, kind: 'mesh-ping', msgId: 'm', roomId: 'r', originUserId: 'alice', originPub: 'alice-sea', recipientUserId: 'bob', createdAt: new Date().toISOString(), ttlHops: 2, payload: {} } as P2PMeshFrame;
    expect(policy.evaluate(frame, 'carol', { routeId: '12D3-transport', interface: 'wifi', lowBattery: false }, 1).allowed).toBe(false);
    expect(JSON.stringify(settings)).not.toContain('12D3-transport');
  });
  test('free, direct, battery, and metered settings each affect route policy', () => {
    const sent: string[] = [];
    const add = (manager: ConnectionManager, path: PathInfo) => manager.register({ path, send: async () => { sent.push(path.pathId); } });
    const base: PathInfo = { pathId: 'free-relay', transport: 'libp2p', interface: 'wifi', directness: 'relay', metered: false, latencyMs: 10, bandwidthKbps: 1000, batteryClass: 'low', stability: 80, health: 'healthy' };
    const meteredDirect = { ...base, pathId: 'metered-direct', directness: 'direct' as const, metered: true, interface: 'cellular' as const };
    const settings = applyConnectivityPreset('advanced'); settings.freeFirst = false; settings.directFirst = true; settings.batteryAware = false; settings.meteredPermission = 'always-allow';
    const manager = new ConnectionManager(settings.meteredPermission, undefined, routePreferencesFromSettings(settings));
    add(manager, base); add(manager, meteredDirect);
    expect(manager.select('text').selected?.pathId).toBe('metered-direct');
    settings.freeFirst = true; manager.setRoutePreferences(routePreferencesFromSettings(settings));
    expect(manager.select('text').selected?.pathId).toBe('free-relay');
    manager.setMeteredPermission('wait-for-free');
    expect(manager.select('text').selected?.metered).toBe(false);
    const highBattery = { ...base, pathId: 'high-battery', batteryClass: 'high' as const };
    expect(pathScore(base, 'text', null, { freeFirst: true, directFirst: true, batteryAware: true }))
      .toBeGreaterThan(pathScore(highBattery, 'text', null, { freeFirst: true, directFirst: true, batteryAware: true }));
    expect(pathScore(base, 'text', null, { freeFirst: true, directFirst: true, batteryAware: false }))
      .toBe(pathScore(highBattery, 'text', null, { freeFirst: true, directFirst: true, batteryAware: false }));
  });
});

describe('background answers', () => {
  it('keep working in the default mode and in Always, and stop only for Off', () => {
    expect(backgroundTalkAgentEnabled(defaultConnectivitySettings())).toBe(true);
    expect(backgroundTalkAgentEnabled({ nearbyMode: 'always' })).toBe(true);
    expect(backgroundTalkAgentEnabled({ nearbyMode: 'off' })).toBe(false);
  });
});
