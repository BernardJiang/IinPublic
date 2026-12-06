/**
 * Graph links owned by the embedded node, with no page (Android unattended service, design
 * migration steps 2–3). The same parts the page wires together, assembled in Node:
 *
 * - the device core's peer mesh (`src/core/peer-mesh-service.ts`) for neighbors, signed frames and
 *   the protocol-manifest handshake,
 * - the page's `P2PConversationSession` as its transport, on werift (`werift-webrtc.ts`),
 * - the page's `GraphLinkBridge` as the one consumer of this node's `graph.pull`.
 *
 * Only one owner may pump `graph.pull` for a session (design doc, "graph.pull has one
 * acknowledgement stream"): a host that starts this must keep the page's own bridge stopped. This
 * file does not decide that; the capability handoff does (not implemented yet).
 */
import { PeerMeshService, type PeerMeshServiceOptions } from '../core/peer-mesh-service';
import type { GraphEvent } from '../core/device-graph/sync/graph-host';
import { ProtocolManifestController } from '../shared/protocol-manifest-controller';
import {
  BUNDLED_PROTOCOL_MANIFEST_HISTORY,
  PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
  PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
} from '../shared/production-protocol-manifest';
import { GraphLinkBridge } from '../web/services/graph-link-bridge';
import type { CoreRequester } from '../web/services/node-core-link';
import { getOrCreateP2PSession } from '../web/services/p2p-webrtc-session';
import { installNodeWebRtcGlobals } from './werift-webrtc';

export type NodeGraphIdentity = {
  userId: string;
  stageName: string;
  pair: { pub: string; priv: string; epub: string; epriv: string };
};

export type NodeGraphRosterMember = { userId: string; pub: string; stageName?: string; epoch?: string };

export type NodeGraphLinkHostOptions = {
  /** This node's device core (`registerCoreRoutes(...).request`). */
  core: CoreRequester;
  /** Gun used for WebRTC signalling (`p2p-signal`), peered with the hub. */
  gun: unknown;
  /** The hub, for the HTTP signalling fallback and TURN credentials. */
  apiBase: string;
  identity: NodeGraphIdentity;
  /** A person's public record (their keys) when the mesh has not learned them yet. */
  publicUser?: (userId: string) => Promise<{ pub?: unknown; epub?: unknown } | null | undefined>;
  onEvent: (event: GraphEvent) => void;
  protocolManifestController?: ProtocolManifestController;
  /** Tests: another transport than the WebRTC session. */
  createSession?: PeerMeshServiceOptions['createSession'];
  log?: (message: string) => void;
};

export type NodeGraphLinkHost = {
  start(): Promise<void>;
  /** Who this node links to: the room and its members (a whole list replaces the last one). */
  joinRoom(roomId: string, members: NodeGraphRosterMember[]): Promise<void>;
  stop(): void;
  isOpen(userId: string): boolean;
  readonly mesh: PeerMeshService;
};

/** A protocol-manifest controller for a node: the production chain, kept in memory. */
export async function createNodeProtocolManifestController(): Promise<ProtocolManifestController> {
  const memory = new Map<string, string>();
  return ProtocolManifestController.create({
    anchor: PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
    runtimePolicy: PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value); } },
    bundledManifests: BUNDLED_PROTOCOL_MANIFEST_HISTORY,
  });
}

export async function createNodeGraphLinkHost(options: NodeGraphLinkHostOptions): Promise<NodeGraphLinkHost> {
  installNodeWebRtcGlobals();
  const { identity } = options;
  const log = options.log ?? (() => undefined);
  const controller = options.protocolManifestController ?? await createNodeProtocolManifestController();
  let bridge: GraphLinkBridge | null = null;

  const mesh = new PeerMeshService(
    {
      getStoredPair: () => identity.pair,
      getPublicUser: async (userId) => (await options.publicUser?.(userId)) ?? null,
    },
    {
      apiBase: options.apiBase,
      localUserId: identity.userId,
      localStageName: identity.stageName || identity.userId,
      protocolManifestController: controller,
      authoritativeDirectTalkDelivery: true,
      onNeighborConnected: (userId) => { void bridge?.open(userId); },
      onNeighborDisconnected: (userId) => bridge?.close(userId),
      onNeighborReconnected: (userId) => { void bridge?.reopen(userId).catch(() => false); },
      onGraphGun: (fromUserId, _fromPub, raw) => bridge?.hear(fromUserId, raw),
      createSession: options.createSession ?? ((params) => getOrCreateP2PSession({
        apiBase: options.apiBase,
        conversationId: params.conversationId,
        localUserId: params.localUserId,
        localPub: params.localPub,
        localPair: params.localPair,
        otherUserId: params.otherUserId,
        otherPub: params.otherPub,
        isInitiator: params.isInitiator,
        gun: options.gun,
        onRemoteMeshFrame: params.onRemoteMeshFrame,
      })),
    },
  );

  bridge = new GraphLinkBridge({
    core: options.core,
    mesh: () => mesh,
    keys: async (userId) => {
      const pub = mesh.neighborPub(userId);
      if (!pub) return null;
      let epub = mesh.neighborEpub(userId);
      if (!epub) {
        const record = await options.publicUser?.(userId).catch(() => null);
        epub = typeof record?.epub === 'string' ? record.epub : undefined;
      }
      return epub ? { pub, epub } : null;
    },
    onEvent: (event) => {
      try { options.onEvent(event); } catch (error) { log(`[node-graph] event handler failed: ${(error as Error).message}`); }
    },
    log,
  });

  return {
    mesh,
    async start() {
      await bridge!.start({ userId: identity.userId, pair: identity.pair });
    },
    async joinRoom(roomId, members) {
      await mesh.joinRoom(roomId, members, { replace: true });
    },
    stop() {
      bridge?.stop();
      mesh.leaveRoom();
    },
    isOpen: (userId) => bridge?.isOpen(userId) ?? false,
  };
}
