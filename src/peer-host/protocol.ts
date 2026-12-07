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
import type { UnattendedPolicy } from './unattended-talks';

export const PEER_HOST_CAPABILITY = 'peerHost';

export type NearbyStatsBounds = { west: number; south: number; east: number; north: number };

/** What the GUI knows and the node cannot find out itself (yet): where I am, settings. */
export type PeerHostSettings = {
  /** My stage name now (it shows on my Nearby card); a rename arrives here. */
  stageName?: string;
  authoritativeDirectTalkDelivery: boolean;
  forwarding?: Partial<ForwardingSettings>;
  nearbyConfig: NearbyV3Config;
  countIdentity?: NearbyCountIdentity | null;
  /** My public point and scope for my Nearby card; null: not in Nearby or a Place. */
  position?: { point: PublicLocation; traveler: boolean; scope?: NearbyCardScope } | null;
  /** The page is hidden: Nearby's own pause rule (§3.7). */
  paused?: boolean;
  /** What the node may do with arriving Talks while no window is open (step 3). */
  unattended?: UnattendedPolicy;
  /** Attestors whose Nearby beacons this app trusts (from the signed manifest). */
  pinnedAttestorKeys?: NearbyAttestorKey[];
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
};

/** Mesh and Nearby operations the GUI may ask for, by name (`peer.call`). */
export type PeerHostCall =
  | { method: 'joinRoom'; args: [roomId: string, members: Array<{ userId: string; stageName?: string; pub?: string; epoch?: string }>, options?: { replace?: boolean; personal?: boolean }] }
  | { method: 'leaveRoom'; args: [] }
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
  | { method: 'nearbyDiagnostics'; args: [] }
  /** e2e only: a neighbor's secure session, and rebuilding its link. */
  | { method: 'testSession'; args: [userId: string] }
  | { method: 'testReconnect'; args: [userId: string, timeoutMs: number] }
  | { method: 'testMeshDiagnostics'; args: [] }
  | { method: 'nearbyHubStats'; args: [bounds?: NearbyStatsBounds] }
  | { method: 'nearbyMeetNewPeople'; args: [] }
  | { method: 'nearbyBackToFirstGroup'; args: [] };

export type PeerHostRequest =
  | { name: 'peer.start'; identity: PeerHostIdentity; settings: PeerHostSettings }
  | { name: 'peer.settings'; settings: Partial<PeerHostSettings> }
  | { name: 'peer.stop' }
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
