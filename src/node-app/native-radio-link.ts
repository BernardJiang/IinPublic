import { randomUUID } from 'crypto';
import type { AndroidWifiDirectBridge } from '../web/services/android-wifi-direct-native';
import type { NearbyOfflineBridge } from './nearby-offline-service';

/** The radios as the app's Android service last reported them. */
export type RadioSnapshot = {
  /** Counts up; an older report that arrives late is dropped. */
  at: number;
  /** The user has not stopped or paused Nearby from the notification. */
  enabled: boolean;
  /** Changes when Android stopped every radio by itself: what the node had started is off. */
  generation: number;
  capabilities: Record<string, unknown>;
  readiness: Record<string, unknown>;
  wifiDirect: Record<string, unknown>;
  networkPath: Record<string, unknown>;
  measurements: Record<string, unknown>;
  /** What the service was last told by `follow`. */
  following?: LocationFollowMode;
  /** The newest place the phone was at while followed. */
  location?: { latitude: number; longitude: number; accuracy?: number; timeMs: number } | null;
};
/** `places`: where I am, cheaply; `track`: also every turn of the way; '': not at all. */
export type LocationFollowMode = '' | 'places' | 'track';
export type RadioEvent = { name: string; detail: unknown };
export type RadioCommand = { seq: number; name: string; args: Array<string | number | boolean> };
export type RadioReport = { snapshot?: RadioSnapshot; events?: RadioEvent[]; epoch?: string; ack?: number; waitMs?: number };

const EVENT_NAMES = new Set(['iinpublic-nearby-candidate', 'iinpublic-nearby-wd-service', 'iinpublic-nearby-wd-peers', 'iinpublic-nearby-ble']);
const WAIT_MAX_MS = 240_000;
const MAX_COMMANDS = 500;
const REFRESH_TIMEOUT_MS = 1_500;

/**
 * The node's hands on the phone's radios. Only the Android service can use them, so it reports
 * what they hear and their state (`POST /api/native/radio`), and one waiting request brings it the
 * node's commands. Commands are kept until acknowledged.
 */
export class NativeRadioLink {
  readonly events = new EventTarget();
  private readonly epoch = randomUUID();
  private snapshot: RadioSnapshot | null = null;
  private queue: RadioCommand[] = [];
  private seq = 0;
  private wake: (() => void) | null = null;
  private readonly snapshotListeners = new Set<(snapshot: RadioSnapshot) => void>();

  current(): RadioSnapshot | null { return this.snapshot; }

  onSnapshot(listener: (snapshot: RadioSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => { this.snapshotListeners.delete(listener); };
  }

  /** One report from the service. With `waitMs` it is answered when there are commands. */
  async report(report: RadioReport, asker?: { open(): boolean }): Promise<{ epoch: string; commands: RadioCommand[] }> {
    this.take(report.snapshot);
    for (const event of report.events ?? []) {
      if (EVENT_NAMES.has(event?.name)) this.dispatch(event.name, event.detail);
    }
    if (report.waitMs === undefined) return { epoch: this.epoch, commands: [] };
    // An acknowledgement of another node process says nothing about these commands.
    if (report.epoch === this.epoch && typeof report.ack === 'number') {
      const ack = report.ack;
      this.queue = this.queue.filter((command) => command.seq > ack);
    }
    this.wake?.(); // a newer poll takes over from one whose connection may be dead
    if (!this.queue.length && report.waitMs > 0) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); if (this.wake === done) this.wake = null; resolve(); };
        const timer = setTimeout(done, Math.min(WAIT_MAX_MS, report.waitMs!));
        timer.unref?.();
        this.wake = done;
      });
    }
    return { epoch: this.epoch, commands: asker && !asker.open() ? [] : [...this.queue] };
  }

  /** Ask for a fresh report; goes on with the last one if none comes. */
  async refresh(): Promise<void> {
    const before = this.snapshot?.at ?? -1;
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); stop(); resolve(); };
      const stop = this.onSnapshot((snapshot) => { if (snapshot.at > before) done(); });
      const timer = setTimeout(done, REFRESH_TIMEOUT_MS);
      if (!this.queue.some((command) => command.name === 'report')) this.send('report');
    });
  }

  /** Have the service follow the phone's location; sent again if a restarted service forgot. */
  follow(mode: LocationFollowMode): void {
    if (!this.snapshot) return;
    const waiting = this.queue.filter((command) => command.name === 'followLocation').at(-1);
    if ((waiting ? waiting.args[0] : this.snapshot.following ?? '') !== mode) this.send('followLocation', mode);
  }

  /**
   * Keep one of this process's sockets on the network its address belongs to (FEAT-15): on a Wi-Fi network
   * without internet it could otherwise not reach the phone beside it, and on mobile data it would be cut as
   * soon as the phone joins a Wi-Fi network, before its link has moved there. Android's side decides whether
   * to do it (`SocketTie`): the last report here may be from before the phone changed its network.
   */
  keepOnItsNetwork(fd: number, port: number): void {
    if (this.snapshot) this.send('tieToItsNetwork', fd, port);
  }

  /** On a Wi-Fi address while Android sends everything over mobile data: that Wi-Fi has no internet. */
  internetOverMobileData(): boolean {
    const transports = this.snapshot?.networkPath?.transports;
    return Array.isArray(transports) && transports.includes('cellular') && !transports.includes('wifi');
  }

  bridge(): NearbyOfflineBridge & AndroidWifiDirectBridge {
    const read = (key: 'capabilities' | 'readiness' | 'wifiDirect' | 'measurements') => JSON.stringify(this.snapshot?.[key] ?? {});
    return {
      startLanDiscovery: (port, id, prefix) => this.send('startLanDiscovery', port, id, prefix),
      stopLanDiscovery: () => this.send('stopLanDiscovery'),
      advertiseWifiDirectService: (txt) => this.send('advertiseWifiDirectService', txt),
      startWifiDirectServiceDiscovery: () => this.send('startWifiDirectServiceDiscovery'),
      stopWifiDirectServiceDiscovery: () => this.send('stopWifiDirectServiceDiscovery'),
      startBlePresence: (payload, scan) => this.send('startBlePresence', payload, scan),
      stopBlePresence: () => this.send('stopBlePresence'),
      refreshWifiDirectState: () => this.send('refreshWifiDirectState'),
      createWifiDirectGroup: (name, passphrase) => this.send('createWifiDirectGroup', name, passphrase),
      joinWifiDirectGroup: (name, passphrase, owner, mhz) => this.send('joinWifiDirectGroup', name, passphrase, owner, mhz),
      leaveWifiDirectGroup: () => this.send('leaveWifiDirectGroup'),
      // The permission prompt belongs to the window; the node only sees the grant in `readiness`.
      requestWifiDirectPermission: () => undefined,
      nearbyReadiness: () => read('readiness'),
      capabilities: () => read('capabilities'),
      wifiDirectState: () => read('wifiDirect'),
      measurementDiagnostics: () => read('measurements'),
    };
  }

  private take(snapshot: RadioSnapshot | undefined): void {
    if (!snapshot || typeof snapshot.at !== 'number' || snapshot.at <= (this.snapshot?.at ?? -1)) return;
    const previous = this.snapshot;
    this.snapshot = snapshot;
    if (JSON.stringify(previous?.wifiDirect) !== JSON.stringify(snapshot.wifiDirect)) {
      this.dispatch('iinpublic-nearby-wifi-direct', snapshot.wifiDirect);
    }
    for (const listener of [...this.snapshotListeners]) listener(snapshot);
  }

  private dispatch(name: string, detail: unknown): void {
    this.events.dispatchEvent(Object.assign(new Event(name), { detail }));
  }

  private send(name: string, ...args: RadioCommand['args']): void {
    this.queue.push({ seq: ++this.seq, name, args });
    if (this.queue.length > MAX_COMMANDS) this.queue.splice(0, this.queue.length - MAX_COMMANDS);
    this.wake?.();
  }
}
