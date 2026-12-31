import { activeRoomScope } from '../shared/active-exchange-room';
import { ConnectionManager, type NetworkInterface } from '../shared/connection-manager';
import type { LocalSearchSettings, LocalSearchState, NearbyOfflineEvent, NearbyReadinessGap } from '../shared/nearby-local-search';
import { hubDiscoveryPathAllowed } from '../shared/nearby-discovery-policy';
import { AndroidWifiDirectNative, EmbeddedNodeLocalRelay } from '../web/services/android-wifi-direct-native';
import { fetchWithTimeout } from '../web/services/fetch-with-timeout';
import type { NativeRadioLink, RadioSnapshot } from './native-radio-link';
import type { NearbySightings } from './nearby-close-people';
import { NearbyOfflineService } from './nearby-offline-service';

export type NearbyLocalSearchPorts = {
  radio: NativeRadioLink;
  apiBase: string;
  /** My signing key while this node runs its network, else null: the search then stops. */
  localPub: () => string | null;
  settings: () => LocalSearchSettings | null;
  /** Somebody looks at the app: then the hub is asked at every check. */
  onScreen: () => boolean;
  /** The people on my Nearby (or Place) list. */
  listedPubs: () => string[] | null;
  addGunPeer: (url: string) => void;
  /** I joined or left a Wi-Fi Direct group: every path to the people nearby changed. */
  networkChanged: () => void;
  onEvent: (event: NearbyOfflineEvent) => void;
  onReadinessGap: (gap: NearbyReadinessGap) => void;
  /** Who the radios hear; null when the search stops. */
  onSightings?: (sightings: NearbySightings | null) => void;
  log: (message: string) => void;
};

/**
 * Looks for people over Wi-Fi, Bluetooth and Wi-Fi Direct for as long as the node runs, whether or
 * not a window is open (owner, 2026-12-23). `sync()` makes it match the settings; Android may also
 * stop the radios by itself, which a new `generation` in its report tells.
 */
export class NearbyLocalSearch {
  private service: NearbyOfflineService | null = null;
  private native: AndroidWifiDirectNative | null = null;
  private runningKey = '';
  private runningSwitches = '';
  private readonly stopListening: () => void;

  constructor(private readonly ports: NearbyLocalSearchPorts) {
    this.stopListening = ports.radio.onSnapshot(() => this.sync());
  }

  sync(): void {
    const radio = this.ports.radio.current();
    const settings = this.ports.settings();
    const pub = this.ports.localPub();
    if (!radio?.enabled || !settings?.room || !pub || !['active', 'starting'].includes(settings.room.exchangeState)) {
      this.stop();
      return;
    }
    const { room } = settings;
    const key = JSON.stringify([pub, radio.generation, room.roomId, room.networkId, room.protocolEpoch, room.manifestSequence, room.manifestHash]);
    const switches = JSON.stringify([settings.lan, settings.bluetooth, settings.wifiDirect]);
    if (this.service && key === this.runningKey) {
      if (switches !== this.runningSwitches) {
        this.runningSwitches = switches;
        this.service.updateSettings({ wifiDirect: settings.wifiDirect, bluetooth: settings.bluetooth, lan: settings.lan });
      }
      return;
    }
    this.stop();
    this.runningKey = key;
    this.runningSwitches = switches;
    this.start(pub, settings);
  }

  get running(): boolean { return this.service !== null; }

  /** Somebody joined my list: look at the plan now. */
  checkNow(): void { this.service?.checkNow(); }

  state(): LocalSearchState | null {
    return this.service ? { status: this.service.getStatus(), diagnostics: this.service.getDiagnostics() } : null;
  }

  stop(): void {
    if (!this.service) return;
    this.service.dispose();
    this.native?.dispose();
    this.service = null;
    this.native = null;
    this.runningKey = '';
    this.ports.log('[nearby-local] search stopped');
    this.ports.onSightings?.(null);
  }

  dispose(): void { this.stop(); this.stopListening(); }

  private start(localPub: string, settings: LocalSearchSettings): void {
    const bridge = this.ports.radio.bridge();
    this.native = new AndroidWifiDirectNative(bridge, this.ports.radio.events);
    const service = new NearbyOfflineService({
      localPub,
      getRoomScope: () => {
        const room = this.ports.settings()?.room;
        return room ? activeRoomScope(room) : null;
      },
      port: Number(new URL(this.ports.apiBase).port),
      bridge,
      events: this.ports.radio.events,
      refresh: () => this.ports.radio.refresh(),
      native: this.native,
      localRelay: new EmbeddedNodeLocalRelay(this.ports.apiBase),
      addGunPeer: this.ports.addGunPeer,
      // The node's own links see the group address directly; only a WebView needed the relay for it.
      setLocalLinkIceServer: () => undefined,
      hubReachable: () => this.hubReachable(),
      getRoomPeers: () => {
        const pubs = this.ports.listedPubs();
        return pubs ? { count: pubs.length, pubs } : null;
      },
      requestPermission: async () => this.ports.radio.current()?.readiness.permission === true,
      wifiDirectAllowed: settings.wifiDirect,
      blePresence: settings.bluetooth,
      lanDiscovery: settings.lan,
      onReadinessGap: this.ports.onReadinessGap,
      ...(this.ports.onSightings ? { onSightings: this.ports.onSightings } : {}),
      onEvent: (event) => {
        this.ports.log(`[nearby-local] ${JSON.stringify(event)}`);
        if (event.type === 'group' && ['owner', 'client', 'idle'].includes(event.state)) this.ports.networkChanged();
        this.ports.onEvent(event);
      },
    });
    this.service = service;
    void service.start().catch((error) => this.ports.log(`[nearby-local] start failed: ${String(error)}`));
  }

  /** The hub answers, over a network the user lets the search use. */
  private async hubReachable(): Promise<boolean> {
    const res = await fetchWithTimeout(`${this.ports.apiBase}/api/local-link/hub-status${this.ports.onScreen() ? '' : '?line=1'}`, { cache: 'no-store' });
    if (!res.ok || ((await res.json()) as { reachable?: unknown }).reachable !== true) return false;
    const settings = this.ports.settings();
    const path = this.ports.radio.current()?.networkPath;
    return !settings || !path ? true : hubServesSearch(path, settings);
  }
}

export function hubServesSearch(path: RadioSnapshot['networkPath'], settings: LocalSearchSettings): boolean {
  if (path.connected === false) return false;
  const transports = Array.isArray(path.transports) ? path.transports.map(String) : [];
  // Cellular switch off: a cellular-only path never serves discovery; the radios take over.
  if (!hubDiscoveryPathAllowed({ transports }, settings.cellular)) return false;
  const known: NetworkInterface[] = ['wifi', 'ethernet', 'cellular'];
  const routes = new ConnectionManager(
    settings.meteredPermission as ConstructorParameters<typeof ConnectionManager>[0], undefined, settings.routePreferences,
  );
  routes.register({
    path: {
      pathId: 'internet-hub', transport: 'gun-websocket', directness: 'relay', health: 'healthy', batteryClass: 'low',
      interface: known.find((name) => transports.includes(name)) ?? 'unknown',
      metered: path.metered === true, latencyMs: 100, bandwidthKbps: 1_000, stability: 80,
    },
    send: async () => undefined,
  });
  // The saved metered policy may leave mobile data to messages; then the radios do the searching.
  return routes.select('background-sync').selected !== null;
}
