import type { InteractionEvent, LedgerState, Message } from '../../shared/types';
import {
  createSignedP2PEnvelopeProof,
  derivePeerIdFromPub,
  p2pDataChannelSigningPayload,
  p2pSignalingSigningPayload,
  verifySignedP2PEnvelopeProof,
  type SeaSigningPair,
} from '../../shared/p2p-runtime';
import {
  buildHandshakePayload,
  buildHandshakeDiagnostics,
  negotiateProtocol,
  validateHandshakePayload,
  type HandshakeDiagnostics,
  type P2PHandshakePayload,
} from '../../shared/p2p-handshake';
import type { P2PMeshFrame } from '../../shared/p2p-mesh-protocol';
import { messageIntroducesGap } from '../../shared/conversation-reconcile';
import { readNativeHostInfo } from '../ui/native-host-info';
import { evaluateBuildTrust, type BuildTrustLabel, type OfficialBuildCredential } from '../../shared/official-build-credential';
import { verifyOfficialBuildCredentialSignature } from '../../shared/official-build-credential-signature';
import { BoundedNonceCache, SIGNED_FRAME_NONCE_LIFETIME_MS } from '../../shared/p2p-abuse-defense';
import {
  CompositeSignalingTransport,
  encodeSignalingPayload,
  type PostSignalingBody,
  type SignalingTransport,
} from './signaling-transport';
import { GunPubSubSignaler } from './gun-pubsub-signaler';
import { HttpRelaySignaler } from './http-relay-signaler';
import { selectedCandidatePairFromStats, type SelectedCandidatePair } from '../../shared/wifi-direct-link';
import { packedFrame, readPackedFrame } from '../../shared/packed-frame';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  decryptSecureSessionJson,
  deriveSecureSession,
  encryptSecureSessionJson,
  generateSecureSessionOffer,
  pinnedIdentityAccepts,
  type GeneratedSecureSessionOffer,
} from '../../shared/p2p-secure-session';

import { fetchWithTimeout } from './fetch-with-timeout';
import { PathMove, type PathMoveMessage } from './p2p-path-move';
import { hubTime } from '../../shared/hub-time';

/** Every hub call here gives up after 5 s (docs/testing/gui-responsiveness-audit.md F16). */
const boundedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => fetchWithTimeout(input, init, 5_000);
export type P2PConnectionState = 'idle' | 'connecting' | 'connected' | 'failed';

type SignalPayload =
  | { type: 'offer'; sdp: RTCSessionDescriptionInit; offerId?: string }
  | { type: 'answer'; sdp: RTCSessionDescriptionInit; offerId?: string }
  | { type: 'ice'; candidate: RTCIceCandidateInit | null; offerId?: string }
  /** The answering side rebuilt its connection and asks the offering side for a fresh offer. */
  /** `seen`: the last offer the asking side took (null: none yet; absent: an older app). */
  | { type: 'restart'; requestId: string; at: number; seen?: string | null }
  /** See `sendPathMove`. `session`: the secure session it belongs to. */
  | { type: 'path'; session: string; move: PathMoveMessage };

/** A restart request older than this is a replay from the signaling queue, not a live request. */
const RESTART_REQUEST_MAX_AGE_MS = 20_000;
const REMOTE_OFFER_HISTORY_LIMIT = 64;

function readWire(data: unknown): ChannelWirePayload {
  if (typeof data === 'string') return JSON.parse(data) as ChannelWirePayload;
  const { head, encrypted } = readPackedFrame(data as ArrayBuffer | Uint8Array);
  return { ...head, ciphertext: bytesToBase64Url(encrypted) } as unknown as ChannelWirePayload;
}

/** Binary ↔ base64 helpers for streaming attachment chunks over the text DataChannel. */
function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

type HandshakeWirePayload = {
  type: 'handshake';
  payload: P2PHandshakePayload;
};

type DmWirePayload = {
  type: 'dm';
  message: {
    id: string;
    senderId: string;
    text: string;
    timestamp: string;
    channel: string;
    transport: string;
    encryption?: 'sea-ecdh-v1';
    prevSeen?: string;
    isFromChatbot?: boolean;
    /** Per-matched-talk thread scope (redesign §5); absent = pair DM thread. */
    talkId?: string;
  };
};

/**
 * The receiver's app has this DM (OPEN-122). Without it the sender counted a DM as delivered once
 * the data channel took the frame, so one sent into a link whose far end had just closed never went
 * to the mailbox.
 */
type DmAckWirePayload = {
  type: 'dm-ack';
  id: string;
};

type LedgerStateWirePayload = {
  type: 'ledger-state';
  feeds: LedgerState;
};

type LedgerSyncRequestWirePayload = {
  type: 'ledger-sync-request';
};

type LedgerEventsWirePayload = {
  type: 'ledger-events';
  events: InteractionEvent[];
};

type MeshWirePayload = {
  type: 'mesh';
  frame: P2PMeshFrame;
};

/** Phase 5: "here are the message ids I hold for this conversation" — peer backfills the rest. */
type SyncDigestWirePayload = {
  type: 'sync-digest';
  conversationId: string;
  messageIds: string[];
  /** Marks of messages I had and erased (`messageMark`, BUG-45). */
  had?: string[];
};

/** Parts of files still arriving; kept by the transport, so a new session goes on where one ended. */
export type PartialAttachments = Map<string, { total: number; chunks: Map<number, Uint8Array> }>;
/** With no part for this long, a stream has stopped and may be asked for again. */
const ATTACHMENT_STALL_MS = 8_000;
const ATTACHMENT_BACKLOG_BYTES = 1024 * 1024;
const MAX_PARTIAL_ATTACHMENTS = 32;

/** Recipient asks the sender to stream a shared attachment's bytes over the DataChannel. */
type AttachRequestWirePayload = {
  type: 'attach-request';
  cid: string;
  /** The first part wanted (they have the ones before it); absent: all of them. */
  from?: number;
};

/** One chunk of an attachment's bytes (base64), reassembled by seq up to `total`. */
type AttachChunkWirePayload = {
  type: 'attach-chunk';
  cid: string;
  seq: number;
  total: number;
  dataB64: string;
};

/** Link-upgrade control (Wi-Fi Direct negotiation, `src/shared/wifi-direct-link.ts`). The body is
 *  validated by the consumer; the signed envelope already binds it to the peer's SEA pub. */
type LinkUpgradeWirePayload = {
  type: 'link-upgrade';
  message: unknown;
};

/** Pair-private conversation/contact state. The signed DTLS channel is the only transport. */
type ConversationControlWirePayload = {
  type: 'conversation-control';
  metadata: Record<string, unknown>;
};

/** Both sides look for a better path of this link while it runs (`PathMove`). */
type PathMoveWirePayload = { type: 'path'; move: PathMoveMessage };

type ChannelFramePayload =
  | PathMoveWirePayload
  | HandshakeWirePayload
  | LinkUpgradeWirePayload
  | DmWirePayload
  | DmAckWirePayload
  | LedgerStateWirePayload
  | LedgerSyncRequestWirePayload
  | LedgerEventsWirePayload
  | MeshWirePayload
  | SyncDigestWirePayload
  | AttachRequestWirePayload
  | AttachChunkWirePayload
  | ConversationControlWirePayload;

type SecureConfirmPayload = {
  type: 'secure-confirm';
  sessionId: string;
};

type SignedChannelWirePayload = {
  type: 'signed-frame';
  peerId: string;
  pub: string;
  timestamp: string;
  nonce: string;
  payloadHash: string;
  signature: string;
  frame: ChannelFramePayload;
};

type EncryptedChannelWirePayload = {
  type: 'encrypted-frame';
  peerId: string;
  pub: string;
  timestamp: string;
  nonce: string;
  payloadHash: string;
  signature: string;
  sessionId: string;
  iv: string;
  ciphertext: string;
};

type ChannelWirePayload = SignedChannelWirePayload | EncryptedChannelWirePayload;

/** Local/same-machine peers should connect well under this; longer waits usually mean a bug. */
export const P2P_WEBRTC_CONNECT_TIMEOUT_MS = 10_000;
/** Extra time, once, for an attempt that is getting there when the timeout fires (`onTimeout`). */
export const P2P_WEBRTC_CHECKING_GRACE_MS = 15_000;

/**
 * After a connect attempt fails, don't retry a fresh full-length ICE/DTLS cycle for every
 * subsequent send within this window — go straight back to "failed" so the caller's
 * offline-mailbox fallback (Phase 4, spec §19.4) kicks in immediately instead of the sender
 * blocking another P2P_WEBRTC_CONNECT_TIMEOUT_MS on each message. Without this, a peer that's
 * genuinely unreachable (offline, blocked UDP, NAT that never resolves) turns "send message"
 * into a repeated 10s hang per call — a real latency bug, not just an E2E environment quirk.
 * A fresh signal (new remote ICE/answer arriving) still clears this via setState('connecting').
 *
 * OPT-IN ONLY (config.failFastAfterFailure): the DM send path enables it; the peer-mesh
 * service must NOT — mesh neighbor re-formation (e.g. after hub API loss) deliberately
 * retries ensureConnected() in tight loops, and a fail-fast window starves those retries
 * so neighbors never re-form.
 */
export const P2P_WEBRTC_RETRY_COOLDOWN_MS = 15_000;

/**
 * A DataChannel whose encrypted handshake is not confirmed within this long after it opens is
 * failed, so the session is rebuilt. Without it, a pair whose two sides derived different
 * sessions stayed "connected" forever with every frame undeliverable (seen on phones 2026-10-18).
 */
export const P2P_SECURE_HANDSHAKE_TIMEOUT_MS = 15_000;
/** How long a connection to a too old app stays open for my handshake to arrive. */
const TOO_OLD_GOODBYE_MS = 500;

/** HTTP signaling poll interval while a connect attempt is under way. */
export const P2P_CONNECTING_SIGNAL_POLL_MS = 600;

/** HTTP signaling poll interval otherwise: a connected link, or one whose peer left. */
export const P2P_CONNECTED_SIGNAL_POLL_MS = 15_000;

/**
 * A failed attempt used to stop listening, so a link was made only if both sides dialled within
 * the same 10 s: the node's DM links timed out on both phones when the two nodes learnt of their
 * conversation 20 s apart (phone-path 28, native-app/50, 2026-12-07). A session with
 * `standbyAfterFailure` keeps listening after a failure. The other side's fresh offer (I answer)
 * or restart request (I offer) starts a new attempt. It polls the relay fast at first, then
 * slowly; between browsers Gun pub/sub pushes a signal at once (a phone node's Gun has no hub).
 */
export const P2P_STANDBY_POLL_MS = 3_000;
export const P2P_STANDBY_SLOW_POLL_MS = 12_000;
export const P2P_STANDBY_FAST_FOR_MS = 120_000;
/** An offer this young is still on its way to a side that asks for one (`restartIsSettled`). */
export const P2P_FRESH_OFFER_MS = 4_000;
/** How long to look for the offer of someone who says they need a link (`lookForOffer`). */
export const P2P_LOOK_FOR_OFFER_MS = 5_000;
/** An offer older than this is from an attempt that has already given up. */
export const P2P_STANDBY_OFFER_MAX_AGE_MS = 30_000;
/**
 * Two sides that can never connect would otherwise wake each other for ever, each failure posting
 * a fresh signal for the other. After each attempt woken from standby fails, standby ignores
 * signals for a while: this, doubled each time up to P2P_STANDBY_MAX_QUIET_MS.
 */
export const P2P_STANDBY_FIRST_QUIET_MS = 10_000;
export const P2P_STANDBY_MAX_QUIET_MS = 300_000;

/**
 * How often a session polls the hub's signaling relay in `state`. Only a connect attempt needs the
 * fast rate. A link whose peer left stays 'failed' and keeps polling, so the peer's offer still
 * reaches it when they come back (between browsers Gun pub/sub pushes it sooner) — but at 600 ms it polled forever:
 * an always-open browser tab with ~28 dropped chats sent ~2.5 M hub requests a day (2026-12-05).
 */
export function signalPollIntervalMs(state: P2PConnectionState): number {
  return state === 'connecting' ? P2P_CONNECTING_SIGNAL_POLL_MS : P2P_CONNECTED_SIGNAL_POLL_MS;
}

/**
 * Returns the ICE server list for `RTCPeerConnection`.
 *
 * Connection priority order (§4.4):
 *   1. local / host candidates   — same-machine or LAN (no STUN/TURN needed)
 *   2. direct IP / srflx         — STUN-derived server-reflexive candidates
 *   3. NAT hole punch            — STUN/ICE coordinated traversal
 *   4. relay / TURN fallback     — only when all direct paths fail
 *
 * The browser WebRTC engine applies this ordering automatically via RFC 5245
 * candidate priority values: host > srflx > relay.  This function configures
 * which STUN/TURN servers are available; actual candidate selection is left
 * to the browser.  A TURN relay should be added to the returned list when
 * relay fallback (priority 4) is required in production.
 */
export function defaultIceServers(): RTCIceServer[] {
  const custom = typeof process !== 'undefined' ? process.env.E2E_WEBRTC_ICE_SERVERS : undefined;
  if (custom && custom.trim()) {
    try {
      const parsed = JSON.parse(custom) as RTCIceServer[];
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fall through
    }
  }
  // E2E webpack sets DISABLE_HMR=true — peers run on the same machine,
  // so host candidates (priority 1) are always used; STUN is not needed.
  if (typeof process !== 'undefined' && process.env.DISABLE_HMR === 'true') {
    return [];
  }
  // Production: provide STUN for NAT traversal (priorities 2–3).
  // Priority 4 relay requires a TURN server; see resolveIceServers() below.
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
}

type CachedTurnServer = { server: RTCIceServer; expiresAtMs: number };
let cachedTurnServer: CachedTurnServer | null = null;
const TURN_RETRY_AFTER_FAILURE_MS = 60_000;
let turnUnavailableUntilMs = 0;

/**
 * TURN over TCP first. The phone node's WebRTC (werift) uses only the first TURN address; over UDP it
 * waits out a lost allocation before trying TCP, and its close never releases an allocation, so each
 * failed attempt held one of the server's relay ports for 10 minutes. The production relay has 64
 * ports and logged "no available ports" 2,441 times in 6 hours (2026-12-09): two phones on mobile
 * data, which meet only through a relay, then could not connect. Over TCP the server frees the
 * allocation when the connection closes. Browsers gather every address at once; the order is moot.
 */
export function turnTcpFirst(urls: string[]): string[] {
  const tcp = (url: string) => /[?&]transport=tcp\b/i.test(url) || /^turns:/i.test(url);
  return [...urls.filter(tcp), ...urls.filter((url) => !tcp(url))];
}

/** `host`, `srflx`, `prflx` or `relay` from an ICE candidate line. */
export function candidateType(line: string | undefined): string {
  return /\btyp (\w+)/.exec(String(line ?? ''))?.[1] ?? 'unknown';
}

/** The kinds of ICE servers a connection has, e.g. `stun+turn(udp,tcp)`. */
export function iceServerKinds(servers: RTCIceServer[] | undefined): string {
  const urls = (servers ?? []).flatMap((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]));
  const stun = urls.some((url) => /^stuns?:/.test(String(url)));
  const turn = urls.filter((url) => /^turns?:/.test(String(url))).map((url) => /transport=(\w+)/.exec(String(url))?.[1] ?? 'udp');
  return [stun ? 'stun' : '', turn.length ? `turn(${turn.join(',')})` : ''].filter(Boolean).join('+');
}

async function fetchTurnServer(apiBase: string): Promise<{ server: RTCIceServer; ttlSeconds: number } | null> {
  try {
    const res = await boundedFetch(`${apiBase}/api/turn-credentials`, { cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { urls?: string[]; username?: string; credential?: string; ttl?: number };
    if (!Array.isArray(body.urls) || body.urls.length === 0 || !body.username || !body.credential) return null;
    return {
      server: { urls: turnTcpFirst(body.urls), username: body.username, credential: body.credential },
      ttlSeconds: typeof body.ttl === 'number' && body.ttl > 0 ? body.ttl : 3600,
    };
  } catch {
    return null;
  }
}

/**
 * OPEN-36 offline mode: while this phone is in a Wi-Fi Direct group, its loopback TURN relay (relay
 * socket on the group address) is offered to every new connection. LAN and internet peers still
 * connect on their usual pairs; a peer reachable only across the group connects relay↔relay
 * through the two phones' relays. Android WebView never gathers candidates on the group interface.
 */
let localLinkIceServer: RTCIceServer | null = null;

export function setLocalLinkIceServer(server: RTCIceServer | null): void {
  localLinkIceServer = server;
}

export async function resolveIceServers(apiBase: string): Promise<RTCIceServer[]> {
  const servers = await resolveDefaultIceServers(apiBase);
  return localLinkIceServer ? [...servers, localLinkIceServer] : servers;
}

/** Same-host WebKit can connect directly. The loopback TURN journey must prove relay use.
 * Webpack replaces DISABLE_HMR in both browser builds, even without a global process. */
function relayOnlyTest(): boolean {
  return process.env.DISABLE_HMR === 'true' && typeof location !== 'undefined'
    && new URLSearchParams(location.search).get('e2e_hub_turn') === '1';
}

/**
 * Same priority-ordered ICE server list as defaultIceServers(), plus a TURN relay (priority 4)
 * fetched from the relay's own `/api/turn-credentials` endpoint when one is configured
 * server-side (`TURN_SHARED_SECRET`/`TURN_SERVER_HOST` — see
 * docs/IinPublic_VPS_Installation_Guide.md's TURN section). Falls back to STUN-only, exactly
 * matching `defaultIceServers()`, if the relay has no TURN server configured or the credential
 * fetch fails for any reason — a missing/unreachable TURN server must never block a connection
 * STUN alone can still complete.
 *
 * Short-lived credentials (coturn's `use-auth-secret` convention) are cached in memory and only
 * re-fetched once they're close to expiry, so a burst of P2P session starts doesn't each pay a
 * network round trip.
 */
async function resolveDefaultIceServers(apiBase: string): Promise<RTCIceServer[]> {
  const base = defaultIceServers();
  // E2E override / same-machine E2E (empty list) already fully determine the answer — a TURN
  // fetch would only add latency and a network dependency E2E specs don't need.
  const e2eOverride = typeof process !== 'undefined' ? process.env.E2E_WEBRTC_ICE_SERVERS : undefined;
  const sameMachineE2e = typeof process !== 'undefined' && process.env.DISABLE_HMR === 'true';
  if ((e2eOverride && e2eOverride.trim()) || (sameMachineE2e && !relayOnlyTest())) return base;

  const now = Date.now();
  if (cachedTurnServer && cachedTurnServer.expiresAtMs > now) {
    return [...base, cachedTurnServer.server];
  }
  if (turnUnavailableUntilMs > now) return base;
  const fetched = await fetchTurnServer(apiBase);
  if (!fetched) {
    // Offline (no hub) the embedded node's forward takes its full timeout; don't pay that on
    // every session start.
    turnUnavailableUntilMs = now + TURN_RETRY_AFTER_FAILURE_MS;
    return base;
  }
  // Refresh 5 minutes before actual expiry so a session starting near the boundary never races
  // an about-to-expire credential.
  cachedTurnServer = { server: fetched.server, expiresAtMs: now + Math.max(0, fetched.ttlSeconds - 300) * 1000 };
  return [...base, fetched.server];
}

/**
 * Device-testing aid only: `?p2p_drop_remote_candidates=192.168.10.` makes this device ignore
 * remote *host* ICE candidates whose address starts with that prefix, simulating two phones on
 * different networks while they actually share one LAN (OPEN-36 Wi-Fi Direct verification); relay
 * and server-reflexive candidates still work. Absent in normal launches — MainActivity forwards it
 * only from an explicit adb `--es` extra.
 */
function debugDroppedRemoteCandidatePrefix(): string | null {
  if (typeof window === 'undefined' || !window.location) return null;
  const prefix = new URLSearchParams(window.location.search).get('p2p_drop_remote_candidates');
  return prefix && /^[0-9a-f.:]{2,40}$/i.test(prefix) ? prefix : null;
}

function isDroppedHostCandidate(candidate: RTCIceCandidateInit, prefix: string): boolean {
  // candidate:<foundation> <component> <transport> <priority> <address> <port> typ <type> ...
  const parts = (candidate.candidate ?? '').split(' ');
  // mDNS-obfuscated host candidates (`<uuid>.local`) hide the address; treat them as on-LAN too.
  return parts[7] === 'host' && (!!parts[4]?.startsWith(prefix) || !!parts[4]?.endsWith('.local'));
}

export type P2PSessionConfig = {
  apiBase: string;
  /** Enable the post-failure fail-fast window (see P2P_WEBRTC_RETRY_COOLDOWN_MS). DM send path only. */
  failFastAfterFailure?: boolean;
  /**
   * Keep listening after a failed attempt and answer the other side's next dial (the node's DM
   * links, which no window reopens). See P2P_STANDBY_POLL_MS.
   */
  standbyAfterFailure?: boolean;
  conversationId: string;
  localUserId: string;
  localPub: string;
  localPair?: SeaSigningPair;
  otherUserId: string;
  otherPub: string;
  isInitiator: boolean;
  getLedgerState?: () => LedgerState;
  onRemoteLedgerState?: (otherUserId: string, state: LedgerState) => void | Promise<void>;
  getLedgerDelta?: (remoteState: LedgerState) => Promise<InteractionEvent[]>;
  onRemoteLedgerEvents?: (otherUserId: string, events: InteractionEvent[]) => void | Promise<void>;
  onRemoteMeshFrame?: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void>;
  /** REQ-P2P-01 / OPEN-110: persist inbound DMs to the device graph before completion. */
  onRemoteDm?: (wire: DmWirePayload['message']) => void | Promise<void>;
  getConversationControlSnapshot?: () => Promise<Record<string, unknown> | null>;
  onRemoteConversationControl?: (
    otherUserId: string,
    metadata: Record<string, unknown>,
  ) => void | Promise<void>;
  /**
   * Phase 5 peer↔peer reconciliation (spec §19.4): the local message-id digest for this
   * conversation, sent on connect so the peer can backfill gaps directly (no hub).
   */
  getLocalMessageDigest?: () => Promise<string[]>;
  /** Phase 5: given the peer's digest ids, return the local wires the peer is missing. */
  getMessagesForBackfill?: (remoteMessageIds: string[], remoteHad: string[]) => Promise<DmWirePayload['message'][]>;
  /** Marks of this conversation's messages that I had before I erased my data and kept my ID (BUG-45). */
  getErasedMessageMarks?: () => Promise<string[]>;
  /**
   * P2P media (no server/gateway): the peer asked for a shared attachment's bytes by cid —
   * return them if this device holds them (the sender reads from its own content node), or
   * null to decline. Streamed back to the peer over the DataChannel in chunks.
   */
  getAttachmentBytesForCid?: (cid: string, requesterId?: string) => Promise<Uint8Array | null>;
  /** P2P media: the peer streamed an attachment's bytes to us — hand them to the app. */
  onAttachmentBytes?: (cid: string, bytes: Uint8Array, senderId?: string) => void;
  /** SDP/ICE frames travel over Gun pub/sub (`gun.get('p2p-signal')`). */
  gun: unknown;
  /**
   * Scenario 2 (§16): synchronous — reads whatever's currently cached
   * (WebAttestationService.getCachedCredential), never fetches. Absent/undefined on any platform
   * without the attestation bridge, or before the first successful verify round trip — both
   * correctly send no buildTrustCredential in the handshake, evaluating to 'unverified-build' on
   * the receiving side.
   */
  getBuildTrustCredential?: () => OfficialBuildCredential | undefined;
  /** This device's own pinned official identity (docs/security/official-build-identifiers.md),
   * so it can independently evaluate a REMOTE peer's presented credential — all three of these
   * are required together for real evaluation; any missing means every remote peer evaluates to
   * 'unverified-build' rather than guessing, which is the safe default absent full config. */
  officialApplicationId?: string;
  officialSigningIdentityHash?: string;
  lookupVerifierKey?: (verifierKeyId: string) => string | undefined;
};

type ContactIdentityResolver = (
  localUserId: string,
  otherUserId: string,
) => string | undefined | Promise<string | undefined>;

let contactIdentityResolver: ContactIdentityResolver | null = null;

/** The resolver this page set (the node asks the window for pinned identities through it). */
export function getP2PContactIdentityResolver(): ContactIdentityResolver | null {
  return contactIdentityResolver;
}

/** Supplies the stable identity pinned in the local user's private Contacts record. */
export function setP2PContactIdentityResolver(resolver: ContactIdentityResolver | null): void {
  contactIdentityResolver = resolver;
}

export class P2PConversationSession {
  private _state: P2PConnectionState = 'idle';
  private pc: RTCPeerConnection | null = null;
  private transportGeneration = 0;
  private dc: RTCDataChannel | null = null;
  private signaling: SignalingTransport;
  private stopPolling: (() => void) | null = null;
  private readonly messages: Message[] = [];
  private readonly listeners = new Set<(messages: Message[]) => void>();
  private readonly lastSeenFromOther = new Map<string, string>();
  /** DM ids the peer acknowledged (an ack can come before anyone waits for it), bounded. */
  private readonly dmAcked = new Set<string>();
  private readonly dmAckWaiters = new Map<string, Array<(acked: boolean) => void>>();
  private connectPromise: Promise<void> | null = null;
  private cancelConnectAttempt: ((error?: Error) => void) | null = null;
  private hasStarted = false;
  private remoteDescriptionSet = false;
  /**
   * Correlates answers/ICE with the offer generation they belong to. Each connect
   * cycle (fresh RTCPeerConnection) gets a new offerId; the responder echoes the
   * offerId of the offer it answered. Without this, a STALE answer from a previous
   * timed-out cycle still sitting in the signaling queue gets applied to the new
   * RTCPeerConnection, consuming the one-shot `remoteDescriptionSet` slot so the
   * real answer is ignored — a connect livelock that repeats 10s-timeout cycles
   * under parallel E2E CPU load ("no mesh neighbors" flake).
   */
  private currentOfferId: string | null = null;
  /** The first address of each kind, mine and theirs: on mobile data the link waits for the relay ones. */
  private noteAddress(side: 'local' | 'remote', candidate: string | undefined): void {
    const kind = candidateType(candidate);
    if (this.attemptIce[side].has(kind)) return;
    this.attemptIce[side].add(kind);
    this.step(`${side === 'local' ? 'my' : 'their'} ${kind}`);
  }

  private step(name: string): void {
    this.attemptIce.steps.push(`${name} +${Date.now() - this.attemptIce.started}ms`);
  }

  /** What the current connect attempt had to work with, logged when it times out (cellular links, 2026-12-09). */
  private attemptIce = { servers: '', local: new Set<string>(), remote: new Set<string>(), sent: {} as Record<string, number>, received: {} as Record<string, number>, steps: [] as string[], started: 0 };
  private ledgerLocalSent = false;
  private ledgerRemoteReceived = false;
  private ledgerReady = false;
  /** Fires the `onP2PVersionMismatch` notification at most once per live session instance
   * (the session is cached/reused across reconnects — see sessionRegistry below), not once
   * per handshake exchange, so a flaky connection doesn't repeat the same reminder. */
  private versionMismatchNotified = false;
  /** Phase 5: debounce timer for a gap-triggered re-digest (coalesces bursts). */
  private reDigestTimer: ReturnType<typeof setTimeout> | null = null;
  // P2P-V: bounded nonce cache replaces unbounded Set to cap memory use
  private readonly dataChannelNonces = new BoundedNonceCache(10_000, SIGNED_FRAME_NONCE_LIFETIME_MS);
  /** Reassembly buffers for inbound attachment chunk streams (`partialKey`). */
  private inboundAttachments: PartialAttachments = new Map();
  /** Files asked for, and when their stream last moved: a re-render does not ask for one again. */
  private readonly attachmentRequests = new Map<string, { channel: RTCDataChannel | null; at: number }>();
  /** Files being streamed to the peer now. */
  private readonly servingAttachments = new Map<string, object>();
  // P2P-Q: handshake state
  private localHandshakePayload: P2PHandshakePayload | null = null;
  private handshakeSent: Promise<void> = Promise.resolve();
  private handshakeDiagnostics: HandshakeDiagnostics | null = null;
  // Stash remote payload if it arrives before localHandshakePayload is ready
  private pendingRemoteHandshake: P2PHandshakePayload | null = null;
  private secureOffer: GeneratedSecureSessionOffer | null = null;
  private remoteHandshakePayload: P2PHandshakePayload | null = null;
  private secureSessionKey: CryptoKey | null = null;
  private secureSessionId: string | null = null;
  private secureSessionConfirmed = false;
  private secureConfirmSent = false;
  /** DataChannel frames dropped without an error, by reason (`debugSnapshot`, e2e failure dumps). */
  private readonly dropped: Record<string, number> = {};
  /** The remote offer my session key was derived from (`acceptRemoteHandshake`). */
  private derivedFromRemoteOffer: string | null = null;
  /** Session ids of theirs I already answered with my handshake again (once each). */
  private readonly answeredOtherSessions = new Set<string>();
  private lastSecureFailure: string | null = null;
  private drop(reason: string): void { this.dropped[reason] = (this.dropped[reason] ?? 0) + 1; }
  /**
   * Bumped by every resetSecureSession(). Handshake work started before a reset (a slow
   * contact-key lookup, key derivation) checks it after each await and is dropped, so it cannot
   * derive a key for the new channel from the previous channel's remote offer.
   */
  private secureGeneration = 0;
  /**
   * The id the open channel was made under: both sides sign and check its frames with this one. They
   * take a link to the next room a moment apart (`moveTo`), and must understand each other meanwhile.
   */
  private channelConversationId: string | null = null;
  /** Their handshakes are taken in arrival order: two checked at once could leave me on the older one. */
  private handshakeQueue: Promise<void> = Promise.resolve();
  private secureHandshakeWatchdog: ReturnType<typeof setTimeout> | null = null;
  private readonly pendingEncryptedFrames: EncryptedChannelWirePayload[] = [];
  /** Epoch ms of the most recent transition into 'failed'; null when never failed. */
  private lastFailedAt: number | null = null;
  private readonly stateListeners = new Set<(state: P2PConnectionState) => void>();
  private onLinkUpgradeMessage: ((message: unknown) => void | Promise<void>) | null = null;
  /** OPEN-36 Wi-Fi Direct link: config for the next RTCPeerConnection (setIceConfigOverride). */
  private iceConfigOverride: RTCConfiguration | null = null;
  /** Restart requests already acted on (the signaling queue may deliver one twice). */
  private readonly handledRestarts = new Set<string>();
  // A subscription can see queued offers from before this transport was rebuilt.
  private readonly handledRemoteOffers = new BoundedNonceCache(REMOTE_OFFER_HISTORY_LIMIT, SIGNED_FRAME_NONCE_LIFETIME_MS);
  private latestRemoteOfferAt = 0;
  /** The offer I last took from the other side, named in my requests for a fresh one. */
  private latestRemoteOfferId: string | null = null;
  /** When (their clock) the other side answered my current offer, and when I posted it. */
  private remoteAnswerAt = 0;
  private offerPostedAt = 0;
  /** The answer my current connection took, and when a different one to the same offer came (`answeredAnew`). */
  private takenAnswer: string | null = null;
  private answeredAnewAt = 0;
  private connectedSince = 0;
  private applyingRemoteOffer = 0;
  private applyingRemoteAnswer = false;
  /**
   * The other side's ICE candidates that came before its offer or answer was applied. The answerer's
   * may belong to an older offer: werift buffers them itself and then rejects the new offer when one
   * does not match its ICE credentials ("No media section matched the ICE usernameFragment"). So
   * they wait here, and only those of the applied description are added.
   */
  private pendingRemoteIce: Array<{ offerId?: string; candidate: RTCIceCandidateInit }> = [];
  /** Listening between attempts (standbyAfterFailure). */
  private stopStandby: (() => void) | null = null;
  private standbySignals: CompositeSignalingTransport | null = null;
  /** The last failure ended a live link, not an attempt to open one. */
  private lostLiveLink = false;
  private standbySince = 0;
  /** The running attempt was started by the other side's signal while on standby. */
  private attemptFromStandby = false;
  /** Failed attempts woken from standby since the last connection. */
  private standbyFailures = 0;
  private standbyQuietUntil = 0;
  private disposed = false;

  constructor(private config: P2PSessionConfig) {
    this.signaling = this.createSignaling();
  }

  private createSignaling(): CompositeSignalingTransport {
    const { gun, localPub, otherPub, conversationId, apiBase } = this.config;
    return new CompositeSignalingTransport([
      new GunPubSubSignaler(gun, localPub, otherPub, conversationId),
      // A connected link needs signaling only for a renegotiation, which Gun pub/sub pushes between
      // browsers and `lookForOffer` fetches on a phone; the HTTP fallback slows down meanwhile, and
      // so does a link whose peer left (failed). Each session polled every 600 ms forever, which on
      // a phone is a request through the embedded node per link per 0.6 s (native-app/39).
      new HttpRelaySignaler(apiBase, () => signalPollIntervalMs(this._state)),
    ]);
  }

  /**
   * Take this live link along to another conversation id (a mesh link that outlives a room change:
   * the id names the room). The open channel keeps its own id; from now on signals travel under the new
   * id, so a later rebuild meets the other side there as for a link made in that room.
   */
  moveTo(conversationId: string): void {
    if (conversationId === this.config.conversationId) return;
    const from = sessionKey(this.config.conversationId, this.config.localUserId);
    const to = sessionKey(conversationId, this.config.localUserId);
    if (sessionRegistry.get(from) === this) sessionRegistry.delete(from);
    sessionRegistry.get(to)?.dispose();
    sessionRegistry.set(to, this);
    this.config = { ...this.config, conversationId };
    const listening = this.stopPolling !== null;
    this.stopPolling?.();
    this.stopPolling = null;
    this.signaling = this.createSignaling();
    if (listening && this.pc) this.listenForSignals(this.pc);
  }

  private channelId(): string { return this.channelConversationId ?? this.config.conversationId; }

  getState(): P2PConnectionState {
    return this._state;
  }

  get otherUserId(): string { return this.config.otherUserId; }
  get conversationId(): string { return this.config.conversationId; }
  get localUserId(): string { return this.config.localUserId; }
  get otherPub(): string { return this.config.otherPub; }
  get isInitiator(): boolean { return this.config.isInitiator; }

  /** Fires on state transitions only (repeated 'connected' from ICE + DTLS + DataChannel collapse). */
  onStateChange(listener: (state: P2PConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  setOnLinkUpgradeMessage(hook: ((message: unknown) => void | Promise<void>) | null): void {
    this.onLinkUpgradeMessage = hook;
  }

  async sendLinkUpgradeMessage(message: unknown): Promise<void> {
    await this.sendChannelFrame({ type: 'link-upgrade', message });
  }

  /** The ICE pair WebRTC is currently using, or null before selection / without a connection. */
  async getSelectedCandidatePair(): Promise<SelectedCandidatePair | null> {
    if (!this.pc) return null;
    try {
      const report = await this.pc.getStats();
      return selectedCandidatePairFromStats(report as unknown as Map<string, Record<string, unknown>>);
    } catch {
      return null;
    }
  }

  private readonly pathMove = new PathMove({
    offers: () => this.config.isInitiator,
    connection: () => (this._state === 'connected' && this.secureSessionConfirmed ? this.pc : null),
    pair: () => this.getSelectedCandidatePair(),
    send: (move) => this.sendPathMove(move),
    log: (line) => console.info(`[p2p] ${this.config.conversationId.slice(-8)} ${line}`),
  });
  /**
   * Over the link, and through the hub like the offer that made the link; the first to arrive counts.
   * Behind many Talks on a slow line the link took 10 s, and its old path can end at this very moment
   * (PH-1 and P30 on mobile data, native-app/65). On a Wi-Fi network without internet there may be no hub.
   */
  private async sendPathMove(move: PathMoveMessage): Promise<void> {
    if (this.secureSessionId) {
      void this.postSignal('connection-state', { type: 'path', session: this.secureSessionId, move }).catch(() => undefined);
    }
    await this.sendChannelFrame({ type: 'path', move });
  }

  /** A network appeared while this link was up but the other side not verified yet. */
  private seekPathWhenUp = false;

  /**
   * This device has joined a network that costs nothing (FEAT-15): a link that runs over mobile data
   * or a relay looks for a path over it, without a break. One that is direct and free stays as it is.
   */
  async seekFreePath(options: { always?: boolean } = {}): Promise<void> {
    const up = this._state === 'connected' && this.secureSessionConfirmed;
    if (this._state === 'failed') this.lastFailedAt = null; // dial again without waiting: it is another network now
    // An attempt under way is begun anew: it does not have this network's address, and what it opened while
    // there was no network stays dead. A P30 leaves its Wi-Fi for a moment and joins it again: such an
    // attempt then waited its full 25 s (native-app/65).
    if (this._state === 'connecting') return this.reconnect();
    this.seekPathWhenUp = !up && this._state === 'connected';
    (this.pc as { tieSocketsAgain?: () => void } | null)?.tieSocketsAgain?.();
    if (!up || (!options.always && this.overFreeNetwork())) return;
    await this.pathMove.seek();
  }

  /** This phone has left a network: its paths there are given up at once. Only a phone's node can tell. */
  leaveGoneNetworks(): void { (this.pc as { leaveGoneAddresses?: () => void } | null)?.leaveGoneAddresses?.(); }

  get lookedForPaths(): number { return this.pathMove.looked; }

  /** The link is direct and costs nothing here; only a phone's node can tell. */
  overFreeNetwork(): boolean {
    return (this.pc as { overFreeNetwork?: () => boolean } | null)?.overFreeNetwork?.() === true;
  }

  /**
   * OPEN-36: RTCConfiguration for every RTCPeerConnection this session creates from now on (null =
   * the default STUN/TURN list). The Wi-Fi Direct upgrade sets a relay-only config that points at
   * this device's loopback TURN relay, whose relay socket sits on the group interface — Android
   * WebView never gathers candidates on that interface itself. Takes effect on `reconnect()`.
   */
  setIceConfigOverride(config: RTCConfiguration | null): void {
    this.iceConfigOverride = config;
  }

  /**
   * Replace the RTCPeerConnection with a fresh one (current ICE config) and wait for it to connect.
   * An ICE restart on the live connection is not enough: Chrome keeps the working old pair selected
   * and never even checks the new lower-priority relay pairs (verified on Android WebView).
   */
  async reconnect(timeoutMs = P2P_WEBRTC_CONNECT_TIMEOUT_MS, options: { requestOffer?: boolean } = {}): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    this.closeTransport();
    this.connectPromise = null;
    this.setState('idle');
    let remainingMs = deadline - Date.now();
    while (remainingMs > 0) {
      try {
        await this.ensureConnected(remainingMs, { requestOffer: options.requestOffer !== false });
        return;
      } catch (error) {
        // The peer can answer our reconnect with its own coordinated rebuild. That intentionally
        // retires this exact attempt and starts the replacement on the same session; callers care
        // that the fresh link connects, not which side's attempt won the race. Follow every live
        // replacement within the original deadline (both signal transports can briefly race).
        // Disposal uses a distinct error below and must still reject instead of resurrecting a
        // session that its owner released.
        if (!(error instanceof Error) || error.message !== 'WebRTC connection replaced') throw error;
      }
      remainingMs = deadline - Date.now();
    }
    throw new Error('WebRTC connection timeout');
  }

  /**
   * The other side says it needs a link while mine looks alive: it may have lost ours and made a new
   * offer. A phone node's Gun has no connection to the hub, so nothing pushes that offer, and a live
   * link asks the hub only every 15 s: it was answered when WebRTC gave the old link up, 4–6 s later
   * (phone-path/37, 2026-12-25). If the link is fine there is no offer, and it stays as it is. The same
   * without a live link: between attempts the hub is asked every 3 to 15 s.
   */
  lookForOffer(): void {
    if (this._state !== 'connecting') (this.standbySignals ?? this.signaling).hurry?.(P2P_LOOK_FOR_OFFER_MS);
  }

  /**
   * The other side rebuilt its connection (a fresh offer, or a restart request): rebuild ours to
   * match without reporting 'idle' — the Wi-Fi Direct link treats an idle active link as lost and
   * would reconnect on its own, undoing the switch.
   */
  private async rebuildForRemote(why: string): Promise<void> {
    if (this._state === 'connected') console.info(`[p2p] ${this.config.conversationId.slice(-8)} rebuilt ${Date.now() - this.connectedSince} ms after it connected: the other side ${why}`);
    this.closeTransport();
    this.connectPromise = null;
    this._state = 'idle';
    const attempt = this.ensureConnected(P2P_WEBRTC_CONNECT_TIMEOUT_MS, { requestOffer: false });
    void attempt.catch(() => undefined);
    // start() is async up to the new RTCPeerConnection; wait until it exists.
    for (let i = 0; i < 100 && !this.pc && (this._state as P2PConnectionState) === 'connecting'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /**
   * A second, different answer to an offer already answered: the other app was started again and found
   * that offer, still fresh enough to take. Mine cannot take the answer, but still replies to network
   * checks, so they saw their attempt get somewhere, waited it out, and nobody dialled again until
   * the next message (BUG-46, 2026-12-29). A link that works stays: it may be their second window.
   */
  private async answeredAnew(sentAt: number): Promise<void> {
    if (!(sentAt > this.remoteAnswerAt) || hubTime() - sentAt > P2P_STANDBY_OFFER_MAX_AGE_MS) return;
    this.answeredAnewAt = Date.now();
    if (this._state === 'failed') await this.dialTheirNewStart();
  }

  private dialTheirNewStart(): Promise<void> {
    console.info(`[p2p] ${this.config.conversationId.slice(-8)} dials again: the other side restarted and answered my old offer`);
    return this.rebuildForRemote('restarted');
  }

  /**
   * The answering side asks for a fresh offer at the start of each attempt, and over a slow hub that
   * request comes seconds late. Obeyed then, it tore down the link its own answer had just made; the
   * answering side saw the link go, dialled and asked again, and the two phones rebuilt a working
   * link over and over (a first Talk took 17-52 s on mobile data, native-app/29, 2026-12-24). It is
   * settled when they answered my offer after asking (both times are their clock's), or when my
   * offer has just gone out and they have not seen it yet: that one is their fresh offer.
   */
  private restartIsSettled(request: { at: number; seen?: string | null }): boolean {
    if (request.at <= this.remoteAnswerAt) return true;
    return request.seen !== undefined && this.currentOfferId !== null && request.seen !== this.currentOfferId
      && !this.remoteDescriptionSet && Date.now() - this.offerPostedAt < P2P_FRESH_OFFER_MS;
  }

  /** P2P-Q: Returns a snapshot of the handshake negotiation diagnostics. */
  getHandshakeDiagnostics(): HandshakeDiagnostics | null {
    return this.handshakeDiagnostics;
  }

  /** Where this link stands, for e2e failure dumps: why frames are not getting through. */
  debugSnapshot(): Record<string, unknown> {
    return {
      conversationId: this.config.conversationId.slice(-12), otherUserId: this.config.otherUserId.slice(0, 8),
      otherPub: this.config.otherPub.slice(0, 10), state: this._state, channel: this.dc?.readyState ?? null,
      secureKey: !!this.secureSessionKey, secureConfirmed: this.secureSessionConfirmed, secureConfirmSent: this.secureConfirmSent,
      localHandshake: !!this.localHandshakePayload, remoteHandshake: !!this.remoteHandshakePayload,
      lastSecureFailure: this.lastSecureFailure, dropped: { ...this.dropped },
    };
  }

  getMessages(): Message[] {
    return [...this.messages].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  }

  getOtherUserId(): string {
    return this.config.otherUserId;
  }

  hasLedgerHooks(): boolean {
    return typeof this.config.getLedgerState === 'function';
  }

  /** Ask an already-connected peer for its current state so we can return its missing delta. */
  synchronizeLedger(): void {
    void this.sendChannelFrame({ type: 'ledger-sync-request' } satisfies LedgerSyncRequestWirePayload)
      .catch(() => undefined);
  }

  subscribe(listener: (messages: Message[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.getMessages());
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    const snapshot = this.getMessages();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  setLedgerHooks(hooks: {
    getLedgerState?: () => LedgerState;
    onRemoteLedgerState?: (otherUserId: string, state: LedgerState) => void | Promise<void>;
    getLedgerDelta?: (remoteState: LedgerState) => Promise<InteractionEvent[]>;
    onRemoteLedgerEvents?: (otherUserId: string, events: InteractionEvent[]) => void | Promise<void>;
  }): void {
    this.config = { ...this.config, ...hooks };
  }

  setAttachmentHooks(hooks: {
    getAttachmentBytesForCid?: (cid: string, requesterId?: string) => Promise<Uint8Array | null>;
    onAttachmentBytes?: (cid: string, bytes: Uint8Array, senderId?: string) => void;
  }, partials?: PartialAttachments): void {
    this.config = { ...this.config, ...hooks };
    if (partials) this.inboundAttachments = partials;
  }

  setConversationControlHooks(hooks: {
    getConversationControlSnapshot?: () => Promise<Record<string, unknown> | null>;
    onRemoteConversationControl?: (otherUserId: string, metadata: Record<string, unknown>) => void | Promise<void>;
  }): void {
    this.config = { ...this.config, ...hooks };
  }

  /** Scenario 2 (§16): late-binds the build-trust evaluation context onto an existing (possibly
   * already-cached/reused) session, same pattern as setLedgerHooks/setAttachmentHooks above —
   * sessions are cached by getOrCreateP2PSession, so a hook set on the owning transport AFTER a
   * session already exists still needs to reach it. */
  setBuildTrustHooks(hooks: {
    getBuildTrustCredential?: () => OfficialBuildCredential | undefined;
    officialApplicationId?: string;
    officialSigningIdentityHash?: string;
    lookupVerifierKey?: (verifierKeyId: string) => string | undefined;
  }): void {
    this.config = { ...this.config, ...hooks };
  }

  /**
   * Ask the peer to stream a shared attachment's bytes over the DataChannel, from the first part I
   * do not have. A stream still running is left alone; one that stalled or lost its channel is
   * asked for again.
   */
  async requestAttachment(cid: string): Promise<void> {
    const key = String(cid || '').trim();
    if (!key) return;
    await this.ensureLinked().catch(() => undefined);
    const running = this.attachmentRequests.get(key);
    if (running && running.channel === this.dc && Date.now() - running.at < ATTACHMENT_STALL_MS) return;
    const channel = this.dc;
    this.attachmentRequests.set(key, { channel, at: Date.now() });
    const partial = this.inboundAttachments.get(this.partialKey(key));
    let from = 0;
    while (partial?.chunks.has(from)) from += 1;
    try {
      await this.sendChannelFrame({ type: 'attach-request', cid: key, ...(from > 0 ? { from } : {}) });
    } catch (e) {
      // Channel not open yet; allow a later retry.
      this.attachmentRequests.delete(key);
    }
  }

  /** Serve a requested attachment: read local bytes and stream them back in signed chunks. */
  private async handleAttachRequest(cid: string, from?: number): Promise<void> {
    const key = String(cid || '').trim();
    if (!key || !this.config.getAttachmentBytesForCid) return;
    const channel = this.dc;
    // Asked again (their stream stalled): the new stream replaces the one still running.
    const stream = {};
    this.servingAttachments.set(key, stream);
    try {
      const bytes = await this.config.getAttachmentBytesForCid(key, this.config.otherUserId).catch(() => null);
      if (!bytes || bytes.length === 0) return;
      const CHUNK = 12 * 1024; // keep each signed DataChannel frame comfortably small
      const total = Math.ceil(bytes.length / CHUNK);
      const start = Number.isInteger(from) && from! > 0 && from! < total ? from! : 0;
      for (let seq = start; seq < total; seq += 1) {
        // A channel closes when too much waits in it: let a slow link take what it has first.
        while (channel && this.dc === channel && channel.bufferedAmount > ATTACHMENT_BACKLOG_BYTES) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (this.dc !== channel || this.servingAttachments.get(key) !== stream) return;
        const dataB64 = uint8ToBase64(bytes.subarray(seq * CHUNK, (seq + 1) * CHUNK));
        await this.sendChannelFrame({ type: 'attach-chunk', cid: key, seq, total, dataB64 });
      }
    } catch {
      /* channel closed mid-stream; the recipient asks again from what it has */
    } finally {
      if (this.servingAttachments.get(key) === stream) this.servingAttachments.delete(key);
    }
  }

  /** What arrived of a file from this peer; it outlives this session when the transport keeps it. */
  private partialKey(cid: string): string { return `${this.config.otherUserId}|${cid}`; }

  /** Accumulate an inbound attachment chunk; deliver the whole file once complete. */
  private handleAttachChunk(frame: AttachChunkWirePayload): void {
    const key = String(frame.cid || '').trim();
    const request = this.attachmentRequests.get(key);
    if (!request || !this.config.onAttachmentBytes) return; // not asked for
    const total = Number(frame.total);
    const seq = Number(frame.seq);
    if (!Number.isInteger(total) || !Number.isInteger(seq) || seq < 0 || seq >= total) return;
    request.at = Date.now();
    const partialKey = this.partialKey(key);
    let entry = this.inboundAttachments.get(partialKey);
    if (!entry || entry.total !== total) {
      entry = { total, chunks: new Map() };
      this.inboundAttachments.set(partialKey, entry);
      if (this.inboundAttachments.size > MAX_PARTIAL_ATTACHMENTS) {
        this.inboundAttachments.delete(this.inboundAttachments.keys().next().value as string);
      }
    }
    try {
      entry.chunks.set(seq, base64ToUint8(frame.dataB64));
    } catch {
      return;
    }
    if (entry.chunks.size < entry.total) return;
    // All chunks present — concatenate in order.
    const ordered = Array.from({ length: entry.total }, (_, index) => entry!.chunks.get(index)!);
    const full = new Uint8Array(ordered.reduce((size, chunk) => size + chunk.length, 0));
    let offset = 0;
    for (const c of ordered) { full.set(c, offset); offset += c.length; }
    this.inboundAttachments.delete(partialKey);
    this.config.onAttachmentBytes(key, full, this.config.otherUserId);
  }

  setOnRemoteDm(hook: (wire: DmWirePayload['message']) => void | Promise<void>): void {
    this.config.onRemoteDm = hook;
  }

  setOnRemoteMeshFrame(hook: (otherUserId: string, frame: P2PMeshFrame) => void | Promise<void>): void {
    this.config.onRemoteMeshFrame = hook;
  }

  /**
   * ICE/DTLS "connected" counts only once the DataChannel is open (OPEN-52). ICE connects first;
   * reporting "connected" then let callers send into a channel that was not open yet. The mesh's
   * first frame failed with "DataChannel not open", marked the neighbor down, and the next
   * reconcile logged a second "connected" 0–100 ms later. The channel's onopen sets the state.
   */
  private markTransportConnected(): void {
    if (this.dc?.readyState === 'open') this.setState('connected');
  }

  private setState(state: P2PConnectionState): void {
    const was = this._state;
    const changed = was !== state;
    this._state = state;
    if (state === 'failed') { this.lastFailedAt = Date.now(); if (changed) this.lostLiveLink = was === 'connected'; }
    else if (state === 'connected') { if (changed) { this.connectedSince = Date.now(); this.signaling.connected?.(); } this.lastFailedAt = null; this.attemptFromStandby = false; this.standbyFailures = 0; this.standbyQuietUntil = 0; }
    if (state === 'failed' && this.config.standbyAfterFailure) queueMicrotask(() => this.enterStandby());
    if (!changed) return;
    if (state === 'failed' && was === 'connected' && Date.now() - this.answeredAnewAt < P2P_STANDBY_OFFER_MAX_AGE_MS) {
      queueMicrotask(() => { if (this._state === 'failed' && !this.disposed) void this.dialTheirNewStart(); });
    }
    // What the lost link had taken is not coming back over it: its senders use the mailbox now.
    if (state !== 'connected') for (const waiters of [...this.dmAckWaiters.values()]) for (const done of [...waiters]) done(false);
    for (const listener of [...this.stateListeners]) {
      try { listener(state); } catch { /* listeners never disturb the transport */ }
    }
  }

  private markLedgerReady(): void {
    if (this.ledgerReady) return;
    this.ledgerReady = true;
  }

  private sendLedgerState(): void {
    if (!this.config.getLedgerState || !this.dc || this.dc.readyState !== 'open') {
      this.markLedgerReady();
      return;
    }
    const feeds = this.config.getLedgerState();
    void this.sendChannelFrame({ type: 'ledger-state', feeds } satisfies LedgerStateWirePayload)
      .catch(() => undefined);
    this.ledgerLocalSent = true;
    if (this.ledgerRemoteReceived || Object.keys(feeds).length === 0) {
      this.markLedgerReady();
    }
  }

  private async handleLedgerState(feeds: LedgerState): Promise<void> {
    this.ledgerRemoteReceived = true;
    try {
      if (this.config.getLedgerDelta) {
        const events = await this.config.getLedgerDelta(feeds);
        // Keep frames comfortably below common DataChannel message limits. The channel is
        // ordered, so the peer persists these batches before any later DM frame is handled.
        for (let offset = 0; offset < events.length; offset += 32) {
          await this.sendChannelFrame({
            type: 'ledger-events',
            events: events.slice(offset, offset + 32),
          } satisfies LedgerEventsWirePayload);
        }
      }
      if (this.config.onRemoteLedgerState) {
        await this.config.onRemoteLedgerState(this.config.otherUserId, feeds);
      }
    } finally {
      // A failed delta must not leave the link waiting on a handshake that cannot finish.
      if (this.ledgerLocalSent || !this.config.getLedgerState) {
        this.markLedgerReady();
      }
    }
  }

  private async waitForLedgerReady(timeoutMs = 3000): Promise<void> {
    if (this.ledgerReady || !this.config.getLedgerState) return;
    const started = Date.now();
    while (!this.ledgerReady && Date.now() - started < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    this.markLedgerReady();
  }

  private async postSignal(kind: PostSignalingBody['kind'], payload: SignalPayload): Promise<void> {
    this.attemptIce.sent[kind] = (this.attemptIce.sent[kind] ?? 0) + 1;
    if (!this.config.localPair) throw new Error('P2P signaling requires a SEA signing pair');
    // A request for a new offer belongs to no attempt yet.
    const attempt = kind === 'connection-state' ? undefined : this.currentOfferId ?? undefined;
    const signalCiphertext = encodeSignalingPayload(payload);
    const proof = await createSignedP2PEnvelopeProof({
      pair: this.config.localPair,
      payload: p2pSignalingSigningPayload({
        conversationId: this.config.conversationId,
        kind,
        senderPub: this.config.localPub,
        recipientPub: this.config.otherPub,
        signalCiphertext,
      }),
    });
    // Signing takes a moment: a frame of an attempt that is over must not replace the next one's.
    if (attempt !== undefined && attempt !== this.currentOfferId) return;
    const body: PostSignalingBody = {
      kind,
      senderPeerId: proof.peerId,
      senderPub: this.config.localPub,
      recipientPub: this.config.otherPub,
      signalCiphertext,
      timestamp: proof.timestamp,
      payloadHash: proof.payloadHash,
      signature: proof.signature,
      nonce: proof.nonce,
    };
    await this.signaling.post(this.config.conversationId, body, attempt);
  }

  ensureConnected(timeoutMs = P2P_WEBRTC_CONNECT_TIMEOUT_MS, options: { requestOffer?: boolean } = {}): Promise<void> {
    if (this._state === 'connected') return Promise.resolve();
    // Never hand back a finished attempt for a session that has since failed.
    if (this.connectPromise && this._state !== 'failed') return this.connectPromise;

    // Fail fast while still inside the post-failure cooldown: a peer that was
    // unreachable a moment ago is very unlikely to have become reachable in the
    // last few seconds, and the caller's offline-mailbox fallback already covers
    // this message. Retrying a fresh full-length ICE/DTLS cycle on every send would
    // otherwise turn "send while peer unreachable" into a repeated multi-second hang.
    if (
      this.config.failFastAfterFailure === true &&
      this._state === 'failed' &&
      this.lastFailedAt !== null &&
      Date.now() - this.lastFailedAt < P2P_WEBRTC_RETRY_COOLDOWN_MS
    ) {
      return Promise.reject(new Error('WebRTC connection timeout (cooldown after recent failure)'));
    }

    if (this._state === 'failed') {
      this.resetTransport();
    }

    // A standby session's first attempt asks too: the initiator may be on standby, waiting for it.
    this.disposed = false; // Nearby may reopen this cached session after releasing its old link.
    const requestOffer = !this.config.isInitiator
      && (options.requestOffer ?? (this.hasStarted || this.config.standbyAfterFailure === true));
    this.hasStarted = true;
    const attempt = new Promise<void>((resolve, reject) => {
      let settled = false;
      let check: ReturnType<typeof setInterval> | undefined;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (check) clearInterval(check);
        this.stateListeners.delete(connected);
        if (this.cancelConnectAttempt === cancel) this.cancelConnectAttempt = null;
        if (error) reject(error);
        else resolve();
      };
      // It ends the moment it connects. The look every 200 ms below (later still in a busy page) could
      // come after such a link was lost again: it then counted as never made, and closing it ended
      // the listening for the other side's next signals too (BUG-46).
      const connected = (state: P2PConnectionState) => { if (state === 'connected') finish(); };
      this.stateListeners.add(connected);
      const cancel = (error = new Error('WebRTC connection replaced')) => finish(error);
      let graceGiven = false;
      const onTimeout = () => {
        if (this._state !== 'connected') {
          const ice = this.attemptIce;
          // Both descriptions applied and ICE still checking pairs: this attempt is getting there.
          // Two phones on mobile data reach each other only through the TURN relay, and the answer
          // alone could take 2–6 s to arrive (the phone node's WebRTC gathered every candidate first),
          // so their checks were cut off at 10 s on every attempt and both sides restarted out of
          // step: a first Talk took up to 94 s, or never arrived (native-app/29, 2026-12-09).
          // Nor is one cut off whose ICE has connected and whose channel is about to open: two such
          // cuts in a row made a first Talk take 24 s (BUG-2, 2026-12-24).
          if (!graceGiven && this.pc?.signalingState === 'stable' && ['checking', 'connected', 'completed'].includes(this.pc.iceConnectionState)) {
            graceGiven = true;
            this.step(`given more time, ice ${this.pc.iceConnectionState}`);
            timer = setTimeout(onTimeout, P2P_WEBRTC_CHECKING_GRACE_MS);
            (timer as { unref?: () => void }).unref?.();
            return;
          }
          const counts = (map: Record<string, number>) => Object.entries(map).map(([kind, n]) => `${kind} ${n}`).join(', ') || 'nothing';
          console.info(`[p2p] ${this.config.conversationId.slice(-8)} connect attempt timed out (${this.config.isInitiator ? 'offering' : 'answering'} side): ice servers ${ice.servers || 'none'}, local candidates ${[...ice.local].join('/') || 'none'}, remote candidates ${[...ice.remote].join('/') || 'none'}; sent ${counts(ice.sent)}; received ${counts(ice.received)}; steps ${ice.steps.join(', ') || 'none'} (ice ${this.pc?.iceConnectionState ?? 'no connection'}, signaling ${this.pc?.signalingState ?? '-'})`);
          finish(new Error('WebRTC connection timeout'));
          this.setState('failed');
          // Free the leaked RTCPeerConnection now; otherwise failed attempts pile up against
          // Chromium's per-renderer connection cap (see closeTransport).
          this.closeTransport();
        }
      };
      let timer = setTimeout(onTimeout, timeoutMs);
      (timer as { unref?: () => void }).unref?.();
      this.cancelConnectAttempt = cancel;

      void this.start()
        .then(() => {
          if (settled) return;
          if (this._state === 'connected') finish();
          else {
            check = setInterval(() => {
              if (this._state === 'connected') {
                finish();
              } else if (this._state === 'failed') {
                finish(new Error('WebRTC connection failed'));
                this.closeTransport();
              }
            }, 200);
          }
        })
        .catch((err) => {
          finish(err);
        });
    });

    this.connectPromise = attempt;
    void attempt.catch(() => {
      if (this.connectPromise === attempt) this.connectPromise = null;
    });
    // Cached Nearby sessions reopen through ensureConnected after idle disposal, not just
    // reconnect(). The answerer needs a fresh offer in both cases: old signals are deduplicated
    // and the initiator may still consider its old connection live. A coordinated switch or
    // rebuild for an offer already received explicitly suppresses this request.
    if (requestOffer) {
      const request: SignalPayload = { type: 'restart', requestId: `restart_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`, at: hubTime(), seen: this.latestRemoteOfferId };
      void this.postSignal('connection-state', request).catch(() => undefined);
    }
    return attempt;
  }

  /**
   * Close and release the RTCPeerConnection/DataChannel without changing state. A failed or
   * timed-out attempt MUST call this: a leaked RTCPeerConnection is never garbage-collected
   * while open, and Chromium caps concurrent connections (~500/renderer). In a many-peer mesh
   * (find-similar: 10 browsers × 9 peers, with retries) failed sessions that don't close their
   * pc accumulate until "Cannot create so many PeerConnections", which then freezes the page.
   */
  private closeTransport(cancelError?: Error): void {
    this.transportGeneration += 1;
    this.pathMove.stop();
    // Nearby releases idle links and can immediately reopen the cached session. Retire both
    // timers with the old attempt: otherwise its timeout closes the replacement connection.
    this.cancelConnectAttempt?.(cancelError);
    this.stopPolling?.();
    this.stopPolling = null;
    // Detach first: a discarded channel's onclose fires asynchronously and would otherwise mark
    // the *next* connection attempt failed (seen on the Wi-Fi Direct relay switch, reconnect()).
    if (this.dc) { this.dc.onopen = null; this.dc.onmessage = null; this.dc.onclose = null; this.dc.onerror = null; }
    if (this.pc) { this.pc.onicecandidate = null; this.pc.onconnectionstatechange = null; this.pc.oniceconnectionstatechange = null; this.pc.ondatachannel = null; }
    try { this.dc?.close(); } catch { /* already closed */ }
    try { this.pc?.close(); } catch { /* already closed */ }
    this.dc = null;
    this.pc = null;
    this.remoteDescriptionSet = false;
    this.applyingRemoteAnswer = false;
    this.currentOfferId = null;
    this.remoteAnswerAt = 0;
    this.offerPostedAt = 0;
    this.takenAnswer = null;
    this.answeredAnewAt = 0;
    this.pendingRemoteIce = [];
  }

  private resetTransport(cancelError?: Error): void {
    this.closeTransport(cancelError);
    this.setState('idle');
  }

  private resetSecureSession(): void {
    this.secureGeneration += 1;
    this.handshakeQueue = Promise.resolve();
    this.clearSecureHandshakeWatchdog();
    this.localHandshakePayload = null;
    this.pendingRemoteHandshake = null;
    this.remoteHandshakePayload = null;
    this.secureOffer = null;
    this.secureSessionKey = null;
    this.secureSessionId = null;
    this.secureSessionConfirmed = false;
    this.secureConfirmSent = false;
    this.derivedFromRemoteOffer = null;
    this.answeredOtherSessions.clear();
    this.pendingEncryptedFrames.splice(0);
    this.ledgerLocalSent = false;
    this.ledgerRemoteReceived = false;
    this.ledgerReady = false;
    this.dataChannelNonces.clear();
  }

  /** Listen for the other side's next dial while no attempt runs (standbyAfterFailure). */
  private enterStandby(): void {
    if (this.disposed || this.stopStandby || this._state !== 'failed') return;
    if (this.attemptFromStandby) {
      this.attemptFromStandby = false;
      this.standbyFailures += 1;
      this.standbyQuietUntil = Date.now()
        + Math.min(P2P_STANDBY_FIRST_QUIET_MS * 2 ** (this.standbyFailures - 1), P2P_STANDBY_MAX_QUIET_MS);
    }
    this.standbySince = Date.now();
    const relay = new HttpRelaySignaler(this.config.apiBase, () => (
      Date.now() - this.standbySince < P2P_STANDBY_FAST_FOR_MS ? P2P_STANDBY_POLL_MS : P2P_STANDBY_SLOW_POLL_MS));
    const listeners = new CompositeSignalingTransport([
      new GunPubSubSignaler(this.config.gun, this.config.localPub, this.config.otherPub, this.config.conversationId),
      relay,
    ]);
    this.standbySignals = listeners;
    // The other side usually dials again within a moment of the loss.
    if (this.lostLiveLink) listeners.hurry(P2P_LOOK_FOR_OFFER_MS);
    this.stopStandby = listeners.startPolling(this.config.conversationId, this.config.localPub, (envelope, raw) => {
      const payload = raw as SignalPayload;
      if (!this.stopStandby || this._state === 'connecting' || this._state === 'connected') return;
      if (Date.now() < this.standbyQuietUntil) return;
      if (this.config.isInitiator) {
        if (payload?.type !== 'restart' || this.handledRestarts.has(payload.requestId)) return;
        if (!Number.isFinite(payload.at) || Math.abs(hubTime() - payload.at) > RESTART_REQUEST_MAX_AGE_MS) return;
        this.handledRestarts.add(payload.requestId);
      } else {
        if (payload?.type !== 'offer') return;
        const sentAt = Date.parse(envelope.timestamp);
        if (!Number.isFinite(sentAt) || Math.abs(hubTime() - sentAt) > P2P_STANDBY_OFFER_MAX_AGE_MS) return;
      }
      this.leaveStandby();
      this.attemptFromStandby = true;
      this.lastFailedAt = null; // the other side is dialling now: no cooldown
      // As the answerer, ask for a fresh offer: this one was consumed here, and its attempt may
      // already be over.
      void this.ensureConnected(P2P_WEBRTC_CONNECT_TIMEOUT_MS, { requestOffer: true }).catch(() => undefined);
    });
  }

  private leaveStandby(): void {
    const stop = this.stopStandby;
    this.stopStandby = null;
    this.standbySignals = null;
    stop?.();
  }

  /** On standby between attempts (tests, diagnostics). */
  isOnStandby(): boolean { return this.stopStandby !== null; }

  private async start(): Promise<void> {
    if (this._state === 'connecting' || this._state === 'connected') return;
    this.leaveStandby();
    this.seekPathWhenUp = false;
    const generation = this.transportGeneration;
    this.resetSecureSession();
    this.setState('connecting');

    // Create AND FULLY WIRE the RTCPeerConnection before subscribing to signaling.
    // resolveIceServers() is async (even though it resolves synchronously-fast in E2E), which
    // left a real window where startPolling()'s Gun subscription was already live but `this.pc`
    // (and its handlers, including the answerer's `ondatachannel`) were still unset — a peer
    // whose own offer/answer/ice arrived in that window hit handleRemoteSignal's `if (!this.pc)
    // return` guard and was silently dropped with no error and no retry. Confirmed via e2e: on a
    // reconnect attempt, the initiator's offer (posted fast on retry, since resolveIceServers'
    // result is cached) reached the answerer before the answerer's own `await
    // resolveIceServers()` had assigned `this.pc`, permanently stalling both sides' DM channel.
    const iceConfig: RTCConfiguration = this.iceConfigOverride ?? {
      iceServers: await resolveIceServers(this.config.apiBase),
      ...(relayOnlyTest() ? { iceTransportPolicy: 'relay' } : {}),
    };
    if (generation !== this.transportGeneration) return;
    const pc = this.pc = new RTCPeerConnection(iceConfig);
    this.attemptIce = { servers: iceServerKinds(iceConfig.iceServers), local: new Set(), remote: new Set(), sent: {}, received: {}, steps: [], started: Date.now() };
    pc.onicecandidate = (event) => {
      if (this.pc !== pc) return;
      if (!event.candidate) return;
      if (this.pathMove.takes(pc, event.candidate.toJSON())) return;
      this.noteAddress('local', event.candidate.candidate);
      void this.postSignal('ice-candidate', {
        type: 'ice',
        candidate: event.candidate.toJSON(),
        ...(this.currentOfferId ? { offerId: this.currentOfferId } : {}),
      }).catch(() => undefined);
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const cs = pc.connectionState;
      const waitMs = cs === 'disconnected' ? this.pathMove.mayComeBackMs(pc) : 0;
      if (waitMs > 0) {
        setTimeout(() => { if (this.pc === pc && pc.connectionState === 'disconnected') pc.onconnectionstatechange?.(new Event('connectionstatechange')); }, waitMs + 50);
        return;
      }
      if (cs === 'connected') {
        this.markTransportConnected();
      } else if (cs === 'failed' || cs === 'closed' || cs === 'disconnected') {
        if (this._state === 'connected') console.info(`[p2p] ${this.config.conversationId.slice(-8)} lost ${Date.now() - this.connectedSince} ms after it connected: ${cs}`);
        this.setState('failed');
        this.connectPromise = null;
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const ice = pc.iceConnectionState;
      if (ice === 'connected' || ice === 'completed') {
        this.step(`ice ${ice}`);
        this.markTransportConnected();
      } else if (ice === 'failed') {
        this.setState('failed');
        this.connectPromise = null;
      }
    };
    if (!this.config.isInitiator) {
      pc.ondatachannel = (event) => {
        if (this.pc !== pc) return;
        this.dc = event.channel;
        this.attachDataChannel(this.dc);
      };
    }

    this.listenForSignals(pc);

    if (this.config.isInitiator) {
      this.dc = pc.createDataChannel('iinpublic-dm', { ordered: true });
      this.attachDataChannel(this.dc);
      const offerId = this.currentOfferId = `offer_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const offer = await pc.createOffer();
      this.step('offer made');
      if (this.pc !== pc) return;
      await pc.setLocalDescription(offer);
      this.step('offer set');
      if (this.pc !== pc) return;
      // The candidates known by now go in the SDP; the others follow one by one (`onicecandidate`).
      this.offerPostedAt = Date.now();
      await this.postSignal('offer', { type: 'offer', sdp: pc.localDescription ?? offer, offerId });
    }
  }

  private listenForSignals(pc: RTCPeerConnection): void {
    this.stopPolling = this.signaling.startPolling(
      this.config.conversationId,
      this.config.localPub,
      async (envelope, payload) => {
        if (this.pc !== pc) return;
        const kind = String((payload as SignalPayload)?.type ?? 'unknown');
        this.attemptIce.received[kind] = (this.attemptIce.received[kind] ?? 0) + 1;
        // A signal this connection cannot take fails only itself: the attempt's timeout and the
        // next dial recover, where a throw here went unhandled.
        await this.handleRemoteSignal(payload as SignalPayload, Date.parse(envelope.timestamp))
          .catch((error) => console.warn(`[p2p] ${this.config.conversationId}: ${(payload as SignalPayload)?.type} signal not applied: ${String(error)}`));
      },
    );
  }

  private async sendHandshake(): Promise<void> {
    if (!this.config.localPair) return;
    const generation = this.secureGeneration;
    if (!this.secureOffer) {
      const offer = await generateSecureSessionOffer();
      if (generation !== this.secureGeneration) return;
      this.secureOffer ??= offer;
    }
    const peerId = await derivePeerIdFromPub(this.config.localPub);
    if (generation !== this.secureGeneration) return;
    const localBuildTrustCredential = this.config.getBuildTrustCredential?.();
    const payload = buildHandshakePayload({
      peerId,
      userId: this.config.localUserId,
      publicKey: this.config.localPub,
      ...(this.config.localPair.epub ? { epub: this.config.localPair.epub } : {}),
      secureSession: this.secureOffer.offer,
      appVersion: readNativeHostInfo().version,
      ...(localBuildTrustCredential ? { buildTrustCredential: localBuildTrustCredential } : {}),
    });
    this.localHandshakePayload = payload;
    const frame: HandshakeWirePayload = { type: 'handshake', payload };
    this.handshakeSent = this.sendSignedHandshake(frame);
    await this.handshakeSent;
    if (generation !== this.secureGeneration) return;
    if (this.pendingRemoteHandshake) {
      const remote = this.pendingRemoteHandshake;
      this.pendingRemoteHandshake = null;
      await this.acceptRemoteHandshake(remote, generation);
    }
  }

  private async handleHandshake(payload: unknown, signedPub: string, signedPeerId: string): Promise<void> {
    const generation = this.secureGeneration;
    const validation = validateHandshakePayload(payload);
    if (!validation.ok) return this.failSecureHandshake(validation.reason);
    const remote = validation.payload;
    const derivedPeerId = await derivePeerIdFromPub(remote.publicKey);
    if (generation !== this.secureGeneration) return;
    if (
      remote.userId !== this.config.otherUserId ||
      remote.publicKey !== this.config.otherPub ||
      remote.publicKey !== signedPub ||
      remote.peerId !== signedPeerId ||
      derivedPeerId !== signedPeerId
    ) {
      return this.failSecureHandshake('handshake identity does not match the signed DataChannel peer');
    }
    let pinnedPub: string | undefined;
    try {
      pinnedPub = await contactIdentityResolver?.(this.config.localUserId, this.config.otherUserId);
    } catch {
      // Fail closed and visibly: an unhandled throw here used to leave the session "connected"
      // with no encrypted key, so every send waited out the handshake timeout forever.
      if (generation !== this.secureGeneration) return;
      return this.failSecureHandshake('contact identity lookup failed');
    }
    // The lookup can be slow on phones; a reconnect meanwhile made this handshake stale.
    if (generation !== this.secureGeneration) return;
    if (!pinnedIdentityAccepts(pinnedPub, remote.publicKey)) {
      return this.failSecureHandshake('contact identity key changed');
    }
    if (!this.localHandshakePayload) {
      this.pendingRemoteHandshake = remote;
      return;
    }
    await this.acceptRemoteHandshake(remote, generation);
  }

  private async acceptRemoteHandshake(remote: P2PHandshakePayload, generation: number): Promise<void> {
    if (generation !== this.secureGeneration) return;
    if (!this.localHandshakePayload || !this.secureOffer) return;
    const result = negotiateProtocol(this.localHandshakePayload, remote);
    this.handshakeDiagnostics = {
      ...buildHandshakeDiagnostics(this.localHandshakePayload, remote, result),
      buildTrust: this.computeBuildTrust(remote),
    };
    this.maybeNotifyVersionMismatch(!result.ok && result.tooOld === true);
    if (!result.ok && result.tooOld) {
      // Mine arrives first: from it their app sees that it is the older one and says so.
      await this.handshakeSent.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, TOO_OLD_GOODBYE_MS));
      if (generation !== this.secureGeneration) return;
    }
    if (!result.ok || result.selectedProtocol !== 'iinpublic-p2p-v2') {
      return this.failSecureHandshake(result.ok ? 'encrypted protocol required' : result.reason);
    }
    this.remoteHandshakePayload = remote;
    const remoteOffer = JSON.stringify(remote.secureSession);
    if (this.secureSessionKey) {
      // Two keys from two different offers of theirs: the two sides never agree on a session and
      // drop each other's frames until the 15 s watchdog, then often again on the next connection
      // (native-app/12 after a fresh install, release attempt 11: `encrypted-other-session`).
      // Until the session is confirmed, their newest signed handshake wins.
      if (remoteOffer === this.derivedFromRemoteOffer) {
        // The same handshake again: they dropped my confirm (they had derived another session).
        if (this.secureSessionId) {
          await this.sendEncryptedFrame({ type: 'secure-confirm', sessionId: this.secureSessionId }, true).catch(() => undefined);
        }
        return;
      }
      if (this.secureSessionConfirmed) return;
      this.secureSessionKey = null;
      this.secureSessionId = null;
      this.secureConfirmSent = false;
    }
    try {
      const derived = await deriveSecureSession({
        conversationId: this.channelId(),
        privateKey: this.secureOffer.privateKey,
        local: {
          userId: this.localHandshakePayload.userId,
          publicKey: this.localHandshakePayload.publicKey,
          ...this.localHandshakePayload.secureSession,
        },
        remote: {
          userId: remote.userId,
          publicKey: remote.publicKey,
          ...remote.secureSession,
        },
      });
      if (generation !== this.secureGeneration) return;
      this.secureSessionKey = derived.key;
      this.secureSessionId = derived.sessionId;
      this.derivedFromRemoteOffer = remoteOffer;
      if (!this.secureConfirmSent) {
        this.secureConfirmSent = true;
        await this.sendEncryptedFrame({ type: 'secure-confirm', sessionId: derived.sessionId }, true);
      }
      const pending = this.pendingEncryptedFrames.splice(0);
      for (const wire of pending) await this.handleEncryptedChannelFrame(wire);
    } catch {
      if (generation !== this.secureGeneration) return;
      this.failSecureHandshake('could not derive encrypted session');
    }
  }

  private failSecureHandshake(reason: string): void {
    this.lastSecureFailure = reason;
    if (this.localHandshakePayload) {
      this.handshakeDiagnostics = {
        ...buildHandshakeDiagnostics(this.localHandshakePayload, this.remoteHandshakePayload, null),
        handshakeState: 'failed',
        failureReason: reason,
      };
    }
    this.setState('failed');
    // A stale resolved attempt would make ensureConnected() report success on a dead session.
    this.connectPromise = null;
    this.clearSecureHandshakeWatchdog();
    this.closeTransport();
  }

  private clearSecureHandshakeWatchdog(): void {
    if (this.secureHandshakeWatchdog) clearTimeout(this.secureHandshakeWatchdog);
    this.secureHandshakeWatchdog = null;
  }

  private async waitForSecureSession(generation = this.secureGeneration): Promise<void> {
    const started = Date.now();
    while (!this.disposed && generation === this.secureGeneration && !this.secureSessionConfirmed
      && Date.now() - started < P2P_WEBRTC_CONNECT_TIMEOUT_MS) {
      if (this._state === 'failed') throw new Error('Encrypted P2P handshake failed');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (this.disposed || generation !== this.secureGeneration) throw new Error('Encrypted P2P session ended');
    if (!this.secureSessionConfirmed) throw new Error('Encrypted P2P handshake timeout');
  }

  /** Scenario 2 (§16): evaluates the REMOTE peer's presented buildTrustCredential (if any) into
   * one of the four trust labels — see official-build-credential.ts's evaluateBuildTrust for the
   * decision logic. Always resolves to 'unverified-build' if this session's config doesn't carry
   * the official-identity/verifier-key context (officialApplicationId etc. are all optional on
   * P2PSessionConfig), which is the correct behavior for any call site that hasn't wired scenario
   * 2 in yet, not a bug. */
  private computeBuildTrust(remote: P2PHandshakePayload): BuildTrustLabel {
    if (!this.config.officialApplicationId || !this.config.officialSigningIdentityHash || !this.config.lookupVerifierKey) {
      return 'unverified-build';
    }
    return evaluateBuildTrust({
      credential: remote.buildTrustCredential,
      remotePublicKey: remote.publicKey,
      officialApplicationId: this.config.officialApplicationId,
      officialSigningIdentityHash: this.config.officialSigningIdentityHash,
      lookupVerifierKey: this.config.lookupVerifierKey,
      verifySignature: verifyOfficialBuildCredentialSignature,
    });
  }

  /** REQ (scenario 1, 2026-09-29): tell the local user once per session when a P2P peer's
   * handshake reveals a different app version — upgrade reminder if we're older, a feature-
   * compatibility heads-up if we're newer. Fires at most once per live session (see
   * versionMismatchNotified); listeners (app.ts) decide how/whether to surface it. */
  private maybeNotifyVersionMismatch(tooOld: boolean): void {
    if (this.versionMismatchNotified) return;
    const diagnostics = this.handshakeDiagnostics;
    if (!diagnostics?.remoteAppVersion) return;
    const direction = tooOld ? 'remote-too-old' : diagnostics.versionMismatch;
    if (direction === 'same' || direction === 'unknown') return;
    this.versionMismatchNotified = true;
    const event: P2PVersionMismatchEvent = {
      conversationId: this.config.conversationId,
      otherUserId: this.config.otherUserId,
      localVersion: diagnostics.localAppVersion,
      remoteVersion: diagnostics.remoteAppVersion,
      direction,
    };
    versionMismatchListeners.forEach((listener) => listener(event));
  }

  private attachDataChannel(channel: RTCDataChannel): void {
    this.channelConversationId = this.config.conversationId;
    channel.onopen = () => {
      if (this.disposed || this.dc !== channel) return;
      const generation = this.secureGeneration;
      this.step('channel open');
      // Where a link's time went, also when it worked: a slow first Talk could not be explained from
      // the failed attempts alone (BUG-2).
      console.info(`[p2p] ${this.config.conversationId.slice(-8)} connected (${this.config.isInitiator ? 'offering' : 'answering'} side): ${this.attemptIce.steps.join(', ')}`);
      this.setState('connected');
      // The kinds of address only, never the addresses: whether two phones met directly or by relay.
      void this.getSelectedCandidatePair().then((pair) => {
        if (pair) console.info(`[p2p] ${this.config.conversationId.slice(-8)} path: my ${pair.localType ?? '?'}, their ${pair.remoteType ?? '?'}`);
      });
      this.clearSecureHandshakeWatchdog();
      this.secureHandshakeWatchdog = setTimeout(() => {
        this.secureHandshakeWatchdog = null;
        if (this.dc === channel && !this.secureSessionConfirmed) {
          this.failSecureHandshake('encrypted handshake not confirmed');
        }
      }, P2P_SECURE_HANDSHAKE_TIMEOUT_MS);
      void this.sendHandshake()
        .then(() => this.waitForSecureSession(generation))
        .then(() => this.sendLedgerState())
        .then(() => this.sendConversationControlSnapshot())
        .then(() => this.sendSyncDigest())
        .catch(() => undefined);
    };
    channel.binaryType = 'arraybuffer';
    channel.onmessage = (event) => {
      try {
        const parsed = readWire(event.data);
        if (parsed.type === 'encrypted-frame') void this.handleEncryptedChannelFrame(parsed);
        else {
          this.handshakeQueue = this.handshakeQueue
            .then(() => (this.dc === channel ? this.handleSignedChannelFrame(parsed) : undefined))
            .catch(() => undefined);
        }
      } catch {
        // ignore malformed frames
      }
    };
    channel.onclose = () => {
      this.setState('failed');
      this.connectPromise = null;
    };
    channel.onerror = () => {
      this.setState('failed');
      this.connectPromise = null;
    };
  }

  /**
   * Phase 5: on connect, advertise the local message-id digest so the peer can backfill
   * any messages we're missing directly over the DataChannel (no hub relay). Guarded +
   * isolated: a no-op without the hook, and errors never disturb the DM channel.
   */
  private async sendSyncDigest(): Promise<void> {
    if (!this.config.getLocalMessageDigest) return;
    try {
      const messageIds = await this.config.getLocalMessageDigest();
      const had = await this.config.getErasedMessageMarks?.() ?? [];
      await this.sendChannelFrame({
        type: 'sync-digest',
        conversationId: this.config.conversationId,
        messageIds: messageIds ?? [],
        ...(had.length ? { had } : {}),
      });
    } catch (err) {
      console.warn(`P2P sync-digest send failed for ${this.config.conversationId}:`, err);
    }
  }

  private async sendConversationControlSnapshot(): Promise<void> {
    if (!this.config.getConversationControlSnapshot) return;
    try {
      const metadata = await this.config.getConversationControlSnapshot();
      if (metadata) await this.sendChannelFrame({ type: 'conversation-control', metadata });
    } catch (err) {
      console.warn(`P2P conversation-control send failed for ${this.config.conversationId}:`, err);
    }
  }

  /**
   * Phase 5: re-advertise our digest after a gap is detected (an incoming DM references a
   * `prevSeen` we don't hold) so the peer backfills the missing middle. Debounced to
   * coalesce a burst of out-of-order frames into a single digest. Strictly additive +
   * guarded: a no-op without the digest hook, and never throws into the DM path.
   */
  private scheduleReDigest(): void {
    if (!this.config.getLocalMessageDigest) return;
    if (this.reDigestTimer) return;
    this.reDigestTimer = setTimeout(() => {
      this.reDigestTimer = null;
      void this.sendSyncDigest();
    }, 250);
  }

  /** Phase 5: peer sent its digest → backfill the messages it is missing as `dm` frames. */
  private async handleSyncDigest(frame: SyncDigestWirePayload): Promise<void> {
    if (!this.config.getMessagesForBackfill || frame.conversationId !== this.config.conversationId) return;
    try {
      const missing = await this.config.getMessagesForBackfill(frame.messageIds ?? [], Array.isArray(frame.had) ? frame.had : []);
      for (const wire of missing) {
        await this.sendChannelFrame({ type: 'dm', message: { ...wire, transport: wire.transport ?? 'direct-p2p' } });
      }
    } catch (err) {
      console.warn(`P2P sync backfill failed for ${this.config.conversationId}:`, err);
    }
  }

  private async sendSignedHandshake(frame: HandshakeWirePayload): Promise<void> {
    if (!this.config.localPair) throw new Error('P2P DataChannel frames require a SEA signing pair');
    const channel = this.dc;
    if (!channel || channel.readyState !== 'open') throw new Error('DataChannel not open');
    const proof = await createSignedP2PEnvelopeProof({
      pair: this.config.localPair,
      payload: p2pDataChannelSigningPayload({
        conversationId: this.channelId(),
        frame,
      }),
    });
    const signed: SignedChannelWirePayload = {
      type: 'signed-frame',
      peerId: proof.peerId,
      pub: this.config.localPub,
      timestamp: proof.timestamp,
      nonce: proof.nonce,
      payloadHash: proof.payloadHash,
      signature: proof.signature,
      frame,
    };
    // Signing took a moment: a handshake for a replaced channel must not go out on the new one.
    if (this.dc !== channel) throw new Error('DataChannel replaced');
    channel.send(JSON.stringify(signed));
  }

  private async sendEncryptedFrame(
    frame: ChannelFramePayload | SecureConfirmPayload,
    allowBeforeConfirmation = false,
  ): Promise<void> {
    if (!this.config.localPair) throw new Error('P2P DataChannel frames require a SEA signing pair');
    if (!this.dc || this.dc.readyState !== 'open') throw new Error('DataChannel not open');
    if (!allowBeforeConfirmation) await this.waitForSecureSession();
    // Read once: a new session derived while this one encrypts must not relabel the frame.
    const channel = this.dc;
    const key = this.secureSessionKey;
    const sessionId = this.secureSessionId;
    if (!key || !sessionId) throw new Error('Encrypted P2P session not derived');
    // What makes up nearly all bytes: Talks and files (`packed-frame.ts`).
    const packed = (frame.type === 'mesh' || frame.type === 'attach-chunk') && !!this.remoteHandshakePayload?.features.includes('packed-frames');
    const encrypted = await encryptSecureSessionJson(key, sessionId, frame, packed);
    const signedBody = {
      type: 'encrypted-payload',
      sessionId,
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
    };
    const proof = await createSignedP2PEnvelopeProof({
      pair: this.config.localPair,
      payload: p2pDataChannelSigningPayload({
        conversationId: this.channelId(),
        frame: signedBody,
      }),
    });
    const wire: EncryptedChannelWirePayload = {
      type: 'encrypted-frame',
      peerId: proof.peerId,
      pub: this.config.localPub,
      timestamp: proof.timestamp,
      nonce: proof.nonce,
      payloadHash: proof.payloadHash,
      signature: proof.signature,
      sessionId,
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
    };
    if (this.dc !== channel) throw new Error('DataChannel replaced');
    if (!packed) return channel.send(JSON.stringify(wire));
    const { ciphertext, ...head } = wire;
    channel.send(packedFrame(head, base64UrlToBytes(ciphertext)));
  }

  private async sendChannelFrame(frame: ChannelFramePayload): Promise<void> {
    if (frame.type === 'handshake') return this.sendSignedHandshake(frame);
    return this.sendEncryptedFrame(frame);
  }

  private async handleSignedChannelFrame(parsed: SignedChannelWirePayload): Promise<void> {
    if (parsed?.type !== 'signed-frame' || !parsed.frame) return this.drop('signed-malformed');
    if (parsed.pub !== this.config.otherPub) return this.drop('signed-foreign-pub');
    const verification = await verifySignedP2PEnvelopeProof({
      proof: {
        peerId: parsed.peerId,
        pub: parsed.pub,
        timestamp: parsed.timestamp,
        nonce: parsed.nonce,
        payloadHash: parsed.payloadHash,
        signature: parsed.signature,
      },
      payload: p2pDataChannelSigningPayload({
        conversationId: this.channelId(),
        frame: parsed.frame,
      }),
      nonceCache: this.dataChannelNonces,
    });
    if (!verification.ok) return this.drop('signed-unverified');
    if (parsed.frame.type === 'handshake') {
      await this.handleHandshake(parsed.frame.payload, parsed.pub, parsed.peerId);
    }
    // Plaintext application frames are a protocol downgrade and are always discarded.
  }

  private async handleEncryptedChannelFrame(parsed: EncryptedChannelWirePayload): Promise<void> {
    if (
      parsed?.type === 'encrypted-frame' &&
      parsed.pub === this.config.otherPub &&
      !this.secureSessionKey &&
      this.pendingEncryptedFrames.length < 8
    ) {
      this.pendingEncryptedFrames.push(parsed);
      return;
    }
    if (parsed?.type !== 'encrypted-frame') return this.drop('encrypted-malformed');
    if (parsed.pub !== this.config.otherPub) return this.drop('encrypted-foreign-pub');
    const key = this.secureSessionKey;
    const sessionId = this.secureSessionId;
    if (!key || !sessionId) return this.drop('encrypted-before-key');
    if (parsed.sessionId !== sessionId) {
      this.drop('encrypted-other-session');
      // They derived their key from an offer of mine that is not my current one: send my current
      // handshake again so they derive the same session I did (once per session id of theirs).
      if (!this.secureSessionConfirmed && this.localHandshakePayload && !this.answeredOtherSessions.has(parsed.sessionId)) {
        this.answeredOtherSessions.add(parsed.sessionId);
        void this.sendSignedHandshake({ type: 'handshake', payload: this.localHandshakePayload }).catch(() => undefined);
      }
      // Or mine is the stale key and their current handshake is still being checked: keep the frame
      // (their confirm comes only once or twice) for after the next key, which verifies it then.
      if (!this.secureSessionConfirmed) {
        if (this.pendingEncryptedFrames.length >= 8) this.pendingEncryptedFrames.shift();
        this.pendingEncryptedFrames.push(parsed);
      }
      return;
    }
    const signedBody = {
      type: 'encrypted-payload',
      sessionId: parsed.sessionId,
      iv: parsed.iv,
      ciphertext: parsed.ciphertext,
    };
    const verification = await verifySignedP2PEnvelopeProof({
      proof: {
        peerId: parsed.peerId,
        pub: parsed.pub,
        timestamp: parsed.timestamp,
        nonce: parsed.nonce,
        payloadHash: parsed.payloadHash,
        signature: parsed.signature,
      },
      payload: p2pDataChannelSigningPayload({
        conversationId: this.channelId(),
        frame: signedBody,
      }),
      nonceCache: this.dataChannelNonces,
    });
    if (!verification.ok) return this.drop('encrypted-unverified');
    let frame: ChannelFramePayload | SecureConfirmPayload;
    try {
      frame = await decryptSecureSessionJson<ChannelFramePayload | SecureConfirmPayload>(
        key,
        sessionId,
        { iv: parsed.iv, ciphertext: parsed.ciphertext },
      );
    } catch {
      return this.drop('encrypted-undecryptable');
    }
    if (frame.type === 'secure-confirm') {
      if (frame.sessionId !== this.secureSessionId) return this.drop('confirm-other-session');
      this.secureSessionConfirmed = true;
      this.clearSecureHandshakeWatchdog();
      if (this.seekPathWhenUp) void this.seekFreePath().catch(() => undefined);
      return;
    }
    if (!this.secureSessionConfirmed || frame.type === 'handshake') return;
    if (frame.type === 'path') return this.pathMove.receive(frame.move);
    if (frame.type === 'ledger-state') {
      await this.handleLedgerState(frame.feeds || {});
      return;
    }
    if (frame.type === 'ledger-sync-request') {
      this.sendLedgerState();
      return;
    }
    if (frame.type === 'ledger-events') {
      const events = Array.isArray(frame.events) ? frame.events : [];
      // Do not become a third-party ledger relay: this authenticated channel may carry
      // only events authored by the peer whose identity signed the outer frame.
      if (events.some((event) => event?.pubkey !== this.config.otherPub)) return;
      await this.config.onRemoteLedgerEvents?.(
        this.config.otherUserId,
        events,
      );
      return;
    }
    if (frame.type === 'link-upgrade') {
      await this.onLinkUpgradeMessage?.(frame.message);
      return;
    }
    if (frame.type === 'mesh') {
      await this.config.onRemoteMeshFrame?.(this.config.otherUserId, frame.frame);
      return;
    }
    if (frame.type === 'sync-digest') {
      await this.handleSyncDigest(frame);
      return;
    }
    if (frame.type === 'attach-request') {
      await this.handleAttachRequest(frame.cid, frame.from);
      return;
    }
    if (frame.type === 'attach-chunk') {
      this.handleAttachChunk(frame);
      return;
    }
    if (frame.type === 'conversation-control') {
      if (!frame.metadata || typeof frame.metadata !== 'object') return;
      await this.config.onRemoteConversationControl?.(
        this.config.otherUserId,
        frame.metadata,
      );
      return;
    }
    if (frame.type === 'dm-ack') {
      if (typeof frame.id === 'string' && frame.id) this.noteDmAck(frame.id);
      return;
    }
    if (frame.type !== 'dm' || !('message' in frame) || !frame.message) return;
    await this.receiveDm(frame.message);
  }

  private noteDmAck(id: string): void {
    this.dmAcked.add(id);
    if (this.dmAcked.size > 500) this.dmAcked.delete(this.dmAcked.values().next().value as string);
    for (const resolve of this.dmAckWaiters.get(id) ?? []) resolve(true);
    this.dmAckWaiters.delete(id);
  }

  /** Whether the peer acknowledged this DM (stored it) within `timeoutMs`; false at once if the link is lost. */
  waitForDmAck(id: string, timeoutMs: number): Promise<boolean> {
    if (this.dmAcked.has(id)) return Promise.resolve(true);
    if (this._state === 'failed') return Promise.resolve(false);
    return new Promise((resolve) => {
      const waiters = this.dmAckWaiters.get(id) ?? [];
      const done = (acked: boolean) => {
        clearTimeout(timer);
        const left = (this.dmAckWaiters.get(id) ?? []).filter((waiter) => waiter !== done);
        if (left.length) this.dmAckWaiters.set(id, left); else this.dmAckWaiters.delete(id);
        resolve(acked);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      waiters.push(done);
      this.dmAckWaiters.set(id, waiters);
    });
  }

  /**
   * A peer's DM. The ledger handshake runs first, so its events are stored before the DM; but a
   * DM is never dropped for it — a phone builds its ledger delta from the device core one record
   * at a time, and a DM that arrived meanwhile was lost for good (native-app/37, 2026-10-27).
   * Waits as long as the sender does (`waitForLedgerReady`), then takes the DM.
   */
  private async receiveDm(message: DmWirePayload['message']): Promise<void> {
    if (!this.ledgerReady && this.config.getLedgerState) await this.waitForLedgerReady();
    await this.ingestWireMessage(message);
    // Only once it is stored here: the sender drops its own "still to deliver" copy at the ack, so an
    // app killed between an ack on arrival and the save lost the message on both sides (D10,
    // 2026-12-23). Without an ack in time, or if the save fails, the sender also queues it to the
    // mailbox (OPEN-122); a message that arrives twice shows once.
    if (message.id) void this.sendChannelFrame({ type: 'dm-ack', id: message.id }).catch(() => undefined);
  }

  private async ingestWireMessage(
    wire: DmWirePayload['message'],
    options?: { skipRemotePersist?: boolean },
  ): Promise<void> {
    if (
      !options?.skipRemotePersist &&
      wire.senderId !== this.config.localUserId &&
      this.config.onRemoteDm
    ) {
      await this.config.onRemoteDm(wire);
    }

    const msg: Message = {
      id: wire.id,
      senderId: wire.senderId,
      text: wire.text,
      timestamp: new Date(wire.timestamp),
      channel: (wire.channel as Message['channel']) || 'public',
      readBy: [],
      isFromChatbot: !!wire.isFromChatbot,
      ...(wire.prevSeen !== undefined ? { prevSeen: wire.prevSeen } : {}),
    };
    if (this.messages.some((m) => m.id === msg.id)) return;
    // Phase 5 gap detection: an inbound message whose predecessor we've never seen means
    // we're missing the middle of the thread — ask the peer to backfill via a re-digest.
    if (messageIntroducesGap(this.messages.map((m) => m.id), wire, this.config.localUserId)) {
      this.scheduleReDigest();
    }
    this.messages.push(msg);
    if (wire.senderId !== this.config.localUserId) {
      this.lastSeenFromOther.set(
        `${this.config.conversationId}:${this.config.localUserId}`,
        wire.id,
      );
    }
    this.notify();
  }

  private async handleRemoteSignal(payload: SignalPayload, sentAt = hubTime()): Promise<void> {
    if (!this.pc) return;
    if (payload.type === 'path') {
      if (payload.session === this.secureSessionId) await this.pathMove.receive(payload.move);
      return;
    }
    if (payload.type === 'restart') {
      if (!this.config.isInitiator || this.handledRestarts.has(payload.requestId)) return;
      if (!Number.isFinite(payload.at) || Math.abs(hubTime() - payload.at) > RESTART_REQUEST_MAX_AGE_MS) return;
      this.handledRestarts.add(payload.requestId);
      if (this.restartIsSettled(payload)) return;
      await this.rebuildForRemote('asked for a fresh offer');
      return;
    }
    if (payload.type === 'offer') {
      if (this.config.isInitiator) return;
      if (!Number.isFinite(sentAt) || hubTime() - sentAt > P2P_STANDBY_OFFER_MAX_AGE_MS) return;
      if (sentAt < this.latestRemoteOfferAt || (payload.offerId && this.handledRemoteOffers.has(payload.offerId))) return;
      this.latestRemoteOfferAt = sentAt;
      if (payload.offerId) this.handledRemoteOffers.add(payload.offerId);
      this.latestRemoteOfferId = payload.offerId ?? null;
      const generation = ++this.applyingRemoteOffer;
      // A new offer while this connection already has one: the other side rebuilt its connection
      // (reconnect, the Wi-Fi Direct switch). Applying it to this connection fails — its DTLS
      // identity is new — so every first reconnect failed until ICE gave up on the old one
      // (OPEN-74). Answer it on a fresh connection instead.
      if (this.currentOfferId || this.remoteDescriptionSet || this.pc.signalingState !== 'stable') {
        const waiting = this.pendingRemoteIce;
        await this.rebuildForRemote('made a new offer');
        if (!this.pc || generation !== this.applyingRemoteOffer) return;
        this.pendingRemoteIce.unshift(...waiting);
      }
      // Track which offer generation we are answering so the initiator can
      // correlate our answer (and discard answers to retired offers).
      this.currentOfferId = payload.offerId ?? null;
      const pc = this.pc;
      const offerId = this.currentOfferId;
      const isCurrent = () => this.pc === pc && generation === this.applyingRemoteOffer;
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      this.step('remote offer set');
      if (!isCurrent()) return;
      this.remoteDescriptionSet = true;
      const early = this.pendingRemoteIce.splice(0).filter((entry) => !entry.offerId || !offerId || entry.offerId === offerId);
      for (const entry of early) await pc.addIceCandidate(new RTCIceCandidate(entry.candidate)).catch(() => undefined);
      if (!isCurrent()) return;
      const answer = await pc.createAnswer();
      this.step('answer made');
      if (!isCurrent()) return;
      await pc.setLocalDescription(answer);
      this.step('answer set');
      if (!isCurrent()) return;
      await this.postSignal('answer', {
        type: 'answer',
        sdp: pc.localDescription ?? answer,
        ...(offerId ? { offerId } : {}),
      });
    } else if (payload.type === 'answer') {
      // Drop answers that correspond to a previous (timed-out, reset) offer cycle;
      // applying them would consume `remoteDescriptionSet` and the real answer
      // for the current offer would then be ignored.
      if (payload.offerId && payload.offerId !== this.currentOfferId) return;
      const answer = payload.sdp.sdp ?? '';
      if (this.takenAnswer !== null && this.takenAnswer !== answer) return this.answeredAnew(sentAt);
      if (Number.isFinite(sentAt)) this.remoteAnswerAt = sentAt;
      if (this.config.isInitiator && !this.remoteDescriptionSet && !this.applyingRemoteAnswer) {
        const pc = this.pc;
        this.applyingRemoteAnswer = true;
        this.takenAnswer = answer;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          if (this.pc !== pc) return;
          this.step('remote answer set');
          this.remoteDescriptionSet = true;
          for (const entry of this.pendingRemoteIce.splice(0)) await pc.addIceCandidate(new RTCIceCandidate(entry.candidate)).catch(() => undefined);
        } finally {
          if (this.pc === pc) this.applyingRemoteAnswer = false;
        }
      }
    } else if (payload.type === 'ice' && payload.candidate) {
      // Same correlation for ICE: candidates from a retired connect cycle target a
      // closed RTCPeerConnection on the other side and only pollute this one.
      // One for an offer still on its way waits for it (each signal is verified on its own, so an
      // address can overtake its offer).
      const ofAnotherOffer = !!payload.offerId && !!this.currentOfferId && payload.offerId !== this.currentOfferId;
      if (ofAnotherOffer && (this.config.isInitiator || this.handledRemoteOffers.has(payload.offerId!))) return;
      const droppedPrefix = debugDroppedRemoteCandidatePrefix();
      if (droppedPrefix && isDroppedHostCandidate(payload.candidate, droppedPrefix)) return;
      this.noteAddress('remote', (payload.candidate as { candidate?: string })?.candidate);
      if (ofAnotherOffer || !this.remoteDescriptionSet) {
        if (this.pendingRemoteIce.length < 64) {
          this.pendingRemoteIce.push({ ...(payload.offerId ? { offerId: payload.offerId } : {}), candidate: payload.candidate });
        }
        return;
      }
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // ignore duplicate/late candidates
      }
    }
  }

  /**
   * Connected, for something about to be sent. When both sides dial at once, a coordinated restart
   * retires the attempt this waits for and puts its replacement on the same session at once: that
   * is progress, not a failure. A file asked for then was never asked for again, and a DM went to
   * the mailbox. The overall deadline stays; disposal, timeout and real failures still surface.
   */
  private async ensureLinked(): Promise<void> {
    const deadline = Date.now() + P2P_WEBRTC_CONNECT_TIMEOUT_MS;
    for (;;) {
      try {
        await this.ensureConnected(Math.max(1, deadline - Date.now()));
        return;
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'WebRTC connection replaced') throw error;
        if (Date.now() >= deadline) throw new Error('WebRTC connection timeout');
      }
    }
  }

  async sendDm(
    senderId: string,
    text: string,
    channel: Message['channel'] = 'public',
    persistedWire?: Partial<DmWirePayload['message']> & Pick<DmWirePayload['message'], 'id' | 'senderId' | 'text' | 'timestamp' | 'channel'>,
  ): Promise<void> {
    await this.ensureLinked();
    await this.waitForLedgerReady();
    if (!this.dc || this.dc.readyState !== 'open') {
      throw new Error('DataChannel not open');
    }
    const prevSeen =
      this.lastSeenFromOther.get(`${this.config.conversationId}:${senderId}`) ?? undefined;
    const message: DmWirePayload['message'] = persistedWire
      ? { ...persistedWire, transport: persistedWire.transport ?? 'direct-p2p' }
      : {
          id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
          senderId,
          text,
          timestamp: new Date().toISOString(),
          channel,
          transport: 'direct-p2p',
          ...(prevSeen !== undefined ? { prevSeen } : {}),
        };
    const wire = { type: 'dm' as const, message };
    await this.sendChannelFrame(wire);
    void this.ingestWireMessage(wire.message, { skipRemotePersist: true });
  }

  async sendMeshFrame(frame: P2PMeshFrame): Promise<void> {
    await this.ensureLinked();
    if (!this.dc || this.dc.readyState !== 'open') {
      throw new Error('DataChannel not open');
    }
    await this.sendChannelFrame({ type: 'mesh', frame });
  }

  async sendConversationControl(metadata: Record<string, unknown>): Promise<void> {
    await this.ensureLinked();
    await this.sendChannelFrame({ type: 'conversation-control', metadata });
  }

  dispose(): void {
    this.disposed = true;
    this.leaveStandby();
    if (this.reDigestTimer) {
      clearTimeout(this.reDigestTimer);
      this.reDigestTimer = null;
    }
    this.clearSecureHandshakeWatchdog();
    // An ending, not a rebuild: a Node (werift) connection then tells the other side at once.
    (this.pc as { markFinal?: () => void } | null)?.markFinal?.();
    this.resetTransport(new Error('WebRTC session disposed'));
    this.resetSecureSession();
    this.connectPromise = null;
  }
}

const sessionRegistry = new Map<string, P2PConversationSession>();

export type P2PVersionMismatchEvent = {
  conversationId: string;
  otherUserId: string;
  localVersion: string;
  remoteVersion: string;
  /** 'local-older': remind this device to upgrade. 'local-newer': remind this device that the
   * peer may not understand newer features yet. 'remote-too-old': the connection was refused. */
  direction: 'local-older' | 'local-newer' | 'remote-too-old';
};

/**
 * A single app-wide subscription point (rather than threading a callback through every
 * P2PSessionConfig-building call site — there are three) for "a P2P peer's handshake revealed a
 * different app version than ours." app.ts subscribes once at startup and surfaces a toast; kept
 * here rather than in p2p-handshake.ts since it's specifically about a *live connection*
 * noticing this, not the pure handshake-diagnostics computation itself.
 */
const versionMismatchListeners = new Set<(event: P2PVersionMismatchEvent) => void>();

export function onP2PVersionMismatch(
  listener: (event: P2PVersionMismatchEvent) => void,
): () => void {
  versionMismatchListeners.add(listener);
  return () => versionMismatchListeners.delete(listener);
}

function sessionKey(conversationId: string, localUserId: string): string {
  return `${conversationId}:${localUserId}`;
}

const sessionCreatedListeners = new Set<(session: P2PConversationSession) => void>();

/** App-wide hook for every newly created session (mesh neighbors and DMs alike) — used by the
 *  Wi-Fi Direct link service, mirroring `onP2PVersionMismatch`'s single subscription point. */
export function onP2PSessionCreated(listener: (session: P2PConversationSession) => void): () => void {
  sessionCreatedListeners.add(listener);
  return () => sessionCreatedListeners.delete(listener);
}

export function getOrCreateP2PSession(config: P2PSessionConfig): P2PConversationSession {
  const key = sessionKey(config.conversationId, config.localUserId);
  const existing = sessionRegistry.get(key);
  if (existing) return existing;
  const session = new P2PConversationSession(config);
  sessionRegistry.set(key, session);
  for (const listener of [...sessionCreatedListeners]) {
    try { listener(session); } catch { /* never block session creation */ }
  }
  return session;
}

/** End a session and forget it (the node's DM host stopping for an identity). */
export function releaseP2PSession(conversationId: string, localUserId: string): void {
  const key = sessionKey(conversationId, localUserId);
  sessionRegistry.get(key)?.dispose();
  sessionRegistry.delete(key);
}

/** Every live session, for services that start after some sessions already exist. */
export function listP2PSessions(): P2PConversationSession[] {
  return [...sessionRegistry.values()];
}

/** Every session's `debugSnapshot()` (e2e failure dumps: `__iinpublic_p2p_sessions`). */
export function p2pSessionsSnapshot(): Array<Record<string, unknown>> {
  return [...sessionRegistry.values()].map((session) => session.debugSnapshot());
}

export function getP2PSession(
  conversationId: string,
  localUserId: string,
): P2PConversationSession | undefined {
  return sessionRegistry.get(sessionKey(conversationId, localUserId));
}
