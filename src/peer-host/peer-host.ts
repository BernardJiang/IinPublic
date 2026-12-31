/**
 * The peer host: everything that talks to other phones for one identity — the mesh and its WebRTC
 * sessions, the device-graph links (the single `graph.pull` consumer), and Nearby v3 (the personal
 * list, knocks and gossip) — wired together once.
 *
 * Owner direction 2026-12-06: on a phone or desktop app this runs in the embedded Node service,
 * which owns it whether or not a window is open, and the GUI is its client. A browser has no such
 * service, so the page runs the same class itself. Either way the GUI only sends commands and
 * reacts to `PeerHostEvent`s; it never wires the mesh, the graph links or Nearby itself.
 * Plan: docs/architecture/android-unattended-talk-design.md.
 */
import { PeerMeshService, type PeerMeshServiceOptions } from '../core/peer-mesh-service';
import type { GraphEvent } from '../core/device-graph/sync/graph-host';
import type { CoreRequest } from '../core/protocol';
import type { ForwardingSettings } from '../shared/mesh-forwarding-policy';
import type { NearbyCardScope, NearbyCountIdentity } from '../shared/nearby-v3-card';
import type { NearbyV3Config } from '../shared/nearby-v3-config';
import type { NearbyAttestorKey } from '../shared/nearby-v3-attestation';
import type { NearbyListEntry } from '../shared/nearby-v3-list';
import type { PublicLocation } from '../shared/public-location';
import type { P2PMeshFrame } from '../shared/p2p-mesh-protocol';
import type { ProtocolManifestController } from '../shared/protocol-manifest-controller';
import { GraphLinkBridge } from '../web/services/graph-link-bridge';
import { NearbyV3Runtime, type NearbyV3RosterMember } from '../web/services/nearby-v3-runtime';
import { getOrCreateP2PSession } from '../web/services/p2p-webrtc-session';
import type { NearbyRuntimePort, PeerHostClient } from './client';
import type { UnattendedAnswered } from './unattended-talks';
import type { DmHostEvent, GuiCallEvent } from './dm-host';
import type { NearbyReadinessGap } from '../shared/nearby-local-search';

type CoreRequester = (request: CoreRequest) => Promise<any>;
type KeyPair = { pub: string; priv: string; epub: string; epriv: string };

/** What the host tells its GUI (and, in the node, queues for it while no window is attached). */
export type PeerHostEvent =
  /** A device-graph event from `graph.pull` (a Talk, an answer, owed peers, …). */
  | { type: 'graph'; event: GraphEvent }
  /** A direct link to a room neighbor came up; its graph link has been asked to open. */
  | { type: 'neighbor-connected'; userId: string; roomId: string; linkOpen: boolean }
  /** A graph link opened later than its connection (the neighbor's keys arrived late). */
  | { type: 'link-opened'; userId: string }
  /** Their app is too old to talk to (`MIN_PEER_APP_VERSION`): the connection was refused. */
  | { type: 'peer-too-old'; userId: string }
  /** The Node host committed an automatic offer to the encrypted pair logs. */
  | { type: 'broadcast-offered'; roomId: string; talkId: string; peers: string[]; at: string }
  /** The Nearby list changed: the roster of the current scope. */
  | { type: 'nearby-roster'; members: NearbyV3RosterMember[]; entries: NearbyListEntry[] }
  /** Fresh hub headcounts from this identity's own heartbeat. */
  | { type: 'nearby-counts'; nearby: number; online: number; scope: NearbyCardScope }
  /** A neighbor's protocol manifest changed what this device may do in the room. */
  | { type: 'manifest-compatibility' }
  /** The Wi-Fi and Bluetooth search linked to another phone, or needs a switch turned on. */
  | { type: 'local-peer' }
  /** The node added a point to my daily track (a map that shows it can draw it). */
  | { type: 'track-recorded' }
  /** I walked away from this Place while no window showed the app: the node took me back to Nearby. */
  | { type: 'place-left'; placeId: string }
  | { type: 'local-search-gap'; gap: NearbyReadinessGap }
  | { type: 'ping' | 'pong'; fromUserId: string }
  /** The node answered a Talk while no window was open; the window does its own part now. */
  | UnattendedAnswered
  /** My DM links in the node: what changed, and what it asks the window (`RemoteDmTransport`). */
  | DmHostEvent
  | GuiCallEvent;

export type PeerHostIdentity = { userId: string; stageName: string; pair: KeyPair };

export type PeerHostPorts = {
  apiBase: () => string;
  /** Gun for WebRTC signalling (`p2p-signal`), Nearby knocks and the offline board. */
  gun: () => unknown;
  identity: () => PeerHostIdentity | null;
  /** The device core: `graph.*` for links, and everything the GUI already asks it. */
  core: CoreRequester;
  /** A person's public record (their keys) when the mesh has not learned them yet. */
  publicUser: (userId: string) => Promise<{ pub?: unknown; epub?: unknown } | null | undefined>;
  /** A neighbor's encryption key (cached, from their record) for opening their graph link. */
  peerEpub: (userId: string) => Promise<string>;
  emit: (event: PeerHostEvent) => void;
  /** Nearby's limits (capacity, links at once), also used by the mesh before Nearby starts. */
  nearbyConfig: () => NearbyV3Config;
  authoritativeDirectTalkDelivery: boolean;
  forwardingSettings: () => Partial<ForwardingSettings> | undefined;
  /** Mesh frame transport; the default is the WebRTC session over `gun()`. */
  createSession?: PeerMeshServiceOptions['createSession'];
  log?: (message: string) => void;
};

/** What the Nearby runtime needs from where the person is and what the app has configured. */
export type PeerHostNearbyOptions = {
  pinnedAttestorKeys?: () => readonly NearbyAttestorKey[];
  countIdentity?: () => NearbyCountIdentity | null;
  position: () => { point: PublicLocation; traveler: boolean; scope?: NearbyCardScope } | null;
  isPaused?: () => boolean;
  /** Nobody looks at the app. */
  offScreen?: () => boolean;
  /** The people the phone's radios reach directly (`NearbyV3ServiceDeps.closePubs`). */
  closePubs?: () => readonly string[];
  storage: Storage;
};

/** What e2e journeys inspect and drive on a peer host, wherever it runs (`window.__iinpublic_peer_test`). */
export type PeerHostTestHooks = {
  /**
   * `path`: the kinds of address it runs over; `free`: directly, over a network that costs nothing here;
   * `looked`: how often it has looked for a better path.
   */
  session(userId: string): Promise<{ id: string; confirmed: boolean; initiator: boolean; path?: string; free?: boolean; looked?: number } | null>;
  /** Look for a better path of this link while it runs, also where the present one is as good as it gets. */
  seekPath(userId: string): Promise<boolean>;
  /** A fresh connection to this neighbor, with the candidate types it ended on. */
  reconnect(userId: string, timeoutMs: number): Promise<{ ok: boolean; ms: number; initiator: boolean; error?: string; local?: string; remote?: string }>;
  gossipNow(): Promise<void>;
  aliveCheckNow(): Promise<void>;
  nearbyDiagnostics(): Promise<Record<string, unknown> | null>;
  /** The mesh's frame and byte counters and forwarding state. */
  meshDiagnostics(): Promise<Record<string, unknown> | null>;
};

/** The test hooks of a peer host in this process (the page's, or the node's for `peer.call`). */
export function localPeerHostTestHooks(host: PeerHost): PeerHostTestHooks {
  // Test-only reach into the mesh's neighbor sessions (P2PConversationSession fields).
  const sessionOf = (userId: string): any => (host.mesh as any).neighbors?.get?.(userId)?.session ?? null;
  return {
    session: async (userId) => {
      const session = sessionOf(userId);
      if (!session) return null;
      const pair = await session.getSelectedCandidatePair?.();
      return {
        id: String(session.secureSessionId || ''), confirmed: session.secureSessionConfirmed === true, initiator: session.isInitiator === true,
        ...(pair ? { path: `${pair.localType ?? '?'}/${pair.remoteType ?? '?'}` } : {}), free: session.overFreeNetwork?.() === true, looked: session.lookedForPaths ?? 0,
      };
    },
    seekPath: async (userId) => {
      const session = sessionOf(userId);
      await session?.seekFreePath?.({ always: true });
      return !!session;
    },
    reconnect: async (userId, timeoutMs) => {
      const session = sessionOf(userId);
      const started = Date.now();
      if (!session) return { ok: false, ms: 0, initiator: false, error: 'no session' };
      try {
        await session.reconnect(timeoutMs);
        const ms = Date.now() - started;
        const pair = await session.getSelectedCandidatePair?.().catch?.(() => null);
        return { ok: true, ms, initiator: session.isInitiator === true, ...(pair?.localType ? { local: String(pair.localType) } : {}), ...(pair?.remoteType ? { remote: String(pair.remoteType) } : {}) };
      } catch (error) {
        return { ok: false, ms: Date.now() - started, initiator: session.isInitiator === true, error: String(error) };
      }
    },
    gossipNow: async () => { await host.nearby?.service.gossipNow(); },
    aliveCheckNow: async () => { await host.nearby?.service.aliveCheckNow(); },
    nearbyDiagnostics: async () => host.nearby?.diagnostics() ?? null,
    meshDiagnostics: async () => ({ ...(host.mesh as any).getDiagnostics?.(), forwarding: host.mesh.getForwardingDiagnostics() }),
  };
}

/** How often the link is asked for the key while the hub's answer is awaited. */
const EPUB_POLL_MS = 50;

/**
 * A neighbor's encryption key, from whichever has it first: their greeting on the link (~0.7 s
 * after it connects) or the hub (1.2-2.3 s on mobile data, native-app/29, 2026-12-24). The link was
 * looked at only once, before the greeting could be there, so every new link waited for the hub.
 */
export async function firstEpub(fromLink: () => string | undefined, fromHub: () => Promise<string>): Promise<string> {
  const known = fromLink();
  if (known) return known;
  let hub: string | undefined;
  const asked = fromHub().catch(() => '').then((epub) => { hub = epub || ''; });
  while (hub === undefined) {
    await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, EPUB_POLL_MS))]);
    const arrived = fromLink();
    if (arrived) return arrived;
  }
  return hub;
}

export class PeerHost implements PeerHostClient {
  readonly where = 'local' as const;
  readonly mesh: PeerMeshService;
  readonly graph: GraphLinkBridge;
  private nearbyRuntime: NearbyV3Runtime | null = null;

  constructor(private readonly ports: PeerHostPorts) {
    const log = ports.log ?? ((message: string) => console.warn(message));
    const identity = () => ports.identity();
    this.mesh = new PeerMeshService(
      {
        getStoredPair: () => identity()?.pair ?? null,
        getPublicUser: async (userId) => (await ports.publicUser(userId)) ?? null,
      },
      {
        apiBase: ports.apiBase(),
        localUserId: identity()?.userId ?? '',
        localStageName: identity()?.stageName || identity()?.userId || '',
        onNeighborConnected: (userId, roomId) => {
          // The graph link first: it brings their keys, which a waiting offer needs.
          void this.graph.open(userId).catch(() => false).then((linkOpen) => {
            ports.emit({ type: 'neighbor-connected', userId, roomId, linkOpen });
          });
        },
        onNeighborDisconnected: (userId) => this.graph.close(userId),
        onNeighborReconnected: (userId) => { void this.graph.reopen(userId).catch(() => false); },
        onGraphGun: (fromUserId, _fromPub, raw) => this.graph.hear(fromUserId, raw),
        knockPeer: async (peer) => { await this.nearbyRuntime?.knock(peer); },
        onNearbyGossip: async (fromUserId, fromPub, message) =>
          this.nearbyRuntime?.handleGossip(fromUserId, fromPub, message) ?? null,
        personalConcurrency: () => {
          const config = ports.nearbyConfig();
          return { initial: config.broadcastInitialConcurrency, max: config.broadcastMaxConcurrency };
        },
        closeUserIds: () => this.nearbyRuntime?.service.closeUserIds() ?? new Set(),
        onPersonalPeerUnreachable: (_userId, pub) => this.nearbyRuntime?.unreachable(pub),
        authoritativeDirectTalkDelivery: ports.authoritativeDirectTalkDelivery,
        onProtocolManifestCompatibility: async () => { ports.emit({ type: 'manifest-compatibility' }); },
        ...(() => { const forwarding = ports.forwardingSettings(); return forwarding ? { forwardingSettings: forwarding } : {}; })(),
        createSession: ports.createSession ?? ((params) => getOrCreateP2PSession({
          apiBase: ports.apiBase(),
          conversationId: params.conversationId,
          localUserId: params.localUserId,
          localPub: params.localPub,
          localPair: params.localPair,
          otherUserId: params.otherUserId,
          otherPub: params.otherPub,
          isInitiator: params.isInitiator,
          // S2: Gun pub/sub signalling (peer↔peer `.on()` push), as fast as HTTP.
          gun: ports.gun(),
          onRemoteMeshFrame: params.onRemoteMeshFrame,
        })),
        onPing: (fromUserId: string, _frame: P2PMeshFrame) => ports.emit({ type: 'ping', fromUserId }),
        onPong: (fromUserId: string, _frame: P2PMeshFrame) => ports.emit({ type: 'pong', fromUserId }),
      },
    );
    this.graph = new GraphLinkBridge({
      core: ports.core,
      mesh: () => this.mesh,
      keys: async (peerUserId) => {
        const pub = this.mesh.neighborPub(peerUserId);
        if (!pub) return null;
        const epub = await firstEpub(() => this.mesh.neighborEpub(peerUserId), () => ports.peerEpub(peerUserId));
        return epub ? { pub, epub } : null;
      },
      onEvent: (event) => ports.emit({ type: 'graph', event }),
      onOpened: (userId) => ports.emit({ type: 'link-opened', userId }),
      log,
    });
  }

  setProtocolManifestController(controller: ProtocolManifestController): void {
    this.mesh.setProtocolManifestController(controller);
  }

  /** Start carrying graph links for the current identity (safe to call again). */
  async startGraphLinks(): Promise<boolean> {
    const me = this.ports.identity();
    if (!me) return false;
    await this.graph.start({ userId: me.userId, pair: me.pair });
    return true;
  }

  /** The Nearby runtime for this identity, wired to this host's mesh (not started). */
  createNearby(options: PeerHostNearbyOptions): NearbyV3Runtime | null {
    const me = this.ports.identity();
    if (!me) return null;
    const runtime = new NearbyV3Runtime({
      gunService: { getGun: () => this.ports.gun(), getStoredPair: () => this.ports.identity()?.pair ?? null },
      storage: options.storage,
      mesh: this.mesh,
      apiBase: this.ports.apiBase,
      userId: me.userId,
      stageName: () => this.ports.identity()?.stageName || me.userId,
      config: this.ports.nearbyConfig,
      ...(options.countIdentity ? { countIdentity: options.countIdentity } : {}),
      ...(options.pinnedAttestorKeys ? { pinnedAttestorKeys: options.pinnedAttestorKeys } : {}),
      position: options.position,
      ...(options.isPaused ? { isPaused: options.isPaused } : {}),
      ...(options.offScreen ? { offScreen: options.offScreen } : {}),
      ...(options.closePubs ? { closePubs: options.closePubs } : {}),
      onCounts: (counts) => this.ports.emit({ type: 'nearby-counts', ...counts }),
      onRoster: (members, entries) => this.ports.emit({ type: 'nearby-roster', members, entries: [...entries] }),
    });
    this.nearbyRuntime = runtime;
    return runtime;
  }

  /** A stopped runtime no longer receives knocks, gossip or probes from the mesh. */
  releaseNearby(runtime: NearbyRuntimePort): void {
    if (this.nearbyRuntime === runtime) this.nearbyRuntime = null;
  }

  testHooks(): PeerHostTestHooks { return localPeerHostTestHooks(this); }

  /** The Nearby runtime the mesh hooks use (the one created last and not released), or none. */
  get nearby(): NearbyV3Runtime | null { return this.nearbyRuntime; }

  stop(): void {
    this.nearbyRuntime?.stop();
    this.graph.stop();
    this.mesh.leaveRoom();
  }
}
