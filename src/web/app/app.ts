import { userIdProvesKeys } from '../../shared/user-key-id';
import { User, GPSCoordinate, Talk, type IpfsAttachment, InteractionKind } from '../../shared/types';
import { noteIntakeRejection, noteIntakeStep } from './intake-diagnostics';
import type { BlockSignalPayload } from '../../shared/block-signal';
import { restoreLastTab } from '../ui/app-shell-controls';
import {
  deriveBackendApiBaseFromLocation,
  KEY_CUSTODY_DEVICE_SECRET_STORAGE,
  KEY_CUSTODY_STORAGE,
  WebGunService,
} from '../services/web-gun-service';
import { WebUserService } from '../services/web-user-service';
import { readNativeBackgroundEvents } from '../services/native-background-events';
import { WebIdentityLinkService } from '../services/web-identity-link-service';
import { WebDeviceHandoffService } from '../services/web-device-handoff-service';
import { WebDeviceSyncService } from '../services/web-device-sync-service';
import { WebAttestationService } from '../services/web-attestation-service';
import { OFFICIAL_APPLICATION_ID, OFFICIAL_SIGNING_IDENTITY_HASH } from '../../shared/official-build-credential';
import { addSyncedMessage, mergeMessagesWithSynced, type SyncedMessage } from '../services/web-device-sync-message-cache';
import { showDeviceSyncConflictDialog } from '../ui/device-sync-conflict-dialog';
import { readLinkedDeviceRecords } from '../ui/linked-devices-dialog';
import {
  WebChatroomService,
} from '../services/web-chatroom-service';
import { PlaceChatClient } from '../services/place-chat-client';
import { WebTalkService } from '../services/web-talk-service';
import { connectIosAppUI } from '../services/ios-app-ui';
import { fetchActiveRooms, getNearbyPeopleSort, getRoomListSort, setPlaceVisitTimes } from '../services/active-rooms-client';
import { NEARBY_DISTRICT_METERS } from '../../shared/nearby-rooms';
import { BlockStatusCache } from '../services/block-status-cache';
import { isPageHidden, throttleWhileHidden } from '../services/throttle-while-hidden';
import { fetchWithTimeout } from '../services/fetch-with-timeout';
import { TalkCompletionPipeline } from '../services/talk-completion-pipeline';
import { bufferEmitsUntilReleased } from '../services/early-emit-buffer';
import { FetchNearbyV3Hub, type NearbyV3RosterMember } from '../services/nearby-v3-runtime';
import type { NearbyCountIdentity } from '../../shared/nearby-v3-card';
import { nearbyV3AttestorKeysFromManifest, nearbyV3ConfigFromManifest } from '../../shared/nearby-v3-config';
import { IncomingTalkBudget } from '../../shared/incoming-talk-budget';
import { shownName } from '../ui/person-names';
import { placeCatalogueDue, placesMissingFromCatalogue } from '../ui/room-list-view';
import { ACTIVE_ROOMS_PAGE } from '../../shared/active-rooms';
import { loadQuietSettings, onQuietSettingsChange } from '../services/quiet-settings-store';
import { quietStateFor, type QuietState } from '../../shared/quiet-places';
import { movedEnough, shouldFollowGps } from '../../shared/location-follow';
import { installGpsFollow } from './gps-follow';
import { setCachedLocation } from '../services/location-cache';
import type { MapBounds, MapPresenceDot } from '../../shared/map-dots';
import { areasWithoutPeople, VisitedAreas } from '../services/visited-areas';
import { freshBroadcastPoint, placePinPoint } from './public-point-sources';
import { baselineRoomCheckpoint, manifestRoomCheckpoint, nearbyExchangeRoom } from './room-checkpoint';
import { PlaceLeaving } from './place-auto-leave';
import { isAtPlace } from '../../shared/place-leave-rules';
import { publicLocationWithHysteresis, snapPublicLocation, publicLocationPrecisionMeters, publicLocationRegion, type PublicLocation } from '../../shared/public-location';
import { isNearbyAudienceCandidate } from '../../shared/nearby-v3-audience';
import { getAnsweredTalkId } from '../ui/answered-talks';
import { setGraphChatbotSource } from '../ui/graph-chatbot';
import { setRememberedAnswersSource } from '../ui/remembered-answers';
import { getMyTalk, getMyTalks, setMyTalks } from '../ui/my-talks-storage';
import { invalidateTagPopularity, openGraphPage } from '../ui/graph-focus';
import { isUserScrolling } from '../ui/user-scrolling';
import { applyTalkRevisionToAnsweredCopy } from '../ui/talk-completion';
import { getUnsentBroadcastTalkIdsForReceiver } from '../ui/broadcast-delivery-selection';
import { DeclinedRetry } from '../../core/declined-retry';
import { BlockSignalEffects } from '../../core/block-signal-effects';
import { BATCH_MAX_ITEMS } from '../../core/device-graph/sync/batch-limits';
import { loadConnectivitySettings, nearbyAreaMode, routePreferencesFromSettings, saveConnectivitySettings, type ConnectivitySettings, backgroundTalkAgentEnabled } from '../ui/connectivity-settings';
import { WebConversationService } from '../services/web-conversation-service';
import { WebContentNodeService, type WebContentNode } from '../services/web-content-node-service';
import { WebLedgerService } from '../services/web-ledger-service';
import { MapMatchView } from '../services/map-match-view';
import { exchangeMapMatchSource } from '../services/map-match-source';
import type { MapMatchSource } from '../../shared/map-matches';
import { UIManager } from '../ui/ui-manager';
import { registerProfileEventHandlers } from './profile-event-handlers';
import { registerMessagingEventHandlers } from './messaging-event-handlers';
import { registerTalkEventHandlers } from './talk-event-handlers';
import { setTravelers } from '../ui/avatar-marks';
import { registerRoomEventHandlers, type CustomRoomRequest } from './room-event-handlers';
import {
  registerTechSupportDelegateHandlers,
  registerTechSupportInboxHandlers,
} from './techsupport-event-handlers';
import { DeviceGraphHostFacade } from './device-graph-host-facade';
import { registerConnectivityEventHandlers } from './connectivity-event-handlers';
import { registerConversationSessionHandlers } from './conversation-session-handlers';
import { registerGunUiForwarding } from './host-lifecycle-handlers';
import { registerOpenedMatch } from './opened-match';
import { createLocationReport, WhereaboutsTrackingController } from './whereabouts-tracking-controller';
import type { BroadcastAudiencePreview } from '../ui/broadcast-audience-preview';
import { LocationPrivacy } from '../../shared/location';
import { isPlaceRoomId, parseAnchorCell } from '../../shared/place-rooms';
import { MAX_LIVE_PLACES_PER_CELL } from '../../shared/place-lifecycle';
import { createSignedPlaceDescriptor } from '../../shared/place-descriptor';
import {
  ROOM_CREATE_MAX_BLOCKS_EXCLUSIVE,
  ROOM_CREATE_MIN_FRIEND_MARKS,
} from '../../shared/room-creation-credit';
import {
  CONTACTS_ONLY_SCOPE_ID,
  isLocalOnlyRoomScope,
  NEARBY_V3_ROOM_ID,
  hasRoomChat,
  isPersonalListScope,
  isCatchUpRecipient,
  isNearbyPublicMode,
  isNearbyRoomId,
  type NearbyPrivacyMode,
} from '../../shared/nearby-rooms';
import { applyPublicChatroomHierarchy, getAllChatroomIds } from '../../shared/chatroom-hierarchy';
import {
  isRenderableSystemAnnouncement,
  isVerifiedTechSupportIdentity,
  readVerifiedTechSupportIdentity,
  type TechSupportIdentity,
} from '../../shared/system-announcements';
import { pickLatestTalkIdFromIncomingCluster } from '../../shared/incoming-talk-ids';
import { ensureGraphAnswerHistory, graphAnswerHistoryTalkIds, setGraphAnswerHistorySource } from '../ui/graph-answer-history';
import { getFlatAnswerHistory, getTalkContentKey, onAnswersRecorded, setAnswerHistoryCore, setFlatAnswerHistory, upsertFlatAnswerHistory } from '../ui/answer-history-storage';
import { checkIfMatch } from '../../shared/talk-engine';
import { computeTalkIdFromTalkData } from '../../shared/cid';
import { getDevStageZeroMaxGlobalMembers, isDevStageZero, isDevStageZeroSelfHeal } from '../dev-stage-env';
import { purgeDevStageZeroGraph } from '../dev-stage-seeds';
import {
  isTechSupportUser,
  TECHSUPPORT_ANNOUNCEMENT_TRUST_ANCHORS,
  TECHSUPPORT_ROOT_USER_ID,
  TECHSUPPORT_STAGE_NAME,
} from '../../shared/techsupport';
import {
  renderGreeting,
  verifySupportAck,
  type SupportAckLocale,
  type SignedSupportAck,
} from '../../shared/techsupport-greeting';
import techsupportSupportAckBundle from '../../shared/techsupport-support-ack.signed.json';
import {
  answeredQuestionKey,
  buildSupportFaqEntry,
  lookupSupportAnswer,
  supportAutoAnswerMessageId,
  supportHumanAnswerMessageId,
  supportQuestionKey,
  type SupportInboxEntry,
} from '../../shared/techsupport-faq';
import { signFaqEntry, faqEntryOf, type SignedFaqEntry } from '../../shared/techsupport-faq-entry';
import {
  applyRawFaqEntry,
  fetchFaqEntryFromServer,
  fetchRecentFaqEntriesFromServer,
  readSeedFaqBundle,
} from '../services/techsupport-faq-cache';
import {
  subscribeToRecoveryAnchor,
  fetchRecoveryAnchorFromServer,
  readCachedRecoveryAnchor,
} from '../services/techsupport-recovery-cache';
import {
  signDelegateGrant,
  helperGrantTerms,
  isDelegateGrantInForce,
  isTrustedInviter,
  mayInviteSinceFor,
  type DelegateIssueInput,
  delegateGrantPath,
  DELEGATE_GRANT_DEFAULT_TTL_MS,
  DELEGATE_GRANT_MAX_TTL_MS,
  type TechSupportDelegateGrant,
} from '../../shared/techsupport-delegate';
import {
  readCachedDelegateGrant,
  fetchGrantFromCache,
  isCurrentDelegateGrant,
  readCachedDelegateGrants,
  subscribeToDelegateGrants,
  fetchGrantLive,
  fetchDelegateGrantsFromServer,
  publishDelegateGrantToServer,
  applyRawDelegateGrant,
  isTechSupportKey,
} from '../services/techsupport-delegate-cache';
import {
  createDelegateInvite,
  encodeDelegateInviteCode,
  decodeDelegateInviteCode,
  isDelegateInviteExpired,
  buildDelegateRequest,
  verifyDelegateRequest,
  delegateRequestMatchesInvite,
  delegateRequestPath,
  signTargetedDelegateInvite,
  verifyTargetedDelegateInvite,
  delegateRequestMatchesTargetedInvite,
  targetedDelegateInvitePath,
  type DelegateInvitePayload,
  type TargetedDelegateInvite,
  type TechSupportDelegateRequest,
} from '../../shared/techsupport-delegate-invite';
import { uiLanguageFromProfile, uiText, type UiTranslationKey } from '../ui/ui-translations';
import { getChatbotTemplates, getClosedLocationEnabled, getMatchCollectionEnabled, getNearbyBluetoothEnabled, getNearbyProviderEnabled, getNearbyWifiDirectEnabled, getUiLanguagePreference, getWhereaboutsTrackingEnabled, NEARBY_SETTINGS_EVENT, setMatchCollectionEnabled } from '../ui/ui-settings-storage';
import { hubDiscoveryPathAllowed, type DiscoveryNetworkPath } from '../../shared/nearby-discovery-policy';
import { CONFIG } from '../../shared/config';
import { assignRandomEncounterLocation, deviceHasGps, deviceHasRealGps, readDeviceLocation, ENCOUNTER_LOCATION_EVENT, encounterLocationCoordinate, getEncounterLocation, isGpsFixUnavailable, setEncounterLocation, setGpsFixUnavailable, usesSelfDefinedEncounterLocation, type EncounterLocation } from '../services/encounter-location';
import {
  endMatchCollectionSession,
  getActiveMatchCollectionSession,
  recordMatchCollectionDelivery,
  recordMatchCollectionExchange,
  recordMatchCollectionExchangeForSession,
  recordMatchCollectionOffer,
  recordMatchCollectionTalkAuthored,
  startMatchCollectionSession,
} from '../services/match-collection-session';
import { showEncounterLocationPicker } from '../ui/encounter-location-picker';
import { resolveP2PRuntimeFlags, usesMeshTalkDelivery, type P2PRuntimeFlags } from '../../shared/p2p-runtime';
import { filterTalkPeersByContactPolicy, talkContactPolicyAllowsPeer } from '../../shared/talk-contact-policy';
import { getTalkIntakeFilters, setTalkIntakeFilters, setTalkIntakeFiltersOwner } from '../ui/talk-intake-filters';
import { P2PPresenceClient } from '../services/p2p-presence-client';
import { P2PLocalNodeBridgeClient } from '../services/p2p-local-node-bridge-client';
import type { GraphLinksPort, NearbyRuntimePort, PeerHostClient, PeerMeshPort, RemotePeerHost } from '../../peer-host/client';
import { createPeerHostClient, libp2pMeshSessions, nodePeerCapabilities, peerHostEventHandler, peerHostIdentity, pinnedKeysOf, presentNodeBroadcast, windowHidden, unattendedAnswerFinisher, unattendedPolicy } from './peer-host-events';
import { WebMailboxClient } from '../services/web-mailbox-client';
import { eraseDevice } from '../services/device-wipe';
import { eraseKeepingId, takeUpAfterErase } from '../services/erase-keeping-id';
import { goneUser } from '../services/kept-after-erase';
import { erasedMarksHook } from '../services/erased-messages';
import { parseLinkFragmentPayload, clearLinkFragmentFromUrl } from '../services/identity-link-fragment';
import { listP2PSessions, onP2PSessionCreated, onP2PVersionMismatch, setP2PContactIdentityResolver, type P2PVersionMismatchEvent } from '../services/p2p-webrtc-session';
import { WifiDirectLinkService } from '../services/wifi-direct-link-service';
import { AndroidWifiDirectNative, EmbeddedNodeLocalRelay, readAndroidWifiDirectBridge, resolveWifiDirectLinkFlag } from '../services/android-wifi-direct-native';
import { readNearbyBridge } from '../services/nearby-bridge';
import type { LocalSearchSettings, LocalSearchState, LocalSearchView, NearbyReadinessGap, NearbyStatus } from '../../shared/nearby-local-search';
import type { LocationPlan, QuietPlan } from '../../peer-host/protocol';
import {
  ActiveExchangeRoomController,
  roomDeliveryMatchesActiveRoom,
  type ActiveExchangeRoom,
  type RoomProtocolCheckpoint,
} from '../../shared/active-exchange-room';
import { ProtocolManifestController } from '../../shared/protocol-manifest-controller';
import {
  BUNDLED_PROTOCOL_MANIFEST_HISTORY,
  PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
  PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
} from '../../shared/production-protocol-manifest';
import { P2PRoomDiscoveryService } from '../services/p2p-room-discovery';
import type { P2PMeshTalkBodyPayload, P2PMeshTalkResponsePayload, P2PMeshTalkRetractedPayload } from '../../shared/p2p-mesh-protocol';
import { mergeIncomingTalkCluster, type IncomingTalkClusterWire } from '../../shared/peer-talk-delivery';
import { getSEA, type GunPair } from '../sea-gun';
import { connectExchangeState, exchangeStateSnapshot, markExchangedForTesting, onExchangeStateChanged, refreshExchangeState } from '../services/exchange-state';
import { buildTalkIdentityKey } from '../../shared/cid';
import { applyContactsPrune, getContactsCap, planContactsPrune, unprunePeer } from '../services/contacts-prune';
import { sharedTagCounter } from '../ui/tag-graph-view';
import { deriveLocalPeers } from '../services/local-peer-derivation';
import { connectExchangeCore, upsertExchange } from '../services/exchange-view';
import type { CoreRequest } from '../../core/protocol';
import type { CoreCollection } from '../../core/collections';
import { decideIncomingTalk, talkExpiresAtMs } from '../../core/talk-intake';
import { chatbotWillAct, decideChatbotReply, type ChatbotReplyDecision } from '../../core/chatbot-reply';
import { notifyIfChatbotFailed } from '../ui/incoming-talk-notification';
import { ChatbotReplyEffects } from '../../core/chatbot-reply-effects';
import { ConversationProjectionEffects } from '../../core/conversation-projection-effects';
import { ResponseIngestEffects } from '../../core/response-ingest-effects';
import { ResponseSubmitEffects } from '../../core/response-submit-effects';
import { TalkBroadcastEffects } from '../../core/talk-broadcast-effects';
import { RoomSessionEffects, type RoomSessionState } from '../../core/room-session-effects';
import { planDealFinalization } from '../../core/deal-finalization';
import { drainMailboxEnvelopes } from '../../core/mailbox-drain';
import { createArrivalRetry } from '../../core/arrival-retry';
import { MailboxDeliveryService, mailboxEnvelopeId } from '../../core/mailbox-delivery';
import { authorOutcomeFor, exchangeRecordFor } from '../../core/exchange-recording';
import { attachmentShareKeyPayload, attachmentSharePayload, type AttachmentShareMessagePayload } from '../../core/attachment-share';
import { AttachmentShareEffects, type MailboxAttachmentSharePayload } from '../../core/attachment-share-effects';
import { decodePairResponse, encryptPairResponse, firstKeyHint, pairSecret, type PairResponseContent, type SeaPort } from '../../core/pair-response-crypto';
import type { SeaSigningPair } from '../../shared/p2p-runtime';
import { answeredBeforeFor, isDealEligibleTalk, talkRevisionPairKey } from '../../core/talk-rules';
import { conversationReferencesTalk, isDealMutuallyConfirmed, planRetractionReceipt } from '../../core/retraction';
import { appStorage, appStorageItems, settingsStorage, settingsStorageAsStorage } from '../services/core-storage';
import { SupportMailService } from '../services/support-mail-service';
import { supportChatUser } from '../../shared/support-mail';
import { resolveNativeNode, type CoreRequester, type NativeNode } from '../services/node-core-link';
import type { OfferBatcher } from '../services/offer-batcher';
import { filterVerifiedSupportMessages } from '../ui/verified-support-messages';
import { GraphWaitingOffers } from '../services/graph-waiting-offers';
import type { GraphConversationMessage, GraphEvent } from '../../core/device-graph/sync/graph-host';
import { setGraphTabSnapshot } from '../services/graph-tab-projection';
import { restoreCreatorReplyFilterState } from '../ui/creator-replies-view';
import { connectCoreCollections, dealTalkByConversationView, needKeyByConversationView } from '../services/core-views';
import { getPinnedIds } from '../ui/list-pins';
import { markStartupPhase } from '../performance/startup-metrics';
import { filterTalkForRecipient } from '../../shared/tag-identity';
import { tagAtom } from '../../core/device-graph/exchanged';
import { NEARBY_REPEAT_WINDOW_MS } from '../../core/device-graph/nearby-events';
import { getMyConversations } from '../ui/my-conversations-storage';
import { coalesced } from '../services/coalesced-refresh';
import type { CoreChangeSource } from '../../core/core-runtime';
import { createDurableDeliveryAdapters } from '../services/durable-delivery-adapters';
import { TalkTransportRuntime } from '../services/talk-transport-runtime';
import { NearbyConnectivityRuntime } from '../services/nearby-connectivity-runtime';
import { dmOutboxEntryOf, dmOutboxHooks } from '../services/dm-outbox-hooks';
import { readCredit } from '../services/credit-reader';
import { AppLifecycleRuntime } from './app-lifecycle-runtime';
import { DeviceGraphRuntime } from './device-graph-runtime';
import { DEVICE_LOCAL_CACHED_USER_PATH, StartupSessionRuntime, userFields, withChangesSince } from './startup-session-runtime';
import { TechSupportRuntime } from './tech-support-runtime';
import { onStorageFull } from '../services/storage-full';

/** Private records that held Talk bodies before the device graph (erased, never read): the SEA
 *  Talk copies (authored, received, their index) and the incoming rows envelope. */
/** OPEN-38: how long after its last heartbeat a still-joined member keeps receiving queued Talks. */
const LAPSED_MEMBER_DELIVERY_MS = 12 * 60 * 60_000;

/**
 * Phase 4: an ordinary DM queued to the recipient's offline mailbox because WebRTC
 * delivery failed. The `wire` is already SEA-ECDH-encrypted between the two users
 * (the mailbox additionally wraps it); on drain the recipient decrypts it and writes the
 * plaintext idempotently into the immutable device graph.
 */
type MailboxConversationMessagePayload = {
  kind: 'conversation-message-v1';
  conversationId: string;
  senderId: string;
  recipientUserId: string;
  senderName?: string;
  wire: import('../services/gun-message-store').ConversationMessageWire;
};

/**
 * docs/TODO.md K5, design note §Item 3 (decision K5-A): a new question reaches the TechSupport
 * device as an encrypted mailbox envelope — never a server route — so the relay holds no
 * support-inbox data. The TechSupport device ingests this into its OWN local Gun
 * (`techsupport-inbox/<questionKey>`) on drain.
 */
type MailboxSupportQuestionPayload = {
  kind: 'support-question-v1';
  questionKey: string;
  question: string;
  askedBy: string;
  conversationId: string;
  askedAt: string;
};

/** Debounce for automatic same-room catch-up to one peer (link flaps, roster heartbeats). */
const ROOM_CATCHUP_MIN_INTERVAL_MS = 10_000;
/** How long after the last like or Broadcast switch my public Talks are exchanged (OPEN-112). */
const PUBLISH_EXCHANGE_SETTLE_MS = 3_000;
/** The longest a run of likes waits before its first batch goes out. */
const PUBLISH_EXCHANGE_MAX_WAIT_MS = 6_000;
/** Catch-ups owed to several people within this long go out as one broadcast. */
const CATCH_UP_GATHER_MS = 250;
/** The pause before the tabs' projection is read again when it was asked for during a read. */
const GRAPH_TAB_REPEAT_GAP_MS = 1_500;
/** How often online dots (Contacts, conversations, room members) are asked again. */
const PRESENCE_REFRESH_MS = 60_000;
/** On a phone the native mailbox watch wakes a drain; the page's own drain is a safety net. */
const NATIVE_MAILBOX_SAFETY_DRAIN_MS = 15_000;
/** A DM that reached neither the peer nor the mailbox exists only here, so keep trying a while. */
const DM_MAILBOX_POST_ATTEMPTS = 5;
const DM_MAILBOX_POST_RETRY_MS = 3_000;

export class IinPublicApp {
  private gunService: WebGunService;
  private readonly startupSession: StartupSessionRuntime;
  private userService: WebUserService;
  private chatroomService: WebChatroomService;
  private placeChatClient: PlaceChatClient;
  private placeChatUnsubscribe: (() => void) | null = null;
  private talkService: WebTalkService;
  private conversationService: WebConversationService;
  private contentNodeService: WebContentNodeService;
  private identityLinkService: WebIdentityLinkService;
  private deviceHandoffService: WebDeviceHandoffService;
  private deviceSyncService: WebDeviceSyncService;
  /** Scenario 2 (§16): this device's official-build attestation. Never on the hot path — see
   * WebAttestationService's own doc comment. */
  private attestationService: WebAttestationService;
  private deviceSyncTimer: ReturnType<typeof setInterval> | undefined;
  /** Interaction ledger (Phase E). Initialized lazily after SEA keypair is ready. */
  private ledgerService: WebLedgerService | null = null;
  private uiManager: UIManager;
  private readonly mapMatchView = new MapMatchView(
    (counts) => this.uiManager.setMapMatchCounts(counts),
    (talks) => this.uiManager.setMapTalkConnections(talks),
  );
  private currentUser?: User;
  private currentLocation?: GPSCoordinate;
  private roomNow: string | undefined;
  private get currentChatroomId(): string | undefined { return this.roomNow; }
  private set currentChatroomId(roomId: string | undefined) {
    this.roomNow = roomId;
    this.placeLeaving.look(); // am I there, now that I enter? Half a minute later I may have walked on
  }
  /** Gun .map().on may replay the same response node; avoid duplicate match UI/conversations. */
  private processedTalkResponseKeys = new Set<string>();
  private subscribedMemberCountRoomIds = new Set<string>();
  private stageZeroLastMemberCounts = new Map<string, number>();
  private stageZeroRepairInFlight = false;
  private stageZeroWatchdogTimer: ReturnType<typeof setInterval> | undefined;
  private stageZeroBootedAt = 0;
  private incomingApiRefreshTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  private travelModeActive: boolean = false;
  private presenceRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private travelHomeChatroomId: string | undefined = undefined;
  private travelChatroomId: string | undefined = undefined;
  private travelNearbyPoint: (GPSCoordinate & { placeId: string; placeName: string }) | undefined;
  private activeRoomsTimer: ReturnType<typeof setInterval> | undefined;
  private activeRoomsLimit = ACTIVE_ROOMS_PAGE;
  private placeVisitRead = 0;
  private catalogueRefreshInFlightForPlaces = new Set<string>(); // Places that triggered a catalogue refresh (one try each)
  private placeCatalogueAt = 0; // last catalogue fetch; refetched every CONFIG.PLACE_CATALOGUE_REFRESH_MS
  private activeRoomsRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  /** Quiet places / schedule / "Quiet now" (shared/quiet-places.ts), re-checked every minute. */
  private quietState: QuietState = { active: false };
  private quietTimer: ReturnType<typeof setInterval> | undefined;
  private stopGpsFollow: (() => void) | undefined;
  private quietGpsInFlight = false;
  /** A point was set directly (a test or dev build): the GPS follow leaves it alone. */
  private locationPinned = false;
  /** Room members marked as Travelers (for the "Residents only" Talk audience). */
  private roomTravelerIds: ReadonlySet<string> = new Set();
  private nearbyPointShownKey = '';
  private readonly visitedAreas = new VisitedAreas(() => this.nearbyV3?.hub.visited());
  private readonly whereaboutsTracking: WhereaboutsTrackingController;
  /** Serialize the local presence events so event ids and their chain are committed in order. */
  private graphPresenceWrites: Promise<void> = Promise.resolve();
  /** App-side request throttle; the graph has the same durable 15-minute dedupe. */
  private readonly graphEncounterRequestedAt = new Map<string, number>();
  private readonly graphPlaceVisitRequestedAt = new Map<string, number>();
  private readonly nearbyRuntime: NearbyConnectivityRuntime<NearbyRuntimePort>;
  private get nearbyV3(): NearbyRuntimePort | null {
    return this.nearbyRuntime.current();
  }
  /** Verified direct-link proof when this device shares another device's Nearby count key. */
  private nearbyCountIdentity: NearbyCountIdentity | null = null;
  /** The latest Nearby broadcast, for "Sent to N of M". */
  private nearbyBroadcast: { talkIds: Set<string>; total: number; delivered: Set<string> } | null = null;
  /** Last published home square (hysteresis memory for `publicHomeLocation`). */
  private lastPublicHomeLocation: PublicLocation | null = null;
  /** A Nearby-at-a-pin visit waiting for `chatroomChanged` to commit it. */
  private pendingNearbyTravel: { location: GPSCoordinate; placeId: string; placeName: string } | undefined;
  private readonly techSupportRuntime: TechSupportRuntime;
  /** `${roomId}|${peerId}` → last automatic catch-up send (see catchUpPeerInActiveRoom). */
  private readonly roomCatchupSentAt = new Map<string, number>();
  /** Peer id → a catch-up scheduled because an offer to them failed (see retryOfferLater). */
  private readonly offerRetries = new Map<string, { timer: ReturnType<typeof setTimeout> | undefined; attempt: number }>();
  private publishExchangeTimer: ReturnType<typeof setTimeout> | undefined;
  private publishExchangeFirstAt = 0;
  /** Catch-ups owed to several people, gathered for a moment and sent as one broadcast. */
  private readonly pendingCatchUps = new Map<string, { roomId: string; stageName?: string; talkIds: string[] }>();
  private catchUpFlushTimer: ReturnType<typeof setTimeout> | undefined;
  /** Re-offers a Talk someone's receiving limit turned away (`core/declined-retry.ts`). */
  private readonly declinedRetry = new DeclinedRetry((peerId) => {
    // The core forgot the send; read the exchange state again so what is owed includes it.
    void refreshExchangeState().then(() => {
      const roomId = this.currentChatroomId;
      console.info(`[intake] offering again to ${peerId.slice(0, 8)} after a decline: ${getUnsentBroadcastTalkIdsForReceiver(peerId).length} owed`);
      if (roomId) this.catchUpPeerInActiveRoom(peerId, roomId, undefined, { ignoreInterval: true });
    });
  });
  /** Talk id → deliberate broadcasts still resolving receivers/delivering; catch-up waits for them. */
  private readonly talkBroadcastsInFlight = new Map<string, number>();
  /** Peers whose catch-up skipped an in-flight Talk; re-checked when that broadcast settles. */
  private readonly catchUpDeferredByInFlight = new Map<string, { roomId: string; stageName?: string }>();
  private presenceClient: P2PPresenceClient | null = null;
  /** The hub's either-way block answer per peer, for a minute (every incoming Talk asks). */
  private readonly blockStatusCache = new BlockStatusCache({ fetchStatus: (peerId) => this.fetchBlockStatusEitherWay(peerId) });
  /** Portable policy/effect workflow; Gun/SEA/mailbox stay behind its host-facing ports. */
  private readonly blockSignalEffects: BlockSignalEffects;
  /** Portable encrypted-mailbox sender; this page supplies key custody and network adapters. */
  private readonly mailboxDelivery: MailboxDeliveryService<GunPair>;
  private readonly supportMail: SupportMailService;
  /** Portable matched-attachment send/ingest policy; crypto, IPFS and UI remain host ports. */
  private readonly attachmentShareEffects: AttachmentShareEffects;
  /** Portable chatbot scheduling/idempotency; graph, transport and rendering are host ports. */
  private readonly chatbotReplyEffects: ChatbotReplyEffects;
  /** Portable conversation/message projection; storage, transport and rendering are host ports. */
  private readonly conversationProjectionEffects: ConversationProjectionEffects;
  /** Portable author-side response/match orchestration; UI, graph and transport are host ports. */
  private readonly responseIngestEffects: ResponseIngestEffects;
  /** Portable responder-side commit/fanout orchestration; crypto, graph and UI are host ports. */
  private readonly responseSubmitEffects: ResponseSubmitEffects;
  /** Portable Talk audience/batching/delivery orchestration; transports and UI remain host ports. */
  private readonly talkBroadcastEffects: TalkBroadcastEffects;
  private readonly roomSessionEffects = new RoomSessionEffects({
    isNearby: isNearbyRoomId,
    isPlace: isPlaceRoomId,
  });
  private readonly deviceGraphHost: DeviceGraphHostFacade;
  private readonly deviceGraphRuntime: DeviceGraphRuntime;
  private coreChanges: CoreChangeSource | null = null;
  private stopAnswersRecorded: (() => void) | undefined;
  private get coreRequest(): CoreRequester | null {
    return this.deviceGraphHost?.current() ?? null;
  }
  private conversationPreviewUnsubscribers = new Map<string, () => void>();
  /** Coalesce tab-projection refreshes caused by bursts of events/roster/message imports. */
  private talkLedgerSuppressionDisabledForE2e = false;
  private talkSendQuotaUnlimitedForE2e = false;
  private mailboxFallbackDisabledForE2e = false;
  private localNodeBridge: P2PLocalNodeBridgeClient | null = null;
  /**
   * Everything that talks to other phones for this identity: the mesh, the device-graph links and
   * Nearby (`src/peer-host/peer-host.ts`). The page runs it in a browser; the GUI only reacts to
   * its events (`handlePeerHostEvent`).
   */
  private peerHost: PeerHostClient | null = null;
  /** The app's node runs the peer host (`peerHost` capability): this page is only its client. */
  private peerHostInNode = false;
  private nodeOwnsBroadcastOn = false;
  private get peerMeshService(): PeerMeshPort | null { return this.peerHost?.mesh ?? null; }
  /** OPEN-106 step 3: direct links carry the device graph's Gun (graph-link-bridge.ts). */
  private get graphLinks(): GraphLinksPort | null { return this.peerHost?.graph ?? null; }
  private readonly graphEventListeners = new Set<(event: GraphEvent) => void>();
  private wifiDirectLinkService: WifiDirectLinkService | null = null;
  private localSearchView: LocalSearchView | null = null;
  /** The hub count revision the last stats poll saw (OPEN-86 E4). */
  private nearbyCountRevisionSeen: number | null = null;
  private activeExchangeRoomController: ActiveExchangeRoomController | null = null;
  private protocolManifestController: ProtocolManifestController | null = null;
  private protocolActivationTimer: ReturnType<typeof setTimeout> | null = null;
  private mailboxClient: WebMailboxClient | null = null;
  private readonly arrivalRetry = createArrivalRetry({ log: (line) => console.info(line) });
  private readonly talkTransport = new TalkTransportRuntime({
    currentUser: () => this.currentUser,
    currentRoomId: () => this.chatroomService.getCurrentChatroomId(),
    travelerIds: () => this.roomTravelerIds,
    intakeFilters: () => getTalkIntakeFilters(),
    isExpired: (talk) => this.isTalkExpiredForDelivery(talk),
    ensureMesh: () => this.activeExchangeRoomController?.hasLeft(this.chatroomService.getCurrentChatroomId() ?? '') ? null : this.ensurePeerMeshService(),
    ensureGraphDelivery: async () => {
      if (!this.graphLinks?.isRunning()) await this.startGraphLinks();
      return Boolean(this.coreRequest && this.graphLinks?.isRunning());
    },
    offer: (request, together) => {
      const batcher = together && this.manyOfferBatcher ? this.manyOfferBatcher : this.offerBatcher;
      const core = this.coreRequest;
      if (!core) return Promise.resolve(null);
      return (batcher ? batcher.offer(request) : core(request))
        .catch((error) => { console.warn(`[graph-link] offer of ${request.talkId} failed:`, error); return null; });
    },
    retryLater: (ids) => this.retryOfferLater(ids),
    resetRetry: (id) => { const retry = this.offerRetries.get(id); if (retry?.attempt) retry.attempt = 0; },
    noteDelivery: (talkId, recipientId) => this.noteNearbyDelivery(talkId, recipientId),
    noteOffered: (talkId, recipientIds) => { recordMatchCollectionOffer(recipientIds, talkId); },
    showOutgoing: (ids) => this.uiManager.showExchangeActivity('outgoing', ids),
    addWaiting: (ids) => { this.graphWaiting.add(ids); this.pushGraphOwedToMesh(); },
    refreshExchangeState,
    suppressLedger: () => this.talkLedgerSuppressionDisabledForE2e,
    unlimitedForTesting: () => this.talkSendQuotaUnlimitedForE2e,
  });
  private readonly durableDelivery = createDurableDeliveryAdapters<GunPair>({
    core: () => this.coreRequest,
    mailbox: () => this.ensureMailboxClient(),
    talk: (input, onDelivered) => this.talkTransport.deliverWithOutcome(
      input.talkId, input.talk, input.receivers, input.eligibleIds, onDelivered, input.batched,
    ),
    log: (message, error) => console.warn(message, error),
  });
  private mailboxPollTimer: ReturnType<typeof setInterval> | undefined;
  private mailboxChangedListener: (() => void) | undefined;
  private readonly incomingTalkBudget = new IncomingTalkBudget(() => this.nearbyV3Config().incomingTalksPerMinute);
  /** docs/TODO.md K5 — live subscription that keeps the local FAQ-bundle cache verified/fresh. */
  /** docs/TODO.md OPEN-29 — live subscription that keeps the local recovery-anchor cache fresh. */
  private techSupportRecoveryAnchorUnsubscribe: (() => void) | null = null;
  /** docs/TODO.md K7 — live subscription that keeps the local delegate-grant cache verified/fresh. */
  private techSupportDelegateGrantsUnsubscribe: (() => void) | null = null;
  /** docs/TODO.md K7 — this session's OWN currently-valid delegate grant, if any (never the master's). */
  private techSupportDelegateGrant: TechSupportDelegateGrant | null = null;
  /** docs/TODO.md K7 — whether the delegate has opted in to acting as a support operator (persisted). */
  private techSupportDelegateOptedIn = false;
  private static readonly DELEGATE_OPT_IN_STORAGE_KEY = 'iinpublic_techsupport_delegate_optin_v1';
  /** K7 follow-on — the master's one outstanding invite-code, if a dialog generated one this session. */
  private pendingDelegateInvite: DelegateInvitePayload | null = null;
  /** K7 follow-on — live subscription to the delegate-request roster (master session only). */
  private techSupportDelegateRequestsUnsubscribe: (() => void) | null = null;
  /** K7 follow-on — verified requests matching this session's outstanding invite, shown for approval. */
  private delegateRequestsCache: TechSupportDelegateRequest[] = [];
  /** Targeted (remote) invites this master has sent, keyed by requestId (persisted — they last days, not minutes). */
  private targetedDelegateInvites: Map<string, TargetedDelegateInvite> = this.loadTargetedDelegateInvites();
  private static readonly TARGETED_DELEGATE_INVITES_STORAGE_KEY = 'iinpublic_techsupport_targeted_invites_v1';
  /** Candidate side — requestIds of targeted invites already accepted or declined on this device. */
  private static readonly HANDLED_DELEGATE_INVITES_STORAGE_KEY = 'iinpublic_techsupport_handled_invites_v1';
  /** Candidate side — a verified invite addressed to this identity, awaiting Accept/Decline. */
  private incomingTargetedDelegateInvite: TargetedDelegateInvite | null = null;
  /** K7 follow-on — tracks which grant pubs an expiry-soon warning has already fired for this session, so a re-render doesn't re-notify. */
  private delegateExpiryWarned: Set<string> = new Set();
  /** Guards `subscribeToSupportInboxIfTechSupport` against double-subscribing — it is now called both at boot and when a delegate opts in later in the session. */
  private supportInboxSubscribed = false;
  /** docs/TODO.md OPEN-31: every inbox row this session knows, and which pending ones already have a published answer elsewhere. */
  private supportInboxRows = new Map<string, SupportInboxEntry>();
  private supportAnsweredKeys = new Set<string>();
  private supportAnsweredCheckInFlight = false;
  private techSupportAdminPanelTick = 0;
  private mailboxDrainPromise: Promise<void> | null = null;
  private nativeBackgroundSyncQueued = false;
  private nativeBackgroundSyncRunning = false;
  private nativeBackgroundRevision = 0;
  private nativeBackgroundReplayQueued = false;
  private nativeBackgroundReplayRunning = false;
  /**
   * GUN/SEA signs writes in the authenticated user namespace. Overlapping talk completions
   * from the same device can race that signer and produce `Unverified data` acknowledgements,
   * aborting delivery before local exchange bookkeeping. Keep the per-device completion
   * pipeline ordered while allowing failures to be reported without poisoning later work.
   */
  private readonly talkCompletions = new TalkCompletionPipeline();
  private releaseEarlyUiEvents: () => void = () => undefined;
  private attachmentShareSentIds = new Set<string>();
  private fetchedAttachmentBytesByCid = new Map<string, Uint8Array>();
  /** Cached object URLs for decrypted shared attachments, keyed by cid (L5 image preview). */
  private attachmentObjectUrlByCid = new Map<string, string>();
  private static readonly ATTACHMENT_SHARE_SENT_KEY = 'iinpublic_ipfs_share_sent_ids';
  public initialized = false;
  /**
   * Durable mesh-ping diagnostics record updated by onPing/onPong callbacks.
   * Exposed via getApp() for E2E assertion (design §6, R5).
   */
  public meshPingDiagnostics: {
    pingedOrigins: string[];
    pongedOrigins: string[];
    lastPingFrom: string | null;
    lastPongFrom: string | null;
  } = {
    pingedOrigins: [],
    pongedOrigins: [],
    lastPingFrom: null,
    lastPongFrom: null,
  };

  /**
   * Step 2: durable mesh announce-receipt diagnostics updated by onTalkAnnounce callback.
   * Each entry records a talkId + authorId pair received via a talk-announce mesh frame.
   * Exposed via getApp() for E2E assertion without requiring the full body pull to complete.
   */
  public meshAnnounceDiagnostics: {
    /** Announcements received: each entry is { talkId, authorId } */
    received: Array<{ talkId: string; authorId: string }>;
  } = {
    received: [],
  };
  public meshDiscoveryDiagnostics: {
    roomId: string | null;
    providerPeerIds: string[];
    discoveredUserIds: string[];
    bootstrapPeers: string[];
    updatedAt: string | null;
  } = {
    roomId: null,
    providerPeerIds: [],
    discoveredUserIds: [],
    bootstrapPeers: [],
    updatedAt: null,
  };
  private readonly e2eSeededIncomingClusters: IncomingTalkClusterWire[] = [];
  private readonly e2eSeededTagTalks = new Map<string, Record<string, unknown>>();
  /** Incoming rows of Talks that did not come over a graph link (e2e seeds, native replays): memory only. */
  private readonly localIncomingClusters = new Map<string, IncomingTalkClusterWire>();
  /** The incoming list as last shown. */
  private incomingRows: IncomingTalkClusterWire[] = [];
  private roomDiscoveryService: P2PRoomDiscoveryService | null = null;
  private readonly roomDiscoveredUserIds = new Map<string, Set<string>>();
  /** Room members already scheduled for receiver-scoped historical broadcast catch-up. */
  private readonly p2pRuntimeFlags: P2PRuntimeFlags = resolveP2PRuntimeFlags(
    typeof process !== 'undefined'
      ? {
          P2P_NODE_ENABLED: process.env.P2P_NODE_ENABLED,
          RELAY_ONLY_HUB: process.env.RELAY_ONLY_HUB,
          P2P_CLIENT_TALK_MIRROR: process.env.P2P_CLIENT_TALK_MIRROR,
        }
      : {},
  );

  /** Initialize the interaction ledger after the SEA keypair is available. */
  private initLedger(): void {
    if (this.isLedgerDisabledForRun()) return;
    try {
      const pair = this.gunService.getStoredPair();
      const userId = this.currentUser?.id || '';
      const pubkey = pair?.pub || '';
      if (!userId || !pubkey) return; // not ready yet — will re-init after user is created
      this.ledgerService = new WebLedgerService(this.gunService, userId, pubkey);
      void this.ledgerService.loadOwnFeedHead()
        .then(() => {
          this.initLedgerTransportHooks();
        })
        .catch(() => {/* non-fatal */});
    } catch {/* non-fatal */}
  }

  /**
   * The ledger (Phase E+F) is disabled for the whole `DISABLE_HMR=true` E2E run by
   * default (bundled into a broader background-service-quieting sweep, not a deliberate
   * "ledger is broken in E2E" decision — see git blame on this check). TODO §S Item 7
   * needs the ledger genuinely active to prove checkpoint/prune/delta-sync end to end in
   * a real browser, so `IINPUBLIC_E2E_ENABLE_LEDGER=1` narrowly re-enables it for that one
   * spec's run without changing behavior for the hundreds of other E2E specs that never
   * touch the ledger and don't set this var.
   */
  private isLedgerDisabledForRun(): boolean {
    return process.env.DISABLE_HMR === 'true' && process.env.IINPUBLIC_E2E_ENABLE_LEDGER !== '1';
  }

  /**
   * TODO §J — how long the sender waits for the receiver's handoff acknowledgement
   * before giving up (erase-device-dialog.ts then shows an error, never enables Done —
   * see setDeviceHandoffSync's own doc comment). Overridable so an E2E spec proving a
   * real send→ack round trip isn't forced to wait the full production timeout; unset,
   * this is the production default. Static `process.env.KEY` access, no runtime guard —
   * see web-ledger-service.ts's own doc comment for why a guard would silently defeat
   * webpack's DefinePlugin/EnvironmentPlugin substitution here.
   */
  private handoffAckTimeoutMs(): number {
    return parseInt(process.env.IINPUBLIC_E2E_HANDOFF_ACK_TIMEOUT_MS || '', 10) || 60_000;
  }

  /** Wire P2P transport fallback UI + WebRTC LEDGER_STATE hooks (REQ-LEDGER-06). */
  private initLedgerTransportHooks(): void {
    this.conversationService.setTransportFallbackHandler(({ conversationId, mode, fallbackReason }) => {
      this.uiManager.updateConversationTransportMode(conversationId, mode, fallbackReason);
    });
    // Phase 4: queue undeliverable DMs to the recipient's offline mailbox.
    this.conversationService.setMessageUndeliverableHandler((...args) => this.postConversationMessageToMailbox(...args));
    this.conversationService.setSupportMailbox(this.supportMail);
    this.conversationService.setMessageLogHooks({
      recordMessage: async (conversationId, otherUserId, message, outbox) => {
        const me = this.currentUser?.id;
        if (!me) throw new Error('Current user is unavailable');
        await this.writeConversationMessagesToGraph(conversationId, otherUserId, [{
          sourceMessageId: message.id,
          senderId: message.senderId,
          text: message.text,
          when: new Date(message.timestamp).getTime(),
          ...(message.talkId ? { talkId: message.talkId } : {}),
          ...(message.channel === 'public' || message.channel === 'known' || message.channel === 'mutual'
            ? { channel: message.channel }
            : {}),
          ...(message.isFromChatbot ? { isFromChatbot: true } : {}),
          ...(outbox ? { outbox: dmOutboxEntryOf(outbox) } : {}),
        }]);
      },
      ...dmOutboxHooks(() => this.coreRequest ?? undefined, () => this.currentUser?.id),
      ...erasedMarksHook(() => this.coreRequest ?? undefined, () => this.gunService.getStoredPair()?.epriv),
      listMessages: async (conversationId, otherUserId, limit = 500) => {
        const core = this.coreRequest;
        const me = this.currentUser?.id;
        if (!core || !me) throw new Error('Device graph is unavailable');
        const rows = await core({ name: 'graph.conversationMessages', conversationId, limit }) as GraphConversationMessage[];
        return rows
          .filter((row) => row.otherUserId === otherUserId)
          .map((row) => ({
            id: row.sourceMessageId || row.eventId,
            senderId: row.direction === 'sent' ? me : row.otherUserId,
            text: row.text,
            timestamp: new Date(row.when).toISOString(),
            ...(row.channel ? { channel: row.channel } : {}),
            ...(row.isFromChatbot ? { isFromChatbot: true } : {}),
            ...(row.talkId ? { talkId: row.talkId } : {}),
          }));
      },
    });
    // P2P media (no server/gateway): serve our own shared-file bytes to a peer on request,
    // and store bytes a peer streams to us so the conversation card can render them.
    // Before the ledger: shared files must not wait for it, or stop when it does not start.
    this.conversationService.setAttachmentHooks({
      getAttachmentBytesForCid: async (cid: string, requesterId?: string) => {
        try {
          return await (requesterId ? this.contentNodeService.readOfferedBlock(cid) : this.contentNodeService.readLocalBlock(cid));
        } catch {
          return null;
        }
      },
      onAttachmentBytes: (cid: string, bytes: Uint8Array) => { void this.attachmentShareEffects.attachmentArrived(cid, bytes); },
    });
    if (!this.ledgerService) return;
    const ledger = this.ledgerService;
    this.conversationService.setLedgerHandshakeHooks({
      getLedgerState: () => ledger.getState(),
      getLedgerDelta: (state) => ledger.buildDeltaForPeer(state),
      onRemoteLedgerEvents: (otherUserId, events) => ledger.ingestRemoteEvents(otherUserId, events),
    });
  }

  /**
   * Fire-and-forget ledger event emission.
   * Errors are swallowed so that ledger failures never block the main flow.
   */
  private ledgerEmit(kind: InteractionKind, content: Record<string, unknown>): void {
    if (this.isLedgerDisabledForRun()) return;
    if (!this.ledgerService) return;
    void this.ledgerService.appendEvent(kind, content as any).catch((err) => {
      console.warn('[Ledger] appendEvent failed (non-fatal):', kind, err);
    });
  }

  /** Room headcount for the status bar; TechSupport is a Contact and never a room member. */
  private countRoomMembers(members: Array<{ userId: string }>): number {
    return new Set(members.map((member) => member.userId)).size;
  }

  private observeNearbyRoomRoster(roomId: string, members: Array<{ userId: string; pub?: string; isTraveler?: boolean }>): void {
    if (roomId !== this.currentChatroomId) return;
    this.roomTravelerIds = new Set(members.filter((member) => member.isTraveler === true).map((member) => member.userId));
    setTravelers(this.roomTravelerIds);
  }

  /**
   * The Internet discovery switch means cellular: off, discovery never uses cellular data. Wi-Fi
   * and Ethernet uplinks are unaffected; browsers (no native path data) always may.
   */
  private hubDiscoveryAllowedNow(): boolean {
    const bridge = readNearbyBridge();
    if (!bridge?.networkPathState) return true;
    let path: DiscoveryNetworkPath | null = null;
    try {
      path = JSON.parse(bridge.networkPathState()) as DiscoveryNetworkPath;
    } catch {
      return true;
    }
    return hubDiscoveryPathAllowed(
      { ...(Array.isArray(path?.transports) ? { transports: path.transports } : {}) },
      getNearbyProviderEnabled('cellular'),
    );
  }

  private loadAttachmentShareSentIds(): void {
    this.attachmentShareSentIds.clear();
    try {
      const raw = appStorage.getItem(IinPublicApp.ATTACHMENT_SHARE_SENT_KEY);
      if (!raw) return;
      const values = JSON.parse(raw);
      if (!Array.isArray(values)) return;
      for (const value of values) {
        const id = String(value || '').trim();
        if (id) this.attachmentShareSentIds.add(id);
      }
    } catch {
      /* best-effort local idempotency cache */
    }
  }

  private persistAttachmentShareSentIds(): void {
    try {
      appStorage.setItem(
        IinPublicApp.ATTACHMENT_SHARE_SENT_KEY,
        JSON.stringify([...this.attachmentShareSentIds]),
      );
    } catch {
      /* best-effort local idempotency cache */
    }
  }

  private getTalkAttachmentsForShare(talkData: any): IpfsAttachment[] {
    return this.contentNodeService.normalizeIpfsAttachments((talkData as any)?.ipfsAttachments);
  }

  /**
   * Upload any file's bytes to IPFS and return its attachment descriptor. The bytes are
   * stored public (enc 'none') so the shared link is openable by the recipient — we share
   * the link, not the bytes, over the DM/talk channel. Accepts photos, docs, video, audio,
   * or anything else.
   */
  private async publishMediaFileToIpfs(file: File, talkId: string): Promise<IpfsAttachment> {
    await this.ensureContentNodeInitialized();
    const bytes = new Uint8Array(await file.arrayBuffer());
    return this.contentNodeService.publishAttachmentBytes({
      talkId,
      attachment: {
        cid: 'pending',
        name: file.name || 'attachment',
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: bytes.length,
        enc: 'none',
      },
      bytes,
      publicOptIn: true,
    });
  }

  private async maybeFetchSharedAttachmentBytes(
    sharePayload: AttachmentShareMessagePayload,
    senderUserId: string,
    attempts = 6,
  ): Promise<void> {
    await this.attachmentShareEffects.fetchSharedAttachmentBytes(
      sharePayload,
      senderUserId,
      attempts,
    );
  }

  private async postAttachmentShareToMailbox(payload: MailboxAttachmentSharePayload): Promise<void> {
    if (!this.currentUser?.id) return;
    const result = await this.mailboxDelivery.deliver({
      envelopeId: mailboxEnvelopeId.attachmentShare(payload.messageId),
      recipientId: payload.recipientId,
      payload,
      context: 'attachment-share',
    });
    if (!result.stored && result.attempts > 0) {
      console.warn('[Mailbox] Failed to post attachment-share envelope:', result.error);
    }
  }

  private async autoShareMatchedTalkAttachments(params: {
    conversationId: string;
    talkId: string;
    authorId: string;
    responderId: string;
    responderName: string;
    talkData: any;
  }): Promise<void> {
    await this.attachmentShareEffects.autoShareMatchedTalkAttachments({
      ...params,
      attachments: this.getTalkAttachmentsForShare(params.talkData),
    });
  }

  private async ingestAttachmentShareFromMailbox(payload: MailboxAttachmentSharePayload): Promise<void> {
    if (await this.conversationService.hadBeforeErase(payload.conversationId, String(payload.messageId))) return;
    await this.attachmentShareEffects.ingestAttachmentShareFromMailbox(payload);
  }

  /** One pairwise mailbox-encrypted send — the atomic unit BlockSignalEffects loops over for
   *  both initial fan-out and later contact catch-up. No one-to-many encryption primitive
   *  exists in this codebase (see web-mailbox-client.ts's doc comment), so every "notify N
   *  contacts" case is N calls to this. Best-effort: caller decides whether one failure stops
   *  the rest (it doesn't, in both current callers). */
  private async sendBlockSignalPayload(payload: BlockSignalPayload, recipientId: string): Promise<void> {
    await this.mailboxDelivery.deliverOrThrow({
      envelopeId: mailboxEnvelopeId.blockSignal(payload.signalId, recipientId),
      recipientId,
      payload,
      context: 'block-signal',
    });
  }

  private async markSharedAttachmentLinksDead(params: {
    talkId: string;
    authorId: string;
    conversationPeerId: string;
    conversationId: string;
    attachments: IpfsAttachment[];
    retractedAt: number;
  }): Promise<void> {
    await this.attachmentShareEffects.markSharedAttachmentLinksDead(params);
  }

  constructor() {
    this.gunService = new WebGunService();
    this.startupSession = new StartupSessionRuntime({
      storage: localStorage,
      durableMirrorReady: () => this.gunService.isBridgeReady() || this.gunService.isNativeNode(),
      readMirror: (path) => this.gunService.getDeviceLocal(path),
      writeMirror: (path, value) => this.gunService.putDeviceLocal(path, value),
    });
    this.userService = new WebUserService(this.gunService);
    this.userService.setCurrentUserProvider(() => this.currentUser);
    this.mailboxDelivery = new MailboxDeliveryService<GunPair>({
      senderKey: () => {
        const pair = this.gunService.getStoredPair();
        return pair?.priv ? pair as GunPair : undefined;
      },
      resolveRecipientEpub: (recipientId, knownEpub) => this.resolvePeerEpub(recipientId, knownEpub),
      transport: () => this.durableDelivery.mailbox,
      onEvent: (event) => {
        if (event.type === 'retrying') {
          console.warn(
            `[Mailbox] Retrying ${event.context} envelope`,
            event.envelopeId,
            'for',
            event.recipientId,
            event.error,
          );
        }
      },
    });
    this.supportMail = new SupportMailService({
      me: () => this.currentUser,
      pair: () => this.gunService.getStoredPair() as GunPair | undefined,
      items: appStorageItems,
      setItem: (name, value) => appStorage.setItem(name, value),
      removeItem: (name) => appStorage.removeItem(name),
      supportEpub: async () => (await this.discoverTechSupportIdentityFromGun())?.epub ?? '',
      userEpub: (userId) => this.resolvePeerEpub(userId),
      publishedPub: async (userId) => (await this.gunService.getPublicUser(userId)).pub,
      isSupport: (pub) => isTechSupportKey(pub, this.getBackendApiBase()),
      isOperator: () => this.isTechSupportOperatorSession(),
      deliver: (request) => this.mailboxFallbackDisabledForE2e ? Promise.resolve({ stored: false }) : this.mailboxDelivery.deliver(request),
      take: async (conversationId, message, from) => {
        this.ensureChatWithAsker(supportChatUser(conversationId), from.name);
        await this.conversationService.keepSupportMessage(conversationId, message);
        // A helper answered it: it leaves my list of open questions too, also when they published it reworded.
        const answered = from.id === supportChatUser(conversationId) ? '' : answeredQuestionKey(message.id);
        if (answered && this.isTechSupportOperatorSession()) this.closeSupportQuestion(answered);
      },
    });
    this.blockSignalEffects = new BlockSignalEffects({
      currentUser: () => this.currentUser,
      recordReceived: (userId, targetIdentity, signalId) =>
        this.userService.recordReceivedBlockSignal(userId, targetIdentity, signalId),
      recordShared: (userId, targetIdentity, groupId, signalId) =>
        this.userService.recordSharedBlockSignal(userId, targetIdentity, groupId, signalId),
      deliver: (payload, recipientId) => this.sendBlockSignalPayload(payload, recipientId),
      deliveryFailed: (context, recipientId, targetIdentity, error) => {
        console.warn(
          context === 'fan-out'
            ? '[BlockSignal] fan-out to contact failed (best-effort):'
            : '[BlockSignal] catch-up resend failed (best-effort):',
          recipientId,
          ...(context === 'catch-up' ? [targetIdentity] : []),
          error,
        );
      },
    });
    this.chatroomService = new WebChatroomService(this.gunService);
    this.placeChatClient = new PlaceChatClient(() => this.getBackendApiBase());
    // Membership heartbeats must always carry the CURRENT stage name — a captured snapshot
    // clobbers renames back to the old name on every beat (see startMembershipHeartbeat).
    this.chatroomService.setMembershipStageNameResolver(() => this.currentUser?.stageName || '');
    // Travel is room-membership metadata, not a private UI decoration: peers in the room must
    // agree that a user deliberately visiting away from their saved home is a traveler.
    this.chatroomService.setMembershipTravelerResolver((chatroomId) => {
      // At a chosen point, or without GPS (every website user): always a Traveler.
      if ((usesSelfDefinedEncounterLocation() || !deviceHasRealGps()) && (isNearbyRoomId(chatroomId) || isPlaceRoomId(chatroomId))) return true;
      if (isNearbyRoomId(chatroomId)) return this.pendingNearbyTravel != null || (this.travelModeActive && this.travelNearbyPoint != null);
      if (!isPlaceRoomId(chatroomId)) return false;
      return !this.placeIsAtMyGps(chatroomId);
    });
    this.talkService = new WebTalkService(this.gunService, this.getBackendApiBase(), {
      meshLocalFirst: usesMeshTalkDelivery(this.p2pRuntimeFlags),
    });
    this.conversationService = new WebConversationService(this.gunService);
    this.contentNodeService = new WebContentNodeService();
    this.attachmentShareEffects = new AttachmentShareEffects({
      currentUser: () => this.currentUser,
      isBlockedEitherWay: (peerId) => this.resolveBlockStatusEitherWay(peerId),
      hasProcessed: (messageId) => this.attachmentShareSentIds.has(messageId),
      markProcessed: (messageId) => this.attachmentShareSentIds.add(messageId),
      persistProcessed: () => this.persistAttachmentShareSentIds(),
      buildPayload: async (params) => {
        const keyCiphertext = await this.encryptPairTalkResponsePayload(
          params.recipientId,
          attachmentShareKeyPayload(params.talkId, params.authorId, params.attachment),
        );
        return attachmentSharePayload(params, keyCiphertext, params.sharedAt);
      },
      sendConversationMessage: ({ conversationId, senderId, recipientId, messageId, text }) =>
        this.conversationService.sendMessage(conversationId, senderId, text, {
          otherUserId: recipientId,
          messageId,
          channel: 'known',
        }),
      postMailbox: (payload) => this.postAttachmentShareToMailbox(payload),
      ingestConversationMessage: (payload) => this.conversationService.ingestOrdinaryMessageWire(
        payload.conversationId,
        {
          id: payload.messageId,
          senderId: payload.senderId,
          text: payload.text,
          timestamp: payload.timestamp,
          channel: 'pair',
          transport: this.conversationService.getTransportMode(),
        },
        payload.senderId,
      ),
      hasFetched: (cid) => this.fetchedAttachmentBytesByCid.has(cid),
      canDecryptAttachments: () => Boolean(this.gunService.getStoredPair()?.priv),
      resolveSenderEpub: (senderId) => this.resolvePeerEpub(senderId),
      verifyKeyCiphertext: async (payload, senderId, senderEpub) => {
        const secret = await this.getPairTalkResponseSecret(senderId, senderEpub);
        return Boolean(await getSEA().decrypt(payload.keyCiphertext, secret));
      },
      requestAttachment: ({ conversationId, recipientId, senderId, cid }) =>
        this.conversationService.requestAttachment(conversationId, recipientId, senderId, cid),
      fetchAttachmentBytes: (payload, senderEpub) => {
        const pair = this.gunService.getStoredPair();
        if (!pair?.priv) return Promise.resolve(null);
        return this.contentNodeService.fetchAttachmentBytes({
          cid: payload.cid,
          enc: payload.enc,
          senderEpub,
          recipientPair: pair as GunPair,
        });
      },
      openAttachmentBytes: async (payload, senderEpub, bytes) => {
        const pair = this.gunService.getStoredPair();
        return pair?.priv ? this.contentNodeService.openAttachmentBytes({ enc: payload.enc, senderEpub, recipientPair: pair as GunPair }, bytes) : null;
      },
      storeFetched: (cid, bytes) => this.fetchedAttachmentBytesByCid.set(cid, bytes),
      attachmentFetched: () => this.uiManager.refreshOpenConversationForAttachment(),
      sleep: (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)),
      onFailure: (context, error) => {
        console.warn(
          context === 'auto-share'
            ? '[L5] autoShareMatchedTalkAttachments failed:'
            : context === 'retraction'
              ? '[L5] markSharedAttachmentLinksDead failed:'
              : '[L5] mailbox attachment fetch failed:',
          error,
        );
      },
    });
    this.chatbotReplyEffects = new ChatbotReplyEffects({
      currentUserId: () => this.currentUser?.id,
      decide: ({ talkId, talkData, authorId }) =>
        this.chatbotReplyDecision(talkId, talkData, authorId),
      recordPass: ({ talkId, talkData, authorId }) => {
        const question = talkData.questions[0];
        this.uiManager.recordChatbotAnsweredTalk(
          { ...talkData, id: talkId, authorId },
          [{ questionId: question.id, answerId: 'ignore', answerText: 'ignore' }],
          'mismatch',
          true,
        );
      },
      resolveAnswers: async ({ talkId, talkData }, graphAnswers) => {
        let template = this.chatbotTemplateFor(talkId, talkData);
        if (!template && talkData) {
          const built = graphAnswers ?? (await this.uiManager.chatbotAnswersFor(talkData, talkId)).answers;
          if (built?.length) template = { answers: built, talkData };
        }
        return template?.answers ?? null;
      },
      submitAnswer: async ({ talkId, talkData, authorId, authorName }, answers) => {
        const result = await this.responseSubmitEffects.submit({
          talkId,
          talkData,
          answers,
          isChatbotResponse: true,
          authorId,
          authorName,
          isAutoResponse: true,
        });
        return result !== 'ignored' && result !== 'incomplete';
      },
      classifyOutcome: async ({ talkData }, answers) => checkIfMatch(
        talkData,
        answers,
        await this.resolveResponderSelfTagForAnswers(talkData, answers),
      ) ? 'match' : 'mismatch',
      recordAnswer: ({ talkId, talkData, authorId }, answers, outcome) =>
        this.uiManager.recordChatbotAnsweredTalk(
          { ...talkData, id: talkId, authorId },
          answers,
          outcome,
        ),
      incomingRows: async () => this.coreRequest
        ? await this.coreRequest({ name: 'graph.incoming' }).catch(() => []) as Array<Record<string, any>>
        : [],
      talkBody: async (talkId) => this.coreRequest
        ? await this.coreRequest({ name: 'graph.talkBody', talkId }).catch(() => null) as Record<string, any> | null
        : null,
      schedule: (task, delayMs) => { setTimeout(task, delayMs); },
      onEvent: (event) => {
        if (event.type === 'passed') {
          console.log('🤖 Chatbot passed a tag the user passed before', event);
        } else if (event.type === 'triggered') {
          console.log('🤖 Chatbot auto-reply triggered', event);
        } else {
          console.log(`🤖 Chatbot auto-reply ${event.type === 'skipped' ? `skipped: ${event.reason}` : event.type}`, event);
        }
      },
      onFailure: (error) => console.warn('🤖 Chatbot auto-reply failed:', error),
    });
    this.attestationService = new WebAttestationService(this.getBackendApiBase());
    // Scenario 2 (§16): every direct-p2p handshake evaluates a remote peer's presented
    // buildTrustCredential against our own pinned official identity, using whatever this
    // device's own attestationService currently has cached — see WebAttestationService and
    // computeBuildTrust (p2p-webrtc-session.ts) for what "currently has cached" means and why
    // this is never a blocking call.
    this.conversationService.setBuildTrustHooks({
      getBuildTrustCredential: () => {
        const localPub = this.currentUser?.pub || this.gunService.getStoredPair()?.pub;
        return localPub ? this.attestationService.getCachedCredential(localPub) ?? undefined : undefined;
      },
      officialApplicationId: OFFICIAL_APPLICATION_ID,
      officialSigningIdentityHash: OFFICIAL_SIGNING_IDENTITY_HASH,
      lookupVerifierKey: (verifierKeyId) => this.attestationService.lookupVerifierKey(verifierKeyId),
    });
    this.identityLinkService = new WebIdentityLinkService(this.gunService, undefined, this.getBackendApiBase());
    this.deviceHandoffService = new WebDeviceHandoffService(this.gunService, this.getBackendApiBase());
    this.deviceSyncService = new WebDeviceSyncService(this.gunService, this.getBackendApiBase());
    this.deviceSyncService.setHandlers({
      onPreferencesApplied: (filters) => {
        if (!this.currentUser) return;
        this.currentUser.talkFilters = filters;
        this.writeCachedUser(this.currentUser);
        // settings-view.ts deliberately prefers localStorage's cached talkFilters over
        // user.talkFilters when it's owned by this same user (docs/e2e
        // 31-intake-filters-persist, 2026-08-09: a Gun round-trip caught mid-drain can hand back
        // a partial/stale user.talkFilters, so this device's own last-known-good local copy wins
        // instead). Without writing through here too, an incoming synced value would update
        // user.talkFilters but the Settings page would keep rendering the stale local copy.
        setTalkIntakeFilters(filters);
        setTalkIntakeFiltersOwner(this.currentUser.id);
        if (this.nodeOwnsBroadcastOn) void this.peerHost?.syncSettings?.();
        this.uiManager.refreshSettingsViewIfActive(this.currentUser);
        void this.userService.updateTalkFilters(this.currentUser.id, filters);
      },
      onConflict: (conflicts) => showDeviceSyncConflictDialog({
        conflicts,
        text: (key, fallback) => this.uiManager.translateWithFallback(key, fallback ?? key),
      }),
      onConversationApplied: (conversation) => {
        this.uiManager.addNewConversation(conversation as any);
      },
      onMessageApplied: (conversationId, message) => {
        addSyncedMessage(conversationId, message);
        const merged = mergeMessagesWithSynced(conversationId, []);
        const currentUserId = this.currentUser?.id;
        if (currentUserId) this.uiManager.syncConversationMessageSummary(conversationId, merged, currentUserId);
        // No-ops unless this conversation's thread happens to already be open —
        // displayConversationMessages self-guards on getCurrentConversationId().
        void this.uiManager.displayConversationMessages(conversationId, merged);
      },
      // supportChannel conversations excluded: TechSupport is a per-device relationship (every
      // device has its OWN, independently valid support conversation — CLAUDE.md's "TechSupport
      // counts as exactly 1 in every headcount"), not something to copy from one linked device
      // onto another. Found via the real-hardware device-sync test: without this filter, backfill
      // also shipped each device's own TechSupport conversation to its peer as if it were a third
      // person, inflating the peer's conversation count.
      getLocalConversationsSnapshot: () =>
        Object.values(this.uiManager.getMyConversations())
          .filter((conversation: any) => conversation?.supportChannel !== true) as Array<Record<string, unknown> & { conversationId: string; otherUserId?: string }>,
      getLocalMessagesSnapshot: (conversationId, otherUserId) => this.snapshotLocalMessagesForSync(conversationId, otherUserId),
    });
    this.userService.setPrivateUserDataChangeListener((user) => {
      if (!user.talkFilters) return;
      void this.deviceSyncService.enqueuePreferencesChange(user.pub || '', user.talkFilters);
    });
    this.uiManager = new UIManager();
    this.whereaboutsTracking = new WhereaboutsTrackingController({
      core: () => this.coreRequest,
      enabled: getWhereaboutsTrackingEnabled,
      snapshot: (trackFix) => createLocationReport({
        current: this.currentLocation, confirmed: this.locationConfirmed,
        travel: this.travelModeActive ? this.travelNearbyPoint : undefined,
        selfDefined: usesSelfDefinedEncounterLocation(),
        sharing: publicLocationPrecisionMeters(this.effectiveNearbyMode()) !== null, trackFix,
      }),
      setMapSource: (source) => this.uiManager.setMapDailyTrackSource(source),
      refreshMap: () => this.uiManager.refreshMapDailyTrack(),
      isTraveler: usesSelfDefinedEncounterLocation,
      // A build with a simulated location has nothing to watch, and must not ask for the real one.
      nodeFollows: () => readNearbyBridge() !== null || !deviceHasGps(undefined, false),
      partialText: () => this.uiText('mapTrackPartial'),
      approximateText: () => this.uiText('mapTrackApproximate'),
      summaryText: ({ durationMs, distanceMeters, gaps }) => {
        const locale = this.uiText('statsDateLocale');
        const minutes = Math.round(durationMs / 60_000);
        const duration = minutes ? this.uiText('mapTrackMinutes').replace('{count}', new Intl.NumberFormat(locale).format(minutes))
          : this.uiText('mapTrackUnderMinute');
        const useKm = distanceMeters >= 1_000;
        const distance = new Intl.NumberFormat(locale, {
          style: 'unit', unit: useKm ? 'kilometer' : 'meter', unitDisplay: 'short', maximumFractionDigits: useKm ? 1 : 0,
        }).format(useKm ? distanceMeters / 1_000 : distanceMeters);
        const estimate = this.uiText('mapTrackSummary').replace('{duration}', duration).replace('{distance}', distance);
        return gaps ? `${estimate} · ${this.uiText(gaps === 1 ? 'mapTrackGap' : 'mapTrackGaps').replace('{count}', new Intl.NumberFormat(locale).format(gaps))}` : estimate;
      },
      dateLabel: () => this.uiText('mapTrackDate'),
      erased: (count) => this.uiManager.showNotification(this.uiText('whereaboutsEraseDone').replace('{count}', String(count)), 'success'),
      eraseFailed: () => this.uiManager.showNotification(this.uiText('whereaboutsEraseFailed'), 'error'),
    });
    this.techSupportRuntime = new TechSupportRuntime({
      currentUser: () => this.currentUser,
      locale: (user) => getUiLanguagePreference(uiLanguageFromProfile(user.languages)),
      persistConversation: ({ conversationId, ordinaryUserId, createdAt }) => {
        const gun = this.gunService.getGun();
        gun.get(`conversations/${conversationId}`).put({ data: JSON.stringify({ id: conversationId, participants: [TECHSUPPORT_ROOT_USER_ID, ordinaryUserId], createdAt, status: 'active', supportChannel: true }) });
        gun.get(`users/${ordinaryUserId}`).get('conversations').get(conversationId).put({ conversationId, otherUserId: TECHSUPPORT_ROOT_USER_ID, otherUserName: TECHSUPPORT_STAGE_NAME, createdAt, supportChannel: true, transportMode: 'star-gun' });
      },
      addConversation: (record) => this.uiManager.addNewConversation(record),
      upsertGreeting: (conversationId, message) => this.conversationService.keepSupportMessage(conversationId, message),
      conversation: (conversationId) => this.uiManager.getMyConversations()[conversationId],
      updatePreview: (conversationId, text, timestamp) => this.uiManager.updateConversationMessage(conversationId, text, timestamp),
      notificationsMuted: () => this.uiManager.isSupportNotificationsMuted(),
      notify: (message) => this.uiManager.showNotification(message, 'info'),
    });
    onStorageFull(() => this.uiManager.showNotification(this.uiText('storageFull'), 'error'));
    this.deviceGraphHost = new DeviceGraphHostFacade({
      excludedResponders: () => this.uiManager.statisticsExcludedResponders(),
      onHostReset: () => { this.durableDelivery.resetCapabilities(this.nearbyRuntime); if (this.graphLinks) { this.graphLinks.stop(); void this.startGraphLinks(); } },
      applyTabSnapshot: (snapshot) => {
        if (setGraphTabSnapshot(snapshot)) {
          this.scheduleContactsRefresh();
          if (getNearbyPeopleSort() === 'recent-encounter' && !isUserScrolling()) this.uiManager.refreshChatroomBrowseList();
        }
        if (typeof window !== 'undefined') (window as any).__iinpublic_graph_tab_snapshot = () => snapshot;
      },
      log: (message, error) => console.warn(message, error),
      repeatGapMs: GRAPH_TAB_REPEAT_GAP_MS,
    });
    this.deviceGraphRuntime = new DeviceGraphRuntime(this.deviceGraphHost, {
      onHostConnected: () => this.durableDelivery.resetCapabilities(this.nearbyRuntime),
      drainDurableWork: () => this.durableDelivery.recover(this.nearbyRuntime),
      log: (message, error) => error === undefined ? console.log(message) : console.warn(message, error),
    });
    this.nearbyRuntime = new NearbyConnectivityRuntime({
      core: () => this.coreRequest,
      identityKey: () => {
        const user = this.currentUser;
        return user && !isTechSupportUser(user) ? user.id : null;
      },
      createRuntime: (identityKey) => this.createNearbyV3Runtime(identityKey),
      startRuntime: (runtime) => {
        (window as unknown as {
          __iinpublicNearbyV3?: () => Record<string, unknown>;
        }).__iinpublicNearbyV3 = () => runtime.diagnostics();
        runtime.start();
      },
      stopRuntime: (runtime) => { runtime.stop(); this.peerHost?.releaseNearby(runtime); },
      refreshRuntime: (runtime) => runtime.service.refresh(),
      onError: (message, error) => console.warn(message, error),
    });
    this.conversationProjectionEffects = new ConversationProjectionEffects({
      currentUser: () => this.currentUser,
      transportMode: () => this.conversationService.getTransportMode(),
      resolveOtherUserName: async (userId) => {
        try {
          const publicUser = await this.gunService.getPublicUser(userId);
          if (publicUser?.stageName) return publicUser.stageName;
        } catch {
          /* try the full private/public user record */
        }
        try {
          return (await this.userService.getUser(userId))?.stageName || undefined;
        } catch {
          return undefined;
        }
      },
      upsertConversation: (conversation) => this.uiManager.addNewConversation(conversation as any),
      recordConversation: async (projection) => {
        if (!this.coreRequest) return;
        await this.coreRequest({ name: 'graph.recordConversation', ...projection });
      },
      applyDealConfirmations: (conversationId, confirmations) =>
        this.uiManager.applyDealConfirmedBy(conversationId, confirmations),
      maybeFinalizeDeal: (confirmations, otherUserId, conversationId) =>
        this.maybeFinalizeConfirmedDeal(confirmations as any, otherUserId, conversationId),
      verifySupportMessages: (messages, stageName) =>
        filterVerifiedSupportMessages(messages, stageName),
      waitForGraphWrite: () => this.whereaboutsTracking.waitForWrite(),
      recordMessages: async ({ conversationId, otherUserId, messages }) => {
        if (!this.coreRequest) throw new Error('Device graph is unavailable');
        await this.coreRequest({
          name: 'graph.recordMessages',
          conversationId,
          otherUserId,
          messages,
        });
      },
      subscribeToMessages: (conversationId, listener, currentUserId, otherUserId) =>
        this.conversationService.subscribeToMessages(
          conversationId,
          listener,
          currentUserId,
          otherUserId,
        ),
      refreshGraph: () => this.refreshGraphTabSnapshot(),
      onFailure: (context, error) => {
        console.warn(
          context === 'conversation'
            ? '[graph] conversation projection was not recorded:'
            : '[graph] conversation message import failed:',
          error,
        );
      },
    });
    this.responseIngestEffects = new ResponseIngestEffects({
      currentUser: () => this.currentUser,
      acceptsResponder: (responderId) => Boolean(this.currentUser) && talkContactPolicyAllowsPeer(
        responderId,
        getTalkIntakeFilters(),
        this.currentUser!.knownPeople,
        this.roomTravelerIds,
      ),
      hasProcessed: (key) => this.processedTalkResponseKeys.has(key),
      markProcessed: (key) => this.processedTalkResponseKeys.add(key),
      resolveTalk: (talkId) => this.resolveMeshTalkData(talkId),
      decrypt: (payload) => this.decryptPairTalkResponsePayload(payload),
      responseState: async (talkId, responderId) => {
        if (!this.coreRequest) return { prior: null, retractedAt: null };
        const [prior, retractedAt] = await Promise.all([
          this.coreRequest({ name: 'graph.outcome', talkId, responderId }).catch(() => null),
          this.coreRequest({ name: 'graph.deletedAt', talkId }).catch(() => null),
        ]);
        return { prior, retractedAt };
      },
      recordExchange: ({ peerId, peerName, talkId, talkData, outcome, meta }) =>
        this.recordLocalTalkExchange(peerId, peerName, talkId, talkData, outcome, meta),
      conversationIdFor: (myId, otherId) => WebConversationService.buildPairConversationId(myId, otherId),
      createConversation: (input) => this.conversationService.createConversation({
        userId1: input.currentUserId,
        userName1: input.currentUserName,
        userId2: input.responderId,
        userName2: input.responderName,
        talkId: input.talkId,
        respondedByBotForUser1: input.respondedByBot,
        respondedByBotForUser2: false,
        dealEligible: input.dealEligible,
        ...(input.matchScore !== undefined ? { matchScore: input.matchScore } : {}),
        ...(input.matchTotal !== undefined ? { matchTotal: input.matchTotal } : {}),
      }),
      recordDealTalk: (conversationId, talkId, talkData) =>
        this.recordMyDealTalkForConversation(conversationId, talkId, talkData),
      recordNeed: (conversationId, talkData) =>
        this.recordConversationNeedKey(conversationId, talkData),
      showSafetyToast: () => this.uiManager.maybeShowMatchSafetyToast(),
      upsertConversation: (view) => this.uiManager.addNewConversation(view as any),
      transportMode: () => this.conversationService.getTransportMode(),
      showFirstMatch: ({ conversationId, responderId, responderName, talkTitle }) =>
        this.uiManager.showNotification(
          this.uiManager.formatTalkMatched(shownName(responderId, responderName), talkTitle),
          'success',
          { conversationId },
        ),
      showNowMatch: ({ responderId, responderName, changedAt }) => this.uiManager.showNotification(
        `${shownName(responderId, responderName)} changed their answer — now a match · ${new Date(changedAt).toLocaleTimeString()}`,
        'success',
      ),
      showNoLongerMatch: ({ responderId, responderName, changedAt }) => this.uiManager.showNotification(
        `${shownName(responderId, responderName)} changed their answer — no longer a match · ${new Date(changedAt).toLocaleTimeString()}`,
        'info',
      ),
      markConversationEnded: (responderId, talkId, changedAt) =>
        this.uiManager.markConversationEnded(responderId, talkId, changedAt),
      shareAttachments: (params) => this.autoShareMatchedTalkAttachments(params),
      setMemberMatched: (responderId) => this.uiManager.setMemberMatched(responderId),
      onEvent: (event) => {
        const { payload } = event;
        if (event.type === 'received') {
          console.log(`[RESP-INGEST] talk=${String(payload.talkId).slice(-8)} from=${String(payload.responderId).slice(0, 8)} v=${payload.version ?? 1}`);
        } else if (event.type === 'missing-talk') {
          console.warn(`[RESP-INGEST] no Talk ${String(payload.talkId).slice(-8)} for the answer from ${String(payload.responderId).slice(0, 8)}: dropped`);
        } else if (event.type === 'rejected') {
          console.debug(`[RESP-INGEST] discarded (${event.reason}) from ${payload.responderId} v=${payload.version ?? 1}`);
        } else {
          console.debug(`[Step9] Version bump from ${payload.responderId}: v${event.priorVersion}→v${event.version}, outcome unchanged`);
        }
      },
    });
    this.responseSubmitEffects = new ResponseSubmitEffects({
      currentUser: () => {
        if (!this.currentUser) return undefined;
        return {
          id: this.currentUser.id,
          stageName: this.currentUser.stageName,
          ...(this.gunService.getStoredPair()?.epub
            ? { epub: this.gunService.getStoredPair()!.epub }
            : {}),
        };
      },
      acceptsAuthor: (authorId) => Boolean(this.currentUser) && talkContactPolicyAllowsPeer(
        authorId,
        getTalkIntakeFilters(),
        this.currentUser!.knownPeople,
        this.roomTravelerIds,
      ),
      resolveSelfTag: (talkData, answers) =>
        this.resolveResponderSelfTagForAnswers(talkData, answers),
      shouldSkipDelivery: (params, isMatch) => process.env.DISABLE_HMR === 'true'
        && params.talkData?.e2eLocalOnlyReject === true
        && !isMatch,
      encrypt: (authorId, content, authorEpub) =>
        this.encryptPairTalkResponsePayload(authorId, content, authorEpub),
      commit: async (input) => {
        if (!this.coreRequest) throw new Error('Device graph is unavailable');
        return this.coreRequest({ name: 'response.commit', input });
      },
      ensureGraphLinks: async () => {
        if (!this.graphLinks?.isRunning()) await this.startGraphLinks();
      },
      sendGraphAnswer: async (params) => {
        if (!this.coreRequest) return { sent: false, reason: 'no device core' };
        return this.coreRequest({ name: 'graph.answer', ...params });
      },
      showExchangeActivity: (authorId) =>
        this.uiManager.showExchangeActivity('outgoing', [authorId]),
      recordDelivery: (responseId, authorId) => this.coreDelivery({
        name: 'delivery.record',
        input: {
          objectId: responseId,
          recipientId: authorId,
          objectKind: 'talk-response',
          state: 'sent',
        },
      }),
      isRetracted: async (talkId) => (await this.deviceGraphHost.deletedAt(talkId)) !== null,
      otherSenders: (talkId, authorId) => this.otherSendersOf(talkId, authorId),
      refreshExchangeState: () => refreshExchangeState(),
      recordAnsweredLedger: ({ talkId, responseId, outcome }) => this.ledgerEmit(
        InteractionKind.TALK_ANSWERED,
        { talkId, responseId, outcome },
      ),
      answeredRow: (talkData) => this.answeredRowFor(talkData),
      recordExchange: ({ peerId, peerName, talkId, talkData, outcome, meta }) =>
        this.recordLocalTalkExchange(peerId, peerName, talkId, talkData, outcome, meta),
      conversationIdFor: (myId, otherId) => WebConversationService.buildPairConversationId(myId, otherId),
      createConversation: (params) => this.conversationService.createConversation({
        userId1: params.currentUserId,
        userName1: params.currentUserName,
        userId2: params.authorId,
        userName2: params.authorName,
        talkId: params.talkId,
        respondedByBotForUser1: false,
        respondedByBotForUser2: params.respondedByBot,
        dealEligible: params.dealEligible,
        ...(params.matchScore !== undefined ? { matchScore: params.matchScore } : {}),
        ...(params.matchTotal !== undefined ? { matchTotal: params.matchTotal } : {}),
      }),
      recordNeed: (conversationId, talkData) =>
        this.recordConversationNeedKey(conversationId, talkData),
      resolveResponderSourceTalkId: (talkData, answers) =>
        this.resolveResponderSourceTalkIdForAnswers(talkData, answers),
      recordDealTalk: (conversationId, talkId, talkData) =>
        this.recordMyDealTalkForConversation(conversationId, talkId, talkData),
      showSafetyToast: () => this.uiManager.maybeShowMatchSafetyToast(),
      upsertConversation: (view) => this.uiManager.addNewConversation(view as any),
      transportMode: () => this.conversationService.getTransportMode(),
      setMemberMatched: (authorId) => this.uiManager.setMemberMatched(authorId),
      recordMatchLedger: ({ talkId, conversationId, otherUserId }) => this.ledgerEmit(
        InteractionKind.MATCH_CREATED,
        { talkId, conversationId, otherUserId },
      ),
      onEvent: (event) => {
        if (event.type === 'incomplete') {
          console.log('⏸️ Talk response incomplete (survey, not all questions answered) — not submitting:', {
            talkId: event.talkId,
            answered: event.answered,
          });
        } else if (event.type === 'encryption-failed') {
          console.warn(`[Step9] Failed to encrypt response for ${event.authorId}:`, event.error);
        } else if (event.type === 'delivery-failed') {
          console.warn(`[graph-link] answer to ${event.authorId.slice(0, 8)} failed:`, event.error);
        } else if (event.type === 'not-sent') {
          console.warn(`[graph-link] answer to ${event.authorId.slice(0, 8)} not sent: ${event.reason}`);
        } else if (event.type === 'sent') {
          console.log(`[RESP-SEND] talk=${event.talkId.slice(-8)} to=${event.authorId.slice(0, 8)} v=${event.version} graph=${event.sent}`);
        } else if (event.type === 'fanout') {
          console.log(`[Step9] Change-of-mind fanout to additional sender ${event.authorId}`);
        } else {
          console.debug(`[Step10] Skipping response send — talk ${event.talkId} retracted by ${event.authorId}`);
        }
      },
    });
    this.talkBroadcastEffects = new TalkBroadcastEffects({
      currentUserId: () => this.currentUser?.id,
      currentRoomId: () => this.chatroomService.getCurrentChatroomId(),
      broadcastableTalkIds: () => this.uiManager.getBroadcastableTalkIds(),
      resolveReceivers: (chatroomId, members) => this.resolveBroadcastReceivers(chatroomId, members),
      resolveTalk: async (talkId) => {
        const local = this.uiManager.getBroadcastTalkPayload(talkId);
        return local || this.talkService.getTalkWithRetry(talkId, { attempts: 15, gapMs: 100 });
      },
      isExpired: (talk) => this.isTalkExpiredForDelivery(talk),
      deliver: (talkId, talk, receivers, eligibleIds, onDelivered, batched) => this.durableDelivery.talks
        .deliver({
          talkId, talk, receivers,
          ...(eligibleIds ? { eligibleIds } : {}),
          ...(batched != null ? { batched } : {}),
        }, onDelivered),
      recordCollectionDelivery: async ({ talkIds, peerIds, talkReceiverIds }) => {
        const roomId = this.chatroomService.getCurrentChatroomId();
        const activeCollection = roomId ? this.ensureMatchCollectionSession(roomId) : undefined;
        const location = activeCollection && roomId
          ? await this.matchCollectionSendLocation(roomId)
          : undefined;
        const peerPoints = activeCollection
          ? Object.fromEntries(this.nearbyV3?.service.entries().map((entry) => [entry.card.userId, entry.card.point]) ?? [])
          : undefined;
        recordMatchCollectionDelivery({
          talkIds,
          peerIds,
          ...(talkReceiverIds ? { talkReceiverIds } : {}),
          ...(location ? { location } : {}),
          ...(peerPoints ? { peerPoints } : {}),
        });
      },
      syncBackgroundAgent: () => this.syncNativeBackgroundAgent(),
      markInFlight: (talkIds) => this.markTalkBroadcastsInFlight(talkIds),
      startProgress: (roomId, talkIds, total, recipientIds) =>
        this.startNearbyBroadcastProgress(roomId, talkIds, total, recipientIds),
      emitBroadcast: (talkId, recipientCount, chatroomIds) => this.ledgerEmit(
        InteractionKind.TALK_BROADCAST,
        { talkId, recipientCount, chatroomIds },
      ),
      setBulkAck: (sent, total) => this.uiManager.setBroadcastBulkAck(sent, total),
      notify: (kind, detail, sent, total, report) => {
        if (kind === 'progress') this.uiManager.showNotification(this.uiManager.formatBroadcastInProgress(), 'info');
        else if (kind === 'success') this.uiManager.showNotification(this.uiManager.formatBroadcastSent(sent ?? 0, total ?? 0), 'success');
        else if (kind === 'failure') this.uiManager.showNotification(this.uiManager.formatBroadcastFailed(detail || 'unknown error'), 'error');
        else if (kind === 'no-room') this.uiManager.showNotification(this.uiManager.formatBroadcastNoChatroom(), 'error');
        else if (kind === 'group-success') this.uiManager.showNotification(this.uiManager.formatBroadcastGroupSent(sent ?? 0, total ?? 0, report), 'info', {
          durationMs: 12_000,
          ...(report && (report.needsLink > 0 || report.other > 0) ? { retry: () => this.uiManager.showBroadcastToGroupDialog() } : {}),
        });
        else this.uiManager.showNotification(this.uiManager.formatBroadcastFailed(detail || 'delivery failed'), 'error');
      },
      log: (level, message, error) => {
        if (level === 'error') console.error(message, error);
        else if (level === 'warn') console.warn(message);
        else console.info(message);
      },
      batchSize: BATCH_MAX_ITEMS,
      excludedUserIds: [TECHSUPPORT_ROOT_USER_ID],
    });
    this.releaseEarlyUiEvents = bufferEmitsUntilReleased(this.uiManager);
    // A link change can move my Nearby count key; that audience refresh runs in the background so
    // the linked-devices dialog never waits on the hub (stage2/73 timed out on "Removed").
    this.uiManager.setIdentityLinkHooks({
      createLinkCode: (now) => this.identityLinkService.createLinkCode(now),
      readIncomingRequest: () => this.identityLinkService.readIncomingLinkRequest(),
      approveIncomingRequest: async (pub) => {
        const approved = await this.identityLinkService.confirmIncomingLink(pub);
        if (approved) {
          this.deviceSyncService.watchPeerForSync(pub);
          void this.refreshNearbyCountIdentity();
        }
        return approved;
      },
      cancelPendingRequest: (requestId) => this.identityLinkService.cancelPendingLink(requestId),
      refreshRecords: async () => {
        await this.identityLinkService.refreshLocalRecords();
        void this.refreshNearbyCountIdentity();
      },
      completeFromCode: async (code) => {
        const result = await this.identityLinkService.completeLinkFromCode(code);
        if (result.ok) {
          this.deviceSyncService.watchPeerForSync(result.peerPub);
          void this.refreshNearbyCountIdentity();
        }
        return result.ok ? null : result.error;
      },
      unlink: async (pub) => {
        const result = await this.identityLinkService.unlink(pub);
        void this.refreshNearbyCountIdentity();
        return result;
      },
      isLinked: (pub) => this.identityLinkService.isLinked(pub),
    });
    this.uiManager.setDeviceSyncHooks({
      stateFor: (pub) => this.deviceSyncService.peerState(pub),
      enable: (pub) => this.deviceSyncService.enableSyncWithPeer(pub),
    });
    // The reviewed password-custody implementation is available to development/E2E
    // builds for staged verification. Production can still unlock an existing v2
    // record, but Settings mutation controls remain hidden until the security review's
    // cross-platform release conditions are complete.
    const identityPasswordSettingsEnabled = process.env.NODE_ENV !== 'production';
    this.uiManager.setIdentityPasswordHooks({
      getStatus: async () => {
        const status = await this.gunService.getIdentityPasswordProtectionStatus();
        return { state: status.state };
      },
      ...(identityPasswordSettingsEnabled
        ? {
            setPassword: (password: string) => this.gunService.setIdentityPassword(password),
            changePassword: (currentPassword: string, newPassword: string) =>
              this.gunService.changeIdentityPassword(currentPassword, newPassword),
            removePassword: (currentPassword: string) =>
              this.gunService.removeIdentityPassword(currentPassword),
            lockNow: async () => {
              await this.gunService.lockIdentityNow();
              window.location.reload();
            },
          }
        : {}),
    });
    // Scenario 1 fix (2026-09-29): a P2P peer's handshake revealed a different app version.
    // Remind the older side to upgrade, and the newer side that this particular contact may not
    // understand brand-new features yet. Subscribed once for the app's lifetime; the session
    // layer already dedupes to one notification per live connection (see
    // maybeNotifyVersionMismatch in p2p-webrtc-session.ts).
    onP2PVersionMismatch((event: P2PVersionMismatchEvent) => {
      if (event.direction === 'remote-too-old') { this.uiManager.showPeerAppTooOld(event.otherUserId); return; }
      const message = event.direction === 'local-older'
        ? this.uiManager.formatP2PVersionMismatchOlder(event.localVersion, event.remoteVersion)
        : this.uiManager.formatP2PVersionMismatchNewer(event.localVersion, event.remoteVersion);
      this.uiManager.showNotification(message, 'warning', { peerId: event.otherUserId });
    });
    this.gunService.contactKeys = (userId) => {
      // My own keys are the ones I hold, whatever a record says about me.
      const mine = userId === (this.currentUser?.id ?? localStorage.getItem('iinpublic_user_id')) && this.gunService.getStoredPair();
      if (mine) return { pub: mine.pub, epub: mine.epub };
      const contact = this.currentUser?.knownPeople?.find((person) => person.userId === userId);
      return contact && { ...(contact.identityPub ? { pub: contact.identityPub } : {}), ...(contact.identityEpub ? { epub: contact.identityEpub } : {}) };
    };
    setP2PContactIdentityResolver(async (localUserId, otherUserId) => {
      if (this.currentUser?.id !== localUserId) return undefined;
      return await this.userService.getPinnedIdentityPub(otherUserId) ?? this.gunService.peerKeys.surePub(otherUserId);
    });
  }

  /**
   * True once `currentLocation` reflects a real fix (cached from a previous real GPS read, or a
   * freshly-resolved one) rather than the neutral placeholder `index.ts` boots with while the
   * real location resolves in the background (cache-first UI — see updateCurrentLocation below).
   * Gates the one-time location-room suggestion: firing it against the placeholder would consume
   * its per-user "already shown" flag with a location that was never real, permanently
   * suppressing the correct suggestion once the real fix comes in.
   */
  private locationConfirmed = true;

  async initialize(location: GPSCoordinate, options: { locationConfirmed?: boolean } = {}): Promise<void> {
    this.initialized = false;
    this.mapMatchView.reset();
    this.currentLocation = location;
    this.locationConfirmed = options.locationConfirmed ?? true;

    // Paint the cached shell immediately. Nearby identity, presence and counts hydrate below.
    this.uiManager.initialize();
    this.uiManager.setCurrentLocation(location, this.locationConfirmed);
    this.uiManager.showStartupInterface();
    markStartupPhase('firstUsableNavigation');

    // Initialize services (stage-zero server wipe happens in index.ts before init; do not purge
    // here — clearing the graph before SEA auth breaks gun.user().auth()).
    // Native (OPEN-91 P5): the app's node holds the device's one Gun and its core; the WebView runs
    // no Gun and no worker.
    const nativeNode = await resolveNativeNode();
    if (nativeNode) this.gunService.useNativeNode(nativeNode);
    await this.gunService.initialize();
    // The exchange log lives in the device core (OPEN-91 P1): load it before the first screen reads it.
    await this.resolveCoreHost(nativeNode);
    await this.connectExchangeLog();
    // Use the same core-backed view as Contacts, including late hydration and removals.
    this.setMapMatchSource(exchangeMapMatchSource);
    // Kept in the device core, readable only once it has loaded.
    this.loadAttachmentShareSentIds();
    restoreCreatorReplyFilterState();
    const passwordStatus = await this.gunService.getIdentityPasswordProtectionStatus();
    if (passwordStatus.state === 'locked') {
      await this.uiManager.showIdentityUnlock(
        passwordStatus.publicIdentity.pub,
        async (password) => {
          await this.gunService.unlockIdentity(password);
        },
        async () => {
          await this.gunService.lockIdentityNow();
          await eraseDevice();
        },
      );
    } else {
      await this.gunService.ensureKeypairAndAuth();
    }
    const keepId = { gun: this.gunService, users: this.userService, core: () => this.coreRequest ?? undefined };
    const erased = await takeUpAfterErase(keepId);
    if (erased === 'reload') await new Promise(() => undefined); // the page starts again
    if (erased === 'failed') this.uiManager.showNotification(this.uiText('eraseDeviceFailed'), 'warning');
    this.uiManager.setErase((revokeLinks) => eraseKeepingId(keepId, this.currentUser!, revokeLinks), async () => {
      if (!this.currentUser) return;
      void this.nearbyRuntime.stop().catch(() => undefined); // my card: the next person here met me in Nearby
      await this.userService.publishErased(goneUser(this.currentUser), this.currentUser);
    });
    this.gunService.getGun().get('public').get('chatroom-hierarchy').on((raw: unknown) => {
      applyPublicChatroomHierarchy(raw);
    });
    void this.identityLinkService.flushPendingRevocations().catch(() => {});
    // Not awaited: one hung request here used to keep boot (and every handler registered after
    // it) from ever finishing (docs/testing/gui-responsiveness-audit.md F1).
    void this.syncConversationTransportFromServer();
    this.initLedgerTransportHooks();

    // Phase E: initialize ledger after SEA keypair is established
    this.initLedger();

    // Finish wiring the already-visible UI.
    this.uiManager.setApiBase(this.getBackendApiBase());
    void this.uiManager.renderAppDownloadBanner();
    void this.uiManager.renderAppUpdateReminderBanner();
    this.uiManager.setPublicProfileFoundationReader(async (userId: string) => {
      const [data, reputation] = await Promise.all([
        this.gunService.get(`user-public-profile/${userId}`),
        this.gunService.get(`users/${userId}/reputation`).catch(() => null),
      ]);
      if (!data || typeof data !== 'object') return null;
      return { ...(data as object), ...(reputation && typeof reputation === 'object' ? { reputation } : {}) } as {
        headshot?: string | null;
        languagesJson?: string;
        profileJson?: string;
        interestsJson?: string;
      } & { reputation?: { questionsAnswered?: number; matchesFound?: number; blockCount?: number; isHidden?: boolean } };
    });
    this.uiManager.setContactPreRenderSync(async () => {
      await this.syncDirectPairTalkExchangesForContacts();
    });
    // Scenario 2 (§16): lets the peer-detail view read a live buildTrust label — see
    // conversationService.getHandshakeDiagnostics's own doc comment (P2P-Y).
    this.uiManager.setHandshakeDiagnosticsReader((conversationId, localUserId) =>
      this.conversationService.getHandshakeDiagnostics(conversationId, localUserId),
    );
    // L5: turn decrypted shared-attachment bytes into a viewable object URL so the
    // conversation view can render the shared photo instead of the raw IPFS_SHARE payload.
    this.uiManager.setSharedAttachmentResolver(async (cid: string, mimeType: string) => {
      const key = String(cid || '').trim();
      if (!key) return null;
      let bytes = this.fetchedAttachmentBytesByCid.get(key);
      if (!bytes) {
        // The SENDER holds their own published block locally (they never "fetch" it), and
        // the content node caches fetched blocks — read it so the author's own shared photo
        // previews instead of showing a broken/forever-loading chip.
        try {
          const local = await this.contentNodeService.readLocalBlock(key);
          if (local && local.length) {
            bytes = local;
            this.fetchedAttachmentBytesByCid.set(key, local);
          }
        } catch { /* not available locally */ }
      }
      if (!bytes) return null;
      let url = this.attachmentObjectUrlByCid.get(key);
      if (!url) {
        // Copy into a fresh ArrayBuffer-backed view so Blob's typing is satisfied.
        const copy = new Uint8Array(bytes);
        url = URL.createObjectURL(new Blob([copy.buffer], { type: mimeType || 'application/octet-stream' }));
        this.attachmentObjectUrlByCid.set(key, url);
      }
      return url;
    });
    // Sync-before-erase (redesign §11.2, item J): build the handoff archive from local
    // sources, encrypt it to the linked device's pub, publish it, then wait for the
    // receiver's signed acknowledgement. §11.3's safety invariant — "erase stays disabled
    // until the archive is acknowledged by the receiving device" — depends entirely on
    // this promise only resolving on a REAL verified ack; `sendHandoffArchive`'s
    // non-'sent' results and `waitForHandoffAck`'s timeout both throw/return false here,
    // which erase-device-dialog.ts's own doc comment treats as "show an error, never
    // silently enable Done."
    this.uiManager.setBackupIdentity(() => this.gunService.getStoredPair?.() ?? null);
    this.uiManager.setDeviceHandoffSync(async (toPub, progress) => {
      const { buildHandoffArchive } = await import('../../shared/device-handoff');
      const pair = this.gunService.getStoredPair?.();
      const sources: Parameters<typeof buildHandoffArchive>[0] = { fromPub: String(pair?.pub || '') };
      const collect: Array<[import('../../shared/device-handoff').HandoffCategory, () => void | Promise<void>]> = [
        ['profile', () => {
          if (this.currentUser) {
            sources.profile = {
              stageName: this.currentUser.stageName,
              languages: this.currentUser.languages,
              profile: this.currentUser.profile,
              interests: this.currentUser.interests,
            } as any;
          }
        }],
        ['contacts', () => {
          const people = this.currentUser?.knownPeople;
          if (Array.isArray(people)) {
            sources.contacts = people.map((p: any) => ({ ...p, id: String(p.userId || p.id || '') }));
          }
        }],
        ['talkFilters', () => { sources.talkFilters = this.currentUser?.talkFilters as any; }],
        ['myTalks', () => { sources.myTalks = getMyTalks(); }],
        // What the chatbot remembers, from the device graph (OPEN-106 step 2e v), by key.
        ['answerPreferences', async () => {
          const rows = this.coreRequest ? await this.coreRequest({ name: 'graph.remembered' }) as Array<{ key: string }> : [];
          if (rows.length) sources.answerPreferences = Object.fromEntries(rows.map((row) => [row.key, row]));
        }],
        ['conversations', () => { sources.conversations = getMyConversations(); }],
      ];
      for (const [category, fill] of collect) {
        try {
          await fill();
        } catch {
          /* category unavailable locally — still counts as collected */
        }
        progress(category);
      }
      const archive = buildHandoffArchive(sources);
      const result = await this.deviceHandoffService.sendHandoffArchive(toPub, archive);
      if (result !== 'sent') {
        throw new Error(`handoff send failed: ${result}`);
      }
      const acked = await this.deviceHandoffService.waitForHandoffAck(toPub, this.handoffAckTimeoutMs());
      if (!acked) {
        throw new Error('handoff not acknowledged within the timeout');
      }
    });
    // TODO §J receiver side: check for an archive from any of THIS device's own
    // verified-linked pubs (never a general "who sent me something" discovery — see
    // web-device-handoff-service.ts's own doc comment on why no `.map()` is needed) and,
    // on explicit user Import, merge it and publish the signed ack the sender is waiting
    // on. Import is never automatic — the archive only becomes real local data once the
    // receiving user has reviewed and pressed Import (spec §11.2's "importable item").
    this.uiManager.setDeviceHandoffReceive({
      checkIncoming: async () => {
        let linked: Array<{ pub: string; stageName: string }> = [];
        try {
          const arr = JSON.parse(appStorage.getItem('iinpublic_linked_devices') || '[]');
          linked = Array.isArray(arr) ? arr.filter((r: any) => r?.state === 'linked') : [];
        } catch {
          linked = [];
        }
        for (const row of linked) {
          const archive = await this.deviceHandoffService.readIncomingHandoff(row.pub).catch(() => null);
          if (archive) return { fromPub: row.pub, fromName: row.stageName || '', archive };
        }
        return null;
      },
      importArchive: async (fromPub, archive) => {
        if (!this.currentUser) return;
        const { mergeHandoffArchive } = await import('../../shared/device-handoff');
        const read = (key: string): any => {
          try {
            return JSON.parse(appStorage.getItem(key) || 'null') ?? undefined;
          } catch {
            return undefined;
          }
        };
        const write = (key: string, value: unknown): void => {
          try {
            appStorage.setItem(key, JSON.stringify(value));
          } catch {
            /* best effort */
          }
        };
        const merged = mergeHandoffArchive(archive as any, {
          contacts: (this.currentUser.knownPeople as any) || [],
          talkFilters: this.currentUser.talkFilters as any,
          answerPreferences: {},
          myTalks: getMyTalks(),
        });
        this.currentUser.knownPeople = merged.contacts as any;
        this.currentUser.talkFilters = merged.talkFilters as any;
        this.writeCachedUser(this.currentUser);
        await this.userService.importHandoffData(this.currentUser.id, {
          knownPeople: merged.contacts as any,
          talkFilters: merged.talkFilters as any,
        });
        setMyTalks(merged.myTalks as any);
        // The chatbot's answers from the other device go into this device's graph (this one's win).
        const remembered = Object.values(merged.answerPreferences ?? {}).filter((row: any) => row && typeof row.key === 'string' && Array.isArray(row.answerTexts));
        if (remembered.length && this.coreRequest) {
          await this.coreRequest({ name: 'graph.importRemembered', rows: remembered as any })
            .catch((error) => console.warn('[handoff] chatbot answers not imported:', error));
        }
        // Imported thread history is read-only (spec §11.2) — never merged into the
        // live conversation store, kept under its own key, additive across imports
        // rather than clobbering a prior import from a different linked device.
        const importedKey = 'importedHandoffConversations';
        const existingImported = read(importedKey) || {};
        write(importedKey, { ...existingImported, ...merged.readOnlyConversations });
        await this.deviceHandoffService.acknowledgeHandoff(fromPub);
      },
    });
    this.uiManager.setPeerLocationReader(async (peerId: string) => {
      const data = await new Promise<unknown>((resolve) => {
        this.gunService.getGun()
          .get('users')
          .get(peerId)
          .get('location')
          .once((locData: unknown) => resolve(locData));
      });
      const region = data && typeof data === 'object' ? (data as { region?: unknown }).region : undefined;
      return typeof region === 'string'
        ? LocationPrivacy.coordinateFromRegion(region) ?? undefined
        : undefined;
    });
    // Bind Settings callbacks before initializeUser can render the identity.
    this.setupEventHandlers();
    // Before the rest of start-up, whose network part can take half a minute on an old phone.
    if (nativeNode) registerOpenedMatch({
      ready: () => Boolean(this.currentUser),
      conversations: () => getMyConversations(),
      openConversation: (conversationId, talkId) => this.uiManager.showConversationDetail(conversationId, talkId),
      openContacts: () => document.querySelector<HTMLElement>('.nav-btn[data-view="contacts"]')?.click(),
    });
    await this.startupSession.initializeOnce(Boolean(nativeNode), () => this.initializeUser());
    // Scenario 2 (§16): kick off this device's build-attestation credential + the verifier's
    // published keys, both fire-and-forget — WebAttestationService's own doc comment explains
    // why this never gates app usability (native bridge call + two network round trips, and the
    // P2P handshake path only ever reads whatever's already cached by the time it needs it).
    const localPubForAttestation = this.currentUser?.pub || this.gunService.getStoredPair()?.pub;
    if (localPubForAttestation) {
      void this.attestationService.ensureCredential(localPubForAttestation).catch(() => {});
    }
    void this.attestationService.ensureVerifierKeys().catch(() => {});
    // Join appropriate chatroom
    await this.initializeChatrooms();

    // Release taps buffered during boot.
    this.releaseEarlyUiEvents();
    this.ensureMatchCollectionSession(this.chatroomService.getCurrentChatroomId());

    // Show main interface
    this.uiManager.showMainInterface(this.currentUser!);
    restoreLastTab();
    this.uiManager.showFirstRunWalkthroughIfNeeded();
    this.checkForPendingIdentityLinkFragment();
    void connectIosAppUI((id) => { void this.openNativeTalkLink(id); }).catch(() => undefined);
    // TODO §J — publish this identity's signed pub→epub binding on every boot so a
    // linked device can encrypt a handoff *to* this identity without needing to already
    // know its app-level userId (see web-device-handoff-service.ts's own doc comment).
    // Best-effort, never a boot blocker.
    void this.deviceHandoffService.publishEpub().catch(() => {});
    this.subscribeToPublicAnnouncements();
    // Subscribe to member counts for all chatrooms (real-time updates)
    this.subscribeToAllChatroomMemberCounts();
    void this.refreshCustomChatroomsFromServer().then(() => {
      // Custom rooms may introduce additional IDs not present at startup.
      this.subscribeToAllChatroomMemberCounts();
    });
    if (isDevStageZeroSelfHeal()) {
      this.stageZeroBootedAt = Date.now();
      this.startStageZeroHeadcountWatchdog();
    }
    this.initialized = true;
    this.startQuietWatch();
    await this.startNearbyV3();
    this.refreshNearbyPoint();
    this.startActiveRooms();
    this.startPresenceRefresh();
    if (this.locationConfirmed) {
      void this.applyNearbyPrivacyMode(loadConnectivitySettings()).catch(() => {});
    }
    // Registered for everyone: a phone can switch to Traveler later in Settings.
    window.addEventListener(ENCOUNTER_LOCATION_EVENT, (event) => {
      if (!usesSelfDefinedEncounterLocation()) return;
      const detail = (event as CustomEvent<EncounterLocation | null>).detail ?? null;
      // A phone without a GPS fix whose owner picks a point keeps it: a later fix must not move them.
      if (detail && !detail.auto && isGpsFixUnavailable() && loadConnectivitySettings().locationSource !== 'traveler') {
        saveConnectivitySettings({ ...loadConnectivitySettings(), locationSource: 'traveler' });
      }
      this.applyEncounterLocationChange(detail);
    });
    if (this.forcedGpsFallbackPending) {
      this.forcedGpsFallbackPending = false;
      this.handleGpsFixUnavailable({ force: true });
    } else {
      this.placeLocationlessDeviceOnMap();
    }
    markStartupPhase('initialSyncComplete');
  }

  /**
   * TODO §I — URL-fragment same-device linking shortcut (spec §10.3): a `#link=<code>`
   * fragment opened on this device (e.g. from "Link this device's browser"/"Open in app
   * to link", or a loopback affordance's `window.open`) never reaches any server — it's
   * consumed entirely client-side. Structurally validated before popping any UI, so an
   * unrelated/garbage `#...` hash on the page is silently ignored rather than surfacing a
   * confusing linking prompt. The fragment is cleared immediately either way: it carries
   * a one-time secret that must not linger in the URL bar, browser history, or survive a
   * reload (a stale fragment must not re-trigger the prompt on every refresh).
   */
  private checkForPendingIdentityLinkFragment(): void {
    try {
      const parsed = parseLinkFragmentPayload(window.location.hash || '');
      if (!parsed) return;
      clearLinkFragmentFromUrl();
      this.uiManager.openLinkedDevicesWithCode(parsed.code);
    } catch {
      /* non-fatal — same-device shortcut is a convenience, never a boot blocker */
    }
  }

  private async openNativeTalkLink(talkId: string): Promise<void> {
    const activeEditor = document.getElementById('talk-editor-modal');
    if (activeEditor) {
      if (activeEditor.dataset.editingTalkId !== talkId) {
        this.uiManager.showNotification(this.uiText('closeEditorForTalkLink'), 'info');
      }
      return;
    }
    const local = getMyTalk(talkId);
    const stored = await this.coreRequest?.({ name: 'graph.talkBody', talkId }).catch(() => null);
    const talk = { ...local?.fullTalk, ...stored, id: talkId } as Talk;
    const owned = local?.role === 'created' || talk.authorId === this.currentUser?.id;
    if (local?.role === 'ignored' || !talk.title || !Array.isArray(talk.questions) || (!owned && (
      !talk.authorId || this.isTalkExpiredForDelivery(talk)
      || (talk.isAdult && !this.currentUser?.reputation?.ageVerified)
      || (await this.resolveBlockStatusEitherWay(talk.authorId).catch(() => true))
    ))) {
      this.uiManager.showNotification(this.uiText('talkLinkUnavailable'), 'info');
      return;
    }
    if (document.getElementById('talk-editor-modal')) return;
    document.getElementById('walkthrough-close-btn')?.click();
    document.querySelector<HTMLElement>('.nav-btn[data-view="talks"]')?.click();
    if (owned) {
      openGraphPage({ kind: 'results', talkId });
    } else {
      this.uiManager.showTalkResponseDialog(talk, { skipAutoAnswer: true });
    }
  }

  private subscribeToPublicAnnouncements(): void {
    const publicGun = this.gunService.getGun().get('public');
    publicGun.get('techsupport-identity').on((raw: unknown) => {
      void isVerifiedTechSupportIdentity(raw, TECHSUPPORT_ANNOUNCEMENT_TRUST_ANCHORS).then((valid) => {
        if (raw && !valid) this.uiManager.showNotification('TechSupport identity verification failed.', 'warning');
      });
    });
    publicGun.get('announcements').map().on((raw: unknown) => {
      void isRenderableSystemAnnouncement(raw, TECHSUPPORT_ANNOUNCEMENT_TRUST_ANCHORS).then((valid) => {
        if (valid) {
          const announcement = raw as { id: string; text: string };
          this.uiManager.showSystemAnnouncement(announcement);
        }
      });
    });
  }

  /**
   * Read the self-signed TechSupport identity advertised through local Gun.
   * This deliberately does not use the compiled public-key pin: callers can
   * discover an offline/bootstrap peer's advertised identity, while normal app
   * startup continues to enforce the pin in `subscribeToPublicAnnouncements`.
   */
  public async discoverTechSupportIdentityFromGun(): Promise<TechSupportIdentity | null> {
    const raw = await new Promise<unknown>((resolve) => {
      this.gunService.getGun().get('public').get('techsupport-identity').once((value: unknown) => resolve(value));
    });
    return readVerifiedTechSupportIdentity(raw);
  }

  /**
   * Cache-first UI (index.ts): called once the real GPS fix resolves in the background, after
   * boot already painted with a cached-or-placeholder location so first paint never waits on it.
   * A no-op before initialization has established a pending first-room assignment.
   */
  /**
   * Website/desktop encounter location changed in Settings. Setting it re-resolves the shared Nearby
   * room at that point (travel, if active, keeps its own point); clearing it returns to Contacts only.
   */
  private applyEncounterLocationChange(value: { latitude: number; longitude: number } | null): void {
    if (value) {
      this.updateCurrentLocation(encounterLocationCoordinate(value));
      return;
    }
    this.locationConfirmed = false;
    if (this.currentUser && this.initialized) {
      void this.applyNearbyPrivacyMode(loadConnectivitySettings()).catch((error) => {
        console.warn('Nearby room refresh after clearing the encounter location failed:', error);
      });
    }
  }

  /**
   * Everyone shows up on the map (OPEN-53). A device without real GPS — website/desktop, a phone
   * Traveler, or a phone whose fix was denied or never came — appears at its chosen point as a
   * Traveler; with no point yet it is placed at a random city (ENCOUNTER_LOCATION_EVENT above moves
   * it into that Nearby room), told so, and asked to pick its own. TechSupport stays Contacts only.
   */
  private placeLocationlessDeviceOnMap(options: { askToPick?: boolean } = {}): void {
    if (!this.currentUser || isTechSupportUser(this.currentUser)) return;
    if (!usesSelfDefinedEncounterLocation()) return;
    const existing = getEncounterLocation();
    if (existing) {
      if (!this.locationConfirmed) this.applyEncounterLocationChange(existing);
      if (existing.auto) this.uiManager.showNotification(this.uiText('encounterLocationRandomHelp'), 'info');
      return;
    }
    const placed = assignRandomEncounterLocation();
    this.uiManager.showNotification(this.uiText('encounterLocationRandomHelp'), 'info');
    if (options.askToPick === false) return;
    showEncounterLocationPicker({
      t: (key) => this.uiText(key),
      initial: { latitude: placed.latitude, longitude: placed.longitude },
      onConfirm: (point) => { setEncounterLocation(point.latitude, point.longitude); },
    });
  }

  /**
   * A phone's GPS fix was denied, failed or timed out (index.ts). Unless a real fix is already in
   * hand, the device becomes a Traveler at its encounter point instead of staying in Contacts only.
   */
  public handleGpsFixUnavailable(options: { askToPick?: boolean; force?: boolean } = {}): void {
    if (this.locationPinned || (this.locationConfirmed && !isGpsFixUnavailable() && !options.force)) return;
    setGpsFixUnavailable(true);
    // Before initialize() finishes, its own placeLocationlessDeviceOnMap() call picks this up; a
    // forced fallback (location denied while a saved fix is in use) is replayed there in full.
    if (!this.initialized) {
      if (options.force) this.forcedGpsFallbackPending = true;
      return;
    }
    const existing = getEncounterLocation();
    if (options.force && existing) this.applyEncounterLocationChange(existing);
    this.placeLocationlessDeviceOnMap(options);
  }

  private forcedGpsFallbackPending = false;

  /** True when the current location is a real device fix, not an encounter point. */
  private hasRealGpsFix(): boolean {
    if (!this.locationConfirmed || !this.currentLocation) return false;
    const encounter = getEncounterLocation();
    return !encounter
      || encounter.latitude !== this.currentLocation.latitude
      || encounter.longitude !== this.currentLocation.longitude;
  }

  /** A real GPS fix arrived: a device that was a Traveler only for lack of GPS becomes a Resident. */
  public applyRealGpsFix(location: GPSCoordinate): void {
    setCachedLocation(location);
    setGpsFixUnavailable(false);
    if (this.locationPinned || usesSelfDefinedEncounterLocation()) return;
    document.getElementById('encounter-location-modal')?.remove();
    this.updateCurrentLocation(location);
  }

  updateCurrentLocation(location: GPSCoordinate): void {
    this.currentLocation = location;
    this.locationConfirmed = true;
    this.uiManager.setCurrentLocation(location);
    if (this.currentUser) {
      this.refreshQuietState();
      void this.userService.updateUserLocation(this.currentUser.id, this.publicHomeLocation()).catch(() => {});
      this.refreshNearbyPoint();
      if (this.initialized) {
        void this.applyNearbyPrivacyMode(loadConnectivitySettings()).catch((error) => {
          console.warn('Nearby room refresh after location update failed:', error);
        });
      }
    }
  }

  /**
   * Blurred author location for a new talk — only once a real fix has resolved. A device that never
   * got one (location permission denied, no GPS) boots on a placeholder (index.ts, New York City);
   * stamping that on talks made receivers' distance filter reject them as thousands of miles away —
   * seen on hardware with two phones side by side in OPEN-36 offline mode.
   */
  private confirmedLocationForTalks(): { latitude: number; longitude: number } | undefined {
    const location = this.publicHomeLocation();
    return location ? { latitude: location.latitude, longitude: location.longitude } : undefined;
  }

  /**
   * The only public form of the home location (users/<id>/location, Talk authorLocation): the
   * snapped square for the user's privacy setting, or null for Contacts only / Location off.
   */
  private publicHomeLocation(): PublicLocation | null {
    if (!this.currentLocation || !this.locationConfirmed) return null;
    const next = publicLocationWithHysteresis(
      this.currentLocation,
      this.effectiveNearbyMode(),
      this.lastPublicHomeLocation,
    );
    this.lastPublicHomeLocation = next;
    return next;
  }

  private uiText(key: Parameters<typeof uiText>[1]): string {
    return uiText(getUiLanguagePreference(uiLanguageFromProfile(this.currentUser?.languages)), key);
  }

  /**
   * The area size actually used right now: the user's setting, unless a quiet place / schedule /
   * "Quiet now" applies. Blur → Regional (~50 km). Hide → out of Nearby; Contacts still work.
   */
  private effectiveNearbyMode(): NearbyPrivacyMode {
    const quiet = this.quietState;
    if (quiet?.active) return quiet.action === 'hide' ? 'contacts-only' : 'regional';
    return nearbyAreaMode();
  }

  /**
   * A Traveler is a cyber traveler: someone who does not appear at their own real GPS location
   * (product definition 2026-10-24). A Resident with a real fix is at home wherever that fix is —
   * moving with the phone is not travel. Everyone else is marked: a device without GPS, also where
   * its Wi-Fi places it (every website user), and whoever appears somewhere else.
   */
  private appearsAsTraveler(): boolean {
    return !deviceHasRealGps() || this.appearsElsewhere();
  }

  /**
   * I do not appear where this device is: the Traveler setting or no location at all, Nearby at a
   * point picked on the map, or a Place that is not where I am.
   */
  private appearsElsewhere(): boolean {
    if (usesSelfDefinedEncounterLocation()) return true;
    const roomId = this.currentChatroomId;
    if (roomId && isPlaceRoomId(roomId)) return !this.placeIsAtMyGps(roomId);
    return this.travelModeActive && this.travelNearbyPoint != null;
  }

  /** The Place's pin is in the same blurred area as my real GPS fix. */
  private placeIsAtMyGps(placeId: string): boolean {
    const place = this.uiManager.getCustomChatroomMeta(placeId)?.location;
    if (!place || !this.currentLocation || !this.locationConfirmed) return false;
    return isAtPlace(this.currentLocation, place);
  }

  /** Quiet places use the device's own GPS, so they only apply to a Resident with a real fix. */
  private refreshQuietState(): boolean {
    const residentGps = !usesSelfDefinedEncounterLocation() && this.locationConfirmed && this.currentLocation
      ? this.currentLocation
      : null;
    const next = quietStateFor(loadQuietSettings(), residentGps, new Date());
    const before = JSON.stringify(this.quietState);
    this.quietState = next;
    if (JSON.stringify(next) === before) return false;
    if (this.initialized) this.sayQuietState();
    return true;
  }

  private sayQuietState(): void {
    const now = this.quietState;
    this.uiManager.showNotification(this.uiText(!now.active ? 'quietEnded' : now.action === 'hide' ? 'quietHidden' : 'quietBlurred'), 'info');
  }

  /** Re-apply rooms, the map dot and the public location when the quiet state changes. */
  private applyQuietStateIfChanged(): void {
    if (!this.refreshQuietState() || !this.initialized) return;
    void this.applyNearbyPrivacyMode(loadConnectivitySettings()).catch((error) => {
      console.warn('Applying the quiet state failed (non-fatal):', error);
    });
  }

  private readonly placeLeaving = new PlaceLeaving({
    currentPlaceId: () => (this.currentChatroomId && isPlaceRoomId(this.currentChatroomId) ? this.currentChatroomId : null),
    atPlace: () => !this.appearsElsewhere(), // really there, not a visitor from afar
    here: () => this.currentLocation,
    place: (placeId) => this.uiManager.getCustomChatroomMeta(placeId),
    text: (key) => this.uiText(key),
    toNearby: (notice) => {
      this.uiManager.showNotification(notice, 'info');
      void this.resolveAutomaticNearbyRoom().then((roomId) => this.uiManager.emit('chatroomChanged', roomId));
    },
  });

  private startQuietWatch(): void {
    if (this.quietTimer) return;
    // At a start while quiet, say so once.
    if (!this.refreshQuietState() && this.quietState.active) this.sayQuietState();
    this.placeLeaving.start();
    this.quietTimer = setInterval(() => this.applyQuietStateIfChanged(), 60_000);
    onQuietSettingsChange(() => this.applyQuietStateIfChanged());
    // On the move (a car, a train) or arriving at a quiet place while the app stays open: re-read
    // GPS every 30 s, and at once when the app returns to the foreground (e.g. unlocked at home).
    this.stopGpsFollow = installGpsFollow(() => { void this.followGps(); });
  }

  /** Follow my GPS while the app is open: a move of 50 m or more updates me, my cell and the map. */
  private async followGps(): Promise<void> {
    if (this.quietGpsInFlight || !shouldFollowGps({
      resident: !usesSelfDefinedEncounterLocation(),
      // Only a real phone GPS; dev/test builds keep their injected test location.
      hasRealGps: deviceHasGps(undefined, false),
      visible: !isPageHidden(),
      pinned: this.locationPinned,
    })) return;
    this.quietGpsInFlight = true;
    try {
      const location = await readDeviceLocation();
      if (this.locationPinned) return;
      setCachedLocation(location);
      if (movedEnough(this.locationConfirmed ? this.currentLocation : undefined, location)) this.updateCurrentLocation(location);
    } catch (error) {
      console.warn('GPS follow failed (keeping the last fix):', error);
    } finally {
      this.quietGpsInFlight = false;
    }
  }

  /** My card's point: the travel point while traveling (same precision as home), else home. */
  private nearbyPublicPoint(): PublicLocation | null {
    const home = this.publicHomeLocation();
    const travel = this.travelModeActive ? this.travelNearbyPoint : undefined;
    if (!travel) return home;
    const precision = publicLocationPrecisionMeters(this.effectiveNearbyMode());
    return precision === null ? null : snapPublicLocation(travel, precision);
  }

  /** Default-on collection is ambient. Lazily restore it if storage was cleared or a session ended. */
  private ensureMatchCollectionSession(
    scopeIdInput?: string | null,
  ): ReturnType<typeof getActiveMatchCollectionSession> {
    if (!getMatchCollectionEnabled()) return null;
    const active = getActiveMatchCollectionSession();
    if (active) return active;
    const scopeId = String(scopeIdInput || this.chatroomService.getCurrentChatroomId() || '').trim();
    if (!scopeId) return null;
    const point = this.nearbyPublicPoint();
    return startMatchCollectionSession({
      label: this.getChatroomDisplayName(scopeId) || this.uiText('matchCollectionDefaultLabel'),
      scopeId,
      talkIds: this.uiManager.getBroadcastableTalkIds(),
      ...(point ? { point } : {}),
    });
  }

  /**
   * OPEN-81 G3: capture the outing's location when a send actually happens. Exact GPS and its raw
   * accuracy never enter the collection store; only the normal public grid cell is retained.
   */
  private async matchCollectionSendLocation(chatroomId: string): Promise<{
    source: 'gps' | 'traveler' | 'place' | 'unavailable';
    point?: PublicLocation;
  }> {
    if (isPlaceRoomId(chatroomId)) {
      const point = placePinPoint(this.uiManager.getCustomChatroomMeta(chatroomId)?.location);
      return point ? { source: 'place', point } : { source: 'unavailable' };
    }
    if (usesSelfDefinedEncounterLocation() || this.travelModeActive) {
      const point = this.nearbyPublicPoint();
      return point ? { source: 'traveler', point } : { source: 'unavailable' };
    }
    const point = await freshBroadcastPoint(this.locationConfirmed ? this.currentLocation : undefined,
      this.effectiveNearbyMode(), this.lastPublicHomeLocation);
    return point ? { source: 'gps', point } : { source: 'unavailable' };
  }

  private async createNearbyV3Runtime(identityKey: string): Promise<NearbyRuntimePort | null> {
    const user = this.currentUser;
    if (!user || user.id !== identityKey || isTechSupportUser(user)) return null;
    const countIdentity = await this.identityLinkService.nearbyCountIdentity().catch(() => null);
    if (this.currentUser !== user) return null;
    this.nearbyCountIdentity = countIdentity;
    const host = this.ensurePeerHost();
    if (!host) return null;
    const extensions = BUNDLED_PROTOCOL_MANIFEST_HISTORY.at(-1)?.body.extensions;
    const runtime = host.createNearby({
      storage: settingsStorageAsStorage,
      countIdentity: () => this.nearbyCountIdentity,
      pinnedAttestorKeys: () => nearbyV3AttestorKeysFromManifest(extensions ? { extensions } : null),
      position: () => this.nearbyPosition(),
      isPaused: isPageHidden,
    });
    return runtime;
  }

  /** My point and scope on my Nearby card, or null when I am in neither Nearby nor a Place. */
  private nearbyPosition(roomId = this.currentChatroomId): { point: PublicLocation; traveler: boolean; scope?: `place:${string}` } | null {
    // In a Place my card is scoped to it and sits at its public pin, so every member is "at"
    // the Place and the order is the hash order alone (§3.7 "Places in v3").
    if (roomId && isPlaceRoomId(roomId)) {
      const point = placePinPoint(this.uiManager.getCustomChatroomMeta(roomId)?.location) ?? this.nearbyPublicPoint();
      return point ? { point, traveler: this.appearsAsTraveler(), scope: `place:${roomId}` as const } : null;
    }
    if (!isNearbyRoomId(roomId)) return null;
    const point = this.nearbyPublicPoint();
    return point ? { point, traveler: this.appearsAsTraveler() } : null;
  }

  /** The Nearby list changed (a peer-host event): it is the roster of the current scope. */
  private applyNearbyRoster(members: NearbyV3RosterMember[], entryUserIds: string[]): void {
    const scopeId = this.currentChatroomId;
    if (!scopeId || !isPersonalListScope(scopeId)) return;
    this.recordNearbyRosterInGraph(members, entryUserIds);
    // Like a shared room's roster, the roster includes me.
    const me = this.currentUser;
    const roster = me ? [...members, { userId: me.id, stageName: me.stageName || me.id, isTraveler: this.appearsAsTraveler() }] : members;
    this.uiManager.setNearbyGroup(this.nearbyV3?.service.groupInfo() ?? null);
    this.chatroomService.pushPersonalRoster(roster, me?.id, scopeId);
    // "N near you" is my list without me (§3.7); a Place counts everyone in it, me included.
    const people = new Set(members.map((member) => member.userId)).size;
    this.applyChatroomMemberCount(scopeId, isPlaceRoomId(scopeId) ? people + 1 : people);
  }

  private async startNearbyV3(): Promise<void> {
    await this.nearbyRuntime.start();
  }

  /** Reissue immediately when linking or unlinking changes this device's count key. */
  private async refreshNearbyCountIdentity(): Promise<void> {
    const next = await this.identityLinkService.nearbyCountIdentity().catch(() => null);
    const previousKey = this.nearbyCountIdentity?.countKey ?? null;
    this.nearbyCountIdentity = next;
    if (previousKey !== (next?.countKey ?? null)) await this.nearbyRuntime.refresh();
  }

  private nearbyV3Config(extensions = BUNDLED_PROTOCOL_MANIFEST_HISTORY.at(-1)?.body.extensions) {
    return nearbyV3ConfigFromManifest({
      chatroomCapacity: this.activeExchangeRoomController?.getActiveRoom()?.chatroomCapacity
        ?? baselineRoomCheckpoint().chatroomCapacity,
      ...(extensions ? { extensions } : {}),
    });
  }

  /** Online dots refresh once a minute while the app is in front (and at once on start). */
  private startPresenceRefresh(): void {
    if (this.presenceRefreshTimer) return;
    void this.refreshConversationPresence();
    this.presenceRefreshTimer = setInterval(() => {
      if (!isPageHidden()) void this.refreshConversationPresence();
    }, PRESENCE_REFRESH_MS);
  }

  /** Room list: every Place with ≥ 1 person, refreshed every 20 s and on demand. */
  private startActiveRooms(): void {
    if (this.activeRoomsTimer) return;
    // Nobody reads the list while the app is hidden (screen off): ask every 2 min then (OPEN-124).
    this.activeRoomsTimer = setInterval(throttleWhileHidden(() => { void this.refreshActiveRooms(); }, 120_000), 20_000);
    // Coalesce bursts of roster changes.
    this.uiManager.on('activeRoomsRefresh', () => {
      if (this.activeRoomsRefreshTimer) clearTimeout(this.activeRoomsRefreshTimer);
      this.activeRoomsRefreshTimer = setTimeout(() => { void this.refreshActiveRooms(); }, 1_500);
    });
    this.uiManager.on('activeRoomsQueryChanged', (change: { showMore?: boolean } | undefined) => {
      this.activeRoomsLimit = change?.showMore ? this.activeRoomsLimit + ACTIVE_ROOMS_PAGE : ACTIVE_ROOMS_PAGE;
      void this.refreshActiveRooms();
    });
    void this.refreshActiveRooms();
  }

  private async refreshActiveRooms(): Promise<void> {
    if (!this.currentUser) return;
    // "M online" (§3.7): the hub's count of everyone heartbeating a Nearby card.
    const runtime = this.nearbyV3;
    void runtime?.hub.stats().then((stats) => {
      this.uiManager.setNearbyOnline(stats.online);
      // Someone joined, moved or left since my last heartbeat: refresh my own Nearby count too.
      if (typeof stats.countRevision === 'number' && stats.countRevision !== this.nearbyCountRevisionSeen) {
        this.nearbyCountRevisionSeen = stats.countRevision;
        void runtime.service.refreshCounts();
      }
    }).catch(() => undefined);
    const origin = this.nearbyPublicPoint();
    const sort = getRoomListSort();
    if (sort === 'recent-visit') void this.refreshPlaceVisitOrder();
    try {
      const view = await fetchActiveRooms(this.getBackendApiBase(), {
        ...(origin ? { origin: { latitude: origin.latitude, longitude: origin.longitude } } : {}),
        ...(this.currentChatroomId ? { currentRoomId: this.currentChatroomId } : {}),
        sort: sort === 'recent-visit' ? 'nearest' : sort,
        ...(sort === 'busiest' ? { maxDistanceMeters: NEARBY_DISTRICT_METERS } : {}),
        limit: this.activeRoomsLimit,
      });
      this.uiManager.setActiveRooms(view);
      // The Place catalogue loads at boot and after our own create. A Place someone else made
      // since then reaches us first in this list, while it has people; fetch the catalogue
      // then, so it stays under "Places near you" once it empties (J-PLACE-05).
      const unknownPlaces = placesMissingFromCatalogue(
        view.rooms.map((room) => room.roomId),
        new Set(this.uiManager.getCustomChatroomIds()),
        this.catalogueRefreshInFlightForPlaces,
      );
      if (unknownPlaces.length > 0 || placeCatalogueDue(this.placeCatalogueAt, Date.now(), CONFIG.PLACE_CATALOGUE_REFRESH_MS)) {
        unknownPlaces.forEach((roomId) => this.catalogueRefreshInFlightForPlaces.add(roomId));
        try {
          if (await this.refreshCustomChatroomsFromServer()) {
            if (getRoomListSort() === 'recent-visit') void this.refreshPlaceVisitOrder();
            const received = new Set(this.uiManager.getCustomChatroomIds());
            if (unknownPlaces.some((roomId) => received.has(roomId))) {
              this.subscribeToAllChatroomMemberCounts();
            }
          }
        } finally {
          unknownPlaces.forEach((roomId) => this.catalogueRefreshInFlightForPlaces.delete(roomId));
        }
      }
    } catch (error) {
      console.warn('Room list refresh failed (non-fatal):', error);
    }
  }

  private async refreshPlaceVisitOrder(): Promise<void> {
    const requester = this.coreRequest;
    const viewerId = this.currentUser?.id;
    if (!requester || !viewerId) return;
    const generation = ++this.placeVisitRead;
    const ids = this.uiManager.getCustomChatroomIds().filter(isPlaceRoomId);
    const visits: Record<string, number> = {};
    for (let offset = 0; offset < ids.length; offset += 50) {
      const page = await requester({ name: 'graph.placeVisitTimes', placeIds: ids.slice(offset, offset + 50) }).catch(() => null);
      if (!page || generation !== this.placeVisitRead || this.currentUser?.id !== viewerId || getRoomListSort() !== 'recent-visit') return;
      Object.assign(visits, page);
    }
    if (generation !== this.placeVisitRead || this.currentUser?.id !== viewerId) return;
    setPlaceVisitTimes(viewerId, visits);
    this.uiManager.refreshChatroomBrowseList();
  }

  /**
   * OPEN-108 (REQ-GRAPH-42): tell the device core where the device is, so the events I write carry
   * their blurred cell. A Traveler's events happen at the point they appear at; with location off
   * (Contacts only) or no real fix yet, the core is told there is none.
   */
  private reportLocationToCore(): void { this.whereaboutsTracking?.report(); }

  /**
   * The live Nearby/Place roster is mutable projection state. Each person it shows also leaves a
   * bounded immutable encounter event, so Person → location and cell → people can be rebuilt from
   * the graph even after that roster changes. The core performs the authoritative dedupe; this
   * throttle prevents every roster repaint from crossing the worker/native bridge.
   */
  private recordNearbyRosterInGraph(
    members: ReadonlyArray<{ userId: string }>,
    rankedUserIds: readonly string[] = members.map((member) => member.userId),
  ): void {
    const core = this.coreRequest;
    const me = this.currentUser?.id;
    if (!core || !me) return;
    const scopeId = this.currentChatroomId;
    if (!scopeId || !isPersonalListScope(scopeId)) return;
    const now = Date.now();
    const due = [...new Set(members.map((member) => String(member.userId || '').trim()))]
      .filter((peerId) => peerId && peerId !== me)
      .filter((peerId) => now - (this.graphEncounterRequestedAt.get(peerId) ?? -Infinity) >= NEARBY_REPEAT_WINDOW_MS);
    for (const peerId of due) this.graphEncounterRequestedAt.set(peerId, now);
    const locationReady = this.whereaboutsTracking.waitForWrite();
    this.graphPresenceWrites = this.graphPresenceWrites.then(async () => {
      await locationReady;
      const kind = isPlaceRoomId(scopeId) ? 'place'
        : this.appearsElsewhere() ? 'travel'
          : scopeId === NEARBY_V3_ROOM_ID ? 'home' : 'nearby';
      await core({
        name: 'graph.recordNearbyScope',
        scopeId,
        kind,
        members: [...new Set(rankedUserIds.map(String))]
          .filter((userId) => userId && userId !== me)
          .map((userId) => ({ userId, online: true })),
      });
      for (const peerId of due) {
        try {
          await core({ name: 'graph.recordEncounter', personUserId: peerId });
        } catch (error) {
          if (this.graphEncounterRequestedAt.get(peerId) === now) this.graphEncounterRequestedAt.delete(peerId);
          console.warn(`[graph] Nearby encounter for ${peerId.slice(0, 8)} was not recorded:`, error);
        }
      }
      await this.refreshGraphTabSnapshot();
    }).catch((error) => console.warn('[graph] Nearby scope projection was not recorded:', error));
  }

  /** Record the active Place independently from its mutable roster/list projection. */
  private recordActivePlaceVisitInGraph(): void {
    const core = this.coreRequest;
    const placeId = this.currentChatroomId;
    if (!core || !placeId || !isPlaceRoomId(placeId)) return;
    const now = Date.now();
    if (now - (this.graphPlaceVisitRequestedAt.get(placeId) ?? -Infinity) < NEARBY_REPEAT_WINDOW_MS) return;
    this.graphPlaceVisitRequestedAt.set(placeId, now);
    const locationReady = this.whereaboutsTracking.waitForWrite();
    const placeName = this.getChatroomDisplayName(placeId);
    this.graphPresenceWrites = this.graphPresenceWrites.then(async () => {
      await locationReady;
      try {
        await core({ name: 'graph.recordVisit', placeId, placeName });
        if (getRoomListSort() === 'recent-visit') void this.refreshPlaceVisitOrder();
      } catch (error) {
        if (this.graphPlaceVisitRequestedAt.get(placeId) === now) this.graphPlaceVisitRequestedAt.delete(placeId);
        console.warn(`[graph] Place visit for ${placeId} was not recorded:`, error);
      }
    });
  }

  private refreshNearbyPoint(): void {
    this.reportLocationToCore();
    this.recordActivePlaceVisitInGraph();
    if (!this.initialized) return; // boot ends with one refresh (startNearbyV3)
    void this.nearbyRuntime.refresh();
    void this.refreshActiveRooms(); // Place distances follow where I now appear
    const location = this.nearbyPublicPoint();
    const traveler = this.appearsAsTraveler();
    // Only the local map receives this fix. Presence, Talks and other people's dots stay snapped.
    const selfGpsPoint = location && !this.appearsElsewhere() && this.locationConfirmed && this.currentLocation
      ? { latitude: this.currentLocation.latitude, longitude: this.currentLocation.longitude }
      : undefined;
    const key = JSON.stringify({ location, traveler, selfGpsPoint });
    if (key === this.nearbyPointShownKey) return;
    this.nearbyPointShownKey = key;
    this.uiManager.setMapUserDotSource({
      ...(location ? { selfPoint: location } : {}),
      ...(selfGpsPoint ? { selfGpsPoint } : {}),
      selfTraveler: traveler,
      listPoints: () => this.nearbyV3?.service.entries().map((entry) => entry.card.point) ?? [],
      visitedPoints: () => this.visitedAreas.known(),
      isCandidate: (dot) => isNearbyAudienceCandidate(this.nearbyV3?.service.audienceInfo() ?? null, dot),
      load: (bounds) => this.loadNearbyMapDots(bounds),
    });
  }

  /**
   * The people on my list, then every other live Nearby identity the hub has in a
   * city-sized view (OPEN-86 E3); the map colours them green or yellow. Heat: the hub's count per
   * cell.
   */
  private async loadNearbyMapDots(bounds: MapBounds): Promise<{
    dots: MapPresenceDot[];
    density: Array<{ latitude: number; longitude: number; count: number }>;
    squares?: Array<PublicLocation & { count: number }>;
    visited?: PublicLocation[];
  }> {
    const runtime = this.nearbyV3;
    if (!runtime) return { dots: [], density: [] };
    // Everyone on my list, in view or not (map-user-layout.ts).
    const dots: MapPresenceDot[] = runtime.service.entries()
      .map((entry) => ({ ...entry.card.point, userId: entry.card.userId, traveler: entry.card.traveler }));
    const [stats, visited] = await Promise.all([runtime.hub.stats(bounds).catch(() => null), this.visitedAreas.get()]);
    dots.push(...(stats?.dots ?? []));
    return {
      dots, density: stats?.heat ?? [], ...(stats?.squares ? { squares: stats.squares } : {}),
      visited: areasWithoutPeople(visited, dots, this.currentUser?.id),
    };
  }

  /**
   * Subscribe to member count updates for all chatrooms in the UI list
   * This allows showing real-time headcount badges that update when users join/leave
   */
  /** A refused Place creation (docs/design/nearby-and-place-chatrooms.md §4.2), in words. */
  private showPlaceCreateRefusal(status: number, text: string): void {
    let body: {
      error?: string;
      code?: string;
      existingId?: string;
      existingName?: string;
      requiredFriendMarks?: number;
      maximumAllowedBlocks?: number;
      friendMarks?: number;
      blockCount?: number;
    } = {};
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      body = {};
    }
    const language = getUiLanguagePreference(uiLanguageFromProfile(this.currentUser?.languages));
    const name = String(body.existingName || '');
    if (status === 409 && body.code === 'PLACE_NAME_TAKEN' && body.existingId) {
      this.uiManager.showNotification(uiText(language, 'chatroomCreateNameTaken').replace('{name}', name), 'info');
      void this.refreshCustomChatroomsFromServer().then(() => this.uiManager.showChatroomDetail(body.existingId!));
      return;
    }
    if (status === 409 && body.code === 'PLACE_CREATOR_LIMIT') {
      this.uiManager.showNotification(uiText(language, 'chatroomCreateCreatorLimit').replace('{name}', name), 'error');
      return;
    }
    if (status === 409 && body.code === 'PLACE_CELL_FULL') {
      this.uiManager.showNotification(
        uiText(language, 'chatroomCreateCellFull').replace('{count}', String(MAX_LIVE_PLACES_PER_CELL)),
        'error',
      );
      return;
    }
    if (status === 403 && body.code === 'PLACE_REPUTATION_REQUIRED') {
      this.uiManager.showNotification(
        uiText(language, 'chatroomCreateNeedsCredit')
          .replace('{requiredFriends}', String(body.requiredFriendMarks ?? ROOM_CREATE_MIN_FRIEND_MARKS))
          .replace('{maximumBlocks}', String(body.maximumAllowedBlocks ?? ROOM_CREATE_MAX_BLOCKS_EXCLUSIVE - 1))
          .replace('{friends}', String(body.friendMarks ?? 0))
          .replace('{blocks}', String(body.blockCount ?? 0)),
        'error',
      );
      return;
    }
    this.uiManager.showNotification(this.uiManager.formatChatroomCreateFailed(body.error || undefined), 'error');
  }

  private async refreshCustomChatroomsFromServer(): Promise<boolean> {
    this.placeCatalogueAt = Date.now(); // a failed fetch also waits for the next interval
    try {
      const base = this.getBackendApiBase();
      const creatorPub = this.gunService.getStoredPair()?.pub; // keeps our own expired Place listed for us
      // Under a busy hub this endpoint checks creator credit for every Place before replying.
      // The generic 5 s UI timeout repeatedly aborted discovery in the 20-person journey.
      const res = await fetchWithTimeout(
        `${base}/api/chatrooms${creatorPub ? `?creatorPub=${encodeURIComponent(creatorPub)}` : ''}`,
        {},
        30_000,
      );
      if (!res.ok) return false;
      const rows = (await res.json()) as Array<{
        id: string;
        name: string;
        type: string;
        description?: string;
        createdBy?: string;
        createdAt?: string;
        businessInfo?: { headline?: string };
        location?: { latitude: number; longitude: number };
      }>;
      if (!Array.isArray(rows)) return false;
      this.uiManager.setCustomChatroomsFromServer(rows);
      return true;
    } catch (e) {
      console.warn('refreshCustomChatroomsFromServer failed:', e);
      return false;
    }
  }

  private subscribeToAllChatroomMemberCounts(): void {
    // Subscribe only to the active scope and visible Places. The retired Global/tree catalog must
    // not create background Gun listeners or discovery traffic.
    const chatroomIds: string[] = [];
    const currentChatroomId = this.chatroomService.getCurrentChatroomId();
    if (currentChatroomId && !chatroomIds.includes(currentChatroomId)) chatroomIds.push(currentChatroomId);
    if (currentChatroomId) {
      console.log(`📍 Including current chatroom path in live counts: ${currentChatroomId}`);
    }

    for (const id of this.uiManager.getCustomChatroomIds()) {
      if (id && !chatroomIds.includes(id)) {
        chatroomIds.push(id);
      }
    }

    console.log('📊 Subscribing to member counts for all chatrooms...');
    console.log(`   Total chatrooms: ${chatroomIds.length}`);

    chatroomIds.forEach((chatroomId) => {
      if (!chatroomId || this.subscribedMemberCountRoomIds.has(chatroomId)) return;
      this.subscribedMemberCountRoomIds.add(chatroomId);
      this.chatroomService.subscribeToMemberCount(chatroomId, (count) => {
        console.log(`  - ${chatroomId}: ${count} members`);
        this.applyChatroomMemberCount(chatroomId, count);
      });
      this.chatroomService.subscribeToVisitCounts(chatroomId, (counts) => {
        this.uiManager.setChatroomVisitCounts(chatroomId, counts);
      });
    });

    console.log('✅ Subscribed to all chatroom member counts');
  }

  private async initializeUser(): Promise<void> {
    if (isDevStageZero()) {
      // Preserve the TechSupport root id (K3: only the dev:multi ?devRole=techsupport driver
      // window sets it now — plain stage-zero/empty boots as an ordinary user) so that window
      // stays logged in as root. Ordinary dev windows have no stored id here and get a fresh
      // identity as before.
      if (localStorage.getItem('iinpublic_user_id') !== TECHSUPPORT_ROOT_USER_ID) {
        localStorage.removeItem('iinpublic_user_id');
        localStorage.removeItem(KEY_CUSTODY_STORAGE);
        localStorage.removeItem(KEY_CUSTODY_DEVICE_SECRET_STORAGE);
        localStorage.removeItem('gun/');
        if ((this.gunService.isBridgeReady() || this.gunService.isNativeNode())) {
          void this.gunService.putDeviceLocal(IinPublicApp.DEVICE_LOCAL_USER_ID_PATH, null).catch(() => {});
          void this.gunService.putDeviceLocal(DEVICE_LOCAL_CACHED_USER_PATH, null).catch(() => {});
        }
      }
    }
    // Check for existing user in local storage. A missing value here does not necessarily mean
    // "no identity was ever created on this device" — see the recovery check below.
    let existingUserId = localStorage.getItem('iinpublic_user_id');
    if (!existingUserId) {
      // localStorage being empty does not necessarily mean "no identity was ever created on this
      // device" — a real process SIGKILL can lose a localStorage write that returned successfully
      // moments earlier (see persistUserId's doc comment), and empirically which specific
      // localStorage keys survive a given hard kill is not consistent from crash to crash (a
      // SEA-identity custody record surviving is not a reliable enough signal to gate on).
      // Checking the IndexedDB-backed mirror unconditionally is the only robust option — a
      // genuinely new device's read comes back empty near-instantly (a local-only Gun `.once()`
      // never waits on a network peer), so this adds no meaningful latency to normal cold boot.
      if ((this.gunService.isBridgeReady() || this.gunService.isNativeNode())) {
        try {
          const recovered = await this.gunService.getDeviceLocal(IinPublicApp.DEVICE_LOCAL_USER_ID_PATH);
          const recoveredId = recovered && typeof recovered === 'object' ? recovered.id : undefined;
          if (typeof recoveredId === 'string' && recoveredId) {
            existingUserId = recoveredId;
            localStorage.setItem('iinpublic_user_id', existingUserId);
            console.log('👤 Recovered user id from IndexedDB-backed mirror after apparent localStorage loss:', existingUserId);
          }
        } catch {
          // Best-effort recovery only — fall through to the normal existingUserId handling below.
        }
      }
    }
    let isNewUser = false;
    let fromSavedCopy = false;
    const myPair = this.gunService.getStoredPair();
    if (existingUserId && myPair && userIdProvesKeys(existingUserId, myPair) === false) {
      // The keys this ID was made from are gone from this device, and nobody else can be that person.
      console.warn('[keys] the saved user ID does not belong to the keys on this device: starting as a new person');
      existingUserId = null;
    }

    if (existingUserId) {
      const cached = await this.startupSession.readNewestCachedUser(existingUserId);
      if (cached) {
        // Instant path: render from the last-known copy of this identity's own record — no
        // network wait at all. A decentralized app has no excuse to be slower to open than a
        // centralized one just because the network is slow; the network's job is to keep this
        // local copy fresh, not to gate the door. Refresh happens in the background below and
        // arrives like email — asynchronously, whenever it lands — never blocking this boot.
        this.currentUser = myPair ? { ...cached, pub: myPair.pub, epub: myPair.epub } : cached;
        console.log('👤 Existing user loaded from local cache (instant):', this.currentUser.stageName);
        fromSavedCopy = true;
      } else {
        try {
          this.currentUser = withUsableStageName(await this.userService.getUser(existingUserId));
          const pair = this.gunService.getStoredPair();
          if (pair && !this.currentUser.pub) {
            const merged: User = { ...this.currentUser, pub: pair.pub, epub: pair.epub };
            await this.userService.publishIdentityKeys(this.currentUser.id, pair);
            this.currentUser = merged;
          }
          console.log('👤 Existing user loaded:', this.currentUser.stageName);
        } catch (error) {
          console.log('🆕 Existing user not found, creating new user');
          this.currentUser = await this.createNewUser({
            rootTechSupport: existingUserId === TECHSUPPORT_ROOT_USER_ID,
          });
          isNewUser = true;
        }
      }
    } else {
      // The built-in TechSupport Contact is verified from compiled trust anchors. Browsers
      // never mint the root identity or create a room presence for it.
      this.currentUser = await this.createNewUser();
      isNewUser = true;
    }

    // Store whether this is a new user for welcome banner
    (this as any).isNewUser = isNewUser;

    // Hand identity to the UI as soon as it's known — do not make it wait for the slower
    // location-publish/relay-sync calls below, or for the rest of the boot chain
    // (restoreReceivedTalkHistory, initializeChatrooms) that still has to run before
    // showMainInterface fires. A tab clicked immediately on cold launch (e.g. Settings) can
    // then paint from this identity right away instead of sitting blank for the full boot.
    this.uiManager.adoptSessionUser(this.currentUser);
    this.writeCachedUser(this.currentUser);
    if (fromSavedCopy) this.refreshSavedUser(this.currentUser);
    this.conversationService.setLocalUser(this.currentUser.id, this.currentUser.stageName);
    this.userService.resumeHubBlocks();

    // Phase E: re-initialize ledger now that currentUser is known (userId was not available earlier)
    this.initLedger();

    // Update user location and sync the public record to the relay — both fire-and-forget.
    // Neither result changes what's already on screen: the in-memory location is already used
    // for room selection, and the local Gun graph already has this user's public record from
    // createUser/getUser above. Waiting here just to observe a relay ack (which a relay-only
    // production hub may never send at all — see WebGunService.put's doc comment) used to make
    // every boot pay for a network round trip it didn't actually need to open the app.
    if (this.currentLocation && this.locationConfirmed) {
      this.refreshQuietState(); // else someone hidden or blurred was published at their normal square at every start
      void this.userService.updateUserLocation(this.currentUser.id, this.publicHomeLocation()).catch((error) => {
        console.warn('Boot-time location publication skipped (non-fatal):', error);
      });
    }
    const pair = this.gunService.getStoredPair();
    void this.userService.syncPublicUserForRelay({
      ...this.currentUser,
      ...(pair?.pub ? { pub: pair.pub } : {}),
      ...(pair?.epub ? { epub: pair.epub } : {}),
    }).catch((error) => {
      console.warn('Boot-time relay sync skipped (non-fatal):', error);
    });
  }

  /** The app started from the saved copy of me: reads my full record meanwhile. */
  private refreshSavedUser(saved: User): void {
    const asked = userFields(saved);
    void this.userService.getUser(saved.id).then(async (freshRecord) => {
      const pair = this.gunService.getStoredPair();
      // Merge onto the saved copy: a partial refresh (fields missing) must not erase them.
      let fresh = mergeUserRecord(saved, freshRecord);
      if (pair && !fresh.pub) {
        fresh = { ...fresh, pub: pair.pub, epub: pair.epub };
        await this.userService.publishIdentityKeys(fresh.id, pair).catch(() => {});
      }
      if (this.currentUser?.id !== saved.id) return;
      const merged = withChangesSince(asked, this.currentUser, fresh);
      this.currentUser = merged;
      this.writeCachedUser(merged);
      this.uiManager.adoptSessionUser(merged);
    }).catch((error) => {
      console.warn('Background user refresh failed (non-fatal, using cached identity):', error);
    });
  }

  private writeCachedUser(user: User): void {
    this.startupSession.writeCachedUser(user);
  }

  /** Gun path for the IndexedDB-backed durable mirror of `iinpublic_user_id` — see persistUserId. */
  private static readonly DEVICE_LOCAL_USER_ID_PATH = 'device-local/current-user-id';

  /**
   * A genuine hard process kill (SIGKILL — no graceful shutdown, no chance to flush) can lose a
   * `localStorage.setItem()` that returned successfully moments earlier: Chromium's localStorage
   * backend doesn't necessarily commit every write to disk immediately, and a kill before its own
   * internal flush cycle fires loses that write permanently, regardless of how long anything waits
   * afterward. Confirmed via e2e (37-hard-crash-recovery): after a real SIGKILL + relaunch from the
   * same on-disk profile, `iinpublic_user_id` came back empty and the app created a brand-new
   * identity instead of recovering the real one.
   *
   * Mirrors the id into the worker's IndexedDB-backed Gun instance (getBridge()) too — already the
   * durable persistence layer for the Gun graph itself (see prepareDirectGunBrowserStorage's doc
   * comment), so this piggybacks on infrastructure with stronger commit guarantees than plain
   * localStorage, instead of introducing a new storage mechanism. Best-effort and fire-and-forget:
   * a failed mirror write never blocks or fails user creation, since the localStorage copy remains
   * the fast path for every normal (non-crash) boot.
   */
  private persistUserId(id: string): void {
    localStorage.setItem('iinpublic_user_id', id);
    if ((this.gunService.isBridgeReady() || this.gunService.isNativeNode())) {
      void this.gunService.putDeviceLocal(IinPublicApp.DEVICE_LOCAL_USER_ID_PATH, { id }).catch(() => {});
    }
  }

  private async createNewUser(options: { rootTechSupport?: boolean } = {}): Promise<User> {
    // Show user creation UI
    const userData = await this.uiManager.showUserCreationDialog();

    const square = this.publicHomeLocation();
    const blurredLocation = { region: square ? publicLocationRegion(square) : '', chatrooms: [] };
    const pair = this.gunService.getStoredPair();

    if (options.rootTechSupport) {
      const rootUser: Partial<User> = {
        headshot: userData.headshot,
        location: blurredLocation,
        languages: userData.languages || ['en'],
        interests: userData.interests || [],
        profile: userData.profile || [],
        ...(pair?.pub ? { pub: pair.pub } : {}),
        ...(pair?.epub ? { epub: pair.epub } : {}),
      };
      const user = await this.userService.createTechSupportRoot(rootUser);
      this.persistUserId(user.id);
      console.log('✨ TechSupport root user created:', user.stageName);
      return user;
    }

    const newUser: Partial<User> = {
      // stageName will be auto-generated in userService.createUser()
      headshot: userData.headshot,
      location: blurredLocation,
      languages: userData.languages || ['en'],
      interests: userData.interests || [],
      profile: [],
      ...(pair?.pub ? { pub: pair.pub } : {}),
      ...(pair?.epub ? { epub: pair.epub } : {}),
    };

    const user = await this.userService.createUser(newUser);
    this.persistUserId(user.id);

    console.log('✨ New user created:', user.stageName);
    return user;
  }

  private async initializeChatrooms(): Promise<void> {
    if (!this.currentUser || !this.currentLocation) return;
    // Before the first room: a hidden person joined Nearby at every start and was announced to people there (BUG-19).
    this.refreshQuietState();

    // Get last chatroom from localStorage (for re-entry logic)
    const lastChatroomId = settingsStorage.getItem('iinpublic_last_chatroom') || undefined;
    this.loadTravelModeStateFromStorage();

    // Find optimal chatroom using hierarchical assignment
    let chatroomId = await this.chatroomService.findOptimalChatroomHierarchical(
      this.currentLocation,
      this.currentUser.id,
      lastChatroomId,
      this.locationConfirmed,
      this.effectiveNearbyMode(),
    );
    if (isTechSupportUser(this.currentUser)) chatroomId = CONTACTS_ONLY_SCOPE_ID;

    this.currentChatroomId = chatroomId; // Track current chatroom

    console.log('🎯 Assigned to chatroom:', chatroomId);
    console.log('📍 Based on location:', this.currentLocation);

    // Join the assigned chatroom. Awaited: unlike
    // the other boot-time network calls below (location publish, chatbot-memory restore, talk
    // history — pure back-fill this client never blocks on), other peers' room rosters depend on
    // this write actually reaching the shared graph before their own UIs can show this user.
    // Briefly made fire-and-forget for boot speed, but that let the join silently race (or lose
    // to) the multi-second Gun ack/propagation delay that's common under real network conditions
    // with no visible failure — reproduced via a 3-browser chatroom-roster e2e test where the
    // write never landed within a 15s window. joinChatroom's own local Gun put still lands
    // synchronously on this user's own client the instant it's called, so this await's cost is
    // only the network's ack/retry/propagation-delay budget, not a duplicate of the write itself.
    try {
      await this.chatroomService.joinChatroom(
        chatroomId,
        this.currentUser.id,
        this.currentUser.stageName,
      );
    } catch (error) {
      if (isPlaceRoomId(chatroomId)) {
        const rejectedPlace = chatroomId;
        chatroomId = await this.resolveAutomaticNearbyRoom();
        this.currentChatroomId = chatroomId;
        this.travelModeActive = false;
        this.travelChatroomId = undefined;
        this.travelHomeChatroomId = chatroomId;
        this.persistTravelModeStateToStorage();
        await this.chatroomService.joinChatroom(
          chatroomId,
          this.currentUser.id,
          this.currentUser.stageName,
        );
        const language = getUiLanguagePreference(uiLanguageFromProfile(this.currentUser.languages));
        this.uiManager.showNotification(uiText(language, 'chatroomPlaceStartupUnavailable'), 'warning');
        console.warn(`Saved Place ${rejectedPlace} could not be entered; opened ${chatroomId}:`, error);
      } else {
        console.warn('Chatroom join encountered an error (non-fatal):', error);
      }
    }

    // Store current chatroom in localStorage for next time
    settingsStorage.setItem('iinpublic_last_chatroom', chatroomId);

    console.log('🏠 Joined chatroom:', chatroomId);

    // Subscribe to chatroom members and update UI. `joinChatroom` above is an awaited Gun write
    // (with retries) that can take a while — if the user has already navigated to a different
    // room in the meantime (e.g. a fast subsequent click during this boot-time assignment), this
    // callback's closure-captured `chatroomId` is stale. Without this guard it would win the
    // single-slot `subscribeToMembers` race against the newer room's subscription and silently
    // re-scope the live mesh session (and any broadcast issued from it) back to the boot-time
    // room, even though the UI/currentChatroomId correctly show the room the user navigated to.
    if (this.currentChatroomId !== chatroomId) {
      console.log(`⏭️  Skipping stale boot-time chatroom subscription for ${chatroomId}; user is now in ${this.currentChatroomId}`);
    } else {
      this.chatroomService.subscribeToMembers(chatroomId, (members) => {
        if (this.currentChatroomId !== chatroomId) return;
        this.harvestRosterEpubs(members);
        this.observeNearbyRoomRoster(chatroomId, members);
        console.log('👥 Chatroom members updated:', members);
        this.uiManager.updateChatroomMembers(members, this.currentUser!.id);
        this.syncPeerMeshRoom(chatroomId, members);

        // Update status bar with current chatroom info (real-time)
        const chatroomName = this.getChatroomDisplayName(chatroomId);
        this.uiManager.updateStatusBar(
          this.currentUser!.stageName,
          chatroomName,
          this.countRoomMembers(members),
          this.uiManager.getTotalMatches(),
        );
      });
    }

    // Contacts-only has no public room graph.
    this.subscribeToMessages(chatroomId);

    // Subscribe to chatroom talks

    // Subscribe to user's conversations (for matches)
    this.subscribeToUserConversations();
    // OPEN-87: keep the Contacts list within its cap from the start.
    this.scheduleContactsPrune();
    
    // Subscribe to backend-driven incoming talk clusters
    this.subscribeToIncomingTalks();

    // Update chatroom info
    this.uiManager.updateChatroomInfo({ id: chatroomId, name: chatroomId });

    // If travel mode is active, switch once to the selected travel chatroom (single-room presence).
    if (this.travelModeActive && this.travelChatroomId && this.travelChatroomId !== chatroomId) {
      this.travelHomeChatroomId = chatroomId;
      this.persistTravelModeStateToStorage();
      this.uiManager.setTravelModeState({
        active: true,
        ...(this.travelHomeChatroomId ? { homeChatroomId: this.travelHomeChatroomId } : {}),
      });
      this.refreshNearbyPoint();
      await this.chatroomService.switchChatroom(this.currentUser.id, this.travelChatroomId, this.currentUser.stageName);
      this.currentChatroomId = this.travelChatroomId;
      settingsStorage.setItem('iinpublic_last_chatroom', this.currentChatroomId);
      this.subscribeToMessages(this.currentChatroomId);
      this.uiManager.setCurrentChatroomId(this.currentChatroomId);
      this.chatroomService.subscribeToMembers(this.currentChatroomId, (members) => {
        this.harvestRosterEpubs(members);
        if (this.currentChatroomId) this.observeNearbyRoomRoster(this.currentChatroomId, members);
        this.uiManager.updateChatroomMembers(members, this.currentUser!.id);
        this.syncPeerMeshRoom(this.currentChatroomId!, members);
        const chatroomName = this.getChatroomDisplayName(this.currentChatroomId!);
        this.uiManager.updateStatusBar(
          this.currentUser!.stageName,
          chatroomName,
          this.countRoomMembers(members),
          this.uiManager.getTotalMatches(),
        );
      });
    } else {
      this.uiManager.setTravelModeState({
        active: this.travelModeActive,
        ...(this.travelHomeChatroomId ? { homeChatroomId: this.travelHomeChatroomId } : {}),
      });
      this.refreshNearbyPoint();
    }

    void this.techSupportRuntime.ensureBootstrap().catch((error) => {
      console.warn('Support bootstrap failed:', error);
    });
    this.subscribeToTechSupportRecoveryAnchor();
    this.subscribeToTechSupportDelegateGrants();
    this.startTechSupportDelegateRelayPolling();
    this.subscribeToSupportInboxIfTechSupport();
    if (this.currentUser?.id === TECHSUPPORT_ROOT_USER_ID) {
      this.refreshDelegateAdminPanel();
    } else {
      void this.checkOwnDelegateEligibility();
    }
    await this.activateRoomExchange(this.currentChatroomId || chatroomId);
    this.initDirectTalkDeliverySubscriptions();
    // Step 6: drain mailbox on app boot + retry any failed mailbox POSTs.
    void this.drainMailbox().catch(() => {});
    this.startMailboxPolling(); void this.conversationService.resendOutbox().catch((e) => console.warn('[dm-outbox] resend failed:', e)); // core/dm-outbox.ts
    this.resumeDeviceSyncForLinkedPeers(); this.startDeviceSyncLoop();
  }

  /** K7-adjacent WP5 wiring: resumes watching every already-linked peer for a mutual device-sync
   * handshake (this device's own half may have been published in an earlier session, or the peer
   * may approve later while this device stays online) — see WebDeviceSyncService.watchPeerForSync. */
  private resumeDeviceSyncForLinkedPeers(): void {
    for (const row of readLinkedDeviceRecords(true)) {
      if (row.state === 'linked') this.deviceSyncService.watchPeerForSync(row.pub);
    }
  }

  private startDeviceSyncLoop(): void {
    if (this.deviceSyncTimer) return;
    this.deviceSyncTimer = setInterval(() => {
      void this.deviceSyncService.tick().catch(() => {});
    }, 5_000);
  }

  /**
   * P0: apply the same intake gates as POST /received (filters, age, block list). Also the
   * shared block gate for IPFS attachment transfer (send: autoShareMatchedTalkAttachments,
   * shareConversationMedia handler; receive: maybeFetchSharedAttachmentBytes,
   * ingestAttachmentShareFromMailbox) — call this directly from a new call site rather than
   * re-deriving block status, same as the talk-delivery path already does.
   */
  private async resolveBlockStatusEitherWay(peerId: string): Promise<boolean> {
    const me = this.currentUser;
    if (!me?.id || !peerId) return false;
    if ((me.blockedUserIds ?? []).includes(peerId)) return true;
    return this.blockStatusCache.isBlocked(peerId);
  }

  /** The hub's answer, or null when it could not be reached (not remembered). */
  private async fetchBlockStatusEitherWay(peerId: string): Promise<boolean | null> {
    const me = this.currentUser;
    if (!me?.id) return null;
    try {
      const base = this.getBackendApiBase();
      const res = await fetchWithTimeout(
        `${base}/api/users/${encodeURIComponent(me.id)}/block-status/${encodeURIComponent(peerId)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) return null;
      const status = (await res.json()) as { eitherBlocked?: boolean };
      return !!status.eitherBlocked;
    } catch {
      return null;
    }
  }

  private ownCreditReadAt = 0;

  private async resolveAgeVerifiedForIntake(): Promise<boolean> {
    if (this.currentUser?.reputation?.ageVerified) return true;
    if (!this.currentUser?.id) return false;
    // Only the hub knows (a phone's own copy has no votes); many Talks at once ask it once.
    if (Date.now() - this.ownCreditReadAt < 5_000) return false;
    this.ownCreditReadAt = Date.now();
    const { credit } = await readCredit(this.getBackendApiBase(), this.currentUser.id, this.currentUser.id);
    if (!credit?.ageVerified) return false;
    this.currentUser.reputation = { ...this.currentUser.reputation, ageVerified: true };
    this.writeCachedUser(this.currentUser);
    return true;
  }

  private async shouldAcceptIncomingTalkAsync(offer: {
    senderId: string;
    talkData: Record<string, unknown>;
    deliveryChatroomId?: string;
    directPeerSend?: boolean;
  }): Promise<boolean> {
    const me = this.currentUser;
    if (!me?.id) return false;
    // The rule is the core's (src/core/talk-intake.ts); this supplies the context and the lookups.
    const decision = await decideIncomingTalk(offer, {
      myId: me.id,
      filters: getTalkIntakeFilters(),
      knownPeople: me.knownPeople,
      travelerIds: this.roomTravelerIds,
      ...(this.currentChatroomId ? { currentChatroomId: this.currentChatroomId } : {}),
      ...(this.locationConfirmed && this.currentLocation ? { location: this.currentLocation } : {}),
      now: Date.now(),
    }, {
      isBlockedEitherWay: (peerId) => this.resolveBlockStatusEitherWay(peerId),
      ageVerified: () => this.resolveAgeVerifiedForIntake(),
      isRoomMember: async (roomId, peerId) => {
        // Gun's member map lags; the server's list is asked first.
        const serverIds = await this.chatroomService.fetchMemberIdsFromServer(roomId);
        if (serverIds.includes(peerId)) return true;
        return (await this.chatroomService.getActiveMembers(roomId)).includes(peerId);
      },
    });
    if (!decision.accept) noteIntakeRejection({ senderId: offer.senderId, talkId: String(offer.talkData?.id ?? ''), reason: decision.reason, deliveryRoom: offer.deliveryChatroomId ?? null, myRoom: this.currentChatroomId ?? null });
    return decision.accept;
  }

  private isTalkExpiredForDelivery(talkData: unknown): boolean {
    const expiresAt = talkExpiresAtMs(talkData);
    return Number.isFinite(expiresAt) && Date.now() > expiresAt;
  }

  public async warmMeshConnectionToPeer(peerId: string, peerName = 'Unknown'): Promise<boolean> {
    const me = this.currentUser;
    const mesh = this.ensurePeerMeshService();
    if (!me?.id || !peerId || !mesh) return false;
    const chatroomId = this.chatroomService.getCurrentChatroomId?.() || this.currentChatroomId || CONTACTS_ONLY_SCOPE_ID;
    // Nearby: the mesh runs on my list; open just this link instead of replacing the roster.
    if (isPersonalListScope(chatroomId)) return mesh.openPersonalLink(peerId);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const activeIds = await this.chatroomService.getActiveMembers(chatroomId);
        const members = Array.from(new Set([...activeIds, me.id, peerId]))
          .filter(Boolean)
          .map((userId) => ({
            userId,
            stageName: userId === me.id ? me.stageName : userId === peerId ? peerName : userId,
          }));
        await mesh.joinRoom(chatroomId, members);
        if (await mesh.waitForConnectedNeighbor(peerId, 5_000)) return true;
      } catch (error) {
        console.warn('Mesh peer warm-up failed:', error);
      }
      await new Promise((resolve) => setTimeout(resolve, 300 + attempt * 250));
    }
    return false;
  }

  /**
   * Directed peer send (Send My Talks) over the mesh-talk transport.
   *
   * docs/TODO.md §W Gap 2 — this used to call `mesh.broadcastTalk` directly, bypassing
   * `deliverTalkToReceiversOverMesh` (and therefore the ledger) entirely: the only thing
   * stopping a resend was the peer-detail view's own separate `localTalkExchanges` check,
   * inconsistent with every other send path. Now routes through the same chokepoint room
   * broadcast and contact-group broadcast already use, so a talk already sent to this peer via
   * *any* path (room, group, or a prior direct send) is suppressed here too, and this send
   * writes the same `sent` ledger entry theirs do.
   */
  public async sendDirectTalkToPeer(
    talkId: string,
    talkData: Talk | Record<string, unknown>,
    peerId: string,
    peerName: string,
  ): Promise<void> {
    const me = this.currentUser;
    if (!me?.id) throw new Error('Not signed in');
    const talk = talkData as Talk;
    if (this.isTalkExpiredForDelivery(talk)) {
      throw new Error('Talk expired');
    }
    const ready = await this.warmMeshConnectionToPeer(peerId, peerName);
    if (!ready) {
      console.warn('Directed mesh send proceeding before peer link reported ready');
    }
    const ok = await this.durableDelivery.talks.deliver({
      talkId, talk, receivers: [{ userId: peerId, stageName: peerName }],
    });
    if (!ok) throw new Error('Mesh talk delivery is not available');
  }

  /** Subscribe to the receiver-owned local incoming-talk index used by mesh delivery. */
  private initDirectTalkDeliverySubscriptions(): void {
    if (!this.currentUser?.id) return;
    void this.refreshIncomingTalkClustersFromLocalGun();
  }

  /** P2P-I / P2P-O: register live presence and probe local node bridge (stack only). */
  private async initP2PPresenceAndBridge(): Promise<void> {
    if (!this.currentUser?.id || isTechSupportUser(this.currentUser)) return;
    const pair = this.gunService.getStoredPair();
    if (!pair?.pub || !pair.priv) return;
    const base = this.getBackendApiBase();
    try {
      const heartbeatMs = process.env.DISABLE_HMR === 'true' ? 300_000 : 30_000;
      this.presenceClient = new P2PPresenceClient({ apiBase: base, heartbeatMs });
      await this.presenceClient.startHeartbeat({
        userId: this.currentUser.id,
        pub: String(pair.pub),
        pair,
        getRoomScope: () => this.activeExchangeRoomController?.getScope() ?? null,
        getRoomEnteredAt: () => this.activeExchangeRoomController?.getActiveRoom()?.enteredAt ?? null,
        isDiscoveryAllowed: () => this.hubDiscoveryAllowedNow(),
        ...(pair.epub ? { epub: String(pair.epub) } : {}),
      });
      // The nearby lookup and per-peer acks are background work: room entry (and boot, which
      // awaits it) must not wait one hub round trip per peer (gui-responsiveness-audit.md F1).
      const presenceClient = this.presenceClient;
      const userId = this.currentUser.id;
      void (async () => {
        const peers = !this.hubDiscoveryAllowedNow() ? [] : await presenceClient.fetchNearby(
          userId,
          20,
          this.activeExchangeRoomController?.getScope() ?? undefined,
        );
        // K1 item 3: TechSupport's online/away indicator is real peer presence, not a fake heartbeat —
        // this reuses the same registry an eventual TechSupport client (K3) would heartbeat into by
        // running the ordinary client in TechSupport mode, same as any other peer.
        this.uiManager.setTechSupportOnlineStatus(peers.some((peer) => peer.userId === TECHSUPPORT_ROOT_USER_ID));
        for (const peer of peers) {
          if (peer.epub) this.gunService.peerKeys.learn(peer.userId, peer, 'hint');
          try {
            await presenceClient.acknowledgePeer({
              fromUserId: userId,
              fromPub: String(pair.pub),
              toUserId: peer.userId,
              toPub: peer.pub,
              pair,
            });
          } catch {
            /* best-effort peer ack */
          }
        }
      })().catch((err) => console.warn('P2P presence lookup failed (non-fatal):', err));
    } catch (err) {
      console.warn('P2P presence init failed (non-fatal):', err);
    }
    if (this.p2pRuntimeFlags.p2pNodeEnabled) {
      this.localNodeBridge = new P2PLocalNodeBridgeClient(true);
      void this.localNodeBridge.probe(base);
    }
    this.initWifiDirectLink(String(pair.pub));
    this.showLocalSearch();
  }

  private async stopRoomExchangeRuntime(_room?: ActiveExchangeRoom): Promise<void> {
    this.presenceClient?.stopHeartbeat();
    this.presenceClient = null;
    // On the way to another room, live links are kept for the people who go there too (BUG-2).
    this.peerMeshService?.leaveRoom({ switching: this.activeExchangeRoomController?.getSnapshot().transition?.phase === 'stopping-old' });
    void this.peerHost?.syncSettings?.();
  }

  private async ensureProtocolManifestController(): Promise<ProtocolManifestController> {
    if (this.protocolManifestController) return this.protocolManifestController;
    const controller = await ProtocolManifestController.create({
      anchor: PRODUCTION_PROTOCOL_MANIFEST_ANCHOR,
      runtimePolicy: PRODUCTION_PROTOCOL_MANIFEST_RUNTIME,
      storage: localStorage,
      bundledManifests: BUNDLED_PROTOCOL_MANIFEST_HISTORY,
    });
    this.protocolManifestController = controller;
    this.peerHost?.setProtocolManifestController(controller);
    this.scheduleProtocolActivation();
    return controller;
  }

  private currentRoomProtocolCheckpoint(): RoomProtocolCheckpoint {
    return this.protocolManifestController
      ? manifestRoomCheckpoint(this.protocolManifestController)
      : baselineRoomCheckpoint();
  }

  private scheduleProtocolActivation(): void {
    if (this.protocolActivationTimer) clearTimeout(this.protocolActivationTimer);
    this.protocolActivationTimer = null;
    const activation = this.protocolManifestController?.nextActivationAt();
    if (!activation) return;
    const delay = Math.max(0, Math.min(activation.getTime() - Date.now() + 25, 2_147_000_000));
    this.protocolActivationTimer = setTimeout(() => {
      this.protocolActivationTimer = null;
      void this.syncActiveRoomProtocolCheckpoint();
    }, delay);
  }

  private async syncActiveRoomProtocolCheckpoint(): Promise<void> {
    const controller = this.protocolManifestController;
    const activeController = this.activeExchangeRoomController;
    const active = activeController?.getActiveRoom();
    if (!controller || !activeController || !active) return;
    try {
      await activeController.transitionTo({
        roomId: active.roomId,
        neighborLimit: active.neighborLimit,
        ...manifestRoomCheckpoint(controller),
      });
      this.scheduleProtocolActivation();
    } catch (error) {
      await activeController.pause().catch(() => undefined);
      this.uiManager.showNotification(
        `Exchange paused: ${error instanceof Error ? error.message : String(error)}. Update IinPublic to reconnect.`,
        'warning',
      );
    }
  }

  private async activateRoomExchange(roomId: string): Promise<void> {
    if (!roomId || isLocalOnlyRoomScope(roomId) || !this.currentUser || isTechSupportUser(this.currentUser)) return;
    let checkpoint: RoomProtocolCheckpoint;
    try {
      const manifestController = await this.ensureProtocolManifestController();
      checkpoint = manifestRoomCheckpoint(manifestController);
    } catch (error) {
      await this.activeExchangeRoomController?.pause().catch(() => undefined);
      this.uiManager.showNotification(
        `Exchange is unavailable: ${error instanceof Error ? error.message : String(error)}. Update IinPublic to reconnect. Settings, export, and identity recovery remain available.`,
        'warning',
      );
      return;
    }
    if (!this.activeExchangeRoomController) {
      this.activeExchangeRoomController = new ActiveExchangeRoomController(localStorage, {
        stopRoom: (room) => this.stopRoomExchangeRuntime(room),
        startRoom: async () => this.initP2PPresenceAndBridge(),
      });
      this.chatroomService.configureActiveExchangeRoom(
        this.activeExchangeRoomController,
        (nextRoomId) => ({ roomId: nextRoomId, ...this.currentRoomProtocolCheckpoint() }),
      );
    }
    await this.activeExchangeRoomController.activate({
      roomId,
      ...checkpoint,
    });
  }

  /** Apply a saved audience choice immediately; no new OS prompt is raised mid-exchange. */
  private async applyNearbyPrivacyMode(_settings: ConnectivitySettings): Promise<void> {
    if (!this.currentUser || !this.currentLocation) return;
    this.refreshNearbyPoint();
    void this.userService.updateUserLocation(this.currentUser.id, this.publicHomeLocation()).catch(() => {});
    const effectiveMode = this.effectiveNearbyMode();
    const publicNearbyMode = isNearbyPublicMode(effectiveMode) ? effectiveMode : undefined;
    let selectedRoomId: string;
    if (this.travelModeActive && this.travelNearbyPoint && publicNearbyMode) {
      selectedRoomId = NEARBY_V3_ROOM_ID; // the card moves with the travel point (refreshNearbyPoint)
    } else {
      if (this.travelNearbyPoint && !publicNearbyMode) {
        this.travelModeActive = false;
        this.travelChatroomId = undefined;
        this.travelNearbyPoint = undefined;
        this.persistTravelModeStateToStorage();
        this.uiManager.setTravelModeState({ active: false });
        this.refreshNearbyPoint();
      }
      selectedRoomId = await this.chatroomService.findOptimalChatroomHierarchical(
        this.currentLocation,
        this.currentUser.id,
        this.currentChatroomId,
        this.locationConfirmed,
        effectiveMode,
      );
    }
    const nextRoomId = isTechSupportUser(this.currentUser) ? CONTACTS_ONLY_SCOPE_ID : selectedRoomId;
    if (nextRoomId === this.currentChatroomId) return;
    await this.chatroomService.switchChatroom(
      this.currentUser.id,
      nextRoomId,
      this.currentUser.stageName,
    );
    this.currentChatroomId = nextRoomId;
    settingsStorage.setItem('iinpublic_last_chatroom', nextRoomId);
    this.uiManager.setCurrentChatroomId(nextRoomId);
    this.chatroomService.subscribeToMembers(nextRoomId, (members) => {
      this.harvestRosterEpubs(members);
      this.observeNearbyRoomRoster(nextRoomId, members);
      this.uiManager.updateChatroomMembers(members, this.currentUser!.id);
      this.syncPeerMeshRoom(nextRoomId, members);
      this.uiManager.updateStatusBar(
        this.currentUser!.stageName,
        this.getChatroomDisplayName(nextRoomId),
        this.countRoomMembers(members),
        this.uiManager.getTotalMatches(),
      );
    });
    if (!isLocalOnlyRoomScope(nextRoomId)) {
      this.subscribeToMessages(nextRoomId);
      await this.activateRoomExchange(nextRoomId);
    }
  }

  /** Recompute the automatic home scope; a selected Place is never treated as home. */
  private async resolveAutomaticNearbyRoom(): Promise<string> {
    if (!this.currentUser || isTechSupportUser(this.currentUser)) return CONTACTS_ONLY_SCOPE_ID;
    // Nearby is my personal list wherever I publish a point (§3.7); nothing to resolve.
    if (this.nearbyPublicPoint()) return NEARBY_V3_ROOM_ID;
    if (!this.currentLocation) return CONTACTS_ONLY_SCOPE_ID;
    return this.chatroomService.findOptimalChatroomHierarchical(
      this.currentLocation,
      this.currentUser.id,
      undefined,
      this.locationConfirmed,
      this.effectiveNearbyMode(),
    );
  }

  /** A deliberate Nearby visit at a map point: my card moves there; the audience stays my list. */
  private beginNearbyTravel(location: GPSCoordinate, placeId: string, placeName: string): void {
    if (!this.currentUser) return;
    if (this.effectiveNearbyMode() === 'contacts-only') {
      this.uiManager.showNotification(this.uiText('quietHiddenNoTravel'), 'warning');
      return;
    }
    this.pendingNearbyTravel = { location, placeId, placeName };
    this.uiManager.emit('chatroomChanged', NEARBY_V3_ROOM_ID);
  }

  /**
   * Looking for people over Wi-Fi and Bluetooth runs in the node (`nearby-local-search.ts`), with or
   * without this window. The window tells it the room and switches (`peerHostSettings`), shows its
   * state, and passes on what it needs from the user.
   */
  private showLocalSearch(): void {
    const bridge = readNearbyBridge();
    const room = this.activeExchangeRoomController?.getActiveRoom();
    if (!bridge || !room) return;
    bridge.setNearbyExchangeMode?.(loadConnectivitySettings().nearbyMode, room.roomId);
    void this.peerHost?.syncSettings?.();
    if (this.localSearchView) return;
    const read = async (): Promise<LocalSearchState | null> => {
      if (!this.coreRequest) return null;
      const state = await this.coreRequest({ name: 'peer.call', call: { method: 'localSearchState', args: [] } } as never) as LocalSearchState | null;
      view.permissionDenied = state?.diagnostics.permissionDenied === true;
      return state;
    };
    const view: LocalSearchView = {
      permissionDenied: false,
      getStatus: async () => (await read())?.status ?? null,
      getDiagnostics: async () => (await read())?.diagnostics ?? null,
    };
    this.localSearchView = view;
    (window as unknown as { __iinpublicNearbyOffline?: LocalSearchView }).__iinpublicNearbyOffline = view;
    window.addEventListener(NEARBY_SETTINGS_EVENT, () => {
      void this.peerHost?.syncSettings?.();
      this.syncNativeBackgroundAgent();
    });
    const statusTimer = setInterval(() => {
      const el = document.getElementById('settings-nearby-status');
      // Only while the line is on screen (OPEN-124).
      if (!el || isPageHidden() || !el.isConnected || !el.getClientRects().length) return;
      void view.getStatus().then((status) => { if (status) el.textContent = this.nearbyStatusText(status); }).catch(() => undefined);
    }, 2_000);
    (statusTimer as ReturnType<typeof setInterval> & { unref?: () => void }).unref?.();
  }

  private searchSettings(): { localSearch?: LocalSearchSettings; quiet?: QuietPlan | undefined; location?: LocationPlan | undefined } {
    const localSearch = this.localSearchSettings();
    return { ...(localSearch ? { localSearch } : {}), quiet: this.quietPlan(), location: this.locationPlan() };
  }

  /** What the node's Wi-Fi and Bluetooth search needs from Settings (Android only). */
  private localSearchSettings(): LocalSearchSettings | null {
    if (!readNearbyBridge()) return null;
    const settings = loadConnectivitySettings();
    const query = new URLSearchParams(window.location.search);
    return {
      room: isLocalOnlyRoomScope(this.currentChatroomId ?? '') ? null : this.activeExchangeRoomController?.getActiveRoom() ?? null,
      lan: getNearbyProviderEnabled('lan') && query.get('nearby_lan') !== '0',
      bluetooth: getNearbyBluetoothEnabled() && query.get('nearby_ble') !== '0',
      wifiDirect: getNearbyWifiDirectEnabled(),
      cellular: getNearbyProviderEnabled('cellular'),
      meteredPermission: settings.meteredPermission,
      routePreferences: routePreferencesFromSettings(settings),
    };
  }

  /** How the node goes on from here with the phone's own location while this window is closed. */
  private locationPlan(): LocationPlan | undefined {
    if (!readNearbyBridge() || usesSelfDefinedEncounterLocation() || this.locationPinned) return undefined;
    const hidden = this.quietState?.active === true && this.quietState.action === 'hide';
    const travelling = this.travelModeActive && this.travelNearbyPoint != null;
    const fixAt = this.locationConfirmed && this.currentLocation ? new Date(this.currentLocation.timestamp).getTime() : 0;
    return {
      fixAt: Number.isFinite(fixAt) ? fixAt : 0,
      moves: !travelling && (hidden || isNearbyRoomId(this.currentChatroomId ?? '')),
      travelling,
      traveler: !deviceHasRealGps(),
      record: getWhereaboutsTrackingEnabled(),
      whileClosed: getClosedLocationEnabled(),
      areaMode: nearbyAreaMode(),
      square: this.lastPublicHomeLocation,
      ...this.placeLeaving.forNode(() => nearbyExchangeRoom(this.currentRoomProtocolCheckpoint())),
    };
  }

  /** Quiet places and hours for the node to follow while this window is closed (§3.5). */
  private quietPlan(): QuietPlan | undefined {
    const settings = loadQuietSettings();
    if (!settings.quietNow && !settings.schedule.enabled && !settings.places.length) return undefined;
    const hidden = this.quietState?.active === true && this.quietState.action === 'hide';
    const roomId = hidden ? NEARBY_V3_ROOM_ID : this.currentChatroomId;
    const room = this.activeExchangeRoomController?.getActiveRoom() ?? null;
    const positionWhen = (state: QuietState) => {
      const kept = { quiet: this.quietState, home: this.lastPublicHomeLocation };
      this.quietState = state;
      try { return this.nearbyPosition(roomId); } finally {
        this.quietState = kept.quiet;
        this.lastPublicHomeLocation = kept.home;
      }
    };
    return {
      settings,
      residentFix: !usesSelfDefinedEncounterLocation() && this.locationConfirmed && this.currentLocation
        ? { latitude: this.currentLocation.latitude, longitude: this.currentLocation.longitude } : null,
      normal: positionWhen({ active: false }),
      blurred: positionWhen({ active: true, action: 'blur', reason: 'schedule' }),
      room: hidden || !room ? nearbyExchangeRoom(this.currentRoomProtocolCheckpoint()) : room,
    };
  }

  /**
   * OPEN-36: upgrade non-LAN WebRTC sessions between two Android app users to a Wi-Fi Direct
   * link. Flag-gated (`?wifi_direct_link=1`, persisted) and only on the Android shell.
   */
  private initWifiDirectLink(localPub: string): void {
    if (this.wifiDirectLinkService) return;
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { /* storage blocked */ }
    if (!resolveWifiDirectLinkFlag(window.location.search, storage)) return;
    const bridge = readAndroidWifiDirectBridge();
    if (!bridge) return;
    const native = new AndroidWifiDirectNative(bridge);
    if (!native.capabilities().wifiDirect) { native.dispose(); return; }
    const service = new WifiDirectLinkService({
      localPub,
      native,
      localRelay: new EmbeddedNodeLocalRelay(this.getBackendApiBase()),
      onEvent: (event) => console.info('[wifi-direct-link]', JSON.stringify(event)),
    });
    this.wifiDirectLinkService = service;
    // Flag-on builds only: lets adb/devtools inspect link state on a physical device.
    (window as unknown as { __iinpublicWifiDirectLink?: WifiDirectLinkService }).__iinpublicWifiDirectLink = service;
    for (const session of listP2PSessions()) service.attach(session);
    onP2PSessionCreated((session) => service.attach(session));
  }

  private nearbyStatusText(status: NearbyStatus): string {
    const language = getUiLanguagePreference(uiLanguageFromProfile(this.currentUser?.languages));
    const text = (key: UiTranslationKey, count?: number) => uiText(language, key).replace('{count}', String(count ?? ''));
    const main = status.kind === 'wifi-direct'
      ? (status.online
        ? (status.hosting ? text('settingsNearbyStatusBridging', status.phones ?? 0) : text('settingsNearbyStatusBridgingJoined'))
        : (status.hosting ? text('settingsNearbyStatusHosting', status.phones ?? 0) : text('settingsNearbyStatusJoined')))
        : status.kind === 'blocked'
          ? text(status.gap === 'permission' ? 'settingsNearbyStatusPermission' : status.gap === 'wifi' ? 'settingsNearbyStatusWifi' : 'settingsNearbyStatusLocation')
        : text(status.kind === 'searching' ? 'settingsNearbyStatusSearching' : status.kind === 'off' ? 'settingsNearbyStatusOff' : 'settingsNearbyStatusStandby');
    return status.lanPhones > 0 ? `${main} ${text('settingsNearbyStatusLan', status.lanPhones)}` : main;
  }

  private ensurePeerMeshService(): PeerMeshPort | null {
    return this.ensurePeerHost()?.mesh ?? null;
  }

  private ensurePeerHost(): PeerHostClient | null {
    if (!usesMeshTalkDelivery(this.p2pRuntimeFlags) || !this.currentUser?.id) return null;
    if (this.peerHost) return this.peerHost;
    this.peerHost = createPeerHostClient(this.peerHostInNode ? this.coreRequest : null, {
      apiBase: () => this.getBackendApiBase(),
      gun: () => this.gunService.getGun(),
      identity: () => peerHostIdentity(this.currentUser, this.gunService.getStoredPair()),
      core: (request) => this.coreRequest ? this.coreRequest(request) : Promise.reject(new Error('device core is not ready')),
      publicUser: (userId) => this.gunService.getPublicUser(userId) as Promise<{ pub?: unknown; epub?: unknown } | null>,
      peerEpub: (userId) => this.resolvePeerEpub(userId),
      emit: peerHostEventHandler({
        graphEvent: (event) => {
          for (const listener of this.graphEventListeners) listener(event);
          if (typeof window !== 'undefined') ((window as any).__iinpublic_graph_events ||= []).push({ ...event, at: Date.now() });
        },
        neighborConnected: (userId, roomId) => {
          // Warm the block-status answer now, so this peer's first Talk does not wait ~1 s on the hub.
          void this.resolveBlockStatusEitherWay(userId).catch(() => undefined);
          // Their graph link opened first (it brings their keys, which a waiting offer needs).
          const waited = this.graphWaiting.take(userId);
          if (waited) this.pushGraphOwedToMesh();
          this.catchUpPeerInActiveRoom(userId, roomId, undefined, waited ? { ignoreInterval: true } : {});
        },
        // A link that opened after the neighbor connected (their keys came late): offer what waited.
        linkOpened: (userId) => this.graphWaiting.opened(userId),
        peerTooOld: (userId) => this.uiManager.showPeerAppTooOld(userId),
        broadcastOffered: (event) => presentNodeBroadcast(event, this.currentChatroomId, (id, peer) => this.noteNearbyDelivery(id, peer), (peers) => this.uiManager.showExchangeActivity('outgoing', peers)),
        manifestCompatibility: () => { void this.syncActiveRoomProtocolCheckpoint(); },
        // Another phone's node linked with ours: ask it for the room's members now, and once more
        // after the handshake settles, instead of at the next 60 s membership heartbeat.
        trackRecorded: () => this.uiManager.refreshMapDailyTrack(),
        placeLeft: (placeId) => this.placeLeaving.leftWhileClosed(placeId),
        localPeer: () => {
          const room = this.chatroomService.getCurrentChatroomId?.() || this.currentChatroomId;
          if (!room) return;
          const pull = () => { this.chatroomService.pullMembersFromPeers(room); this.chatroomService.announceMembershipNow(); };
          pull();
          setTimeout(pull, 2_000);
        },
        // A missing permission was the user's answer to the one first-launch batch; Settings → App
        // permissions shows it. Only radio/service switches that are off get a hint.
        localSearchGap: (gap) => {
          if (gap === 'permission') return;
          const texts: Record<Exclude<NearbyReadinessGap, 'permission'>, UiTranslationKey> = {
            wifi: 'nearbyOfflineWifiOff', location: 'nearbyOfflineLocationOff', bluetooth: 'nearbyOfflineBluetoothOff',
          };
          this.uiManager.showNotification(this.uiText(texts[gap]), 'warning', { retry: () => readNearbyBridge()?.openNearbySettings(gap) });
        },
        pings: () => this.meshPingDiagnostics,
        nearbyCounts: (nearby, online, roomId) => { this.uiManager.setNearbyCount(nearby, roomId); this.uiManager.setNearbyOnline(online); },
        nearbyRoster: (members, entryUserIds) => this.applyNearbyRoster(members, entryUserIds),
        unattendedAnswered: unattendedAnswerFinisher({ core: () => this.coreRequest, submitter: this.responseSubmitEffects, chatbot: this.chatbotReplyEffects, ui: this.uiManager }),
      }),
      nearbyConfig: () => this.nearbyV3Config(),
      authoritativeDirectTalkDelivery: this.p2pRuntimeFlags.p2pDirectTalkDelivery,
      forwardingSettings: () => loadConnectivitySettings().forwarding,
      log: (message) => console.warn(message),
      ...(this.p2pRuntimeFlags.p2pNodeEnabled ? { createSession: libp2pMeshSessions({
        apiBase: () => this.getBackendApiBase(), gunService: this.gunService, ensureLibp2pNode: () => this.ensureContentLibp2pInitialized(),
      }) } : {}),
    }, () => ({ countIdentity: this.nearbyCountIdentity, position: this.nearbyPosition(), unattended: unattendedPolicy(this.uiManager.getChatbotEnabled(), this.currentUser, this.roomTravelerIds), ...pinnedKeysOf(this.currentUser), background: loadConnectivitySettings().backgroundNode, windowHidden: windowHidden(), networks: { cellular: getNearbyProviderEnabled('cellular'), wifi: getNearbyProviderEnabled('lan') },
      ...this.searchSettings(),
      ...(this.nodeOwnsBroadcastOn ? { broadcastBlockedUserIds: this.currentUser?.blockedUserIds ?? [] } : {}),
      pinnedAttestorKeys: nearbyV3AttestorKeysFromManifest(BUNDLED_PROTOCOL_MANIFEST_HISTORY.at(-1)?.body.extensions ? { extensions: BUNDLED_PROTOCOL_MANIFEST_HISTORY.at(-1)!.body.extensions! } : null) }));
    if (this.protocolManifestController) this.peerHost.setProtocolManifestController(this.protocolManifestController);
    void this.startGraphLinks();
    return this.peerHost;
  }

  private async resolveDiscoveredUserIds(
    providerPeerIds: string[],
    members: Array<{ userId: string; stageName?: string }>,
  ): Promise<string[]> {
    if (!Array.isArray(providerPeerIds) || providerPeerIds.length === 0) return [];
    const peerSet = new Set(providerPeerIds.map((peerId) => String(peerId || '').trim()).filter(Boolean));
    if (peerSet.size === 0) return [];
    const discovered = new Set<string>();
    await Promise.all(members.map(async (member) => {
      const userId = String(member.userId || '').trim();
      if (!userId) return;
      try {
        const binding = await this.gunService.get(`p2p-peer-bindings/${userId}`) as { peerId?: unknown } | null;
        const peerId = String(binding?.peerId || '').trim();
        if (peerId && peerSet.has(peerId)) {
          discovered.add(userId);
        }
      } catch {
        // best-effort
      }
    }));
    return [...discovered];
  }

  private ensureRoomDiscoveryService(): P2PRoomDiscoveryService | null {
    if (!this.p2pRuntimeFlags.p2pNodeEnabled) return null;
    if (this.roomDiscoveryService) return this.roomDiscoveryService;
    const discoveryConfig = this.contentNodeService.getDiscoveryConfig();
    this.roomDiscoveryService = new P2PRoomDiscoveryService(
      () => this.ensureContentLibp2pInitialized(),
      discoveryConfig.bootstrapPeers,
    );
    this.meshDiscoveryDiagnostics.bootstrapPeers = this.roomDiscoveryService.getBootstrapPeers();
    return this.roomDiscoveryService;
  }

  /**
   * Peers that can reach each other in the same room exchange Talks automatically: when a link to
   * a room peer comes up (LAN, Wi-Fi Direct or relay) or a peer appears in the roster, send it the
   * Talks this device deliberately broadcast in THIS room that it has not received yet. The
   * per-peer delivery ledger keeps this idempotent; Talks never follow the user to another room.
   */
  /**
   * Mark Talks whose deliberate room broadcast is still resolving receivers or delivering (~10 s on
   * a phone). Catch-up skips them, so a roster change meanwhile does not send the same Talk in
   * parallel (OPEN-51). Returns the release to call when that broadcast settles.
   */
  /**
   * An offer failed before anything was recorded as sent: run these people's catch-up again later,
   * backing off (5 s doubling to 60 s, at most 6 tries in a row). The catch-up offers only what the
   * exchange state still lists as owed, so a Talk that did go out is not sent twice.
   */
  private retryOfferLater(peerIds: readonly string[]): void {
    for (const peerId of new Set(peerIds)) {
      const pending = this.offerRetries.get(peerId);
      // One retry at a time per person; it covers every Talk owed to them.
      if (pending?.timer) continue;
      const attempt = (pending?.attempt ?? 0) + 1;
      if (attempt > 6) { console.warn(`[graph-link] offers to ${peerId.slice(0, 8)} keep failing: waiting for the next catch-up`); continue; }
      const timer = setTimeout(() => {
        const entry = this.offerRetries.get(peerId);
        if (entry) entry.timer = undefined;
        const roomId = this.currentChatroomId;
        if (!roomId) return;
        console.info(`[graph-link] offering again to ${peerId.slice(0, 8)} after a failed offer (try ${attempt})`);
        void refreshExchangeState().then(() => this.catchUpPeerInActiveRoom(peerId, roomId, undefined, { ignoreInterval: true }));
      }, Math.min(60_000, 5_000 * 2 ** (attempt - 1)));
      (timer as { unref?: () => void }).unref?.();
      this.offerRetries.set(peerId, { timer, attempt });
    }
  }

  private markTalkBroadcastsInFlight(talkIds: readonly string[]): () => void {
    for (const talkId of talkIds) this.talkBroadcastsInFlight.set(talkId, (this.talkBroadcastsInFlight.get(talkId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const talkId of talkIds) {
        const remaining = (this.talkBroadcastsInFlight.get(talkId) ?? 1) - 1;
        if (remaining > 0) this.talkBroadcastsInFlight.set(talkId, remaining);
        else this.talkBroadcastsInFlight.delete(talkId);
      }
      // A peer that connected mid-broadcast was skipped above; the broadcast's own flood may have
      // gone out before that link was live. Re-check it now: the per-peer ledger only still lists
      // the Talk if the broadcast did not reach that peer.
      const deferred = [...this.catchUpDeferredByInFlight.entries()];
      this.catchUpDeferredByInFlight.clear();
      for (const [peerId, { roomId, stageName }] of deferred) {
        this.catchUpPeerInActiveRoom(peerId, roomId, stageName, { ignoreInterval: true });
      }
    };
  }

  /**
   * Automatic exchange (OPEN-112): offer my public Talks to everyone on my current list now, after
   * a Talk is created, edited or switched to Broadcast On. Each person gets only what they are owed.
   */
  private exchangeWithCurrentList(): void {
    if (this.nodeOwnsBroadcastOn) return;
    const roomId = this.currentChatroomId;
    if (!roomId) return;
    const people = new Map<string, string | undefined>();
    for (const member of this.uiManager.getCurrentChatroomMembers()) people.set(member.userId, member.stageName);
    for (const entry of this.nearbyV3?.service.entries() ?? []) {
      if (!people.has(entry.card.userId)) people.set(entry.card.userId, undefined);
    }
    const listed = this.listedUserIds();
    for (const [userId, stageName] of people) {
      this.catchUpPeerInActiveRoom(userId, roomId, stageName, { ignoreInterval: true, listed });
    }
  }

  private listedUserIds(): ReadonlySet<string> {
    return new Set(this.nearbyV3?.service.entries().map((entry) => entry.card.userId) ?? []);
  }

  private catchUpPeerInActiveRoom(
    userId: string,
    roomId: string,
    stageName?: string,
    options: { ignoreInterval?: boolean; /** My current list, when the caller goes through many people. */ listed?: ReadonlySet<string> } = {},
  ): void {
    if (this.nodeOwnsBroadcastOn) return;
    const peerId = String(userId || '').trim();
    if (!peerId || !this.currentUser || isTechSupportUser(this.currentUser) || peerId === this.currentUser.id) return;
    if (peerId === TECHSUPPORT_ROOT_USER_ID) return;
    const scope = this.activeExchangeRoomController?.getScope();
    if (!scope || scope.roomId !== roomId || this.currentChatroomId !== roomId) return;
    // A link opened from the other side is only a route: in Nearby and Places my Talks catch up
    // only with people on my current page (found by stage5/14: "page1" reached someone whose own
    // page held me, although mine did not hold them).
    if (!isCatchUpRecipient(roomId, peerId, options.listed ?? this.listedUserIds())) return;
    const key = `${roomId}|${peerId}`;
    const now = Date.now();
    if (!options.ignoreInterval && now - (this.roomCatchupSentAt.get(key) ?? 0) < ROOM_CATCHUP_MIN_INTERVAL_MS) return;
    // Automatic exchange (OPEN-112): every Talk I keep public (Broadcast On) is owed to each person
    // on my current list, capped at the room's capacity. No Broadcast tap is needed.
    const candidates = getUnsentBroadcastTalkIdsForReceiver(peerId);
    // A Talk still being broadcast is left to that broadcast; re-check this peer when it settles.
    if (candidates.some((talkId) => this.talkBroadcastsInFlight.has(talkId))) {
      this.catchUpDeferredByInFlight.set(peerId, { roomId, ...(stageName ? { stageName } : {}) });
    }
    const talkIds = candidates.filter((talkId) => !this.talkBroadcastsInFlight.has(talkId));
    if (talkIds.length === 0) return;
    this.roomCatchupSentAt.set(key, now);
    // Gathered for a moment: everyone owed something now goes out in one broadcast, each Talk
    // offered once to all its receivers, instead of one broadcast per person (five-phone starter
    // tags, 2026-11-21: 4 people × 30 likes were 120 separate offers, each writing the Talk again).
    this.pendingCatchUps.set(peerId, { roomId, ...(stageName ? { stageName } : {}), talkIds });
    this.catchUpFlushTimer ??= setTimeout(() => this.flushCatchUps(), CATCH_UP_GATHER_MS);
  }

  private flushCatchUps(): void {
    this.catchUpFlushTimer = undefined;
    if (this.nodeOwnsBroadcastOn) { this.pendingCatchUps.clear(); return; }
    const byRoom = new Map<string, Array<[string, { stageName?: string; talkIds: string[] }]>>();
    for (const [peerId, pending] of this.pendingCatchUps) {
      const list = byRoom.get(pending.roomId) ?? [];
      list.push([peerId, pending]);
      byRoom.set(pending.roomId, list);
    }
    this.pendingCatchUps.clear();
    for (const [roomId, peers] of byRoom) {
      if (this.currentChatroomId !== roomId) continue;
      const talkReceiverIds: Record<string, string[]> = {};
      for (const [peerId, { talkIds }] of peers) {
        for (const talkId of talkIds) (talkReceiverIds[talkId] ??= []).push(peerId);
      }
      this.uiManager.emit('broadcastTalk', {
        chatroomId: roomId,
        members: peers.map(([userId, { stageName }]) => ({ userId, stageName: stageName || userId })),
        talkIds: Object.keys(talkReceiverIds),
        talkReceiverIds,
        automatic: true,
        catchUp: true,
      });
    }
  }

  private syncPeerMeshRoom(
    chatroomId: string,
    members: Array<{ userId: string; stageName?: string; pub?: string }>,
  ): void {
    if (isLocalOnlyRoomScope(chatroomId)) {
      this.peerMeshService?.leaveRoom();
      return;
    }
    if (this.activeExchangeRoomController?.hasLeft(chatroomId)) return; // a late list of the room I am leaving
    const mesh = this.ensurePeerMeshService();
    if (!mesh || !this.currentUser?.id || !chatroomId) return;
    const withSelf = members.some((member) => member.userId === this.currentUser!.id)
      ? members
      : [
          ...members,
          { userId: this.currentUser.id, stageName: this.currentUser.stageName },
        ];
    // The Nearby runtime notices a new scope itself (it watches its position) and reissues my card.
    const personal = isPersonalListScope(chatroomId);
    void mesh.joinRoom(chatroomId, withSelf, { personal, replace: personal })
      .then(() => {
        const listed = this.listedUserIds();
        for (const member of members) this.catchUpPeerInActiveRoom(member.userId, chatroomId, member.stageName, { listed });
      })
      .catch((error) => {
        console.warn('Peer mesh room join failed:', error);
      });
    const discovery = !personal && this.hubDiscoveryAllowedNow() ? this.ensureRoomDiscoveryService() : null;
    if (discovery) {
      void discovery.announceRoom(chatroomId).catch((error) => {
        console.warn('Room discovery provide failed:', error);
      });
      void discovery.findRoomProviderPeerIds(chatroomId, { timeoutMs: 2_500, limit: 20 })
        .then(async (peers) => {
          const discoveredUserIds = await this.resolveDiscoveredUserIds(peers, withSelf);
          const cached = this.roomDiscoveredUserIds.get(chatroomId) || new Set<string>();
          const sameRoomUserIds = withSelf
            .map((member) => String(member.userId || '').trim())
            .filter((userId) => !!userId && userId !== this.currentUser?.id);
          for (const userId of sameRoomUserIds) cached.add(userId);
          for (const userId of discoveredUserIds) cached.add(userId);
          this.roomDiscoveredUserIds.set(chatroomId, cached);
          this.meshDiscoveryDiagnostics = {
            roomId: chatroomId,
            providerPeerIds: peers,
            discoveredUserIds: [...cached],
            bootstrapPeers: discovery.getBootstrapPeers(),
            updatedAt: new Date().toISOString(),
          };
        })
        .catch((error) => {
          console.warn('Room discovery findProviders failed:', error);
        });
    }
    // Step 6: drain the mailbox whenever roster changes (any newly-present member
    // may be a sender for whom we have queued envelopes in the mailbox).
    // Also retry failed mailbox POSTs now that network may be available.
    void this.drainMailbox().catch(() => {});
  }

  private ensureMailboxClient(): WebMailboxClient {
    if (!this.mailboxClient) {
      this.mailboxClient = new WebMailboxClient(this.getBackendApiBase(), this.gunService.mailboxLook());
    }
    return this.mailboxClient;
  }

  private startMailboxPolling(): void {
    this.registerNativeMailboxWatch();
    this.syncNativeBackgroundAgent();
    void this.replayNativeBackgroundEvents();
    if (this.mailboxPollTimer) return;
    // On a phone the native mailbox watch keeps a long-poll open and wakes a drain the moment an
    // envelope arrives ('iinpublic-mailbox-changed'), so the page polls only as a safety net
    // (OPEN-73: every 3 s was ~20 requests a minute through the embedded node while idle). The
    // page does not hold a long-poll itself: a browser allows six connections per host, and one
    // more held open starved WebRTC signaling (stage2/88's deal confirmation never arrived).
    // While hidden it polls once a minute.
    const native = this.hasNativeMailboxWatch();
    if (native && !this.mailboxChangedListener) {
      this.mailboxChangedListener = () => { void this.drainMailbox().catch(() => {}); };
      window.addEventListener('iinpublic-mailbox-changed', this.mailboxChangedListener);
    }
    this.mailboxPollTimer = setInterval(throttleWhileHidden(() => {
      void this.drainMailbox().catch(() => {});
      }, 60_000), native ? NATIVE_MAILBOX_SAFETY_DRAIN_MS : 3_000);
  }

  /**
   * OPEN-38: Android 12+ freezes this page while the phone dozes, so this 3 s poll stops. Tell
   * the always-on native service whose mailbox to watch meanwhile — it only counts envelope ids
   * and posts a "new activity" notification; this page still does every decrypt/drain on open.
   * A no-op in browsers and on builds without the bridge method.
   */
  private hasNativeMailboxWatch(): boolean {
    const bridge = (window as unknown as { IinPublicNearby?: { setMailboxWatch?: unknown } }).IinPublicNearby;
    return typeof bridge?.setMailboxWatch === 'function';
  }

  private registerNativeMailboxWatch(): void {
    const userId = this.currentUser?.id;
    const bridge = (window as unknown as { IinPublicNearby?: { setMailboxWatch?: (id: string) => void } }).IinPublicNearby;
    if (!userId || typeof bridge?.setMailboxWatch !== 'function') return;
    try {
      bridge.setMailboxWatch(userId);
    } catch {
      /* native shell without the watcher — nothing to register */
    }
  }

  /**
   * G6: give the app-owned foreground processor only the user's already-approved exact rules and
   * current room/session state. The SEA pair never crosses this JS bridge; Android reads it from
   * Keystore custody and provisions the loopback-only embedded node itself.
   */
  private syncNativeBackgroundAgent(): void {
    if (this.nativeBackgroundSyncRunning || !this.currentUser?.id) {
      this.nativeBackgroundSyncQueued = true;
      return;
    }
    const bridge = (window as unknown as {
      IinPublicBackground?: { configure?: (configJson: string) => boolean };
    }).IinPublicBackground;
    if (typeof bridge?.configure !== 'function') return;
    this.nativeBackgroundSyncRunning = true;
    // The chatbot answers from the device graph now (OPEN-106); the background mailbox agent
    // is given no rules of its own.
    const answerRules: never[] = [];
    const settings = loadConnectivitySettings();
    const myTalks = getMyTalks();
    const authoredTalks = Object.fromEntries(Object.entries(myTalks)
      .filter(([, entry]) => entry.role === 'created'));
    try {
      bridge.configure(JSON.stringify({
        version: 1,
        enabled: backgroundTalkAgentEnabled(settings),
        userId: this.currentUser.id,
        ...(this.currentUser.pub ? { publicKey: this.currentUser.pub } : {}),
        revision: this.nextNativeBackgroundRevision(),
        stageName: this.currentUser.stageName,
        activeRoomId: this.chatroomService.getCurrentChatroomId?.() || this.currentChatroomId || '',
        autoAnswerEnabled: this.uiManager.getChatbotEnabled(),
        answerRules,
        chatbotTemplates: getChatbotTemplates(),
        authoredTalks,
        matchCollectionStore: appStorage.getItem('iinpublic_match_collection_sessions_v1') || undefined,
        intakeFilters: getTalkIntakeFilters(),
        knownContactIds: (this.currentUser.knownPeople || []).map((person) => person.userId),
        travelerIds: [...this.roomTravelerIds],
        ageVerified: !!this.currentUser.reputation?.ageVerified,
      }));
    } catch {
      // Older native shells and a full native policy store are both non-fatal to the foreground UI.
    } finally {
      this.nativeBackgroundSyncRunning = false;
      if (this.nativeBackgroundSyncQueued) {
        this.nativeBackgroundSyncQueued = false;
        queueMicrotask(() => this.syncNativeBackgroundAgent());
      }
    }
  }

  /** Increasing across page reloads (clock-based), strictly increasing within one page. */
  private nextNativeBackgroundRevision(): number {
    this.nativeBackgroundRevision = Math.max(Date.now(), this.nativeBackgroundRevision + 1);
    return this.nativeBackgroundRevision;
  }

  /**
   * Before the page forgets the user, tell the native service the background policy is Off, so
   * it stops answering for them while the app is off-screen. The newer revision wins over any
   * snapshot still queued.
   */
  private disableNativeBackgroundAgent(): void {
    const user = this.currentUser;
    const bridge = (window as unknown as {
      IinPublicBackground?: { configure?: (configJson: string) => boolean };
    }).IinPublicBackground;
    if (!user?.id || typeof bridge?.configure !== 'function') return;
    try {
      bridge.configure(JSON.stringify({
        version: 1,
        enabled: false,
        userId: user.id,
        ...(user.pub ? { publicKey: user.pub } : {}),
        revision: this.nextNativeBackgroundRevision(),
        stageName: user.stageName || '',
        activeRoomId: '',
        autoAnswerEnabled: false,
        answerRules: [],
        chatbotTemplates: {},
        authoredTalks: {},
      }));
    } catch {
      // Older native shells: nothing to disable.
    }
  }

  /** Reconcile the encrypted native journal through the same idempotent UI handlers. */
  private async replayNativeBackgroundEvents(): Promise<void> {
    if (this.nativeBackgroundReplayRunning) {
      this.nativeBackgroundReplayQueued = true;
      return;
    }
    const bridge = (window as unknown as {
      IinPublicBackground?: {
        requestEvents?: (requestId: string) => boolean;
        acknowledgeAsync?: (idsJson: string) => boolean;
      };
    }).IinPublicBackground;
    if (!this.currentUser?.id || typeof bridge?.requestEvents !== 'function') return;
    this.nativeBackgroundReplayRunning = true;
    try {
      const events = await readNativeBackgroundEvents(bridge);
      const acknowledged: string[] = [];
      for (const event of events) {
        try {
          if (event?.kind === 'incoming-talk' && event.payload) {
            const accepted = await this.handleMeshTalkBody(event.payload, {
              suppressAutoReply: true,
              alreadyAutoAnswered: Array.isArray(event.answers) && event.answers.length > 0,
            });
            if (accepted && Array.isArray(event.answers) && event.answers.length > 0) {
              const talkData = { ...event.payload.talkData, id: event.payload.talkId, authorId: event.payload.authorId };
              const outcome = checkIfMatch(talkData, event.answers) ? 'match' : 'mismatch';
              this.uiManager.recordChatbotAnsweredTalk(talkData, event.answers, outcome);
              await this.submitTalkResponsePairDirect({
                talkId: event.payload.talkId,
                talkData,
                answers: event.answers,
                isChatbotResponse: true,
                authorId: event.payload.authorId,
                authorName: event.payload.authorName || event.payload.authorId,
                isAutoResponse: true,
              });
            }
          } else if (event?.kind === 'talk-response' && event.payload) {
            await this.handleMeshTalkResponse(event.payload, {
              collectionSessionId: String(event.collectionSessionId || ''),
            });
          } else {
            continue;
          }
          if (event.id) acknowledged.push(String(event.id));
        } catch (error) {
          console.warn('[BackgroundAgent] Native event retained for retry:', error);
        }
      }
      if (acknowledged.length > 0 && typeof bridge.acknowledgeAsync === 'function') {
        try { bridge.acknowledgeAsync(JSON.stringify(acknowledged)); } catch { /* retry on next resume */ }
      }
    } finally {
      this.nativeBackgroundReplayRunning = false;
      if (this.nativeBackgroundReplayQueued) {
        this.nativeBackgroundReplayQueued = false;
        queueMicrotask(() => { void this.replayNativeBackgroundEvents(); });
      }
    }
  }

  /**
   * Drain all envelopes addressed to the current user from the server mailbox.
   * The portable core owns decrypt/dispatch/acknowledgement and per-envelope retry isolation;
   * this adapter supplies the browser transport, local handlers, key cache, and logging.
   */
  private async drainMailbox(): Promise<void> {
    if (this.mailboxDrainPromise) return this.mailboxDrainPromise;
    this.mailboxDrainPromise = this.drainMailboxOnce().finally(() => {
      this.mailboxDrainPromise = null;
    });
    return this.mailboxDrainPromise;
  }

  private async drainMailboxOnce(): Promise<void> {
    if (!this.currentUser?.id) return;
    const mailbox = this.ensureMailboxClient();
    const pair = this.gunService.getStoredPair();
    if (!pair?.priv) return; // keypair not ready

    await drainMailboxEnvelopes({
      recipientId: this.currentUser.id,
      recipientKey: pair as import('../sea-gun').GunPair,
      transport: mailbox,
      handlers: {
        ingestConversationMessage: (payload) => this.ingestConversationMessageFromMailbox(
          payload as MailboxConversationMessagePayload,
        ),
        ingestAttachmentShare: (payload) => this.ingestAttachmentShareFromMailbox(
          payload as MailboxAttachmentSharePayload,
        ),
        ingestSupportQuestion: (payload) => this.ingestSupportQuestionFromMailbox(
          payload as MailboxSupportQuestionPayload,
        ),
        ingestSupportMail: (payload) => this.supportMail.receive(payload),
        ingestBlockSignal: async (payload) => {
          await this.blockSignalEffects.ingest(payload as BlockSignalPayload);
        },
      },
      rememberSenderKey: (senderId, senderEpub) => {
        // Who wrote it is only what the letter says: a hint.
        this.gunService.rememberRosterEpub(senderId, senderEpub);
      },
      onEvent: (event) => {
        if (event.type === 'batch') {
          console.log(`[Mailbox] Draining ${event.count} envelope(s) for user ${event.recipientId}`);
        } else if (event.type === 'retained') {
          console.warn('[Mailbox] Support question was not ingested — leaving envelope queued', event.envelopeId);
        } else if (event.type === 'acknowledged') {
          console.log('[Mailbox] Drained and deleted envelope', event.envelopeId);
        } else {
          console.warn('[Mailbox] Failed to drain envelope', event.envelopeId, '— will retry on next connect:', event.error);
        }
      },
    });
  }

  /**
   * Phase 4: queue an undeliverable DM to the recipient's encrypted offline mailbox.
   * Fired by the direct transport when WebRTC delivery fails (peer offline). The wire
   * is already SEA-ECDH-encrypted between the two users; the mailbox wraps it again.
   * Idempotent: the envelope id is derived from the message id, and drain → upsert is
   * keyed by message id, so re-delivery is safe.
   */
  private async postConversationMessageToMailbox(
    wire: import('../services/gun-message-store').ConversationMessageWire,
    conversationId: string,
    recipientUserId: string,
    knownEpub?: string, options: { quiet?: boolean } = {}, // quiet: an outbox resend, retried each minute
  ): Promise<boolean> {
    if (this.mailboxFallbackDisabledForE2e) return false;
    if (!this.currentUser?.id || !recipientUserId || recipientUserId === this.currentUser.id) return false;
    const payload: MailboxConversationMessagePayload = {
      kind: 'conversation-message-v1',
      conversationId,
      senderId: wire.senderId,
      recipientUserId,
      senderName: this.currentUser.stageName,
      wire,
    };
    const result = await this.mailboxDelivery.deliver({
      envelopeId: mailboxEnvelopeId.conversationMessage(conversationId, wire.id),
      recipientId: recipientUserId,
      payload,
      ...(knownEpub ? { knownRecipientEpub: knownEpub } : {}),
      maxAttempts: DM_MAILBOX_POST_ATTEMPTS,
      retryDelayMs: DM_MAILBOX_POST_RETRY_MS,
      context: 'conversation-message', ...(options.quiet ? { journal: false } : {}),
    });
    if (result.stored) {
      console.log('[Mailbox] DM envelope accepted:', result.observation?.state ?? 'unknown');
      return true;
    }
    // The message exists only on this device until this works (its outbox goes on trying): say so.
    if (result.attempts > 0) {
      console.warn('[Mailbox] Gave up posting DM', wire.id, 'for', recipientUserId, result.error);
      if (!options.quiet) this.uiManager.showNotification(this.uiText('conversationDeliveryFailed'), 'error');
    }
    return false;
  }

  /**
   * Phase 4: drain handler for an offline DM — writes the wire idempotently into the
   * recipient's immutable graph log (the same path as a live DataChannel wire).
   */
  private async ingestConversationMessageFromMailbox(payload: MailboxConversationMessagePayload): Promise<void> {
    if (!this.currentUser?.id) return;
    if (payload.kind !== 'conversation-message-v1' || !payload.wire?.id) return;
    if (await this.conversationService.hadBeforeErase(payload.conversationId, payload.wire.id)) return;
    await this.conversationService.ensureIncomingConversation({
      ownerUserId: this.currentUser.id,
      conversationId: payload.conversationId,
      senderUserId: payload.senderId,
      ...(payload.senderName ? { senderUserName: payload.senderName } : {}),
      createdAt: payload.wire.timestamp,
    });
    await this.conversationService.ingestOrdinaryMessageWire(
      payload.conversationId,
      payload.wire,
      payload.senderId,
    );
    console.log('[Mailbox] Ingested offline DM', payload.wire.id, 'in', payload.conversationId);
  }

  /**
   * docs/TODO.md K5, design note §Item 3 (decision K5-A). A new question reaches TechSupport as
   * an encrypted mailbox envelope, never a server route, so the relay holds no support-inbox
   * data — the same pattern `postConversationMessageToMailbox` uses for ordinary DMs. Called
   * only from the asker's client (§Item 2's miss branch). The envelope id is deterministic on
   * `questionKey` + `askedBy`, so a repeat ask overwrites rather than duplicating.
   *
   * Deliberately does NOT use `resolvePeerEpub` (generic presence/`users/<id>` lookup): that
   * path reads whatever epub is currently on `users/TECHSUPPORT_ROOT_USER_ID`, which any session
   * that has ever adopted the reserved TechSupport id — including test fixtures built by an
   * ordinary (non-K3-mode) bootstrap — can have overwritten with an unrelated device keypair.
   * Encrypting to that would silently produce an envelope the real TechSupport device can never
   * decrypt. `discoverTechSupportIdentityFromGun()` reads the signed `public/techsupport-identity`
   * record and verifies it against the compiled TechSupport trust-anchor overlap list, so its
   * `epub` is guaranteed to belong to an authorized DM key — the same guarantee K1/K3 already
   * rely on elsewhere, including during staged key rotation.
   */
  private async postSupportQuestionToMailbox(entry: SupportInboxEntry): Promise<void> {
    if (this.mailboxFallbackDisabledForE2e) return;
    if (!this.currentUser?.id) return;
    if (!this.mailboxDelivery.hasSenderKey()) return;

    const payload: MailboxSupportQuestionPayload = {
      kind: 'support-question-v1',
      questionKey: entry.questionKey,
      question: entry.question,
      askedBy: entry.askedBy,
      conversationId: entry.conversationId,
      askedAt: entry.askedAt,
    };

    // docs/TODO.md K7 fan-out: master + every currently-valid delegate each get their own
    // envelope, so any of their devices independently materializes the same pending row in
    // their OWN local `techsupport-inbox/*` (design note "Delivery: keeping the inbox visible
    // to N devices"). One recipient's failure must not block another's.
    const recipients: Array<{ id: string; epub: string }> = [];
    try {
      const identity = await this.discoverTechSupportIdentityFromGun();
      if (identity?.epub) recipients.push({ id: TECHSUPPORT_ROOT_USER_ID, epub: identity.epub });
      else console.warn('[Mailbox] Cannot post support question to master — verified TechSupport identity not found');
    } catch (err) {
      console.warn('[Mailbox] discoverTechSupportIdentityFromGun failed:', err);
    }
    // K7 follow-on: don't trust the ambient background poll's timing here — a fast session
    // (found on the packaged Electron app, real-hardware test 09-android-techsupport-delegate-
    // answers) can ask its very first question before that poll's first tick has even resolved,
    // silently fanning out to master only. A synchronous fetch right before addressing removes
    // the race outright, independent of any poll interval.
    //
    // Real-device regression (2026-09-23, Huawei phone): the original fix here awaited the fetch
    // but then discarded its result and re-derived `validDelegates` via `readCachedDelegateGrants()`
    // — a second, independent round trip through localStorage. Confirmed live: the fetch got a
    // fresh 200 with the correct grant, `verifyDelegateGrant` accepted it, and the delegate's epub
    // was resolvable — yet no mailbox envelope was ever posted for the delegate, only for the
    // master. The verified, already-in-memory list from the fetch itself is used directly now,
    // removing that unnecessary write-then-read-back dependency entirely (still fine to also let
    // the fetch populate the cache for its other readers, e.g. the master's own admin panel).
    const freshDelegateGrants = await fetchDelegateGrantsFromServer(this.getBackendApiBase()).catch(() => []);
    const now = new Date();
    const known = new Map(freshDelegateGrants.map((grant) => [grant.delegatePub, grant]));
    const validDelegates = freshDelegateGrants.filter((g) => isDelegateGrantInForce(g, known.get(g.masterPub), now));
    // Diagnostic (2026-09-23, Huawei-phone fan-out investigation): the two prior fixes to this
    // function (the synchronous pre-fetch, then removing the localStorage round-trip) both looked
    // correct in isolation and both failed to fix the actual real-device symptom — the delegate
    // never received an envelope, master always did. Every failure in this loop was previously
    // silently swallowed (by design, so one delegate's failure can't block another's — see the
    // comment above), which made it impossible to tell from server-side logs alone whether
    // validDelegates was empty, or non-empty but epub resolution failed. This makes both
    // observable without changing the swallow-and-continue behavior itself.
    console.log(`🔍 [Mailbox] fan-out: fetched ${freshDelegateGrants.length} grant(s), ${validDelegates.length} currently valid`);
    for (const grant of validDelegates) {
      try {
        const epub = await this.resolvePeerEpub(grant.delegateUserId);
        console.log(`🔍 [Mailbox] resolvePeerEpub(${grant.delegateUserId}) ->`, epub ? epub.slice(0, 12) + '…' : '(empty)');
        if (epub) recipients.push({ id: grant.delegateUserId, epub });
      } catch (err) {
        console.warn(`🔍 [Mailbox] resolvePeerEpub(${grant.delegateUserId}) threw:`, err);
        /* one delegate's unresolved epub must not block the rest */
      }
    }

    const results = await this.mailboxDelivery.fanOut(recipients.map(({ id, epub }) => ({
      envelopeId: mailboxEnvelopeId.supportQuestion(entry.questionKey, entry.askedBy, id),
      recipientId: id,
      recipientEpub: epub,
      payload,
      context: 'support-question',
    })));
    for (const result of results) {
      if (result.stored) {
        console.log('[Mailbox] Posted support question envelope for', entry.questionKey, 'to', result.recipientId);
      } else if (result.attempts > 0) {
        console.warn('[Mailbox] Failed to post support question envelope for', result.recipientId, ':', result.error);
      }
    }
  }

  /**
   * docs/TODO.md K5, design note §Item 3. Device-side ingest: only materializes a pending inbox
   * entry when THIS session is authenticated as TechSupport (an ordinary user must never build
   * someone else's inbox). Writes to TechSupport-LOCAL Gun only (`techsupport-inbox/<key>`) —
   * never a `public/` path, so it does not replicate as a relay-held authority record. Idempotent
   * by questionKey: a duplicate ask overwrites the same row rather than creating a second one.
   */
  private async ingestSupportQuestionFromMailbox(payload: MailboxSupportQuestionPayload): Promise<boolean> {
    if (!this.currentUser?.id || !this.isTechSupportOperatorSession()) return false;
    if (payload.kind !== 'support-question-v1' || !payload.questionKey) return false;
    const gun = this.gunService.getGun();
    const existing = await new Promise<{ status?: unknown } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 700);
      gun.get('techsupport-inbox').get(payload.questionKey).once((data: unknown) => {
        clearTimeout(timer);
        resolve(data && typeof data === 'object' ? data as { status?: unknown } : null);
      });
    });
    // A question already answered must not regress to pending on a re-ask/replay.
    if (existing?.status === 'answered') return true;
    const entry: SupportInboxEntry = {
      questionKey: payload.questionKey,
      question: payload.question,
      askedBy: payload.askedBy,
      conversationId: payload.conversationId,
      askedAt: payload.askedAt,
      status: 'pending',
    };
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Support inbox write timed out')), 2_000);
      gun.get('techsupport-inbox').get(payload.questionKey).put(entry, (ack: { err?: unknown } | undefined) => {
        clearTimeout(timer);
        if (ack?.err) reject(new Error(String(ack.err)));
        else resolve();
      });
    });
    this.ensureChatWithAsker(payload.askedBy);
    console.log('[Support] Ingested pending question', payload.questionKey, 'from', payload.askedBy);
    return true;
  }

  /**
   * TechSupport answers in the ordinary chat window, which needs the conversation record; it is Contacts-only
   * and never meets a user through a room member list. A name learned from their letter stays.
   */
  private ensureChatWithAsker(userId: string, name = ''): void {
    if (!userId || userId === TECHSUPPORT_ROOT_USER_ID || this.currentUser?.id !== TECHSUPPORT_ROOT_USER_ID) return;
    const known = Object.values(this.uiManager.getMyConversations()).find((chat) => chat?.otherUserId === userId)?.otherUserName;
    this.techSupportRuntime.ensureConversation(userId, name || known);
  }

  /**
   * docs/TODO.md K5, design note §Item 4. Live view of TechSupport-LOCAL Gun
   * (`techsupport-inbox/*`) for the support-inbox UI — only subscribed when this session is
   * authenticated as TechSupport itself; an ordinary user has nothing to read here (K1's
   * relay-light presence invariant: the relay/other sessions hold no support data).
   */
  private subscribeToSupportInboxIfTechSupport(): void {
    if (!this.currentUser || !this.isTechSupportOperatorSession()) return;
    if (this.supportInboxSubscribed) return;
    this.supportInboxSubscribed = true;
    const gun = this.gunService.getGun();
    gun
      .get('techsupport-inbox')
      .map()
      .on((data: any, questionKey: string) => {
        if (!questionKey || questionKey.startsWith('_')) return;
        if (!data || typeof data !== 'object') {
          this.supportInboxRows.delete(questionKey);
        } else {
          this.supportInboxRows.set(questionKey, { ...data, questionKey } as SupportInboxEntry);
        }
        this.renderSupportInbox();
        void this.refreshSupportAnsweredKeys();
      });
  }

  /**
   * docs/TODO.md K7: with fan-out delivery, more than one device can hold the same pending row
   * (master + every delegate each got their own envelope). No cross-device "claim" lock —
   * whichever device answers first publishes the signed per-entry record
   * (`techsupport-faq-entries/<key>`); treat that as "someone already answered this" and hide the
   * row rather than inviting a redundant answer.
   */
  private renderSupportInbox(): void {
    const visible = Array.from(this.supportInboxRows.values()).filter(
      (entry) => entry.status !== 'pending' || !this.supportAnsweredKeys.has(entry.questionKey),
    );
    this.uiManager.updateSupportInboxEntries(visible);
  }

  /**
   * docs/TODO.md OPEN-31: one targeted per-key read for each pending row (the old code diffed
   * against a locally cached whole bundle). Re-run on every inbox change and every relay-poll tick,
   * because a competing delegate's answer arrives over the relay, not through this inbox.
   */
  private async refreshSupportAnsweredKeys(): Promise<void> {
    if (this.supportAnsweredCheckInFlight) return;
    const apiBase = this.getBackendApiBase();
    if (!apiBase) return;
    const pending = Array.from(this.supportInboxRows.values()).filter(
      (entry) => entry.status === 'pending' && !this.supportAnsweredKeys.has(entry.questionKey),
    );
    if (pending.length === 0) return;
    this.supportAnsweredCheckInFlight = true;
    try {
      let changed = false;
      for (const row of pending) {
        const found = await fetchFaqEntryFromServer(apiBase, this.gunService.getGun(), row.questionKey);
        if (found) {
          this.supportAnsweredKeys.add(row.questionKey);
          changed = true;
        }
      }
      if (changed) this.renderSupportInbox();
    } catch {
      /* best-effort — the row simply stays visible */
    } finally {
      this.supportAnsweredCheckInFlight = false;
    }
  }

  /**
   * docs/TODO.md K5, design note §Item 5. Runs in a session authenticated as TechSupport itself
   * (holds the DM pair via K3) OR — docs/TODO.md K7 — an opted-in delegate holding a currently-
   * valid grant. One action does all four steps: sign + publish the updated FAQ bundle, deliver
   * the answer to the asker, and flip the inbox entry to answered.
   */
  private async handleAnswerSupportQuestion(input: {
    questionKey: string;
    question: string;
    answer: string;
    conversationId: string;
    askedBy: string;
  }): Promise<void> {
    if (!this.currentUser) return;
    const isMaster = this.currentUser.id === TECHSUPPORT_ROOT_USER_ID;
    const pair = this.gunService.getStoredPair();
    if (!pair?.priv || !pair.pub) {
      console.warn('[Support] Cannot answer — no keypair available on this session');
      return;
    }
    if (!isMaster) {
      // K7: re-verify live rather than trusting `this.techSupportDelegateGrant` — a stale
      // cache must never authorize an actual answer (design note "not trusted from a stale
      // cache"). Opt-in alone (without a still-valid grant) is also not enough.
      if (!this.techSupportDelegateOptedIn) return;
      let grant: TechSupportDelegateGrant | null = null;
      try {
        grant = await this.fetchOwnGrantLiveOrRelay(pair.pub);
      } catch (error) {
        // Answering remains fail-closed: retaining the grant keeps the inbox alive during a
        // network outage, but publishing a new trusted answer still requires a fresh check.
        console.warn('[Support] Cannot answer — delegate grant lookup is unavailable', error);
        return;
      }
      if (!grant) {
        console.warn('[Support] Cannot answer — delegate grant is missing, expired, or revoked');
        return;
      }
    }

    // The operator may have edited the question text (privacy — never publish the asker's raw
    // wording verbatim if it carries personal detail); the PUBLISHED entry is keyed on the
    // edited text, not the original asked text. The original questionKey is kept only for
    // flipping the right inbox row below.
    const entry = buildSupportFaqEntry({
      question: input.question,
      answer: input.answer,
      ...(isMaster ? {} : { answeredByDelegate: pair.pub }),
    });
    if (!entry) return;

    const gun = this.gunService.getGun();
    // docs/TODO.md OPEN-31: sign and publish exactly this ONE entry (O(1)) — no read-modify-write
    // of a whole-history bundle. The record goes to the hub's durable support store via HTTP: a
    // native (embedded-node) device has no generic Gun peering to the hub, and the relay is also
    // where every other delegate/asker reads it from. Awaited (not fire-and-forget) so a failed
    // publish is reported instead of silently telling the asker an unpublished answer.
    const signedEntry = await signFaqEntry(entry, pair as import('../sea-gun').GunPair & { pub: string; priv: string });
    const apiBaseForFaq = this.getBackendApiBase();
    if (apiBaseForFaq) {
      try {
        const res = await fetchWithTimeout(`${apiBaseForFaq}/api/support/faq-entries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(signedEntry),
        });
        if (!res.ok) console.warn('[Support] FAQ entry publish rejected:', res.status);
      } catch (err) {
        console.warn('[Support] FAQ entry publish failed — the answer is still delivered to the asker', err);
      }
    }
    await applyRawFaqEntry(gun, signedEntry);
    this.supportAnsweredKeys.add(input.questionKey);
    this.supportAnsweredKeys.add(entry.questionKey);

    await this.conversationService.sendMessage(
      input.conversationId,
      TECHSUPPORT_ROOT_USER_ID,
      input.answer,
      {
        otherUserId: input.askedBy,
        messageId: supportHumanAnswerMessageId(input.questionKey),
        isFromChatbot: false,
      },
    );
    this.closeSupportQuestion(input.questionKey);
    if (this.currentUser.id === TECHSUPPORT_ROOT_USER_ID) this.refreshDelegateAdminPanel();
    console.log('[Support] Answered and published', input.questionKey);
  }

  private closeSupportQuestion(questionKey: string): void {
    this.gunService.getGun().get('techsupport-inbox').get(questionKey).put({ status: 'answered' });
  }

  private async resolveMeshTalkData(talkId: string): Promise<any | null> {
    const cached = this.peerMeshService?.getCachedTalkBody(talkId);
    if (cached) return cached;
    try {
      const entry: any = getMyTalks()[talkId];
      if (entry?.fullTalk) return entry.fullTalk;
      if (entry) return entry;
    } catch {
      /* fallback below */
    }
    // 3 attempts x 150ms (450ms total) was far too short against real Gun read latency — every
    // finding tonight showed legitimate reads on real devices taking anywhere from ~800ms to
    // several seconds (see WebGunService.get()'s own 8s timeout, and the boot-path fixes this
    // session). A receiver opening a talk moments after it mesh-delivered would frequently lose
    // this race and surface "Could not load this talk yet" even though the data was genuinely
    // still in flight, not actually missing. 12 x 300ms (3.6s) gives real local Gun propagation
    // a realistic chance without hanging the UI indefinitely. The deadline keeps that budget now
    // that each local miss itself takes ~0.5 s (12 attempts alone stretched to ~11 s).
    return this.talkService.getTalkWithRetry(talkId, { attempts: 12, gapMs: 300, deadlineMs: 4_000 });
  }

  private async handleMeshTalkBody(
    payload: P2PMeshTalkBodyPayload,
    options: { suppressAutoReply?: boolean; alreadyAutoAnswered?: boolean; graphArrival?: { omit?: string[] } } = {},
  ): Promise<boolean> {
    if (!this.currentUser?.id || payload.authorId === this.currentUser.id) return false;
    const activeRoom = this.activeExchangeRoomController?.getActiveRoom();
    const currentRoomId = this.chatroomService.getCurrentChatroomId?.() || this.currentChatroomId;
    // The encrypted mailbox is pair-private but deliberately route-agnostic. Carry the room
    // boundary in the signed/encrypted Talk body too. Sender-side room switching never
    // auto-rebroadcasts pending Talks; a broadcast remains scoped to its named origin room.
    if (!roomDeliveryMatchesActiveRoom(payload, activeRoom, currentRoomId)) return false;
    // Mesh delivery deliberately re-floods the same talk-body frame to the same recipient for
    // reliability (broadcastTalk's flood-retry, plus a separate mailbox-fallback copy), so this
    // handler routinely runs several times for one logical delivery. Short-circuit once a
    // (talkId, authorId) pair has actually been ACCEPTED (see the `accepted` gate below) —
    // without this, every redundant re-delivery re-ran the full ingest+cache Gun-write path.
    // Measured under a 6-browser saturation test: ~7x redundant writes for the same 20 logical
    // deliveries, which cascaded into Gun's 12s put-ack "relaxed mode" timeout
    // (web-gun-service.ts) piling up and blew isolated-02-mixed-saturation.spec.ts's 60s budget.
    // Only marked on acceptance, not on entry: a REJECTED delivery (e.g. filtered by
    // talkFilters) keeps re-checking on each redundant copy, since eligibility could change
    // between flood attempts.
    // The content identity is part of the key: an author's in-place edit keeps the talkId, and
    // that revised body must be ingested (and offered to the chatbot) as a new talk.
    const pairKey = talkRevisionPairKey(payload.talkId, payload.authorId, payload.talkData);
    const bodyDedupeKey = `mesh-talk-body::${pairKey}`;
    if (this.processedTalkResponseKeys.has(bodyDedupeKey)) return true;
    if (payload.authorEpub) this.gunService.rememberRosterEpub(payload.authorId, payload.authorEpub);
    const talkData = {
      ...payload.talkData,
      id: payload.talkId,
      authorId: payload.authorId,
      authorName: payload.authorName,
      ...(payload.authorEpub ? { authorEpub: payload.authorEpub } : {}),
    };
    if (this.isTalkExpiredForDelivery(talkData)) return false;
    // R-f step 7: Gun talks/* mirror removed — receiver talk bodies are cached in
    // PeerMeshService.talkBodies (mesh body cache) and in the incoming-talk cluster
    // local store. The Gun mirror was the only remaining talks/* write on the receiver side.
    // Apply intake/age filtering BEFORE surfacing the talk in the UI. Mesh room
    // broadcasts reach every member, so age-gated/filtered talks must be rejected
    // here or they leak into the incoming-cluster UI (e.g. an adult talk shown to a
    // not-yet-age-verified receiver). Pass the current room as the delivery hint so
    // the receiver-side membership poll (flaky under Gun lag in e2e) is skipped.
    const accepted = await this.ingestIncomingTalkAnnouncement(
      payload.talkId,
      payload.authorId,
      payload.authorName || 'Unknown',
      talkData,
      {
        ...(this.currentChatroomId ? { deliveryChatroomId: this.currentChatroomId } : {}),
        ...(options.graphArrival ? { graphArrival: options.graphArrival } : {}),
      },
    );
    if (!accepted) return false;
    this.processedTalkResponseKeys.add(bodyDedupeKey);
    this.peerMeshService?.cacheTalkBody(payload.talkId, talkData);
    // OPEN-45: same content already answered from this author → refresh that copy in place.
    const silentUpdate = applyTalkRevisionToAnsweredCopy(talkData, payload.authorId);
    const chatbotDecision = silentUpdate ? undefined : await this.chatbotReplyDecision(payload.talkId, talkData, payload.authorId);
    const notice = {
      silentUpdate,
      autoAnsweredByChatbot: options.alreadyAutoAnswered === true
        || (!options.suppressAutoReply && !!chatbotDecision && chatbotWillAct(chatbotDecision)),
      id: payload.talkId,
      title: String(payload.title || (talkData as any).title || 'Talk'),
      authorName: payload.authorName || 'Unknown',
      type: (talkData as any).type,
      questionCount: Array.isArray((talkData as any).questions) ? (talkData as any).questions.length : payload.questionCount,
      timestamp: new Date().toISOString(),
      isOwnTalk: false,
      fullTalk: talkData,
    };
    this.uiManager.displayIncomingTalk(notice);
    if (!options.suppressAutoReply) {
      void notifyIfChatbotFailed(this.chatbotReplyEffects.reply({
        talkId: payload.talkId, talkData, authorId: payload.authorId, authorName: payload.authorName || 'Unknown',
      }, chatbotDecision), notice, (talk) => this.uiManager.displayIncomingTalk(talk),
      (error) => console.warn('🤖 Chatbot auto-reply failed:', error));
    }
    return true;
  }

  private async handleMeshTalkResponse(
    payload: P2PMeshTalkResponsePayload,
    context: {
      collectionSessionId?: string;
      /** A graph answer arrives readable (decrypted by the core from our pair log). */
      answers?: any[];
      talkVersionId?: string;
      responderName?: string;
      isChatbotResponse?: boolean;
    } = {},
  ): Promise<void> {
    await this.responseIngestEffects.ingest(payload, context);
  }

  /**
   * Local-only, conversationId-keyed record of which of MY OWN deal-eligible talks a given
   * conversation actually formed/updated through — written synchronously, on this device only,
   * at the exact moment `handleMeshTalkResponse` (as the talk's AUTHOR) turns an incoming answer
   * into a match and creates/refreshes the conversation for it. Deliberately NOT derived from the
   * conversation record's `talkId`/`relatedTalkIds`: those are recomputed by
   * `WebConversationService.createConversation` from a fresh read of the SHARED Gun conversation
   * node, and bidirectional exchange means both participants can call `createConversation` for
   * the same pair within moments of each other — whichever call's Gun write lands last silently
   * overwrites the other's contribution, so `relatedTalkIds` can end up missing my own talkId
   * entirely even on my own device. This map has no such race: it's a plain synchronous
   * localStorage write made right where `payload.talkId` is already known to be MY OWN talk.
   *
   * docs/TODO.md §JJ residual gap, closed: also called from `submitTalkResponsePairDirect` (as
   * the talk's RESPONDER, including via the chatbot's auto-reply), where `talkId` is instead
   * resolved indirectly via `resolveResponderSourceTalkIdForAnswers` — chatbot memory taught by
   * self-answering that specific one of my own talks — rather than being already known the way
   * the author-side call sites above know it.
   */
  private recordMyDealTalkForConversation(conversationId: string, talkId: string, talkData: any): void {
    if (!conversationId || !talkId || !isDealEligibleTalk(talkData)) return;
    // Kept in the device core (OPEN-91 P3). When it is missing, maybeFinalizeConfirmedDeal falls
    // back to disabling every outstanding deal-eligible talk.
    dealTalkByConversationView.set({ [conversationId]: talkId });
  }

  private myDealTalkForConversation(conversationId: string): string | undefined {
    const talkId = dealTalkByConversationView.get(conversationId);
    return typeof talkId === 'string' && talkId ? talkId : undefined;
  }

  /**
   * Records the content-hash "need" a deal-eligible conversation formed through
   * (`buildTalkIdentityKey`, the same content-hash already used elsewhere for talk dedup) —
   * local-only, keyed by conversationId, mirroring `recordMyDealTalkForConversation` above.
   *
   * This is what lets `maybeFinalizeConfirmedDeal` group conversations across DIFFERENT
   * authors' talkIds (docs/TODO.md §JJ "known gap": two drivers with independently-authored but
   * identically-worded listings both reach the same passenger — my conversation with each has a
   * different `talkId`, but the SAME content-hash, since `buildTalkIdentityKey` normalizes and
   * hashes question/answer text, not identity). Recorded for every deal-eligible conversation
   * regardless of which side of the match I was on (author or responder), since the "need" this
   * describes is the matched CONTENT, not who authored it.
   */
  private recordConversationNeedKey(conversationId: string, talkData: any): void {
    if (!conversationId || !isDealEligibleTalk(talkData)) return;
    // Kept in the device core (OPEN-91 P3); when missing, maybeFinalizeConfirmedDeal has nothing
    // to group by, the same fallback as the sibling deal-talk map.
    needKeyByConversationView.set({ [conversationId]: buildTalkIdentityKey(talkData) });
  }

  /** Every conversationId → needKey pair recorded so far (see recordConversationNeedKey). */
  private allConversationNeedKeys(): Record<string, string> {
    return needKeyByConversationView.all();
  }

  /**
   * Runs once a conversation's `dealConfirmedBy` includes BOTH participants — called both from
   * the local `confirmDeal` click handler and (idempotently) whenever a synced conversation
   * record shows the same thing, since "both confirmed" can become true on EITHER participant's
   * device depending on who clicks second, and each side only has the context to run its own
   * half of the finalization (only the talk's own author has a talk to disable).
   *
   * Narrows to the specific talk of mine `recordMyDealTalkForConversation` recorded for this
   * conversationId, so confirming one deal leaves my OTHER simultaneous listings untouched.
   * Falls back to disabling ALL of my outstanding created deal-eligible talks only when this
   * conversation never went through that recording at all — the case where my own broadcast was
   * never the one that produced this specific match (see that method's doc comment), so there is
   * no more specific candidate to narrow to.
   *
   * Landed 2026-09-14 (docs/TODO.md §JJ "known gap"): once my own talk(s) are disabled above,
   * also mark OTHER of my open conversations as "no longer available" — LOCAL-only, on THIS
   * device (cross-device notification to those other candidates' own devices isn't wired yet,
   * a separate, still-real gap). Two grouping rules, since "other candidates" can come from
   * either side of a match:
   *   1. Same talkId (`markOtherDealConversationsEnded`) — several responders matched the ONE
   *      talk I authored; disabling it above doesn't retroactively flag their already-open
   *      conversations.
   *   2. Same content-hash "need" (`markConversationsSupersededByIds`, `recordConversationNeedKey`)
   *      — the cross-author case (e.g. two drivers with independently-authored but identically-
   *      worded listings both reaching me): different talkIds, so rule 1 can't find them, but
   *      `buildTalkIdentityKey` hashes the matched CONTENT, which is identical either way.
   */
  /**
   * Conversations this app instance has observed as mutually confirmed. Keep the protection for
   * the rest of the session: disabling either participant's talk emits retractions over several
   * asynchronous paths (local cascade, mesh, and mailbox), so a temporary synchronous guard can
   * disappear before a delayed retraction arrives. The persisted conversation record remains the
   * cross-session source of truth; this set closes stale-record races within the active session.
   */
  private readonly mutuallyConfirmedConversationIds = new Set<string>();

  private maybeFinalizeConfirmedDeal(dealConfirmedBy: string[], otherUserId?: string, conversationId?: string): void {
    if (!this.currentUser?.id || !otherUserId) return;
    // The plan is the core's (src/core/deal-finalization.ts); this carries it out. A repeat call
    // (the click, then its sync echo) plans the same recorded Talk again and changes nothing more.
    const plan = planDealFinalization({
      myId: this.currentUser.id,
      otherUserId,
      dealConfirmedBy,
      ...(conversationId ? { conversationId } : {}),
      myTalks: getMyTalks(),
      ...(conversationId && this.myDealTalkForConversation(conversationId) ? { recordedTalkId: this.myDealTalkForConversation(conversationId)! } : {}),
      needKeys: this.allConversationNeedKeys(),
      isDealEligible: (talk) => isDealEligibleTalk(talk),
    });
    if (!plan) return;
    const talkIdsToDisable = plan.talkIdsToDisable;

    // `setTalkDisabled(talkId, true)` floods a hard-retraction event
    // (talk-broadcast-toggle.ts emits 'retractTalk'), which `handleRetractTalk` handles by
    // RE-READING `getMyConversations()` and re-deriving "is this conversation's deal already
    // mutually confirmed" from `conv.dealConfirmedByJson` — a fresh read of the exact
    // localStorage snapshot `applyDealConfirmedBy` just wrote, moments ago, in the same
    // synchronous call stack. That re-derivation is a real gap: an interleaved Gun-sync echo
    // for the SAME conversation record (e.g. an unrelated lastActivity heartbeat) landing
    // between that write and this read can transiently overwrite dealConfirmedByJson with a
    // stale value, silently withdrawing the very conversation just finalized — reproduced once
    // in real `test:all` runs under heavy concurrent load. Registering this conversationId as
    // mutually confirmed up front removes the dependency on that re-read for both the immediate
    // cascade and delayed mesh/mailbox retractions. The guard deliberately lasts for the session:
    // a finalized successful deal must never be retroactively invalidated by its source talk's
    // later retraction.
    if (conversationId) this.mutuallyConfirmedConversationIds.add(conversationId);
    for (const talkId of talkIdsToDisable) {
      this.uiManager.setTalkDisabled(talkId, true);
    }

    const changedAt = new Date().toISOString();
    // Rule 1: other responders who matched the SAME talk of mine.
    for (const talkId of talkIdsToDisable) {
      this.uiManager.markOtherDealConversationsEnded(talkId, otherUserId, changedAt);
    }
    // Rule 2: other of my conversations matched on the SAME content-hash "need", regardless of
    // which different author's talkId produced them.
    if (plan.supersededConversationIds.length > 0) {
      this.uiManager.markConversationsSupersededByIds(plan.supersededConversationIds, changedAt);
    }
  }

  /**
   * Step 10 (author side): hard retraction on delete or tag-uncheck.
   *
   * 1. Emit TALK_RETRACTED to the audit ledger.
   * 2. A deletion event, kept in my graph and sent to everyone who got the Talk over a graph link
   *    (OPEN-106); answers given before it are discarded.
   * 3. Tear down the author's own conversation view (if matched).
   */
  private async handleRetractTalk(talkId: string, retractedAt: number, deleted: boolean): Promise<void> {
    if (!this.currentUser?.id) return;
    const authorId = this.currentUser.id;
    const talkData = await this.resolveMeshTalkData(talkId);
    const attachments = this.getTalkAttachmentsForShare(talkData);
    // The Talk's files go with it, unless it is on again by now, or a confirmed deal's chat (which
    // survives the retraction, below) shows them.
    if ((deleted || getMyTalks()[talkId]?.disabled) && !Object.entries(this.uiManager.getMyConversations() as Record<string, any>).some(([id, conv]) =>
      conversationReferencesTalk(conv, talkId) && (this.mutuallyConfirmedConversationIds.has(id) || isDealMutuallyConfirmed(conv, authorId, String(conv?.otherUserId || ''))))) {
      void this.contentNodeService.unpinTalkAttachments(talkId, { keep: !deleted, attachments });
    }

    // 1. Emit audit ledger event.
    this.ledgerEmit(InteractionKind.TALK_RETRACTED, { talkId, retractedAt });

    // 2. OPEN-106: the deletion event, in my graph and to everyone who got this Talk over a link.
    if (!this.graphLinks?.isRunning()) await this.startGraphLinks();
    if (this.coreRequest) {
      void this.coreRequest({ name: 'graph.retract', talkId })
        .then(() => { this.scheduleStatsViewsRefresh(); return refreshExchangeState(); })
        .catch((err) => console.warn('[Retraction] graph deletion failed (non-fatal):', err));
    }

    // 3. Author side: tear down any conversations derived from this talkId.
    //
    // Skips a conversation whose deal is ALREADY mutually confirmed (§JJ): this same
    // retraction fires as a SIDE EFFECT of maybeFinalizeConfirmedDeal's fallback disabling
    // ALL of my active deal-eligible talks when I confirmed as a RESPONDER (no specific talk
    // was recorded to narrow to — see that method's doc comment). Reproduced directly: a
    // passenger who also authored her own "looking for a ride" request, confirming a deal
    // with one driver, would have THAT OWN request disabled by the fallback — and without this
    // guard, tearing it down here would immediately withdraw the very conversation she just
    // confirmed, undoing the deal on her own device seconds after finalizing it. A finalized,
    // mutually-confirmed match is a successful outcome, not an abandoned one; retracting the
    // broadcast that produced it must never retroactively invalidate it.
    const allConversations = this.uiManager.getMyConversations() as Record<string, any>;
    for (const [conversationId, conv] of Object.entries(allConversations)) {
      if (conversationReferencesTalk(conv, talkId)) {
        const otherUserId = String((conv as any).otherUserId || '');
        if (this.mutuallyConfirmedConversationIds.has(conversationId)) continue;
        if (isDealMutuallyConfirmed(conv, authorId, otherUserId)) continue;
        this.uiManager.markConversationWithdrawn(
          otherUserId,
          talkId,
          retractedAt,
        );
        if (conversationId && otherUserId && otherUserId !== authorId) {
          await this.markSharedAttachmentLinksDead({
            talkId,
            authorId,
            conversationPeerId: otherUserId,
            conversationId,
            attachments,
            retractedAt,
          });
        }
      }
    }
  }

  /**
   * Step 10 (responder side): the author deleted a Talk I had (a graph deletion event, applied once
   * from their log; the graph keeps it, `ix/deleted`).
   *
   * 1. Surface "match gone" notice to UI.
   * 2. Mark any conversations for this talkId::authorId as withdrawn.
   */
  private async handleMeshTalkRetracted(payload: P2PMeshTalkRetractedPayload): Promise<void> {
    if (!this.currentUser?.id) return;
    // authorId check is already done in PeerMeshService.handleLocalFrame before firing this callback.

    // What it changes is the core's (src/core/retraction.ts); read before the tombstone is written.
    const receipt = planRetractionReceipt({
      talkId: payload.talkId,
      authorId: payload.authorId,
      myId: this.currentUser.id,
      conversations: this.uiManager.getMyConversations() as Record<string, any>,
      confirmedThisSession: this.mutuallyConfirmedConversationIds,
    });
    void refreshExchangeState();

    // 1. Say so where a match goes with it; any other Talk just leaves the list (one I erased is in none).
    if (receipt.withdraw) this.uiManager.showNotification(this.uiManager.formatTalkRemovedByPeer(payload.authorId), 'info');
    void this.contentNodeService.unpinTalkAttachments(payload.talkId);

    // 2. Mark any conversation involving this talkId as withdrawn — unless our own deal on it
    // is already mutually confirmed (see handleRetractTalk's matching guard/comment: a
    // finalized match is a successful outcome, never retroactively invalidated by the
    // retraction that produced it).
    if (receipt.withdraw) {
      this.uiManager.markConversationWithdrawn(payload.authorId, payload.talkId, payload.retractedAt);
    }
  }

  /** docs/TODO.md OPEN-29: keeps the local recovery-anchor cache verified/fresh, the same way
   * the FAQ bundle and delegate-grant caches already do — a compromised-key incident needs this
   * device to learn about a revocation/next-anchor without waiting for a reload. */
  private subscribeToTechSupportRecoveryAnchor(): void {
    if (this.techSupportRecoveryAnchorUnsubscribe) return;
    // Seed instantly from the local monotonic cache (no Gun round trip needed) so the master's
    // own recovery banner (docs/TODO.md OPEN-29) doesn't wait on the live subscription below to
    // paint an incident that already happened in an earlier session. Routed through
    // refreshDelegateAdminPanel rather than a direct currentUser check here — this method runs
    // early in boot, often before `currentUser` itself has resolved, so a one-shot guarded push
    // right here can silently miss the only time Gun's `.on()` ever delivers an unchanged record.
    this.refreshDelegateAdminPanel();
    const gun = this.gunService.getGun();
    this.techSupportRecoveryAnchorUnsubscribe = subscribeToRecoveryAnchor(gun, (record) => {
      console.warn(
        `[TechSupport recovery] anchor updated: reason="${record.reason}" ` +
        `revokedDm=${record.revokedDmPubs.length} revokedAnnouncement=${record.revokedAnnouncementPubs.length} ` +
        `nextDm=${record.nextDmPub ?? 'unchanged'} nextAnnouncement=${record.nextAnnouncementPub ?? 'unchanged'}`,
      );
      // docs/TODO.md OPEN-29: surface this to the master operator, not just the console — a
      // compromised-key incident shouldn't depend on someone having devtools open.
      this.refreshDelegateAdminPanel();
      // A recovery update changes which authors verify as TechSupport — re-render so a
      // newly-trusted (or newly-untrusted) message reflects it without a reload.
      this.uiManager.rerenderOpenConversation();
    });
  }

  /**
   * docs/TODO.md K7, design note "Extending the trust check": keeps the local delegate-grant
   * cache verified/fresh for every session (master, delegates, and ordinary askers all need it —
   * an asker's client must be able to verify a delegate-signed FAQ bundle/answer, and the master
   * needs the live roster for its Delegates panel).
   */
  private subscribeToTechSupportDelegateGrants(): void {
    if (this.techSupportDelegateGrantsUnsubscribe) return;
    const gun = this.gunService.getGun();
    this.techSupportDelegateGrantsUnsubscribe = subscribeToDelegateGrants(gun, (grant) =>
      this.handleVerifiedDelegateGrant(grant),
    );
  }

  /** Shared by the live Gun subscription above and the HTTP relay poll below (K7 follow-on) —
   * either one learning about a grant update should have the exact same effect. */
  private handleVerifiedDelegateGrant(grant: TechSupportDelegateGrant): void {
    if (this.currentUser?.id === TECHSUPPORT_ROOT_USER_ID) {
      this.refreshDelegateAdminPanel();
      if (!grant.viaJson) this.maybeWarnDelegateGrantExpiringSoon(grant, false);
      return;
    }
    // An ordinary user's OWN grant can arrive/change mid-session (issued or revoked while
    // they're already online) — re-derive eligibility immediately rather than requiring a
    // reload, matching the design note's "on boot (or on a slow poll)" allowance with the
    // stronger live version this subscription already gives every other session for free.
    const ownPub = this.gunService.getStoredPair()?.pub;
    if (!ownPub) return;
    // My helpers, when I may invite; and the person who invited me: their right is mine.
    if (grant.masterPub === ownPub) {
      this.refreshDelegateRoster();
      this.maybeWarnDelegateGrantExpiringSoon(grant, false);
    }
    if (grant.delegatePub === ownPub || grant.delegatePub === this.techSupportDelegateGrant?.masterPub) void this.checkOwnDelegateEligibility();
  }

  /**
   * docs/TODO.md K7 follow-on: `fetchGrantLive`'s whole point is "don't trust a stale cache,"
   * so it deliberately does a live Gun `.once()` read rather than consulting the cache the relay
   * poll populates. On a native (embedded-node) device that live Gun read has the exact same
   * "no generic peering to the hub" blind spot as everything else here — found the hard way via
   * a real-hardware test (09-android-techsupport-delegate-answers) where the relay poll had
   * already cached Honor's grant, yet the opt-in toggle still never appeared, because this
   * deliberately-live check ignored that cache. Falls back to the same explicit-HTTP relay,
   * still a live fetch (not the cache), just one that actually reaches a native device's session.
   */
  private async fetchOwnGrantLiveOrRelay(pub: string): Promise<TechSupportDelegateGrant | null> {
    const live = await fetchGrantLive(this.gunService.getGun(), pub);
    // `fetchGrantLive` returns only a signature-verified, monotonic record. A present but revoked
    // or expired record is therefore an authoritative denial and must win immediately, even if
    // the HTTP relay is unavailable. Only an absent/timed-out Gun read falls through to HTTP.
    if (live) return isCurrentDelegateGrant(live) ? live : null;
    const grants = await fetchDelegateGrantsFromServer(this.getBackendApiBase());
    const relayed = grants.find((grant) => grant.delegatePub === pub) ?? null;
    return isCurrentDelegateGrant(relayed) ? relayed : null;
  }

  private techSupportRelayPollTimer: ReturnType<typeof setInterval> | undefined;
  private techSupportRelayPollInFlight = false;
  private techSupportTargetedInviteCheckedAt = 0;

  /**
   * docs/TODO.md K7 follow-on: a native (embedded-node) device has no generic Gun peering to the
   * hub (embedded-node.ts dials it "for discovery only"), so the two live Gun subscriptions above
   * never fire there — found via a real-hardware test (09-android-techsupport-delegate-answers)
   * where a real Honor phone's signed delegate request never reached the master at all. This
   * poll is the read-side half of the fix: every session (master, delegate, or ordinary asker;
   * browser or native) periodically pulls the delegate roster and FAQ bundle through the new
   * explicit-HTTP relay routes and feeds them through the exact same verify+cache+react path a
   * live Gun push would. Cheap and infrequent enough not to matter next to this app's existing
   * 10-30s presence heartbeats.
   */
  private startTechSupportDelegateRelayPolling(): void {
    if (this.techSupportRelayPollTimer) return;
    const tick = async (): Promise<void> => {
      if (this.techSupportRelayPollInFlight) return;
      this.techSupportRelayPollInFlight = true;
      try {
        const apiBase = this.getBackendApiBase();
        if (!apiBase) return;
        const grants = await fetchDelegateGrantsFromServer(apiBase);
        for (const grant of grants) this.handleVerifiedDelegateGrant(grant);
        // Targeted (remote) delegate invites: candidates look for one addressed to them, the
        // master looks for the resulting requests. Slower cadence (~30s) — invites last days.
        if (Date.now() - this.techSupportTargetedInviteCheckedAt >= 30_000) {
          this.techSupportTargetedInviteCheckedAt = Date.now();
          await this.checkIncomingTargetedDelegateInvite(apiBase);
          await this.pollDelegateInviteRequests(apiBase, [...this.targetedDelegateInvites.values()]);
        }
        // An invite code lives 5 minutes, and a phone gets no Gun push of the answer.
        if (this.pendingDelegateInvite) await this.pollDelegateInviteRequests(apiBase, [this.pendingDelegateInvite]);
        // docs/TODO.md OPEN-31: no whole-FAQ poll any more — an asker's answer message carries its
        // own signed record. Only operator sessions have FAQ state to refresh: hide pending rows a
        // competing delegate already answered, and (master) refresh the "Delegate activity" audit
        // list, which is a capped server listing so it runs on a slower cadence (~10s, master only).
        if (this.currentUser && this.isTechSupportOperatorSession()) void this.refreshSupportAnsweredKeys();
        if (this.delegateIssuer() && this.techSupportAdminPanelTick++ % 2 === 0) this.refreshDelegateAdminPanel();
        // docs/TODO.md OPEN-29: same native-device gap, one layer up — a recovery anchor is
        // arguably the most urgent thing a stuck native client needs to learn during an incident.
        await fetchRecoveryAnchorFromServer(apiBase);
      } catch {
        /* best-effort — the live Gun subscriptions above still cover browser-to-browser sync */
      } finally {
        this.techSupportRelayPollInFlight = false;
      }
    };
    void tick();
    // Delegate grants and the recovery anchor change only during an incident (OPEN-73): an
    // ordinary session reads them every 15 s; operators, who answer and audit, every 5 s.
    this.techSupportRelayPollTimer = setInterval(throttleWhileHidden(() => void tick(), 120_000, {
      visibleMs: () => (this.currentUser && (this.isTechSupportOperatorSession() || this.delegateIssuer()) ? 0 : 15_000),
    }), 5_000);
  }

  private stopTechSupportDelegateRelayPolling(): void {
    if (this.techSupportRelayPollTimer) clearInterval(this.techSupportRelayPollTimer);
    this.techSupportRelayPollTimer = undefined;
  }

  private static readonly DELEGATE_EXPIRY_WARNING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

  /**
   * K7 follow-on (lifecycle): warns once per grant per session when it's within 7 days of expiry
   * and not revoked — `delegateExpiryWarned` keeps a re-render or the next live grant update from
   * re-firing the same warning. `forSelf` picks the delegate's own first-person message vs. the
   * master's per-delegate roster message.
   */
  private maybeWarnDelegateGrantExpiringSoon(grant: TechSupportDelegateGrant, forSelf: boolean): void {
    if (grant.revokedAt) return;
    const remaining = new Date(grant.expiresAt).getTime() - Date.now();
    if (remaining <= 0 || remaining > IinPublicApp.DELEGATE_EXPIRY_WARNING_WINDOW_MS) return;
    if (this.delegateExpiryWarned.has(grant.delegatePub)) return;
    this.delegateExpiryWarned.add(grant.delegatePub);
    const days = Math.max(1, Math.ceil(remaining / (24 * 60 * 60 * 1000)));
    const message = forSelf
      ? this.uiManager.formatDelegateGrantExpiringSoonSelf(days)
      : this.uiManager.formatDelegateGrantExpiringSoonOther(grant.label || grant.delegateUserId, days);
    this.uiManager.showNotification(message, 'warning', { persistent: true });
  }

  /**
   * docs/TODO.md K7: true for the master session (holds the DM pair, identity IS the root id) or
   * an ordinary user who has both a currently-valid grant for their OWN pub AND has explicitly
   * opted in (holding a grant never silently activates delegate mode — the person must accept).
   */
  private isTechSupportOperatorSession(): boolean {
    if (this.currentUser?.id === TECHSUPPORT_ROOT_USER_ID) return true;
    return this.techSupportDelegateOptedIn && isCurrentDelegateGrant(this.techSupportDelegateGrant);
  }

  /**
   * Who may appoint helpers here: the root key's holder, or a helper whose own running grant says "may
   * invite" (owner 2026-12-25). `own` is that grant; what they give ends with it.
   */
  private delegateIssuer(): { pair: { pub: string; priv: string }; own?: TechSupportDelegateGrant } | null {
    const pair = this.gunService.getStoredPair() as import('../sea-gun').GunPair | undefined;
    if (!this.currentUser || !pair?.priv || !pair.pub) return null;
    if (this.currentUser.id === TECHSUPPORT_ROOT_USER_ID) return { pair };
    const own = this.techSupportDelegateGrant;
    return own?.mayInviteSince && isCurrentDelegateGrant(own) ? { pair, own } : null;
  }

  /** Tells the Settings page what my own grant allows. */
  private showOwnDelegateGrant(): void {
    const grant = this.techSupportDelegateGrant;
    this.uiManager.setTechSupportDelegateEligibility(!!grant, grant?.label || '', this.techSupportDelegateOptedIn);
    this.uiManager.setTechSupportDelegateMayInvite(!!this.delegateIssuer()?.own);
    if (this.delegateIssuer()?.own) this.refreshDelegateRoster();
  }

  private loadDelegateOptInFromStorage(): boolean {
    try {
      return settingsStorage.getItem(IinPublicApp.DELEGATE_OPT_IN_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private persistDelegateOptIn(optedIn: boolean): void {
    try {
      if (optedIn) settingsStorage.setItem(IinPublicApp.DELEGATE_OPT_IN_STORAGE_KEY, '1');
      else settingsStorage.removeItem(IinPublicApp.DELEGATE_OPT_IN_STORAGE_KEY);
    } catch {
      /* best-effort persistence only */
    }
  }

  /**
   * docs/TODO.md K7: an ordinary (non-master) user checks, on boot, whether the master has issued
   * THEM a currently-valid grant — a **live** Gun read (not the local cache), since this decides
   * whether to unlock a capability, not merely how to render a message. Holding a valid grant only
   * ever surfaces an opt-in prompt; it never silently enables delegate mode.
   */
  private async checkOwnDelegateEligibility(): Promise<void> {
    if (!this.currentUser || this.currentUser.id === TECHSUPPORT_ROOT_USER_ID) return;
    const pair = this.gunService.getStoredPair();
    if (!pair?.pub) return;
    let grant: TechSupportDelegateGrant | null;
    try {
      grant = await this.fetchOwnGrantLiveOrRelay(pair.pub);
    } catch (error) {
      // OPEN-107: an aborted/failed relay request is not a revocation. Retain the newest verified
      // grant from this session or the monotonic local cache, while still applying expiry locally.
      const retained = this.techSupportDelegateGrant?.delegatePub === pair.pub
        ? this.techSupportDelegateGrant
        : readCachedDelegateGrant(pair.pub);
      if (isCurrentDelegateGrant(retained)) {
        const validRetained = retained as TechSupportDelegateGrant;
        this.techSupportDelegateGrant = validRetained;
        this.techSupportDelegateOptedIn = this.loadDelegateOptInFromStorage();
        this.showOwnDelegateGrant();
        if (this.techSupportDelegateOptedIn) this.subscribeToSupportInboxIfTechSupport();
      } else {
        this.techSupportDelegateGrant = null;
        this.techSupportDelegateOptedIn = false;
        this.showOwnDelegateGrant();
      }
      console.warn('[Support] Delegate grant lookup unavailable — retained last verified state', error);
      return;
    }
    this.techSupportDelegateGrant = grant;
    this.techSupportDelegateOptedIn = !!grant && this.loadDelegateOptInFromStorage();
    this.showOwnDelegateGrant();
    if (grant) this.maybeWarnDelegateGrantExpiringSoon(grant, true);
    if (this.isTechSupportOperatorSession()) this.subscribeToSupportInboxIfTechSupport();
  }

  /** docs/TODO.md K7: the Me-tab opt-in toggle — never auto-enabled by merely holding a grant. */
  private async handleToggleTechSupportDelegateOptIn(nextOptedIn: boolean): Promise<void> {
    if (nextOptedIn) {
      // Re-verify live rather than trusting the boot-time check — the grant could have been
      // revoked since (design note's "re-verified at answer time, not a stale cache" discipline).
      const pair = this.gunService.getStoredPair();
      let grant: TechSupportDelegateGrant | null = null;
      try {
        grant = pair?.pub ? await this.fetchOwnGrantLiveOrRelay(pair.pub) : null;
      } catch (error) {
        // Leave the existing eligibility and opt-in state untouched. A retry can succeed when
        // connectivity returns; a transport failure must not masquerade as revocation.
        console.warn('[Support] Cannot refresh delegate grant while the relay is unavailable', error);
        return;
      }
      if (!grant) {
        this.techSupportDelegateGrant = null;
        this.techSupportDelegateOptedIn = false;
        this.showOwnDelegateGrant();
        return;
      }
      this.techSupportDelegateGrant = grant;
    }
    this.techSupportDelegateOptedIn = nextOptedIn;
    this.persistDelegateOptIn(nextOptedIn);
    this.showOwnDelegateGrant();
    if (nextOptedIn) this.subscribeToSupportInboxIfTechSupport();
  }

  /** docs/TODO.md K7: issue or re-issue a grant (the root key's holder, or a helper who may invite). */
  private async handleIssueTechSupportDelegate(input: DelegateIssueInput): Promise<void> {
    const issuer = this.delegateIssuer();
    const delegateUserId = input.delegateUserId.trim();
    if (!issuer || !delegateUserId) return;
    // Approving a pending request: its signed candidatePub is already in hand, so skip the public
    // user lookup (a network read that ran past the panel's refresh window under load).
    const delegatePub = this.delegateRequestsCache.find((r) => r.candidateUserId === delegateUserId)?.candidatePub
      || (await this.gunService.getPublicUser(delegateUserId))?.pub;
    if (!delegatePub || delegatePub === issuer.pair.pub) {
      console.warn('[Support] Cannot issue delegate grant — no such user id', delegateUserId);
      return;
    }
    const ttlMs = Math.min(Math.max(input.ttlDays, 1) * 24 * 60 * 60 * 1000, DELEGATE_GRANT_MAX_TTL_MS) || DELEGATE_GRANT_DEFAULT_TTL_MS;
    const expiresAt = input.expiresAt ?? new Date(Date.now() + ttlMs).toISOString();
    const grant = await signDelegateGrant({
      delegatePub, delegateUserId, label: input.label,
      ...(issuer.own ? helperGrantTerms(issuer.own, expiresAt) : { expiresAt }),
      ...(!issuer.own && input.mayInvite ? { mayInviteSince: mayInviteSinceFor(readCachedDelegateGrant(delegatePub)) } : {}),
    }, issuer.pair);
    await this.writeDelegateGrant(grant);
    this.clearMatchingDelegateRequest(delegatePub);
  }

  /** K7 follow-on: once a pending request has been approved (issued), it no longer needs review —
   * drop it from the panel's local cache and best-effort clear its Gun soul. Never throws: a
   * failed cleanup just leaves a harmless already-approved request visible until it ages out. */
  private clearMatchingDelegateRequest(delegatePub: string): void {
    const match = this.delegateRequestsCache.find((r) => r.candidatePub === delegatePub);
    if (!match) return;
    this.delegateRequestsCache = this.delegateRequestsCache.filter((r) => r.requestId !== match.requestId);
    // The invitation is used up: asking the hub for its answer again would bring the request back.
    if (this.pendingDelegateInvite?.requestId === match.requestId) this.pendingDelegateInvite = null;
    if (this.targetedDelegateInvites.delete(match.requestId)) this.persistTargetedDelegateInvites();
    this.uiManager.updateTechSupportDelegateRequests(this.delegateRequestsCache);
    try {
      let ref = this.gunService.getGun().get(delegateRequestPath(match.requestId)[0]);
      for (const segment of delegateRequestPath(match.requestId).slice(1)) ref = ref.get(segment);
      ref.put(null);
    } catch {
      /* best-effort cleanup only */
    }
  }

  /** docs/TODO.md K7: revoke by republishing the same soul with `revokedAt` set; a helper who may invite only what they gave. */
  private async handleRevokeTechSupportDelegate(delegatePub: string): Promise<void> {
    const issuer = this.delegateIssuer();
    if (!issuer) return;
    // A phone gets no answer over Gun; its list comes from the hub.
    const existing = (await fetchGrantLive(this.gunService.getGun(), delegatePub)) ?? readCachedDelegateGrant(delegatePub);
    if (!existing || existing.revokedAt || Date.parse(existing.expiresAt) <= Date.now()) return;
    if (issuer.own && existing.masterPub !== issuer.pair.pub) return;
    const grant = await signDelegateGrant(
      {
        delegatePub,
        delegateUserId: existing.delegateUserId,
        label: existing.label,
        expiresAt: existing.expiresAt,
        issuedAt: existing.issuedAt,
        revokedAt: new Date().toISOString(),
        ...(issuer.own ? { viaJson: existing.viaJson } : {}),
      },
      issuer.pair,
    );
    await this.writeDelegateGrant(grant);
  }

  private async writeDelegateGrant(grant: TechSupportDelegateGrant): Promise<void> {
    const apiBase = this.getBackendApiBase();
    if (apiBase) await publishDelegateGrantToServer(apiBase, grant);
    let ref = this.gunService.getGun().get(delegateGrantPath(grant.delegatePub)[0]);
    for (const segment of delegateGrantPath(grant.delegatePub).slice(1)) ref = ref.get(segment);
    ref.put(grant);
    // Our own freshly signed grant: cache it now (same verify + rollback rules as any received
    // grant) so the roster shows it at once instead of after the Gun echo / 5 s relay poll.
    await applyRawDelegateGrant(grant);
    this.refreshDelegateAdminPanel();
  }

  /** docs/TODO.md K7: pushes the current roster + delegate-answered FAQ entries to the master's Delegates panel.
   * Also pushes the latest known recovery-anchor record (OPEN-29) — called from every point in the
   * lifecycle where the master's own identity is confirmed, unlike the live Gun subscription
   * (subscribeToTechSupportRecoveryAnchor) alone, which can fire before `currentUser` resolves at
   * boot and would otherwise never re-deliver the same unchanged record afterward. */
  private refreshDelegateAdminPanel(): void {
    const issuer = this.delegateIssuer();
    if (!issuer) return;
    this.refreshDelegateRoster();
    if (!issuer.own) this.uiManager.updateTechSupportRecoveryAnchor(readCachedRecoveryAnchor());
    const apiBase = this.getBackendApiBase();
    if (!apiBase) return;
    void fetchRecentFaqEntriesFromServer(apiBase, this.gunService.getGun(), 200).then((entries) => {
      const mine = new Set(this.delegateRoster().map((grant) => grant.delegatePub));
      this.uiManager.updateDelegateActivity(entries
        .filter((e) => !!e.answeredByDelegate && (!issuer.own || mine.has(e.answeredByDelegate))).map(faqEntryOf));
    });
  }

  /** Everyone for the root key's holder; a helper who may invite sees the people they invited. */
  private delegateRoster(): TechSupportDelegateGrant[] {
    const own = this.delegateIssuer()?.own;
    return readCachedDelegateGrants().filter((grant) => !own || grant.masterPub === own.delegatePub);
  }

  private refreshDelegateRoster(): void {
    this.uiManager.updateTechSupportDelegates(this.delegateRoster());
  }

  private randomSecretHex(): string {
    const bytes = new Uint8Array(18);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * K7 follow-on: generates a fresh 5-minute invite code/QR for the Delegates
   * panel's "Invite delegate" dialog and starts (or confirms) the live subscription that will
   * surface the resulting signed request once a candidate enters it. One outstanding invite at a
   * time keeps this simple — generating a new one replaces the last (unapproved requests against
   * an old invite are still shown if already received; only future ones need a live invite).
   */
  private handleCreateTechSupportDelegateInvite(): { code: string; expiresAt: number } | null {
    if (!this.delegateIssuer()) return null;
    const invite = createDelegateInvite(() => this.randomSecretHex());
    this.pendingDelegateInvite = invite;
    this.subscribeToTechSupportDelegateRequests();
    return { code: encodeDelegateInviteCode(invite), expiresAt: invite.expiresAt };
  }

  /**
   * Targeted (remote) invite — the redundant, no-proximity alternative to the code/QR dialog.
   * The master looks up a known user, confirms their name + fingerprint, and publishes an invite
   * addressed to that user's pub. The candidate's client discovers it (relay poll) and accepts
   * from anywhere; the request is only honored when signed by that exact pub.
   */
  private async previewTargetedDelegateInviteTarget(userId: string): Promise<{ stageName: string; pub: string } | null> {
    if (!this.delegateIssuer()) return null;
    const id = userId.trim();
    if (!id || id === TECHSUPPORT_ROOT_USER_ID || id === this.currentUser?.id) return null;
    const user = await this.gunService.getPublicUser(id).catch(() => null);
    if (!user?.pub) return null;
    return { stageName: String(user.stageName || id), pub: user.pub };
  }

  private async handleSendTargetedDelegateInvite(userId: string): Promise<'sent' | 'unknown-user' | 'unavailable'> {
    const issuer = this.delegateIssuer();
    if (!issuer) return 'unavailable';
    const target = await this.previewTargetedDelegateInviteTarget(userId);
    if (!target) return 'unknown-user';
    try {
      const invite = await signTargetedDelegateInvite(
        {
          targetPub: target.pub, targetUserId: userId.trim(), randomSecret: () => this.randomSecretHex(),
          viaJson: issuer.own && JSON.stringify(issuer.own),
        },
        issuer.pair,
      );
      this.targetedDelegateInvites.set(invite.requestId, invite);
      this.persistTargetedDelegateInvites();
      this.subscribeToTechSupportDelegateRequests();
      let ref = this.gunService.getGun().get(targetedDelegateInvitePath(invite.targetPub)[0]);
      for (const segment of targetedDelegateInvitePath(invite.targetPub).slice(1)) ref = ref.get(segment);
      ref.put(invite as unknown as Record<string, unknown>);
      const apiBase = this.getBackendApiBase();
      if (!apiBase) return 'sent';
      const response = await fetchWithTimeout(`${apiBase}/api/support/delegate-invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(invite),
      });
      return response.ok ? 'sent' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  private loadTargetedDelegateInvites(): Map<string, TargetedDelegateInvite> {
    try {
      const raw = JSON.parse(settingsStorage.getItem(IinPublicApp.TARGETED_DELEGATE_INVITES_STORAGE_KEY) || '[]');
      const live = (Array.isArray(raw) ? raw : []).filter(
        (i: TargetedDelegateInvite) => i && typeof i.requestId === 'string' && !isDelegateInviteExpired(i),
      );
      return new Map(live.map((i: TargetedDelegateInvite) => [i.requestId, i]));
    } catch {
      return new Map();
    }
  }

  private persistTargetedDelegateInvites(): void {
    try {
      const live = [...this.targetedDelegateInvites.values()].filter((i) => !isDelegateInviteExpired(i));
      settingsStorage.setItem(IinPublicApp.TARGETED_DELEGATE_INVITES_STORAGE_KEY, JSON.stringify(live));
    } catch {
      /* best-effort persistence only */
    }
  }

  /** Native devices never get the live Gun push, so poll each outstanding invite's request slot. */
  private async pollDelegateInviteRequests(apiBase: string, invites: DelegateInvitePayload[]): Promise<void> {
    if (!this.delegateIssuer()) return;
    for (const invite of invites) {
      if (isDelegateInviteExpired(invite)) continue;
      if (this.delegateRequestsCache.some((r) => r.requestId === invite.requestId)) continue;
      try {
        const response = await fetchWithTimeout(`${apiBase}/api/support/delegate-requests/${encodeURIComponent(invite.requestId)}`);
        if (response.ok) await this.handleIncomingDelegateRequest(await response.json());
      } catch {
        /* best-effort */
      }
    }
  }

  private readHandledDelegateInvites(): string[] {
    try {
      const raw = JSON.parse(settingsStorage.getItem(IinPublicApp.HANDLED_DELEGATE_INVITES_STORAGE_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }

  private markDelegateInviteHandled(requestId: string): void {
    try {
      const next = [...this.readHandledDelegateInvites().filter((id) => id !== requestId), requestId].slice(-20);
      settingsStorage.setItem(IinPublicApp.HANDLED_DELEGATE_INVITES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* best-effort persistence only */
    }
  }

  /** Candidate: look for an invite addressed to this identity (relay first — it reaches native devices too). */
  private async checkIncomingTargetedDelegateInvite(apiBase: string): Promise<void> {
    if (!this.currentUser || this.currentUser.id === TECHSUPPORT_ROOT_USER_ID) return;
    if (isCurrentDelegateGrant(this.techSupportDelegateGrant)) return;
    const pub = this.gunService.getStoredPair()?.pub;
    if (!pub) return;
    let raw: unknown = null;
    try {
      const response = await fetchWithTimeout(`${apiBase}/api/support/delegate-invites/${encodeURIComponent(pub)}`);
      if (response.ok) raw = await response.json();
    } catch {
      /* best-effort */
    }
    const invite = await verifyTargetedDelegateInvite(raw);
    const usable =
      !!invite &&
      invite.targetPub === pub &&
      !isDelegateInviteExpired(invite) &&
      !this.readHandledDelegateInvites().includes(invite.requestId) &&
      (await isTrustedInviter(invite, fetchGrantFromCache, readCachedRecoveryAnchor()));
    const next = usable ? invite : null;
    if (next?.requestId === this.incomingTargetedDelegateInvite?.requestId) return;
    this.incomingTargetedDelegateInvite = next;
    this.uiManager.setIncomingTargetedDelegateInvite(next ? { expiresAt: next.expiresAt } : null, { notify: !!next });
  }

  private async handleRespondToTargetedDelegateInvite(accept: boolean): Promise<'invalid' | 'expired' | 'unavailable' | null> {
    const invite = this.incomingTargetedDelegateInvite;
    if (!invite) return 'invalid';
    if (accept) {
      const err = await this.handleSubmitTechSupportDelegateRequest(
        encodeDelegateInviteCode({ version: invite.version, requestId: invite.requestId, secret: invite.secret, expiresAt: invite.expiresAt }),
      );
      if (err) return err;
    }
    this.markDelegateInviteHandled(invite.requestId);
    this.incomingTargetedDelegateInvite = null;
    this.uiManager.setIncomingTargetedDelegateInvite(null);
    return null;
  }

  /**
   * K7 follow-on: candidate-side — decode + validate the invite code, sign a request with the
   * candidate's OWN key (never the master's), and publish it for the master to review. Never
   * throws — a network/signing failure surfaces as 'unavailable' so the UI can show an inline
   * error rather than an unhandled rejection.
   */
  private async handleSubmitTechSupportDelegateRequest(code: string): Promise<'invalid' | 'expired' | 'unavailable' | null> {
    if (!this.currentUser || this.currentUser.id === TECHSUPPORT_ROOT_USER_ID) return 'invalid';
    const payload = decodeDelegateInviteCode(code);
    if (!payload) return 'invalid';
    if (isDelegateInviteExpired(payload)) return 'expired';
    const pair = this.gunService.getStoredPair();
    if (!pair?.priv) return 'unavailable';
    try {
      const request = await buildDelegateRequest(
        { requestId: payload.requestId, secret: payload.secret, candidateUserId: this.currentUser.id },
        pair as import('../sea-gun').GunPair & { pub: string; priv: string },
      );
      let ref = this.gunService.getGun().get(delegateRequestPath(request.requestId)[0]);
      for (const segment of delegateRequestPath(request.requestId).slice(1)) ref = ref.get(segment);
      ref.put(request);
      // K7 follow-on: the raw Gun write above never reaches the hub from a native (embedded-node)
      // device — found via a real-hardware test (09-android-techsupport-delegate-answers). The
      // explicit HTTP relay is the reliable path for every runtime; the Gun write above stays as
      // a harmless, lower-latency fast path for plain browsers already peered with the hub.
      const apiBase = this.getBackendApiBase();
      if (apiBase) {
        void fetchWithTimeout(`${apiBase}/api/support/delegate-requests`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        }).catch(() => undefined);
      }
      return null;
    } catch {
      return 'unavailable';
    }
  }

  /** K7 follow-on: live roster of candidate requests, filtered down to ones that
   * verify AND match this session's own outstanding invite (requestId + secretHash both bound to
   * the exact invite this session generated — a requestId collision alone is not enough). */
  private subscribeToTechSupportDelegateRequests(): void {
    if (!this.delegateIssuer() || this.techSupportDelegateRequestsUnsubscribe) return;
    const gun = this.gunService.getGun();
    const ref = gun.get(delegateRequestPath('')[0]).map();
    ref.on((raw: unknown) => {
      void this.handleIncomingDelegateRequest(raw);
    });
    this.techSupportDelegateRequestsUnsubscribe = () => ref.off();
  }

  private async handleIncomingDelegateRequest(raw: unknown): Promise<void> {
    const request = await verifyDelegateRequest(raw);
    if (!request) return;
    const invite = this.pendingDelegateInvite;
    const matchesCodeInvite = !!invite && !isDelegateInviteExpired(invite) && (await delegateRequestMatchesInvite(request, invite));
    const targeted = this.targetedDelegateInvites.get(request.requestId);
    const matchesTargetedInvite =
      !!targeted && !isDelegateInviteExpired(targeted) && (await delegateRequestMatchesTargetedInvite(request, targeted));
    if (!matchesCodeInvite && !matchesTargetedInvite) return;
    if (this.delegateRequestsCache.some((r) => r.requestId === request.requestId)) return;
    this.delegateRequestsCache = [...this.delegateRequestsCache, request];
    this.uiManager.updateTechSupportDelegateRequests(this.delegateRequestsCache);
  }

  /**
   * docs/TODO.md K5, design note §Item 2 — replaces the old blanket canned reply
   * (sendTechSupportAutoReply/supportReply) with a hit/miss branch, run on the ASKER'S OWN
   * client so a known question is answered even while TechSupport's device is offline:
   *
   *   - known  → render a signed auto-answer locally from the verified cached FAQ bundle
   *              (never `sendMessage` — authored by TechSupport, not transmitted, same trick
   *              as the K2 greeting).
   *   - new    → render the compiled, pre-signed acknowledgement locally, and deliver the
   *              question to the TechSupport device via the offline mailbox (§Item 3).
   *   - unanswerable (no real question text) → do nothing; no reply, no inbox entry.
   */
  private async handleSupportQuestion(
    conversationId: string,
    userMessageId: string,
    questionText: string,
  ): Promise<void> {
    if (!this.currentUser || isTechSupportUser(this.currentUser)) return;
    // docs/TODO.md OPEN-31: ONE targeted read for the ONE record this question hashes to, made
    // synchronously right before the lookup — a just-published answer is visible immediately
    // (no poll-interval race, the bug the old whole-bundle sync had), and the device downloads and
    // caches only what it actually asked about. Falls back to the local per-entry cache when the
    // relay is unreachable, so a previously-seen answer still auto-answers offline.
    const questionKey = supportQuestionKey(questionText);
    if (!questionKey) return;
    const apiBase = this.getBackendApiBase();
    const signedEntry: SignedFaqEntry | null = apiBase
      ? await fetchFaqEntryFromServer(apiBase, this.gunService.getGun(), questionKey)
      : null;
    let result = lookupSupportAnswer(questionText, signedEntry ? [faqEntryOf(signedEntry)] : []);
    const now = new Date().toISOString();

    if (result.status === 'unanswerable') return;

    // The live per-entry record missed — fall back to the curated starter FAQ
    // (docs/TODO.md K5, `techsupport-faq-seed.ts`) before queuing a human. A real human answer
    // for the same question, once one exists live, always wins; this only ever fires while that
    // question has never been answered live. `faqProvenance` is what the rendered answer carries
    // so a later render pass can re-verify it.
    let faqProvenance: {
      faqQuestionKey: string;
      faqAuthorPub: string;
      faqSignature: string;
      faqEntryJson?: string;
    } | null =
      result.status === 'known' && signedEntry
        ? {
            faqQuestionKey: result.questionKey,
            faqAuthorPub: signedEntry.authorPub,
            faqSignature: signedEntry.signature,
            faqEntryJson: JSON.stringify(signedEntry),
          }
        : null;
    if (result.status === 'new') {
      const seedBundle = await readSeedFaqBundle();
      if (seedBundle) {
        const seedResult = lookupSupportAnswer(questionText, seedBundle.entries);
        if (seedResult.status === 'known') {
          result = seedResult;
          faqProvenance = {
            faqQuestionKey: seedResult.questionKey,
            faqAuthorPub: seedBundle.authorPub,
            faqSignature: seedBundle.signature,
          };
        }
      }
    }

    if (result.status === 'known') {
      if (!faqProvenance) return;
      // Written by this device in TechSupport's name, with the signed record it comes from; it is not sent.
      await this.conversationService.keepSupportMessage(conversationId, {
        id: supportAutoAnswerMessageId(userMessageId), senderId: TECHSUPPORT_ROOT_USER_ID,
        text: result.entry.answer, isFromChatbot: true, ...faqProvenance,
      });
      // Same 🤖 convention a talk's own saved-answer chatbot already uses
      // (conversation-list-updates.ts's `respondedByBot`, sticky once true) — surface that this
      // support conversation has an auto-repeated answer in it, not only a human one. Merges
      // onto the existing support-conversation record (`ensureSupportConversationRecord`);
      // `addNewConversation` treats this as an update, not a fresh conversation.
      this.uiManager.addNewConversation({
        conversationId,
        otherUserId: TECHSUPPORT_ROOT_USER_ID,
        otherUserName: TECHSUPPORT_STAGE_NAME,
        supportChannel: true,
        respondedByBot: true,
      });
      this.uiManager.updateConversationMessage(conversationId, result.entry.answer, now);
      return;
    }

    // result.status === 'new' (MISS)
    const locale = getUiLanguagePreference(uiLanguageFromProfile(this.currentUser.languages)) as SupportAckLocale;
    const ackBundle = techsupportSupportAckBundle.acks as SignedSupportAck[];
    const ackEntry = ackBundle.find((a) => a.locale === locale) ?? ackBundle.find((a) => a.locale === 'en');
    const verifiedAck = ackEntry ? await verifySupportAck(ackEntry) : null;
    if (verifiedAck) {
      const renderedAck = renderGreeting(verifiedAck.template, this.currentUser.stageName);
      // A verify failure suppresses the ack; one that cannot be saved must not hold the question back either.
      await this.conversationService.keepSupportMessage(conversationId, {
        id: `support_ack_${userMessageId}`, senderId: TECHSUPPORT_ROOT_USER_ID, text: renderedAck, isFromChatbot: true,
        ackLocale: verifiedAck.locale, ackSignature: verifiedAck.signature, ackAuthorPub: verifiedAck.authorPub,
      }).catch((error) => console.warn('[Support] could not save the acknowledgement:', error));
      this.uiManager.updateConversationMessage(conversationId, renderedAck, now);
    }
    // A verify failure suppresses the ack (K2-3 discipline) but must never block delivery —
    // the question still needs to reach TechSupport either way.
    await this.postSupportQuestionToMailbox({
      questionKey: result.questionKey,
      question: questionText,
      askedBy: this.currentUser.id,
      conversationId,
      askedAt: now,
      status: 'pending',
    });
  }

  private loadTravelModeStateFromStorage(): void {
    const travel = settingsStorage.getItem('iinpublic_travel_room') || undefined;
    let nearbyPoint: (GPSCoordinate & { placeId: string; placeName: string }) | undefined;
    try {
      const raw = JSON.parse(settingsStorage.getItem('iinpublic_travel_nearby_point') || 'null') as any;
      const latitude = Number(raw?.latitude);
      const longitude = Number(raw?.longitude);
      if (Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
        && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
        && typeof raw?.placeId === 'string' && raw.placeId) {
        nearbyPoint = {
          latitude,
          longitude,
          accuracy: 0,
          timestamp: new Date(),
          placeId: raw.placeId,
          placeName: String(raw.placeName || 'Place'),
        };
      }
    } catch {
      // Invalid legacy/session storage is ignored; automatic Nearby remains the safe home.
    }
    // A Place visit or a deliberate Nearby-at-a-pin visit survives restart. Arbitrary legacy
    // Nearby IDs do not: the public point is required to recompute and verify the travel scope.
    this.travelModeActive = !!travel && (
      isPlaceRoomId(travel)
      || (isNearbyRoomId(travel) && nearbyPoint != null)
    );
    this.travelHomeChatroomId = undefined;
    this.travelChatroomId = this.travelModeActive ? travel : undefined;
    this.travelNearbyPoint = this.travelModeActive && isNearbyRoomId(String(travel || ''))
      ? nearbyPoint
      : undefined;
    this.uiManager.setTravelModeState({
      active: this.travelModeActive,
      ...(this.travelHomeChatroomId ? { homeChatroomId: this.travelHomeChatroomId } : {}),
    });
    this.refreshNearbyPoint();
  }

  private persistTravelModeStateToStorage(): void {
    settingsStorage.setItem('iinpublic_travel_mode', this.travelModeActive ? '1' : '0');
    if (this.travelHomeChatroomId) settingsStorage.setItem('iinpublic_travel_home', this.travelHomeChatroomId);
    else settingsStorage.removeItem('iinpublic_travel_home');
    if (this.travelChatroomId) settingsStorage.setItem('iinpublic_travel_room', this.travelChatroomId);
    else settingsStorage.removeItem('iinpublic_travel_room');
    if (this.travelNearbyPoint) {
      settingsStorage.setItem('iinpublic_travel_nearby_point', JSON.stringify({
        latitude: this.travelNearbyPoint.latitude,
        longitude: this.travelNearbyPoint.longitude,
        placeId: this.travelNearbyPoint.placeId,
        placeName: this.travelNearbyPoint.placeName,
      }));
    } else {
      settingsStorage.removeItem('iinpublic_travel_nearby_point');
    }
  }

  /**
   * Get a user-friendly display name for a chatroom
   */
  private getChatroomDisplayName(chatroomId: string): string {
    return this.uiManager.resolveChatroomTitle(chatroomId);
  }

  /**
   * Fetch member counts for all chatrooms in the UI list
   * This allows showing headcount badges for rooms the user hasn't visited
   */
  private subscribeToMessages(chatroomId: string): void {
    this.placeChatUnsubscribe?.();
    this.placeChatUnsubscribe = null;
    // Only a Place keeps a shared chat feed (§3.7); Nearby and Contacts only have none.
    if (!hasRoomChat(chatroomId)) return;
    console.log('💬 Subscribing to chatroom messages:', chatroomId);
    this.placeChatUnsubscribe = this.placeChatClient.subscribe(
      chatroomId,
      (messages, dropped) => {
        if (dropped) console.warn('Place chat skipped older messages that exceeded one bounded page');
        for (const messageData of messages) {
          this.uiManager.displayChatroomMessage({
            id: messageData.id,
            text: messageData.text,
            senderName: shownName(messageData.senderId, messageData.senderName),
            timestamp: messageData.timestamp,
            isOwnMessage: messageData.senderId === this.currentUser?.id,
          });
        }
      },
      (error) => console.warn('Place chat poll failed:', error),
    );
  }

  /**
   * A reply template saved for this Talk (or its content), if any. A template saved from another
   * sender's copy of the same content may list the choices in another order: its answers are
   * carried over by question and choice text, never by id.
   */
  private chatbotTemplateFor(talkId: string, talkData: any): { answers: any[]; talkData: any } | null {
    let saved = this.uiManager.getChatbotTemplate(talkId);
    if (!saved && talkData) {
      try {
        const contentId = computeTalkIdFromTalkData(talkData);
        saved = contentId && contentId !== talkId ? this.uiManager.getChatbotTemplate(contentId) : null;
      } catch {
        saved = null;
      }
    }
    if (!saved || !talkData || !Array.isArray(saved.talkData?.questions)) return saved;
    const answers: any[] = [];
    for (const answer of saved.answers || []) {
      const fromQuestion = saved.talkData.questions.find((q: any) => q?.id === answer?.questionId);
      const toQuestion = (talkData.questions || []).find((q: any) => String(q?.text || '').trim() === String(fromQuestion?.text || '').trim());
      const text = String((fromQuestion?.answers || []).find((a: any) => a?.id === answer?.answerId)?.text || '').trim();
      const match = (toQuestion?.answers || []).find((a: any) => String(a?.text || '').trim() === text);
      if (!toQuestion || !match) return null; // the template does not fit this Talk
      const idOf = (id: unknown) => {
        const choice = String((fromQuestion?.answers || []).find((a: any) => a?.id === id)?.text || '').trim();
        return (toQuestion.answers || []).find((a: any) => String(a?.text || '').trim() === choice)?.id;
      };
      const answerIds = Array.isArray(answer.answerIds) ? answer.answerIds.map(idOf) : undefined;
      if (answerIds?.some((id: unknown) => !id)) return null;
      answers.push({ ...answer, questionId: toQuestion.id, answerId: match.id, answerText: match.text, ...(answerIds ? { answerIds } : {}) });
    }
    return { answers, talkData };
  }

  /**
   * The core's rule (src/core/chatbot-reply.ts) over this app's chatbot state: what the graph
   * chatbot answers (`graph.chatbot`, asked only when the chatbot is on and the Talk is not mine).
   */
  private async chatbotReplyDecision(talkId: string, talkData: any, authorId: string): Promise<ChatbotReplyDecision & { answers?: any[] | null }> {
    const asks = !!authorId && authorId !== this.currentUser?.id && this.uiManager.getChatbotEnabled()
      && !this.chatbotReplyEffects.isHandled(talkId, authorId, talkData);
    const graph = asks ? await this.uiManager.chatbotAnswersFor(talkData, talkId) : { answers: null, passed: false, answered: false };
    const decision = decideChatbotReply(authorId, this.currentUser?.id, {
      enabled: () => this.uiManager.getChatbotEnabled(),
      handled: () => this.chatbotReplyEffects.isHandled(talkId, authorId, talkData),
      contentId: () => computeTalkIdFromTalkData(talkData),
      // This version answered already (the graph; an edit is a new version), or this content
      // for this sender (the app's map).
      answeredBefore: (contentId) => graph.answered || answeredBeforeFor(contentId, authorId, getAnsweredTalkId, getMyTalk),
      hasAnswers: () => !!this.chatbotTemplateFor(talkId, talkData) || !!graph.answers?.length,
      passedTag: () => graph.passed,
    });
    return { ...decision, answers: graph.answers };
  }

  /**
   * A starter interest tag decided on its Talks row: people who already sent me the same tag are
   * merged into that row, and the decision answered only the local starter. Their Talk arrived
   * while I was undecided and waits; now the chatbot knows my answer, so let it
   * answer each of them (a like matches, a pass is passed quietly). Without this a tag in common
   * was never exchanged between us (starter-tags spec under load; 1.0.248 phones).
   */
  private async answerSendersOfStarterTag(starterTalk: any): Promise<void> {
    await this.chatbotReplyEffects.answerSendersOfStarterTag(starterTalk);
  }

  /** Load full talk for an incoming mesh/local announcement. */
  public isDirectTalkDeliveryEnabled(): boolean {
    return usesMeshTalkDelivery(this.p2pRuntimeFlags);
  }

  public isMeshTalkDeliveryEnabled(): boolean {
    return usesMeshTalkDelivery(this.p2pRuntimeFlags);
  }

  /** E2E: my public Talks still owed to this person. */
  public __e2eUnsentFor(peerId: string): string[] {
    return getUnsentBroadcastTalkIdsForReceiver(peerId);
  }

  public async getLocalIncomingClustersForE2e(): Promise<any[]> {
    if (!this.currentUser?.id) return [];
    // R-a step 7: syncRoomTalkBodyRendezvous removed (Gun p2pMeshTalkBodies/* path deleted).
    // Incoming clusters arrive exclusively via mesh DataChannel push or mailbox drain.
    const gunClusters = await this.collectIncomingRows();
    const uiClusters = Array.isArray((this.uiManager as any).incomingTalkClusters)
      ? (this.uiManager as any).incomingTalkClusters
      : [];
    const byKey = new Map<string, any>();
    for (const cluster of [...gunClusters, ...uiClusters, ...this.e2eSeededIncomingClusters]) {
      if (cluster?.identityKey) byKey.set(cluster.identityKey, cluster);
    }
    return [...byKey.values()];
  }

  private contactsPruneTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * OPEN-87 S5: people only exchanged Talks with are capped (Settings); beyond the cap the ones with
   * the fewest shared tags and the oldest exchange are pruned. Debounced: exchanges come in bursts.
   */
  private scheduleContactsPrune(delayMs = 3_000): void {
    if (this.contactsPruneTimer) clearTimeout(this.contactsPruneTimer);
    this.contactsPruneTimer = setTimeout(() => {
      this.contactsPruneTimer = null;
      const me = this.currentUser;
      if (!me) return;
      const conversations = this.uiManager.getMyConversations();
      const knownPeople = me.knownPeople ?? [];
      const blocked = new Set(me.blockedUserIds ?? []);
      const { drop, keepAlways } = planContactsPrune({
        peers: deriveLocalPeers({ currentUserId: me.id, conversations, knownPeople }),
        conversations,
        knownPeopleIds: new Set(knownPeople.map((person) => person.userId)),
        isBlocked: (peerId) => blocked.has(peerId),
        pinnedIds: new Set(getPinnedIds('contacts')),
        cap: getContactsCap(),
        sharedTags: sharedTagCounter(),
      });
      applyContactsPrune(drop, keepAlways);
      if (drop.length > 0) {
        console.log(`[contacts-prune] pruned ${drop.length} exchange-only contact(s) beyond the cap`);
        this.scheduleStatsViewsRefresh();
        this.uiManager.displayContactsList();
      }
      // Me counts each answer's 👥 when it renders: once a burst of exchanges settles, show the new
      // counts if Me is on screen (graph-focus.ts).
      if (document.querySelector('.nav-btn[data-view="me"]')?.classList.contains('active')) this.uiManager.displayAnswersList();
    }, delayMs);
  }

  /**
   * Stores a delivery record in the device core (OPEN-91 P2). Never throws: the record is crash
   * recovery, and the response still goes out over the mesh or the mailbox without it.
   */
  private async coreDelivery(request: Extract<CoreRequest, { name: 'delivery.putSentResponse' | 'delivery.record' }>): Promise<void> {
    await this.deviceGraphHost.writeDelivery(request);
  }

  /**
   * Where this device's core runs (OPEN-91 P5): the app's embedded node when the shell provides its
   * secret and the node answers — copying the WebView worker's core over the first time — otherwise
   * the web worker. Resolved once at start-up, before any log loads.
   */
  private offerBatcher: OfferBatcher | null = null;
  /** Offers of one broadcast of several Talks (both hosts), one `graph.offerMany` per batch. */
  private manyOfferBatcher: OfferBatcher | null = null;
  private async resolveCoreHost(nativeNode: NativeNode | null): Promise<void> {
    const workerBridge = this.gunService.isBridgeReady() ? this.gunService.getBridge() : null;
    const connection = this.deviceGraphRuntime.connect(workerBridge, nativeNode);
    this.coreChanges = connection.changes;
    const answerCore = connection.core;
    setGraphAnswerHistorySource(answerCore ? (includeActivity) => answerCore({ name: 'graph.answerHistory', includeActivity }) : null,
      this.coreChanges, () => {
        if (document.getElementById('me-view')?.classList.contains('active')) this.uiManager.displayAnswersList();
      });
    this.offerBatcher = connection.offerBatcher;
    this.manyOfferBatcher = connection.manyOfferBatcher;
    this.whereaboutsTracking.useNodeHost(connection.host === 'app-node');
    // The chatbot and the Preferences dialog read the device graph (OPEN-106 step 2e v).
    const chatbotCore = this.coreRequest;
    // Set here, not once the links are up: a Talk made meanwhile would have two ids (its own and the graph's).
    this.talkService.setNewTalkIdSource(chatbotCore ? () => chatbotCore({ name: 'graph.newTalkId' }) : null);
    setGraphChatbotSource(chatbotCore ? (request) => chatbotCore(request) : null);
    setRememberedAnswersSource(chatbotCore ? (request) => chatbotCore(request) : null);
    // e2e: what the chatbot remembers, read from the graph (the Preferences dialog's list).
    if (typeof window !== 'undefined') {
      (window as any).__iinpublic_graph_remembered = () => chatbotCore?.({ name: 'graph.remembered' }) ?? [];
      (window as any).__iinpublic_graph_chatbot_view = (talk: Record<string, unknown>, mine = false) => chatbotCore?.({ name: 'graph.chatbotView', talk, mine }) ?? null;
    }
    const { inNode, broadcastOn } = await nodePeerCapabilities(connection.host === 'app-node' ? connection.core : null);
    this.nodeOwnsBroadcastOn = broadcastOn;
    if (inNode !== this.peerHostInNode) { this.peerHost?.stop(); this.peerHost = null; this.peerHostInNode = inNode; }
    this.contentNodeService.useHost(inNode && connection.core ? connection.core : null); this.conversationService.useNodeHost(inNode ? () => this.ensurePeerHost() as RemotePeerHost | null : null); // attachments and DM links live in the node too (REQ-MOBILE-BG-02)
    if (typeof window !== 'undefined') Object.assign(window as any, { __iinpublic_peer_host: () => ({ where: this.peerHost?.where ?? null, inNode }), __iinpublic_peer_test: () => this.ensurePeerHost()?.testHooks() ?? null });
    if (this.peerMeshService || inNode) void this.startGraphLinks();
    if (typeof window !== 'undefined') {
      (window as any).__iinpublic_device_graph_status = () => this.coreRequest?.({ name: 'deviceGraph.status' }) ?? null;
      // E2E fixtures that write my Talks directly take a graph id for them (OPEN-106 step 2e).
      (window as any).__iinpublic_new_talk_id = () => this.coreRequest?.({ name: 'graph.newTalkId' }) ?? null;
    }
  }

  private async connectExchangeLog(): Promise<void> {
    const core = this.coreRequest;
    if (!core) return;
    const link = {
      snapshot: () => core({ name: 'exchanges.snapshot' }),
      upsert: (records: Parameters<typeof upsertExchange>[0][]) => core({ name: 'exchanges.upsert', records }),
      removePeers: (peerIds: string[]) => core({ name: 'exchanges.removePeers', peerIds }),
    };
    const collections = {
      snapshot: (collection: CoreCollection) => core({ name: 'collection.snapshot', collection }),
      upsert: (collection: CoreCollection, entries: Record<string, unknown>) => core({ name: 'collection.upsert', collection, entries }),
      remove: (collection: CoreCollection, keys: string[]) => core({ name: 'collection.remove', collection, keys }),
    };
    // Storage busy at start-up (a slow device, a loaded machine) is retried, never taken for "no exchanges".
    const loaded = (async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          await Promise.all([connectExchangeCore(link), connectCoreCollections(collections, this.coreChanges ?? undefined)]);
          // Who I already exchanged what with, from the device graph (OPEN-106 step 3).
          void connectExchangeState(() => core({ name: 'graph.exchangeState' }), this.coreChanges ?? undefined);
          onExchangeStateChanged(() => this.scheduleStatsViewsRefresh());
          // The Me tab's answers are the graph's; saving and removing them are core requests.
          setAnswerHistoryCore((request) => core(request));
          // My answer is in the graph: the chatbot repeats it to every waiting copy of that content.
          this.stopAnswersRecorded ??= onAnswersRecorded((records) => records.forEach((r) => void core({ name: 'graph.talkBody', talkId: r.talkId }).then((t) => t && this.answerSendersOfStarterTag(t)).catch(() => undefined)));
          if (typeof window !== 'undefined') {
            // e2e: the Me tab's history (the graph's, with what this page saved), and seeding it
            // as the app saves an answer (`answer-history-storage.ts`).
            (window as any).__iinpublic_answer_history = () => getFlatAnswerHistory();
            (window as any).__iinpublic_answer_history_seed = (records: Record<string, any>) => {
              for (const record of Object.values(records)) upsertFlatAnswerHistory(record);
            };
            (window as any).__iinpublic_answer_history_clear = () => setFlatAnswerHistory({});
            // Seeded by a spec's init script before the app was up.
            const early = (window as any).__iinpublic_pending_answer_history;
            if (early && typeof early === 'object') {
              delete (window as any).__iinpublic_pending_answer_history;
              (window as any).__iinpublic_answer_history_seed(early);
            }
          }
          void ensureGraphAnswerHistory().then((changed) => { if (changed) this.uiManager.displayAnswersList(); }).catch(() => undefined);
          return;
        } catch (error) {
          if (attempt >= 6) {
            console.warn('[exchanges] could not load the exchange log:', error);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
      }
    })();
    const inTime = await Promise.race([loaded.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000))]);
    if (inTime) return;
    void loaded.then(() => {
      this.loadAttachmentShareSentIds();
      restoreCreatorReplyFilterState();
      if (document.querySelector('.nav-btn[data-view="contacts"]')?.classList.contains('active')) this.uiManager.displayContactsList();
      if (document.querySelector('.nav-btn[data-view="me"]')?.classList.contains('active')) this.uiManager.displayAnswersList();
    });
  }

  private recordLocalTalkExchange(
    peerId: string,
    peerName: string,
    talkId: string,
    talkData: any,
    outcome: 'match' | 'mismatch' | 'ignore',
    // R-2: forward-compat fields for steps 8–11 (responseId, version, respondedAt)
    meta?: {
      responseId?: string;
      version?: number;
      talkVersionId?: string;
      respondedAt?: string;
      answers?: any[];
      direction?: 'sent' | 'received';
      byChatbot?: boolean;
      /** Native background replies retain the exact outing that authored the delivery. */
      collectionSessionId?: string;
    },
  ): void {
    if (!this.currentUser?.id || !peerId || peerId === this.currentUser.id || !talkId) return;
    console.log(`[RESP-RECORD] talk=${talkId.slice(-8)} peer=${peerId.slice(0, 8)} outcome=${outcome} dir=${meta?.direction || 'sent'}`);
    // A new exchange brings a pruned person back; the cap is checked again shortly after.
    unprunePeer(peerId);
    this.scheduleContactsPrune();
    // Live statistics (OPEN-113): the open tab recounts with this exchange in.
    this.scheduleStatsViewsRefresh();
    const collectionTag = meta?.direction === 'received'
      ? null
      : meta?.collectionSessionId
        ? recordMatchCollectionExchangeForSession(meta.collectionSessionId, peerId, talkId, outcome)
        : recordMatchCollectionExchange(peerId, talkId, outcome);
    // What it records is the core's (src/core/exchange-recording.ts); this writes it. The exchange
    // log lives in the device core's Gun (OPEN-88, OPEN-91 P1) and the GUI's view updates at once.
    const input = {
      peerId,
      peerName,
      talkId,
      talkData,
      outcome,
      ...(meta ? { meta } : {}),
      ...(this.currentChatroomId ? { room: { roomId: this.currentChatroomId, roomName: this.getChatroomDisplayName(this.currentChatroomId) } } : {}),
      collectionTag,
      nowIso: new Date().toISOString(),
    };
    upsertExchange(exchangeRecordFor(input));
    void this.uiManager.refreshCreatorReplies();
    // An open Talks tab shows who matched each Talk (its N3 line): draw it again, once per burst.
    this.scheduleTalksListRefresh();
    // How I decided an answer to my Talk (the next one from them is compared with it).
    const decided = authorOutcomeFor(input);
    if (!decided || !this.coreRequest) return;
    // The Talks tab's counts are read from these outcomes, so draw it again once this one is stored:
    // the redraw above can run while the write still waits in the core's queue, and the counts then
    // showed one answer fewer until something else redrew the list.
    void this.coreRequest({ name: 'graph.recordOutcome', ...decided })
      .then(() => {
        this.scheduleTalksListRefresh();
        return refreshExchangeState();
      })
      .catch((error) => console.warn('[exchange] outcome record failed:', error));
  }

  private async syncDirectPairTalkExchangesForContacts(): Promise<void> {
    if (!usesMeshTalkDelivery(this.p2pRuntimeFlags) || !this.currentUser?.id) return;
    const myTalks: Record<string, any> = getMyTalks();
    const createdTalks = Object.entries(myTalks)
      .filter(([, entry]: [string, any]) => entry?.role === 'created')
      .map(([talkId, entry]: [string, any]) => ({
        talkId: String(entry?.fullTalk?.id || entry?.id || talkId),
        talkData: entry?.fullTalk || entry,
      }))
      .filter((entry) => entry.talkId && entry.talkData);
    if (createdTalks.length === 0) return;

    const chatroomId = this.chatroomService.getCurrentChatroomId?.() || this.currentChatroomId || CONTACTS_ONLY_SCOPE_ID;
    let peerIds: string[] = [];
    try {
      peerIds = (await this.chatroomService.getActiveMembers(chatroomId))
        .map((id: string) => String(id || ''))
        .filter((id: string) => id && id !== this.currentUser!.id);
    } catch {
      peerIds = [];
    }
    if (peerIds.length === 0) return;

    const gun = this.gunService.getGun();
    const collectPairResponses = (pairId: string, talkId: string) =>
      new Promise<any[]>((resolve) => {
        const rows: any[] = [];
        const ref = gun.get('pairTalkResponses').get(pairId).get(talkId).map();
        ref.once((raw: unknown, key: string) => {
          if (raw && key && !key.startsWith('_')) rows.push(raw);
        });
        window.setTimeout(() => {
          try {
            ref.off();
          } catch {
            /* ignore */
          }
          resolve(rows);
        }, 350);
      });

    await Promise.all(
      peerIds.map(async (peerId) => {
        let peerName = 'Unknown';
        try {
          const peer = await this.userService.getUser(peerId);
          peerName = peer?.stageName || peerName;
        } catch {
          /* keep fallback */
        }
        for (const { talkId, talkData } of createdTalks) {
          const pairId = this.pairIdForUsers(this.currentUser!.id, peerId);
          const rows = await collectPairResponses(pairId, talkId);
          for (const row of rows) {
            if (String(row?.authorId || '') !== this.currentUser!.id) continue;
            if (String(row?.responderId || '') !== peerId) continue;
            try {
              const decrypted = await this.decryptPairTalkResponsePayload(row);
              const isMatch = checkIfMatch(talkData, decrypted.answers);
              this.recordLocalTalkExchange(peerId, decrypted.responderName || peerName, talkId, talkData, isMatch ? 'match' : 'mismatch');
            } catch (error) {
              console.warn('Failed to sync pair talk response for contacts:', error);
            }
          }
        }
      }),
    );
  }

  private pairIdForUsers(userA: string, userB: string): string {
    return [String(userA || '').trim(), String(userB || '').trim()].sort().join('__');
  }

  /**
   * Roster records now carry each member's public encryption key (see the membership
   * heartbeat) — harvest them into the epub cache on every roster update so encrypting FOR
   * any room member (talk-body mailbox posting, pair offers) needs no network lookup.
   */
  private harvestRosterEpubs(members: Array<{ userId?: string; epub?: string }>): void {
    for (const member of members || []) {
      const id = String(member?.userId || '').trim();
      const epub = typeof member?.epub === 'string' ? member.epub.trim() : '';
      if (id && epub) {
        // Also seed the Gun service's roster-epub cache so message decryption (which reads
        // getPublicUser) can resolve a peer's epub from the reliable heartbeat roster instead
        // of leaving received DMs as raw SEA ciphertext when the public-user lookup races.
        this.gunService.rememberRosterEpub(id, epub);
      }
    }
  }

  /**
   * OPEN-106 step 3: carry the device graph over direct links. Needs the device core, the mesh and
   * my key pair; a later call (a new mesh, a new user) starts it again.
   */
  /** Who my device graph log owes entries to (the latest `owed` event), kept for a new mesh. */
  private graphOwedPeers: string[] = [];
  /**
   * People a Talk was offered to before we ever linked: their keys come with a link, so nothing is in
   * our pair log for them yet. They are a reason to link (as the owed are); the room catch-up offers
   * the Talk again when the link opens (offline Wi-Fi Direct clients, native-app/30, 2026-11-05).
   */
  /** Offers waiting for a link (no keys yet); offered again when it opens (OPEN-111 a). */
  private readonly graphWaiting = new GraphWaitingOffers({
    isOpen: (userId) => this.graphLinks?.isOpen(userId) ?? false,
    onReady: (userId) => {
      this.pushGraphOwedToMesh();
      const roomId = this.currentChatroomId;
      if (roomId) this.catchUpPeerInActiveRoom(userId, roomId, undefined, { ignoreInterval: true });
    },
  });

  /** The people the mesh should link to for my log: owed entries, and offers waiting for keys. */
  private pushGraphOwedToMesh(): void {
    this.peerMeshService?.setGraphOwed([...new Set([...this.graphOwedPeers, ...this.graphWaiting.peers()])]);
  }

  /** The Talks list's response counts for these Talks of mine, from the device graph (`ix/outcome`). */
  private async applyTalkStats(talkIds: string[]): Promise<void> {
    const show = (stats: Parameters<UIManager['setTalkStats']>[0]): void => { this.uiManager.setTalkStats(stats); this.refreshStatusBar(); };
    const statsMap = await this.deviceGraphHost.talkStats(talkIds, show);
    if (statsMap) show(statsMap);
  }

  /**
   * The tabs' projection read again. A snapshot reads every Talk, conversation and person, and every
   * graph event asks for one: calls made during a read coalesce into one more read after a short
   * pause, not a read per event back to back (that kept a phone's core at 100 % for minutes during
   * the five-phone starter tags, 2026-11-21).
   */
  private refreshGraphTabSnapshot(): Promise<void> {
    return this.deviceGraphHost.refreshTabSnapshot();
  }

  private async startGraphLinks(): Promise<void> {
    const core = this.coreRequest;
    const host = this.ensurePeerHost();
    if (!core || !host) return;
    if (!this.graphEventListeners.size) this.graphEventListeners.add((event) => this.handleGraphEvent(event));
    try {
      if (!(await host.startGraphLinks())) return;
      // Only now has the phone's node the keys that sign for my mailbox: a look before this one found nothing.
      if (this.peerHostInNode) void Promise.resolve(this.mailboxDrainPromise).then(() => this.drainMailbox()).catch(() => {});
      this.pushGraphOwedToMesh();
      await this.refreshGraphTabSnapshot();
      if (typeof window !== 'undefined') {
        (window as any).__iinpublic_graph_status = () => this.coreRequest?.({ name: 'graph.status' }) ?? null;
        (window as any).__iinpublic_graph_answer_history = () => this.coreRequest?.({ name: 'graph.answerHistory' }) ?? [];
        (window as any).__iinpublic_graph_me_talks = () => graphAnswerHistoryTalkIds();
      }
      // Talk bodies are read from the graph (OPEN-106 step 2e).
      this.talkService.setGraphTalkSource((talkId) => core({ name: 'graph.talkBody', talkId }));
      this.watchGraphStorage();
    } catch (error) {
      console.warn('[graph-link] could not start:', error);
    }
  }

  /**
   * OPEN-106 step 3: a Talk that arrived over a graph link goes through the same intake, incoming
   * list and chatbot as one that arrived in a Talk frame, under its graph id (OPEN-106 step 2e).
   */
  private handleGraphEvent(event: GraphEvent): void {
    if (event.type === 'declined') {
      if (!this.nodeOwnsBroadcastOn) this.declinedRetry.declined(event.from);
      if (document.querySelector('[data-testid="talk-results-dialog"]')) this.scheduleStatsViewsRefresh();
      return;
    }
    if (event.type !== 'owed') void this.refreshGraphTabSnapshot();
    if (event.type === 'owed') {
      this.graphOwedPeers = event.peers;
      this.pushGraphOwedToMesh();
      if (document.querySelector('[data-testid="talk-results-dialog"]')) this.scheduleStatsViewsRefresh();
      return;
    }
    if (event.type === 'answer') { this.handleGraphAnswer(event); return; }
    if (event.type === 'answer-deleted') { this.handleGraphAnswerDeleted(event.appTalkId ?? event.talkId, event.from); return; }
    if (event.type === 'talk-deleted') {
      void this.handleMeshTalkRetracted({ talkId: event.talkId, authorId: event.from, retractedAt: event.when ?? Date.now() })
        .catch((error) => console.warn('[graph-link] retraction failed:', error))
        .finally(() => this.scheduleIncomingRefresh());
      return;
    }
    if (event.type !== 'talk' || !event.talk) return;
    const context = event.context ?? {};
    let talk = event.talk as Record<string, any>;
    // Tags I already exchanged with the author are left out of what I am asked (REQ-LEDGER-16).
    if (Array.isArray(context.omit) && context.omit.length) {
      const trimmed = filterTalkForRecipient(talk, new Set(context.omit.map(String)));
      if (!trimmed) return;
      talk = trimmed.filtered as Record<string, any>;
    }
    const appTalkId = event.talkId;
    // A Talk my intake refuses is declined to its author (their record of passing it to me goes,
    // so it can come again once my filters or my age verification allow it).
    const decline = () => {
      void this.coreRequest?.({ name: 'graph.declineArrival', talkId: event.talkId, from: event.from })
        .catch((error) => console.warn(`[intake] decline of ${event.talkId} to ${event.from.slice(0, 8)} failed: the author still counts it sent`, error));
    };
    const authorName = String(context.authorName || talk.authorName || 'Unknown');
    const payload = {
      roomId: typeof context.roomId === 'string' ? context.roomId : '',
      broadcastAt: typeof context.broadcastAt === 'string' ? context.broadcastAt : new Date().toISOString(),
      talkId: appTalkId,
      authorId: event.from,
      authorName,
      title: String(talk.title || 'Talk'),
      ...(typeof talk.type === 'string' ? { type: talk.type } : {}),
      questionCount: Array.isArray(talk.questions) ? talk.questions.length : 0,
      isAdult: talk.isAdult === true,
      ...(typeof talk.language === 'string' ? { language: talk.language } : {}),
      ...(Array.isArray(talk.tags) ? { tags: talk.tags } : {}),
      talkData: { ...talk, id: appTalkId, authorId: event.from, authorName },
    } as unknown as P2PMeshTalkBodyPayload;
    // The same receipt record a Talk frame's announce leaves (e2e and diagnostics read it).
    const diag = this.meshAnnounceDiagnostics;
    if (!diag.received.some((r) => r.talkId === appTalkId && r.authorId === event.from)) diag.received.push({ talkId: appTalkId, authorId: event.from });
    const omit = Array.isArray(context.omit) ? context.omit.map(String) : [];
    let admitted = false;
    const trace = (step: Parameters<typeof noteIntakeStep>[2]): void => noteIntakeStep(appTalkId, event.from, step);
    const take = async () => {
      // A restarted WebView can receive Node's queued graph events before room activation.
      // Wait for room setup before deciding the arrival under the normal room and intake rules.
      const active = this.activeExchangeRoomController?.getActiveRoom();
      const roomId = this.chatroomService.getCurrentChatroomId?.() || this.currentChatroomId;
      if (payload.roomId && (!active || active.exchangeState === 'starting') && (!roomId || roomId === payload.roomId)) {
        trace('room-starting'); throw new Error('room exchange is still starting');
      }
      if (!admitted) {
        const known = this.currentUser?.knownPeople?.some((contact) => contact.userId === event.from);
        if (!known && !this.incomingTalkBudget.tryAdmitFrom(event.from, Date.now())) {
          trace('over-budget'); decline();
          return;
        }
        admitted = true;
      }
      const accepted = await this.handleMeshTalkBody(payload, { graphArrival: { omit } });
      trace(accepted ? 'accepted' : 'not-accepted'); if (accepted) return;
      console.info(`[intake] not accepted: declined ${event.talkId} from ${event.from.slice(0, 8)}`);
      decline();
    };
    // A storage stall must not lose the arrival: its intake is tried again (src/core/arrival-retry.ts).
    take().catch((error) => { console.warn('[graph-link] incoming Talk failed:', error); this.arrivalRetry.later(`${event.from}|${event.talkId}`, take); });
  }

  /**
   * The device graph's 1 GB limit (owner decision 2026-11-03): warn once when the store is nearly
   * full, and again when it is full and refuses what others send. Checked every 10 minutes.
   */
  private graphStorageWatch: ReturnType<typeof setInterval> | null = null;
  private graphStorageWarned: string | null = null;
  private watchGraphStorage(): void {
    if (this.graphStorageWatch) return;
    const check = async () => {
      const status = await this.coreRequest?.({ name: 'graph.status' }).catch(() => null) as { storage?: { level?: string; usedBytes?: number } } | null;
      const level = status?.storage?.level;
      if ((level !== 'near' && level !== 'full') || this.graphStorageWarned === level) return;
      this.graphStorageWarned = level;
      const usedMb = Math.round((status?.storage?.usedBytes ?? 0) / 1_000_000);
      const message = uiText(getUiLanguagePreference(uiLanguageFromProfile(this.currentUser?.languages)), level === 'full' ? 'graphStorageFull' : 'graphStorageNear').replace('{count}', String(usedMb));
      this.uiManager.showNotification(message, 'warning');
    };
    void check();
    this.graphStorageWatch = setInterval(() => { void check(); }, 600_000);
  }

  /**
   * Someone deleted their answer to my Talk (owner decision 2026-11-03: deletions propagate). The
   * core already dropped how I decided it (`ix/outcome`); a conversation that came through it is
   * withdrawn, unless our deal on it was confirmed by both.
   */
  private talksListRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Live statistics (OPEN-113): an exchange changed who likes which tag, so whichever of Talks,
   * Contacts or Me is open redraws with the new counts (debounced; no tap).
   */
  private statsViewsRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleStatsViewsRefresh(): void {
    invalidateTagPopularity();
    this.scheduleTalksListRefresh();
    if (this.statsViewsRefreshTimer) return;
    const redraw = (): void => {
      // Never mid-scroll: replacing the rows stops a fling (user-scrolling.ts). Try again shortly.
      if (isUserScrolling()) {
        this.statsViewsRefreshTimer = setTimeout(redraw, 300);
        return;
      }
      this.statsViewsRefreshTimer = null;
      invalidateTagPopularity();
      this.uiManager.refreshOpenTalkResults?.();
      this.uiManager.refreshOpenStatistics?.();
      if (document.getElementById('contacts-view')?.classList.contains('active')) this.uiManager.displayContactsList();
      if (document.getElementById('me-view')?.classList.contains('active')) this.uiManager.displayAnswersList();
    };
    this.statsViewsRefreshTimer = setTimeout(redraw, 600);
  }

  /** An open Contacts list follows the graph: a Talk that arrived, a message (UI-6: nothing redraws it on a timer). */
  private contactsRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleContactsRefresh(): void {
    if (this.contactsRefreshTimer) return;
    const redraw = (): void => {
      if (isUserScrolling()) { this.contactsRefreshTimer = setTimeout(redraw, 300); return; }
      this.contactsRefreshTimer = null;
      if (document.querySelector('.nav-btn[data-view="contacts"].active')) this.uiManager.displayContactsList();
    };
    this.contactsRefreshTimer = setTimeout(redraw, 100);
  }

  private scheduleTalksListRefresh(): void {
    if (this.talksListRefreshTimer) return;
    this.talksListRefreshTimer = setTimeout(() => {
      this.talksListRefreshTimer = null;
      if (document.getElementById('talks-view')?.classList.contains('active')) this.uiManager.displayTalksList();
    }, 300);
  }

  private handleGraphAnswerDeleted(talkId: string, from: string): void {
    const me = this.currentUser?.id;
    if (!me || !from || from === me) return;
    const now = Date.now();
    const conversations = this.uiManager.getMyConversations() as Record<string, any>;
    for (const [conversationId, conv] of Object.entries(conversations)) {
      if (conv?.otherUserId !== from || !conversationReferencesTalk(conv, talkId)) continue;
      if (this.mutuallyConfirmedConversationIds.has(conversationId) || isDealMutuallyConfirmed(conv, me, from)) continue;
      this.uiManager.markConversationWithdrawn(from, talkId, now, 'answer-deleted');
    }
    this.uiManager.showNotification(this.uiManager.formatAnswerDeletedByPeer(from), 'info');
    this.scheduleStatsViewsRefresh();
    void refreshExchangeState();
    void this.uiManager.refreshCreatorReplies();
    this.uiManager.displayTalksList();
  }

  private handleGraphAnswer(event: Extract<GraphEvent, { type: 'answer' }>): void {
    const me = this.currentUser?.id;
    const context = event.context ?? {};
    if (!me || !event.answers) return;
    // Receiving stays visible (OPEN-112): an answer to my Talk just arrived from this person.
    if (event.from) this.uiManager.showExchangeActivity('incoming', [event.from]);
    const at = new Date(event.when ?? Date.now()).toISOString();
    const payload = {
      responseId: typeof context.responseId === 'string' ? context.responseId : event.eventId,
      talkId: event.appTalkId ?? event.talkId,
      authorId: me,
      responderId: event.from,
      submittedAt: typeof context.submittedAt === 'string' ? context.submittedAt : at,
      respondedAt: typeof context.respondedAt === 'string' ? context.respondedAt : at,
      version: typeof context.version === 'number' ? context.version : 1,
      encryption: 'sea-ecdh-v1',
      payloadCiphertext: '',
      transportMode: 'mesh-p2p',
    } as P2PMeshTalkResponsePayload;
    void this.handleMeshTalkResponse(payload, {
      answers: event.answers,
      responderName: String(context.responderName || event.from),
      isChatbotResponse: context.isChatbotResponse === true || event.mode === 'chatbot',
      ...(event.talkVersionId ? { talkVersionId: event.talkVersionId } : {}),
    }).catch((error) => console.warn('[graph-link] answer ingest failed:', error));
  }

  private async resolvePeerEpub(peerUserId: string, hint?: string): Promise<string> {
    const hinted = firstKeyHint(hint);
    if (hinted) this.gunService.rememberRosterEpub(peerUserId, hinted);
    // A direct neighbor's key from its signed mesh summary works offline (no hub to ask).
    const cached = await this.gunService.peerKeys.confirmed(peerUserId, (userId) => this.gunService.getPublicUser(userId))
      || this.peerMeshService?.neighborEpub(peerUserId);
    if (cached) return cached;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const presence = this.presenceClient ?? new P2PPresenceClient({
          apiBase: this.getBackendApiBase(),
        });
        const peers = await Promise.race([
          presence.fetchNearby(
            this.currentUser?.id,
            200,
            this.activeExchangeRoomController?.getScope() ?? undefined,
          ),
          new Promise<never>((_, reject) => setTimeout(
            () => reject(new Error('presence key lookup timeout')),
            1_500,
          )),
        ]);
        const peer = peers.find((candidate) => candidate.userId === peerUserId);
        if (peer?.epub) this.gunService.peerKeys.learn(peerUserId, peer, 'hint');
        const epub = this.gunService.peerKeys.epub(peerUserId);
        if (epub) return epub;
      } catch {
        /* bounded Gun fallback below */
      }

      try {
        // K7 follow-on: 900ms was tuned for a browser's direct Gun peer, which either has the
        // answer already or doesn't. `getPublicUser` also has an explicit-HTTP relay fallback
        // (`getPublicUserFromApi`) for an embedded caller resolving a DIFFERENT embedded peer's
        // epub (neither is Gun-peered to the other or to the hub) — found via a real-hardware
        // test (09-android-techsupport-delegate-answers, the MacMini-Electron-app leg) that
        // 900ms routinely killed that relay round-trip before it ever returned, silently
        // dropping the delegate from mailbox fan-out with no error anywhere. This path runs for
        // an async mailbox fan-out, not an interactive action, so a few extra seconds is fine.
        const peer = await Promise.race([
          this.gunService.getPublicUser(peerUserId),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000)),
        ]);
        const epub = typeof peer?.epub === 'string' ? peer.epub.trim() : '';
        if (epub) return epub;
      } catch {
        /* retry */
      }
      await new Promise((resolve) => setTimeout(resolve, 200 + attempt * 100));
    }
    return '';
  }

  private async getPairTalkResponseSecret(peerUserId: string, peerEpubHint?: string): Promise<string> {
    // The protocol is the core's (src/core/pair-response-crypto.ts).
    const pair = this.gunService.getStoredPair() as SeaSigningPair | null;
    return pairSecret(this.seaPort(), pair, peerUserId, await this.resolvePeerEpub(peerUserId, peerEpubHint));
  }

  private seaPort(): SeaPort {
    const sea = getSEA();
    return {
      secret: (epub, pair) => sea.secret(epub, pair as GunPair),
      encrypt: (data, secret) => sea.encrypt(data, secret),
      decrypt: (data, secret) => sea.decrypt(data, secret),
    };
  }

  private async encryptPairTalkResponsePayload(
    peerUserId: string,
    payload: Record<string, unknown>,
    peerEpubHint?: string,
  ): Promise<string> {
    const pair = this.gunService.getStoredPair() as SeaSigningPair | null;
    return encryptPairResponse(this.seaPort(), pair, peerUserId, await this.resolvePeerEpub(peerUserId, peerEpubHint), payload);
  }

  private async decryptPairTalkResponsePayload(responseData: any): Promise<PairResponseContent> {
    return decodePairResponse(
      this.seaPort(),
      this.gunService.getStoredPair() as SeaSigningPair | null,
      responseData,
      (peerId, hint) => this.resolvePeerEpub(peerId, hint),
      (peerId, epub) => this.gunService.rememberRosterEpub(peerId, epub),
    );
  }

  /**
   * Auto-reply to a talk using saved template (chatbot). Puts response to Gun and creates
   * responder's conversation so the author will receive the match and see bot icon.
   */
  public async tryChatbotReply(
    talkId: string,
    talkData: any,
    authorId: string,
    authorName: string,
    graphAnswers: any[] | null = null,
  ): Promise<boolean> {
    return this.chatbotReplyEffects.tryReply(
      { talkId, talkData, authorId, authorName },
      graphAnswers,
    );
  }

  private getBackendApiBase(): string {
    if (typeof window === 'undefined') {
      // Node/SSR fallback: honour PORT env var so callers running inside a parallel
      // worker process (web 3001+N ↔ gun 8080+N) still target their own Gun server.
      const envPort = typeof process !== 'undefined' && process.env && process.env.PORT
        ? parseInt(process.env.PORT, 10)
        : 8080;
      return `https://localhost:${Number.isFinite(envPort) ? envPort : 8080}`;
    }
    const { hostname, protocol, port } = window.location;
    return deriveBackendApiBaseFromLocation(protocol, hostname, port);
  }

  private async syncConversationTransportFromServer(): Promise<void> {
    try {
      const res = await fetchWithTimeout(`${this.getBackendApiBase()}/api/debug/storage`, { cache: 'no-store' }, 3_000);
      if (!res.ok) return;
      const payload = (await res.json()) as { flags?: P2PRuntimeFlags };
      if (payload.flags) {
        this.conversationService.applyRuntimeTransportFlags(payload.flags);
      }
    } catch (error) {
      console.warn('Could not sync conversation transport from server flags:', error);
    }
  }

  /** Sender-driven mesh delivery for all resolved room receivers. */
  public async deliverTalkToReceiversOverMesh(
    talkId: string,
    talk: Talk,
    members: Array<{ userId: string; stageName: string }>,
    eligibleReceiverIds?: string[],
    /** How many people this offer actually reached (0 when everyone had it already). */
    onSent?: (sentCount: number) => void,
    /** One of several Talks offered together: sent with the others as one `graph.offerMany`. */
    together = false,
  ): Promise<boolean> {
    return this.talkTransport.deliver(talkId, talk, members, eligibleReceiverIds, onSent, together);
  }

  /**
   * Other users who should receive direct offers or legacy server-side IN registration for a broadcast.
   * **Gun `chatrooms/<id>/users` is authoritative** for who is in the room (FR-BM-7: same node only,
   * no parent→child hierarchy fan-out). The UI member list supplies `stageName`s only — never adds
   * receiver ids when Gun reports an empty room.
   */
  private async resolveBroadcastReceivers(
    chatroomId: string,
    uiMembers: Array<{ userId: string; stageName: string }>,
  ): Promise<Array<{ userId: string; stageName: string }>> {
    const me = this.currentUser?.id;
    if (!me) return [];

    const uiNameById = new Map<string, string>();
    for (const m of uiMembers || []) {
      if (!m.userId || m.userId === me || m.userId === TECHSUPPORT_ROOT_USER_ID) continue;
      const name = String(m.stageName || m.userId).trim() || m.userId;
      uiNameById.set(m.userId, name);
    }

    let memberIds: string[] = [];
    const fromServer = await this.chatroomService.fetchMemberIdsFromServer(chatroomId);
    memberIds = [...new Set(fromServer.filter((id) => !!id && id !== me && id !== TECHSUPPORT_ROOT_USER_ID))];

    let gunMemberIds: string[] = [];
    const mergeGunOnce = async () => {
      const ids = await this.chatroomService.getActiveMembers(chatroomId);
      gunMemberIds = [...new Set(ids.filter((id) => !!id && id !== me && id !== TECHSUPPORT_ROOT_USER_ID))];
    };

    if (memberIds.length === 0) {
      await mergeGunOnce();
      memberIds = gunMemberIds;
    }

    if (memberIds.length === 0) {
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 150));
        await mergeGunOnce();
        memberIds = gunMemberIds;
        if (memberIds.length > 0) break;
      }
    }

    // Same-room UI list is authoritative for stage names when Gun/server snapshots lag after join.
    if (memberIds.length === 0 && uiNameById.size > 0) {
      memberIds = [...uiNameById.keys()];
    }

    // OPEN-38: keep queueing for members whose phone fell asleep (heartbeat lapsed, never left).
    // Direct delivery holds the body in the outbox; the wake ping lets their device notice it.
    // Bounded so the receiver list never exceeds the room capacity.
    if (this.p2pRuntimeFlags.p2pDirectTalkDelivery) {
      const lapsed = await this.chatroomService.observeLapsedMemberIds(chatroomId, LAPSED_MEMBER_DELIVERY_MS);
      const capacity = this.activeExchangeRoomController?.getActiveRoom()?.chatroomCapacity ?? CONFIG.CHATROOM_MAX_CAPACITY;
      const known = new Set(memberIds);
      for (const userId of lapsed) {
        if (known.size >= capacity - 1) break;
        if (!userId || userId === me || userId === TECHSUPPORT_ROOT_USER_ID || known.has(userId)) continue;
        known.add(userId);
      }
      memberIds = [...known];
    }

    const permittedMemberIds = filterTalkPeersByContactPolicy(
      memberIds,
      getTalkIntakeFilters(),
      this.currentUser?.knownPeople,
      this.roomTravelerIds,
    );
    return permittedMemberIds.map((userId) => ({
      userId,
      stageName: uiNameById.get(userId) || userId,
    }));
  }

  /**
   * Current user saw a talk announcement in their subscribed chatroom. Receiver-driven intake still
   * works when the sender's on-screen member list is wrong (e.g. a room mismatch).
   */
  private async ingestIncomingTalkAnnouncement(
    talkId: string,
    senderId: string,
    senderName: string,
    talkData: any,
    opts: { deliveryChatroomId?: string; graphArrival?: { omit?: string[] } } = {},
  ): Promise<boolean> {
    if (!this.currentUser) return false;
    if (
      !(await this.shouldAcceptIncomingTalkAsync({
        senderId,
        talkData: talkData as Record<string, unknown>,
        ...(opts.deliveryChatroomId ? { deliveryChatroomId: opts.deliveryChatroomId } : {}),
      }))
    ) {
      return false;
    }

    const delivery = { talkId, talkData: talkData as Record<string, unknown>, senderId, senderName };
    if (opts.graphArrival && this.coreRequest) {
      // A graph arrival: the core lists it from the graph (OPEN-106 step 2e); the row is shown now
      // and the list is read again shortly.
      const omit = opts.graphArrival.omit;
      await this.coreRequest({ name: 'graph.acceptArrival', talkId, from: senderId, senderName, ...(omit?.length ? { omit } : {}) });
      const key = mergeIncomingTalkCluster(null, delivery).identityKey;
      this.mergeIncomingClusterIntoUi([mergeIncomingTalkCluster(this.incomingRows.find((row) => row.identityKey === key), delivery)]);
      this.scheduleIncomingRefresh();
    } else {
      this.mergeIncomingClusterIntoUi(this.mergeLocalIncoming([delivery]));
    }

    return true;
  }

  /**
   * Full talk-completion flow. Three sequential steps:
   *
   * 1. Sync QA preferences — persist the user's chosen answers to their profile (Gun, SEA-signed).
   *
   * 2. Save the client-side chatbot template — stored in localStorage so the chatbot UI
   *    can use it for a rapid re-announce.
   *
   * 3. Submit the response via the direct mesh P2P path (P0 step 7: server talk delivery removed).
   *    Match/conversation creation happens fully client-side via submitTalkResponsePairDirect.
   */
  private async handleTalkCompleted(data: {
    talkId: string;
    /** The My Talks row holding this answer when it differs (the same content answered before). */
    localTalkId?: string;
    answers: any[];
    talkData?: any;
    isChatbotResponse?: boolean;
    /** docs/TODO.md — the receiver picked the dedicated "Ignore" choice (a talk-level
     *  opt-out, distinct from any of the asker's own provided answers): the sender must
     *  receive nothing at all. Local bookkeeping above still runs as normal. */
    withholdFromSender?: boolean;
  }, releaseLine?: () => void): Promise<void> {
    console.log('📝 User completed talk:', data);
    // Starter contacts are local demo senders. Their Talks exercise the normal Answer/Copy
    // UI and local Q&A memory, but there is no remote identity to deliver a response to.
    if (data.talkData?.starterContactId) {
      void this.answerSendersOfStarterTag(data.talkData);
      return;
    }
    const isChatbot = !!data.isChatbotResponse;
    const locallyLooksLikeMatch =
      !!data.talkData &&
      checkIfMatch(data.talkData, data.answers, await this.resolveResponderSelfTagForAnswers(data.talkData, data.answers));
    const isE2eLocalOnlyReject =
      data.talkData?.e2eLocalOnlyReject === true &&
      !locallyLooksLikeMatch &&
      data.talkData?.authorId &&
      data.talkData.authorId !== this.currentUser?.id;

    if (isE2eLocalOnlyReject) {
      this.recordLocalTalkExchange(
        String(data.talkData.authorId),
        String(data.talkData.authorName || 'Unknown'),
        data.talkId,
        data.talkData,
        'mismatch',
        {
          answers: data.answers,
          direction: 'received',
          respondedAt: new Date().toISOString(),
        },
      );
      this.chatbotReplyEffects.markHandled(
        data.talkId,
        String(data.talkData.authorId),
        data.talkData,
      );
      return;
    }

    // Step 1 — sync QA preferences (best-effort: a transient Gun SEA write failure
    // must not abort step 3 which creates the match/conversation/contact).
    if (data.talkData && !data.withholdFromSender) {
      const pair = this.gunService.getStoredPair();
      if (pair) {
        // Not awaited: one record per question, and the answer must not wait for it (0.7 s).
        void this.userService.syncQuestionAnswersFromTalkCompletion(data.talkData, data.answers, {}, pair)
          .catch((syncErr) => console.warn('syncQuestionAnswersFromTalkCompletion failed (non-fatal):', syncErr));
      }
    }

    const chatroomId = this.chatroomService.getCurrentChatroomId();
    if (!chatroomId) return;

    // Step 2 — save client-side chatbot template (localStorage, UI cache only)
    // Saved before the mesh response so a rapid re-announce can use it immediately.
    if (data.talkData && locallyLooksLikeMatch && !isChatbot) {
      this.uiManager.saveChatbotTemplate(data.talkId, {
        answers: data.answers,
        talkData: data.talkData,
      });
    }

    // A manual response already handled this sender/talk pair. Do not let later Gun replays
    // or duplicate room announcements trigger a chatbot follow-up to the same announcer.
    if (!isChatbot && this.currentUser?.id && data.talkData?.authorId) {
      this.chatbotReplyEffects.markHandled(
        data.talkId,
        String(data.talkData.authorId),
        data.talkData,
      );
    }

    // The receiver picked the dedicated Ignore choice — a talk-level opt-out, not one of
    // the asker's own answers. Local bookkeeping (Steps 1-2 above) already ran; the sender
    // must receive nothing at all, so Step 3 never runs.
    if (data.withholdFromSender) {
      console.log('🙅 Talk withheld from sender (receiver ignored):', data.talkId);
      return;
    }

    // Step 3 — submit via direct mesh P2P path (P0 step 7: server delivery removed).
    // All match/conversation creation happens inside submitTalkResponsePairDirect.

    if (data.talkData?.authorId && data.talkData.authorId !== this.currentUser?.id) {
      await this.submitTalkResponsePairDirect({
        talkId: data.talkId,
        ...(data.localTalkId && data.localTalkId !== data.talkId ? { localTalkId: data.localTalkId } : {}),
        talkData: data.talkData,
        answers: data.answers,
        isChatbotResponse: isChatbot,
        authorId: String(data.talkData.authorId),
        authorName: (data.talkData?.authorName && data.talkData.authorName !== 'Unknown'
          ? data.talkData.authorName
          : undefined) || String(data.talkData.authorName || 'Unknown'),
        isAutoResponse: !data.answers.some((a: any) => a?.mode === 'manual'),
        ...(releaseLine ? { releaseLine } : {}),
      });
    }
    // If no authorId (e.g. self-test or malformed talk), no-op: mesh delivery requires an author.
  }

  /** The My Talks row already holding my answer to this content (`answered-talks.ts`), if any. */
  private answeredRowFor(talkData: any): string | undefined {
    try { return getAnsweredTalkId(getTalkContentKey(talkData)); } catch { return undefined; }
  }

  /** Everyone else who sent me this Talk's content: the other senders on its incoming row. */
  private otherSendersOf(talkId: string, authorId: string): Array<{ senderId: string; senderName: string; talkId: string }> {
    const row = this.incomingRows.find((r) => r.latestTalkId === talkId || Object.values(r.talkIds ?? {}).includes(talkId)
      || Object.values(r.senders ?? {}).some((sender) => sender.lastTalkId === talkId));
    if (!row) return [];
    return Object.values(row.senders ?? {})
      .filter((sender) => sender.senderId && sender.senderId !== authorId && sender.senderId !== this.currentUser?.id)
      .map((sender) => ({ senderId: sender.senderId, senderName: sender.senderName, talkId: sender.lastTalkId || talkId }));
  }

  private async submitTalkResponsePairDirect(params: {
    talkId: string;
    /**
     * The My Talks row this answer is kept in, when the same content was answered before under
     * another Talk (one row, answered once): the exchange is recorded against it, so a person's
     * Talks lead to that row. `talkId` is still the Talk answered and sent.
     */
    localTalkId?: string;
    talkData: any;
    answers: any[];
    isChatbotResponse: boolean;
    authorId: string;
    authorName: string;
    isAutoResponse: boolean;
    /** Called once my writes are done: the answer queue may start the next answer (OPEN-120). */
    releaseLine?: () => void;
  }): Promise<void> {
    await this.responseSubmitEffects.submit(params);
  }

  /**
   * My own self-tag for the last question of a would-be match, if I've ever recorded one for
   * this exact question text (see ui-manager.ts's getMySelfTagForQuestionText /
   * exact-chatbot-memory.ts) — passed into checkIfMatch's Pair-tag-ancestor veto so a manual
   * answer gets the same protection the chatbot's auto-reply already has via findAutoAnswer.
   * Undefined (no veto) if I have no self-tag history for this question or the talk declares no
   * qualifying Pair-tag ancestor.
   */
  private async resolveResponderSelfTagForAnswers(talkData: any, answers: any[]): Promise<string | undefined> {
    // My side only matters against a Pair-tag question (`pairTag`, checkIfMatch): a
    // Talk without one skips the lookup, which walks every Talk of mine (every starter-tag answer
    // asked it, ~1500 storage reads a minute on a phone, 2026-11-21).
    if (!Array.isArray(talkData?.questions) || !talkData.questions.some((q: any) => q?.pairTag)) return undefined;
    const lastAnswer = answers?.[answers.length - 1];
    const question = talkData?.questions?.find((q: any) => q.id === lastAnswer?.questionId);
    if (!question?.text) return undefined;
    return this.uiManager.getMySelfTagForQuestionText(question.text, talkData?.language);
  }

  /**
   * docs/TODO.md §JJ residual gap: the talkId of MY OWN talk that taught the memorized answer
   * to this would-be match's last question, if any — mirrors `resolveResponderSelfTagForAnswers`
   * above exactly (same "last question" heuristic, same chatbot-memory lookup shape). Lets
   * `submitTalkResponsePairDirect` narrow `recordMyDealTalkForConversation` to a specific one
   * of my own deal-eligible talks even when THIS match was formed by answering someone ELSE's
   * incoming talk (as a responder) rather than by someone answering my own talk (as an author) —
   * the case `recordMyDealTalkForConversation`'s other call sites already cover. Undefined when
   * I have no such memory (e.g. I've never self-answered a talk of my own with this exact
   * question text), in which case `maybeFinalizeConfirmedDeal` keeps its existing "disable every
   * active listing" fallback.
   */
  private async resolveResponderSourceTalkIdForAnswers(talkData: any, answers: any[]): Promise<string | undefined> {
    // Last answered question first. A deal Talk ends with its Pair tag ("Sell" on a driver's Talk),
    // the same word on every listing and never a question of mine ("Buy" on mine), so the
    // questions before it are asked too (e2e taxi §JJ).
    for (const answer of [...(answers ?? [])].reverse()) {
      const question = talkData?.questions?.find((q: any) => q.id === answer?.questionId);
      if (!question?.text) continue;
      const source = await this.uiManager.getMySourceTalkIdForQuestionText(question.text, talkData?.language);
      if (source) return source;
    }
    return undefined;
  }

  /** Resolve full talk using the receiver-owned local incoming-talk index. */
  private async loadFullTalkViaIncomingIdentity(identityKey: string): Promise<Talk | null> {
    if (!this.currentUser?.id) return null;
    try {
      const clusters = await this.collectIncomingRows();
      const cluster = clusters.find(
        (c: any) =>
          c &&
          (c.identityKey === identityKey ||
            (c.identityAliases &&
              typeof c.identityAliases === 'object' &&
              c.identityAliases[identityKey])),
      );
      if (!cluster) return null;
      const latestTalkId = pickLatestTalkIdFromIncomingCluster(cluster);
      if (!latestTalkId) return null;
      const cached = this.peerMeshService?.getCachedTalkBody(latestTalkId);
      if (cached) return cached as unknown as Talk;
      if (cluster.questionsJson) {
        try {
          const sender = Object.values(cluster.senders || {}).find(
            (candidate: any) => candidate?.lastTalkId === latestTalkId,
          ) as any;
          return {
            id: latestTalkId,
            title: cluster.title,
            type: cluster.type,
            language: cluster.language,
            authorId: sender?.senderId || '',
            authorName: sender?.senderName || 'Unknown',
            questions: JSON.parse(cluster.questionsJson),
            isAdult: false,
            tags: [],
            createdAt: new Date(cluster.updatedAt),
            isTemplate: false,
            usageCount: 0,
          } as unknown as Talk;
        } catch {
          /* retry the legacy lookup below */
        }
      }
      return this.talkService.getTalkWithRetry(latestTalkId);
    } catch {
      return null;
    }
  }

  private subscribeToIncomingTalks(): void {
    if (!this.currentUser) return;
    console.log('👂 Subscribing to incoming talk clusters for:', this.currentUser.id);

    // The list is built from graph arrivals (OPEN-106 step 2e): graph events refresh it.
    void this.refreshIncomingTalkClustersFromLocalGun();
  }

  /** Rows of Talks that did not come over a graph link, kept in memory. */
  private mergeLocalIncoming(items: Array<{ talkId: string; talkData: Record<string, unknown>; senderId: string; senderName: string }>): IncomingTalkClusterWire[] {
    return items.map((item) => {
      const key = mergeIncomingTalkCluster(null, item).identityKey;
      const cluster = mergeIncomingTalkCluster(this.localIncomingClusters.get(key), item);
      this.localIncomingClusters.set(cluster.identityKey, cluster);
      return cluster;
    });
  }

  /** The incoming list: graph arrivals the app accepted, then the rows kept in memory. */
  private async collectIncomingRows(): Promise<IncomingTalkClusterWire[]> {
    const graphRows: IncomingTalkClusterWire[] = await this.coreRequest?.({ name: 'graph.incoming' }).catch(() => []) ?? [];
    const byKey = new Map<string, IncomingTalkClusterWire>(graphRows.map((row) => [row.identityKey, row]));
    for (const row of this.localIncomingClusters.values()) if (!byKey.has(row.identityKey)) byKey.set(row.identityKey, row);
    return [...byKey.values()];
  }

  /** Read the list again shortly: a burst of arrivals reads it once. */
  private scheduleIncomingRefresh(delayMs = 150): void {
    if (this.incomingApiRefreshTimer) clearTimeout(this.incomingApiRefreshTimer);
    this.incomingApiRefreshTimer = setTimeout(() => {
      this.incomingApiRefreshTimer = undefined;
      void this.refreshIncomingTalkClustersFromLocalGun();
    }, delayMs);
  }

  /**
   * E2E: deliver pending OUT talks using the same register + Gun path as Broadcast, without the audience modal.
   */
  /** "Sent to N of M" (§3.7): count delivery acks from the people on my list as the loop reaches them. */
  private startNearbyBroadcastProgress(chatroomId: string, talkIds: readonly string[], total: number, recipientIds: readonly string[]): void {
    // Nearby and Places are both my list (§3.7 "Places in v3"): the same progress applies.
    if (!isPersonalListScope(chatroomId)) return;
    if (total > 0) this.uiManager.animateMapBroadcast('outgoing', this.currentUser?.id, chatroomId, recipientIds);
    const previous = this.nearbyBroadcast;
    // The same Talks again (a retried send of the same broadcast) keep the deliveries counted so far.
    const same = previous && previous.talkIds.size === talkIds.length && talkIds.every((id) => previous.talkIds.has(id));
    this.nearbyBroadcast = same ? { ...previous, total } : { talkIds: new Set(talkIds), total, delivered: new Set() };
    const delivered = this.nearbyBroadcast.delivered.size;
    this.uiManager.setNearbyBroadcastProgress({ sent: Math.min(delivered, total), total });
  }

  /** One person acknowledged a Talk of the latest Nearby broadcast (outbox ack or a live send's ack). */
  private noteNearbyDelivery(talkId: string, recipientUserId: string): void {
    const progress = this.nearbyBroadcast;
    if (!progress?.talkIds.has(talkId) || progress.delivered.has(recipientUserId)) return;
    progress.delivered.add(recipientUserId);
    this.uiManager.setNearbyBroadcastProgress({ sent: Math.min(progress.delivered.size, progress.total), total: progress.total });
  }

  /**
   * E2E: offer this Talk over graph links to these people (the room's members when none), as the
   * raw Talk frame send used to: no ledger, suppression or audience checks. Returns who was offered.
   */
  public async offerTalkForE2e(talk: Record<string, any>, recipientUserIds?: string[]): Promise<string[]> {
    const me = this.currentUser;
    if (!me?.id) throw new Error('offerTalkForE2e: no user');
    if (!this.graphLinks?.isRunning()) await this.startGraphLinks();
    if (!this.coreRequest || !this.graphLinks?.isRunning()) throw new Error('offerTalkForE2e: graph links are not running');
    const talkId = String(talk.id || '');
    if (!talkId) throw new Error('offerTalkForE2e: the Talk needs an id');
    const recipients = [...new Set(recipientUserIds?.length ? recipientUserIds : this.peerMeshService?.roomMemberIds() ?? [])]
      .filter((id) => id && id !== me.id && id !== TECHSUPPORT_ROOT_USER_ID);
    // Every question and choice needs an id in the graph (a spec's hand-written Talk may omit them).
    const questions = Array.isArray(talk.questions) ? talk.questions.map((q: any, qi: number) => ({
      ...q, id: q?.id || `q_${qi}`,
      answers: Array.isArray(q?.answers) ? q.answers.map((a: any, ai: number) => ({ ...a, id: a?.id || `a_${qi}_${ai}` })) : [],
    })) : [];
    const body = { ...talk, questions, id: talkId, authorId: me.id };
    // The author's own copy, read when answers come back.
    this.peerMeshService?.cacheTalkBody(talkId, body);
    const result = await this.coreRequest({
      name: 'graph.offer', talkId, recipients, talk: body,
      context: { roomId: this.chatroomService.getCurrentChatroomId() ?? null, broadcastAt: new Date().toISOString(), authorName: me.stageName || me.id },
      // An injection: no exchange suppression or send limit (the version rule still holds).
      suppress: false, unlimitedForTesting: true,
    });
    if (!result.known) throw new Error(`offerTalkForE2e: ${talkId} could not be written to the graph`);
    // As a broadcast does for someone whose link is not open yet: open it and offer again, for a
    // while. Before, a waiting recipient was reported as offered and never got the Talk.
    let waiting: string[] = result.waiting ?? [];
    for (let attempt = 0; waiting.length && attempt < 15; attempt += 1) {
      await Promise.all(waiting.map((id) => this.graphLinks?.open(id).catch(() => false)));
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const again = await this.coreRequest({
        name: 'graph.offer', talkId, recipients: waiting, talk: body,
        context: { roomId: this.chatroomService.getCurrentChatroomId() ?? null, broadcastAt: new Date().toISOString(), authorName: me.stageName || me.id },
        suppress: false, unlimitedForTesting: true,
      });
      waiting = again.waiting ?? [];
    }
    if (waiting.length) console.warn(`[graph-link] offerTalkForE2e: ${talkId} still waits for a link to ${waiting.length} person(s)`);
    return recipients;
  }

  public async deliverPendingBroadcastTalksForE2e(
    minReceivers = 1,
    opts: {
      skipAudiencePreview?: boolean;
      skipDeliveryAcks?: boolean;
      receiverUsers?: Array<{ userId: string; stageName?: string }>;
      talkIds?: readonly string[];
    } = {},
  ): Promise<{ talksSent: number; receivers: number }> {
    if (!this.currentUser) throw new Error('App not ready for E2E broadcast delivery');
    const chatroomId = this.chatroomService.getCurrentChatroomId();
    if (!chatroomId) throw new Error('No current chatroom for E2E broadcast delivery');
    // Publish only registered held Talks within the requested scope (OPEN-112).
    const held = (window as unknown as { __e2eHeldTalkIds?: string[] }).__e2eHeldTalkIds;
    const requested = opts.talkIds ? new Set(opts.talkIds) : null;
    if (Array.isArray(held) && held.length > 0) {
      const mine = getMyTalks();
      for (const talkId of held) if ((!requested || requested.has(talkId)) && mine[talkId]?.disabled) mine[talkId].disabled = false;
      setMyTalks(mine);
      (window as unknown as { __e2eHeldTalkIds?: string[] }).__e2eHeldTalkIds = requested ? held.filter((id) => !requested.has(id)) : [];
    }
    const members = this.uiManager.getCurrentChatroomMembers();
    let broadcastableIds = this.uiManager.getBroadcastableTalkIds();
    if (broadcastableIds.length === 0) broadcastableIds = this.uiManager.getPendingBroadcastTalkIds();
    if (requested) broadcastableIds = broadcastableIds.filter((id) => requested.has(id));
    const receivers = Array.isArray(opts.receiverUsers) && opts.receiverUsers.length > 0
      ? opts.receiverUsers
          .filter((user) => user.userId && user.userId !== this.currentUser!.id && user.userId !== TECHSUPPORT_ROOT_USER_ID)
          .map((user) => ({ userId: user.userId, stageName: user.stageName || user.userId }))
      : await this.resolveBroadcastReceivers(chatroomId, members);
    if (receivers.length < minReceivers && !(minReceivers === 0 && receivers.length === 0)) {
      throw new Error(`receiverIds=${receivers.length} room=${chatroomId}`);
    }
    const targetCount = receivers.length;
    if (!Array.isArray(broadcastableIds) || broadcastableIds.length === 0) {
      this.uiManager.setBroadcastBulkAck(0, targetCount);
      return { talksSent: 0, receivers: targetCount };
    }
    const activeCollection = this.ensureMatchCollectionSession(chatroomId);
    const collectionLocation = activeCollection
      ? await this.matchCollectionSendLocation(chatroomId)
      : undefined;
    const peerPoints = activeCollection
      ? Object.fromEntries(this.nearbyV3?.service.entries().map((entry) => [entry.card.userId, entry.card.point]) ?? [])
      : undefined;
    recordMatchCollectionDelivery({
      talkIds: broadcastableIds,
      peerIds: receivers.map((receiver) => receiver.userId),
      ...(collectionLocation ? { location: collectionLocation } : {}),
      ...(peerPoints ? { peerPoints } : {}),
    });
    this.syncNativeBackgroundAgent();
    this.startNearbyBroadcastProgress(chatroomId, broadcastableIds, targetCount, receivers.map((receiver) => receiver.userId));
    const releaseInFlight = this.markTalkBroadcastsInFlight(broadcastableIds);
    try {
      let sent = 0;
      const talkPayloads: Array<{ tid: string; talk: Talk }> = [];
      for (const talkId of broadcastableIds) {
        let talk = this.uiManager.getBroadcastTalkPayload(talkId);
        if (!talk) {
          talk = await this.talkService.getTalkWithRetry(talkId, { attempts: 15, gapMs: 100 });
        }
        if (!talk) continue;
        const tid = String(talk.id || talkId);
        talk = { ...talk, id: tid, authorId: talk.authorId || this.currentUser.id };
        if (this.isTalkExpiredForDelivery(talk)) continue;
        talkPayloads.push({ tid, talk: talk as Talk });
      }
      if (talkPayloads.length === 0) {
        throw new Error('no talk payloads for E2E broadcast delivery');
      }
      if (receivers.length === 0) {
        const attempted = talkPayloads
          .filter(({ tid }) => this.uiManager.getBroadcastableTalkIds().includes(tid))
          .length;
        this.uiManager.setBroadcastBulkAck(attempted, 0);
        return { talksSent: attempted, receivers: 0 };
      }
      // Mesh delivery fans out to resolved receivers directly; no server preview needed.
      const previews: BroadcastAudiencePreview[] = [];
      const previewByTalkId = new Map(previews.map((p) => [p.talkId, p]));
      const REGISTER_BATCH = 5;
      for (let i = 0; i < talkPayloads.length; i += REGISTER_BATCH) {
        const batch = talkPayloads.slice(i, i + REGISTER_BATCH);
        const batchResults = await Promise.all(
          batch.map(async ({ tid, talk }) => {
            const preview = previewByTalkId.get(tid);
            const eligibleIds =
              usesMeshTalkDelivery(this.p2pRuntimeFlags) || preview?.previewUnavailable || !Array.isArray(preview?.eligibleReceiverIds)
                ? undefined
                : preview.eligibleReceiverIds;
            return this.durableDelivery.talks.deliver({
              talkId: tid, talk, receivers, ...(eligibleIds ? { eligibleIds } : {}),
            });
          }),
        );
        sent += batchResults.filter(Boolean).length;
      }
      this.uiManager.setBroadcastBulkAck(sent, targetCount);
      return { talksSent: sent, receivers: targetCount };
    } finally {
      releaseInFlight();
    }
  }

  /**
   * E2E: await the same IN-list merge as the Talks tab. The tab emits
   * `needIncomingTalkClusters` without awaiting; Playwright needs a promise-bound sync.
   */
  public async syncIncomingClustersFromServer(): Promise<void> {
    // R-a step 7: Gun p2pMeshTalkBodies/* rendezvous path removed; clusters arrive via mesh or mailbox drain.
    // A mesh send can fall back to the encrypted mailbox when the receiver's DataChannel
    // is not ready yet.  The periodic drain is deliberately asynchronous, so an explicit
    // E2E sync must drain first; otherwise it can repeatedly observe the old local Gun
    // snapshot while the correctly delivered envelope is still waiting on the server.
    await this.drainMailbox();
    await this.refreshIncomingTalkClustersFromLocalGun();
    if (this.e2eSeededIncomingClusters.length > 0) {
      this.mergeIncomingClusterIntoUi(this.e2eSeededIncomingClusters);
    }
  }

  /**
   * Step 7: setSkipDirectTalkStatsForE2e removed — client stats POST deleted.
   * Step 8 E2E hook: set quota unlimited for high-fanout rebroadcast specs.
   */
  public setTalkLedgerQuotaUnlimitedForE2e(unlimited: boolean): void {
    this.talkSendQuotaUnlimitedForE2e = unlimited === true;
  }

  public setTalkLedgerSuppressionDisabledForE2e(disabled: boolean): void {
    this.talkLedgerSuppressionDisabledForE2e = disabled === true;
  }

  public setMailboxFallbackDisabledForE2e(disabled: boolean): void {
    this.mailboxFallbackDisabledForE2e = disabled === true;
  }

  public getFetchedAttachmentBytesLengthForE2e(cid: string): number {
    const bytes = this.fetchedAttachmentBytesByCid.get(String(cid || '').trim());
    return bytes ? bytes.length : 0;
  }

  /**
   * E2E read helper (OPEN-106 step 3): who I exchanged what with (`peers`: atoms passed and
   * answered), my Talks' versions and who was sent which (`talks`), how I decided each answer to
   * the Talks given (`outcomes[talkId][responderId]`), my own answer to each per author
   * (`responded[talkId][authorId]`) and when each was deleted (`deleted`), all from the device graph.
   */
  public async getExchangesForE2e(talkIds: string[] = []): Promise<unknown> {
    await refreshExchangeState();
    const core = this.coreRequest;
    const outcomes: Record<string, Record<string, unknown>> = {};
    const deleted: Record<string, number | null> = {};
    const responded: Record<string, unknown> = {};
    if (core) {
      for (const talkId of talkIds) {
        deleted[talkId] = await core({ name: 'graph.deletedAt', talkId });
        responded[talkId] = await core({ name: 'graph.respondedTo', talkId });
      }
      const ids = talkIds.length ? talkIds : Object.keys(exchangeStateSnapshot().talks);
      const decided = await core({ name: 'graph.outcomes', talkIds: ids });
      for (const [talkId, responders] of Object.entries(decided as Record<string, Record<string, string>>)) {
        outcomes[talkId] = {};
        for (const responderId of Object.keys(responders)) {
          outcomes[talkId]![responderId] = await core({ name: 'graph.outcome', talkId, responderId });
        }
      }
    }
    return { ...exchangeStateSnapshot(), outcomes, deleted, responded };
  }

  /** E2E: the atom a tag word is exchanged as (`ix/exchanged/<peer>`), whoever's Talk it is in. */
  public exchangeTagAtomForE2e(word: string): string {
    return tagAtom(word);
  }

  /**
   * docs/TODO.md §W Gap 2 E2E hook: the screens' view counts this Talk as already passed to the
   * peer, for tests of what the screens offer (no real send, so the core is not changed).
   */
  public async markTalkSentToPeerForE2e(params: { peerId: string; talkId: string; talkData: unknown; sentAt?: string }): Promise<void> {
    markExchangedForTesting(params.peerId, params.talkData);
  }

  /**
   * TODO §S Item 7 E2E hooks: drive real interaction-ledger + message activity fast
   * enough (via direct service calls, not hundreds of real UI actions) to actually cross
   * LEDGER_CHECKPOINT_INTERVAL/LEDGER_RETENTION_WINDOW and MESSAGE_CHECKPOINT_INTERVAL/
   * MESSAGE_RETENTION_WINDOW in a real browser, so the design note's own numbered
   * requirements (checkpoint+prune actually fires; old nodes gone + checkpoint valid; an
   * offline-during-pruning peer still catches up; message history still renders correctly
   * up to the retention window) can be proven end to end rather than only at the unit
   * level. Mirrors the existing setTalkLedgerQuotaUnlimitedForE2e-style narrow test hooks
   * above — never a raw exposure of the whole service instance.
   */
  public async appendLedgerEventsForE2e(count: number): Promise<void> {
    if (!this.ledgerService) return;
    for (let i = 0; i < count; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await this.ledgerService.appendEvent(InteractionKind.TALK_CREATED, {
        talkId: `e2e-ledger-fill-${i}-${Date.now()}`,
        title: `E2E ledger fill ${i}`,
        type: 'flow',
        language: 'en',
      });
    }
  }

  public getLedgerStateForE2e(): Record<string, number> {
    return this.ledgerService?.getState() ?? {};
  }

  public async isLedgerRawEventPresentForE2e(seq: number): Promise<boolean> {
    if (!this.ledgerService || !this.currentUser?.id) return false;
    const event = await this.ledgerService.getEventBySeq(this.currentUser.id, seq);
    return event !== null;
  }

  public async pushLedgerSyncToPeerForE2e(peerId: string): Promise<void> {
    const session = listP2PSessions().find(
      (candidate) => candidate.getOtherUserId() === peerId && candidate.hasLedgerHooks(),
    );
    session?.synchronizeLedger();
  }

  /**
   * Reads the checkpoint event at `checkpointEventSeq` (the caller computes this from the
   * known LEDGER_CHECKPOINT_INTERVAL cadence — a checkpoint covering seqs 1..N lands at
   * seq N+1) and confirms it verifies via the service's own verifyEvent, not a
   * re-implementation. Returns null if no such event exists yet.
   */
  public async getLedgerCheckpointVerifiedForE2e(
    checkpointEventSeq: number,
  ): Promise<{ verified: boolean; count: number; rangeStart: number; rangeEnd: number } | null> {
    if (!this.ledgerService || !this.currentUser?.id) return null;
    const event = await this.ledgerService.getEventBySeq(this.currentUser.id, checkpointEventSeq);
    if (!event || event.kind !== InteractionKind.CHECKPOINT_CREATED) return null;
    const verified = await this.ledgerService.verifyEvent(event);
    const content = event.content as { count: number; rangeStart: number; rangeEnd: number };
    return { verified, count: content.count, rangeStart: content.rangeStart, rangeEnd: content.rangeEnd };
  }

  public async sendConversationMessagesForE2e(
    conversationId: string,
    otherUserId: string,
    count: number,
    textPrefix: string,
  ): Promise<void> {
    if (!this.currentUser?.id) return;
    for (let i = 0; i < count; i += 1) {
      // Explicit, predictable messageId — the wire's own Gun key is otherwise a random/
      // timestamp id unrelated to send order, and its `text` field is SEA ciphertext for
      // direct-p2p, so a caller has no other reliable way to identify "the Nth message
      // sent" from outside the running app (e.g. via a raw Gun snapshot in a test).
      // eslint-disable-next-line no-await-in-loop
      await this.conversationService.sendMessage(conversationId, this.currentUser.id, `${textPrefix}-${i}`, {
        otherUserId,
        messageId: `${textPrefix}-${i}`,
      });
    }
  }

  public async seedIncomingTagTalkForE2e(params: {
    keyword: string;
    senderId: string;
    senderName: string;
  }): Promise<void> {
    await this.seedIncomingTagTalksForE2e([params]);
  }

  public async seedIncomingTagTalksForE2e(paramsList: Array<{
    keyword: string;
    senderId: string;
    senderName: string;
  }>): Promise<void> {
    if (!this.currentUser?.id) return;
    const items = paramsList.flatMap((params) => {
      const keyword = String(params.keyword || '').trim();
      const senderId = String(params.senderId || '').trim();
      if (!keyword || !senderId || senderId === this.currentUser?.id) return [];
      const talkId = `e2e-tag-${senderId}-${keyword.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const talkData = {
        id: talkId,
        title: keyword,
        type: 'tag',
        language: 'en',
        authorId: senderId,
        authorName: params.senderName || senderId,
        e2eLocalOnlyReject: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        questions: [
          {
            id: `${talkId}-q`,
            text: keyword,
            answers: [
              { id: 'match', text: 'Match.', isMatch: true },
              { id: 'ignore', text: 'Ignore.', isIgnore: true },
            ],
          },
        ],
      };
      this.e2eSeededTagTalks.set(keyword.toLowerCase(), talkData);
      return [{ talkId, talkData, senderId, senderName: params.senderName || senderId }];
    });
    const clusters = this.mergeLocalIncoming(items);
    this.e2eSeededIncomingClusters.push(...clusters);
    await this.refreshIncomingTalkClustersFromLocalGun();
    this.mergeIncomingClusterIntoUi(clusters);
  }

  /**
   * Generic incoming-talk seed for E2E specs that need a real IN row + real response-modal
   * UI without waiting on a live mesh/WebRTC round trip (e.g. mobile-viewport specs where the
   * point under test is the response dialog, not delivery). Mirrors {@link seedIncomingTagTalkForE2e}
   * but accepts any talk type/shape as-is (flow/route/survey/tag) instead of hardcoding a tag talk.
   * Also caches the talk body on the local mesh service so {@link resolveMeshTalkData} (used by the
   * "View" button's demandFullTalk handler) resolves it without a network round trip.
   */
  public async seedIncomingTalkForE2e(params: {
    talkData: Record<string, unknown>;
    senderId: string;
    senderName: string;
  }): Promise<void> {
    if (!this.currentUser?.id) return;
    const senderId = String(params.senderId || '').trim();
    const talkId = String(params.talkData?.id || '').trim();
    if (!talkId || !senderId || senderId === this.currentUser.id) return;
    const talkData = { ...params.talkData, authorId: senderId, authorName: params.senderName || senderId };
    this.ensurePeerMeshService()?.cacheTalkBody?.(talkId, talkData);
    const [cluster] = this.mergeLocalIncoming([{ talkId, talkData, senderId, senderName: params.senderName || senderId }]);
    this.e2eSeededIncomingClusters.push(cluster!);
    await this.refreshIncomingTalkClustersFromLocalGun();
    this.mergeIncomingClusterIntoUi([cluster]);
  }

  public openSeededTagResponseForE2e(keyword: string): boolean {
    const talk = this.e2eSeededTagTalks.get(String(keyword || '').trim().toLowerCase());
    if (!talk) return false;
    this.uiManager.showTalkResponseDialog(talk as unknown as Talk, { skipAutoAnswer: true });
    return true;
  }

  /** One read of the list at a time; a burst of arrivals shares one more read (`coalesced`). */
  private readonly refreshIncomingTalkClustersFromLocalGun = coalesced(async (): Promise<void> => {
    if (!this.currentUser?.id) return;
    // Read only: rows are never written back (that once made a write/refresh loop on phones).
    this.applyIncomingTalkClusters(await this.collectIncomingRows());
  }, 1_500);

  /** These rows replace the shown rows with the same content; the others stay. */
  private mergeIncomingClusterIntoUi(clusters: any[]): void {
    const next = new Map<string, any>(this.incomingRows.map((row) => [row.identityKey, row]));
    for (const cluster of clusters) if (cluster?.identityKey) next.set(cluster.identityKey, cluster);
    this.applyIncomingTalkClusters([...next.values()]);
  }

  /** Show exactly these rows (one per content). */
  private applyIncomingTalkClusters(clusters: any[]): void {
    const next: Record<string, any> = {};
    for (const c of clusters) {
      if (c?.identityKey) {
        next[c.identityKey] = c;
      }
    }
    const list = Object.values(next).filter((c: any) => c && c.identityKey);
    this.incomingRows = list;
    this.uiManager.setIncomingTalkClusters(list);
    this.uiManager.displayTalksList();
  }

  /**
   * The talk-independent DM thread with a peer (redesign §5): one conversation per
   * pair with `talkId: 'direct'`, kept separate from per-matched-talk threads so DM
   * and thread messages never leak into each other. The TechSupport pair reuses its
   * dedicated support channel.
   */
  private async findOrCreateDirectConversation(peerId: string, peerName: string): Promise<string> {
    if (!this.currentUser) throw new Error('Not logged in');
    // TechSupport's conversation id is a deterministic constant (conv_support_<root>_<userId>),
    // never the generic conv_pair_ id `createConversation` below would mint. Routing through
    // ensureSupportConversationRecord() (rather than just computing the id string) also avoids
    // a real startup race: the localStorage-lookup fallback below only finds the support
    // conversation once ensureSupportBootstrapForCurrentUser's own boot-time call has finished
    // writing it, and a click on the TechSupport contact card before that write lands used to
    // fall through and create an ordinary conv_pair_ conversation instead — which the server's
    // POST /api/support/messages/:conversationId route always 400s (it only accepts ids that
    // start with conv_support_), even though the message itself still lands fine in Gun. Just
    // returning the computed id string without materializing the record was not enough either:
    // showConversationDetail requires an existing getMyConversations() entry for the id it's
    // given, so a click that outraced the boot-time bootstrap still hit "conversation not
    // found" and silently did nothing. ensureSupportConversationRecord() is idempotent
    // (addNewConversation merges), so calling it again here is a safe no-op once boot has
    // already written the record. This must also cover TechSupport's OWN operator session
    // replying to an ordinary user (this.currentUser.id === TECHSUPPORT_ROOT_USER_ID, peerId is
    // the ordinary user) — not just the ordinary user's own side (peerId === TECHSUPPORT_ROOT_
    // USER_ID) — otherwise the operator's own findOrCreateDirectConversation call falls through
    // to the generic conv_pair_/direct-p2p path below and the two sides end up in two different,
    // disconnected conversations that neither one ever sees the other's messages in.
    if (peerId === TECHSUPPORT_ROOT_USER_ID || this.currentUser.id === TECHSUPPORT_ROOT_USER_ID) {
      return this.techSupportRuntime.ensureConversation(peerId, peerName);
    }
    const conversations = getMyConversations();
    const existing = Object.entries(conversations).find(
      ([, conv]: [string, any]) =>
        conv?.otherUserId === peerId && (conv?.supportChannel === true || conv?.talkId === 'direct'),
    );
    if (existing) return existing[0];
    const conversationId = await this.conversationService.createConversation({
      userId1: this.currentUser.id,
      userName1: this.currentUser.stageName,
      userId2: peerId,
      userName2: peerName,
      talkId: 'direct',
    });
    await this.ingestConversationRecords([{
      conversationId,
      otherUserId: peerId,
      otherUserName: peerName,
      talkId: 'direct',
      createdAt: new Date().toISOString(),
    }]);
    return conversationId;
  }

  private async ingestConversationRecords(conversations: any[]): Promise<void> {
    await this.conversationProjectionEffects.ingestRecords(conversations);
  }

  private subscribeToUserConversations(): void {
    if (!this.currentUser) return;

    console.log('💬 Subscribing to user conversations for:', this.currentUser.id);

    this.conversationService.subscribeToUserConversations(
      this.currentUser.id,
      async (conversations) => {
        console.log('📨 New conversations detected:', conversations);
        await this.ingestConversationRecords(conversations);
      },
    );
  }

  private ensureConversationPreviewSubscription(conversationId: string): void {
    if (!this.currentUser || this.conversationPreviewUnsubscribers.has(conversationId)) return;
    const conversation = this.uiManager.getMyConversations()[conversationId];
    if (!conversation?.otherUserId) return;
    let disposed = false;
    let unsubscribe: () => void = () => undefined;
    this.conversationPreviewUnsubscribers.set(conversationId, () => {
      disposed = true;
      unsubscribe();
    });
    const subscribe = () => {
      if (disposed || !this.currentUser) return;
      unsubscribe = this.conversationService.subscribeToMessages(
        conversationId,
        (messages) => {
          // Support/device-sync compatibility records still enter the graph here. Ordinary direct
          // DMs are already graph events before this live notification fires (idempotent either way).
          if (conversationId.startsWith('conv_support_')) {
            this.recordConversationMessagesInGraph(conversationId, String(conversation.otherUserId), messages);
          }
          this.uiManager.syncConversationMessageSummary(conversationId, messages, this.currentUser!.id);
          void this.deviceSyncService.enqueueMessagesForConversation(
            conversationId,
            this.currentUser!.pub || this.currentUser!.id,
            messages.map((message: any): SyncedMessage => ({
              id: String(message.id),
              senderId: String(message.senderId),
              text: String(message.text ?? ''),
              timestamp: (message.timestamp instanceof Date ? message.timestamp : new Date(message.timestamp)).toISOString(),
              ...(message.talkId ? { talkId: String(message.talkId) } : {}),
              ...(message.channel ? { channel: message.channel } : {}),
            })),
          ).catch(() => {});
        },
        this.currentUser.id,
        conversation.otherUserId,
      );
    };
    subscribe();
  }

  /** Compatibility importer for support/device-sync batches; ordinary DMs write the graph directly. */
  private recordConversationMessagesInGraph(conversationId: string, otherUserId: string, messages: readonly any[]): void {
    this.conversationProjectionEffects.recordConversationMessages(
      conversationId,
      otherUserId,
      messages,
    );
  }

  /** Serialized graph write shared by live delivery, mailbox ingestion and device sync. */
  private writeConversationMessagesToGraph(
    conversationId: string,
    otherUserId: string,
    imports: Parameters<ConversationProjectionEffects['writeMessages']>[2],
  ): Promise<void> {
    return this.conversationProjectionEffects.writeMessages(conversationId, otherUserId, imports);
  }

  /**
   * One-shot bounded read of a conversation's currently-decrypted local messages, for
   * WebDeviceSyncService's one-time backfill at link/sync-activation time (see
   * `backfillExistingDataToPeer`). Wraps the ongoing `subscribeToMessages` API — the only message
   * read surface `WebConversationService` exposes — in a promise that resolves on its first
   * callback firing so the same graph-backed read path serves device sync too.
   */
  private snapshotLocalMessagesForSync(conversationId: string, otherUserId: string): Promise<SyncedMessage[]> {
    return this.conversationProjectionEffects.snapshotLocalMessages(
      conversationId,
      otherUserId,
    ) as Promise<SyncedMessage[]>;
  }

  /**
   * Online dots for Contacts, conversations and room members (§3.7 "Contacts online"): the people
   * whose card the hub saw in the last two reissue periods, asked by id, so a contact online
   * anywhere shows online. TechSupport has no Nearby card; it keeps the presence registry.
   */
  private async refreshConversationPresence(): Promise<void> {
    if (!this.currentUser) return;
    const presence = this.presenceClient ?? new P2PPresenceClient({ apiBase: this.getBackendApiBase() });
    try {
      const ids = new Set<string>();
      for (const conversation of Object.values(this.uiManager.getMyConversations() || {})) {
        const otherUserId = String((conversation as { otherUserId?: unknown })?.otherUserId || '');
        if (otherUserId) ids.add(otherUserId);
      }
      for (const known of this.currentUser.knownPeople ?? []) if (known.userId) ids.add(known.userId);
      for (const member of this.uiManager.getCurrentChatroomMembers()) ids.add(member.userId);
      ids.delete(this.currentUser.id);
      ids.delete(TECHSUPPORT_ROOT_USER_ID);
      const [online, peers] = await Promise.all([
        new FetchNearbyV3Hub(() => this.getBackendApiBase()).online([...ids]).catch(() => new Set<string>()),
        presence.fetchNearby(
          this.currentUser.id,
          200,
          this.activeExchangeRoomController?.getScope() ?? undefined,
        ).catch(() => []),
      ]);
      if (peers.some((peer) => peer.userId === TECHSUPPORT_ROOT_USER_ID)) online.add(TECHSUPPORT_ROOT_USER_ID);
      this.uiManager.setConversationOnlineStatus(online);
      // K1 item 3: same real-presence signal, kept fresh whenever we already refresh for
      // conversations rather than a separate poll loop.
      this.uiManager.setTechSupportOnlineStatus(online.has(TECHSUPPORT_ROOT_USER_ID));
    } catch {
      // Presence is supplemental list metadata; leave the existing state intact on failure.
    }
  }

  private refreshStatusBar(): void {
    const chatroomId = this.currentChatroomId || this.chatroomService.getCurrentChatroomId();
    if (!chatroomId || !this.currentUser) return;
    const chatroomName = this.getChatroomDisplayName(chatroomId);
    const memberCount = this.uiManager.getChatroomMemberCount(chatroomId) || 0;
    this.uiManager.updateStatusBar(
      this.currentUser.stageName,
      chatroomName,
      memberCount,
      this.uiManager.getTotalMatches(),
    );
  }

  private roomSessionState(): RoomSessionState {
    return {
      currentRoomId: this.currentChatroomId,
      travelModeActive: this.travelModeActive,
      travelHomeRoomId: this.travelHomeChatroomId,
      travelRoomId: this.travelChatroomId,
      travelNearbyPoint: this.travelNearbyPoint,
      pendingNearbyTravel: this.pendingNearbyTravel,
    };
  }

  private commitRoomSessionState(state: RoomSessionState): void {
    this.currentChatroomId = state.currentRoomId;
    this.travelModeActive = state.travelModeActive;
    this.travelHomeChatroomId = state.travelHomeRoomId;
    this.travelChatroomId = state.travelRoomId;
    this.travelNearbyPoint = state.travelNearbyPoint;
    this.pendingNearbyTravel = state.pendingNearbyTravel;
  }

  private subscribeRoomSession(roomId: string): void {
    this.subscribeToMessages(roomId);
    this.chatroomService.subscribeToMembers(roomId, (members) => {
      if (!this.currentUser) return;
      this.harvestRosterEpubs(members);
      this.observeNearbyRoomRoster(roomId, members);
      this.uiManager.updateChatroomMembers(members, this.currentUser.id);
      this.syncPeerMeshRoom(roomId, members);
      this.uiManager.updateStatusBar(
        this.currentUser.stageName,
        this.getChatroomDisplayName(roomId),
        this.countRoomMembers(members),
        this.uiManager.getTotalMatches(),
      );
    });
  }

  private async createCustomRoom(payload: CustomRoomRequest): Promise<void> {
    if (!this.currentUser) return;
    if (!this.locationConfirmed || !this.currentLocation) {
      this.uiManager.showNotification(this.uiManager.formatChatroomCreateFailed('location required'), 'error');
      return;
    }
    const anchorCell = LocationPrivacy.blurLocation(this.currentLocation).region;
    const anchor = parseAnchorCell(anchorCell);
    const pair = this.gunService.getStoredPair();
    if (!anchor || !pair?.pub || !pair?.priv) {
      this.uiManager.showNotification(this.uiManager.formatChatroomCreateFailed('signing identity unavailable'), 'error');
      return;
    }
    try {
      const descriptor = await createSignedPlaceDescriptor({
        name: payload.name,
        placeType: payload.type,
        ...(payload.description != null ? { description: payload.description } : {}),
        location: { latitude: anchor.latitude, longitude: anchor.longitude },
        pair,
      });
      const response = await fetchWithTimeout(`${this.getBackendApiBase()}/api/chatrooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          type: payload.type,
          createdBy: this.currentUser.id,
          anchorCell,
          descriptor,
          ...(payload.description != null ? { description: payload.description } : {}),
          ...(payload.businessInfo != null ? { businessInfo: payload.businessInfo } : {}),
        }),
      }, 10_000);
      const text = await response.text();
      let created: any = null;
      if (text) {
        try { created = JSON.parse(text); } catch { created = null; }
      }
      if (!response.ok) {
        this.showPlaceCreateRefusal(response.status, text);
        return;
      }
      const createdId = String(created?.id || '').trim();
      if (createdId) {
        this.uiManager.upsertCustomChatroomFromServer({
          id: createdId,
          name: String(created?.name || payload.name),
          type: created?.type === 'business' ? 'business' : 'custom',
          description: String(created?.description || payload.description || ''),
          createdBy: String(created?.createdBy || this.currentUser.id),
          ...(created?.createdAt != null ? { createdAt: created.createdAt } : {}),
          ...(created?.businessInfo != null || payload.businessInfo != null
            ? { businessInfo: created?.businessInfo ?? payload.businessInfo! }
            : {}),
          ...(created?.location != null ? { location: created.location } : {}),
        });
        this.uiManager.showChatroomDetail(createdId);
      }
      void this.refreshCustomChatroomsFromServer().then(() => this.subscribeToAllChatroomMemberCounts());
      this.uiManager.showNotification(this.uiManager.formatChatroomCreated(created?.name || payload.name), 'success');
    } catch (error) {
      this.uiManager.showNotification(this.uiManager.formatChatroomCreateFailed((error as Error).message), 'error');
    }
  }

  private setupEventHandlers(): void {
    // Handle UI events

    registerConnectivityEventHandlers({
      ui: this.uiManager,
      pruneContacts: () => this.scheduleContactsPrune(0),
      applySettings: async (settings) => {
        const mesh = this.ensurePeerMeshService();
        mesh?.updateForwardingSettings(settings.forwarding);
        if (mesh) this.uiManager.updateConnectivityDiagnostics(mesh.getForwardingDiagnostics());
        const bridge = readNearbyBridge();
        const scope = this.activeExchangeRoomController?.getScope();
        if (bridge && scope) bridge.setNearbyExchangeMode?.(settings.nearbyMode, scope.roomId);
        await this.peerHost?.syncSettings?.();
        await this.applyNearbyPrivacyMode(settings);
        this.whereaboutsTracking.sync();
        this.syncNativeBackgroundAgent();
      },
      setMatchCollection: (enabled) => {
        setMatchCollectionEnabled(enabled);
        if (enabled) this.ensureMatchCollectionSession(this.chatroomService.getCurrentChatroomId());
        else endMatchCollectionSession();
        this.syncNativeBackgroundAgent();
      },
    });
    this.uiManager.on('whereaboutsTrackingChanged', ({ enabled }: { enabled?: boolean }) => {
      this.whereaboutsTracking.sync(enabled === true);
      void this.peerHost?.syncSettings?.();
    });
    this.uiManager.on('closedLocationChanged', () => { void this.peerHost?.syncSettings?.(); });
    this.uiManager.on('eraseWhereaboutsPrecise', () => { void this.whereaboutsTracking.erasePrecise(); });

    registerConversationSessionHandlers({
      ui: this.uiManager,
      conversations: this.conversationService,
      currentUser: () => this.currentUser,
      onConversationAdded: (conversationId) => {
        this.refreshStatusBar();
        this.ensureConversationPreviewSubscription(conversationId);
        void this.refreshConversationPresence();
        const conversation = this.uiManager.getMyConversations()[conversationId];
        if (conversation && conversation.supportChannel !== true && this.currentUser) {
          void this.deviceSyncService.enqueueConversationChange(
            this.currentUser.pub || this.currentUser.id,
            { ...conversation, conversationId },
          ).catch(() => {});
        }
      },
      confirmDeal: async (conversationId) => {
        if (!this.currentUser?.id) return;
        const conversation = this.uiManager.getMyConversations()[conversationId] as any;
        if (!conversation) return;
        const confirmedBy = await this.conversationService.confirmDeal(conversationId, this.currentUser.id);
        const merged = this.uiManager.applyDealConfirmedBy(conversationId, confirmedBy);
        this.maybeFinalizeConfirmedDeal(merged, conversation.otherUserId, conversationId);
      },
      isBlocked: (peerId) => this.resolveBlockStatusEitherWay(peerId),
      publishMedia: (file, conversationId) => this.publishMediaFileToIpfs(file, conversationId),
      findOrCreate: (peerId, peerName) => this.findOrCreateDirectConversation(peerId, peerName),
      ingestSnapshot: (records) => this.ingestConversationRecords(records),
    });

    registerProfileEventHandlers({
      ui: this.uiManager,
      users: this.userService,
      gun: this.gunService,
      chatrooms: this.chatroomService,
      blockSignals: this.blockSignalEffects,
      blockStatus: this.blockStatusCache,
      currentUser: () => this.currentUser,
      setCurrentUser: (user) => { this.currentUser = user; },
      writeCachedUser: (user) => this.writeCachedUser(user),
      refreshStatusBar: () => this.refreshStatusBar(),
      refreshNearby: () => { void this.nearbyRuntime.refresh(); },
      syncPeerPolicy: () => {
        if (this.nodeOwnsBroadcastOn) void this.peerHost?.syncSettings?.();
        this.scheduleStatsViewsRefresh();
      },
      currentRoomId: () => this.currentChatroomId,
      backendApiBase: () => this.getBackendApiBase(),
      renderSupportGreeting: () => this.techSupportRuntime.renderGreeting({ notify: false }),
    });

    registerTalkEventHandlers({
      ui: this.uiManager,
      talks: this.talkService,
      currentUser: () => this.currentUser,
      waitForCurrentUser: () => this.startupSession.whenInitialized().then(() => this.currentUser),
      authorLocation: () => this.confirmedLocationForTalks(),
      publishMediaFile: (file, talkId) => this.publishMediaFileToIpfs(file, talkId),
      pinAttachments: async (talkId, attachments) => {
        await this.ensureContentNodeInitialized();
        this.contentNodeService.pinTalkAttachments(talkId, attachments);
      },
      broadcastCreated: (talk) => {
        const roomId = this.chatroomService.getCurrentChatroomId();
        if (!roomId) return false;
        // The Talk joins the outing now: its sends may run after the outing ends (OPEN-81 walk).
        if (this.ensureMatchCollectionSession(roomId)) recordMatchCollectionTalkAuthored(talk.id);
        if (this.nodeOwnsBroadcastOn) return true;
        const release = this.markTalkBroadcastsInFlight([talk.id]);
        void (async () => {
          const receivers = await this.resolveBroadcastReceivers(roomId, this.uiManager.getCurrentChatroomMembers());
          await this.durableDelivery.talks.deliver({ talkId: talk.id, talk, receivers });
        })().catch((error) => {
          console.warn('Background Talk broadcast failed (Talk remains saved):', error);
        }).finally(release);
        return true;
      },
      emitLedger: (kind, content) => this.ledgerEmit(kind, content),
      exchangeCurrentList: () => this.exchangeWithCurrentList(),
      schedulePublishedExchange: () => {
        const now = Date.now();
        if (this.publishExchangeTimer) clearTimeout(this.publishExchangeTimer);
        else this.publishExchangeFirstAt = now;
        const delay = Math.min(
          PUBLISH_EXCHANGE_SETTLE_MS,
          Math.max(0, this.publishExchangeFirstAt + PUBLISH_EXCHANGE_MAX_WAIT_MS - now),
        );
        this.publishExchangeTimer = setTimeout(() => {
          this.publishExchangeTimer = undefined;
          this.exchangeWithCurrentList();
        }, delay);
      },
      retractTalk: (talkId, retractedAt, deleted) => this.handleRetractTalk(talkId, retractedAt, deleted),
      offerAttachments: async (talkId) => {
        const attachments = this.getTalkAttachmentsForShare(await this.resolveMeshTalkData(talkId));
        if (!getMyTalks()[talkId]?.disabled) this.contentNodeService.pinTalkAttachments(talkId, attachments);
      },
      resolveFullTalk: (talkId) => this.resolveMeshTalkData(talkId),
      loadFullTalkByIdentity: (identityKey) => this.loadFullTalkViaIncomingIdentity(identityKey),
      refreshIncoming: () => this.refreshIncomingTalkClustersFromLocalGun(),
      applyStats: (talkIds) => this.applyTalkStats(talkIds),
      readResultActivity: (talkId, isOpen, show) => this.deviceGraphHost.talkResultActivity(talkId, isOpen, show),
      readDashboardActivity: (talkIds, isOpen, show) => this.deviceGraphHost.dashboardActivity(talkIds, isOpen, show),
      readResultRevision: async (talkId, versionId) => await this.coreRequest?.({ name: 'graph.talkBody', talkId, versionId }) ?? null,
      completeTalk: async (data) => {
        const authorId = String(data.talkData?.authorId || '');
        const keyReady = authorId && authorId !== this.currentUser?.id && !data.isChatbotResponse
          ? this.resolvePeerEpub(authorId, firstKeyHint(data.talkData?.authorEpub, data.talkData?.senderEpub))
          : Promise.resolve();
        const completion = this.talkCompletions.submit(
          String(data.talkId || ''),
          keyReady,
          (release) => this.handleTalkCompleted(data, release),
        );
        (globalThis as any).__iinpublic_lastTalkCompletion = completion;
        await completion;
      },
      syncBackgroundAgent: () => this.syncNativeBackgroundAgent(),
    });

    this.uiManager.on(
      'broadcastTalk',
      (data: {
        chatroomId: string;
        members: Array<{ userId: string; stageName: string }>;
        talkIds?: string[];
        talkReceiverIds?: Record<string, string[]>;
        broadcastTargetTags?: string[];
        broadcastMaxDistanceMiles?: number;
        automatic?: boolean;
        catchUp?: boolean;
      }) => this.talkBroadcastEffects.broadcastRoom(data),
    );

    this.uiManager.on(
      'broadcastToContactGroup',
      (data: { talkId: string; members: Array<{ userId: string; stageName: string }> }) =>
        this.talkBroadcastEffects.broadcastGroup(data),
    );

    registerMessagingEventHandlers({
      ui: this.uiManager,
      chatrooms: this.chatroomService,
      placeChat: this.placeChatClient,
      conversations: this.conversationService,
      currentUser: () => this.currentUser,
      graphMessages: (conversationId) => this.currentUser?.id
        ? this.deviceGraphHost.conversationMessages(conversationId)
        : Promise.resolve([]),
      recordSupportMessages: (conversationId, otherUserId, messages) =>
        this.recordConversationMessagesInGraph(conversationId, otherUserId, messages),
      fetchSharedAttachment: (payload, senderId) =>
        this.maybeFetchSharedAttachmentBytes(payload, senderId),
      handleSupportQuestion: (conversationId, id, message) =>
        this.handleSupportQuestion(conversationId, id, message),
      recordConversationLedger: (conversationId, id) => this.ledgerEmit(
        InteractionKind.CONVERSATION_MSG,
        { conversationId, messageId: id, seq: Date.now() },
      ),
    });

    registerTechSupportInboxHandlers({
      ui: this.uiManager,
      answer: (input) => this.handleAnswerSupportQuestion(input),
    });
    registerTechSupportDelegateHandlers({
      ui: this.uiManager,
      issue: (input) => this.handleIssueTechSupportDelegate(input),
      revoke: (delegatePub) => this.handleRevokeTechSupportDelegate(delegatePub),
      toggleOptIn: (nextOptedIn) => this.handleToggleTechSupportDelegateOptIn(nextOptedIn),
      createInvite: () => this.handleCreateTechSupportDelegateInvite(),
      submitInviteCode: (code) => this.handleSubmitTechSupportDelegateRequest(code),
      previewInviteTarget: (userId) => this.previewTargetedDelegateInviteTarget(userId),
      sendTargetedInvite: (userId) => this.handleSendTargetedDelegateInvite(userId),
      respondToTargetedInvite: (accept) => this.handleRespondToTargetedDelegateInvite(accept),
    });

    registerRoomEventHandlers({
      ui: this.uiManager,
      chatrooms: this.chatroomService,
      session: this.roomSessionEffects,
      contactsOnlyRoomId: CONTACTS_ONLY_SCOPE_ID,
      currentUser: () => this.currentUser,
      state: () => this.roomSessionState(),
      commitState: (state) => this.commitRoomSessionState(state),
      persistRoom: (roomId) => settingsStorage.setItem('iinpublic_last_chatroom', roomId),
      persistTravel: () => this.persistTravelModeStateToStorage(),
      subscribeRoom: (roomId) => this.subscribeRoomSession(roomId),
      activateRoom: (roomId) => this.activateRoomExchange(roomId),
      isLocalOnly: isLocalOnlyRoomScope,
      refreshNearbyPoint: () => this.refreshNearbyPoint(),
      syncBackgroundAgent: () => this.syncNativeBackgroundAgent(),
      resolveHomeRoom: () => this.resolveAutomaticNearbyRoom(),
      updateLocation: () => this.updateLocationAndMaybeSwitch(),
      locationConfirmed: () => this.locationConfirmed,
      locationText: (kind) => this.uiText(kind === 'refreshing' ? 'locationRefreshing' : 'locationRefreshed'),
      requestLocationPermission: async () => {
        const bridge = (window as unknown as {
          IinPublicNearby?: { requestLocationPermission?: () => void };
        }).IinPublicNearby;
        if (typeof bridge?.requestLocationPermission === 'function') bridge.requestLocationPermission();
        else await this.updateLocationAndMaybeSwitch();
        if (this.currentUser) this.uiManager.refreshSettingsViewIfActive(this.currentUser);
      },
      onLocationGranted: async () => {
        try { this.applyRealGpsFix(await readDeviceLocation()); }
        catch { this.handleGpsFixUnavailable(); }
        finally { if (this.currentUser) this.uiManager.refreshSettingsViewIfActive(this.currentUser); }
      },
      meetNewPeople: async () => { await this.nearbyV3?.service.meetNewPeople(); },
      backToFirstGroup: async () => { await this.nearbyV3?.service.backToFirstGroup(); },
      beginNearbyTravel: ({ latitude, longitude }) => this.beginNearbyTravel(
        { latitude, longitude, accuracy: 0, timestamp: new Date() },
        'map-point',
        'Selected map point',
      ),
      createCustomRoom: (payload) => this.createCustomRoom(payload),
      notifySwitchFailed: (user) => {
        const language = getUiLanguagePreference(uiLanguageFromProfile(user.languages));
        this.uiManager.showNotification(uiText(language, 'chatroomSwitchFailed'), 'warning');
      },
    });

    registerGunUiForwarding(this.gunService, this.uiManager);
    new AppLifecycleRuntime({
      session: () => this.currentUser ? { userId: this.currentUser.id, ...(this.currentChatroomId ? { roomId: this.currentChatroomId } : {}) } : null,
      setStatus: (id, status) => this.userService.setUserStatus(id, status),
      resumeRoomConnections: () => this.peerMeshService?.resumeRoomConnections(),
      announceMembership: () => this.chatroomService.announceMembershipNow(),
      pullMembers: (roomId) => this.chatroomService.pullMembersFromPeers(roomId),
      recoverDurableWork: () => {
        void this.drainMailbox().catch(() => {});
        this.durableDelivery.recover(this.nearbyRuntime);
        this.uiManager.refreshOpenTalkResults?.(); // replies that came with the screen off are seen now
      },
      syncBackgroundAgent: () => this.syncNativeBackgroundAgent(),
      replayBackgroundEvents: () => this.replayNativeBackgroundEvents(),
      lockIdentity: () => this.gunService.isIdentityPasswordActive() ? this.gunService.lockIdentityNow() : undefined,
      cleanupTimers: () => {
        this.deviceGraphRuntime.stop();
        if (this.mailboxPollTimer) clearInterval(this.mailboxPollTimer);
        this.mailboxPollTimer = undefined;
        if (this.deviceSyncTimer) clearInterval(this.deviceSyncTimer);
        this.deviceSyncTimer = undefined;
      },
      leavePeerRoom: () => { if (this.peerHost?.where !== 'remote') this.peerMeshService?.leaveRoom(); }, // the node's stays (step 3)
      leaveChatroom: (roomId, userId) => this.chatroomService.leaveChatroom(roomId, userId),
      log: (message, error) => console.warn(`${message}:`, error),
    }).register();
  }

  // Public methods for UI interaction
  public getCurrentUser(): User | undefined {
    return this.currentUser;
  }

  public getCurrentLocation(): GPSCoordinate | undefined {
    return this.currentLocation;
  }

  /** Content layer bootstrap: Helia initializes on first use, never on first paint (or the app's node holds it). */
  public async ensureContentNodeInitialized(): Promise<WebContentNode> {
    return this.contentNodeService.ensureNode();
  }

  public async ensureContentLibp2pInitialized(): Promise<unknown> {
    return this.contentNodeService.ensureLibp2p();
  }

  public async refreshUserData(): Promise<void> {
    if (this.currentUser) {
      this.currentUser = await this.userService.getUser(this.currentUser.id);
      this.uiManager.updateUserInfo(this.currentUser);
    }
  }

  /** OPEN-91 merge seam: connect the authenticated core's match-count view after startup. */
  public setMapMatchSource(source: MapMatchSource | null): void {
    this.mapMatchView.setSource(source);
  }

  public async logout(): Promise<void> {
    this.mapMatchView.reset();
    if (this.currentUser) {
      this.disableNativeBackgroundAgent();
      await this.userService.setUserStatus(this.currentUser.id, 'offline');
      localStorage.removeItem('iinpublic_user_id');
      this.currentUser = undefined as any; // Type assertion for now

      // Reload the page to restart
      window.location.reload();
    }
  }

  // E2E Testing helpers - expose private state for manual cleanup in tests
  public getCurrentChatroomId(): string | undefined {
    return this.currentChatroomId;
  }

  public async updateLocationAndMaybeSwitch(nextLocation?: GPSCoordinate): Promise<void> {
    // A point given directly (tests, dev tools) stays: the GPS follow must not move it back.
    if (nextLocation) this.locationPinned = true;
    try {
      // A phone that is a Traveler only for lack of GPS tries the real fix again first.
      if (!nextLocation && isGpsFixUnavailable() && deviceHasGps()) {
        const fix = await readDeviceLocation().catch(() => null);
        if (fix) {
          this.applyRealGpsFix(fix);
          return;
        }
      }
      // A Traveler (by choice or for lack of GPS): a refresh re-applies the encounter location.
      const encounter = !nextLocation && usesSelfDefinedEncounterLocation() ? getEncounterLocation() : null;
      if (!nextLocation && usesSelfDefinedEncounterLocation() && !encounter) {
        // Just switched to Traveler without a point: stop using GPS and appear at a random point
        // (with the picker) until one is chosen — never off the map (OPEN-53).
        this.locationConfirmed = false;
        this.placeLocationlessDeviceOnMap();
        return;
      }
      let gpsFix: GPSCoordinate | null = null;
      if (!nextLocation && !encounter) {
        gpsFix = await readDeviceLocation().catch(() => null);
        if (!gpsFix) {
          // Location refused or unavailable (e.g. the browser prompt was denied): a Resident with
          // no fix in hand appears as a Traveler at their encounter point instead.
          this.uiManager.showNotification(this.uiText('locationPermissionUnavailable'), 'warning');
          if (!isGpsFixUnavailable()) this.handleGpsFixUnavailable({ force: !this.hasRealGpsFix() });
          return;
        }
        setCachedLocation(gpsFix);
      }
      const newLocation = nextLocation || (encounter ? encounterLocationCoordinate(encounter) : gpsFix!);
      this.currentLocation = newLocation;
      this.locationConfirmed = true;
      this.uiManager.setCurrentLocation(newLocation);
      // The map's star and cell box and my Nearby card follow the new fix at once (this reports the
      // location to the core too). Without it the card moved and the map kept the first fix:
      // neighbours were drawn nowhere near me (spec 39, 2026-12-12).
      this.refreshNearbyPoint();

      if (this.currentUser) {
        await this.userService.updateUserLocation(this.currentUser.id, this.publicHomeLocation());

        if (this.travelModeActive) {
          this.uiManager.showNotification(this.uiManager.formatTravelLocationHeld(), 'info');
          return;
        }

        const newChatroomId = await this.resolveAutomaticNearbyRoom();
        const currentChatroomId = this.chatroomService.getCurrentChatroomId();

        if (newChatroomId !== currentChatroomId) {
          await this.chatroomService.switchChatroom(
            this.currentUser.id,
            newChatroomId,
            this.currentUser.stageName,
          );
          this.currentChatroomId = newChatroomId;
          settingsStorage.setItem('iinpublic_last_chatroom', newChatroomId);
          this.uiManager.setCurrentChatroomId(newChatroomId);
          this.subscribeToMessages(newChatroomId);
          this.chatroomService.subscribeToMembers(newChatroomId, (members) => {
            this.harvestRosterEpubs(members);
            this.observeNearbyRoomRoster(newChatroomId, members);
            this.uiManager.updateChatroomMembers(members, this.currentUser!.id);
            this.syncPeerMeshRoom(newChatroomId, members);
            this.uiManager.updateStatusBar(
              this.currentUser!.stageName,
              this.getChatroomDisplayName(newChatroomId),
              this.countRoomMembers(members),
              this.uiManager.getTotalMatches(),
            );
          });
          if (!isLocalOnlyRoomScope(newChatroomId)) await this.activateRoomExchange(newChatroomId);
          this.uiManager.showNotification(this.uiManager.formatTravelMovedLocation(), 'info');
        }
      }
    } catch (error) {
      this.uiManager.showNotification(this.uiManager.formatLocationUpdateFailed((error as Error).message), 'error');
      throw error;
    }
  }

  /**
   * Re-announce a talk to the current room as the current user (for E2E: Bob "sends same talk" to trigger chatbot).
   */
  public async announceTalkToRoom(talkId: string, localTalkData?: any): Promise<void> {
    const chatroomId = this.chatroomService.getCurrentChatroomId();
    if (!chatroomId || !this.currentUser) return Promise.reject(new Error('No chatroom or user'));
    const talkData = localTalkData || await this.resolveMeshTalkData(talkId);
    if (!talkData) throw new Error(`Talk not found: ${talkId}`);
    const receivers = await this.resolveBroadcastReceivers(
      chatroomId,
      this.uiManager.getCurrentChatroomMembers(),
    );
    await this.durableDelivery.talks.deliver({ talkId, talk: {
      ...talkData,
      id: talkId,
      authorId: this.currentUser.id,
      authorName: this.currentUser.stageName,
    } as Talk, receivers });
  }

  /**
   * E2E / advanced: open response dialog with flattened / saved auto-answers applied.
   * The normal IN-row "View" path uses skipAutoAnswer so opening the list does not instantly complete a match.
   */
  public async openTalkResponseDialogWithAuto(talkId: string): Promise<void> {
    const talk = await this.resolveMeshTalkData(talkId);
    if (!talk) {
      this.uiManager.showNotification(this.uiManager.formatTalkCouldNotLoad(), 'error');
      return;
    }
    this.uiManager.showTalkResponseDialog(talk, { skipAutoAnswer: false });
  }

  private applyChatroomMemberCount(chatroomId: string, count: number): void {
    if (isDevStageZeroSelfHeal()) {
      const prev = this.stageZeroLastMemberCounts.get(chatroomId) ?? 0;
      this.stageZeroLastMemberCounts.set(chatroomId, count);
      const pastBootGrace = Date.now() - this.stageZeroBootedAt > 30_000;
      const maxGlobalMembers = getDevStageZeroMaxGlobalMembers();
      if (
        pastBootGrace
        && !this.stageZeroRepairInFlight
        && prev <= 1
        && count > maxGlobalMembers
        && (chatroomId === 'global' || count > 8)
      ) {
        void this.repairStageZeroGunGraph(`headcount:${chatroomId}:${prev}->${count}`);
        return;
      }
    }
    this.uiManager.setChatroomMemberCount(chatroomId, count);
  }

  private async repairStageZeroGunGraph(reason: string): Promise<void> {
    if (this.stageZeroRepairInFlight) return;
    this.stageZeroRepairInFlight = true;
    console.warn(`[stage-zero] repairing Gun graph (${reason}) — close other localhost tabs`);
    try {
      const gun = this.gunService.getGun();
      const bootGraceMs = 30_000;
      const clearServer = Date.now() - this.stageZeroBootedAt > bootGraceMs;
      await purgeDevStageZeroGraph(this.getBackendApiBase(), gun, { clearServer });
      if (clearServer) {
        await this.gunService.ensureKeypairAndAuth();
      }
      await this.reloadChatroomMemberCountsAfterStageClear();
      this.stageZeroLastMemberCounts.clear();
    } catch (err) {
      console.warn('[stage-zero] repair failed (non-fatal):', err);
    } finally {
      this.stageZeroRepairInFlight = false;
    }
  }

  private startStageZeroHeadcountWatchdog(): void {
    if (this.stageZeroWatchdogTimer) clearInterval(this.stageZeroWatchdogTimer);
    let ticks = 0;
    this.stageZeroWatchdogTimer = setInterval(() => {
      ticks += 1;
      const globalN = this.uiManager.getChatroomMemberCount('global');
      const maxGlobalMembers = getDevStageZeroMaxGlobalMembers();
      if (globalN > maxGlobalMembers) {
        void this.repairStageZeroGunGraph(`watchdog:global=${globalN}`);
      }
      if (ticks >= 12) {
        clearInterval(this.stageZeroWatchdogTimer);
        this.stageZeroWatchdogTimer = undefined;
      }
    }, 5000);
  }

  /**
   * After stage-zero wipes Gun, re-join the current room and refresh list headcounts
   * so Global and other rooms do not show stale members from a previous session.
   */
  public async reloadChatroomMemberCountsAfterStageClear(): Promise<void> {
    this.chatroomService.unsubscribeAllMemberCounts();
    this.subscribedMemberCountRoomIds.clear();

    const gun = this.gunService.getGun();
    gun.get('chatrooms').put({});

    for (const chatroomId of getAllChatroomIds()) {
      this.uiManager.setChatroomMemberCount(chatroomId, 0);
    }
    for (const chatroomId of this.uiManager.getCustomChatroomIds()) {
      if (chatroomId) {
        this.uiManager.setChatroomMemberCount(chatroomId, 0);
      }
    }

    if (this.currentUser && this.currentChatroomId) {
      await this.chatroomService.joinChatroom(
        this.currentChatroomId,
        this.currentUser.id,
        this.currentUser.stageName,
      );
    }

    this.subscribeToAllChatroomMemberCounts();
  }

  /** `settle: false` is for a test teardown that throws the profile away: no worker write is waited for. */
  public async manualCleanup(options: { settle?: boolean } = {}): Promise<void> {
    console.log('🧹 Manual cleanup called');
    setGraphAnswerHistorySource(null);
    this.deviceGraphRuntime.stop();
    this.whereaboutsTracking.stop();
    this.conversationService.stopOutboxResend();
    void this.nearbyRuntime.stop().catch((error) => console.warn('[nearby] stop failed', error));
    if (this.activeRoomsTimer) clearInterval(this.activeRoomsTimer);
    this.activeRoomsTimer = undefined;
    if (this.quietTimer) clearInterval(this.quietTimer);
    this.stopGpsFollow?.();
    this.declinedRetry.stop();
    if (this.publishExchangeTimer) clearTimeout(this.publishExchangeTimer);
    this.publishExchangeTimer = undefined;
    this.quietTimer = undefined;
    this.stopGpsFollow = undefined;
    if (this.incomingApiRefreshTimer) {
      clearTimeout(this.incomingApiRefreshTimer);
      this.incomingApiRefreshTimer = undefined;
    }
    if (this.mailboxPollTimer) {
      clearInterval(this.mailboxPollTimer);
      this.mailboxPollTimer = undefined;
    }
    if (this.deviceSyncTimer) {
      clearInterval(this.deviceSyncTimer);
      this.deviceSyncTimer = undefined;
    }
    this.stopTechSupportDelegateRelayPolling();
    if (this.peerHost?.where !== 'remote') this.graphLinks?.stop();
    this.peerMeshService?.leaveRoom();
    for (const unsubscribe of this.conversationPreviewUnsubscribers.values()) unsubscribe();
    this.conversationPreviewUnsubscribers.clear();
    try {
      if (this.currentUser && this.currentChatroomId) {
        this.chatroomService.unsubscribeAllMemberCounts();
        await this.chatroomService.leaveChatroom(this.currentChatroomId, this.currentUser.id);
        await this.userService.setUserStatus(this.currentUser.id, 'offline');
      }
    } finally {
      if (options.settle !== false) await this.deviceGraphRuntime.settleWorker();
    }
  }
}

/** Fields of `fresh` that are actually set win; anything it lacks keeps the known value. */
function mergeUserRecord(known: User, fresh: User): User {
  const defined = Object.fromEntries(Object.entries(fresh ?? {}).filter(([key, value]) => key !== '_' && value !== undefined && value !== null));
  return { ...known, ...defined, id: known.id } as User;
}

/**
 * A user whose record never synced its stage name (offline, partial local copy) still needs one to
 * render and to write a room membership. Use a temporary in-memory name; the next full refresh
 * (mergeUserRecord) replaces it, and writeCachedUser never caches a record without a real one.
 */
function withUsableStageName(user: User): User {
  if (typeof user.stageName === 'string' && user.stageName) return user;
  return { ...user, stageName: `User${String(user.id || '').replace(/-/g, '').slice(0, 6)}` };
}
