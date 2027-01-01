/**
 * WebRTC for the embedded node (Android unattended service, design step 2): the page's
 * `P2PConversationSession` runs unchanged in Node when these W3C globals exist. werift (pure
 * TypeScript, MIT) supplies the peer connection and data channels; this file only fills the few
 * places where its shapes differ from the browser's, for the subset of the API the session uses.
 *
 * Not below werift 0.29: 0.24's DTLS handshake hung for good when a packet was lost or overtaken,
 * its offers waited 5 s for an address that gets no STUN answer (BUG-2, werift-bad-line.test.ts),
 * and a connection closed while checking stayed in memory (OPEN-125, werift-ice-release.test.ts).
 *
 * Interop with Chromium data channels, both offerer and answerer, was checked on Node 18.20.4
 * on 2026-12-06 (docs/architecture/android-unattended-talk-design.md).
 */
import { webcrypto } from 'crypto';
import type { Socket as DgramSocket } from 'dgram';
import { networkInterfaces } from 'os';
import * as werift from 'werift';
import { isWifiDirectGroupAddress } from '../shared/wifi-direct-link';
import { onMobileData, onWifi, rankByCost, type RankedAddress } from './network-rank';
import { installServerAddresses, rememberServer } from './server-addresses';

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
 * parses JSON text frames, so turn such Buffers into strings before its handler sees them.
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
          // Text begins with `{`; a packed message stays bytes (`packed-frame.ts`).
          const data = Buffer.isBuffer(event?.data) && event.data[0] === 0x7b ? event.data.toString('utf8') : event?.data;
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

type IceServer = { urls: string | string[]; username?: string; credential?: string };

/**
 * One URL per entry, as werift takes them, and only the first relay (TURN) address. werift 0.29 asks
 * every one for a port, over UDP as well as TCP, and never gives a UDP port back: the server keeps it
 * for 10 minutes, while a TCP one is free when the connection closes. The production relay has 64
 * ports; with both, two phones used them up within minutes (871 "no available ports", 2026-12-24)
 * and no phone on mobile data could connect. `turnTcpFirst` puts TCP first.
 */
export function weriftIceServers(servers: IceServer[]): Array<{ urls: string; username?: string; credential?: string }> {
  let relays = 0;
  for (const { urls } of servers) for (const url of [urls].flat()) rememberServer(url);
  return servers
    .flatMap((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]).map((urls) => ({
      urls,
      ...(server.username ? { username: server.username } : {}),
      ...(server.credential ? { credential: server.credential } : {}),
    })))
    .filter(({ urls }) => !/^turns?:/i.test(urls) || ++relays === 1);
}

/**
 * Debug builds of the Android app (`wifi_direct_only`): use a path only when both ends are on
 * the Wi-Fi Direct group. Two phones that also share a Wi-Fi network otherwise talk over that one (or
 * answer over it, when one end has its address there), and a measurement of Wi-Fi Direct
 * (native-app/58) measured the router.
 */
export const overWifiDirectOnly = (pair: { protocol: { localCandidate?: { host: string } | undefined }; remoteCandidate: { host: string } }): boolean =>
  isWifiDirectGroupAddress(pair.remoteCandidate.host) && isWifiDirectGroupAddress(pair.protocol.localCandidate?.host);

type OwnAddress = { localCandidate?: RankedAddress; transport?: { socket?: DgramSocket }; sendData?: (data: Buffer, to: [string, number]) => Promise<void>; onPathBroken?: { execute: (to: undefined, error: Error) => void } };
/**
 * The address of this device a socket sends from. One that asked the router for its outside address goes by
 * that one in werift, and can still be the socket of a path straight to a phone on the same Wi-Fi.
 */
const ownAddress = ({ localCandidate }: OwnAddress): string | undefined =>
  (localCandidate?.type === 'host' ? localCandidate.host : localCandidate?.type === 'srflx' ? localCandidate.relatedAddress : undefined);

/** What this file reads of werift's ICE connection. */
type IceConnection = {
  pairLocalProtocol: (protocol: OwnAddress) => void;
  protocols: Array<OwnAddress & { close: () => Promise<void> }>;
  nominated?: { protocol: OwnAddress; remoteCandidate: { type: string; host: string }; remoteAddr: [string, number] };
  state: string;
  send: (data: Buffer) => Promise<void>;
  checkList: Array<{ state: number; updateState: (state: number) => void }>;
};
/** werift's states of a pair of addresses. */
const [PAIR_WAITING, PAIR_FAILED] = [1, 4];
/** How often, and for how long, pairs that did not answer are tried again. */
const TRY_AGAIN_MS = 1_000;
const TRY_FOR_MS = 40_000;
/** An address of a home or office network, which only somebody in it can reach. */
const LOCAL_ADDRESS = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fe80:|f[cd][0-9a-f]{2}:)/i;

type PhoneSocket = (fd: number, port: number, network: 'wifi' | 'mobile') => void;
/** Told of every socket opened on an address of the phone's Wi-Fi or mobile data (`NativeRadioLink.keepOnItsNetwork`). */
let onPhoneSocket: PhoneSocket | null = null;

function reportPhoneSocket({ localCandidate, transport }: OwnAddress): void {
  if (!onPhoneSocket || localCandidate?.type !== 'host') return;
  const network = onWifi(localCandidate.host) ? 'wifi' : onMobileData(localCandidate.host) ? 'mobile' : null;
  if (!network) return;
  try {
    const fd = transport?.socket && socketNumber(transport.socket);
    if (fd !== undefined) onPhoneSocket(fd, transport!.socket!.address().port, network);
  } catch { /* closed meanwhile */ }
}

/**
 * The system's number of a UDP socket. Node has no public way to it: up to 24 as `_handle`, later only
 * in the socket's own state (network-rank.test.ts notices when it moves again).
 */
function socketNumber(socket: DgramSocket): number | undefined {
  type Handle = { fd?: number } | null | undefined;
  const state = Object.getOwnPropertySymbols(socket).find((symbol) => symbol.description === 'state symbol');
  const handle = (state && (socket as unknown as Record<symbol, { handle?: Handle }>)[state]?.handle) as Handle;
  const fd = (handle ?? (socket as unknown as { _handle?: Handle })._handle)?.fd;
  return typeof fd === 'number' && fd >= 0 ? fd : undefined;
}

/** W3C-shaped peer connection over werift: data channels and the handlers the session sets. */
class NodeRTCPeerConnection extends werift.RTCPeerConnection {
  constructor(config: { iceServers?: IceServer[] } = {}) {
    super({
      iceServers: weriftIceServers(config.iceServers ?? []),
      maxMessageSize: NODE_RTC_MAX_MESSAGE_SIZE,
      // As browsers do: the offer or answer goes at once and each address follows when it is found.
      // werift's default waits for the TURN relay first, 3–6 s on mobile data: that left the two
      // phones' 10 s attempts hardly any time in common (BUG-2, native-app/29, 2026-12-24).
      iceGatheringCompletion: 'standard',
      ...(process.env.IINPUBLIC_WIFI_DIRECT_ONLY === '1' ? { iceFilterCandidatePair: overWifiDirectOnly } : {}),
    });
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

  /** The connections whose own addresses are ranked by what their network costs. */
  private readonly ranked = new WeakSet<object>();

  /**
   * From here werift looks for this phone's addresses. Each passes `pairLocalProtocol` before it is
   * compared with the other phone's and before it is sent to them, so a rank given there counts on both.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- werift declares two forms with different results
  override async setLocalDescription(description?: any): Promise<any> {
    for (const ice of this.iceConnections()) {
      if (this.ranked.has(ice)) {
        for (const protocol of ice.protocols) reportPhoneSocket(protocol);
        continue;
      }
      this.ranked.add(ice);
      const pair = ice.pairLocalProtocol.bind(ice);
      let mobile = 0;
      ice.pairLocalProtocol = (protocol) => {
        if (protocol.localCandidate && rankByCost(protocol.localCandidate, mobile)) mobile += 1;
        reportPhoneSocket(protocol);
        pair(protocol);
      };
      this.keepSendingOnTheOldPath(ice);
    }
    this.keepTrying();
    return super.setLocalDescription(description);
  }

  override async setRemoteDescription(description: Parameters<werift.RTCPeerConnection['setRemoteDescription']>[0]): Promise<void> {
    this.keepTrying();
    return super.setRemoteDescription(description);
  }

  /**
   * The phone has joined a network. Off a Wi-Fi and back on it, its address is the same and the sockets are
   * kept, but the network they were tied to is gone (PH-1, native-app/64). Looking for another path does it too.
   */
  tieSocketsAgain(): void {
    for (const ice of this.iceConnections()) for (const protocol of ice.protocols) reportPhoneSocket(protocol);
  }

  /**
   * The phone has left a Wi-Fi network. What is still sent from its address there is often lost without an error,
   * and the link was only given up when its checks had gone unanswered for 4 to 7 s (PH-1, 2026-12-31). The library
   * hears of it here, as it does from a failed send: it takes another path it has, or says that the link is down.
   */
  leaveGoneAddresses(): void {
    const here = new Set(Object.values(networkInterfaces()).flatMap((entries) => (entries ?? []).map(({ address }) => address)));
    for (const { protocols } of this.iceConnections()) for (const protocol of protocols) {
      const mine = ownAddress(protocol);
      if (mine && !here.has(mine)) protocol.onPathBroken?.execute(undefined, new Error('the phone has left this network'));
    }
  }

  private trying: ReturnType<typeof setInterval> | null = null;

  /**
   * werift sends five packets to an address within 0.75 s and never tries it again. Two phones behind
   * routers only get through while both send, and one whose mobile data is just coming up starts seconds
   * after the other: they missed each other, and the attempt waited 25 s for nothing (PH-1, native-app/65).
   * Browsers go on trying; so does this, until a path is found.
   */
  private keepTrying(): void {
    if (this.trying) clearInterval(this.trying);
    const end = Date.now() + TRY_FOR_MS;
    const trying = setInterval(() => {
      const looking = this.closedHere || Date.now() > end ? [] : this.iceConnections().filter((ice) => !ice.nominated && !['closed', 'failed'].includes(ice.state));
      if (!looking.length) { clearInterval(trying); return; }
      for (const { checkList } of looking) for (const pair of checkList) if (pair.state === PAIR_FAILED) pair.updateState(PAIR_WAITING);
    }, TRY_AGAIN_MS);
    trying.unref?.();
    this.trying = trying;
  }

  /**
   * While a new path is looked for (`PathMove`) everything takes the old one (RFC 8445 §9). werift goes on
   * receiving on it but sends nothing until a new one is found: the answer to the offer itself was stuck for
   * 3 s, and every message with it.
   */
  private keepSendingOnTheOldPath(ice: IceConnection): void {
    const send = ice.send;
    let old: IceConnection['nominated'];
    ice.send = async (data) => {
      old = ice.nominated ?? old;
      if (ice.nominated || !old?.protocol.sendData || !['new', 'checking'].includes(ice.state)) return send(data);
      await old.protocol.sendData(data, old.remoteAddr);
    };
  }

  private iceConnections(): IceConnection[] {
    const transports = (this as unknown as { iceTransports?: Array<{ connection?: IceConnection }> }).iceTransports ?? [];
    return transports.flatMap(({ connection }) => (connection ? [connection] : []));
  }

  /** The link goes straight to the other device over a network that costs nothing here (`PathMove`). */
  overFreeNetwork(): boolean {
    const links = this.iceConnections();
    return links.length > 0 && links.every(({ nominated }) => {
      const mine = nominated && ownAddress(nominated.protocol);
      if (!nominated || !mine || onMobileData(mine)) return false;
      return nominated.remoteCandidate.type === 'host' || LOCAL_ADDRESS.test(nominated.remoteCandidate.host);
    });
  }

  /**
   * Looking for a new path asks the relay for another port, and werift keeps the earlier one as long
   * as the link lives; the server has 64 of them. The newest stays, and one the link runs over.
   */
  releaseOldRelays(): void {
    for (const ice of this.iceConnections()) {
      const relays = ice.protocols.filter((protocol) => protocol.localCandidate?.type === 'relay');
      for (const old of relays.slice(0, -1)) {
        if (ice.nominated?.protocol === old) continue;
        ice.protocols.splice(ice.protocols.indexOf(old), 1);
        void old.close().catch(() => undefined);
      }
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
export function installNodeWebRtcGlobals(options: { onPhoneSocket?: PhoneSocket } = {}): void {
  onPhoneSocket = options.onPhoneSocket ?? null;
  if (installed) return;
  installServerAddresses();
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
