import {
  SIGNALING_TTL_SECONDS,
  verifySignedP2PEnvelopeProof,
  p2pSignalingSigningPayload,
  type P2PSignalingEnvelope,
  type P2PReplayNonceCache,
} from '../../shared/p2p-runtime';
import { BoundedNonceCache, SIGNED_FRAME_NONCE_LIFETIME_MS } from '../../shared/p2p-abuse-defense';
import {
  decodeSignalingPayload,
  type PostSignalingBody,
  type SignalingTransport,
} from './signaling-transport';
import { hubTime } from '../../shared/hub-time';

/**
 * Derive a deterministic 64-hex channel key from two peer public keys and a channel id.
 *
 * The channel id (the session's conversationId) is essential: the same pair of users runs
 * BOTH a mesh session (`mesh:<room>:<sortedUsers>`) and a DM conversation session
 * (`conv_<sortedUsers>_<talkId>`) concurrently. Keying on the pubs alone would put both on one
 * `p2p-signal` channel, cross-feeding mesh SDP into the DM RTCPeerConnection (and vice versa)
 * and breaking the handshake. Both peers derive the same conversationId, so the key stays
 * symmetric.
 */
export async function deriveSignalingSharedKey(
  pubA: string,
  pubB: string,
  channelId = '',
): Promise<string> {
  const sorted = [pubA, pubB].sort();
  const encoder = new TextEncoder();
  const data = encoder.encode(`${sorted.join(':')}|${channelId}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Flat (single-level, all-primitive) shape stored as a Gun node per signaling frame. */
type SignalFrameRecord = {
  conversationId: string;
  kind: PostSignalingBody['kind'];
  senderPeerId: string;
  senderPub: string;
  recipientPub: string;
  signalCiphertext: string;
  timestamp: string;
  payloadHash: string;
  signature: string;
  nonce: string;
};

export async function handleSignalingFrame(
  data: unknown,
  localPub: string,
  nonces: P2PReplayNonceCache,
  onEnvelope: (envelope: P2PSignalingEnvelope, payload: unknown) => void | Promise<void>,
  active: () => boolean = () => true,
): Promise<void> {
  if (!active()) return;
  if (!data || typeof data !== 'object') return;
  const wire = data as Record<string, unknown>;
  let frame = wire;
  if (typeof wire.frame === 'string') {
    try {
      const parsed = JSON.parse(wire.frame) as unknown;
      if (!parsed || typeof parsed !== 'object') return;
      frame = parsed as Record<string, unknown>;
    } catch {
      return;
    }
  }
  const senderPub = String(frame.senderPub ?? '');
  const senderPeerId = String(frame.senderPeerId ?? '');
  const signature = String(frame.signature ?? '');
  const payloadHash = String(frame.payloadHash ?? '');
  const nonce = String(frame.nonce ?? '');
  const timestamp = String(frame.timestamp ?? '');
  const signalCiphertext = String(frame.signalCiphertext ?? '');
  const kind = frame.kind as P2PSignalingEnvelope['kind'];
  const conversationId = String(frame.conversationId ?? '');

  // Skip our own echoed frames and any not addressed to us.
  if (!senderPub || senderPub === localPub) return;
  const recipientPub = String(frame.recipientPub ?? '');
  if (recipientPub && recipientPub !== localPub) return;
  // Skip incompletely-synced nodes (a later emission fires once all fields replicate).
  if (!senderPeerId || !signature || !payloadHash || !nonce || !timestamp || !signalCiphertext || !kind) {
    return;
  }
  const nonceKey = `${senderPeerId}:${nonce}`;
  if (nonces.has(nonceKey)) return;
  // A frame past its lifetime is rejected by verification anyway: drop it before the hashing.
  // Every new session replays its pair's old frames through `.map().on()` (CPU grew with uptime).
  const signedAt = new Date(timestamp).getTime();
  if (!Number.isFinite(signedAt) || Math.abs(hubTime() - signedAt) > SIGNALING_TTL_SECONDS * 1000) return;

  const envelope: P2PSignalingEnvelope = {
    version: 1,
    conversationId,
    kind,
    senderPeerId,
    senderPub,
    recipientPub,
    signalCiphertext,
    timestamp,
    payloadHash,
    signature,
    nonce,
    createdAt: timestamp,
    expiresAt: '',
  };
  const verification = await verifySignedP2PEnvelopeProof({
    proof: { peerId: senderPeerId, pub: senderPub, timestamp, nonce, payloadHash, signature },
    payload: p2pSignalingSigningPayload({
      conversationId,
      kind,
      senderPub,
      recipientPub,
      signalCiphertext,
    }),
    // Verification is asynchronous. A subscription can stop while signature verification is
    // pending; that retired subscription must not consume the nonce for its replacement.
    nonceCache: { has: (key) => nonces.has(key), add: (key) => { if (active()) nonces.add(key); } },
  });
  if (!verification.ok || !active()) return;
  let decoded: unknown;
  try {
    decoded = decodeSignalingPayload(signalCiphertext);
  } catch {
    return;
  }
  await onEnvelope(envelope, decoded);
}

/**
 * Gun pub/sub replacement for HTTP signaling polling.
 *
 * Writes each SDP/ICE frame as a one-field Gun NODE at gun.get('p2p-signal').get(sharedKey).get(slot),
 * and the peer subscribes via `.map().on()`.
 * Pure peer↔peer: frames travel over the open Gun connection with no HTTP signaling endpoint
 * and no server in the data path. `.map().on()` fires both for frames already present when the
 * subscription opens (so an offer written before the answerer subscribes is still delivered)
 * and for every subsequent frame.
 *
 * Frames MUST be stored as object nodes, not primitive JSON strings: Gun's `.map()` iterates
 * child *nodes*. The signed frame itself is JSON inside the node's single `frame` field. This
 * avoids expanding every SDP/ICE frame into ten Radix entries on low-memory embedded nodes.
 * A slot is the sender, their process and the frame's number within its connection attempt: frames of one attempt
 * never overwrite each other, those of the next attempt replace them, and they are emptied once the
 * link is up. Every subscription is sent all the channel holds. Under a key of their own (the nonce,
 * to 2026-12-25) that was every frame of the last minutes: about 40 KB more with each attempt, and a
 * phone on a weak signal soon could not connect again at all. handleFrame dedups by nonce.
 *
 * The Gun path is in-memory only on the server node (shouldSkipServerGunPersist
 * returns true for 'p2p-signal' paths), so frames never land on radata.
 */
type ChannelHandler = (data: unknown, key: string) => void;
type SignalChannel = {
  handlers: Set<ChannelHandler>;
  recent: Map<string, { data: unknown; at: number }>;
  subscription: { off?: () => void } | null;
  teardown: ReturnType<typeof setTimeout> | null;
  /** The current subscription's switch: an old subscription Gun still calls stays silent. */
  active: { active: boolean } | null;
};

/** Frames kept for a late subscriber, per pair channel: an offer written before the answer side listened. */
const RECENT_FRAMES_PER_CHANNEL = 64;
/** A channel nobody listens to is dropped from Gun's memory this long after its last attempt stopped. */
export const SIGNAL_CHANNEL_IDLE_MS = 1_000;
const channelsByGun = new WeakMap<object, Map<string, SignalChannel>>();

/**
 * One Gun subscription per pair channel while some connect attempt listens (OPEN-125).
 *
 * Each attempt used to open its own `.map().on()` and stop it with `.off()`, which does not remove
 * the listener Gun registers on the channel: every attempt's listener stayed, and with it the
 * attempt's session and closed WebRTC connection (DTLS handshake, candidates, timers). And Gun
 * keeps a chain per frame under the channel for good; removing one frame's chain under a live
 * `.map()` stops it delivering. An idle phone node grew ~0.45 MB a minute, and a C10 node died of
 * OOM four times in one night (2026-12-06).
 *
 * Attempts now add and remove a handler. When the last one leaves, the whole channel — its
 * subscription, chains and records — leaves Gun's memory; the next attempt subscribes afresh.
 * Frames still fresh are kept as plain data and replayed to a handler that joins later, as
 * `.map().on()` replayed a channel's children (an offer written before the answer side listened).
 */
export function joinSignalChannel(gun: any, sharedKey: string, handler: ChannelHandler): void {
  let channels = channelsByGun.get(gun);
  if (!channels) {
    channels = new Map();
    channelsByGun.set(gun, channels);
  }
  let channel = channels.get(sharedKey);
  if (!channel) {
    channel = { handlers: new Set(), recent: new Map(), subscription: null, teardown: null, active: null };
    channels.set(sharedKey, channel);
  }
  if (channel.teardown) {
    clearTimeout(channel.teardown);
    channel.teardown = null;
  }
  const now = Date.now();
  pruneRecent(channel, now);
  // Replay before subscribing: a frame Gun still holds is then delivered once more, and the
  // signaler's nonce cache drops the second copy.
  const replay = [...channel.recent];
  channel.handlers.add(handler);
  for (const [key, entry] of replay) handler(entry.data, key);
  if (!channel.subscription) {
    const live = channel;
    // Gun may hand over the frames it holds inside `.on()` itself, before it returns.
    const token = { active: true };
    live.active = token;
    channel.subscription = gun.get('p2p-signal').get(sharedKey).map().on((data: unknown, key: string) => {
      if (!key || key === '_' || !token.active) return;
      live.recent.delete(key);
      live.recent.set(key, { data, at: Date.now() });
      pruneRecent(live, Date.now());
      for (const each of [...live.handlers]) each(data, key);
    }) ?? {};
  }
}

export function leaveSignalChannel(gun: any, sharedKey: string, handler: ChannelHandler): void {
  const channels = channelsByGun.get(gun);
  const channel = channels?.get(sharedKey);
  if (!channel || !channel.handlers.delete(handler) || channel.handlers.size > 0) return;
  if (channel.teardown) clearTimeout(channel.teardown);
  channel.teardown = setTimeout(() => {
    channel.teardown = null;
    if (channel.handlers.size > 0) return;
    try {
      channel.subscription?.off?.();
    } catch {
      // ignore: the chains go below either way
    }
    channel.subscription = null;
    if (channel.active) channel.active.active = false;
    channel.active = null;
    forgetSignalChannelChains(gun, sharedKey);
    pruneRecent(channel, Date.now());
    if (channel.recent.size === 0) channels!.delete(sharedKey);
  }, SIGNAL_CHANNEL_IDLE_MS);
  (channel.teardown as { unref?: () => void }).unref?.();
}

function pruneRecent(channel: SignalChannel, now: number): void {
  for (const [key, entry] of channel.recent) {
    if (channel.recent.size <= RECENT_FRAMES_PER_CHANNEL && now - entry.at <= SIGNALING_TTL_SECONDS * 1000) break;
    channel.recent.delete(key);
  }
}

/** Drop a pair channel from Gun's memory: its chains (by soul and by path), its frames, its records. */
function forgetSignalChannelChains(gun: any, sharedKey: string): void {
  const root = gun?._;
  if (!root?.next || !root?.graph) return;
  const soul = `p2p-signal/${sharedKey}`;
  for (const each of Object.keys(root.next)) if (each === soul || each.startsWith(`${soul}/`)) delete root.next[each];
  for (const each of Object.keys(root.graph)) if (each === soul || each.startsWith(`${soul}/`)) delete root.graph[each];
  const top = root.next['p2p-signal'];
  if (top?.next) delete top.next[sharedKey];
  if (top?.put && typeof top.put === 'object') {
    delete top.put[sharedKey];
    if (top.put._?.['>']) delete top.put._['>'][sharedKey];
  }
  const record = root.graph['p2p-signal'];
  if (record && typeof record === 'object') {
    delete record[sharedKey];
    if (record._?.['>']) delete record._['>'][sharedKey];
  }
}

/** Is a pair channel subscribed in Gun (tests). */
export function signalChannelSubscribed(gun: any, sharedKey: string): boolean {
  return !!channelsByGun.get(gun)?.get(sharedKey)?.subscription;
}

/** Live handlers on a pair channel (tests). */
export function signalChannelHandlerCount(gun: any, sharedKey: string): number {
  return channelsByGun.get(gun)?.get(sharedKey)?.handlers.size ?? 0;
}

/** Tells this process's slots from those of the same person's other devices, or of an earlier start. */
const SLOT_PROCESS = Math.random().toString(36).slice(2, 10);

export class GunPubSubSignaler implements SignalingTransport {
  private sharedKey: string | null = null;
  private attempt: string | undefined;
  /** Frames posted for `attempt`, and the slots that hold one. */
  private posted = 0;
  private readonly filled = new Set<string>();
  private readonly keyReady: Promise<void>;
  // Frames older than SIGNALING_TTL_SECONDS fail verification, so a nonce is kept twice that long.
  private readonly nonces = new BoundedNonceCache(10_000, SIGNED_FRAME_NONCE_LIFETIME_MS);

  constructor(
    private readonly gun: any,
    private readonly localPub: string,
    otherPub: string,
    channelId = '',
  ) {
    this.keyReady = deriveSignalingSharedKey(localPub, otherPub, channelId).then(k => {
      this.sharedKey = k;
    });
  }

  async post(conversationId: string, body: PostSignalingBody, attempt?: string): Promise<void> {
    await this.keyReady;
    const record: SignalFrameRecord = {
      conversationId,
      kind: body.kind,
      senderPeerId: body.senderPeerId,
      senderPub: body.senderPub,
      recipientPub: body.recipientPub,
      signalCiphertext: body.signalCiphertext,
      timestamp: body.timestamp,
      payloadHash: body.payloadHash,
      signature: body.signature,
      nonce: body.nonce,
    };
    if (attempt !== undefined && attempt !== this.attempt) {
      this.attempt = attempt;
      this.posted = 0;
    }
    // `f`: a public key may start with `_` (1 in 64), and readers skipped such keys as Gun's own (to 2026-12-25).
    this.fill(`f${this.localPub.slice(0, 8)}-${SLOT_PROCESS}-${attempt === undefined ? 'x' : this.posted++}`, JSON.stringify(record));
  }

  connected(): void {
    for (const slot of [...this.filled]) this.fill(slot, '');
  }

  private fill(slot: string, frame: string): void {
    this.gun.get('p2p-signal').get(this.sharedKey!).get(slot).put({ frame });
    if (frame) this.filled.add(slot);
    else this.filled.delete(slot);
  }

  startPolling(
    _conversationId: string,
    localPub: string,
    onEnvelope: (envelope: P2PSignalingEnvelope, payload: unknown) => void | Promise<void>,
  ): () => void {
    let stopped = false;

    let handler: ChannelHandler | null = null;
    void this.keyReady.then(() => {
      if (stopped) return;
      handler = (data, key) => {
        if (stopped || !key || key === '_') return;
        void this.handleFrame(data, localPub, onEnvelope, () => !stopped);
      };
      joinSignalChannel(this.gun, this.sharedKey!, handler);
    });

    return () => {
      stopped = true;
      if (handler) leaveSignalChannel(this.gun, this.sharedKey!, handler);
      handler = null;
    };
  }

  private async handleFrame(
    data: unknown,
    localPub: string,
    onEnvelope: (envelope: P2PSignalingEnvelope, payload: unknown) => void | Promise<void>,
    active: () => boolean,
  ): Promise<void> {
    await handleSignalingFrame(data, localPub, this.nonces, onEnvelope, active);
  }
}
