/**
 * The GUI's side of the peer host (`src/peer-host/peer-host.ts`): what each `PeerHostEvent` means
 * to the app. The same events come from a peer host in the page (browser) or in the embedded node
 * (phone and desktop app), so the app reacts to both the same way.
 */
import type { GraphEvent } from '../../core/device-graph/sync/graph-host';
import type { PeerHostEvent, PeerHostIdentity } from '../../peer-host/peer-host';
import type { NearbyV3RosterMember } from '../services/nearby-v3-runtime';
import { NEARBY_V3_ROOM_ID } from '../../shared/nearby-rooms';

export type MeshPingDiagnostics = {
  lastPingFrom: string | null;
  lastPongFrom: string | null;
  pingedOrigins: string[];
  pongedOrigins: string[];
};

export type PeerHostGui = {
  graphEvent(event: GraphEvent): void;
  /** A neighbor's link is up (and its graph link was asked to open first). */
  neighborConnected(userId: string, roomId: string): void;
  linkOpened(userId: string): void;
  manifestCompatibility(): void;
  pings: () => MeshPingDiagnostics;
  nearbyCounts(nearby: number, online: number, roomId: string): void;
  nearbyRoster(members: NearbyV3RosterMember[], entryUserIds: string[]): void;
};

export function peerHostEventHandler(gui: PeerHostGui): (event: PeerHostEvent) => void {
  return (event) => {
    switch (event.type) {
      case 'graph': gui.graphEvent(event.event); return;
      case 'neighbor-connected': gui.neighborConnected(event.userId, event.roomId); return;
      case 'link-opened': gui.linkOpened(event.userId); return;
      case 'manifest-compatibility': gui.manifestCompatibility(); return;
      case 'ping': case 'pong': {
        const diag = gui.pings();
        const origins = event.type === 'ping' ? diag.pingedOrigins : diag.pongedOrigins;
        if (event.type === 'ping') diag.lastPingFrom = event.fromUserId; else diag.lastPongFrom = event.fromUserId;
        if (!origins.includes(event.fromUserId)) origins.push(event.fromUserId);
        return;
      }
      case 'nearby-counts':
        gui.nearbyCounts(event.nearby, event.online, event.scope === 'nearby' ? NEARBY_V3_ROOM_ID : event.scope.slice('place:'.length));
        return;
      case 'nearby-roster': gui.nearbyRoster(event.members, event.entries.map((entry) => entry.card.userId)); return;
    }
  };
}

/** My identity for the peer host: my user id and stage name, and my complete key pair. */
export function peerHostIdentity(
  user: { id?: string; stageName?: string } | null | undefined,
  storedPair: unknown,
): PeerHostIdentity | null {
  const pair = storedPair as { pub?: string; priv?: string; epub?: string; epriv?: string } | null;
  if (!user?.id || !pair?.pub || !pair.priv || !pair.epub || !pair.epriv) return null;
  return { userId: user.id, stageName: user.stageName || user.id, pair: { pub: pair.pub, priv: pair.priv, epub: pair.epub, epriv: pair.epriv } };
}
