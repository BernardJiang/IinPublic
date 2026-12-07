/**
 * The peer host in the embedded node (owner direction 2026-12-06): one `PeerHost` per identity,
 * owned by this process whether or not a window is open. The GUI is its client over the core
 * channel (`src/peer-host/protocol.ts`): it starts it with my identity and settings, sends mesh
 * and Nearby commands, and long-polls `peer.events` for what happened, with its own cursor.
 */
import fs from 'fs';
import SEA from 'gun/sea';
import path from 'path';
import type { CoreRequest } from '../core/protocol';
import type { GraphEvent } from '../core/device-graph/sync/graph-host';
import { localPeerHostTestHooks, PeerHost, type PeerHostEvent, type PeerHostIdentity } from '../peer-host/peer-host';
import {
  PEER_HOST_CAPABILITY,
  type PeerHostCall,
  type PeerHostEventsAnswer,
  type PeerHostRequest,
  type PeerHostSettings,
  type PeerHostState,
} from '../peer-host/protocol';
import { ProtocolManifestController } from '../shared/protocol-manifest-controller';
import {
  BUNDLED_PROTOCOL_MANIFEST_HISTORY,
  PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
  PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
} from '../shared/production-protocol-manifest';
import type { NearbyV3Runtime } from '../web/services/nearby-v3-runtime';
import { UnattendedTalks } from '../peer-host/unattended-talks';


/**
 * No `peer.events` poll for this long means no window: the node takes arriving Talks itself.
 * A window polls again within ~20 s (its wait), so the gap is only a closed or frozen one.
 */
const UNATTENDED_GRACE_MS = Number(process.env.IINPUBLIC_UNATTENDED_GRACE_MS) || 30_000;
const UNATTENDED_CHECK_MS = 2_000;
/** How often an unattended node looks again for arrivals nobody decided on. */
const UNDECIDED_RECHECK_MS = 5 * 60_000;

/** Events kept for a GUI that is not polling (no window, or a frozen WebView). */
const MAX_QUEUED_EVENTS = 5_000;
const EVENTS_WAIT_MAX_MS = 25_000;

/** A `Storage` kept in one JSON file (Nearby's list state, the manifest archive). */
export function fileStorage(file: string): Storage {
  let data: Record<string, string> = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>; } catch { /* first start */ }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      } catch (error) { console.warn('[peer-host] storage write failed:', error); }
    }, 200);
  };
  return {
    get length() { return Object.keys(data).length; },
    key: (index: number) => Object.keys(data)[index] ?? null,
    getItem: (key: string) => (Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null),
    setItem: (key: string, value: string) => { data[key] = String(value); save(); },
    removeItem: (key: string) => { delete data[key]; save(); },
    clear: () => { data = {}; save(); },
  };
}

export type PeerHostServiceOptions = {
  core: (request: CoreRequest) => Promise<unknown>;
  gun: unknown;
  /** This node's own loopback API (it relays to the hub). */
  apiBase: string;
  dataDir: string;
  /** A person's public record; the default asks this node's `/api/users/:id`. */
  publicUser?: (userId: string) => Promise<{ pub?: unknown; epub?: unknown } | null>;
  log?: (message: string) => void;
};

export class PeerHostService {
  private host: PeerHost | null = null;
  private identity: PeerHostIdentity | null = null;
  private settings: PeerHostSettings | null = null;
  private nearby: NearbyV3Runtime | null = null;
  private nearbyGeneration: number | undefined;
  private controller: ProtocolManifestController | null = null;
  private readonly storage: Storage;
  private readonly queue: Array<{ seq: number; event: PeerHostEvent }> = [];
  private seq = 0;
  private waiters: Array<() => void> = [];
  private readonly epubs = new Map<string, string>();
  private readonly unattended: UnattendedTalks;
  private activePolls = 0;
  private lastPollAt = 0;
  private readonly unattendedTimer: ReturnType<typeof setInterval>;
  private unattendedRunning = false;
  private unattendedSince = 0;
  private undecidedCheckedAt = 0;
  /** Talks kept for the user while no window was open (talkId|from → when): the phone says so. */
  private readonly waitingForUser = new Map<string, number>();
  private readonly epoch = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  constructor(private readonly options: PeerHostServiceOptions) {
    this.storage = fileStorage(path.join(options.dataDir, 'peer-host-storage.json'));
    this.unattended = new UnattendedTalks({
      core: (request) => this.options.core(request) as Promise<any>,
      identity: () => this.identity,
      policy: () => this.settings?.unattended ?? null,
      sea: {
        secret: (epub, pair) => (SEA as any).secret(epub, pair),
        encrypt: (data, secret) => (SEA as any).encrypt(data, secret),
        decrypt: (data, secret) => (SEA as any).decrypt(data, secret),
      },
      peerEpub: async (userId, hint) => hint || this.epubs.get(userId) || String((await this.publicUser(userId))?.epub || ''),
      blocked: async (authorId) => {
        const me = this.identity?.userId;
        if (!me) return false;
        try {
          const response = await fetch(`${this.options.apiBase}/api/users/${encodeURIComponent(me)}/block-status/${encodeURIComponent(authorId)}`, { cache: 'no-store' });
          return response.ok && !!((await response.json()) as { eitherBlocked?: boolean }).eitherBlocked;
        } catch {
          return false;
        }
      },
      emit: (event) => this.push(event),
      log: this.options.log ?? ((message) => console.warn(message)),
    });
    // Checked all along (it does nothing while no host runs); unref'd, so it never keeps a process up.
    this.unattendedTimer = setInterval(() => { void this.takeUnattended(); }, UNATTENDED_CHECK_MS);
    this.unattendedTimer.unref?.();
  }

  private log(message: string): void { (this.options.log ?? ((line: string) => console.warn(line)))(message); }

  /** A window is following my events (polling now, or did so within the grace). */
  attended(): boolean {
    return this.activePolls > 0 || Date.now() - this.lastPollAt < UNATTENDED_GRACE_MS;
  }

  /**
   * How many Talks wait for the user's own answer since the window was last open, and when the
   * latest came (Android's watcher posts one notification per new one). Counts only, no content.
   */
  waiting(): { count: number; latestAt: number } {
    return { count: this.waitingForUser.size, latestAt: Math.max(0, ...this.waitingForUser.values()) };
  }

  /** What the node did with Talks while no window was open (diagnostics and tests). */
  unattendedStats(): UnattendedTalks['stats'] { return { ...this.unattended.stats }; }

  /** With no window, the Talks still queued for it are taken in here. */
  async takeUnattended(): Promise<void> {
    if (this.attended()) { this.unattendedSince = 0; this.undecidedCheckedAt = 0; this.waitingForUser.clear(); return; }
    if (this.unattendedRunning || !this.host) return;
    this.unattendedRunning = true;
    try {
      const events = this.queue
        .filter((item) => item.event.type === 'graph' && item.event.event.type === 'talk')
        .map((item) => (item.event as Extract<PeerHostEvent, { type: 'graph' }>).event);
      const nowMs = Date.now();
      if (!this.unattendedSince) {
        this.unattendedSince = nowMs;
        this.log(`[unattended] no window for ${Math.round(UNATTENDED_GRACE_MS / 1000)} s: the node takes arriving Talks (${events.length} queued)`);
      }
      // Catch-up: arrivals nobody decided on (a window that closed before it did, a node restart
      // that lost its queue), looked up when the node goes unattended and every few minutes after.
      if (nowMs - this.undecidedCheckedAt >= UNDECIDED_RECHECK_MS) {
        this.undecidedCheckedAt = nowMs;
        events.push(...await this.undecidedArrivals());
      }
      for (const event of events) {
        if (this.attended()) break;
        const outcome = await this.unattended.handle(event);
        if (outcome !== 'skipped') this.log(`[unattended] ${outcome}: ${(event as { talkId?: string }).talkId ?? ''}`);
        // Kept = the chatbot could not answer (or is off): a question that needs the user.
        if (outcome === 'kept' && event.type === 'talk') {
          const key = `${event.talkId}|${event.from}`;
          if (!this.waitingForUser.has(key)) this.waitingForUser.set(key, Date.now());
        }
      }
    } finally {
      this.unattendedRunning = false;
    }
  }

  /** Arrivals neither accepted nor declined, as the graph events they came as (newest first). */
  private async undecidedArrivals(): Promise<GraphEvent[]> {
    const rows = await (this.options.core({ name: 'graph.undecided' } as CoreRequest) as Promise<Array<{ talkId: string; from: string; talk: Record<string, unknown> }>>)
      .catch(() => []);
    return (rows ?? []).map((row) => ({
      type: 'talk', talkId: row.talkId, from: row.from, talk: row.talk,
      context: { authorName: String(row.talk.authorName || row.from) },
    }) as GraphEvent);
  }

  static readonly capability = PEER_HOST_CAPABILITY;

  async handle(request: PeerHostRequest): Promise<unknown> {
    switch (request.name) {
      case 'peer.start': return this.start(request.identity, request.settings);
      case 'peer.settings': {
        if (this.settings) this.settings = { ...this.settings, ...request.settings };
        if (request.settings.forwarding) this.host?.mesh.updateForwardingSettings(request.settings.forwarding);
        const renamed = this.rename(request.settings.stageName);
        // A new name goes on my Nearby card now, not at the next heartbeat.
        if (renamed) await this.nearby?.service.refresh().catch(() => undefined);
        return { ok: true };
      }
      case 'peer.stop': this.stop(); return { ok: true };
      case 'peer.events': return this.events(request.ack, request.waitMs);
      case 'peer.call': return this.call(request.call);
      default: throw new Error(`unknown peer request ${(request as { name?: string }).name}`);
    }
  }

  private async start(identity: PeerHostIdentity, settings: PeerHostSettings): Promise<PeerHostState> {
    if (!identity?.userId || !identity.pair?.pub || !identity.pair.priv || !identity.pair.epub || !identity.pair.epriv) {
      throw new Error('peer.start needs a user id and a complete key pair');
    }
    this.settings = settings;
    if (settings.stageName) identity = { ...identity, stageName: settings.stageName };
    const same = this.identity && this.identity.userId === identity.userId && this.identity.pair.pub === identity.pair.pub;
    this.identity = identity;
    if (!same) {
      this.stop();
      (await import('./werift-webrtc')).installNodeWebRtcGlobals();
      this.controller ??= await ProtocolManifestController.create({
        anchor: PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
        runtimePolicy: PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
        storage: this.storage,
        bundledManifests: BUNDLED_PROTOCOL_MANIFEST_HISTORY,
      });
      this.host = this.createHost();
      this.host.setProtocolManifestController(this.controller);
      this.unattended.reset();
    }
    await this.host!.startGraphLinks();
    if (!same) {
      // A window joining a new host gets the arrivals nobody decided on (the queue they were in
      // went with a node restart); it treats them as it does any arriving Talk.
      for (const event of await this.undecidedArrivals()) this.push({ type: 'graph', event });
    }
    return this.state();
  }

  private rename(stageName: string | undefined): boolean {
    if (!stageName || !this.identity || this.identity.stageName === stageName) return false;
    this.identity = { ...this.identity, stageName };
    return true;
  }

  private createHost(): PeerHost {
    const apiBase = this.options.apiBase;
    return new PeerHost({
      apiBase: () => apiBase,
      gun: () => this.options.gun,
      identity: () => this.identity,
      core: (request) => this.options.core(request) as Promise<any>,
      publicUser: (userId) => this.publicUser(userId),
      peerEpub: async (userId) => this.epubs.get(userId) || String((await this.publicUser(userId))?.epub || ''),
      emit: (event) => this.push(event),
      nearbyConfig: () => this.settings!.nearbyConfig,
      authoritativeDirectTalkDelivery: this.settings?.authoritativeDirectTalkDelivery ?? true,
      forwardingSettings: () => this.settings?.forwarding,
      log: this.options.log ?? ((message) => console.warn(message)),
    });
  }

  private async publicUser(userId: string): Promise<{ pub?: unknown; epub?: unknown } | null> {
    if (this.options.publicUser) {
      const user = await this.options.publicUser(userId);
      if (typeof user?.epub === 'string') this.epubs.set(userId, user.epub);
      return user;
    }
    try {
      const response = await fetch(`${this.options.apiBase}/api/users/${encodeURIComponent(userId)}`, { cache: 'no-store' });
      if (!response.ok) return null;
      const user = await response.json() as { pub?: unknown; epub?: unknown };
      if (typeof user?.epub === 'string') this.epubs.set(userId, user.epub);
      return user;
    } catch {
      return null;
    }
  }

  stop(): void {
    if (this.nearby) { this.nearby.stop(); this.host?.releaseNearby(this.nearby); this.nearby = null; }
    this.host?.stop();
    this.host = null;
  }

  private push(event: PeerHostEvent): void {
    this.queue.push({ seq: ++this.seq, event });
    while (this.queue.length > MAX_QUEUED_EVENTS) this.queue.shift();
    const waiters = this.waiters.splice(0);
    for (const wake of waiters) wake();
  }

  private async events(ack: number | undefined, waitMs = 20_000): Promise<PeerHostEventsAnswer> {
    if (typeof ack === 'number' && ack <= this.seq) while (this.queue.length && this.queue[0]!.seq <= ack) this.queue.shift();
    this.activePolls += 1;
    this.lastPollAt = Date.now();
    try {
      if (!this.queue.length && waitMs > 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(done, Math.min(waitMs, EVENTS_WAIT_MAX_MS));
          function done() { clearTimeout(timer); resolve(); }
          this.waiters.push(done);
        });
      }
    } finally {
      this.activePolls -= 1;
      this.lastPollAt = Date.now();
    }
    return { events: this.queue.map((item) => item.event), seq: this.queue.at(-1)?.seq ?? this.seq, epoch: this.epoch, state: this.state() };
  }

  state(): PeerHostState {
    const host = this.host;
    const mesh = host?.mesh;
    const neighbors: PeerHostState['neighbors'] = {};
    for (const userId of mesh?.roomMemberIds() ?? []) {
      const pub = mesh?.neighborPub(userId);
      if (!pub) continue;
      const epub = mesh?.neighborEpub(userId) || this.epubs.get(userId);
      neighbors[userId] = epub ? { pub, epub } : { pub };
    }
    for (const userId of mesh?.liveNeighborIds() ?? []) {
      const pub = mesh?.neighborPub(userId);
      if (!pub || neighbors[userId]) continue;
      const epub = mesh?.neighborEpub(userId) || this.epubs.get(userId);
      neighbors[userId] = epub ? { pub, epub } : { pub };
    }
    const live = mesh?.liveNeighborIds() ?? [];
    return {
      running: !!host?.graph.isRunning(),
      neighbors,
      roomMemberIds: mesh?.roomMemberIds() ?? [],
      liveNeighborIds: live,
      openLinks: live.filter((userId) => host?.graph.isOpen(userId)),
      personalReady: mesh?.isPersonalReady() ?? false,
      nearby: this.nearby ? {
        entries: [...this.nearby.service.entries()],
        groupInfo: this.nearby.service.groupInfo(),
        audienceInfo: this.nearby.service.audienceInfo(),
        diagnostics: this.nearby.diagnostics(),
      } : null,
      ...(mesh ? { forwardingDiagnostics: mesh.getForwardingDiagnostics() } : {}),
    };
  }

  private async call(call: PeerHostCall): Promise<unknown> {
    const host = this.host;
    if (!host) throw new Error('peer host is not started');
    const mesh = host.mesh;
    switch (call.method) {
      case 'joinRoom': await mesh.joinRoom(...call.args); return null;
      case 'leaveRoom': mesh.leaveRoom(); return null;
      case 'networkChanged': mesh.networkChanged(); return null;
      case 'resumeRoomConnections': await mesh.resumeRoomConnections(); return null;
      case 'setGraphOwed': mesh.setGraphOwed(call.args[0]); return null;
      case 'offeredTo': mesh.offeredTo(call.args[0]); return null;
      case 'cacheTalkBody': mesh.cacheTalkBody(call.args[0], call.args[1]); return null;
      case 'openPersonalLink': return mesh.openPersonalLink(call.args[0]);
      case 'waitForConnectedNeighbor': return mesh.waitForConnectedNeighbor(call.args[0], call.args[1]);
      case 'updateForwardingSettings': mesh.updateForwardingSettings(call.args[0]); return mesh.getForwardingDiagnostics();
      case 'graphOpen': return host.graph.open(call.args[0]);
      case 'graphReopen': return host.graph.reopen(call.args[0]);
      case 'graphClose': host.graph.close(call.args[0]); return null;
      case 'nearbyStart': return this.startNearby(call.args[0]);
      case 'nearbyStop':
        if (this.nearby) { this.nearby.stop(); host.releaseNearby(this.nearby); this.nearby = null; }
        return null;
      case 'nearbyRefresh': await this.nearby?.service.refresh(); return null;
      case 'nearbyGossipNow': return localPeerHostTestHooks(host).gossipNow();
      case 'nearbyDiagnostics': return localPeerHostTestHooks(host).nearbyDiagnostics();
      case 'testSession': return localPeerHostTestHooks(host).session(call.args[0]);
      case 'testReconnect': return localPeerHostTestHooks(host).reconnect(call.args[0], call.args[1]);
      case 'testMeshDiagnostics': return localPeerHostTestHooks(host).meshDiagnostics();
      case 'nearbyRefreshCounts': await this.nearby?.service.refreshCounts(); return null;
      case 'nearbyHubStats':
        if (!this.nearby) throw new Error('Nearby is not running');
        return this.nearby.hub.stats(...call.args);
      case 'nearbyMeetNewPeople': return (await this.nearby?.service.meetNewPeople()) ?? false;
      case 'nearbyBackToFirstGroup': await this.nearby?.service.backToFirstGroup(); return null;
      default: throw new Error(`unknown peer call ${(call as { method?: string }).method}`);
    }
  }

  private startNearby(generation?: number): boolean {
    const host = this.host;
    if (!host) return false;
    if (this.nearby && generation === this.nearbyGeneration) return true;
    // A new GUI runtime (Nearby → a Place and back): stop the old one as the page does, which
    // leaves the hub, and start afresh for the new scope.
    if (this.nearby) { this.nearby.stop(); host.releaseNearby(this.nearby); this.nearby = null; }
    this.nearbyGeneration = generation;
    const runtime = host.createNearby({
      storage: this.storage,
      countIdentity: () => this.settings?.countIdentity ?? null,
      position: () => this.settings?.position ?? null,
      pinnedAttestorKeys: () => this.settings?.pinnedAttestorKeys ?? [],
      // The node runs with no window; only an explicit pause from the GUI holds Nearby back.
      isPaused: () => this.settings?.paused === true,
    });
    if (!runtime) return false;
    this.nearby = runtime;
    runtime.start();
    return true;
  }
}
