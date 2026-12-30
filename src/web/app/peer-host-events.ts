/**
 * The GUI's side of the peer host (`src/peer-host/peer-host.ts`): what each `PeerHostEvent` means
 * to the app. The same events come from a peer host in the page (browser) or in the embedded node
 * (phone and desktop app), so the app reacts to both the same way.
 */
import type { NearbyReadinessGap } from '../../shared/nearby-local-search';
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
import { UNATTENDED_ANSWERS_COLLECTION, unattendedAnswerKey, type UnattendedAnswered, type UnattendedPolicy } from '../../peer-host/unattended-talks';
import type { ResponseSubmitEffects } from '../../core/response-submit-effects';
import type { ChatbotReplyEffects } from '../../core/chatbot-reply-effects';
import type { KnownPerson } from '../../shared/types';
import { getTalkIntakeFilters } from '../ui/talk-intake-filters';
import { getLocationAutoMatchConsent } from '../ui/ui-settings-storage';
import { recordMatchCollectionOffer } from '../services/match-collection-session';
import { NODE_BROADCAST_CAPABILITY, PEER_HOST_CAPABILITY } from '../../peer-host/protocol';
import type { CoreRequester } from '../services/node-core-link';

export async function nodePeerCapabilities(core: CoreRequester | null | undefined) {
  const answer = core ? await core({ name: 'core.capabilities' }).catch(() => null) : null;
  const features: unknown[] = Array.isArray(answer?.features) ? answer.features : [];
  const inNode = features.includes(PEER_HOST_CAPABILITY);
  return { inNode, broadcastOn: inNode && features.includes(NODE_BROADCAST_CAPABILITY) };
}

export function presentNodeBroadcast(
  { roomId, talkId, peers, at }: Extract<PeerHostEvent, { type: 'broadcast-offered' }>,
  currentRoomId: string | undefined,
  noteDelivery: (talkId: string, peerId: string) => void,
  showOutgoing: (peers: string[]) => void,
): void {
  const when = new Date(at);
  for (const peerId of peers) {
    recordMatchCollectionOffer(peerId, talkId, when);
    noteDelivery(talkId, peerId);
  }
  if (roomId === currentRoomId) showOutgoing(peers);
}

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
  peerTooOld(userId: string): void;
  broadcastOffered?(event: Extract<PeerHostEvent, { type: 'broadcast-offered' }>): void;
  manifestCompatibility(): void;
  /** The node linked to another phone nearby (LAN or Wi-Fi Direct). */
  localPeer(): void;
  trackRecorded(): void;
  placeLeft(placeId: string): void;
  /** The node's search needs a phone switch the user turned off. */
  localSearchGap(gap: NearbyReadinessGap): void;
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
      case 'peer-too-old': gui.peerTooOld(event.userId); return;
      case 'broadcast-offered': gui.broadcastOffered?.(event); return;
      case 'manifest-compatibility': gui.manifestCompatibility(); return;
      case 'local-peer': gui.localPeer(); return;
      case 'track-recorded': gui.trackRecorded(); return;
      case 'place-left': gui.placeLeft(event.placeId); return;
      case 'local-search-gap': gui.localSearchGap(event.gap); return;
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
  nearby: () => Pick<PeerHostSettings, 'countIdentity' | 'position' | 'pinnedAttestorKeys' | 'unattended' | 'pinnedIdentities' | 'pinnedEpubs' | 'background' | 'windowHidden' | 'networks' | 'broadcastBlockedUserIds'>,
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

/**
 * The app is off the screen. Android's WebView keeps the page "visible" after HOME or screen-off,
 * so the Activity's pause flag (`__iinpublicNativePaused`, MainActivity.onPause) counts too.
 */
export function windowHidden(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState === 'hidden' || (window as { __iinpublicNativePaused?: boolean }).__iinpublicNativePaused === true;
}

/** My contacts' pinned keys by user id: the node checks them on each link's handshake and before it encrypts. */
export function pinnedKeysOf(user: { knownPeople?: KnownPerson[] } | null | undefined): Required<Pick<PeerHostSettings, 'pinnedIdentities' | 'pinnedEpubs'>> {
  const pinnedIdentities: Record<string, string> = {};
  const pinnedEpubs: Record<string, string> = {};
  for (const person of user?.knownPeople ?? []) {
    if (person.userId && person.identityPub) pinnedIdentities[person.userId] = person.identityPub;
    if (person.userId && person.identityEpub) pinnedEpubs[person.userId] = person.identityEpub;
  }
  return { pinnedIdentities, pinnedEpubs };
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

export type UnattendedFinisherDeps = {
  core: () => ((request: CoreRequest) => Promise<any>) | null;
  submitter: Pick<ResponseSubmitEffects, 'submit'>;
  chatbot: Pick<ChatbotReplyEffects, 'markHandled'>;
  ui: { recordChatbotAnsweredTalk(talk: any, answers: any[], outcome: 'match' | 'mismatch'): void };
  /** When to look for notes left from before this window (default: shortly after start, then again). */
  sweepDelaysMs?: number[];
};

/**
 * The node answered a Talk while the window was closed: the answer went out, so do only this
 * window's part (its records of the exchange, a conversation on a match) without sending again.
 * The node keeps each note in the device core (`unattendedAnswers`); the window finishes the notes
 * as they arrive and, at start, those a node restart left behind, then removes each one.
 */
export function unattendedAnswerFinisher(deps: UnattendedFinisherDeps): (event: UnattendedAnswered) => void {
  const started = new Set<string>();
  const finish = async (event: UnattendedAnswered): Promise<void> => {
    const key = unattendedAnswerKey(event.talkId, event.authorId);
    if (started.has(key)) return;
    started.add(key);
    try {
      deps.chatbot.markHandled(event.talkId, event.authorId, event.talkData);
      const result = await deps.submitter.submit({
        talkId: event.talkId, talkData: event.talkData, answers: event.answers, isChatbotResponse: true,
        authorId: event.authorId, authorName: event.authorName, isAutoResponse: true,
        // No outcome: the node stopped before it knew, maybe before sending. Sending again is safe
        // (the graph does not write the same answers twice); not sending could lose the answer.
        skipSend: event.outcome !== undefined,
      });
      // A note kept before the send has no outcome yet (the node stopped right after): the commit says.
      const outcome = event.outcome ?? (result === 'match' || result === 'mismatch' ? result : undefined);
      if (outcome) deps.ui.recordChatbotAnsweredTalk({ ...event.talkData, id: event.talkId, authorId: event.authorId }, event.answers, outcome);
      await deps.core()?.({ name: 'collection.remove', collection: UNATTENDED_ANSWERS_COLLECTION, keys: [key] } as CoreRequest);
    } catch (error) {
      started.delete(key); // the note stays in the core; the next sweep tries again
      console.warn('[unattended] finishing an answer failed:', error);
    }
  };
  const sweep = async (): Promise<void> => {
    const core = deps.core();
    if (!core) return;
    const notes = await core({ name: 'collection.snapshot', collection: UNATTENDED_ANSWERS_COLLECTION } as CoreRequest).catch(() => ({})) as Record<string, unknown>;
    for (const note of Object.values(notes ?? {})) {
      const event = note as UnattendedAnswered;
      if (event?.type === 'unattended-answered' && event.talkId && event.authorId && Array.isArray(event.answers)) await finish(event);
    }
  };
  for (const delayMs of deps.sweepDelaysMs ?? [3_000, 30_000]) {
    const timer = setTimeout(() => { void sweep(); }, delayMs);
    (timer as { unref?: () => void }).unref?.();
  }
  return (event) => { void finish(event); };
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
