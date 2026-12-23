import type { ActiveExchangeRoom } from './active-exchange-room';
import type { RoutePreferences } from './connection-manager';
import type { DiscoveryStage } from './nearby-discovery-policy';
import type { OfflineGroupPlan, WifiOnlyPlan } from './nearby-offline';
import type { WifiDirectNativeState } from './wifi-direct-link';

/**
 * Looking for people over Wi-Fi, Bluetooth and Wi-Fi Direct runs in the phone's node
 * (`src/node-app/nearby-local-search.ts`; owner, 2026-12-23: every function belongs to the node, the
 * window only shows and asks). These are the parts the window and the node share.
 */

/** What the window knows and the node needs: my room, and the switches in Settings. */
export type LocalSearchSettings = {
  room: ActiveExchangeRoom | null;
  lan: boolean;
  bluetooth: boolean;
  wifiDirect: boolean;
  /** Mobile data may carry the internet search. */
  cellular: boolean;
  meteredPermission: string;
  routePreferences: RoutePreferences;
};

/** `localSearchState`: what Settings shows, and what the phone tests read. */
export type LocalSearchState = { status: NearbyStatus; diagnostics: Record<string, unknown> };

/** The window's view of the node's search (`window.__iinpublicNearbyOffline`). */
export type LocalSearchView = {
  /** As of the last read. */
  permissionDenied: boolean;
  getStatus(): Promise<NearbyStatus | null>;
  getDiagnostics(): Promise<Record<string, unknown> | null>;
};

export type NearbyReadinessGap = 'permission' | 'wifi' | 'location' | 'bluetooth';

export type NearbyStatus =
  /** Online: the hub is reachable, Wi-Fi Direct is not needed. */
  | { kind: 'standby'; lanPhones: number }
  | { kind: 'off'; lanPhones: number }
  | { kind: 'blocked'; gap: 'permission' | 'wifi' | 'location'; lanPhones: number }
  | { kind: 'searching'; lanPhones: number }
  /** `online`: this phone reaches the hub and links with offline nearby phones to exchange Talks. */
  | { kind: 'wifi-direct'; online: boolean; hosting: boolean; phones: number | null; lanPhones: number };

export type NearbyOfflineEvent =
  | { type: 'lan-peer'; url: string }
  | { type: 'wd-record'; id: string; hosting: boolean; via: 'ble' | 'dns-sd' }
  | { type: 'plan'; plan: OfflineGroupPlan }
  | { type: 'fallback'; plan: WifiOnlyPlan }
  | { type: 'group'; state: WifiDirectNativeState['state']; localIp?: string; ownerIp?: string }
  | { type: 'wifi-direct'; active: boolean; reason?: string }
  | { type: 'stale-group-left'; networkName: string }
  | { type: 'owner-yield'; to: string; unresolved?: true }
  | { type: 'stage'; stage: DiscoveryStage; lanNsd: boolean; bleScan: boolean; wifiDirectDiscovery: boolean };
