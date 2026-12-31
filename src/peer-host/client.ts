/**
 * The GUI's handle on a peer host, wherever it runs: `PeerHost` in the page (a browser), or
 * `RemotePeerHost` here, which drives the one in the embedded node (phone and desktop app) over
 * the core channel and keeps a mirror of its state for the GUI's synchronous reads.
 * Owner direction 2026-12-06: the GUI is a client of the Node service.
 */
import { RetiredDeviceSession } from '../shared/native-device-session';
import type { CoreRequest } from '../core/protocol';
import type { ForwardingSettings } from '../shared/mesh-forwarding-policy';
import type { NearbyListEntry } from '../shared/nearby-v3-list';
import type { ProtocolManifestController } from '../shared/protocol-manifest-controller';
import type { PeerHostEvent, PeerHostIdentity, PeerHostNearbyOptions, PeerHostTestHooks } from './peer-host';
import type { NearbyStatsBounds, PeerHostCall, PeerHostEventsAnswer, PeerHostSettings, PeerHostState } from './protocol';
import type { FetchNearbyV3Hub } from '../web/services/nearby-v3-runtime';
import type { DmCall, DmConnection, DmHostEvent, GuiCallEvent } from './dm-host';

type RoomMember = { userId: string; stageName?: string; pub?: string; epoch?: string };

/** What the GUI uses of the mesh. */
export interface PeerMeshPort {
  joinRoom(roomId: string, members: RoomMember[], options?: { replace?: boolean; personal?: boolean }): Promise<void>;
  leaveRoom(options?: { switching?: boolean }): void;
  networkChanged(): void;
  resumeRoomConnections(): Promise<void>;
  setGraphOwed(userIds: string[]): void;
  offeredTo(userIds: string[]): void;
  cacheTalkBody(talkId: string, talkData: Record<string, unknown>): void;
  getCachedTalkBody(talkId: string, authorId?: string): Record<string, unknown> | null;
  roomMemberIds(): string[];
  neighborPub(userId: string): string | undefined;
  neighborEpub(userId: string): string | undefined;
  openPersonalLink(userId: string, timeoutMs?: number): Promise<boolean>;
  waitForConnectedNeighbor(userId: string, timeoutMs?: number): Promise<boolean>;
  updateForwardingSettings(settings: Partial<ForwardingSettings>): void;
  getForwardingDiagnostics(): any;
}

/** What the GUI uses of the device-graph links. */
export interface GraphLinksPort {
  isRunning(): boolean;
  isOpen(userId: string): boolean;
  open(userId: string): Promise<boolean>;
  stop(): void;
}

/** What the GUI uses of a Nearby runtime. */
export interface NearbyRuntimePort {
  start(): void;
  stop(): void;
  diagnostics(): Record<string, unknown>;
  hub: { stats(bounds?: NearbyStatsBounds): ReturnType<FetchNearbyV3Hub['stats']>; visited(): ReturnType<FetchNearbyV3Hub['visited']> };
  service: {
    refresh(): Promise<void>;
    refreshCounts(): Promise<void>;
    entries(): readonly NearbyListEntry[];
    groupInfo(): any;
    audienceInfo(): any;
    meetNewPeople(): Promise<boolean>;
    backToFirstGroup(): Promise<void>;
  };
}

export interface PeerHostClient {
  readonly mesh: PeerMeshPort;
  readonly graph: GraphLinksPort;
  /** In this process (a browser page, or the node itself), or driven remotely in the node. */
  readonly where: 'local' | 'remote';
  setProtocolManifestController(controller: ProtocolManifestController): void;
  startGraphLinks(): Promise<boolean>;
  createNearby(options: PeerHostNearbyOptions): NearbyRuntimePort | null;
  releaseNearby(runtime: NearbyRuntimePort): void;
  stop(): void;
  syncSettings?(): Promise<void>;
  testHooks(): PeerHostTestHooks;
}

export type RemotePeerHostPorts = {
  /** The embedded node's core channel (it answers `peer.*`). */
  core: (request: CoreRequest) => Promise<any>;
  identity: () => PeerHostIdentity | null;
  /** What the node cannot know itself: settings, my Nearby position and count identity. */
  settings: () => PeerHostSettings;
  emit: (event: PeerHostEvent) => void;
  log?: (message: string) => void;
};

/** What the window's DM client uses of the node's DM links. */
export interface DmNodePort {
  dmCall<T = unknown>(call: DmCall): Promise<T>;
  /** DM events and the node's questions; those that came before a listener are kept for it. */
  onDm(listener: (event: DmHostEvent | GuiCallEvent) => void): () => void;
  dmConnections(): Record<string, DmConnection>;
}

const isDmEvent = (event: PeerHostEvent): event is DmHostEvent | GuiCallEvent =>
  event.type === 'gui-call' || event.type.startsWith('dm-');
/** DM events kept for a listener that is not there yet (a page still starting). */
const MAX_HELD_DM_EVENTS = 2_000;

const EVENTS_WAIT_MS = 20_000;
const SETTINGS_PUSH_MS = 5_000;
const EMPTY_STATE: PeerHostState = {
  running: false, neighbors: {}, roomMemberIds: [], liveNeighborIds: [], openLinks: [], personalReady: false, nearby: null,
};

export class RemotePeerHost implements PeerHostClient, DmNodePort {
  readonly where = 'remote' as const;
  private readonly dmListeners = new Set<(event: DmHostEvent | GuiCallEvent) => void>();
  private heldDmEvents: Array<DmHostEvent | GuiCallEvent> = [];
  readonly mesh: PeerMeshPort;
  readonly graph: GraphLinksPort;
  private state: PeerHostState = EMPTY_STATE;
  private started: Promise<boolean> | null = null;
  private polling = false;
  private stopped = false;
  private ack: number | undefined;
  private epoch: string | undefined;
  private lastSettings = '';
  private settingsTimer: ReturnType<typeof setInterval> | null = null;
  private readonly talkBodies = new Map<string, Record<string, unknown>>();
  private nearbyRuntime: NearbyRuntimePort | null = null;
  /** Nearby commands reach the node in the order the GUI gave them. */
  private nearbyQueue: Promise<unknown> = Promise.resolve();
  private nearbyGeneration = 0;

  constructor(private readonly ports: RemotePeerHostPorts) {
    const call = <T = unknown>(c: PeerHostCall): Promise<T> => this.call<T>(c);
    const fire = (c: PeerHostCall) => { void this.call(c).catch((error) => this.log(`[peer-host] ${c.method} failed: ${String(error)}`)); };
    const localUserId = () => ports.identity()?.userId ?? '';
    this.mesh = {
      joinRoom: async (roomId, members, options) => {
        await this.ready();
        await call({ method: 'joinRoom', args: [roomId, members, ...(options ? [options] : [])] as never });
      },
      leaveRoom: (options) => fire({ method: 'leaveRoom', args: options ? [options] : [] }),
      networkChanged: () => fire({ method: 'networkChanged', args: [] }),
      resumeRoomConnections: () => call({ method: 'resumeRoomConnections', args: [] }).then(() => undefined),
      setGraphOwed: (userIds) => fire({ method: 'setGraphOwed', args: [userIds] }),
      offeredTo: (userIds) => fire({ method: 'offeredTo', args: [userIds] }),
      cacheTalkBody: (talkId, talkData) => {
        if (!talkId) return;
        const authorId = String((talkData as { authorId?: unknown }).authorId || '') || localUserId();
        this.talkBodies.set(`${talkId}::${authorId}`, talkData);
        fire({ method: 'cacheTalkBody', args: [talkId, talkData] });
      },
      getCachedTalkBody: (talkId, authorId) => {
        if (!talkId) return null;
        if (authorId) { const exact = this.talkBodies.get(`${talkId}::${authorId}`); if (exact) return exact; }
        const own = this.talkBodies.get(`${talkId}::${localUserId()}`);
        if (own) return own;
        for (const [key, value] of this.talkBodies) if (key.startsWith(`${talkId}::`)) return value;
        return null;
      },
      roomMemberIds: () => [...this.state.roomMemberIds],
      neighborPub: (userId) => this.state.neighbors[userId]?.pub,
      neighborEpub: (userId) => this.state.neighbors[userId]?.epub,
      openPersonalLink: (userId) => call<boolean>({ method: 'openPersonalLink', args: [userId] }).catch(() => false),
      waitForConnectedNeighbor: (userId, timeoutMs = 6_000) =>
        call<boolean>({ method: 'waitForConnectedNeighbor', args: [userId, timeoutMs] }).catch(() => false),
      updateForwardingSettings: (settings) => fire({ method: 'updateForwardingSettings', args: [settings] }),
      getForwardingDiagnostics: () => this.state.forwardingDiagnostics ?? null,
    };
    this.graph = {
      isRunning: () => this.state.running || this.started !== null,
      isOpen: (userId) => this.state.openLinks.includes(userId),
      open: (userId) => call<boolean>({ method: 'graphOpen', args: [userId] }).catch(() => false),
      // The node keeps carrying links; the GUI stopping its view of them changes nothing there.
      stop: () => undefined,
    };
  }

  /** The node keeps its own manifest controller (bundled history); the page's is not shared. */
  setProtocolManifestController(_controller: ProtocolManifestController): void { /* node-owned */ }

  /** Start (or re-start) the node's peer host with my identity, and follow its events. */
  startGraphLinks(): Promise<boolean> {
    if (this.started) return this.started;
    const identity = this.ports.identity();
    if (!identity) return Promise.resolve(false);
    this.stopped = false;
    const settings = this.settingsNow();
    this.lastSettings = JSON.stringify(settings);
    this.started = this.ports.core({ name: 'peer.start', identity, settings } as unknown as CoreRequest)
      .then((state: PeerHostState) => {
        if (state) this.state = state;
        this.pollEvents();
        this.settingsTimer ??= setInterval(() => { void this.pushSettings(); }, SETTINGS_PUSH_MS);
        return true;
      })
      .catch((error) => {
        this.started = null;
        this.log(`[peer-host] node start failed: ${String(error)}`);
        return false;
      });
    return this.started;
  }

  createNearby(_options: PeerHostNearbyOptions): NearbyRuntimePort | null {
    if (!this.ports.identity()) return null;
    const call = <T = unknown>(c: PeerHostCall) => this.call<T>(c);
    const generation = ++this.nearbyGeneration;
    const runtime: NearbyRuntimePort = {
      // The page makes a runtime per scope (entering a Place stops the old one, which leaves the
      // hub); the node does the same for each new generation.
      start: () => { void this.inOrder(async () => { await this.ready(); await this.pushSettings(); await call({ method: 'nearbyStart', args: [generation] }); })
        .catch((error) => this.log(`[peer-host] Nearby start failed: ${String(error)}`)); },
      // A runtime already replaced by a newer one must not stop the node's (the newer one's).
      stop: () => { if (this.nearbyRuntime !== runtime) return; void this.inOrder(() => call({ method: 'nearbyStop', args: [] })).catch(() => undefined); },
      diagnostics: () => ({ host: 'node', ...(this.state.nearby?.diagnostics ?? {}) }),
      hub: {
        stats: (bounds) => call({ method: 'nearbyHubStats', args: bounds ? [bounds] : [] }),
        visited: () => call({ method: 'nearbyHubVisited', args: [] }),
      },
      service: {
        // The node refreshes with my current point and scope, so they go first.
        refresh: () => this.inOrder(async () => { await this.pushSettings(); await call({ method: 'nearbyRefresh', args: [] }); }),
        refreshCounts: () => call({ method: 'nearbyRefreshCounts', args: [] }).then(() => undefined),
        entries: () => (this.state.nearby?.entries ?? []) as NearbyListEntry[],
        groupInfo: () => this.state.nearby?.groupInfo ?? null,
        audienceInfo: () => this.state.nearby?.audienceInfo ?? null,
        meetNewPeople: () => call<boolean>({ method: 'nearbyMeetNewPeople', args: [] }),
        backToFirstGroup: () => call({ method: 'nearbyBackToFirstGroup', args: [] }).then(() => undefined),
      },
    };
    this.nearbyRuntime = runtime;
    return runtime;
  }

  releaseNearby(runtime: NearbyRuntimePort): void {
    if (this.nearbyRuntime === runtime) this.nearbyRuntime = null;
  }

  stop(): void {
    this.stopped = true;
    this.started = null;
    if (this.settingsTimer) { clearInterval(this.settingsTimer); this.settingsTimer = null; }
    void this.ports.core({ name: 'peer.stop' } as unknown as CoreRequest).catch(() => undefined);
    this.state = EMPTY_STATE;
  }

  testHooks(): PeerHostTestHooks {
    const call = <T>(c: PeerHostCall) => this.call<T>(c);
    return {
      session: (userId) => call({ method: 'testSession', args: [userId] }),
      reconnect: (userId, timeoutMs) => call({ method: 'testReconnect', args: [userId, timeoutMs] }),
      seekPath: (userId) => call({ method: 'testSeekPath', args: [userId] }),
      gossipNow: () => call({ method: 'nearbyGossipNow', args: [] }),
      aliveCheckNow: () => call({ method: 'nearbyAliveCheckNow', args: [] }),
      nearbyDiagnostics: () => call({ method: 'nearbyDiagnostics', args: [] }),
      meshDiagnostics: () => call({ method: 'testMeshDiagnostics', args: [] }),
    };
  }

  async dmCall<T = unknown>(call: DmCall): Promise<T> {
    await this.ready();
    return this.call<T>(call as PeerHostCall);
  }

  onDm(listener: (event: DmHostEvent | GuiCallEvent) => void): () => void {
    this.dmListeners.add(listener);
    const held = this.heldDmEvents;
    this.heldDmEvents = [];
    for (const event of held) this.dispatchDm(event);
    return () => { this.dmListeners.delete(listener); };
  }

  dmConnections(): Record<string, DmConnection> { return this.state.dm ?? {}; }

  private dispatchDm(event: DmHostEvent | GuiCallEvent): void {
    if (!this.dmListeners.size) {
      this.heldDmEvents.push(event);
      if (this.heldDmEvents.length > MAX_HELD_DM_EVENTS) this.heldDmEvents.shift();
      return;
    }
    for (const listener of this.dmListeners) {
      try { listener(event); } catch (error) { this.log(`[peer-host] ${event.type} failed: ${String(error)}`); }
    }
  }

  /** The node's last reported state (diagnostics, tests). */
  snapshot(): PeerHostState { return this.state; }

  syncSettings(): Promise<void> { return this.pushSettings(); }

  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const next = this.nearbyQueue.then(work, work);
    this.nearbyQueue = next.catch(() => undefined);
    return next;
  }

  private async ready(): Promise<void> {
    if (!(await this.startGraphLinks())) throw new Error('the node peer host is not started');
  }

  private async call<T>(call: PeerHostCall): Promise<T> {
    return this.ports.core({ name: 'peer.call', call } as unknown as CoreRequest) as Promise<T>;
  }

  /** Send what changed in my settings (my Nearby point moves; the page may hide). */
  private async pushSettings(): Promise<void> {
    if (!this.started || this.stopped) return;
    const settings = this.settingsNow();
    const json = JSON.stringify(settings);
    if (json === this.lastSettings) return;
    this.lastSettings = json;
    await this.ports.core({ name: 'peer.settings', settings } as unknown as CoreRequest).catch(() => { this.lastSettings = ''; });
  }

  private settingsNow(): PeerHostSettings {
    const stageName = this.ports.identity()?.stageName;
    return { ...this.ports.settings(), ...(stageName ? { stageName } : {}) };
  }

  private pollEvents(): void {
    if (this.polling) return;
    this.polling = true;
    void (async () => {
      let failures = 0;
      while (!this.stopped) {
        try {
          const ack = this.ack;
          const answer = await this.ports.core({ name: 'peer.events', ...(ack !== undefined ? { ack } : {}), waitMs: EVENTS_WAIT_MS } as unknown as CoreRequest) as PeerHostEventsAnswer;
          failures = 0;
          if (this.stopped) break;
          if (answer.epoch !== this.epoch) {
            // A new node process: its sequence starts again, and it has lost my start.
            const restarted = this.epoch !== undefined;
            this.epoch = answer.epoch;
            this.ack = undefined;
            if (restarted && !answer.state?.running) { this.started = null; void this.startGraphLinks(); continue; }
          }
          this.state = answer.state ?? this.state;
          // Events queued before this page started (a reload) are delivered once too.
          for (const event of answer.events ?? []) {
            if (isDmEvent(event)) { this.dispatchDm(event); continue; }
            try { this.ports.emit(event); } catch (error) { this.log(`[peer-host] event ${event.type} failed: ${String(error)}`); }
          }
          this.ack = answer.seq;
        } catch (error) {
          if (error instanceof RetiredDeviceSession) {
            this.stopped = true;
            if (this.settingsTimer) clearInterval(this.settingsTimer);
            break;
          }
          failures += 1;
          this.log(`[peer-host] events poll failed: ${String(error)}`);
          await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, 500 * 2 ** Math.min(failures, 5))));
        }
      }
      this.polling = false;
    })();
  }

  private log(message: string): void { (this.ports.log ?? console.warn)(message); }
}
