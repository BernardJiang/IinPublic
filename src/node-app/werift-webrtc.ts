/**
 * WebRTC for the embedded node (Android unattended service, design step 2): the page's
 * `P2PConversationSession` runs unchanged in Node when these W3C globals exist. werift (pure
 * TypeScript, MIT; 0.24.x is the last line that supports the phone's Node 18) supplies the
 * peer connection and data channels; this file only fills the few places where its shapes
 * differ from the browser's, for the subset of the API the session uses.
 *
 * Interop with Chromium data channels, both offerer and answerer, was checked on Node 18.20.4
 * on 2026-12-06 (docs/architecture/android-unattended-talk-design.md).
 */
import { webcrypto } from 'crypto';
import * as werift from 'werift';
import { installWeriftIceRelease } from './werift-ice-release';
import { installWeriftGatherCap } from './werift-gather-cap';

// A connection closed while ICE is checking must not stay in memory (OPEN-125).
installWeriftIceRelease((werift as unknown as { Connection?: unknown }).Connection);
// An address that never gets a STUN answer must not hold back every offer and answer (BUG-2).
installWeriftGatherCap((werift as unknown as { Connection?: unknown }).Connection);

type SdpInit = { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string };

/** W3C `new RTCSessionDescription({ type, sdp })`; werift's takes `(sdp, type)`. */
class NodeRTCSessionDescription {
  readonly type: SdpInit['type'];
  readonly sdp: string;
  constructor(init: SdpInit) {
    this.type = init.type;
    this.sdp = init.sdp ?? '';
  }
  toJSON(): { type: SdpInit['type']; sdp: string } {
    return { type: this.type, sdp: this.sdp };
  }
}

/** W3C `new RTCIceCandidate(init)`, kept as plain fields werift's `addIceCandidate` accepts. */
class NodeRTCIceCandidate {
  readonly candidate: string;
  readonly sdpMid: string | null;
  readonly sdpMLineIndex: number | null;
  readonly usernameFragment: string | null;
  constructor(init: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null } = {}) {
    this.candidate = init.candidate ?? '';
    this.sdpMid = init.sdpMid ?? null;
    this.sdpMLineIndex = init.sdpMLineIndex ?? null;
    this.usernameFragment = init.usernameFragment ?? null;
  }
  toJSON(): Record<string, unknown> {
    return { candidate: this.candidate, sdpMid: this.sdpMid, sdpMLineIndex: this.sdpMLineIndex, usernameFragment: this.usernameFragment };
  }
}

type AnyChannel = {
  onmessage: ((event: { data: unknown }) => void) | null;
  [key: string]: unknown;
};

/**
 * Text arrives as a string in browsers. werift can hand a Buffer to `onmessage`; the session
 * parses JSON text frames, so turn Buffers into strings before its handler sees them.
 */
function wrapChannel<T extends object>(channel: T): T {
  const target = channel as unknown as AnyChannel;
  let handler: AnyChannel['onmessage'] = null;
  const original = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(channel), 'onmessage');
  Object.defineProperty(channel, 'onmessage', {
    configurable: true,
    get: () => handler,
    set: (next: AnyChannel['onmessage']) => {
      handler = next;
      const deliver = next
        ? (event: { data: unknown }) => {
          const data = Buffer.isBuffer(event?.data) ? (event.data as Buffer).toString('utf8') : event?.data;
          next({ ...event, data });
        }
        : null;
      if (original?.set) original.set.call(target, deliver);
      else (target as Record<string, unknown>).__onmessage = deliver;
    },
  });
  return channel;
}

/**
 * Largest message this node accepts, advertised as `a=max-message-size`. werift's default is
 * 64 KiB; an encrypted 256 KiB `graph-gun` frame (`GRAPH_GUN_MAX_RAW`) is ~270 KiB. Chromium
 * advertises 256 KiB, so what this node sends a browser stays within the browser's own limit.
 */
export const NODE_RTC_MAX_MESSAGE_SIZE = 1024 * 1024;

/** How long a closing connection waits for its channels' resets to go out. */
const CLOSE_FLUSH_MS = 50;

/**
 * After this node closes a connection, its ICE is checked again at these delays and closed if
 * something reopened it (OPEN-125). A description call that was already running when the
 * connection closed can, on finishing, restart ICE on it (new remote credentials reset werift's
 * ICE state from `closed` to `new`) and call `connect()`, which then checks a peer that is gone
 * forever and keeps the whole connection in memory. Phone snapshots (2026-12-11): 25 such closed
 * connections in 160 idle minutes, signaling `closed`, DTLS `closed`, ICE `checking`.
 */
export const CLOSED_ICE_RECHECK_MS = [2_000, 30_000];

/** W3C-shaped peer connection over werift: data channels and the handlers the session sets. */
class NodeRTCPeerConnection extends werift.RTCPeerConnection {
  constructor(config: { iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }> } = {}) {
    // werift takes one URL per entry; browsers accept a list.
    const iceServers = (config.iceServers ?? []).flatMap((server) =>
      (Array.isArray(server.urls) ? server.urls : [server.urls]).map((urls) => ({
        urls,
        ...(server.username ? { username: server.username } : {}),
        ...(server.credential ? { credential: server.credential } : {}),
      })));
    super({ iceServers, maxMessageSize: NODE_RTC_MAX_MESSAGE_SIZE });
    // werift calls `this.connect()` when a description is applied; on a connection this node has
    // closed it only closes ICE again (see CLOSED_ICE_RECHECK_MS).
    const self = this as unknown as { connect: () => Promise<void> };
    const connect = self.connect.bind(this);
    self.connect = async () => {
      if (this.closedHere) { this.closeIceAgain(); return; }
      await connect();
    };
  }

  private closedHere = false;

  /** Close every ICE connection still open under this closed peer connection. */
  private closeIceAgain(): void {
    const transports = (this as unknown as { iceTransports?: Array<{ connection?: { state?: string; close?: () => Promise<void> } }> }).iceTransports ?? [];
    for (const transport of transports) {
      const ice = transport.connection;
      if (ice && ice.state !== 'closed') void ice.close?.().catch(() => undefined);
    }
  }

  private readonly channels = new Set<werift.RTCDataChannel>();

  override createDataChannel(...args: Parameters<werift.RTCPeerConnection['createDataChannel']>): werift.RTCDataChannel {
    const channel = wrapChannel(super.createDataChannel(...args));
    this.channels.add(channel);
    return channel;
  }

  /**
   * A browser hides its own address behind a `<uuid>.local` name. werift looks that up over mDNS and
   * resolves only then: up to 10 s where nobody answers, as on mobile data. The session adds the
   * candidates it has before it makes its answer, so a phone never answered a browser on another
   * network within the 10 s of a connect attempt (BUG-2, 2026-12-24). The lookup goes on by itself.
   */
  override async addIceCandidate(candidate: Parameters<werift.RTCPeerConnection['addIceCandidate']>[0] = {}): Promise<void> {
    const added = super.addIceCandidate(candidate);
    if (candidate?.candidate?.split(' ')[4]?.endsWith('.local')) { added.catch(() => undefined); return; }
    await added;
  }

  private finalClose = false;

  /**
   * The session is ending this link for good (it was disposed), not rebuilding it: the close
   * should reach the other side. A rebuild says so over signalling, and an early channel close
   * there raced the peer's own rebuild (phone-path/07b).
   */
  markFinal(): void { this.finalClose = true; }

  /**
   * werift's close alone does not tell the other side, which kept waiting on a dead link
   * (phone-path/04 J-ROOM-03). On a final close, close the channels first (an SCTP stream reset
   * the peer sees as the channel closing), then the connection once that is out.
   */
  override async close(): Promise<void> {
    if (!this.closedHere) {
      this.closedHere = true;
      for (const delay of CLOSED_ICE_RECHECK_MS) {
        const timer = setTimeout(() => this.closeIceAgain(), delay);
        (timer as { unref?: () => void }).unref?.();
      }
    }
    const channels = [...this.channels];
    this.channels.clear();
    if (!this.finalClose) { await super.close(); return; }
    for (const channel of channels) { try { if (channel.readyState !== 'closed') channel.close(); } catch { /* already closing */ } }
    // The session may have closed them a moment ago itself: wait for those resets too.
    if (channels.length) await new Promise((resolve) => setTimeout(resolve, CLOSE_FLUSH_MS));
    await super.close();
  }

  override set ondatachannel(handler: ((event: { channel: werift.RTCDataChannel }) => void) | null) {
    super.ondatachannel = handler
      ? ((event: { channel: werift.RTCDataChannel }) => {
        const channel = wrapChannel(event.channel);
        this.channels.add(channel);
        handler({ ...event, channel });
      }) as never
      : null;
  }

  override get ondatachannel(): ((event: { channel: werift.RTCDataChannel }) => void) | null {
    return super.ondatachannel as never;
  }
}

let installed = false;

/** Give this Node process the browser WebRTC globals the page's session code expects. */
export function installNodeWebRtcGlobals(): void {
  if (installed) return;
  const scope = globalThis as Record<string, unknown>;
  scope.RTCPeerConnection = NodeRTCPeerConnection;
  scope.RTCSessionDescription = NodeRTCSessionDescription;
  scope.RTCIceCandidate = NodeRTCIceCandidate;
  // The session handshake (p2p-secure-session.ts) uses WebCrypto, which the phone's Node 18 has
  // only as `require('crypto').webcrypto`, not as a global (scripts/e2e-phone-runtime.cjs).
  if (typeof scope.crypto === 'undefined' || !(scope.crypto as { subtle?: unknown })?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true, writable: true });
  }
  installed = true;
}

export const __test = { NodeRTCPeerConnection, NodeRTCSessionDescription, NodeRTCIceCandidate, wrapChannel };
