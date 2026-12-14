import {
  encodeBlePresence,
  encodeNearbyTxt,
  deriveOfflineGroupCredentials,
  offlineGroupAge,
  type OfflineGroupAge,
  OFFLINE_GROUP_NAME_PREFIX,
  lanGunPeerUrl,
  NEARBY_LAN_TTL_MS,
  NEARBY_RECORD_TTL_MS,
  parseBlePresence,
  parseNearbyTxt,
  planOfflineGroup,
  planOwnerConflict,
  planWifiOnlyFallback,
  type WifiDirectPeerSighting,
  type WifiOnlyPlan,
  rotatingNearbyId,
  verifyNearbyTxtProof,
  type NearbyRecord,
  type OfflineGroupPlan,
} from '../../shared/nearby-offline';
import {
  DiscoveryDutyMetrics,
  DiscoveryPolicy,
  discoveryProviderAvailability,
  NearbyCandidateRegistry,
  type DiscoveryPolicyTiming,
  type DiscoveryPolicyDecision,
  type DiscoveryReadiness,
  type DiscoveryStage,
} from '../../shared/nearby-discovery-policy';
import type { ActiveRoomScope } from '../../shared/active-exchange-room';
import { joinableCredentials } from '../../shared/wifi-direct-link';
import type { LocalLinkRelay, WifiDirectNative, WifiDirectNativeState } from './wifi-direct-link-service';

/** Offline-discovery methods on `window.IinPublicNearby` (NearbyJavascriptBridge.kt). */
export type NearbyOfflineBridge = {
  setNearbyExchangeMode?(mode: 'off' | 'while-open' | 'always', roomId: string): void;
  startLanDiscovery(port: number, nearbyId: string, roomTokenPrefix: string): void;
  stopLanDiscovery(): void;
  advertiseWifiDirectService(txtJson: string): void;
  startWifiDirectServiceDiscovery(): void;
  stopWifiDirectServiceDiscovery(): void;
  nearbyReadiness(): string;
  /** Android active-network health and NET_CAPABILITY_NOT_METERED; never contains SSID. */
  networkPathState?(): string;
  openNearbySettings(kind: string): void;
  /** `scan` false once in a group: keep advertising (newcomers find us), stop scanning (battery). */
  startBlePresence(payloadHex: string, scan: boolean): void;
  stopBlePresence(): void;
  /** Content-free native radio counters, when supported by the Android shell. */
  measurementDiagnostics?(): string;
  requestOfflineNearbyPermission(): void;
  /** Re-read a group Android kept from an earlier process; the answer arrives as a state event. */
  refreshWifiDirectState?(): void;
};

export type NearbyReadiness = {
  /** Wi-Fi Direct and BLE runtime permissions (one "Nearby devices" prompt on Android 12+). */
  permission: boolean;
  wifiEnabled: boolean;
  locationEnabled: boolean;
  bluetoothEnabled: boolean;
};

export type NearbyStatus =
  /** Online: the hub is reachable, Wi-Fi Direct is not needed. */
  | { kind: 'standby'; lanPhones: number }
  | { kind: 'off'; lanPhones: number }
  | { kind: 'blocked'; gap: 'permission' | 'wifi' | 'location'; lanPhones: number }
  | { kind: 'searching'; lanPhones: number }
  /** Offline and nobody found: beacon only, the next scan window is backed off. */
  | { kind: 'quiet'; lanPhones: number; nextScanInSeconds: number }
  /** `online`: this phone reaches the hub and links with offline nearby phones to exchange Talks. */
  | { kind: 'wifi-direct'; online: boolean; hosting: boolean; phones: number | null; lanPhones: number };

export type NearbyReadinessGap = 'permission' | 'wifi' | 'location' | 'bluetooth';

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

export type NearbyOfflineServiceOptions = {
  localPub: string;
  /** Current authenticated room capability. Nearby exchange fails closed without it. */
  getRoomScope: () => ActiveRoomScope | null;
  /** Port of this phone's embedded node; peers' ports come from their records. */
  port: number;
  bridge: NearbyOfflineBridge;
  native: WifiDirectNative;
  localRelay: LocalLinkRelay;
  addGunPeer: (url: string) => void;
  setLocalLinkIceServer: (server: RTCIceServer | null) => void;
  /** The hub is reachable over a path the policy allows for discovery (Internet switch, metering). */
  hubReachable: () => Promise<boolean>;
  /**
   * The other members of the active room's signed roster: how many, and their SEA pubs. Drives LAN
   * NSD (silent for a lone user) and binds rotating radio ids to identities. Omitted or null =
   * unknown, and LAN discovery stays on.
   */
  getRoomPeers?: () => { count: number; pubs: readonly string[] } | null;
  /** Wi-Fi Direct + BLE permissions, asked in context the first time the phone is offline. */
  requestPermission: () => Promise<boolean>;
  /** False when the user explicitly turned Wi-Fi Direct off. */
  wifiDirectAllowed: boolean;
  /** The LAN provider switch (and `?nearby_lan=0` for device testing). */
  lanDiscovery?: boolean;
  /** Device testing only (`?nearby_ble=0`): skip BLE presence to exercise the Wi-Fi-only paths. */
  blePresence?: boolean;
  onReadinessGap?: (gap: NearbyReadinessGap) => void;
  onEvent?: (event: NearbyOfflineEvent) => void;
  events?: EventTarget;
  now?: () => number;
  random?: () => number;
  tickMs?: number;
  /** While the hub is reachable and no offline link is in use, the check runs this often (default 30 s). */
  onlineTickMs?: number;
  /** Debug/measurement override; production callers omit this and use the signed defaults. */
  discoveryTiming?: DiscoveryPolicyTiming;
};

/** After a failed create/join, wait before planning again. */
const GROUP_RETRY_MS = 20_000;
/** A join gets the native join timeout (hinted 35 s + unhinted retry) before replanning. */
const JOIN_WAIT_MS = 75_000;
const CREATE_WAIT_MS = 20_000;
/** A phone that hears absolutely nobody may itself be the one others can hear. During a later scan
 * window it briefly hosts the credential-protected room group, allowing a one-way observer to
 * join. The first window remains scan-only, so a genuinely lone phone does not form immediately. */
const SINGLETON_HOST_PROBE_MS = 45_000;
const SINGLETON_HOST_PROBE_TEARDOWN_MS = 60_000;
/** An owner with no clients this long removes its group. */
const EMPTY_GROUP_TEARDOWN_MS = 3 * 60_000;
/** Back online this long: the offline group is no longer needed and is left. */
const ONLINE_LEAVE_GROUP_MS = 60_000;
/** A group owner whose fixed-credential join failed is not an IinPublic group (or out of range). */
const FALLBACK_OWNER_COOLDOWN_MS = 5 * 60_000;
/**
 * The owner that keeps hosting in a conflict (lower id) waits this long for the other to leave; a
 * rival that cannot hear us (Bluetooth off, DNS-SD missed) never would, so we yield to it instead
 * and both groups end up as one. The loser normally leaves within a tick of hearing us.
 */
const OWNER_CONFLICT_UNRESOLVED_MS = 60_000;

/**
 * OPEN-36 offline mode (see `src/shared/nearby-offline.ts`), driven by the staged
 * `DiscoveryPolicy` (`src/shared/nearby-discovery-policy.ts`):
 * - LAN NSD peers the page's Gun with other phones' nodes, but only while the active room has
 *   another member or the hub is unavailable — a lone online user stays silent.
 * - The BLE beacon advertises whenever Bluetooth is on (and, online, already permitted); scans are
 *   duty-cycled with a quiet-singleton backoff.
 * - Wi-Fi Direct is network-free: offline it runs in scan windows; online it stays idle until an
 *   OFFLINE same-room phone needs a link so the two can exchange Talks (bridging that phone on to
 *   the hub is deferred). A group
 *   forms only for a proof-verified (or roster-bound) same-room phone the LAN does not reach.
 * Every sighting goes through one `NearbyCandidateRegistry`, so a phone seen over LAN, BLE and
 * DNS-SD (and across id rotations) is one logical peer.
 */
export class NearbyOfflineService {
  private readonly now: () => number;
  private readonly events: EventTarget;
  private id = '';
  private readonly registry = new NearbyCandidateRegistry({ ttlMs: NEARBY_RECORD_TTL_MS * 2, lanTtlMs: NEARBY_LAN_TTL_MS });
  private readonly policy: DiscoveryPolicy;
  private readonly dutyMetrics: DiscoveryDutyMetrics;
  private lastDecision: DiscoveryPolicyDecision | null = null;
  private lanRunning = false;
  private lanAllowed: boolean;
  private bleState = '';
  private readonly peeredUrls = new Set<string>();
  /** LAN phones seen over NSD. Gun-peered only while the hub is unreachable (see `peerLanPhones`). */
  private readonly lanUrls = new Set<string>();
  /** Hub reachability from the last tick; null before the first. */
  private hubOnline: boolean | null = null;
  private wifiDirectActive = false;
  private permissionDenied = false;
  private reportedGaps = new Set<NearbyReadinessGap>();
  private lastAdvertised = '';
  private busyUntil = 0;
  private ownsGroup = false;
  private joinedRecord: NearbyRecord | null = null;
  private relayAddress: string | null = null;
  private emptySince: number | null = null;
  /** Since when we keep hosting while another room owner stays (`yieldToOtherOwner`). */
  private ownerConflictSince: number | null = null;
  private lastPlan: OfflineGroupPlan | null = null;
  private singletonSince: number | null = null;
  private singletonProbeGroup = false;
  private lastFallback: WifiOnlyPlan['action'] = 'none';
  private readonly wdPeers = new Map<string, WifiDirectPeerSighting>();
  private readonly ownerCooldown = new Map<string, number>();
  private phonesSince: number | null = null;
  private fallbackJoinAddress: string | null = null;
  /** Which day's credentials the current fallback join uses. */
  private fallbackJoinAge: OfflineGroupAge = 0;
  /** Owners whose join with today's credentials failed: the next join tries yesterday's. */
  private readonly fallbackTryYesterday = new Set<string>();
  private hostDelayMs = 30_000;
  private onlineSince: number | null = null;
  private wifiDirectAllowed: boolean;
  /** Native re-sends its state with every discovery error; act on transitions only. */
  private lastGroupState: WifiDirectNativeState['state'] = 'idle';
  private blePresence: boolean;
  private leaveDelayMs = 20_000;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private unsubscribeNative: (() => void) | null = null;
  private disposed = false;

  private readonly candidateEvent = (event: Event): void => {
    const detail = (event as CustomEvent<{
      source?: unknown;
      transportId?: unknown;
      endpoint?: unknown;
      capabilities?: unknown;
    }>).detail;
    if (detail?.source !== 'mdns') return;
    const url = lanGunPeerUrl(detail.endpoint);
    const peerId = typeof detail.transportId === 'string' ? detail.transportId : '';
    const roomToken = this.opts.getRoomScope()?.roomToken;
    const capabilities = Array.isArray(detail.capabilities) ? detail.capabilities.map(String) : [];
    const advertisedRoomPrefix = capabilities.find((value) => value.startsWith('room-token:'))?.slice('room-token:'.length) || '';
    // Never peer with ourselves (a resolve without TXT falls back to the service name).
    if (!url || !peerId || !roomToken || !/^[a-f0-9]{8}$/.test(advertisedRoomPrefix)
      || !roomToken.startsWith(advertisedRoomPrefix)
      || peerId === this.id || peerId.endsWith(`-${this.id}`)) return;
    this.registry.observe({ source: 'lan', discoveryId: peerId.slice(-12), seenAt: this.now(), roomVerified: false, route: url });
    this.lanUrls.add(url);
    this.peerLanPhones();
  };

  /**
   * Direct Gun links to LAN phones only while the hub is unreachable. Online, every LAN phone is
   * already reached through the hub, and a full LAN mesh on top floods each write between every
   * pair: on four phones it slowed Talk delivery from ~12 s to minutes and lost the backgrounded
   * receiver's Talk (native-app/30, 2026-10-11). NSD keeps running online as proximity evidence.
   */
  private peerLanPhones(): void {
    if (this.hubOnline !== false) return;
    for (const url of this.lanUrls) {
      if (this.peeredUrls.has(url)) continue;
      this.peeredUrls.add(url);
      this.opts.addGunPeer(url);
      this.opts.onEvent?.({ type: 'lan-peer', url });
    }
  }

  private readonly serviceEvent = (event: Event): void => {
    const detail = (event as CustomEvent<{ txt?: unknown; deviceAddress?: unknown }>).detail;
    const record = parseNearbyTxt(detail?.txt, this.now(), typeof detail?.deviceAddress === 'string' ? detail.deviceAddress : undefined);
    const roomToken = this.opts.getRoomScope()?.roomToken;
    if (!record || !roomToken || !record.roomToken || !roomToken.startsWith(record.roomToken) || record.id === this.id) return;
    if (record.hostingHint) record.group = deriveOfflineGroupCredentials(this.opts.getRoomScope()!, this.now(), record.groupAge ?? 0);
    record.roomVerified = verifyNearbyTxtProof(record, roomToken);
    this.observeRecord(record, 'dns-sd');
  };

  private readonly peersEvent = (event: Event): void => {
    const peers = (event as CustomEvent<{ peers?: unknown }>).detail?.peers;
    if (!Array.isArray(peers)) return;
    const now = this.now();
    for (const raw of peers) {
      const peer = raw as { address?: unknown; groupOwner?: unknown; type?: unknown };
      if (typeof peer.address !== 'string' || !/^[0-9a-f:]{17}$/i.test(peer.address)) continue;
      this.wdPeers.set(peer.address.toLowerCase(), {
        address: peer.address.toLowerCase(),
        groupOwner: peer.groupOwner === true,
        type: typeof peer.type === 'string' ? peer.type : '',
        seenAt: now,
      });
    }
  };

  private readonly bleEvent = (event: Event): void => {
    const detail = (event as CustomEvent<{ payload?: unknown }>).detail;
    const roomToken = this.opts.getRoomScope()?.roomToken;
    const record = roomToken ? parseBlePresence(detail?.payload, this.now(), this.opts.port, roomToken) : null;
    if (!record || record.id === this.id) return;
    if (record.hostingHint) record.group = deriveOfflineGroupCredentials(this.opts.getRoomScope()!, this.now(), record.groupAge ?? 0);
    this.observeRecord(record, 'ble');
  };

  private observeRecord(record: NearbyRecord, via: 'ble' | 'dns-sd'): void {
    const previous = this.registry.list(this.now()).find((peer) => peer.discoveryIds.includes(record.id))?.record;
    const peer = this.registry.observe({
      source: via,
      discoveryId: record.id,
      seenAt: record.seenAt,
      roomVerified: record.roomVerified === true,
      ...(record.deviceAddress ? { route: record.deviceAddress } : {}),
      record,
    });
    if (!previous || !!previous.group !== !!record.group) {
      this.opts.onEvent?.({ type: 'wd-record', id: record.id, hosting: !!peer.record?.group, via });
    }
  }

  constructor(private readonly opts: NearbyOfflineServiceOptions) {
    this.wifiDirectAllowed = opts.wifiDirectAllowed;
    this.blePresence = opts.blePresence !== false;
    this.lanAllowed = opts.lanDiscovery !== false;
    this.now = opts.now ?? Date.now;
    this.events = opts.events ?? window;
    this.policy = new DiscoveryPolicy(opts.discoveryTiming);
    this.dutyMetrics = new DiscoveryDutyMetrics(this.now());
  }

  async start(): Promise<void> {
    const scope = this.opts.getRoomScope();
    if (!scope) throw new Error('active room scope is required for nearby exchange');
    this.id = await rotatingNearbyId(this.opts.localPub, this.now(), scope.roomToken);
    if (this.disposed) return;
    this.events.addEventListener('iinpublic-nearby-candidate', this.candidateEvent);
    this.events.addEventListener('iinpublic-nearby-wd-service', this.serviceEvent);
    this.events.addEventListener('iinpublic-nearby-ble', this.bleEvent);
    this.events.addEventListener('iinpublic-nearby-wd-peers', this.peersEvent);
    this.unsubscribeNative = this.opts.native.onState((state) => { void this.handleGroupState(state); });
    this.timer = setInterval(() => {
      // Online and idle, each check (bridge reads, a hub-status request through the node) ran every
      // 5 s for nothing (OPEN-124). Offline or searching, it keeps the 5 s pace; events tick at once.
      const relaxed = this.hubOnline && !this.wifiDirectActive && this.lastDecision?.stage?.startsWith('online') === true;
      if (relaxed && this.now() - this.lastTickAt < (this.opts.onlineTickMs ?? 30_000)) return;
      void this.tick();
    }, this.opts.tickMs ?? 5_000);
    // A group left over from before a restart (Android keeps it) still needs its relay and peer —
    // and must not be re-created by the planner, which would drop its clients.
    this.opts.bridge.refreshWifiDirectState?.();
    await this.handleGroupState(this.opts.native.getState());
    await this.tick();
  }

  /**
   * The user's Settings switches (both on by default). Wi-Fi Direct off: stop scanning and leave the
   * offline group right away. Bluetooth off: stop the presence beacon; Wi-Fi discovery remains.
   */
  updateSettings(settings: { wifiDirect: boolean; bluetooth: boolean; lan?: boolean }): void {
    this.blePresence = settings.bluetooth;
    this.wifiDirectAllowed = settings.wifiDirect;
    if (settings.lan !== undefined) this.lanAllowed = settings.lan;
    this.policy.reset();
    if (!settings.lan && settings.lan !== undefined) this.applyLan(false);
    if (!settings.bluetooth) this.applyBle(false, false);
    if (!settings.wifiDirect) {
      const state = this.opts.native.getState();
      if ((state.state === 'owner' || state.state === 'client') && this.isRoomGroup(state.networkName)) {
        this.ownsGroup = false;
        this.singletonProbeGroup = false;
        this.opts.native.leaveGroup();
      }
      if (this.wifiDirectActive) this.stopWifiDirect('disabled-in-settings');
    }
    void this.tick();
  }

  /** Room change or an explicit retry: forget the quiet-singleton backoff. */
  resetDiscoveryBackoff(): void {
    this.policy.reset();
    this.singletonSince = null;
    void this.tick();
  }

  /** Plain-language state for the Settings screen. */
  getStatus(): NearbyStatus {
    const state = this.opts.native.getState();
    const lanPhones = this.lanUrls.size;
    if ((state.state === 'owner' || state.state === 'client') && this.isRoomGroup(state.networkName)) {
      return {
        kind: 'wifi-direct',
        online: this.isOnlineStage(),
        hosting: state.state === 'owner',
        // Only the host knows how many phones joined.
        phones: state.state === 'owner' ? state.clientCount ?? 0 : null,
        lanPhones,
      };
    }
    if (!this.wifiDirectAllowed) return { kind: 'off', lanPhones };
    const readiness = this.readRawReadiness();
    if (readiness?.wifiEnabled === false) return { kind: 'blocked', gap: 'wifi', lanPhones };
    if (readiness?.locationEnabled === false) return { kind: 'blocked', gap: 'location', lanPhones };
    if (this.permissionDenied || readiness?.permission === false) return { kind: 'blocked', gap: 'permission', lanPhones };
    if (this.lastDecision?.stage === 'offline-quiet') {
      return { kind: 'quiet', lanPhones, nextScanInSeconds: Math.max(0, Math.round((this.lastDecision.nextReviewAt - this.now()) / 1000)) };
    }
    if (this.wifiDirectActive || this.lastDecision?.stage === 'offline-searching' || this.lastDecision?.stage === 'offline-peers') {
      return { kind: 'searching', lanPhones };
    }
    return { kind: 'standby', lanPhones };
  }

  getDiagnostics(): Record<string, unknown> {
    const now = this.now();
    const nativeState = this.opts.native.getState();
    // The Android owner state contains the active group passphrase, and a join plan contains both
    // that credential and the full room capability used to derive it. Diagnostics are commonly
    // attached to E2E failures and copied into support reports, so expose only routing/status data.
    const { passphrase: _passphrase, ...safeGroupState } = nativeState;
    const safeLastPlan = this.lastPlan?.action === 'join'
      ? {
        action: 'join',
        record: {
          id: this.lastPlan.record.id,
          port: this.lastPlan.record.port,
          joinByCredential: this.lastPlan.record.joinByCredential,
          hostScore: this.lastPlan.record.hostScore,
          hosting: true,
          ...(this.lastPlan.record.deviceAddress ? { deviceAddress: this.lastPlan.record.deviceAddress } : {}),
        },
      }
      : this.lastPlan;
    return {
      id: this.id,
      lanPeers: [...this.registry.lanIds(now)],
      gunPeers: [...this.peeredUrls],
      wifiDirectActive: this.wifiDirectActive,
      permissionDenied: this.permissionDenied,
      stage: this.lastDecision?.stage ?? null,
      lanNsd: this.lanRunning,
      backoff: this.policy.getBackoffState(),
      discoveryDuty: this.dutyMetrics.snapshot(now),
      nativeMeasurements: (() => {
        try { return this.opts.bridge.measurementDiagnostics ? JSON.parse(this.opts.bridge.measurementDiagnostics()) : null; } catch { return null; }
      })(),
      // One row per logical peer: sightings over LAN/BLE/DNS-SD and across id rotations merge.
      peers: this.registry.list(now).map((peer) => ({
        ids: peer.discoveryIds,
        identityBound: !!peer.seaPub,
        eligible: peer.eligible,
        onLan: peer.onLan,
        sources: peer.sources,
        hosting: !!peer.record?.group,
        ageSeconds: Math.round((now - peer.lastSeenAt) / 1000),
      })),
      wifiDirectPeerSightings: {
        total: [...this.wdPeers.values()].filter((peer) => now - peer.seenAt <= 30_000).length,
        owners: [...this.wdPeers.values()].filter((peer) => now - peer.seenAt <= 30_000 && peer.groupOwner).length,
      },
      group: safeGroupState,
      relayAddress: this.relayAddress,
      lastPlan: safeLastPlan,
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.events.removeEventListener('iinpublic-nearby-candidate', this.candidateEvent);
    this.events.removeEventListener('iinpublic-nearby-wd-service', this.serviceEvent);
    this.events.removeEventListener('iinpublic-nearby-ble', this.bleEvent);
    this.events.removeEventListener('iinpublic-nearby-wd-peers', this.peersEvent);
    this.unsubscribeNative?.();
    this.opts.bridge.stopLanDiscovery();
    this.lanRunning = false;
    if (this.wifiDirectActive) this.opts.bridge.stopWifiDirectServiceDiscovery();
    if (this.wifiDirectActive || this.bleState) this.opts.bridge.stopBlePresence();
    this.bleState = '';
    if (this.ownsGroup) this.opts.native.leaveGroup();
    this.opts.setLocalLinkIceServer(null);
    this.dutyMetrics.record({ lanNsd: false, bleAdvertise: false, bleScan: false, wifiDirectDiscovery: false }, this.now());
  }

  // ── Periodic work ─────────────────────────────────────────────────────────────────────────

  private lastTickAt = 0;

  private async tick(): Promise<void> {
    if (this.disposed || this.ticking) return;
    this.ticking = true;
    this.lastTickAt = this.now();
    try {
      await this.refreshId();
      const scope = this.opts.getRoomScope();
      const roster = this.opts.getRoomPeers?.() ?? null;
      if (scope && roster) this.registry.bindRoster(roster.pubs, scope.roomToken, this.now());
      this.prune();
      this.reassertGunPeers();
      // Offline groups need Android 10+ (app-chosen credentials); older phones use the LAN path only.
      const caps = this.opts.native.capabilities();
      const readiness = this.readRawReadiness();
      // A grant changed in Android Settings is visible without restarting IinPublic.
      if (readiness?.permission === true) {
        this.permissionDenied = false;
        this.reportedGaps.delete('permission');
      }
      const env = { nativeBridge: true, readiness, permissionDenied: this.permissionDenied };
      const wifiAvailability = discoveryProviderAvailability('wifi-direct', this.wifiDirectAllowed, env);
      const wifiDirectUsable = wifiAvailability !== 'unsupported' && wifiAvailability !== 'radio-off'
        && this.wifiDirectAllowed && !this.permissionDenied && caps.wifiDirect && caps.joinByCredential;
      const state = this.opts.native.getState();
      const inGroup = state.state === 'owner' || state.state === 'client';
      const ourGroup = inGroup && this.isRoomGroup(state.networkName);
      const soleOwner = this.isSoleOwner(state);
      // A room group from another room, from before yesterday, or one Android kept from an earlier
      // app process with other credentials (the OS keeps a Wi-Fi Direct group after the app is
      // killed or its data cleared) is never ours: leave it, or it blocks hosting
      // and joining the current room's group forever. Other apps' groups are left alone.
      if (inGroup && !ourGroup && state.networkName?.startsWith(OFFLINE_GROUP_NAME_PREFIX)) {
        this.ownsGroup = false;
        this.singletonProbeGroup = false;
        this.opts.onEvent?.({ type: 'stale-group-left', networkName: state.networkName });
        this.opts.native.leaveGroup();
        return;
      }
      const offline = !(await this.opts.hubReachable().catch(() => false));
      if (this.disposed) return;
      this.hubOnline = !offline;
      this.peerLanPhones();
      const now = this.now();
      // Online, the beacon runs only with an already-granted permission: no OS prompt mid-exchange.
      const bleAvailable = discoveryProviderAvailability('bluetooth', this.blePresence, env);
      // The beacon is the Wi-Fi Direct rendezvous, so it needs a phone that can join by credential.
      const bleUsable = this.blePresence && bleAvailable === 'on' && !this.permissionDenied
        && caps.wifiDirect && caps.joinByCredential
        && (offline || readiness?.permission === true);
      const lanIds = this.registry.lanIds(now);
      // Network-free: any eligible phone the LAN does not reach needs a link while we are offline;
      // while we reach the hub, only an OFFLINE phone does (so we can exchange Talks; online pairs
      // use the hub).
      const groupCandidates = this.registry.eligibleRecords(now)
        .filter((record) => record.id !== this.id && !lanIds.has(record.id) && record.joinByCredential
          && (offline || !record.online)).length;
      const decision = this.policy.decide({
        now,
        lan: this.lanAllowed,
        wifiDirect: wifiDirectUsable,
        bluetooth: bleUsable,
        hubForDiscovery: !offline,
        roomPeerCount: roster ? roster.count : null,
        radioPeers: this.registry.freshCount(now),
        groupCandidates,
        inGroup: ourGroup,
        ownsEmptyGroup: soleOwner,
      });
      if (decision.stage !== this.lastDecision?.stage || decision.lanNsd !== this.lastDecision.lanNsd
        || decision.bleScan !== this.lastDecision.bleScan || decision.wifiDirectDiscovery !== this.lastDecision.wifiDirectDiscovery) {
        this.opts.onEvent?.({ type: 'stage', stage: decision.stage, lanNsd: decision.lanNsd, bleScan: decision.bleScan, wifiDirectDiscovery: decision.wifiDirectDiscovery });
      }
      this.lastDecision = decision;
      this.dutyMetrics.record({
        lanNsd: decision.lanNsd,
        bleAdvertise: decision.bleAdvertise && !this.permissionDenied,
        bleScan: decision.bleScan && !(inGroup && offline && !soleOwner),
        wifiDirectDiscovery: decision.wifiDirectDiscovery,
      }, now);
      this.applyLan(decision.lanNsd);
      // Online with no offline phone left to exchange with: the hub path (and the hub-matchmade upgrade)
      // serve everyone; free the radio after a dwell.
      this.onlineSince = !offline && ourGroup && groupCandidates === 0 ? (this.onlineSince ?? now) : null;
      if (this.onlineSince !== null && now - this.onlineSince >= ONLINE_LEAVE_GROUP_MS) {
        this.onlineSince = null;
        this.ownsGroup = false;
        this.singletonProbeGroup = false;
        this.opts.native.leaveGroup();
        if (this.wifiDirectActive) this.stopWifiDirect('hub-reachable');
        this.applyBle(decision.bleAdvertise, decision.bleScan);
        return;
      }
      if (decision.wifiDirectDiscovery && !this.wifiDirectActive) await this.startWifiDirect();
      else if (!decision.wifiDirectDiscovery && this.wifiDirectActive && !inGroup) {
        this.stopWifiDirect(offline ? 'quiet-backoff' : 'hub-reachable');
      }
      if (this.disposed) return;
      this.applyBle(decision.bleAdvertise && !this.permissionDenied, decision.bleScan && !(inGroup && offline && !soleOwner));
      if (!this.wifiDirectActive) return;
      this.advertise();
      if (inGroup) {
        if (state.state === 'owner' && this.ownsGroup && this.yieldToOtherOwner(now)) return;
        if (state.state === 'owner' && this.ownsGroup && this.fallback(offline, state)) return;
        return this.maybeTearDown(state);
      }
      if (state.state === 'forming' || state.state === 'joining' || this.now() < this.busyUntil) return;
      this.plan(decision.groupFormation, offline);
    } finally {
      this.ticking = false;
    }
  }

  private isOnlineStage(): boolean {
    return this.lastDecision?.stage?.startsWith('online') === true;
  }

  /** LAN NSD (advertise + discover) on or off; restarted with every id rotation while on. */
  private applyLan(wanted: boolean): void {
    const scope = this.opts.getRoomScope();
    if (wanted && scope && this.id) {
      if (this.lanRunning) return;
      this.lanRunning = true;
      this.opts.bridge.startLanDiscovery(this.opts.port, this.id, scope.roomToken.slice(0, 8));
    } else if (this.lanRunning) {
      this.lanRunning = false;
      this.opts.bridge.stopLanDiscovery();
    }
  }

  /** The BLE beacon: advertise (cheap) and, inside scan windows, scan. */
  private applyBle(advertiseWanted: boolean, scan: boolean): void {
    const scope = this.opts.getRoomScope();
    if (!advertiseWanted || !scope || !this.id) {
      if (this.bleState) {
        this.bleState = '';
        this.opts.bridge.stopBlePresence();
      }
      return;
    }
    const caps = this.opts.native.capabilities();
    const state = this.opts.native.getState();
    const hosting = state.state === 'owner' && this.isRoomGroup(state.networkName);
    const payload = encodeBlePresence({
      id: this.id, canHost: caps.wifiDirect, joinByCredential: caps.joinByCredential, hostScore: caps.hostScore,
      roomToken: scope.roomToken, hosting, groupAge: this.groupAge(state.networkName) ?? 0, online: this.isOnlineStage(),
    });
    const next = `${payload}|${scan}`;
    if (next === this.bleState) return;
    this.bleState = next;
    this.opts.bridge.startBlePresence(payload, scan);
  }

  private plan(mayForm: boolean, offline: boolean): void {
    const caps = this.opts.native.capabilities();
    const now = this.now();
    // Only proof-verified or roster-bound phones: a short room prefix can collide or be replayed.
    const plan = planOfflineGroup({
      self: { id: this.id, canHost: caps.wifiDirect, joinByCredential: caps.joinByCredential, hostScore: caps.hostScore },
      // Every eligible phone takes part in the election (online ones too) so all sides agree on
      // one host; whether to act at all is the policy's `groupFormation`.
      records: this.registry.eligibleRecords(now),
      lanIds: this.registry.lanIds(now),
      now,
    });
    if (plan.action !== 'none' || plan.reason !== 'no-offline-peers') this.singletonSince = null;
    if (plan.action !== this.lastPlan?.action || (plan.action === 'join' && this.lastPlan?.action === 'join' && plan.record.id !== this.lastPlan.record.id)) {
      this.opts.onEvent?.({ type: 'plan', plan });
    }
    this.lastPlan = plan;
    if (plan.action === 'none' && plan.reason === 'no-offline-peers') {
      // A scoped credential join to an already-visible owner is safe even though the policy has
      // no proof-verified candidate to elect as a *new* host (see fallback's boundary comment).
      if (this.fallback(offline, this.opts.native.getState())) return;
      // "Singleton" must mean that every discovery route is quiet. A raw P2P sighting cannot
      // authenticate a room member, but it is still enough evidence that this phone is the
      // one-way observer rather than the unheard peer. Let the unheard peer perform the bounded
      // host probe; once it becomes an owner, this observer can join with room credentials.
      const hasRecentRawPeer = [...this.wdPeers.values()]
        .some((peer) => now - peer.seenAt <= 30_000);
      if (hasRecentRawPeer) {
        this.singletonSince = null;
        return;
      }
      if (!offline) {
        this.singletonSince = null;
        return;
      }
      if (caps.wifiDirect && caps.joinByCredential) {
        this.singletonSince ??= now;
        if (now - this.singletonSince >= SINGLETON_HOST_PROBE_MS) {
          const credentials = this.currentCredentials();
          if (!credentials) return;
          this.singletonSince = null;
          this.singletonProbeGroup = true;
          this.ownsGroup = true;
          this.busyUntil = now + CREATE_WAIT_MS;
          this.opts.onEvent?.({ type: 'plan', plan: { action: 'host' } });
          this.lastPlan = { action: 'host' };
          this.opts.native.createGroup(credentials);
          return;
        }
      }
    }
    // An owner seen only as a bare Wi-Fi Direct sighting is not in the election (no record), so a
    // phone that cannot hear the host's beacon or TXT — Bluetooth off, DNS-SD frames missed — would
    // elect itself or wait on a peer that already joined that owner, and a second group forms that
    // the first never hears (M10, native-app/30, 2026-12-04). Try the visible owner with the room's
    // credentials first: only a room group accepts them, and a refused owner is cooled down, after
    // which the election proceeds.
    if ((plan.action === 'host' || plan.action === 'wait') && this.fallback(offline, this.opts.native.getState())) return;
    if (!mayForm) return;
    if (plan.action === 'host') {
      const credentials = this.currentCredentials();
      if (!credentials) return;
      this.ownsGroup = true;
      this.busyUntil = this.now() + CREATE_WAIT_MS;
      this.opts.native.createGroup(credentials);
    } else if (plan.action === 'join') {
      this.ownsGroup = true;
      this.joinedRecord = plan.record;
      this.busyUntil = this.now() + JOIN_WAIT_MS;
      this.opts.native.joinGroup(joinableCredentials(plan.record.group));
    }
  }

  /** Wi-Fi-only path when neither BLE nor DNS-SD has reported anyone. Returns true if it acted. */
  private fallback(offline: boolean, state: WifiDirectNativeState): boolean {
    // Plain P2P sightings do not prove room membership, so they may never cause an uncredentialed
    // classic join or elect a host. They may, however, trigger an Android 10+ credential join to a
    // *visible owner* using credentials derived from this phone's authenticated room capability.
    // A foreign group rejects that WPA2 credential; after a successful join, signed room/mesh
    // checks still gate all data. This is the liveness path when BLE/DNS-SD discovery is one-way.
    if (!this.opts.getRoomScope()) return false;
    if (!offline || this.registry.lanIds(this.now()).size > 0) return false;
    const now = this.now();
    const plan = planWifiOnlyFallback({
      state: state.state === 'owner' ? 'owner' : 'idle',
      clientCount: state.clientCount ?? 0,
      peers: [...this.wdPeers.values()],
      cooldownUntil: this.ownerCooldown,
      phonesSince: this.phonesSince,
      emptySince: this.emptySince,
      hostDelayMs: this.hostDelayMs,
      leaveDelayMs: this.leaveDelayMs,
      now,
    });
    if (plan.action !== this.lastFallback) this.opts.onEvent?.({ type: 'fallback', plan });
    this.lastFallback = plan.action;
    switch (plan.action) {
      case 'none':
        return false;
      case 'join': {
        // A raw sighting does not say which day's credentials the owner's group uses: today's
        // first, then (after that join fails) yesterday's, for a group formed before the day changed.
        const age: OfflineGroupAge = this.fallbackTryYesterday.has(plan.address) ? 1 : 0;
        const joinCredentials = this.currentCredentials(age);
        if (!joinCredentials) return false;
        this.ownsGroup = true;
        this.fallbackJoinAddress = plan.address;
        this.fallbackJoinAge = age;
        this.busyUntil = now + JOIN_WAIT_MS;
        this.opts.native.joinGroup(joinCredentials);
        return true;
      }
      case 'host': {
        // A non-owner raw sighting contains no authenticated host-election record. Never turn it
        // into a competing group; the separately bounded singleton probe applies only when there
        // are literally no recent sightings on any route.
        return false;
      }
      case 'leave-and-join':
        // Our empty group loses to the other owner; the next idle tick joins it.
        this.emptySince = null;
        this.ownsGroup = false;
        this.singletonProbeGroup = false;
        this.busyUntil = now + 3_000;
        this.opts.native.leaveGroup();
        return true;
    }
  }

  /** Owns the room's group and nobody has joined it yet. */
  private isSoleOwner(state: WifiDirectNativeState): boolean {
    return state.state === 'owner' && (state.clientCount ?? 0) === 0
      && this.isRoomGroup(state.networkName);
  }

  /**
   * Another phone hosts the same room group and outranks this one (`planOwnerConflict`): leave, and
   * the next idle tick joins it with the shared credentials. Members of the group we leave fall
   * back to idle and join the remaining owner the same way.
   */
  private yieldToOtherOwner(now: number): boolean {
    const plan = planOwnerConflict({
      selfId: this.id,
      records: this.registry.eligibleRecords(now),
      lanIds: this.registry.lanIds(now),
      now,
    });
    const to = plan.action === 'yield' ? plan.record : plan.rival;
    if (!to) { this.ownerConflictSince = null; return false; }
    if (plan.action === 'keep') {
      this.ownerConflictSince ??= now;
      if (now - this.ownerConflictSince < OWNER_CONFLICT_UNRESOLVED_MS) return false;
    }
    this.ownerConflictSince = null;
    this.opts.onEvent?.({ type: 'owner-yield', to: to.id, ...(plan.action === 'keep' ? { unresolved: true } : {}) });
    this.emptySince = null;
    this.ownsGroup = false;
    this.singletonProbeGroup = false;
    this.busyUntil = now + 3_000;
    this.opts.native.leaveGroup();
    return true;
  }

  private maybeTearDown(state: WifiDirectNativeState): void {
    if (!this.ownsGroup || state.state !== 'owner') { this.emptySince = null; return; }
    if ((state.clientCount ?? 0) > 0) {
      this.emptySince = null;
      this.singletonProbeGroup = false;
      return;
    }
    this.emptySince ??= this.now();
    const teardownMs = this.singletonProbeGroup ? SINGLETON_HOST_PROBE_TEARDOWN_MS : EMPTY_GROUP_TEARDOWN_MS;
    if (this.now() - this.emptySince < teardownMs) return;
    this.emptySince = null;
    this.singletonProbeGroup = false;
    this.ownsGroup = false;
    this.opts.native.leaveGroup();
  }

  // ── Wi-Fi Direct discovery ────────────────────────────────────────────────────────────────

  private async startWifiDirect(): Promise<void> {
    const readiness = this.readReadiness();
    if (!readiness.permission) {
      const granted = await this.opts.requestPermission().catch(() => false);
      if (this.disposed) return;
      if (!granted) {
        // Ask once per app session; the toast leads to the app's settings from then on.
        this.permissionDenied = true;
        this.reportGap('permission');
        this.opts.onEvent?.({ type: 'wifi-direct', active: false, reason: 'permission-denied' });
        return;
      }
    }
    if (!readiness.wifiEnabled) this.reportGap('wifi');
    if (!readiness.locationEnabled) this.reportGap('location');
    if (!readiness.bluetoothEnabled) this.reportGap('bluetooth');
    this.wifiDirectActive = true;
    const random = this.opts.random ?? Math.random;
    this.hostDelayMs = 15_000 + Math.round(random() * 30_000);
    this.leaveDelayMs = 10_000 + Math.round(random() * 20_000);
    this.lastAdvertised = '';
    this.advertise();
    this.opts.bridge.startWifiDirectServiceDiscovery();
    this.opts.onEvent?.({ type: 'wifi-direct', active: true });
  }

  private stopWifiDirect(reason: string): void {
    this.wifiDirectActive = false;
    this.lastAdvertised = '';
    this.registry.clearRadioRecords();
    this.opts.bridge.stopWifiDirectServiceDiscovery();
    this.opts.onEvent?.({ type: 'wifi-direct', active: false, reason });
  }

  private advertise(): void {
    if (!this.wifiDirectActive || !this.id) return;
    const scope = this.opts.getRoomScope();
    if (!scope) {
      this.stopWifiDirect('no-active-room');
      return;
    }
    const caps = this.opts.native.capabilities();
    const state = this.opts.native.getState();
    const group = state.state === 'owner' && state.networkName && state.passphrase
      ? { networkName: state.networkName, passphrase: state.passphrase, ...(state.frequencyMhz ? { frequencyMhz: state.frequencyMhz } : {}) }
      : null;
    const self = { id: this.id, canHost: caps.wifiDirect, joinByCredential: caps.joinByCredential, hostScore: caps.hostScore };
    const inGroup = state.state === 'owner' || state.state === 'client';
    const txt = JSON.stringify(encodeNearbyTxt({ ...self, port: this.opts.port, roomToken: scope.roomToken, group, groupAge: this.groupAge(state.networkName) ?? 0, online: this.isOnlineStage() }));
    const advertisementState = txt + (inGroup ? '|in-group' : '');
    // Keep the same scan policy as tick(): an online group member watches for offline peers.
    // Unconditionally stopping here makes every tick start the scanner and immediately stop it.
    if (this.bleState) this.applyBle(true, (this.lastDecision?.bleScan ?? true) && (!inGroup || this.isOnlineStage() || this.isSoleOwner(state)));
    if (advertisementState === this.lastAdvertised) return;
    this.lastAdvertised = advertisementState;
    this.opts.bridge.advertiseWifiDirectService(txt);
  }

  // ── Group state ───────────────────────────────────────────────────────────────────────────

  private async handleGroupState(state: WifiDirectNativeState): Promise<void> {
    if (this.disposed) return;
    const previous = this.lastGroupState;
    this.lastGroupState = state.state;
    // A repeated 'failed' (native re-sends state with every discovery error) must not keep pushing
    // the retry back — on hardware it parked a phone whose first join failed indefinitely.
    if (state.state === 'failed' && previous === 'failed') return;
    this.opts.onEvent?.({ type: 'group', state: state.state, ...(state.localIp ? { localIp: state.localIp } : {}), ...(state.ownerIp ? { ownerIp: state.ownerIp } : {}) });
    if ((state.state === 'owner' || state.state === 'client') && state.localIp) {
      this.busyUntil = 0;
      // Our own offline group, kept by Android across an app restart: manage it as ours again.
      if (this.isRoomGroup(state.networkName)) this.ownsGroup = true;
      if (this.relayAddress !== state.localIp) {
        try {
          const server = await this.opts.localRelay.start(state.localIp);
          if (this.disposed) return;
          this.relayAddress = state.localIp;
          this.opts.setLocalLinkIceServer(server);
        } catch {
          this.relayAddress = null;
          this.opts.setLocalLinkIceServer(null);
        }
      }
      if (state.state === 'client' && state.ownerIp) {
        const url = `http://${state.ownerIp}:${this.joinedRecord?.port ?? this.opts.port}/gun`;
        if (!this.peeredUrls.has(url)) {
          this.peeredUrls.add(url);
          this.opts.addGunPeer(url);
        }
      }
      // An owner advertises its credentials right away so waiting phones can join.
      this.advertise();
      return;
    }
    if (state.state === 'idle' || state.state === 'failed') {
      if (this.relayAddress) {
        this.relayAddress = null;
        this.opts.setLocalLinkIceServer(null);
      }
      this.ownsGroup = false;
      this.singletonProbeGroup = false;
      this.joinedRecord = null;
      this.emptySince = null;
      this.ownerConflictSince = null;
      if (state.state === 'failed') {
        this.busyUntil = this.now() + GROUP_RETRY_MS;
        const address = this.fallbackJoinAddress;
        if (address && this.fallbackJoinAge === 0) {
          this.fallbackTryYesterday.add(address);
        } else if (address) {
          this.fallbackTryYesterday.delete(address);
          this.ownerCooldown.set(address, this.now() + FALLBACK_OWNER_COOLDOWN_MS);
        }
      }
      this.fallbackJoinAddress = null;
      this.advertise();
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────────────────────

  /**
   * Gun drops a peer from its list when the socket closes (mesh.bye), and never reconnects it —
   * seen on hardware when the group owner's app restarted: the client's roster stayed empty for
   * minutes. Re-add every peer we still want each tick; `addGunPeer` is a no-op while the peer is
   * present and otherwise probes until the node answers. Group-owner URLs only while we are a client.
   */
  private reassertGunPeers(): void {
    const state = this.opts.native.getState();
    const ownerUrl = state.state === 'client' && state.ownerIp
      ? `http://${state.ownerIp}:${this.joinedRecord?.port ?? this.opts.port}/gun`
      : null;
    for (const url of this.peeredUrls) {
      if (url.includes('://192.168.49.') && url !== ownerUrl) continue;
      // LAN phones only while offline (see `peerLanPhones`); a link made offline lapses online.
      if (this.hubOnline !== false && this.lanUrls.has(url)) continue;
      this.opts.addGunPeer(url);
    }
    if (ownerUrl && !this.peeredUrls.has(ownerUrl)) {
      this.peeredUrls.add(ownerUrl);
      this.opts.addGunPeer(ownerUrl);
    }
  }

  private async refreshId(): Promise<void> {
    const scope = this.opts.getRoomScope();
    if (!scope) return;
    const next = await rotatingNearbyId(this.opts.localPub, this.now(), scope.roomToken);
    if (next === this.id || this.disposed) return;
    this.id = next;
    if (this.lanRunning) this.opts.bridge.startLanDiscovery(this.opts.port, this.id, scope.roomToken.slice(0, 8));
    this.advertise();
  }

  private prune(): void {
    const now = this.now();
    this.registry.prune(now);
    for (const [address, peer] of this.wdPeers) if (now - peer.seenAt > 60_000) this.wdPeers.delete(address);
    const phones = [...this.wdPeers.values()].some((peer) => now - peer.seenAt <= 30_000 && /^10-/.test(peer.type));
    this.phonesSince = phones ? (this.phonesSince ?? now) : null;
  }

  private readRawReadiness(): DiscoveryReadiness | null {
    try {
      return JSON.parse(this.opts.bridge.nearbyReadiness()) as DiscoveryReadiness;
    } catch {
      return null;
    }
  }

  private readReadiness(): NearbyReadiness {
    try {
      const value = JSON.parse(this.opts.bridge.nearbyReadiness()) as Partial<NearbyReadiness>;
      const raw = value as Partial<NearbyReadiness> & { bluetoothPermission?: boolean; ble?: boolean };
      return {
        // Wi-Fi Direct can use DNS-SD without the optional Bluetooth beacon.
        permission: raw.permission === true,
        wifiEnabled: raw.wifiEnabled !== false,
        locationEnabled: raw.locationEnabled !== false,
        bluetoothEnabled: raw.ble === false || raw.bluetoothEnabled !== false,
      };
    } catch {
      return { permission: false, wifiEnabled: true, locationEnabled: true, bluetoothEnabled: true };
    }
  }

  private reportGap(gap: NearbyReadinessGap): void {
    if (this.reportedGaps.has(gap)) return;
    this.reportedGaps.add(gap);
    this.opts.onReadinessGap?.(gap);
  }

  /** Today's credentials: the ones a new group is formed with. */
  private currentCredentials(age: OfflineGroupAge = 0) {
    const scope = this.opts.getRoomScope();
    return scope ? deriveOfflineGroupCredentials(scope, this.now(), age) : null;
  }

  /** Which day's credentials this room's group uses (null: not this room's group). */
  private groupAge(networkName: string | null | undefined): OfflineGroupAge | null {
    const scope = this.opts.getRoomScope();
    return scope ? offlineGroupAge(scope, networkName, this.now()) : null;
  }

  /** This room's group, with today's or yesterday's credentials (it keeps them across the day change). */
  private isRoomGroup(networkName: string | null | undefined): boolean {
    return this.groupAge(networkName) !== null;
  }
}

/** Returns the bridge when the Android shell exposes offline discovery, else null. */
export function readNearbyOfflineBridge(win: unknown = typeof window !== 'undefined' ? window : undefined): NearbyOfflineBridge | null {
  const bridge = (win as { IinPublicNearby?: Partial<NearbyOfflineBridge> } | undefined)?.IinPublicNearby;
  if (!bridge || typeof bridge.startLanDiscovery !== 'function' || typeof bridge.nearbyReadiness !== 'function') return null;
  return bridge as NearbyOfflineBridge;
}
