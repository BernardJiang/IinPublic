import { DEFAULT_FORWARDING_SETTINGS, type ForwardingSettings } from '../../shared/mesh-forwarding-policy';
import type { MeteredPermission } from '../../shared/connection-manager';
import type { RoutePreferences } from '../../shared/connection-manager';
import type { PathInfo } from '../../shared/connection-manager';
import type { PeerDiscoveryProviderStatus } from '../../shared/peer-discovery-provider';
import { DEFAULT_NEARBY_PUBLIC_MODE, isNearbyPublicMode, type NearbyPrivacyMode, type NearbyPublicMode } from '../../shared/nearby-rooms';
import { settingsStorage } from '../services/core-storage';

export type ConnectivityPreset = 'automatic' | 'data-saver' | 'fastest' | 'local-event' | 'private' | 'advanced';
export type NearbyExchangeMode = 'off' | 'while-open' | 'always';
/**
 * Every user has one location. A Resident appears at their own blurred GPS area; a Traveler ✈
 * appears at a point they chose on the map and never shares GPS. Web/desktop has no GPS, so it is
 * always a Traveler.
 */
export type LocationSource = 'resident' | 'traveler';
export type ConnectivitySettings = {
  version: 3;
  preset: ConnectivityPreset;
  nearbyMode: NearbyExchangeMode;
  /** Size of the square others see (400 m, 1, 3, 10 or 50 km). Exact GPS is never stored here. */
  nearbyPrivacyMode: NearbyPublicMode;
  locationSource: LocationSource;
  activeRoomSelection: 'manual';
  wifiOnlyForwarding: boolean;
  identityReveal: 'matches-only' | 'room-presence';
  freeFirst: boolean;
  directFirst: boolean;
  batteryAware: boolean;
  meteredPermission: MeteredPermission;
  forwarding: ForwardingSettings;
  /**
   * The app's node keeps running (and using the network) after I leave the app (owner 2026-12-07,
   * default on). Off: it stops using the network once the app is closed; while the app is on the
   * screen the node always runs. `nearbyMode` follows it ('always' / 'while-open').
   */
  backgroundNode: boolean;
};
export type ConnectivityDiagnostics = {
  providers?: readonly PeerDiscoveryProviderStatus[];
  candidateCount?: number;
  verifiedSeaBindingCount?: number;
  activePath?: PathInfo | null;
  recentFailures?: readonly { component: string; reason: string; at: string }[];
  bytesByRoute?: Readonly<Record<string, number>>;
  forwardedFrames?: number;
  droppedFrames?: number;
  abuseDrops?: number;
};
const KEY = 'iinpublic_connectivity_settings_v1';
/**
 * Nearby Off also disables the legacy background mailbox agent. The current graph chatbot and
 * links still require their page-owned orchestration; this setting alone does not keep them alive.
 */
export function backgroundTalkAgentEnabled(settings: Pick<ConnectivitySettings, 'nearbyMode'>): boolean {
  return settings.nearbyMode !== 'off';
}

export function defaultConnectivitySettings(): ConnectivitySettings {
  // The node switch is on by default (owner 2026-12-07); the radios' mode follows it.
  return { version: 3, preset: 'automatic', backgroundNode: true, nearbyMode: nearbyModeOf(true), nearbyPrivacyMode: DEFAULT_NEARBY_PUBLIC_MODE, locationSource: 'resident', activeRoomSelection: 'manual', wifiOnlyForwarding: true, identityReveal: 'matches-only', freeFirst: true, directFirst: true, batteryAware: true, meteredPermission: 'wait-for-free', forwarding: { ...DEFAULT_FORWARDING_SETTINGS, wifiForwarding: true } };
}

/**
 * Apply a preset to the route-policy fields it owns while preserving device-local choices such as
 * Resident/Traveler and Nearby's foreground mode. Advanced intentionally preserves every value.
 */
export function applyConnectivityPreset(
  preset: ConnectivityPreset,
  current: ConnectivitySettings = defaultConnectivitySettings(),
): ConnectivitySettings {
  const base: ConnectivitySettings = {
    ...current,
    preset,
    forwarding: { ...current.forwarding },
  };
  if (preset === 'advanced') return base;
  if (preset === 'automatic') {
    return { ...base, freeFirst: true, directFirst: true, batteryAware: true, meteredPermission: 'wait-for-free' };
  }
  if (preset === 'data-saver') {
    return {
      ...base,
      freeFirst: true,
      directFirst: true,
      batteryAware: true,
      meteredPermission: 'wait-for-free',
      wifiOnlyForwarding: true,
      forwarding: {
        ...base.forwarding,
        wifiForwarding: true,
        cellularForwarding: false,
        cellularByteBudget: 0,
      },
    };
  }
  if (preset === 'fastest') {
    return { ...base, freeFirst: false, directFirst: true, batteryAware: false };
  }
  if (preset === 'local-event') {
    return {
      ...base,
      nearbyPrivacyMode: 'close-nearby',
      freeFirst: true,
      directFirst: true,
      wifiOnlyForwarding: true,
      forwarding: { ...base.forwarding, wifiForwarding: true, cellularForwarding: false },
    };
  }
  return {
    ...base,
    nearbyPrivacyMode: 'regional',
    identityReveal: 'matches-only',
    meteredPermission: 'wait-for-free',
    wifiOnlyForwarding: true,
    forwarding: {
      ...base.forwarding,
      enabled: false,
      wifiForwarding: true,
      cellularForwarding: false,
      cellularByteBudget: 0,
    },
  };
}

export function loadConnectivitySettings(): ConnectivitySettings {
  try {
    const raw = settingsStorage.getItem(KEY); if (!raw) return defaultConnectivitySettings();
    const value = JSON.parse(raw) as Partial<Omit<ConnectivitySettings, 'version'>> & { version?: number };
    const valid = ['automatic', 'data-saver', 'fastest', 'local-event', 'private', 'advanced'].includes(String(value.preset));
    // Up to version 2 everyone was saved with 1 km, chosen or not: they get the new, wider default.
    const oldDefault = value.version !== 3 && value.nearbyPrivacyMode === 'neighborhood';
    const nearbyPrivacyMode: NearbyPublicMode = !oldDefault && isNearbyPublicMode(value.nearbyPrivacyMode as never)
      ? value.nearbyPrivacyMode as NearbyPublicMode
      : DEFAULT_NEARBY_PUBLIC_MODE;
    const locationSource: LocationSource = value.locationSource === 'traveler' ? 'traveler' : 'resident';
    const wifiOnlyForwarding = value.wifiOnlyForwarding !== false;
    const backgroundNode = backgroundNodeOf(value);
    return valid ? { ...defaultConnectivitySettings(), ...value, backgroundNode, nearbyMode: nearbyModeOf(backgroundNode), nearbyPrivacyMode, locationSource, wifiOnlyForwarding, version: 3, activeRoomSelection: 'manual', forwarding: { ...defaultConnectivitySettings().forwarding, ...(value.forwarding ?? {}), wifiForwarding: wifiOnlyForwarding } } as ConnectivitySettings : defaultConnectivitySettings();
  } catch { return defaultConnectivitySettings(); }
}

export function saveConnectivitySettings(value: ConnectivitySettings): void {
  settingsStorage.setItem(KEY, JSON.stringify({ ...value, version: 3 }));
}

/**
 * The node switch, from what was saved: a saved switch wins; before it existed, the old Nearby
 * menu said it ('always' = keep running; 'while-open' and 'off' = stop when I leave the app).
 */
function backgroundNodeOf(value: Partial<Pick<ConnectivitySettings, 'backgroundNode' | 'nearbyMode'>>): boolean {
  if (typeof value.backgroundNode === 'boolean') return value.backgroundNode;
  return value.nearbyMode === undefined ? true : value.nearbyMode === 'always';
}

/**
 * The area size the page and the phone's node use. A page opened with `?nearby=off` stays out of
 * Nearby: no card, no search. Test phones on the public hub use it (`--ez stay_out_of_nearby true`),
 * so that they never meet, match with or message real people there.
 */
export function nearbyAreaMode(search = typeof window === 'undefined' ? '' : window.location.search): NearbyPrivacyMode {
  return new URLSearchParams(search).get('nearby') === 'off' ? 'contacts-only' : loadConnectivitySettings().nearbyPrivacyMode;
}

/** The Android service's mode for the radios, from the node switch. */
export function nearbyModeOf(backgroundNode: boolean): NearbyExchangeMode {
  return backgroundNode ? 'always' : 'while-open';
}

export function connectivityStatusText(input: { directness: 'direct' | 'relay' | 'store-forward'; interface: string; metered: boolean }): string {
  return `${input.directness}; ${input.interface}; ${input.metered ? 'metered' : 'free'}`;
}

/** Product-safe diagnostics: SEA bindings are counted, while transport IDs stay clearly labelled as routes. */
export function connectivityDiagnosticsText(value: ConnectivityDiagnostics): string {
  const providers = value.providers ?? [];
  const active = value.activePath
    ? `${value.activePath.directness} ${value.activePath.interface}/${value.activePath.transport} (${value.activePath.health}${value.activePath.metered ? ', metered' : ', free'})`
    : 'none';
  const failures = (value.recentFailures ?? []).slice(-10).map((failure) => `${failure.at} ${failure.component}: ${failure.reason}`);
  const routes = Object.entries(value.bytesByRoute ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([route, bytes]) => `${route}: ${bytes} bytes`);
  return [
    `Discovery providers: ${providers.length || 0}`,
    ...providers.map((provider) => `- ${provider.source} (${provider.state}); ${provider.candidateCount} candidates${provider.lastError ? `; failure: ${provider.lastError}` : ''}`),
    `Candidates: ${value.candidateCount ?? providers.reduce((sum, provider) => sum + provider.candidateCount, 0)}`,
    `Verified SEA connectivity bindings: ${value.verifiedSeaBindingCount ?? 0}`,
    `Active route (transport, not identity): ${active}`,
    `Forwarding: ${value.forwardedFrames ?? 0} frames; ${value.droppedFrames ?? 0} policy drops; ${value.abuseDrops ?? 0} abuse drops`,
    ...(routes.length ? ['Route usage:', ...routes] : []),
    ...(failures.length ? ['Recent failures:', ...failures] : ['Recent failures: none']),
  ].join('\n');
}

export function routePreferencesFromSettings(value: ConnectivitySettings): RoutePreferences {
  return { freeFirst: value.freeFirst, directFirst: value.directFirst, batteryAware: value.batteryAware };
}
