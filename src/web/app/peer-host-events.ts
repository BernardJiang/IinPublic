/**
 * The GUI's side of the peer host (`src/peer-host/peer-host.ts`): what each `PeerHostEvent` means
 * to the app. The same events come from a peer host in the page (browser) or in the embedded node
 * (phone and desktop app), so the app reacts to both the same way.
 */
import type { GraphEvent } from '../../core/device-graph/sync/graph-host';
import type { CoreRequest } from '../../core/protocol';
import { PeerHost, type PeerHostEvent, type PeerHostIdentity, type PeerHostPorts } from '../../peer-host/peer-host';
import { RemotePeerHost, type PeerHostClient } from '../../peer-host/client';
import type { PeerHostSettings } from '../../peer-host/protocol';
import { getOrCreateLibp2pMeshSession } from '../services/p2p-libp2p-mesh-session';
import { createFallbackMeshSession } from '../services/p2p-mesh-session-fallback';
import { getOrCreateP2PSession } from '../services/p2p-webrtc-session';
import type { WebGunService } from '../services/web-gun-service';
import type { NearbyV3RosterMember } from '../services/nearby-v3-runtime';
import { NEARBY_V3_ROOM_ID } from '../../shared/nearby-rooms';
import type { UnattendedAnswered, UnattendedPolicy } from '../../peer-host/unattended-talks';
import type { ResponseSubmitEffects } from '../../core/response-submit-effects';
import type { ChatbotReplyEffects } from '../../core/chatbot-reply-effects';
import type { KnownPerson } from '../../shared/types';
import { getTalkIntakeFilters } from '../ui/talk-intake-filters';
import { getLocationAutoMatchConsent } from '../ui/ui-settings-storage';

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
  unattendedAnswered(event: UnattendedAnswered): void;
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
      case 'unattended-answered': gui.unattendedAnswered(event); return;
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

/**
 * The GUI's peer host: the embedded node's (it offers `peerHost`), driven over the core channel,
 * or one in this page (a browser). Both report through `ports.emit`.
 */
export function createPeerHostClient(
  nodeCore: ((request: CoreRequest) => Promise<any>) | null,
  ports: PeerHostPorts,
  nearby: () => Pick<PeerHostSettings, 'countIdentity' | 'position' | 'pinnedAttestorKeys' | 'unattended'>,
): PeerHostClient {
  if (!nodeCore) return new PeerHost(ports);
  return new RemotePeerHost({
    core: nodeCore,
    identity: ports.identity,
    settings: () => {
      const forwarding = ports.forwardingSettings();
      return {
        authoritativeDirectTalkDelivery: ports.authoritativeDirectTalkDelivery,
        ...(forwarding ? { forwarding } : {}),
        nearbyConfig: ports.nearbyConfig(),
        ...nearby(),
      };
    },
    emit: ports.emit,
    ...(ports.log ? { log: ports.log } : {}),
  });
}

/** What the node may do with Talks while no window is open: the window's own intake and chatbot settings. */
export function unattendedPolicy(
  chatbotEnabled: boolean,
  user: { knownPeople?: KnownPerson[]; reputation?: { ageVerified?: boolean } } | null | undefined,
  travelerIds: Iterable<string>,
): UnattendedPolicy {
  return {
    chatbotEnabled,
    intakeFilters: getTalkIntakeFilters(),
    knownContactIds: (user?.knownPeople || []).map((person) => person.userId),
    travelerIds: [...travelerIds],
    ageVerified: !!user?.reputation?.ageVerified,
    locationConsent: getLocationAutoMatchConsent(),
  };
}

/**
 * The node answered a Talk while the window was closed: the answer went out, so do only this
 * window's part (its records of the exchange, a conversation on a match) without sending again.
 */
export function finishUnattendedAnswer(event: UnattendedAnswered, deps: {
  submitter: Pick<ResponseSubmitEffects, 'submit'>;
  chatbot: Pick<ChatbotReplyEffects, 'markHandled'>;
  ui: { recordChatbotAnsweredTalk(talk: any, answers: any[], outcome: 'match' | 'mismatch'): void };
}): void {
  deps.chatbot.markHandled(event.talkId, event.authorId, event.talkData);
  void deps.submitter.submit({
    talkId: event.talkId, talkData: event.talkData, answers: event.answers, isChatbotResponse: true,
    authorId: event.authorId, authorName: event.authorName, isAutoResponse: true, skipSend: true,
  }).then(() => deps.ui.recordChatbotAnsweredTalk({ ...event.talkData, id: event.talkId, authorId: event.authorId }, event.answers, event.outcome))
    .catch((error) => console.warn('[unattended] finishing an answer failed:', error));
}

/** Mesh sessions over libp2p, falling back to the WebRTC session (the p2pNodeEnabled flag). */
export function libp2pMeshSessions(deps: {
  apiBase: () => string;
  gunService: WebGunService;
  ensureLibp2pNode: () => Promise<unknown>;
}): NonNullable<PeerHostPorts['createSession']> {
  return (params) => createFallbackMeshSession({
    primaryFactory: () => getOrCreateLibp2pMeshSession({
      conversationId: params.conversationId,
      localUserId: params.localUserId,
      localPub: params.localPub,
      localPair: params.localPair,
      otherUserId: params.otherUserId,
      otherPub: params.otherPub,
      gunService: deps.gunService,
      ensureLibp2pNode: deps.ensureLibp2pNode,
      onRemoteMeshFrame: params.onRemoteMeshFrame,
    }),
    fallbackFactory: () => getOrCreateP2PSession({
      apiBase: deps.apiBase(),
      conversationId: params.conversationId,
      localUserId: params.localUserId,
      localPub: params.localPub,
      localPair: params.localPair,
      otherUserId: params.otherUserId,
      otherPub: params.otherPub,
      isInitiator: params.isInitiator,
      // S2: Gun pub/sub signaling for the mesh fallback session too.
      gun: deps.gunService.getGun(),
      onRemoteMeshFrame: params.onRemoteMeshFrame,
    }),
    onFallback: (cause, error) => {
      console.warn(`[Mesh] falling back to WebRTC session after libp2p ${cause} failure`, error);
    },
  });
}
