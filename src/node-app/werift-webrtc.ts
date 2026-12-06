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
import * as werift from 'werift';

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
  }

  override createDataChannel(...args: Parameters<werift.RTCPeerConnection['createDataChannel']>): werift.RTCDataChannel {
    return wrapChannel(super.createDataChannel(...args));
  }

  override set ondatachannel(handler: ((event: { channel: werift.RTCDataChannel }) => void) | null) {
    super.ondatachannel = handler
      ? ((event: { channel: werift.RTCDataChannel }) => handler({ ...event, channel: wrapChannel(event.channel) })) as never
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
  installed = true;
}

export const __test = { NodeRTCPeerConnection, NodeRTCSessionDescription, NodeRTCIceCandidate, wrapChannel };
