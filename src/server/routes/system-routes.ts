import os from 'os';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import { logger } from '../logger';
import { clearExactChatbotMemoryCacheForTesting } from '../exact-chatbot-memory-store';
import { buildGraphSizeReport, unboundedGrowthCategories } from '../../shared/graph-size-report';
import { runPortableCoreContracts } from '../../shared/portable-core-contracts';
import type { GunService } from '../services/gun-service';
import {
  applyP2PNeighborCacheAction,
  applyLocalNodeAction,
  createConversationTransportDiagnostics,
  createDataMigrationPlan,
  createDataOwnershipPolicy,
  createDataOwnershipRequest,
  createDeviceLocalDataDeletion,
  createP2PNeighborCacheState,
  createP2PNodeProtocolSpec,
  createRelayOnlyTtlPolicy,
  createTransportDiagnosticEvent,
  createDirectP2PMessageEnvelope,
  createLocalNodeSupervisorSnapshot,
  p2pSignalingSigningPayload,
  p2pRelaySigningPayload,
  verifySignedP2PEnvelopeProof,
  getP2PBootstrapCandidates,
  upsertP2PNeighbor,
  resolveP2PRuntimeFlags,
  SIGNALING_TTL_SECONDS,
  signalingFrameTag,
  scanRelayStorageForSeaLeaks,
  SEA_IDENTITY_POLICY,
  STAR_GUN_PATH_CLASSIFICATIONS,
  type P2PNeighborCacheAction,
  type P2PNeighborCacheState,
  type P2PNeighborEndpointStatus,
  type P2PNeighborTransportType,
  type P2PNeighborTrustStatus,
  type P2PNodeCapability,
  type DataOwnershipRequest,
  type DataOwnershipRequestType,
  type DeviceLocalDataDeletion,
  type TransportDiagnosticEvent,
  type LocalNodeAction,
  type LocalNodeSupervisorSnapshot,
  type DirectP2PMessageEnvelope,
} from '../../shared/p2p-runtime';
import type {
  EmbeddedHubRelayClientLike,
  SignalingRelayFrame,
} from '../../node-app/embedded-hub-relay-client';
import type { HubOutbox } from '../../node-app/hub-outbox';
import {
  createPeerAckMessage,
  createPresenceRecord,
  isAuthenticRoomScope,
  listNearbyPresence,
  prunePresenceRecords,
  verifySignedPeerAckMessage,
  verifySignedRoomPresenceRecord,
  type PeerAckMessage,
  type PresenceRecord,
} from '../../shared/p2p-presence';
import type { ActiveRoomScope } from '../../shared/active-exchange-room';
import { CONFIG } from '../../shared/config';
import { TechSupportMessageStore, type TechSupportStoredMessage } from '../services/techsupport-message-store';
import type { TechSupportDurableStore } from '../services/techsupport-durable-store';
import { BoundedNonceCache, P2PAbuseDefenseContext, SIGNED_FRAME_NONCE_LIFETIME_MS } from '../../shared/p2p-abuse-defense';
import {
  DELEGATE_GRANTS_ROOT,
  DELEGATE_REVOCATIONS_ROOT,
  delegateRevocationPath,
  isDelegateGrantInForce,
  isDelegateGrantRollback,
  isTrustedInviter,
  verifyDelegateGrant,
  type TechSupportDelegateGrant,
} from '../../shared/techsupport-delegate';
import {
  delegateRequestPath,
  targetedDelegateInvitePath,
  verifyTargetedDelegateInvite,
} from '../../shared/techsupport-delegate-invite';
import { NearbyV3Hub } from '../services/nearby-v3-hub';
import { NearbyAttestor } from '../services/nearby-attestor';
import { NearbyKnockMailbox } from '../services/nearby-knock-mailbox';
import { hubNearbyV3Config, registerNearbyV3Routes } from './nearby-v3-routes';
import { captureHeapGrowth, captureRuntimeWindow, collectGarbage, readLogTail, soulShape } from '../services/runtime-profiler';
import { getStorageStress, startStorageStress } from '../services/storage-stress';
import { isActiveRoomSort, summarizeActiveRooms } from '../../shared/active-rooms';
import { isPlaceRoomId } from '../../shared/place-rooms';
import { coldSweepStats, describeColdGunRecords } from '../services/gun-cold-record-sweep';
import {
  FAQ_ENTRIES_ROOT,
  faqEntryRecordPath,
  isFaqEntryRollback,
  verifyFaqEntry,
  type SignedFaqEntry,
} from '../../shared/techsupport-faq-entry';

function roomScopeFromPresenceQuery(value: unknown): ActiveRoomScope | null {
  if (!value || typeof value !== 'object') return null;
  const query = value as Record<string, unknown>;
  const scope: ActiveRoomScope = {
    roomId: String(query.roomId || ''),
    roomToken: String(query.roomToken || ''),
    tokenExpiresAt: String(query.tokenExpiresAt || ''),
    networkId: String(query.networkId || ''),
    protocolEpoch: Number(query.protocolEpoch),
    manifestSequence: Number(query.manifestSequence),
    manifestHash: String(query.manifestHash || ''),
  };
  return isAuthenticRoomScope(scope) ? scope : null;
}
import {
  RECOVERY_ANCHOR_HISTORY_ROOT,
  recoveryAnchorPath,
  recoveryAnchorHistoryPath,
  recoveryAnchorFromDurableWire,
  recoveryAnchorToDurableWire,
  isRecoveryAnchorRollback,
  verifyRecoveryAnchor,
  type RecoveryAnchorRecord,
} from '../../shared/techsupport-recovery';

/** Gun radisk default directory (see node_modules/gun/lib/radisk.js). */
function clearRadiskOnDisk(): string[] {
  const root = process.cwd();
  const removed: string[] = [];
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return removed;
  }
  for (const name of names) {
    const isRadiskDir = name === 'radata' || /^radata_w\d+$/.test(name);
    const isGunJson = name === 'data.json' || name === 'data.json.tmp';
    if (!isRadiskDir && !isGunJson) continue;
    const target = path.join(root, name);
    fs.rmSync(target, { recursive: true, force: true });
    if (isRadiskDir) fs.mkdirSync(target, { recursive: true });
    removed.push(name);
  }
  return removed;
}

export type E2eServerSnapshot = {
  version: 1;
  gunGraph: Record<string, unknown>;
};

type RegisterSystemRoutesDeps = {
  gun: any;
  gunService?: GunService;
  /** P0 step 7: clear broadcastTagPopularityStore + mailboxStore for testing. */
  clearForTesting?: () => void;
  /** Recreate public bootstrap data after the test-only graph reset. */
  onClearDatabase?: () => void | Promise<void>;
  nodeEnv: string | undefined;
  /** P2P-V: optional override for abuse defense config (useful in integration tests). */
  abuseDefenseConfig?: import('../../shared/p2p-abuse-defense').AbuseDefenseConfig;
  /** S3 explicit relay mode: embedded local nodes mirror relay-only metadata upstream. */
  hubRelayClient?: EmbeddedHubRelayClientLike;
  /** With it: what the hub must hear of even if there is no network now (BUG-15). */
  hubOutbox?: HubOutbox;
  /** The room list (shared/active-rooms.ts): Place pins from the room manager; counts come from the v3 hub. */
  activeRoomSource?: {
    placeOf: (roomId: string) => Promise<{
      name: string;
      latitude?: number;
      longitude?: number;
      /** False when the creator no longer clears the reputation bar. */
      discoverable?: boolean;
    } | undefined>;
  };
  /** A member's card for a Place reached the v3 hub: keep the Place live (§4.2). */
  onPlaceActive?: (placeId: string) => void;
  /** Durable, radisk-backed store for the support message thread — see
   * techsupport-durable-store.ts's doc comment. Falls back to the plain in-memory
   * TechSupportMessageStore when omitted (test callers that don't need real persistence). */
  techSupportStore?: TechSupportDurableStore;
  /** OPEN-27 test seam; production always uses signature verification rooted in compiled anchors. */
  verifyTechSupportDelegateGrant?: (value: unknown) => Promise<TechSupportDelegateGrant | null>;
  /** OPEN-29 test seam; production always uses signature verification rooted in compiled anchors. */
  verifyTechSupportRecoveryAnchor?: (value: unknown) => Promise<RecoveryAnchorRecord | null>;
};

/**
 * The unit files that run unchanged on a phone (src/test/support/portable-jest; built by
 * scripts/build-portable-core-test-bundle.mjs). Three levels up from this file is dist/ on the
 * host and nodejs-project/ in the app; only debug APKs carry device-tests/ (android/app/src/debug
 * /assets), so a release build reports null. The path is fixed: no request input chooses code.
 */
async function runPortableJestBundle(): Promise<unknown> {
  const bundle = path.resolve(__dirname, '..', '..', '..', 'device-tests', 'portable-jest-node.cjs');
  if (!fs.existsSync(bundle)) return null;
  // In a worker thread: the unit files spy on globals and fake setTimeout/Date, which inside this
  // process would capture the live node's own timers (Gun, presence, relays) and lose them.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Worker } = require('worker_threads') as typeof import('worker_threads');
  const worker = new Worker(
    // A test's stray async error must not end the run (a worker dies on one where this process
    // has its own handlers, and host Jest carries on); the report lists them instead.
    `const { parentPort, workerData } = require('worker_threads');
     const unhandledErrors = [];
     const record = (error) => { if (unhandledErrors.length < 20) unhandledErrors.push(String(error && error.stack || error).slice(0, 400)); };
     process.on('unhandledRejection', record);
     process.on('uncaughtException', record);
     Promise.resolve().then(() => require(workerData.bundle).runPortableJest()).then(
       (report) => parentPort.postMessage({ report: { ...report, unhandledErrors } }),
       (error) => parentPort.postMessage({ error: String(error && error.stack || error) }),
     );`,
    { eval: true, workerData: { bundle } },
  );
  try {
    const message = await new Promise<{ report?: unknown; error?: string }>((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', (code) => reject(new Error(`portable Jest worker exited with code ${code}`)));
    });
    if (message.error) throw new Error(message.error);
    return message.report;
  } finally {
    void worker.terminate();
  }
}

export function registerSystemRoutes(
  app: express.Application,
  {
    gun,
    gunService,
    clearForTesting,
    onClearDatabase,
    nodeEnv,
    abuseDefenseConfig,
    hubRelayClient,
    hubOutbox,
    activeRoomSource,
    onPlaceActive,
    techSupportStore,
    verifyTechSupportDelegateGrant = verifyDelegateGrant,
    verifyTechSupportRecoveryAnchor = verifyRecoveryAnchor,
  }: RegisterSystemRoutesDeps,
): void {
  let localNodeSupervisor: LocalNodeSupervisorSnapshot = createLocalNodeSupervisorSnapshot();
  let neighborCache: P2PNeighborCacheState = createP2PNeighborCacheState();
  let deviceLocalDataDeletion: DeviceLocalDataDeletion = {
    deletedAt: null,
    clearedDataClasses: [],
    retainedServerHeldRequestUrl: '/api/p2p/data-ownership/request-server-data',
  };
  const dataOwnershipRequests: DataOwnershipRequest[] = [];
  const transportDiagnostics: TransportDiagnosticEvent[] = [];
  const relayByConversation = new Map<string, DirectP2PMessageEnvelope[]>();
  const signalingByConversation = new Map<string, SignalingRelayFrame[]>();
  const presenceByUserId = new Map<string, PresenceRecord>();
  const nearbyV3Hub = new NearbyV3Hub(hubNearbyV3Config(), Date.now(), (placeId) => onPlaceActive?.(placeId));
  const nearbyKnockMailbox = new NearbyKnockMailbox();
  let nearbyAttestor: NearbyAttestor | null = null;
  const getNearbyAttestor = () => (nearbyAttestor ??= new NearbyAttestor());
  const peerAckInbox = new Map<string, PeerAckMessage[]>();
  const peerAckNonces = new BoundedNonceCache(10_000, SIGNED_FRAME_NONCE_LIFETIME_MS);
  const relayNonces = new BoundedNonceCache(10_000, SIGNED_FRAME_NONCE_LIFETIME_MS);
  const signalingNonces = new BoundedNonceCache(10_000, SIGNED_FRAME_NONCE_LIFETIME_MS);
  // P2P-V: shared abuse-defense context for all relay POST routes.
  // When no explicit config is injected, allow env overrides so parallel E2E runs
  // (many browsers × ICE/signaling POSTs per minute sharing one per-peer budget)
  // can raise the per-peer rate cap without touching production defaults.
  const envRateLimitMaxEvents = Number(process.env.P2P_RATE_LIMIT_MAX_EVENTS);
  const envRateLimitWindowMs = Number(process.env.P2P_RATE_LIMIT_WINDOW_MS);
  const abuseCtx = new P2PAbuseDefenseContext(
    abuseDefenseConfig ?? {
      ...(Number.isFinite(envRateLimitMaxEvents) && envRateLimitMaxEvents > 0
        ? { rateLimitMaxEvents: Math.floor(envRateLimitMaxEvents) }
        : {}),
      ...(Number.isFinite(envRateLimitWindowMs) && envRateLimitWindowMs > 0
        ? { rateLimitWindowMs: Math.floor(envRateLimitWindowMs) }
        : {}),
    },
  );
  // Real production wiring always injects a durable techSupportStore (index.ts); this fallback
  // only exists so test callers that don't care about real persistence don't have to provide one.
  const fallbackMessages = techSupportStore ? null : new TechSupportMessageStore();
  const appendSupportMessage = (message: TechSupportStoredMessage): Promise<void> | void =>
    techSupportStore ? techSupportStore.appendMessage(message) : fallbackMessages!.append(message);
  const listSupportMessages = (conversationId: string): Promise<TechSupportStoredMessage[]> | TechSupportStoredMessage[] =>
    techSupportStore ? techSupportStore.listMessages(conversationId) : fallbackMessages!.list(conversationId);

  // Delegate grants and the recovery anchor need the SAME durable escape hatch messages/mailbox
  // already use (see techsupport-durable-store.ts's class doc): the main gunService's graph is
  // permanently radisk:false, which silently drops the multi-level chained writes these routes
  // make (confirmed live 2026-09-22 — a published delegate grant never became readable). Prefer
  // techSupportStore; fall back to gunService only for test callers that construct routes
  // without a durable store at all.
  const putSupportPath = (path: string[], data: unknown): Promise<void> | void | undefined =>
    techSupportStore ? techSupportStore.putPath(path, data) : gunService?.putPath(path, data);
  const getSupportPath = (path: string[]): Promise<unknown> | undefined =>
    techSupportStore ? techSupportStore.getPath(path) : gunService?.getPath(path);
  const getSupportSet = (rootKey: string): Promise<unknown[]> | undefined =>
    techSupportStore ? techSupportStore.getSet(rootKey) : gunService?.getSet(rootKey);
  const hasSupportStorage = !!(techSupportStore || gunService);

  // docs/TODO.md OPEN-32: see the GET /api/support/delegate-grants handler below for why this
  // exists. Single long-running process, in-memory is the right shape (matches the actual
  // deployment this bug was observed on — no clustering/multiple workers).
  let lastNonEmptyDelegateRoster:
    | { grants: Map<string, TechSupportDelegateGrant>; revocations: Map<string, TechSupportDelegateGrant>; at: string }
    | null = null;

  const prunePresence = (now = new Date()): void => {
    prunePresenceRecords(presenceByUserId, now);
    for (const [toPub, inbox] of peerAckInbox) {
      const fresh = inbox.filter((ack) => new Date(ack.expiresAt).getTime() > now.getTime());
      if (fresh.length === 0) peerAckInbox.delete(toPub);
      else peerAckInbox.set(toPub, fresh);
    }
  };

  const pruneConversationRelay = (now = new Date()): void => {
    for (const [conversationId, envelopes] of relayByConversation) {
      const fresh = envelopes.filter((envelope) => new Date(envelope.expiresAt).getTime() > now.getTime());
      if (fresh.length === 0) relayByConversation.delete(conversationId);
      else relayByConversation.set(conversationId, fresh);
    }
  };

  const pruneSignalingRelay = (now = new Date()): void => {
    for (const [conversationId, frames] of signalingByConversation) {
      const fresh = frames.filter((frame) => {
        const expiresAt = new Date(String(frame.expiresAt || '')).getTime();
        return Number.isFinite(expiresAt) && expiresAt > now.getTime();
      });
      if (fresh.length === 0) signalingByConversation.delete(conversationId);
      else signalingByConversation.set(conversationId, fresh);
    }
  };

  // Health check
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Location privacy validation endpoint
  app.post('/api/validate-privacy', (_req, res) => {
    try {
      // This would validate that no high-precision location data is being sent
      res.json({ valid: true });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // Relay hub APIs (production + dev) — presence, TechSupport store, P2P signaling
  app.post('/api/presence/register', async (req, res) => {
    try {
      prunePresence();
      const body = req.body || {};
      let record: PresenceRecord;
      if (body.version === 2) {
        const verified = await verifySignedRoomPresenceRecord(body);
        if (!verified.ok) {
          res.status(400).json({ error: verified.reason });
          return;
        }
        record = verified.record;
      } else {
        if (process.env.NODE_ENV === 'production') {
          res.status(400).json({ error: 'signed active-room presence is required' });
          return;
        }
        record = createPresenceRecord({
          userId: String(body.userId || ''),
          pub: String(body.pub || ''),
          ...(body.epub ? { epub: String(body.epub) } : {}),
          ...(body.encryptedLocation ? { encryptedLocation: String(body.encryptedLocation) } : {}),
          ...(Array.isArray(body.capabilities)
            ? { capabilities: body.capabilities.map(String) }
            : {}),
        });
      }
      presenceByUserId.set(record.userId, record);
      res.json({ stored: true, record });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.get('/api/presence/nearby', (req, res) => {
    prunePresence();
    const requestedLimit = req.query.limit ? Number(req.query.limit) : 50;
    const limit = Math.max(1, Math.min(
      CONFIG.CHATROOM_MAX_CAPACITY,
      Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 50,
    ));
    const nearbyOpts: { excludeUserId?: string; limit?: number; roomScope?: ActiveRoomScope } = { limit };
    if (req.query.excludeUserId) nearbyOpts.excludeUserId = String(req.query.excludeUserId);
    const roomScope = roomScopeFromPresenceQuery(req.query);
    if (roomScope) nearbyOpts.roomScope = roomScope;
    else if (process.env.NODE_ENV === 'production') {
      res.status(400).json({ error: 'active room scope is required' });
      return;
    }
    const peers = listNearbyPresence(presenceByUserId, nearbyOpts);
    res.json({ peers, count: peers.length });
  });

  // Forward to the hub when this node is a relay (phones), else answer locally.
  const relayToHub = async (res: express.Response, path: string, method: 'GET' | 'POST', body?: unknown, timeoutMs?: number): Promise<boolean> => {
    if (!hubRelayClient?.forwardHubApi) return false;
    try {
      const relayed = await hubRelayClient.forwardHubApi(path, method, body, timeoutMs);
      res.status(relayed.status).json(relayed.body);
    } catch (error) {
      res.status(503).json({ error: (error as Error).message });
    }
    return true;
  };

  // Nearby v3 (docs/design/nearby-and-place-chatrooms.md §3.7): cards, introductions, statistics.
  registerNearbyV3Routes(app, { hub: nearbyV3Hub, knocks: nearbyKnockMailbox, attestor: getNearbyAttestor, relay: relayToHub });

  // Room list: every room with ≥ 1 person, nearest first (or busiest / most room), paged.
  app.get('/api/active-rooms', async (req, res) => {
    const query = req.query as Record<string, unknown>;
    const passthrough = new URLSearchParams(Object.entries(query)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    // A Place row needs its creator's current credit checked at the hub. The embedded
    // node's generic 2.5 s relay budget expires before that read under phone-path load.
    if (await relayToHub(res, `/api/active-rooms?${passthrough}`, 'GET', undefined, 15_000)) return;
    if (!activeRoomSource) {
      res.json({ totalOnline: 0, totalRooms: 0, rooms: [], hasMore: false });
      return;
    }
    const latitude = Number(query.lat);
    const longitude = Number(query.lng);
    const origin = Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
      ? { latitude, longitude }
      : undefined;
    const rooms = nearbyV3Hub.placeCounts().map(({ placeId, count }) => ({ roomId: placeId, memberCount: count }));
    const places = new Map<string, {
      name: string;
      latitude?: number;
      longitude?: number;
      discoverable?: boolean;
    }>();
    await Promise.all(rooms.filter((room) => isPlaceRoomId(room.roomId)).map(async (room) => {
      const place = await activeRoomSource.placeOf(room.roomId).catch(() => undefined);
      if (place) places.set(room.roomId, place);
    }));
    // A live card proves current activity, but it does not override the creator-credit lifecycle
    // rule. People inside a hidden Place still contribute to the global online total; the room is
    // simply absent from discovery until its creator qualifies again.
    const roomsWithLifecycle = rooms.map((room) => ({
      ...room,
      // Missing metadata/credit is fail-closed: an occupied but unverifiable Place must not leak
      // back into discovery merely because its metadata lookup failed.
      discoverable: places.get(room.roomId)?.discoverable === true,
    }));
    const currentRoomId = typeof query.current === 'string' ? query.current : undefined;
    res.json(summarizeActiveRooms({
      rooms: roomsWithLifecycle,
      totalOnline: nearbyV3Hub.online(),
      placeOf: (roomId) => places.get(roomId),
      ...(origin ? { origin } : {}),
      ...(currentRoomId ? { currentRoomId } : {}),
      offset: Number(query.offset) || 0,
      ...(Number(query.limit) > 0 ? { limit: Number(query.limit) } : {}),
      ...(isActiveRoomSort(query.sort) ? { sort: query.sort } : {}),
    }));
  });

  app.post('/api/presence/ack', async (req, res) => {
    try {
      prunePresence();
      const body = req.body || {};
      const ackPeerId = String(body.fromPeerId || body.peerId || '');
      const ackPub = String(body.fromPub || '');
      const ackAbuseCheck = abuseCtx.checkInbound(ackPeerId || ackPub, ackPub);
      if (!ackAbuseCheck.allowed) {
        res.status(429).json({ error: ackAbuseCheck.reason });
        return;
      }
      const ack = createPeerAckMessage({
        fromUserId: String(body.fromUserId || ''),
        fromPub: String(body.fromPub || ''),
        toUserId: String(body.toUserId || ''),
        toPub: String(body.toPub || ''),
        fromPeerId: String(body.fromPeerId || body.peerId || ''),
        timestamp: String(body.timestamp || ''),
        payloadHash: String(body.payloadHash || ''),
        ...(body.nonce ? { nonce: String(body.nonce) } : {}),
        ...(body.signature ? { signature: String(body.signature) } : {}),
      });
      const validation = await verifySignedPeerAckMessage(ack, ack.toPub, new Date(), peerAckNonces);
      if (!validation.ok) {
        res.status(400).json({ error: validation.reason });
        return;
      }
      const inbox = peerAckInbox.get(ack.toPub) || [];
      peerAckInbox.set(ack.toPub, [...inbox, ack]);
      res.json(ack);
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.get('/api/presence/ack', (req, res) => {
    prunePresence();
    const toPub = String(req.query.toPub || '');
    const inbox = (peerAckInbox.get(toPub) || []).filter(
      (ack) => !req.query.fromPub || ack.fromPub === String(req.query.fromPub),
    );
    res.json({ acknowledgements: inbox });
  });

  app.get('/api/support/messages/:conversationId', async (req, res) => {
    const conversationId = String(req.params.conversationId || '');
    let messages = await listSupportMessages(conversationId);
    if (hubRelayClient) {
      try {
        const remoteMessages = await hubRelayClient.listSupportMessages(conversationId);
        const byId = new Map<string, TechSupportStoredMessage>();
        for (const message of [...messages, ...remoteMessages]) {
          if (!message.id) continue;
          byId.set(message.id, message);
        }
        messages = Array.from(byId.values()).sort(
          (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
        );
      } catch {
        // Embedded nodes remain usable offline; local support messages still return.
      }
    }
    res.json({ conversationId, messages });
  });

  app.post('/api/support/messages/:conversationId', async (req, res) => {
    try {
      const conversationId = String(req.params.conversationId || '');
      if (!conversationId.startsWith('conv_support_')) {
        res.status(400).json({ error: 'Not a TechSupport conversation id' });
        return;
      }
      const body = req.body || {};
      const message = {
        id: String(body.id || `support_${Date.now()}`),
        conversationId,
        senderId: String(body.senderId || ''),
        text: String(body.text || ''),
        timestamp: String(body.timestamp || new Date().toISOString()),
        channel: String(body.channel || 'public'),
        ...(body.isFromChatbot ? { isFromChatbot: true } : {}),
      };
      if (!message.senderId || !message.text) {
        res.status(400).json({ error: 'senderId and text are required' });
        return;
      }
      await appendSupportMessage(message);
      if (hubRelayClient) {
        await hubOutbox?.offer(`support/${conversationId}/${message.id}`, 'postSupportMessage', conversationId, message);
      }
      if (gunService) {
        void gunService.putPath(
          ['conversations', conversationId, 'messages', message.id],
          {
            id: message.id,
            senderId: message.senderId,
            text: message.text,
            timestamp: message.timestamp,
            channel: message.channel,
            transport: 'star-gun',
            supportMessage: true,
          },
          { supportChannel: true },
        );
      }
      res.json({ stored: true, message });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // docs/TODO.md K7 follow-on — found via a real-hardware test (09-android-techsupport-
  // delegate-answers): an embedded node dials the hub "for discovery only" (embedded-node.ts's
  // own doc comment), so a candidate's signed delegate request, a delegate's published FAQ
  // bundle, and the delegate roster itself never reach/leave a native device without an explicit
  // relay, exactly like the support-messages routes above already had to be for the same reason
  // (commit 3c36b345). Server-side validation is deliberately shallow — real trust decisions
  // (signature, expiry, revocation, secretHash-matches-invite) are made client-side by the
  // already-existing `verifyDelegateRequest`/`verifyValidDelegateGrant`/`verifyFaqBundle`; this
  // layer only has to move already-signed bytes, the same division of labor `postSupportMessage`
  // uses.
  app.post('/api/support/delegate-requests', async (req, res) => {
    try {
      const request = req.body || {};
      if (!request.requestId || !request.candidatePub || !request.signature) {
        res.status(400).json({ error: 'requestId, candidatePub and signature are required' });
        return;
      }
      // Same radisk:false chained-write bug the delegate-grants/recovery routes were fixed for
      // 2026-09-22/23 (see their own comments above) — a plain gunService.putPath here would
      // silently vanish on production's main (ephemeral) graph too. Prefer the durable store,
      // matching every other support-channel write in this file.
      if (hasSupportStorage) await putSupportPath(delegateRequestPath(String(request.requestId)), request);
      await hubOutbox?.send(`delegate-request/${request.requestId}`, 'postDelegateRequest', request);
      res.json({ stored: true });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // A local CLI signer (e.g. `techsupport:delegate invite`) has no live Gun subscription to
  // discover a candidate's resulting request the way the master's browser panel does — it's a
  // short-lived, stateless process. This is that discovery path: poll for one specific,
  // already-known requestId (the CLI generated it locally before ever contacting the relay).
  app.get('/api/support/delegate-requests/:requestId', async (req, res) => {
    if (!hasSupportStorage && !hubRelayClient?.getDelegateRequest) {
      res.status(503).json({ error: 'Delegate request storage is unavailable' });
      return;
    }
    let raw = hasSupportStorage ? await getSupportPath(delegateRequestPath(req.params.requestId)) : null;
    // A helper who may invite waits for the answer on their phone, whose own store never gets it.
    if (!raw && hubRelayClient?.getDelegateRequest) {
      raw = await hubRelayClient.getDelegateRequest(req.params.requestId).catch(() => null);
    }
    if (!raw) {
      res.status(404).json({ error: 'No request found for that id' });
      return;
    }
    res.json(raw);
  });

  // Targeted (remote) delegate invites — the redundant alternative to the master's code/QR: the
  // master addresses an invite to one known user's pub and the candidate discovers it here, from
  // anywhere, without any out-of-band code exchange. Unlike the shallow delegate-request relay,
  // this route verifies the master signature + trusted anchor before storing, so the one-slot
  // per-user inbox can't be overwritten by arbitrary writers.
  app.post('/api/support/delegate-invites', async (req, res) => {
    try {
      const invite = await verifyTargetedDelegateInvite(req.body);
      if (!invite || !(await isTrustedInviter(invite, currentDelegateGrant, null))) {
        res.status(400).json({ error: 'A targeted delegate invite from TechSupport, or a helper who may invite, is required' });
        return;
      }
      if (hasSupportStorage) await putSupportPath(targetedDelegateInvitePath(invite.targetPub), invite);
      await hubOutbox?.send(`delegate-invite/${invite.targetPub}`, 'postTargetedDelegateInvite', invite);
      res.json({ stored: true, targetPub: invite.targetPub });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.get('/api/support/delegate-invites/:targetPub', async (req, res) => {
    const targetPub = req.params.targetPub;
    let invite = hasSupportStorage
      ? await verifyTargetedDelegateInvite(await getSupportPath(targetedDelegateInvitePath(targetPub)))
      : null;
    if (!invite && hubRelayClient?.getTargetedDelegateInvite) {
      invite = await verifyTargetedDelegateInvite(
        await hubRelayClient.getTargetedDelegateInvite(targetPub).catch(() => null),
      );
    }
    if (!invite || invite.targetPub !== targetPub) {
      // Every ordinary user polls this; having no invite is the normal answer, not an error.
      res.status(204).end();
      return;
    }
    res.json(invite);
  });

  app.get('/api/support/delegate-grants', async (_req, res) => {
    const candidates: unknown[] = [];
    if (hasSupportStorage) {
      const [grants, revocations] = await Promise.all([
        getSupportSet(DELEGATE_GRANTS_ROOT),
        getSupportSet(DELEGATE_REVOCATIONS_ROOT),
      ]);
      candidates.push(...(grants ?? []), ...(revocations ?? []));
    }
    if (hubRelayClient) {
      try {
        const remote = await hubRelayClient.listDelegateGrants();
        candidates.push(...remote);
      } catch {
        // Embedded nodes remain usable offline; local/already-cached grants still return.
      }
    }
    const byPub = new Map<string, TechSupportDelegateGrant>();
    const revocations = new Map<string, TechSupportDelegateGrant>();
    for (const raw of candidates) {
      const grant = await verifyTechSupportDelegateGrant(raw);
      if (!grant) continue;
      if (grant.revokedAt) {
        revocations.set(`${grant.delegatePub}|${grant.issuedAt}|${grant.revokedAt}`, grant);
      }
      const current = byPub.get(grant.delegatePub);
      if (!current || !isDelegateGrantRollback(current, grant)) byPub.set(grant.delegatePub, grant);
    }

    // docs/TODO.md OPEN-32 (found 2026-09-25): production once returned {"grants":[],
    // "revocations":[]} from a long-running (many-hours-uptime) process, three polls in a row,
    // while a copy of the exact same on-disk store read back all 5 real records fine elsewhere —
    // root cause not pinned down (suspected Gun chain-reference/radisk-cache staleness on a node
    // that's only ever been read from, never written to, since boot), but the actual USER-FACING
    // impact (no delegate could verify its own grant, no asker could verify a delegate-signed
    // answer) is fixable without understanding that root cause: never let a transient empty read
    // regress an already-established, non-empty roster. Only kicks in for the exact observed
    // shape (a completely empty read where the cache isn't) — a read that legitimately finds SOME
    // data (including a real revocation) is trusted as-is and updates the cache normally, so a
    // genuine revocation is never masked by this fallback.
    if (byPub.size === 0 && revocations.size === 0 && lastNonEmptyDelegateRoster) {
      logger.warn(
        { cachedAt: lastNonEmptyDelegateRoster.at },
        '[OPEN-32] /api/support/delegate-grants read back completely empty — serving the last known non-empty roster instead of regressing every client to "grant missing"',
      );
      // Lets the durable root-cause watcher (scripts/monitor-delegate-roster.sh) see the glitch
      // even though clients keep getting the cached roster.
      res.setHeader('X-IinPublic-Roster-Source', 'cache');
      res.json({
        grants: Array.from(lastNonEmptyDelegateRoster.grants.values()),
        revocations: Array.from(lastNonEmptyDelegateRoster.revocations.values()),
      });
      return;
    }
    if (byPub.size > 0 || revocations.size > 0) {
      lastNonEmptyDelegateRoster = { grants: byPub, revocations, at: new Date().toISOString() };
    }
    res.setHeader('X-IinPublic-Roster-Source', 'fresh');
    res.json({
      grants: Array.from(byPub.values()),
      revocations: Array.from(revocations.values()),
    });
  });

  /** The newest verified record of one helper, from every place this server can read. */
  const currentDelegateGrant = async (delegatePub: string): Promise<TechSupportDelegateGrant | null> => {
    const candidates: unknown[] = [];
    if (hasSupportStorage) {
      candidates.push(
        await getSupportPath([DELEGATE_GRANTS_ROOT, delegatePub]),
        ...((await getSupportSet(DELEGATE_REVOCATIONS_ROOT)) ?? []),
      );
    } else if (hubRelayClient) {
      candidates.push(...(await hubRelayClient.listDelegateGrants()));
    }
    // OPEN-32: the same transient empty read that once emptied the GET roster could make an
    // existing grant look absent here and let an older grant overwrite it. The last verified
    // roster can only ADD rollback protection (a cached grant never authorizes a write), so it
    // always takes part in this check.
    if (lastNonEmptyDelegateRoster) {
      const cached = lastNonEmptyDelegateRoster.grants.get(delegatePub);
      if (cached) candidates.push(cached);
      for (const revocation of lastNonEmptyDelegateRoster.revocations.values()) {
        if (revocation.delegatePub === delegatePub) candidates.push(revocation);
      }
    }
    let current: TechSupportDelegateGrant | null = null;
    for (const raw of candidates) {
      const candidate = await verifyTechSupportDelegateGrant(raw);
      if (!candidate || candidate.delegatePub !== delegatePub) continue;
      if (!current || !isDelegateGrantRollback(current, candidate)) current = candidate;
    }
    return current;
  };

  // OPEN-27 local-root boundary: the operator CLI signs on its own machine and submits only this
  // public credential. The relay has no root key and accepts no unsigned administrative command.
  app.post('/api/support/delegate-grants', async (req, res) => {
    try {
      const grant = await verifyTechSupportDelegateGrant(req.body);
      if (!grant) {
        res.status(400).json({ error: 'A valid root-signed TechSupport delegate grant is required' });
        return;
      }
      if (!hasSupportStorage && !hubRelayClient?.postDelegateGrant) {
        res.status(503).json({ error: 'Delegate grant storage is unavailable' });
        return;
      }
      const current = await currentDelegateGrant(grant.delegatePub);
      // A helper who may invite appoints others only while their own grant, as this hub knows it, says so.
      if (grant.viaJson && !grant.revokedAt && !isDelegateGrantInForce(grant, await currentDelegateGrant(grant.masterPub))) {
        res.status(403).json({ error: 'The person who issued this grant may not invite helpers' });
        return;
      }
      if (current && isDelegateGrantRollback(current, grant)) {
        res.status(409).json({ error: 'Refusing to replace a newer or revoked delegate grant' });
        return;
      }
      if (hasSupportStorage) {
        await putSupportPath([DELEGATE_GRANTS_ROOT, grant.delegatePub], grant);
        if (grant.revokedAt) await putSupportPath(delegateRevocationPath(grant), grant);
      }
      if (hubRelayClient?.postDelegateGrant) {
        await hubRelayClient.postDelegateGrant(grant);
      }
      // Keep the OPEN-32 cache current, so a later empty read never serves a grant this write
      // superseded (e.g. hides a revocation that was just stored).
      if (lastNonEmptyDelegateRoster) {
        lastNonEmptyDelegateRoster.grants.set(grant.delegatePub, grant);
        if (grant.revokedAt) {
          lastNonEmptyDelegateRoster.revocations.set(`${grant.delegatePub}|${grant.issuedAt}|${grant.revokedAt}`, grant);
        }
      } else {
        lastNonEmptyDelegateRoster = {
          grants: new Map([[grant.delegatePub, grant]]),
          revocations: grant.revokedAt
            ? new Map([[`${grant.delegatePub}|${grant.issuedAt}|${grant.revokedAt}`, grant]])
            : new Map(),
          at: new Date().toISOString(),
        };
      }
      res.json({ stored: true, delegatePub: grant.delegatePub, revoked: !!grant.revokedAt });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // OPEN-29: mirrors the delegate-grants GET route exactly — current mutable slot + append-only
  // history, reconciled monotonically. Read-only; no root or recovery key required.
  app.get('/api/support/recovery', async (_req, res) => {
    const candidates: unknown[] = [];
    if (hasSupportStorage) {
      const [current, history] = await Promise.all([
        getSupportPath(recoveryAnchorPath()),
        getSupportSet(RECOVERY_ANCHOR_HISTORY_ROOT),
      ]);
      if (current) candidates.push(recoveryAnchorFromDurableWire(current));
      candidates.push(...(history ?? []).map(recoveryAnchorFromDurableWire));
    }
    if (hubRelayClient?.listRecoveryAnchors) {
      try {
        candidates.push(...(await hubRelayClient.listRecoveryAnchors()));
      } catch {
        // Embedded nodes remain usable offline; local/already-cached records still return.
      }
    }
    let current: RecoveryAnchorRecord | null = null;
    const history: RecoveryAnchorRecord[] = [];
    for (const raw of candidates) {
      const record = await verifyTechSupportRecoveryAnchor(raw);
      if (!record) continue;
      history.push(record);
      if (!current || !isRecoveryAnchorRollback(current, record)) current = record;
    }
    res.json({ current, history });
  });

  // OPEN-29 local-root boundary, same shape as delegate-grants POST: the offline recovery tool
  // signs on its own machine (genuinely separate custody from the DM vault) and submits only
  // this public record. The relay never holds a recovery key and accepts no unsigned record.
  app.post('/api/support/recovery', async (req, res) => {
    try {
      const record = await verifyTechSupportRecoveryAnchor(req.body);
      if (!record) {
        res.status(400).json({ error: 'A valid recovery-signed anchor record is required' });
        return;
      }
      if (!hasSupportStorage && !hubRelayClient?.postRecoveryAnchor) {
        res.status(503).json({ error: 'Recovery anchor storage is unavailable' });
        return;
      }
      const currentCandidates: unknown[] = [];
      if (hasSupportStorage) {
        currentCandidates.push(
          recoveryAnchorFromDurableWire(await getSupportPath(recoveryAnchorPath())),
          ...((await getSupportSet(RECOVERY_ANCHOR_HISTORY_ROOT)) ?? []).map(recoveryAnchorFromDurableWire),
        );
      } else if (hubRelayClient?.listRecoveryAnchors) {
        currentCandidates.push(...(await hubRelayClient.listRecoveryAnchors()));
      }
      let current: RecoveryAnchorRecord | null = null;
      for (const raw of currentCandidates) {
        const candidate = await verifyTechSupportRecoveryAnchor(raw);
        if (!candidate) continue;
        if (!current || !isRecoveryAnchorRollback(current, candidate)) current = candidate;
      }
      if (current && isRecoveryAnchorRollback(current, record)) {
        res.status(409).json({ error: 'Refusing to replace a newer recovery anchor record' });
        return;
      }
      if (hasSupportStorage) {
        const wireRecord = recoveryAnchorToDurableWire(record);
        await putSupportPath(recoveryAnchorPath(), wireRecord);
        await putSupportPath(recoveryAnchorHistoryPath(record), wireRecord);
      }
      if (hubRelayClient?.postRecoveryAnchor) {
        await hubRelayClient.postRecoveryAnchor(record);
      }
      res.json({ stored: true, recoveryPub: record.recoveryPub, issuedAt: record.issuedAt });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // docs/TODO.md OPEN-31: per-entry FAQ records. Each answered question is its own signed record at
  // `techsupport-faq-entries/<questionKey>` in the DURABLE support store (same radisk:false
  // reasoning as the grant/recovery routes above). The relay verifies author trust itself before
  // storing — unlike the legacy bundle route it never accepts an arbitrary self-declared
  // `authorPub`, since these records are keyed by an attacker-choosable hash and would otherwise be
  // an unbounded write surface.
  const faqEntryVerifyOptions = async (): Promise<{
    fetchGrant: (delegatePub: string) => Promise<unknown>;
    recovery: RecoveryAnchorRecord | null;
  }> => {
    let remoteGrants: Promise<unknown[]> | null = null;
    const fetchGrant = async (delegatePub: string): Promise<unknown> => {
      const local = hasSupportStorage ? await getSupportPath([DELEGATE_GRANTS_ROOT, delegatePub]) : null;
      if (local) return local;
      // A grant a browser master approved through the in-app Delegates panel is a plain Gun write
      // to the relay's main graph (only the operator CLI posts to the durable store). The grant is
      // itself root-signed and re-verified by `verifyFaqEntry`, so the source needs no trust.
      const viaGraph = gunService ? await gunService.getPath([DELEGATE_GRANTS_ROOT, delegatePub]).catch(() => null) : null;
      if (viaGraph) return viaGraph;
      if (!hubRelayClient) return null;
      remoteGrants ??= hubRelayClient.listDelegateGrants().catch(() => []);
      const list = await remoteGrants;
      return (
        list.find((g) => (g as { delegatePub?: string } | null)?.delegatePub === delegatePub && !(g as { revokedAt?: unknown }).revokedAt) ??
        null
      );
    };
    let recovery: RecoveryAnchorRecord | null = null;
    if (hasSupportStorage) {
      const raws = [
        recoveryAnchorFromDurableWire(await getSupportPath(recoveryAnchorPath())),
        ...((await getSupportSet(RECOVERY_ANCHOR_HISTORY_ROOT)) ?? []).map(recoveryAnchorFromDurableWire),
      ];
      for (const raw of raws) {
        const candidate = raw ? await verifyTechSupportRecoveryAnchor(raw) : null;
        if (!candidate) continue;
        if (!recovery || !isRecoveryAnchorRollback(recovery, candidate)) recovery = candidate;
      }
    }
    return { fetchGrant, recovery };
  };

  app.get('/api/support/faq-entries/:questionKey', async (req, res) => {
    const questionKey = String(req.params.questionKey || '');
    const candidates: unknown[] = [];
    if (hasSupportStorage) candidates.push(await getSupportPath(faqEntryRecordPath(questionKey)));
    if (hubRelayClient?.getFaqEntry) {
      candidates.push(await hubRelayClient.getFaqEntry(questionKey).catch(() => null));
    }
    const present = candidates.filter(Boolean);
    let best: SignedFaqEntry | null = null;
    if (present.length > 0) {
      const options = await faqEntryVerifyOptions();
      for (const raw of present) {
        const candidate = await verifyFaqEntry(raw, options);
        if (!candidate || candidate.questionKey !== questionKey) continue;
        if (!best || !isFaqEntryRollback(best, candidate)) best = candidate;
      }
    }
    res.json({ entry: best });
  });

  // Master audit view ("Delegate activity") and any admin listing: newest first, hard-capped so a
  // large FAQ can never turn this into an unbounded download.
  app.get('/api/support/faq-entries', async (req, res) => {
    const requested = Number.parseInt(String(req.query.limit ?? ''), 10);
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 500) : 100;
    const raws: unknown[] = hasSupportStorage ? (await getSupportSet(FAQ_ENTRIES_ROOT)) ?? [] : [];
    if (hubRelayClient?.listFaqEntries) {
      raws.push(...(await hubRelayClient.listFaqEntries(limit).catch(() => [])));
    }
    const options = await faqEntryVerifyOptions();
    const byKey = new Map<string, SignedFaqEntry>();
    for (const raw of raws) {
      const entry = await verifyFaqEntry(raw, options);
      if (!entry) continue;
      const existing = byKey.get(entry.questionKey);
      if (!existing || !isFaqEntryRollback(existing, entry)) byKey.set(entry.questionKey, entry);
    }
    const entries = Array.from(byKey.values())
      .sort((a, b) => Date.parse(b.answeredAt) - Date.parse(a.answeredAt))
      .slice(0, limit);
    res.json({ entries });
  });

  app.post('/api/support/faq-entries', async (req, res) => {
    try {
      const options = await faqEntryVerifyOptions();
      const entry = await verifyFaqEntry(req.body, options);
      if (!entry) {
        res.status(400).json({ error: 'A valid, trusted-author signed FAQ entry is required' });
        return;
      }
      if (!hasSupportStorage && !hubRelayClient?.postFaqEntry) {
        res.status(503).json({ error: 'FAQ entry storage is unavailable' });
        return;
      }
      if (hasSupportStorage) {
        const rawCurrent = await getSupportPath(faqEntryRecordPath(entry.questionKey));
        const current = rawCurrent ? await verifyFaqEntry(rawCurrent, options) : null;
        if (current && isFaqEntryRollback(current, entry)) {
          res.status(409).json({ error: 'Refusing to replace a newer FAQ answer with an older one' });
          return;
        }
        await putSupportPath(faqEntryRecordPath(entry.questionKey), entry);
      }
      await hubOutbox?.send(`faq/${entry.questionKey}`, 'postFaqEntry', entry);
      res.json({ stored: true, questionKey: entry.questionKey });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  // Legacy whole-bundle routes, kept read-compatible for clients older than OPEN-31 (an already
  // installed APK still fetches this) and now backed by the durable store like everything else on
  // this channel. New clients neither read nor write the bundle.
  app.get('/api/support/faq-bundle', async (_req, res) => {
    let bundle = hasSupportStorage ? await getSupportPath(['techsupport-faq', 'bundle']) : null;
    // A bundle published before this route moved to the durable store lives in the main graph.
    if (!bundle && gunService) bundle = await gunService.getPath(['techsupport-faq', 'bundle']);
    if (!bundle && hubRelayClient) {
      bundle = await hubRelayClient.getFaqBundle().catch(() => null);
    }
    res.json({ bundle: bundle ?? null });
  });

  app.post('/api/support/faq-bundle', async (req, res) => {
    try {
      const bundle = req.body || {};
      if (!bundle.signature || !bundle.authorPub) {
        res.status(400).json({ error: 'signature and authorPub are required' });
        return;
      }
      if (hasSupportStorage) await putSupportPath(['techsupport-faq', 'bundle'], bundle);
      await hubOutbox?.offer('faq-bundle', 'postFaqBundle', bundle);
      res.json({ stored: true });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.get('/api/p2p/conversation-relay/:conversationId', (req, res) => {
    pruneConversationRelay();
    const conversationId = String(req.params.conversationId || '');
    const recipientPub = String(req.query.recipientPub || '');
    const envelopes = (relayByConversation.get(conversationId) || []).filter(
      (envelope) => !recipientPub || envelope.recipientPub === recipientPub,
    );
    res.json({ conversationId, envelopes });
  });

  app.get('/api/p2p/signaling-relay/:conversationId', async (req, res) => {
    pruneSignalingRelay();
    const conversationId = String(req.params.conversationId || '');
    const recipientPub = String(req.query.recipientPub || '');
    // What the asker has already is not sent again.
    const have = String(req.query.have || '');
    const known = new Set(have.split('.').filter(Boolean));
    let frames = (signalingByConversation.get(conversationId) || []).filter(
      (frame) => (!recipientPub || frame.recipientPub === recipientPub) && !known.has(signalingFrameTag(frame.nonce)),
    );
    if (hubRelayClient) {
      try {
        const remoteFrames = await hubRelayClient.listSignalingFrames(
          conversationId,
          recipientPub || undefined,
          have || undefined,
        );
        const byNonce = new Map<string, SignalingRelayFrame>();
        for (const frame of [...frames, ...remoteFrames]) {
          if (!frame.nonce || known.has(signalingFrameTag(frame.nonce))) continue;
          byNonce.set(frame.nonce, frame);
        }
        frames = Array.from(byNonce.values());
      } catch {
        // Embedded nodes remain usable offline; local relay frames still return.
      }
    }
    res.json({ conversationId, frames });
  });

  app.post('/api/p2p/signaling-relay/:conversationId', async (req, res) => {
    try {
      pruneSignalingRelay();
      const conversationId = String(req.params.conversationId || '');
      const body = req.body || {};
      const senderPub = String(body.senderPub || '');
      const recipientPub = String(body.recipientPub || '');
      const signalCiphertext = String(body.signalCiphertext || '');
      const kind = body.kind as SignalingRelayFrame['kind'];
      const relayPeerId = String(body.senderPeerId || body.peerId || '');
      const relayAbuseCheck = abuseCtx.checkInbound(relayPeerId || senderPub, senderPub);
      if (!relayAbuseCheck.allowed) {
        res.status(429).json({ error: relayAbuseCheck.reason });
        return;
      }
      const verification = await verifySignedP2PEnvelopeProof({
        proof: {
          peerId: relayPeerId,
          pub: senderPub,
          timestamp: String(body.timestamp || ''),
          nonce: String(body.nonce || ''),
          payloadHash: String(body.payloadHash || ''),
          signature: String(body.signature || ''),
        },
        payload: p2pSignalingSigningPayload({
          conversationId,
          kind: kind as Parameters<typeof p2pSignalingSigningPayload>[0]['kind'],
          senderPub,
          recipientPub,
          signalCiphertext,
        }),
        nonceCache: signalingNonces,
      });
      if (!verification.ok) {
        res.status(400).json({ error: verification.reason });
        return;
      }
      const now = new Date();
      const frame: SignalingRelayFrame = {
        conversationId,
        kind,
        senderPeerId: relayPeerId,
        senderPub,
        recipientPub,
        signalCiphertext,
        timestamp: String(body.timestamp || now.toISOString()),
        payloadHash: String(body.payloadHash || ''),
        signature: String(body.signature || ''),
        nonce: String(body.nonce || ''),
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + SIGNALING_TTL_SECONDS * 1000).toISOString(),
      };
      const current = signalingByConversation.get(conversationId) || [];
      const withoutDuplicate = current.filter((candidate) => candidate.nonce !== frame.nonce);
      signalingByConversation.set(conversationId, [...withoutDuplicate, frame]);
      if (hubRelayClient) {
        await hubRelayClient.postSignalingFrame(conversationId, frame).catch(() => undefined);
      }
      res.json({ stored: true });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });

  app.post('/api/p2p/conversation-relay/:conversationId', async (req, res) => {
    try {
      pruneConversationRelay();
      const conversationId = String(req.params.conversationId || '');
      const body = req.body || {};
      const messageId = String(body.messageId || '');
      const senderPub = String(body.senderPub || '');
      const recipientPub = body.recipientPub ? String(body.recipientPub) : undefined;
      const bodyCiphertext = String(body.bodyCiphertext || '');
      const relayPeerId = String(body.peerId || '');
      const relayAbuseCheck = abuseCtx.checkInbound(relayPeerId || senderPub, senderPub);
      if (!relayAbuseCheck.allowed) {
        res.status(429).json({ error: relayAbuseCheck.reason });
        return;
      }
      const verification = await verifySignedP2PEnvelopeProof({
        proof: {
          peerId: String(body.peerId || ''),
          pub: senderPub,
          timestamp: String(body.timestamp || ''),
          nonce: String(body.nonce || ''),
          payloadHash: String(body.payloadHash || ''),
          signature: String(body.signature || ''),
        },
        payload: p2pRelaySigningPayload({ conversationId, messageId, senderPub, ...(recipientPub ? { recipientPub } : {}), bodyCiphertext }),
        nonceCache: relayNonces,
      });
      if (!verification.ok) {
        res.status(400).json({ error: verification.reason });
        return;
      }
      const envelope = createDirectP2PMessageEnvelope({
        conversationId,
        messageId,
        peerId: String(body.peerId || ''),
        senderPub,
        ...(recipientPub ? { recipientPub } : {}),
        bodyCiphertext,
        timestamp: String(body.timestamp || ''),
        payloadHash: String(body.payloadHash || ''),
        signature: String(body.signature || ''),
        nonce: String(body.nonce || ''),
        expiresAt: String(body.expiresAt || new Date(Date.now() + 120_000).toISOString()),
      });
      const current = relayByConversation.get(conversationId) || [];
      relayByConversation.set(conversationId, [...current, envelope]);
      res.json({ stored: true, envelope });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  });



  // Test-only endpoints (non-production only)
  if (nodeEnv !== 'production') {
    // OPEN-59: fixed, read-only core parity suite for the Android embedded Node runtime.
    // The native shell sets this explicit flag only for a debug APK launched by the E2E harness.
    // There is deliberately no arbitrary-code or arbitrary-module input. Require loopback as a
    // second boundary because this endpoint is meaningful only to the WebView/adb harness on the
    // same device, never to LAN or Internet peers.
    if (process.env.IINPUBLIC_E2E_PORTABLE_CORE === '1') {
      app.get('/api/test/portable-core', (req, res) => {
        const remoteAddress = String(req.socket.remoteAddress || '');
        const isLoopback = remoteAddress === '127.0.0.1'
          || remoteAddress === '::1'
          || remoteAddress === '::ffff:127.0.0.1';
        if (!isLoopback) {
          res.status(403).json({ error: 'Portable core tests are loopback-only' });
          return;
        }
        void (async () => {
          res.json({
            runtime: 'embedded-node',
            node: process.version,
            report: runPortableCoreContracts(),
            jest: await runPortableJestBundle(),
          });
        })().catch((error) => res.status(500).json({ error: (error as Error).message }));
      });
    }

    // OPEN-73: what this node does over a window (CPU profile, event-loop use, requests by route).
    // Loopback-only: meant for adb-forwarded profiling of a phone's embedded node.
    app.get('/api/debug/runtime-window', (req, res) => {
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        res.status(403).json({ error: 'runtime window is loopback-only' });
        return;
      }
      const seconds = Math.max(1, Math.min(120, Number(req.query.seconds) || 30));
      void captureRuntimeWindow(seconds, req.query.profile !== '0')
        .then((report) => res.json(report))
        .catch((error) => res.status(500).json({ error: (error as Error).message }));
    });

    // The node's last console lines (loopback-only): a phone node's stdout goes nowhere (OPEN-124).
    app.get('/api/debug/log-tail', (req, res) => {
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        res.status(403).json({ error: 'log tail is loopback-only' });
        return;
      }
      res.json({ lines: readLogTail(typeof req.query.filter === 'string' ? req.query.filter : undefined) });
    });

    // What is filling a phone's heap (loopback-only, for adb-forwarded use, like the route above).
    app.get('/api/debug/heap-growth', (req, res) => {
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        res.status(403).json({ error: 'heap growth is loopback-only' });
        return;
      }
      const seconds = Math.max(1, Math.min(120, Number(req.query.seconds) || 30));
      void captureHeapGrowth(seconds)
        .then((report) => res.json(report))
        .catch((error) => res.status(500).json({ error: (error as Error).message }));
    });

    // A full heap snapshot written to the data folder or system temp files (loopback-only): two of them, minutes
    // apart on an idle node, show by constructor what is kept (OPEN-125).
    app.get('/api/debug/heap-snapshot', async (req, res) => {
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        res.status(403).json({ error: 'heap snapshot is loopback-only' });
        return;
      }
      await collectGarbage().catch(() => false);
      const label = String(req.query.label || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const v8 = require('v8') as typeof import('v8');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const path = require('path') as typeof import('path');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const os = require('os') as typeof import('os');
      // On Android `os.tmpdir()` is `/tmp`, which does not exist: the phone node writes in its data
      // folder. A failed write is answered, never thrown (it took the whole node down, 2026-12-10).
      const dir = process.env.IINPUBLIC_DATA_DIR || os.tmpdir();
      try {
        const file = v8.writeHeapSnapshot(path.join(dir, `iinpublic-heap-${process.pid}-${label}.heapsnapshot`));
        res.json({ file, heapUsed: process.memoryUsage().heapUsed });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // What Gun keeps in memory, by record shape (loopback-only): Gun never forgets a record, so a
    // shape whose count only grows on an idle node is a leak (OOM on a C10 node, 2026-12-06).
    app.get('/api/debug/gun-memory', async (req, res) => {
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        res.status(403).json({ error: 'gun memory is loopback-only' });
        return;
      }
      const count = (map: Record<string, unknown> | undefined) => {
        const shapes = new Map<string, { records: number; fields: number }>();
        for (const [soul, node] of Object.entries(map ?? {})) {
          const shape = soulShape(soul);
          const row = shapes.get(shape) ?? { records: 0, fields: 0 };
          row.records += 1;
          row.fields += node && typeof node === 'object' ? Object.keys(node).length : 0;
          shapes.set(shape, row);
        }
        return [...shapes].sort((a, b) => b[1].records - a[1].records).slice(0, Number(req.query.top) || 25)
          .map(([shape, row]) => ({ shape, ...row }));
      };
      const root = (gun as any)?._;
      // `?gc=1`: after a full collection, so garbage not yet collected does not read as growth.
      const collected = req.query.gc === '1' ? await collectGarbage().catch(() => false) : false;
      res.json({
        collected,
        graph: Object.keys(root?.graph ?? {}).length,
        next: Object.keys(root?.next ?? {}).length,
        byShape: count(root?.graph),
        chainsByShape: count(root?.next),
        heapUsed: process.memoryUsage().heapUsed,
        // `?cold=1`: the cold-record sweep's counters and why each record it looks at stays.
        ...(req.query.cold === '1' ? {
          coldSweep: coldSweepStats,
          cold: describeColdGunRecords(gun),
          signals: (() => {
            const graph = root?.graph ?? {};
            const frames = Object.keys(graph).filter((soul) => soul.startsWith('p2p-signal/') && soul.split('/').length === 3);
            const noFrame = frames.filter((soul) => typeof graph[soul]?.frame !== 'string');
            const chains = Object.keys(root?.next ?? {}).filter((soul) => soul.startsWith('p2p-signal/') && soul.split('/').length === 3);
            return {
              frames: frames.length,
              noFrame: noFrame.length,
              noFrameSample: noFrame.slice(0, 5).map((soul) => ({ soul, fields: Object.keys(graph[soul] ?? {}) })),
              chains: chains.length,
              chainsWithoutRecord: chains.filter((soul) => !graph[soul]).length,
            };
          })(),
        } : {}),
      });
    });

    // OPEN-106: Gun + Radisk storage stress on this device's own disk, in a separate Gun instance
    // and folder (never the user's graph; no peers). Loopback-only, for adb-forwarded use.
    // POST starts a run (?talks=&people=&batch=), GET /:id returns its report.
    app.post('/api/debug/storage-stress', (req, res) => {
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        res.status(403).json({ error: 'storage stress is loopback-only' });
        return;
      }
      try {
        const dataDir = process.env.IINPUBLIC_DATA_DIR || os.tmpdir();
        res.json(startStorageStress(dataDir, {
          talks: Number(req.query.talks), people: Number(req.query.people), batch: Number(req.query.batch),
        }));
      } catch (error) {
        res.status(409).json({ error: (error as Error).message });
      }
    });
    app.get('/api/debug/storage-stress/:id', (req, res) => {
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        res.status(403).json({ error: 'storage stress is loopback-only' });
        return;
      }
      const report = getStorageStress(req.params.id);
      if (!report) { res.status(404).json({ error: 'no such run' }); return; }
      res.json(report);
    });

    // P2P-V: abuse defense diagnostics (non-secret — no private keys or message bodies)
    app.get('/api/debug/p2p-abuse', (_req, res) => {
      res.json(abuseCtx.getDiagnostics());
    });

    // P2P-Z: relay-only hub status — confirms no radata/ persistence in relay mode
    app.get('/api/debug/relay-only-status', (_req, res) => {
      const flags = resolveP2PRuntimeFlags(process.env);
      res.json({
        relayOnlyHub: flags.relayOnlyHub,
        starServerPersistence: flags.starServerPersistence,
        radiskEnabled: !flags.relayOnlyHub && flags.starServerPersistence !== 'ephemeral',
        inMemorySignaling: true,
        inMemoryRelay: true,
        inMemoryPresence: true,
        note: flags.relayOnlyHub
          ? 'Hub is relay-only: no application radata/ is used. All signaling, relay, and presence use in-memory TTL stores.'
          : 'Hub is in standard mode.',
      });
    });

    app.get('/api/debug/storage', (_req, res) => {
      try {
        if (!gun?._?.graph) {
          res.status(500).json({ error: 'Gun.js graph not accessible' });
          return;
        }
        const graph = gun._.graph as Record<string, unknown>;
        const topLevelCounts: Record<string, number> = {};
        for (const soul of Object.keys(graph)) {
          const top = soul.split('/')[0] || soul.split('#')[0] || soul;
          if (!top || top === '_') continue;
          topLevelCounts[top] = (topLevelCounts[top] || 0) + 1;
        }
        const seaStorageScan = scanRelayStorageForSeaLeaks(graph);
        res.json({
          mode: 'star',
          topology: {
            browser: 'Gun client',
            hub: 'Node Gun hub',
            routes: 'HTTP/Socket API',
          },
          flags: resolveP2PRuntimeFlags(process.env),
          relayOnlyHub: resolveP2PRuntimeFlags(process.env).relayOnlyHub,
          presenceLiveCount: presenceByUserId.size,
          localNode: localNodeSupervisor,
          neighborMemory: {
            ...neighborCache,
            bootstrapCandidates: getP2PBootstrapCandidates(neighborCache),
          },
          dataOwnership: {
            policy: createDataOwnershipPolicy(),
            localDeletion: deviceLocalDataDeletion,
            serverHeldRequests: dataOwnershipRequests,
            migrationPlan: createDataMigrationPlan(),
          },
          relayTtlPolicy: createRelayOnlyTtlPolicy(),
          transportDiagnostics,
          conversationTransport: createConversationTransportDiagnostics(resolveP2PRuntimeFlags(process.env)),
          p2pNetworkProtocol: createP2PNodeProtocolSpec(),
          seaIdentityPolicy: SEA_IDENTITY_POLICY,
          seaStorageScan,
          serverPersistence: {
            radisk: !!gun?._?.opt?.radisk,
            policy: resolveP2PRuntimeFlags(process.env).starServerPersistence,
            graphSouls: Object.keys(graph).length,
            topLevelCounts,
          },
          pathClassifications: STAR_GUN_PATH_CLASSIFICATIONS,
        });
      } catch (error) {
        logger.error({ err: error }, 'Error reading storage debug data');
        res.status(500).json({ error: (error as Error).message });
      }
    });


    app.get('/api/p2p/local-node', (_req, res) => {
      res.json(localNodeSupervisor);
    });

    app.post('/api/p2p/local-node/:action', (req, res) => {
      const action = req.params.action as LocalNodeAction;
      try {
        localNodeSupervisor = applyLocalNodeAction(localNodeSupervisor, action, new Date(), req.body);
        res.json(localNodeSupervisor);
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });

    app.get('/api/p2p/neighbors', (_req, res) => {
      neighborCache = createP2PNeighborCacheState(neighborCache);
      res.json({
        ...neighborCache,
        bootstrapCandidates: getP2PBootstrapCandidates(neighborCache),
      });
    });

    app.post('/api/p2p/neighbors', (req, res) => {
      try {
        const body = req.body || {};
        neighborCache = upsertP2PNeighbor(neighborCache, {
          peerId: String(body.peerId || ''),
          endpointHints: Array.isArray(body.endpointHints) ? body.endpointHints.map(String) : [],
          lastSeenAt: String(body.lastSeenAt || new Date().toISOString()),
          successfulSessions: Number(body.successfulSessions || 0),
          latencyMs: Number(body.latencyMs || 0),
          transportType: (body.transportType || 'webrtc-datachannel') as P2PNeighborTransportType,
          capabilities: Array.isArray(body.capabilities) ? (body.capabilities as P2PNodeCapability[]) : [],
          trustStatus: (body.trustStatus || 'unknown') as P2PNeighborTrustStatus,
          endpointStatus: (body.endpointStatus || 'active') as P2PNeighborEndpointStatus,
          nearbyChatrooms: Array.isArray(body.nearbyChatrooms) ? body.nearbyChatrooms.map(String) : [],
          isContact: Boolean(body.isContact),
          ...(body.expiresAt ? { expiresAt: String(body.expiresAt) } : {}),
        });
        res.json({
          stored: true,
          ...neighborCache,
          bootstrapCandidates: getP2PBootstrapCandidates(neighborCache),
        });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });

    app.post('/api/p2p/neighbors/:action', (req, res) => {
      try {
        const action = req.params.action as P2PNeighborCacheAction;
        neighborCache = applyP2PNeighborCacheAction(neighborCache, action, req.body || {});
        res.json({
          ...neighborCache,
          bootstrapCandidates: getP2PBootstrapCandidates(neighborCache),
        });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });

    app.get('/api/p2p/data-ownership', (_req, res) => {
      res.json({
        policy: createDataOwnershipPolicy(),
        localDeletion: deviceLocalDataDeletion,
        serverHeldRequests: dataOwnershipRequests,
        migrationPlan: createDataMigrationPlan(),
        relayTtlPolicy: createRelayOnlyTtlPolicy(),
        transportDiagnostics,
      });
    });

    app.post('/api/p2p/data-ownership/delete-device-local', (_req, res) => {
      deviceLocalDataDeletion = createDeviceLocalDataDeletion();
      neighborCache = applyP2PNeighborCacheAction(neighborCache, 'clear');
      res.json({ localDeletion: deviceLocalDataDeletion, neighborMemory: neighborCache });
    });

    app.post('/api/p2p/data-ownership/request-server-data', (req, res) => {
      try {
        const body = req.body || {};
        const request = createDataOwnershipRequest(
          String(body.requestType || '') as DataOwnershipRequestType,
          String(body.userPub || ''),
        );
        dataOwnershipRequests.push(request);
        res.json({ request, requests: dataOwnershipRequests });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });

    app.post('/api/p2p/data-ownership/migrate', (req, res) => {
      const body = req.body || {};
      const paths = Array.isArray(body.paths) ? body.paths : undefined;
      res.json({ migrationPlan: createDataMigrationPlan(paths) });
    });

    app.get('/api/p2p/relay-ttl-policy', (_req, res) => {
      res.json(createRelayOnlyTtlPolicy());
    });

    app.post('/api/p2p/transport-diagnostics', (req, res) => {
      const body = req.body || {};
      const event = createTransportDiagnosticEvent(
        String(body.mode || 'star-gun') as TransportDiagnosticEvent['mode'],
        body.fallbackReason ? String(body.fallbackReason) : null,
      );
      transportDiagnostics.push(event);
      res.json({ event, events: transportDiagnostics });
    });

    app.get('/api/p2p/transport-diagnostics', (_req, res) => {
      res.json({ events: transportDiagnostics });
    });

    app.post('/api/test/clear-database', async (_req, res) => {
      try {
        // Clear Gun.js in-memory graph
        if (gun && gun._ && gun._.graph) {
          logger.info('Clearing Gun.js in-memory database...');
          gun._.graph = {};
          if (gunService) clearExactChatbotMemoryCacheForTesting(gunService);
          nearbyV3Hub.clear();
          nearbyKnockMailbox.clear();
          nearbyAttestor?.clear();
          clearForTesting?.();
          await onClearDatabase?.();
          const radiskDirs = clearRadiskOnDisk();
          logger.info({ radiskDirs }, 'Gun.js in-memory database cleared');
          res.json({
            success: true,
            message: 'Gun.js in-memory database cleared',
            radiskDirs,
          });
        } else {
          res.status(500).json({ error: 'Gun.js graph not accessible' });
        }
      } catch (error) {
        logger.error({ err: error }, 'Error clearing Gun.js database');
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/test/export-snapshot', (_req, res) => {
      try {
        if (!gun?._?.graph) {
          res.status(500).json({ error: 'Gun.js graph not accessible' });
          return;
        }
        const snapshot: E2eServerSnapshot = {
          version: 1,
          gunGraph: { ...gun._.graph },
        };
        res.json(snapshot);
      } catch (error) {
        logger.error({ err: error }, 'Error exporting E2E snapshot');
        res.status(500).json({ error: (error as Error).message });
      }
    });

    /**
     * Per-path node accounting for retention planning (docs/TODO.md L2).
     *
     * Deliberately read-only: it measures, it never reaps. A retention policy should be
     * argued from real numbers, and the biggest category here is where a reaper should
     * start. `?growth=per-event` narrows it to the paths that grow without bound.
     */
    app.get('/api/test/graph-size', (req, res) => {
      try {
        if (!gun?._?.graph) {
          res.status(500).json({ error: 'Gun.js graph not accessible' });
          return;
        }
        const report = buildGraphSizeReport(gun._.graph as Record<string, unknown>);
        if (String(req.query.growth || '') === 'per-event') {
          res.json({ ...report, categories: unboundedGrowthCategories(report) });
          return;
        }
        res.json(report);
      } catch (error) {
        logger.error({ err: error }, 'Error building graph size report');
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/test/import-snapshot', async (req, res) => {
      try {
        const body = req.body as E2eServerSnapshot;
        if (!body || body.version !== 1 || !body.gunGraph) {
          res.status(400).json({ error: 'Invalid snapshot payload (expected version 1)' });
          return;
        }
        if (!gun?._?.graph) {
          res.status(500).json({ error: 'Gun.js graph not accessible' });
          return;
        }
        gun._.graph = { ...body.gunGraph };
        if (gunService) clearExactChatbotMemoryCacheForTesting(gunService);
        // Snapshot imports replace the whole graph, so restore server-owned public
        // bootstrap records (hierarchy and signed TechSupport identity) afterward.
        // Without this, the usual E2E root-baseline seed silently erased them.
        await onClearDatabase?.();
        logger.info('E2E snapshot imported');
        res.json({ success: true });
      } catch (error) {
        logger.error({ err: error }, 'Error importing E2E snapshot');
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/test/shutdown-hub', (req, res) => {
      if (process.env.DISABLE_HMR !== 'true') {
        res.status(403).json({ error: 'shutdown-hub is only available in E2E mode' });
        return;
      }

      const requestedDelay = Number(req.body?.delayMs);
      const delayMs = Number.isFinite(requestedDelay) && requestedDelay >= 0
        ? Math.floor(requestedDelay)
        : 100;

      logger.warn({ delayMs }, 'E2E requested hub shutdown');
      res.status(202).json({ accepted: true, delayMs });

      const timer = setTimeout(() => {
        process.exit(0);
      }, delayMs);
      (timer as ReturnType<typeof setTimeout> & { unref?: () => void }).unref?.();
    });
  }
}
