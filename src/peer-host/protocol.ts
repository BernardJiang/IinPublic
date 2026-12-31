/**
 * The GUI ↔ Node peer-host protocol (owner direction 2026-12-06): on a phone or desktop app the
 * peer host runs in the embedded node and the GUI drives it with these requests, sent on the same
 * authenticated loopback channel as core requests (`/api/core` and the device WebSocket). A node
 * that offers this says so with the `peerHost` capability in `core.capabilities`.
 */
import type { PeerHostEvent, PeerHostIdentity } from './peer-host';
import type { ForwardingSettings } from '../shared/mesh-forwarding-policy';
import type { NearbyCardScope, NearbyCountIdentity } from '../shared/nearby-v3-card';
import type { NearbyV3Config } from '../shared/nearby-v3-config';
import type { NearbyAttestorKey } from '../shared/nearby-v3-attestation';
import type { PublicLocation } from '../shared/public-location';
import type { NearbyPrivacyMode } from '../shared/nearby-rooms';
import type { ActiveExchangeRoom } from '../shared/active-exchange-room';
import type { LocalSearchSettings } from '../shared/nearby-local-search';
import type { QuietSettings } from '../shared/quiet-places';
import type { UnattendedPolicy } from './unattended-talks';
import type { DmCall, DmConnection } from './dm-host';

export const PEER_HOST_CAPABILITY = 'peerHost';
export const NODE_BROADCAST_CAPABILITY = 'nodeBroadcastOn';

export type NearbyStatsBounds = { west: number; south: number; east: number; north: number };

export type NearbyPosition = { point: PublicLocation; traveler: boolean; scope?: NearbyCardScope };

/**
 * Quiet places and hours (§3.5), for the node to follow while no window shows the app: it hides or
 * blurs me when they begin and goes on looking for people when they end.
 */
export type QuietPlan = {
  settings: QuietSettings;
  /** The window's last GPS fix (a Resident's). The node uses a newer one of its own (`LocationPlan`). */
  residentFix: { latitude: number; longitude: number } | null;
  /** My card's point when nothing is quiet, and at the wide "blur" area. */
  normal: NearbyPosition | null;
  blurred: NearbyPosition | null;
  room: ActiveExchangeRoom | null;
};

/**
 * How the node acts on the phone's own location while no window shows the app (owner, 2026-12-23).
 * Absent: I appear at a point I chose, or this device has no GPS.
 */
export type LocationPlan = {
  /** When the window read the fix it knows. */
  fixAt: number;
  /** My Nearby card moves with me (not in a Place, not at a travel point). */
  moves: boolean;
  /** Nearby shows me at a point picked on the map: my own location is not reported or recorded. */
  travelling: boolean;
  /** Others see me marked as a Traveler also at my own location: this device has no GPS. */
  traveler: boolean;
  /** The daily track is on in Settings. */
  record: boolean;
  /** "Follow my location while the app is closed" is on in Settings (off by default; owner, 2026-12-26). */
  whileClosed: boolean;
  areaMode: NearbyPrivacyMode;
  /** The square I was last shown in: it stays until I am clearly out of it. */
  square: PublicLocation | null;
  /**
   * The Place I am in and leave by walking away (`place-leave-rules.ts`): its pin, the room I go back to, and the
   * window's last fix (`fixAt`): a page still alive behind a closed app may read a newer one than the node has.
   */
  place?: {
    id: string; latitude: number; longitude: number; awayMs: number; nearbyRoom: ActiveExchangeRoom;
    here: { latitude: number; longitude: number; accuracy?: number } | null;
  };
};

/** What the GUI knows and the node cannot find out itself (yet): where I am, settings. */
export type PeerHostSettings = {
  /** My stage name now (it shows on my Nearby card); a rename arrives here. */
  stageName?: string;
  authoritativeDirectTalkDelivery: boolean;
  forwarding?: Partial<ForwardingSettings>;
  nearbyConfig: NearbyV3Config;
  countIdentity?: NearbyCountIdentity | null;
  /** My public point and scope for my Nearby card; null: not in Nearby or a Place. */
  position?: NearbyPosition | null;
  /** Looking for people over Wi-Fi and Bluetooth (Android). */
  localSearch?: LocalSearchSettings;
  /** Absent: no quiet place or hours are set. */
  quiet?: QuietPlan | undefined;
  location?: LocationPlan | undefined;
  /** The page is hidden: Nearby's own pause rule (§3.7). */
  paused?: boolean;
  /** What the node may do with arriving Talks while no window is open (step 3). */
  unattended?: UnattendedPolicy;
  /** Current account blocks, in addition to the node's pairwise block lookup. */
  broadcastBlockedUserIds?: string[];
  /** Attestors whose Nearby beacons this app trusts (from the signed manifest). */
  pinnedAttestorKeys?: NearbyAttestorKey[];
  /**
   * The node switch (owner 2026-12-07): false = stop using the network once no window shows the
   * app; the node always runs while one does. Absent = on.
   */
  background?: boolean;
  /** The networks the node may use (Settings → Network); absent = allowed. */
  networks?: { cellular?: boolean; wifi?: boolean };
  /** The window is hidden (the app left the screen) though its page may still run. */
  windowHidden?: boolean;
  /** My contacts' pinned signing keys (user id → pub), checked on each link's handshake. */
  pinnedIdentities?: Record<string, string>;
  /** The same for the keys messages are encrypted with (user id → epub). */
  pinnedEpubs?: Record<string, string>;
};

/** The mirror the GUI reads synchronously; sent with every `peer.events` answer. */
export type PeerHostState = {
  running: boolean;
  /** Direct neighbors by user id: their proven signing key and, when known, encryption key. */
  neighbors: Record<string, { pub: string; epub?: string }>;
  roomMemberIds: string[];
  liveNeighborIds: string[];
  openLinks: string[];
  personalReady: boolean;
  nearby: null | {
    entries: unknown[];
    groupInfo: unknown;
    audienceInfo: unknown;
    diagnostics: Record<string, unknown>;
  };
  forwardingDiagnostics?: unknown;
  /** The node switch is off and no window shows the app: no links, no network until it does. */
  networkPaused?: boolean;
  /** My DM links by conversation id (state and handshake), when the node owns them. */
  dm?: Record<string, DmConnection>;
};

/** Mesh and Nearby operations the GUI may ask for, by name (`peer.call`). */
export type PeerHostCall =
  | { method: 'joinRoom'; args: [roomId: string, members: Array<{ userId: string; stageName?: string; pub?: string; epoch?: string }>, options?: { replace?: boolean; personal?: boolean }] }
  | { method: 'leaveRoom'; args: [options?: { switching?: boolean }] }
  | { method: 'networkChanged'; args: [] }
  | { method: 'resumeRoomConnections'; args: [] }
  | { method: 'setGraphOwed'; args: [userIds: string[]] }
  | { method: 'offeredTo'; args: [userIds: string[]] }
  | { method: 'cacheTalkBody'; args: [talkId: string, talkData: Record<string, unknown>] }
  | { method: 'openPersonalLink'; args: [userId: string] }
  | { method: 'waitForConnectedNeighbor'; args: [userId: string, timeoutMs: number] }
  | { method: 'updateForwardingSettings'; args: [settings: Partial<ForwardingSettings>] }
  | { method: 'graphOpen'; args: [userId: string] }
  | { method: 'graphReopen'; args: [userId: string] }
  | { method: 'graphClose'; args: [userId: string] }
  /** `generation` names the GUI's runtime: a new one (a new scope) gets a fresh node runtime. */
  | { method: 'nearbyStart'; args: [generation?: number] }
  | { method: 'nearbyStop'; args: [] }
  | { method: 'nearbyRefresh'; args: [] }
  | { method: 'nearbyRefreshCounts'; args: [] }
  | { method: 'nearbyGossipNow'; args: [] }
  | { method: 'testSeekPath'; args: [userId: string] }
  | { method: 'nearbyAliveCheckNow'; args: [] }
  | { method: 'nearbyDiagnostics'; args: [] }
  /** The Wi-Fi and Bluetooth search as Settings shows it (`LocalSearchState`); null: not running. */
  | { method: 'localSearchState'; args: [] }
  /** e2e only: a neighbor's secure session, and rebuilding its link. */
  | { method: 'testSession'; args: [userId: string] }
  | { method: 'testReconnect'; args: [userId: string, timeoutMs: number] }
  | { method: 'testMeshDiagnostics'; args: [] }
  /** Android debug qualification only. Pause or inspect the Node-owned manifest exchange. */
  | { method: 'testProtocolManifest'; args: [action: 'hold' | 'status' | 'release'] }
  | { method: 'nearbyHubStats'; args: [bounds?: NearbyStatsBounds] }
  | { method: 'nearbyHubVisited'; args: [] }
  | { method: 'nearbyMeetNewPeople'; args: [] }
  | { method: 'nearbyBackToFirstGroup'; args: [] }
  /** Direct messages: the node owns the links (owner direction 2026-12-07). */
  | DmCall;

export type PeerHostRequest =
  | { name: 'peer.start'; identity: PeerHostIdentity; settings: PeerHostSettings }
  | { name: 'peer.settings'; settings: Partial<PeerHostSettings> }
  | { name: 'peer.stop' }
  /** Android service reports Activity visibility independently of the WebView. */
  | { name: 'peer.nativeForeground'; foreground: boolean }
  /**
   * The app's service started the node with no window (Android restarts a crashed service): the
   * pair from OS keystore custody restarts the host the last window ran, for the same identity only.
   */
  | { name: 'peer.resume'; pair: PeerHostIdentity['pair'] }
  | { name: 'peer.events'; ack?: number; waitMs?: number }
  | { name: 'peer.call'; call: PeerHostCall };

/** `epoch` names this node process: when it changes, the GUI's old `ack` means nothing there. */
export type PeerHostEventsAnswer = { events: PeerHostEvent[]; seq: number; epoch: string; state: PeerHostState };

export function isPeerHostRequest(request: unknown): request is PeerHostRequest {
  const name = (request as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name.startsWith('peer.');
}
