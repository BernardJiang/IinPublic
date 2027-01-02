import { tellAndroidLanguage } from './app-permissions-settings';
import { getPrunedPeerIds } from '../services/contacts-prune';
import { configureGraphText, openGraphPage, openMapPerson, type ReplyScope } from './graph-focus';
import { openReplies } from './graph-open';
import { setupGraphPages } from './graph-pages';
import { formatGroupOfferReport, type TalkOfferReport } from './broadcast-group-report';
import {
  User,
  type GPSCoordinate,
  type KnownPerson,
  type TalkIntakeFilters,
  type QuestionAnswer,
  type Tag,
} from '../../shared/types';
import { EventEmitter } from 'events';
import { formatLocalizedExpiration, formatLocalizedRelativeTime, escapeHtml } from './ui-formatters';
import { pickLatestTalkIdFromIncomingCluster } from '../../shared/incoming-talk-ids';
import { completeTalk as completeTalkImpl, saveMyTalk as saveMyTalkImpl } from './talk-completion';
import { renderAppDownloadBanner as renderAppDownloadBannerImpl } from './app-download-banner';
import { renderAppUpdateReminderBanner as renderAppUpdateReminderBannerImpl } from './app-update-reminder-view';
import { forgetRememberedAnswers, setAnswerMode } from './remembered-answers';
import {
  displayContextualStatistics as displayContextualStatisticsImpl,
  showStatisticsDialog as showStatisticsDialogImpl,
  type LocalStatisticsDeps,
} from './local-statistics';
import { openEraseDeviceDialog as openEraseDeviceDialogImpl } from './erase-device-flow';
import { showSaveBackupDialog } from './device-backup-dialog';
import {
  getBroadcastableTalkIds as getBroadcastableTalkIdsImpl,
  getBroadcastTalkPayload as getBroadcastTalkPayloadImpl,
} from './broadcast-audience-preview';
import {
  createBroadcastController,
  type BroadcastController,
} from './broadcast-controller';
import {
  LANGUAGE_OPTIONS,
  normalizeStringList,
  normalizeTalkFilterShape,
  renderSettingsView as renderSettingsViewImpl,
} from './settings-view';
import { bindSettingsControls as bindSettingsControlsImpl } from './settings-controls';
import { showContentFilterToast as showContentFilterToastImpl } from './content-filter-toast';
import { applySettingsSectionView as applySettingsSectionViewImpl } from './settings-section-view';
import { parseIpfsSharePayload as parseIpfsSharePayloadImpl } from './attachment-metadata';
import { SORT_STRATEGIES } from '../../shared/find-similar';
import { tileIdAt } from '../../shared/room-tiles';
import { LocationPrivacy } from '../../shared/location';
import { isPlaceRoomId } from '../../shared/place-rooms';
import { CONTACTS_ONLY_SCOPE_ID, isLocalOnlyRoomScope, isNearbyRoomId, isPersonalListScope } from '../../shared/nearby-rooms';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import type { SupportInboxEntry, SupportFaqEntry } from '../../shared/techsupport-faq';
import type { TechSupportDelegateGrant } from '../../shared/techsupport-delegate';
import type { RecoveryAnchorRecord } from '../../shared/techsupport-recovery';
import type { TechSupportDelegateRequest } from '../../shared/techsupport-delegate-invite';
import {
  createSupportSettingsController,
  type SupportDelegateInviteHooks,
  type SupportSettingsController,
} from './support-settings-controller';
import type { GraphNodeTarget } from './graph-navigation';
import { displayAnswersList as renderAnswersList, applyMeAnswerFilter } from './answers-view';
import {
  type CustomChatroomRow,
  resolveChatroomTitle, markChatroomMemberMatched, flashChatroomMemberForNewTalk, flashChatroomMembersSentTo, nearbyHeadcountText,
} from './chatrooms-view';
import {
  showCreateCustomChatroomDialog as openCreateCustomChatroomDialog,
  type CustomChatroomDraft,
} from './custom-chatroom-dialogs';
import {
  displayContactsList as renderContactsList,
  showContactsList as openContactsList,
  type ContactsViewDeps,
} from './contacts-view';
import { personRowSummaries } from './person-row-data';
import {
  addNewConversation as addNewConversationImpl,
  syncConversationMessageSummary as syncConversationMessageSummaryImpl,
  updateConversationMessage as updateConversationMessageImpl,
  type ConversationListUpdatesDeps,
} from './conversation-list-updates';
import {
  displayConversationMessages as displayConversationMessagesImpl,
  showConversationDetail as showConversationDetailImpl,
  syncChatPresence,
  type ConversationDetailViewDeps,
} from './conversation-detail-view';
import { connectivityDiagnosticsText, type ConnectivityDiagnostics } from './connectivity-settings';
import {
  getMyTalk,
  getMyTalks,
  readMyTalks, type MyTalkEntry, type MyTalkMap,
} from './my-talks-storage';
import {
  getFlatAnswerHistory,
  getTalkContentKey,
  saveFlatAnswerHistoryRecord,
} from './answer-history-storage';
import {
  getChatbotEnabled,
  getAutoAnswerPreferenceMode,
  getChatbotTemplate as loadChatbotTemplate,
  getKeepOldTalkOnEdit,
  getUiLanguagePreference,
  saveChatbotTemplate as storeChatbotTemplate,
  setChatbotEnabled,
} from './ui-settings-storage';
import {
  adoptLikedStarterTag,
  findStarterTalk,
  starterSeedsFor,
  placeInStarterSlot,
} from './starter-talk-seeds';
import { isStarterTagTalk } from '../../shared/starter-tags';
import { myConversationsView, myTalksView } from '../services/core-views';
import { filterIncomingTalkClustersByContactPolicy } from '../../shared/talk-contact-policy';
import { showActionableFirstRun, showFirstRunIfNeeded, showProductReferenceTour } from './first-run-controller';
import { showTalkResponseDialog as openTalkResponseDialog } from './talk-response-dialog';
import { pairTagRoles } from '../../shared/pair-tags';
import {
  showChooseWhoToDmPicker as renderChooseWhoToDmPicker,
  showDmInboxPicker as renderDmInboxPicker,
} from './person-picker-dialogs';
import { shownName } from './person-names';
import { showNotification as renderNotificationToast, type NotificationOptions } from './notification-toast';
import { createPeerController, type PeerController } from './peer-controller';
import {
  createConversationMediaController,
  type ConversationMediaController,
} from './conversation-media-controller';
import { syncAppBarOverflow, setupAppBarChrome } from './app-bar-overflow';
import { showSystemAnnouncement as renderSystemAnnouncement } from './system-announcement-banner';
import { showDetailsPopupFor as renderItemDetailsPopup } from './item-details-popup';
import { setTalkDisabled as setTalkDisabledImpl } from './talk-broadcast-toggle';
import { saveCreatedTalk as saveCreatedTalkImpl } from './talk-creation-storage';
import { sendableTalkIds } from '../../core/broadcast-selection';
import { formatReasonCounts } from './delivery-reason-labels';
import {
  updateConversationTransportMode as updateConversationTransportModeImpl,
  setConversationOnlineStatus as setConversationOnlineStatusImpl,
} from './conversation-status-updates';
import { countMatchConversations, updateStatusBar as updateStatusBarImpl, syncStatusBarMatchCount as syncStatusBarMatchCountImpl } from './status-bar';
import { showTalkDetail as showTalkDetailImpl } from './talk-detail-view';
import { formatTalkDistanceFromAuthor as formatTalkDistanceFromAuthorImpl } from './talk-distance';
import { actOnTalkRowFromGesture, displayTalksList as displayTalksListView } from './talks-list-view';
import { updateChatroomInfo as updateChatroomInfoImpl } from './chatroom-info';
import { setCurrentChatroomId as setCurrentChatroomIdImpl } from './current-chatroom';
import { navigateToMyAnswerForTalk as navigateToMyAnswerForTalkImpl } from './navigate-to-answer';
import { quickAnswerIncomingTag as quickAnswerIncomingTagImpl } from './quick-answer-incoming-tag';
import { syncReturnHomeButton as syncReturnHomeButtonImpl } from './return-home-button';
import { deleteMyAnswers as deleteMyAnswersImpl, deleteMyTalk as deleteMyTalkImpl, restoreIgnoredTalk as restoreIgnoredTalkImpl } from './talk-deletion';
import {
  markConversationWithdrawn as markConversationWithdrawnImpl,
  markConversationEnded as markConversationEndedImpl,
  markOtherDealConversationsEnded as markOtherDealConversationsEndedImpl,
  markConversationsSupersededByIds as markConversationsSupersededByIdsImpl,
  type ConversationRecordUpdateDeps,
} from './conversation-record-updates';
import {
  quickIgnoreIncomingTalk as quickIgnoreIncomingTalkImpl,
  quickCopyIncomingTalk as quickCopyIncomingTalkImpl,
} from './quick-incoming-talk-actions';
import { displayIncomingTalk as displayIncomingTalkImpl } from './incoming-talk-notification';
import { fetchDownloadManifest, renderDownloadAppSectionBody, type AppDownloadTextDeps } from './app-download';
import { showSurveyStatisticsDialog } from './survey-statistics-dialog';
import type { TalkStatsView } from '../../shared/talk-stats';
import { markRepliesReviewed } from './talk-reply-review';
import { downloadTextFile } from './download-text-file';
import { readExchangesForTalk } from '../services/exchange-view';
import { showEditProfileDialog as openEditProfileDialog } from './edit-profile-dialog';
import { refreshStorageInspector as renderStorageInspector } from './storage-inspector';
import { refreshOwnCredit } from './credit-view';
import {
  graphChatbotAnswers,
  graphPassTag,
  graphQuestionMemory,
  loadChatbotView,
  resolveFromView,
} from './graph-chatbot';
import type { ChatbotView } from '../../core/device-graph/answers';
import { applyAppShellTranslations, renderAppShell } from './app-shell';
import { bindAppShellControls, showSettingsPanelIfReady, type AppShellControlsDeps } from './app-shell-controls';
import { PeerHeadshotCache } from './peer-headshot-cache';
import { createChatroomShellController, type ChatroomShellController } from './chatroom-shell-controller';
import { createTalkEditorController, type TalkEditorController } from './talk-editor-controller';
import { refreshPeerThreadList } from './user-detail-view';
import type { MapUserDotSource } from './chatroom-map-view';
import { deviceUiLanguage, languageOptionLabel, uiLanguageFromProfile, uiText, type UiTranslationKey } from './ui-translations';
import {
  deriveLocalCreatorReplies,
} from '../services/local-peer-derivation';
import { getTalkIntakeFilters } from './talk-intake-filters';
import { renderChatroomMessage } from './chatroom-message-view';
import { renderMatchBadge } from './notification-badges';
import { confirmCapturedQuestionDialog as confirmCapturedQuestionDialogView } from './captured-question-dialog';
import { filterOutgoingMessage, filterIncomingMessage, type MessageFilterResult } from '../../shared/message-content-filter';
import { openLinkedDevicesDialog as openLinkedDevicesDialogImpl } from './linked-devices-dialog';
import {
  renderCreatorReplies as renderCreatorRepliesImpl,
  CREATOR_REPLY_PAGE_SIZE,
  readCreatorReplyFilterState,
  resetCreatorReplyFilters,
  type CreatorReplyRow,
} from './creator-replies-view';
import { bindTalksRowGestures as bindTalksRowGesturesImpl } from './talks-row-gestures';
import { showIdentityUnlockDialog as openIdentityUnlockDialog } from './identity-password-dialog';
import { type PairingPayload } from '../../shared/identity-linking';
import { coExchangedPeers } from '../services/exchange-state';
import { initialChatroomBrowseMode, type ChatroomBrowseMode } from './chatroom-browse-mode';
import { getMyConversations, readMyConversations, setMyConversations } from './my-conversations-storage';
import { settingsStorage } from '../services/core-storage';
import { renderStatusLinks as renderStatusLinksImpl } from './status-links';
import { startOneLine } from './one-line';
import { statusFactsSource } from './status-facts-source';
import { bindTipOnTap, showTipOnce as showTipOnceImpl } from './ui-tips';
import { readTalksTabState, writeTalksTabState } from './talks-tab-state';
import { adaptiveRedraw } from './adaptive-redraw';
import { withLocalReadScope } from '../services/local-read-scope';

/** Spec §7.4 FR-FIN-1: the mandatory safety reminder is a toast, not a layout-shifting
 * banner, and is throttled to once per checkpoint per day rather than every occurrence. */
const SAFETY_TOAST_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const SAFETY_TOAST_T1_KEY = 'iinpublic_safety_toast_t1_last_shown';
const SAFETY_TOAST_T2_KEY = 'iinpublic_safety_toast_t2_last_shown';
function shouldShowCooldownToast(storageKey: string): boolean {
  const last = Number(settingsStorage.getItem(storageKey) || '0');
  if (Date.now() - last < SAFETY_TOAST_COOLDOWN_MS) return false;
  settingsStorage.setItem(storageKey, String(Date.now()));
  return true;
}
type PublicProfileFoundationReader = (userId: string) => Promise<{
  headshot?: string | null;
  languagesJson?: string;
  profileJson?: string;
  interestsJson?: string;
} | null>;

type ContactPreRenderSync = () => Promise<void>;
type PeerLocationReader = (userId: string) => Promise<GPSCoordinate | undefined>;
/** Scenario 2 (§16): UIManager has no direct conversationService reference (see
 * publicProfileFoundationReader above for the established pattern this mirrors) — app.ts wires
 * this once so the peer-detail view can read a live buildTrust label. */
type HandshakeDiagnosticsReader = (
  conversationId: string,
  localUserId: string,
) => import('../../shared/p2p-handshake').HandshakeDiagnostics | null;

export class UIManager extends EventEmitter {
  private appContainer?: HTMLElement;
  private currentUser?: User;
  private currentChatroom: string = CONTACTS_ONLY_SCOPE_ID;
  /**
   * Which chatroom's detail panel the user last drilled into (Tree row, Map marker, or any other
   * path — all of them funnel through chatrooms-view.ts's showChatroomDetail, whose
   * onChatroomDetailOpened callback, wired in chatroomsDeps(), is what actually sets this), if
   * any — restored when they leave the Chatrooms tab and come back, instead of always resetting
   * to the list (see setupBottomNavigation's chatrooms case). Cleared in showChatroomList (every
   * real "go back to the list" path — the back button and this same tab-switch handler when
   * there's nothing to restore — already calls showChatroomList()).
   */
  private chatroomsDetailRoomId: string | null = null;
  private currentChatroomMembers: Array<{ userId: string; stageName: string }> = [];
  private nearbyOnline: number | undefined;
  private readonly statusFacts = statusFactsSource();
  private nearbyCount: number | undefined;
  /** The scope (Nearby or a Place id) the hub's `nearbyCount` was computed for. */
  private nearbyCountScope: string | undefined;
  private talksShowIncoming = true;
  private talksShowOutgoing = true;
  private talksEnabledTypes = new Set<string>(['tag', 'flow', 'survey', 'route']);
  private talksOutSortMode: 'attention' | 'recent' | 'oldest' | 'latest-reply' | 'matches' | 'responses' | 'match-rate' | 'weighted' | 'title' = 'attention';
  private talksQuery = '';
  private talksCompletionFilter: 'all' | 'unanswered' | 'answered' | 'ignored' = 'unanswered';
  private talksOutcomeFilter: 'all' | 'match' | 'mismatch' = 'all';
  private talksDateFrom = '';
  private talksDateTo = '';
  private contactsSortId: string = 'matched-tags'; // Sort strategy for contacts view
  private apiBase: string = '';
  private currentUserIdValue: string = '';
  private currentLocation: GPSCoordinate | undefined = undefined;
  private locationConfirmed = true;
  private publicProfileFoundationReader: PublicProfileFoundationReader | undefined;
  private handshakeDiagnosticsReader: HandshakeDiagnosticsReader | undefined;
  private contactPreRenderSync: ContactPreRenderSync | undefined;
  private peerLocationReader: PeerLocationReader | undefined;
  private peerLocationCache = new Map<string, GPSCoordinate | null>();
  private readonly toldTooOld = new Set<string>();
  private peerHeadshots = new PeerHeadshotCache();
  /** Incoming messages already surfaced via a "hidden by your filters" toast (dedupe, §9). */
  private hiddenMessageToastIds = new Set<string>();
  /** Last message set rendered into the open conversation, for filter-toggle re-render (§9). */
  private lastConversationMessages: any[] = [];
  /**
   * docs/TODO.md §V — Auto Linear Capture in-progress sessions, keyed by conversationId.
   * `scopeTalkId` is read once, when the session starts, from `currentThreadTalkId` — set
   * means "append to this existing talk," unset means "start a brand-new draft." `lines`
   * accumulates the raw confirmed captured-question lines; `FlowCapture.assembleCapturedTalk`
   * turns them into a real `Talk` once the session finalizes (a terminator line, or any
   * non-captured message sent while a session is active).
   */
  private captureSessionsByConversationId = new Map<string, { scopeTalkId: string | undefined; lines: string[] }>();

  /** Other users in the current chatroom detail view (excludes self); used for broadcast delivery. */
  getCurrentChatroomMembers(): Array<{ userId: string; stageName: string }> {
    return [...this.currentChatroomMembers];
  }
  private currentConversationId: string | undefined = undefined;
  /** Per-talk Thread scope of the open conversation view (redesign §5); undefined = DM. */
  private currentThreadTalkId: string | undefined = undefined;
  private conversationMediaController?: ConversationMediaController;
  private peerController?: PeerController;
  private broadcastController?: BroadcastController;
  private chatroomShellController?: ChatroomShellController;
  private talkEditorController?: TalkEditorController;
  private supportSettingsController?: SupportSettingsController;
  private supportDelegateInviteHooks?: SupportDelegateInviteHooks;
  // Last message id we've already surfaced a "new message" toast for, per conversation. Seeded
  // (without notifying) on a conversation's first summary sync so boot/history loads stay quiet;
  // subsequent deltas from the peer raise a toast when that conversation isn't the one on screen.
  private lastNotifiedMessageIdByConversation: Map<string, string> = new Map();
  private chatroomMemberCounts: Map<string, number> = new Map(); // Track member count per chatroom
  private chatroomVisitCounts: Map<string, { visitCount: number; uniqueVisitorCount: number }> = new Map();
  private chatroomBrowseMode: ChatroomBrowseMode = initialChatroomBrowseMode();
  private expandedChatrooms = new Set<string>();
  private matchedUserIds: Set<string> = new Set(); // Users who matched with me (for green indicator)
  // private newMatchesCount: number = 0; // TODO: implement match count tracking
  private talkStatsMap: Record<string, TalkStatsView> = {};
  private creatorReplyRows: CreatorReplyRow[] = [];
  private creatorReplyVisibleCount = CREATOR_REPLY_PAGE_SIZE;
  /** §M1: when set (via showCreatorRepliesForTalk), scopes #creator-replies-panel to one talk. */
  private creatorReplyScope: { label: string; scope: ReplyScope } | null = null;
  /** Row-drag gesture recognizer (ignore/copy/delete) — bound once. */
  /** A committed or cancelled drag swallows the click that would otherwise follow release. */
  private talksGestureSuppressClickUntil = 0;
  /** Settings drill-down: id of the section currently shown in detail view, or null for the menu list. */
  private settingsActiveSectionId: string | null = null;
  private incomingTalkClusters: any[] = [];
  private customChatrooms: CustomChatroomRow[] = [];
  private travelModeActive: boolean = false;
  private travelHomeChatroomId: string | undefined = undefined;
  private notificationsSuppressedForE2e: boolean = false;
  private getUiLanguage() {
    return getUiLanguagePreference(uiLanguageFromProfile(this.currentUser?.languages));
  }

  private t(key: UiTranslationKey): string {
    return uiText(this.getUiLanguage(), key);
  }

  private tf(key: UiTranslationKey, values: Record<string, string | number>): string {
    return Object.entries(values).reduce(
      (label, [placeholder, value]) => label.replace(`{${placeholder}}`, String(value)),
      this.t(key),
    );
  }

  private formatTalkRelativeTime(date: Date): string {
    return formatLocalizedRelativeTime(date, this.getUiLanguage(), (key) => this.t(key), (key, values) => this.tf(key, values));
  }

  private formatTalkExpiration(expiresAt: number | null | undefined): string {
    return formatLocalizedExpiration(expiresAt, this.getUiLanguage(), (key) => this.t(key), (key, values) => this.tf(key, values));
  }

  private formatTalkLocation(radiusMiles: number | null | undefined): string {
    return radiusMiles == null ? this.t('talksAnywhere') : this.tf('talksMiles', { count: radiusMiles });
  }

  private formatTalkDistanceFromAuthor(authorLocation: { latitude?: number; longitude?: number } | null | undefined): string {
    return formatTalkDistanceFromAuthorImpl(authorLocation, this.currentLocation);
  }

  private getPreferredTalkLanguage(): string {
    const languages = Array.isArray(this.currentUser?.languages) ? this.currentUser.languages : [];
    const primary = String(languages[0] || '').trim().toLowerCase();
    return primary || this.getUiLanguage();
  }

  private getIncomingResponseCount(talkId: string): number {
    if (!talkId) return 0;
    const stats = this.talkStatsMap[talkId];
    if (stats?.responses) return stats.responses;
    return readExchangesForTalk(talkId).filter((exchange) => exchange.direction !== 'received').length;
  }

  private formatUiDate(date: Date): string {
    return date.toLocaleString(this.getUiLanguage() === 'zh' ? 'zh-CN' : 'en-US');
  }

  private formatTalkLanguage(code: string): string {
    const language = LANGUAGE_OPTIONS.find((candidate) => candidate.code === code);
    return languageOptionLabel(this.getUiLanguage(), code, language?.label || code);
  }

  private formatTalkType(type: string): string {
    const key = ({
      tag: 'talkTypeTag',
      flow: 'talkTypeFlow',
      survey: 'talkTypeSurvey',
      route: 'talkTypeRoute',
    } as const)[type.toLowerCase() as 'tag' | 'flow' | 'survey' | 'route'];
    return key ? this.t(key) : type;
  }

  private formatReasonCounts(counts: Record<string, number>): string {
    return formatReasonCounts(counts, this.t.bind(this));
  }

  private applyShellTranslations(): void {
    applyAppShellTranslations(document, {
      text: (key) => this.t(key),
      languageOptions: LANGUAGE_OPTIONS,
      languageLabel: (code, fallback) =>
        languageOptionLabel(this.getUiLanguage(), code, fallback),
    });
    tellAndroidLanguage(this.getUiLanguage());
    // The head count was written in the old language.
    if (this.currentUser && isPersonalListScope(this.currentChatroom)) {
      this.updateStatusBar('', '', this.currentChatroomMembers.length, this.getTotalMatches());
    }
  }

  // Callback for stage name changes
  public onStageNameChange?: (userId: string, newStageName: string) => Promise<void>;
  public onProfileChange?: (
    userId: string,
    updates: { headshot?: string; languages: string[]; profile: QuestionAnswer[]; interests: Tag[] },
  ) => Promise<void>;

  getChatroomMemberCount(chatroomId: string): number {
    return this.chatroomMemberCounts.get(chatroomId) || 0;
  }

  setApiBase(base: string): void {
    this.apiBase = base;
  }

  /** `confirmed` is false for the boot placeholder of a device with no GPS fix yet. */
  setCurrentLocation(location: GPSCoordinate | undefined, confirmed = true): void {
    this.currentLocation = location;
    this.locationConfirmed = confirmed;
    this.syncReturnHomeButton();
    if (this.currentUser && document.getElementById('settings-view')?.classList.contains('active')) this.renderSettingsView(this.currentUser);
  }
  setPublicProfileFoundationReader(reader: PublicProfileFoundationReader | undefined): void {
    this.publicProfileFoundationReader = reader;
  }

  setHandshakeDiagnosticsReader(reader: HandshakeDiagnosticsReader | undefined): void {
    this.handshakeDiagnosticsReader = reader;
  }

  setContactPreRenderSync(sync: ContactPreRenderSync | undefined): void {
    this.contactPreRenderSync = sync;
  }

  setPeerLocationReader(reader: PeerLocationReader | undefined): void {
    this.peerLocationReader = reader;
  }

  private async getPeerLocation(peerId: string): Promise<GPSCoordinate | null> {
    if (this.peerLocationCache.has(peerId)) {
      return this.peerLocationCache.get(peerId) ?? null;
    }
    if (!this.peerLocationReader) return null;
    try {
      const loc = await this.peerLocationReader(peerId);
      const result = loc ?? null;
      this.peerLocationCache.set(peerId, result);
      return result;
    } catch {
      this.peerLocationCache.set(peerId, null);
      return null;
    }
  }

  private async prefetchPeerLocations(peerIds: string[]): Promise<void> {
    const uncached = peerIds.filter((id) => !this.peerLocationCache.has(id));
    if (uncached.length === 0) return;
    await Promise.race([
      Promise.all(uncached.map((id) => this.getPeerLocation(id))),
      new Promise<void>((resolve) => setTimeout(resolve, 2000)),
    ]);
  }
  /**
   * TODO §M6: cache modeled on peerLocationCache above, but deliberately NOT awaited in
   * beforeRender (unlike prefetchPeerLocations) — R's audit found Contacts already has a
   * blocking pre-render chain, and this shouldn't add another wait on top of it. Called
   * per-peer, non-blocking, from contacts-view.ts's row-patch loop instead; a headshot is a
   * full base64 payload so this is worth caching, not re-fetching on every re-sort/filter.
   */
  private resolvePeerHeadshot(peerId: string): Promise<string | null> {
    return this.peerHeadshots.resolve(peerId, this.publicProfileFoundationReader);
  }

  private distanceMilesFromCache(userId: string): number | undefined {
    if (!this.currentLocation || !this.peerLocationReader) return undefined;
    const peerLoc = this.peerLocationCache.get(userId);
    if (!peerLoc) return undefined;
    return LocationPrivacy.calculateDistance(this.currentLocation, peerLoc) / 1609.34;
  }

  /** Automatic home is the latest non-Place Nearby/local scope. */
  private getHomeChatroomId(): string {
    if (this.travelModeActive && this.travelHomeChatroomId) return this.travelHomeChatroomId;
    if (!isPlaceRoomId(this.currentChatroom)) return this.currentChatroom;
    return this.travelHomeChatroomId || CONTACTS_ONLY_SCOPE_ID;
  }

  /** The user's own bottom-layer tile (~78 km), only with a confirmed GPS fix. */
  private ownBottomTileId(): string | undefined {
    return this.currentLocation && this.locationConfirmed
      ? tileIdAt(4, this.currentLocation.latitude, this.currentLocation.longitude)
      : undefined;
  }

  private syncReturnHomeButton(): void {
    syncReturnHomeButtonImpl({
      getHomeChatroomId: () => this.getHomeChatroomId(),
      currentChatroom: this.currentChatroom,
      resolveChatroomTitle: (chatroomId) => this.resolveChatroomTitle(chatroomId),
    });
  }

  setCustomChatroomsFromServer(rows: CustomChatroomRow[]): void {
    this.customChatrooms = Array.isArray(rows) ? [...rows] : [];
    this.renderChatroomList();
  }

  upsertCustomChatroomFromServer(row: CustomChatroomRow): void {
    if (!row?.id) return;
    const existingIndex = this.customChatrooms.findIndex((candidate) => candidate.id === row.id);
    if (existingIndex >= 0) {
      this.customChatrooms[existingIndex] = row;
    } else {
      this.customChatrooms.push(row);
    }
    this.renderChatroomList();
  }

  getCustomChatroomIds(): string[] {
    return this.customChatrooms.map((r) => r.id).filter(Boolean);
  }

  getCustomChatroomMeta(chatroomId: string): CustomChatroomRow | undefined {
    return this.customChatrooms.find((c) => c.id === chatroomId);
  }

  /**
   * Title for status bar and headers: custom/business rooms, hierarchy, then formatted id.
   */
  resolveChatroomTitle(chatroomId: string): string {
    return resolveChatroomTitle(chatroomId, this.customChatrooms, this.t('chatroomNearbyName'));
  }

  private getMyTalks(): Record<string, any> {
    return getMyTalks();
  }

  // Kept public because staged compatibility coverage invokes this historical helper dynamically.
  public getUnsentBroadcastTalkIds(_chatroomId: string, receiverIds: string[]): string[] {
    return this.broadcast().getUnsentTalkIds(receiverIds);
  }

  /**
   * docs/TODO.md §W Gap 1: `getUnsentBroadcastTalkIds` above is room-wide — a talk stays in
   * everyone's batch if *any* member still needs it, which can re-attempt delivery to a
   * receiver who already has it. This returns the same per-receiver truth from
   * `broadcast-delivery-selection`, but keyed by talk, so a single broadcast call can pass each
   * talk its own narrower receiver list instead of the full room.
   */
  getUnsentBroadcastTalkReceiverIds(
    _chatroomId: string,
    talkIds: string[],
    receiverIds: string[],
  ): Record<string, string[]> {
    return this.broadcast().getUnsentTalkReceiverIds(talkIds, receiverIds);
  }

  initialize(): void {
    const container = document.getElementById('app');
    if (!container) {
      throw new Error('App container not found');
    }
    this.appContainer = container;
    this.setupBaseUI();
    this.conversationMedia().setup();
    this.applyShellTranslations();
    // Diagnostic conversation lines (transport / fallback / last-contact) are hidden by
    // default; enable with ?debug=1 or localStorage iinpublic_debug=1.
    document.body.classList.toggle('iinpublic-debug', this.isDebugModeEnabled());
  }

  /** First paint: restore only a current-model scope before identity/network hydration. */
  showStartupInterface(): void {
    const headerStatus = document.getElementById('header-status');
    if (headerStatus) headerStatus.style.display = 'flex';
    const saved = settingsStorage.getItem('iinpublic_last_chatroom');
    this.currentChatroom = saved && (isNearbyRoomId(saved) || isPlaceRoomId(saved) || isLocalOnlyRoomScope(saved))
      ? saved
      : CONTACTS_ONLY_SCOPE_ID;
    this.showChatroomList();
  }

  /** Debug view flag: ?debug=1 in the URL, or localStorage iinpublic_debug=1. */
  private isDebugModeEnabled(): boolean {
    try {
      if (new URLSearchParams(window.location.search).get('debug') === '1') return true;
      return settingsStorage.getItem('iinpublic_debug') === '1';
    } catch {
      return false;
    }
  }

  private setupBaseUI(): void {
    if (!this.appContainer) return;

    renderAppShell(this.appContainer, {
      text: (key) => this.t(key),
      languageOptions: LANGUAGE_OPTIONS,
    });

    bindAppShellControls(this.appShellControlsDeps());
    this.setupAppBarChrome();
    this.syncAppBarActionsForView('chatrooms');
  }

  private appShellControlsDeps(): AppShellControlsDeps {
    return {
      t: (key) => this.t(key),
      emit: (event, payload) => this.emit(event, payload),
      showDmInboxPicker: () => this.showDmInboxPicker(),
      allowOutgoingMessage: (message) => this.allowOutgoingMessage(message),
      showTalkEditorDialog: () => this.showTalkEditorDialog(),
      askEverythingAgain: () => this.askEverythingAgain(),
      showStatisticsDialog: () => openGraphPage({ kind: 'statistics' }),
      showChatroomList: () => this.showChatroomList(),
      handleCreateCustomChatroomClick: () => this.handleCreateCustomChatroomClick(),
      showContactsList: () => this.showContactsList(),
      resetSettingsSection: () => {
        this.settingsActiveSectionId = null;
        this.applySettingsSectionView(null);
      },
      restoreTalksTabState: () => this.restoreTalksTabState(),
      setTalksShowIncoming: (value) => { this.talksShowIncoming = value; },
      setTalksShowOutgoing: (value) => { this.talksShowOutgoing = value; },
      setTalkTypeEnabled: (type, enabled) => {
        if (enabled) this.talksEnabledTypes.add(type);
        else this.talksEnabledTypes.delete(type);
      },
      setTalksOutSortMode: (value) => {
        this.talksOutSortMode = value as typeof this.talksOutSortMode;
      },
      setTalksQuery: (value) => { this.talksQuery = value; },
      setTalksCompletionFilter: (value) => {
        this.talksCompletionFilter = value as typeof this.talksCompletionFilter;
      },
      setTalksOutcomeFilter: (value) => {
        this.talksOutcomeFilter = value as typeof this.talksOutcomeFilter;
      },
      setTalksDateFrom: (value) => { this.talksDateFrom = value; },
      setTalksDateTo: (value) => { this.talksDateTo = value; },
      persistTalksTabState: () => this.persistTalksTabState(),
      displayTalksList: () => this.displayTalksList(),
      resetCreatorReplyVisibleCount: () => {
        this.creatorReplyVisibleCount = CREATOR_REPLY_PAGE_SIZE;
      },
      clearCreatorReplyScope: () => {
        this.creatorReplyScope = null;
      },
      renderCreatorRepliesIfVisible: () => {
        if (document.getElementById('creator-replies-panel')?.style.display !== 'none') {
          this.renderCreatorReplies();
        }
      },
      getChatroomsDetailRoomId: () => this.chatroomsDetailRoomId,
      showChatroomDetail: (chatroomId) => this.showChatroomDetail(chatroomId),
      dismissMatchNotifications: () => this.dismissMatchNotifications(),
      refreshCreatorReplies: () => this.refreshCreatorReplies(),
      getCurrentUser: () => this.currentUser,
      showMainInterface: (user) => this.showMainInterface(user),
      displayAnswersList: () => this.displayAnswersList(),
      renderSettingsView: (user) => this.renderSettingsView(user),
      syncHeaderStatusView: (viewName) => this.syncHeaderStatusView(viewName),
      syncAppBarActionsForView: (viewName) => this.syncAppBarActionsForView(viewName),
    };
  }

  /**
   * Wires the single AppBar chrome: the `⋯` overflow menu, the responsive width
   * measurement, and the mobile "Filters ▾" disclosure toggles (redesign §1–§3, §6).
   */
  private setupAppBarChrome(): void {
    startOneLine();
    configureGraphText(this.t.bind(this));
    setupGraphPages({
      showResults: (talkId) => this.showSurveyStatsDialog(talkId),
      showStatistics: () => { this.refreshOpenStatistics = showStatisticsDialogImpl(this.localStatisticsDeps()); },
      showReplies: (scope) => this.showCreatorReplies(scope),
      openChat: (conversationId, talkId) => this.showConversationDetail(conversationId, talkId),
    });
    setupAppBarChrome({
      t: this.t.bind(this),
      showBroadcastToGroupDialog: () => this.showBroadcastToGroupDialog(),
    });
  }

  /**
   * Shows only the AppBar controls scoped to the active tab (`data-appbar-view`),
   * then re-measures the overflow. View scoping uses a dedicated class so it never
   * fights the per-feature `style.display` toggles (travel mode, sub-view backs).
   */
  private syncAppBarActionsForView(viewName: string): void {
    document.querySelectorAll<HTMLElement>('#top-header [data-appbar-view]').forEach((el) => {
      const views = (el.dataset.appbarView || '').split(/\s+/);
      el.classList.toggle('appbar-view-hidden', !views.includes(viewName));
    });
    this.syncAppBarOverflow();
  }

  /**
   * Responsive overflow for the AppBar right zone. Buttons that do not fit move
   * (as the same live elements, ids/testids/handlers intact) into the `⋯` panel,
   * lowest priority first (the active Tree/Map controls stay inline longest).
   */
  private syncAppBarOverflow(): void {
    syncAppBarOverflow();
  }

  /** Auto-send only the OUT talk revisions not yet delivered to each individual peer. */
  public broadcastPendingTalksOnRoomEntry(): void {
    this.broadcast().broadcastPendingTalksOnRoomEntry();
  }

  /**
   * Catch a newly-arrived room member up on active broadcasts without replaying anything that
   * this sender has already delivered to that SEA identity. Keeping this receiver-scoped avoids
   * re-flooding the whole room every time one phone appears or reconnects.
   */
  public broadcastPendingTalksToMembers(
    members: Array<{ userId: string; stageName: string }>,
  ): void {
    this.broadcast().broadcastPendingTalksToMembers(members);
  }

  private syncHeaderStatusView(viewName: string): void {
    document.querySelectorAll<HTMLElement>('.header-status-text[data-header-status-view]').forEach((status) => {
      status.hidden = status.dataset.headerStatusView !== viewName;
    });
    this.refreshStatusLinks(viewName);
  }

  /**
   * The AppBar's second line: this tab's numbers as links to another tab at the same scope
   * (status-links.ts). Redrawn on a tab switch and after each list draws.
   */
  refreshStatusLinks(viewName?: string): void {
    const view = viewName
      || document.querySelector<HTMLElement>('.nav-btn.active')?.dataset.view
      || 'chatrooms';
    renderStatusLinksImpl(view, {
      escapeHtml,
      text: (key) => this.t(key),
      currentChatroom: this.currentChatroom === CONTACTS_ONLY_SCOPE_ID ? '' : this.currentChatroom,
      currentChatroomName: this.customChatrooms.find((room) => room.id === this.currentChatroom)?.name || '',
      nearIds: new Set(this.currentChatroomMembers.map((member) => member.userId)),
      facts: () => this.statusFacts({
        incoming: this.incomingTalkClusters, allIncoming: () => this.allIncomingTalkClusters(), online: this.nearbyOnline,
        user: this.currentUser, location: this.currentLocation, nameOf: (id, fallback) => this.getPeerName(id, fallback),
      }),
    });
    bindTipOnTap('me-status-text', () => this.t('meAnswersIntro'), (message) => this.showNotification(message, 'info'));
  }

  showTipOnce(key: string, message: string): void {
    showTipOnceImpl(key, message, (text) => this.showNotification(text, 'info'));
  }

  private get currentUserId(): string {
    return this.currentUserIdValue;
  }

  // Every setter (showMainInterface, adoptSessionUser, updateChatroomMembers) retries a
  // Contacts tab stuck on displayContactsList's `!currentUserId` guard, not just whichever
  // one happens to resolve the id first — a per-caller `hadUserId` flag let other setters
  // leave that error permanent.
  private set currentUserId(value: string) {
    const hadUserId = !!this.currentUserIdValue;
    this.currentUserIdValue = value;
    if (!hadUserId && value && document.getElementById('contacts-view')?.classList.contains('active')) {
      this.displayContactsList();
    }
  }

  /**
   * Point session state at the app's current `User` reference after server-backed updates
   * (e.g. block/unblock) so `isBlockedByMe` is not stale on a divergent object.
   */
  adoptSessionUser(user: User): void {
    user.languages = normalizeStringList(user.languages, ['en']).map((lang) => lang.toLowerCase());
    user.talkFilters = normalizeTalkFilterShape(user.talkFilters, user.languages);
    this.currentUser = user;
    this.currentUserId = user.id;
    this.applyShellTranslations();
    // A first Settings tap may be waiting for the identity while the previous panel stays visible.
    // Render once the identity arrives, then reveal Settings only after it has real content.
    if (document.querySelector('.nav-btn[data-view="settings"].active')) {
      this.renderSettingsView(user);
      showSettingsPanelIfReady();
    }
  }

  showMainInterface(user: User): void {
    this.chatroomShell().showMainInterface(user);
  }

  showChatroomList(): void {
    this.chatroomShell().showChatroomList();
  }

  setTravelModeState(state: { active: boolean; homeChatroomId?: string }): void {
    this.travelModeActive = !!state.active;
    this.travelHomeChatroomId = state.homeChatroomId;
    const homeBtn = document.getElementById('return-home-btn');
    if (homeBtn) {
      homeBtn.style.display = 'inline-flex';
    }
    this.syncReturnHomeButton();
    this.syncAppBarOverflow();
  }

  isTravelModeActive(): boolean {
    return this.travelModeActive;
  }

  getTravelHomeChatroomId(): string | undefined {
    return this.travelHomeChatroomId;
  }

  private peer(): PeerController {
    if (!this.peerController) {
      this.peerController = createPeerController({
        getCurrentUser: () => this.currentUser,
        getCurrentUserId: () => this.currentUserId,
        getApiBase: () => this.apiBase,
        getCurrentChatroomMembers: () => this.currentChatroomMembers,
        getIncomingTalkClusters: () => this.incomingTalkClusters,
        getMyConversations: () => this.getMyConversations(), readMyConversations,
        getMyTalks: () => this.getMyTalks(),
        getContactsViewDeps: () => this.contactsViewDeps(() => this.displayContactsList()),
        getPublicProfileFoundationReader: () => this.publicProfileFoundationReader,
        getHandshakeDiagnosticsReader: () => this.handshakeDiagnosticsReader,
        getIdentityLinkChecker: () => this.identityLinkChecker,
        showConversationDetail: (conversationId, talkId) => this.showConversationDetail(conversationId, talkId),
        showCreatorRepliesForTalk: (talkId, title) => this.showCreatorRepliesForTalk(talkId, title),
        displayContactsList: () => this.displayContactsList(),
        showNotification: (message, type) => this.showNotification(message, type),
        emit: (event, payload) => this.emit(event, payload),
        t: (key) => this.t(key),
        formatTalkRelativeTime: (date) => this.formatTalkRelativeTime(date),
        formatTalkType: (type) => this.formatTalkType(type),
        formatTalkLanguage: (language) => this.formatTalkLanguage(language),
      });
    }
    return this.peerController;
  }

  private broadcast(): BroadcastController {
    if (!this.broadcastController) {
      this.broadcastController = createBroadcastController({
        getCurrentChatroom: () => this.currentChatroom,
        setCurrentChatroom: (chatroomId) => { this.currentChatroom = chatroomId; },
        getCurrentUserId: () => this.currentUserId,
        getCurrentChatroomMembers: () => this.currentChatroomMembers,
        getKnownPeople: () => this.peer().getKnownPeople(),
        getBlockedUserIds: () => this.currentUser?.blockedUserIds || [],
        getBroadcastableTalkIds: () => this.getBroadcastableTalkIds(),
        getGroupSendableTalkIds: () => sendableTalkIds(getMyTalks(), Date.now()),
        getMyTalks: () => this.getMyTalks(),
        getPeerStageName: (userId) => this.peer().getPeerStageName(userId),
        showNotification: (message, type) => this.showNotification(message, type),
        showTalkEditorDialog: () => this.showTalkEditorDialog(),
        emit: (event, payload) => this.emit(event, payload),
        t: (key) => this.t(key),
        tf: (key, vars) => this.tf(key, vars),
      });
    }
    return this.broadcastController;
  }

  private chatroomShell(): ChatroomShellController {
    if (!this.chatroomShellController) {
      this.chatroomShellController = createChatroomShellController({
        getApiBase: () => this.apiBase,
        getCurrentChatroom: () => this.currentChatroom,
        getCurrentUserId: () => this.currentUserId,
        getCurrentUser: () => this.currentUser,
        getChatroomMemberCounts: () => this.chatroomMemberCounts,
        getChatroomVisitCounts: () => this.chatroomVisitCounts,
        getChatroomBrowseMode: () => this.chatroomBrowseMode,
        getExpandedChatrooms: () => this.expandedChatrooms,
        getMatchedUserIds: () => this.matchedUserIds,
        getCustomChatrooms: () => this.customChatrooms,
        getTravelModeActive: () => this.travelModeActive,
        setSessionUser: (user) => { this.currentUser = user; this.currentUserId = user.id; },
        setCurrentUserId: (userId) => { this.currentUserId = userId; },
        setChatroomBrowseMode: (mode) => { this.chatroomBrowseMode = mode; },
        setCurrentChatroom: (chatroomId) => { this.currentChatroom = chatroomId; },
        setCurrentChatroomMembers: (members) => { this.currentChatroomMembers = members; },
        setChatroomsDetailRoomId: (chatroomId) => { this.chatroomsDetailRoomId = chatroomId; },
        applyShellTranslations: () => this.applyShellTranslations(),
        renderSettingsView: (user) => this.renderSettingsView(user),
        displayAnswersList: () => this.displayAnswersList(),
        syncReturnHomeButton: () => this.syncReturnHomeButton(),
        syncAppBarOverflow: () => this.syncAppBarOverflow(),
        openPeerDetail: (userId, stageName) => this.openUserConversationFirst(userId, stageName),
        openPeerProfile: (userId, stageName) => this.openPeerDetailForUser(userId, stageName),
        rememberPeerName: (userId, stageName) => this.rememberPeerName(userId, stageName),
        showCreateCustomChatroomDialog: () => this.showCreateCustomChatroomDialog(),
        // Custom rooms are local: anchored to the creator's blurred ~1 km cell (confirmed GPS only).
        getAnchorCell: () => (this.currentLocation && this.locationConfirmed
          ? LocationPrivacy.blurLocation(this.currentLocation).region
          : null),
        upsertCustomChatroomFromServer: (row) => this.upsertCustomChatroomFromServer(row),
        showNotification: (message, type) => this.showNotification(message, type),
        emit: (eventName, payload) => this.emit(eventName, payload),
        isUserOnline: (userId) => this.isUserOnline(userId),
        // Nearby person rows show the same figures as Contacts (person-row.ts).
        personRowSummaries: () => personRowSummaries({
          currentUserId: this.currentUserId,
          conversations: this.getMyConversations() || {},
          knownPeople: this.peer().getKnownPeople(),
          text: (key) => this.t(key),
        }),
        getCachedHeadshot: (userId) => this.peerHeadshots.get(userId),
        resolvePeerHeadshot: (userId) => this.resolvePeerHeadshot(userId),
        formatDate: (date) => this.formatUiDate(date),
        t: (key) => this.t(key),
        tf: (key, values) => this.tf(key, values),
      });
    }
    return this.chatroomShellController;
  }

  private talkEditor(): TalkEditorController {
    if (!this.talkEditorController) {
      this.talkEditorController = createTalkEditorController({
        getCurrentUserId: () => this.currentUserId,
        getUiLanguage: () => this.getUiLanguage(),
        getPreferredTalkLanguage: () => this.getPreferredTalkLanguage(),
        emit: (event, payload) => this.emit(event, payload),
        t: (key) => this.t(key),
        hydrateAttachmentImages: (root) => this.conversationMedia().hydrateAttachmentImages(root),
      });
    }
    return this.talkEditorController;
  }

  private supportSettings(): SupportSettingsController {
    if (!this.supportSettingsController) {
      this.supportSettingsController = createSupportSettingsController({
        getCurrentUser: () => this.currentUser,
        renderSettingsView: (user) => this.renderSettingsView(user),
        formatDate: (date) => this.formatUiDate(date),
        emit: (event, payload) => this.emit(event, payload),
        t: (key) => this.t(key),
        tf: (key, values) => this.tf(key, values),
        getInviteHooks: () => this.supportDelegateInviteHooks,
        notify: (message) => this.showNotification(message, 'info'),
      });
    }
    return this.supportSettingsController;
  }

  /**
   * The single ContactsViewDeps builder — every contacts-view entry point uses this
   * object (key invariant: the deps object must stay complete at every call site).
   */
  private contactsViewDeps(onSortRerender?: () => void): ContactsViewDeps {
    const peer = this.peer();
    return {
      apiBase: this.apiBase,
      currentUserId: this.currentUserId,
      escapeHtml: escapeHtml,
      getKnownPeople: peer.getKnownPeople,
      getKnownPerson: peer.getKnownPerson,
      isBlockedByMe: peer.isBlockedByMe,
      getPeerStageName: peer.getPeerStageName,
      resolvePeerStageName: peer.resolvePeerStageNameLive,
      // People are graph nodes: both name and row open the relationship under Contacts.
      // Messaging remains an explicit action inside that page.
      openPeerDetail: (id, name) => openMapPerson(id, name, peer.openPeerDetailForUser),
      openPeerDetailOnly: (id, name) => openMapPerson(id, name, peer.openPeerDetailForUser),
      updateStatsStrip: () => this.refreshStatusLinks(),
      getMyConversations: this.getMyConversations.bind(this),
      getMyTalks: this.getMyTalks.bind(this),
      saveKnownPerson: peer.saveKnownPerson,
      submitPeerReview: peer.submitPeerReview,
      vouchAgeVerified: peer.vouchAgeVerified,
      setBlocked: peer.setBlocked,
      hasSupportContact: peer.hasSupportContact,
      isSupportNotificationsMuted: peer.isSupportNotificationsMuted,
      setSupportNotificationsMuted: peer.setSupportNotificationsMuted,
      isTechSupportOnline: peer.isTechSupportOnline,
      isUserOnline: this.isUserOnline.bind(this),
      text: this.t.bind(this),
      formatLanguage: this.formatTalkLanguage.bind(this),
      getProfileLanguages: () => this.currentUser?.languages || ['en'],
      sortStrategies: SORT_STRATEGIES,
      activeSortId: this.contactsSortId,
      onSortChange: (sortId: string) => {
        this.contactsSortId = sortId;
        onSortRerender?.();
      },
      beforeRender: async () => {
        if (this.contactPreRenderSync) await this.contactPreRenderSync();
        await this.prefetchPeerLocations(peer.getKnownPeople().map((p) => p.userId));
      },
      distanceMiles: (userId: string) => this.distanceMilesFromCache(userId),
      getCachedHeadshot: (userId: string) => this.peerHeadshots.get(userId),
      resolvePeerHeadshot: (userId: string) => this.resolvePeerHeadshot(userId),
      ...(this.publicProfileFoundationReader ? { getPublicProfileFoundation: this.publicProfileFoundationReader } : {}),
    };
  }

  showContactsList(): void {
    openContactsList(this.contactsViewDeps(() => this.showContactsList()));
  }

  displayContactsList(): void {
    renderContactsList(this.contactsViewDeps(() => this.displayContactsList()));
  }

  /** Legacy contact-detail entry — now lands on the shared ⟨User⟩ layout (redesign §5). */
  showContactDetail(otherUserId: string, otherUserName: string): void {
    this.openUserConversationFirst(otherUserId, otherUserName);
  }

  /**
   * Single dispatcher every click-to-traverse handler should route through (docs/TODO.md §Q,
   * build order item 1). Delegates to the existing show-/open- implementations per node type —
   * this only creates the shape; no new call sites are wired up yet.
   */
  navigateToGraphNode(target: GraphNodeTarget): void {
    switch (target.type) {
      case 'chatroom':
        this.showChatroomDetail(target.id);
        break;
      case 'conversation':
        this.showConversationDetail(target.id, target.threadTalkId);
        break;
      case 'person':
        openMapPerson(target.id, target.name, (id, name) => this.openPeerDetailForUser(id, name));
        break;
    }
  }

  /**
   * TODO §N3 (build-order item 8): a talk row's matched-names/sender-name click, when there's
   * more than one exchange partner, opens this picker instead of navigating directly — modeled
   * on the existing `#peer-send-picker-modal` skeleton (`user-detail-view.ts:952-1000`), adapted
   * from "pick which talks to send" to "pick which person to DM." Picking a row navigates via
   * the same `navigateToGraphNode` 'person' destination N1/item 6 already settled on.
   */
  private showChooseWhoToDmPicker(people: Array<{ id: string; name: string; byChatbot?: boolean }>): void {
    renderChooseWhoToDmPicker(people, {
      t: this.t.bind(this),
      navigateToPerson: (person) => this.navigateToGraphNode(person),
    });
  }

  private showDmInboxPicker(): void {
    renderDmInboxPicker({
      t: this.t.bind(this),
      openChat: (conversationId) => this.showConversationDetail(conversationId),
      getMyConversations: () => this.getMyConversations(),
      getPeerName: (userId, fallbackName) => this.getPeerName(userId, fallbackName),
    });
  }

  /**
   * TODO §M2/§M3: relocates (not clones) a row's hidden `.talk-item-details`/`.answer-item-details`
   * into a shared popup, so already-wired interactive content inside it (matched-names click-to-DM,
   * §N3/item 6) keeps its real event listeners intact — DOM nodes carry their listeners with them
   * across a reparent. Moves it back to its original row on close, restoring display:none.
   */
  private showDetailsPopupFor(detailsEl: HTMLElement, originalParent: HTMLElement): void {
    renderItemDetailsPopup(detailsEl, originalParent, this.t.bind(this));
  }

  /**
   * TODO §Q "Talk -> people I've separately exchanged this with" edge (build-order item 17).
   * Privacy-scoped by construction: reads only this device's own graph (`exchange-state.ts`), the
   * people an answer on this content passed with — I answered theirs, or they answered mine
   * (possibly through another Talk id, e.g. a separate broadcast round or a re-created copy).
   * `excludePeerIds` drops people already shown by the row's own matched-names/sender-name line.
   */
  private getCoExchangedPeople(talk: any, excludePeerIds: Set<string>): Array<{ id: string; name: string }> {
    if (!talk) return [];
    return coExchangedPeers(talk)
      .filter((peerId) => !excludePeerIds.has(peerId))
      .map((id) => ({ id, name: this.getPeerName(id) }));
  }

  // Kept public because focused E2E invokes this historical handler dynamically.
  public handleCreateCustomChatroomClick(): Promise<void> {
    return this.chatroomShell().handleCreateCustomChatroomClick();
  }
  showCreateCustomChatroomDialog(): Promise<CustomChatroomDraft | null> {
    return openCreateCustomChatroomDialog({
      text: (key) => this.t(key),
      showWarning: (message) => this.showNotification(message, 'warning'),
    });
  }
  private renderChatroomList(): void {
    this.chatroomShell().renderChatroomList();
    this.refreshStatusLinks();
  }
  refreshChatroomBrowseList(): void {
    if (this.chatroomBrowseMode === 'list' && !this.chatroomsDetailRoomId && document.getElementById('chatrooms-view')?.classList.contains('active')) {
      this.renderChatroomList();
    }
  }
  showChatroomDetail(chatroomId: string): void {
    this.chatroomShell().showChatroomDetail(chatroomId);
  }
  setCurrentChatroomId(chatroomId: string): void {
    setCurrentChatroomIdImpl(chatroomId, {
      setCurrentChatroom: (id) => {
        this.currentChatroom = id;
        // Opening a room's detail enters it: the one the tab opens again must be the room I am in now,
        // not the Place the app just took me out of (stage1/99-place-auto-leave).
        if (this.chatroomsDetailRoomId) this.chatroomsDetailRoomId = id;
      },
      renderChatroomList: () => this.renderChatroomList(),
      resolveChatroomTitle: (id) => this.resolveChatroomTitle(id),
      t: (key) => this.t(key),
      syncReturnHomeButton: () => this.syncReturnHomeButton(),
    });
  }
  /** Map user dots: my published point plus a viewport loader; null hides them. */
  setMapUserDotSource(source: MapUserDotSource | null): void { this.chatroomShell().setMapUserDotSource(source); }
  setMapDailyTrackSource(source: import('./daily-track-map-layer').MapDailyTrackSource | null): void { this.chatroomShell().setMapDailyTrackSource(source); }
  refreshMapDailyTrack(): void { this.chatroomShell().refreshMapDailyTrack(); }
  setActiveRooms(view: Parameters<ChatroomShellController['setActiveRooms']>[0]): void { this.chatroomShell().setActiveRooms(view); }
  /** The hub's count of everyone online in Nearby (§3.7 "N near you · M online"). */
  setNearbyOnline(online: number): void {
    this.nearbyOnline = online;
    this.chatroomShell().setNearbyOnline(online);
    if (isPersonalListScope(this.currentChatroom)) {
      this.updateStatusBar('', '', this.currentChatroomMembers.length, this.getTotalMatches());
    }
  }
  /**
   * The hub's self-exclusive headcount for one scope: everyone in my Nearby audience, or everyone
   * else in the Place I am in (occupancy minus me). Paging never changes it.
   */
  setNearbyCount(count: number, scopeId?: string): void {
    this.nearbyCount = count;
    this.nearbyCountScope = scopeId;
    if (!scopeId || isNearbyRoomId(scopeId)) this.chatroomShell().setNearbyCount(count);
    if (isPersonalListScope(this.currentChatroom)) {
      this.updateStatusBar('', '', this.currentChatroomMembers.length, this.getTotalMatches());
    }
  }
  /** "Sent to N of M" for the latest Nearby broadcast; null hides it. */
  setNearbyBroadcastProgress(progress: { sent: number; total: number } | null): void { this.chatroomShell().setNearbyBroadcastProgress(progress); }
  animateMapBroadcast(direction: 'outgoing' | 'incoming', userId?: string, roomId?: string, recipientIds?: readonly string[]): void { this.chatroomShell().animateMapBroadcast(direction, userId, roomId, recipientIds); }
  refreshMapMatches(): void { this.chatroomShell().refreshMapMatches(); }
  setMapMatchCounts(counts: ReadonlyMap<string, number>): void { this.chatroomShell().setMapMatchCounts(counts); }
  setMapTalkConnections(talks: ReadonlyMap<string, readonly string[]>): void { this.chatroomShell().setMapTalkConnections(talks); }
  setNearbyGroup(group: { group: number; exhausted: boolean; pageable?: boolean; hasMore?: boolean } | null): void { this.chatroomShell().setNearbyGroup(group); }

  private requestStatsOnTalksRedraw = false;
  private readonly redrawTalksList = adaptiveRedraw(() => {
    const requestStats = this.requestStatsOnTalksRedraw;
    this.requestStatsOnTalksRedraw = false;
    withLocalReadScope(() => this.displayTalksListNow(requestStats));
  }, 250, Date.now,
    () => typeof document !== 'undefined' && !!document.querySelector('#talks-list [data-decided]'),
    () => typeof document === 'undefined' || document.getElementById('talks-view')?.classList.contains('active') !== false);

  /** A normal redraw refreshes the graph stats. Applying stats alone only repaints the rows. */
  readonly displayTalksList = (): void => {
    this.requestStatsOnTalksRedraw = true;
    this.redrawTalksList();
  };

  private displayTalksListNow(requestStats: boolean): void {
    displayTalksListView({
      currentUser: this.currentUser,
      currentLocation: this.currentLocation,
      creatorReplyRows: this.creatorReplyRows,
      incomingTalkClusters: this.allIncomingTalkClusters(),
      talkStatsMap: this.talkStatsMap,
      talksShowIncoming: this.talksShowIncoming,
      talksShowOutgoing: this.talksShowOutgoing,
      talksEnabledTypes: this.talksEnabledTypes,
      talksOutSortMode: this.talksOutSortMode,
      talksQuery: this.talksQuery,
      talksCompletionFilter: this.talksCompletionFilter,
      talksOutcomeFilter: this.talksOutcomeFilter,
      talksDateFrom: this.talksDateFrom,
      talksDateTo: this.talksDateTo,
      syncStatusBarMatchCount: () => this.syncStatusBarMatchCount(),
      deleteMyTalk: (talkId) => this.deleteMyTalk(talkId),
      restoreIgnoredTalk: (talkId) => this.restoreIgnoredTalk(talkId),
      quickAnswerIncomingTag: (talkId, identityKey, checked) => this.quickAnswerIncomingTag(talkId, identityKey, checked),
      quickIgnoreIncomingTalk: (talkId, identityKey) => this.quickIgnoreIncomingTalk(talkId, identityKey),
      quickCopyIncomingTalk: (talkId, identityKey) => this.quickCopyIncomingTalk(talkId, identityKey),
      showTalkDetail: (talkId, identityKey) => this.showTalkDetail(talkId, identityKey),
      showSurveyStatsDialog: (talkId) => openGraphPage({ kind: 'results', talkId }),
      showCreatorRepliesForTalk: (talkId, title) => this.showCreatorRepliesForTalk(talkId, title),
      setTalkDisabled: (talkId, disabled) => this.setTalkDisabled(talkId, disabled),
      showNotification: (message, type) => this.showNotification(message, type),
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      bindTalksRowGestures: () => this.bindTalksRowGestures(),
      getMyConversations: () => this.getMyConversations(),
      formatReasonCounts: (counts) => this.formatReasonCounts(counts),
      displayContextualStatistics: (elementId, prefix) => this.displayContextualStatistics(elementId, prefix),
      showTipOnce: (key, message) => this.showTipOnce(key, message),
      getCoExchangedPeople: (talk, excluded) => this.getCoExchangedPeople(talk, excluded),
      formatTalkDistanceFromAuthor: (location) => this.formatTalkDistanceFromAuthor(location),
      formatTalkExpiration: (expiresAt) => this.formatTalkExpiration(expiresAt),
      formatTalkLanguage: (code) => this.formatTalkLanguage(code),
      formatTalkLocation: (radius) => this.formatTalkLocation(radius),
      formatTalkRelativeTime: (date) => this.formatTalkRelativeTime(date),
      formatTalkType: (type) => this.formatTalkType(type),
      getIncomingResponseCount: (talkId) => this.getIncomingResponseCount(talkId),
      getPreferredTalkLanguage: () => this.getPreferredTalkLanguage(),
      pickIncomingRowTalkId: (cluster) => this.pickIncomingRowTalkId(cluster),
      showTalkEditorDialog: (talk) => this.showTalkEditorDialog(talk),
      showTalkTemplatePicker: () => this.talkEditor().showTalkTemplatePicker(),
      navigateToGraphNode: (target) => this.navigateToGraphNode(target),
      showChooseWhoToDmPicker: (people) => this.showChooseWhoToDmPicker(people),
      emit: (event, payload) => this.emit(event, payload),
      persistTalksTabState: () => this.persistTalksTabState(),
      getTalksGestureSuppressClickUntil: () => this.talksGestureSuppressClickUntil,
    }, requestStats);
    this.refreshStatusLinks();
  }

  setTalkStats(statsMap: Record<string, TalkStatsView>): void {
    if (JSON.stringify(statsMap) !== JSON.stringify(this.talkStatsMap)) {
      this.talkStatsMap = { ...statsMap };
      this.redrawTalksList();
    }
    this.syncStatusBarMatchCount();
  }

  setIncomingTalkClusters(clusters: any[]): void {
    this.incomingTalkClusters = Array.isArray(clusters) ? clusters : [];
    const names = new Map<string, string>(); // each sender once: remembering a name reads the stored list
    for (const { senders } of this.incomingTalkClusters.filter(Boolean)) {
      for (const sender of Object.values(senders && typeof senders === 'object' ? senders : {}) as Array<{ senderId?: string; senderName?: string }>) {
        const senderId = String(sender?.senderId || '').trim();
        const senderName = String(sender?.senderName || '').trim();
        if (senderId && senderName) names.set(senderId, senderName);
      }
    }
    names.forEach((name, id) => this.rememberPeerName(id, name));
  }

  /** Remembers the Talks tab's direction/type/sort/search/date filters and scroll position
   * across reloads — mirrors the Contacts tab's `iinpublic_contacts_tab_state` pattern. */
  private persistTalksTabState(): void {
    writeTalksTabState({
      showIncoming: this.talksShowIncoming,
      showOutgoing: this.talksShowOutgoing,
      enabledTypes: Array.from(this.talksEnabledTypes),
      sort: this.talksOutSortMode,
      query: this.talksQuery,
      completion: this.talksCompletionFilter,
      outcome: this.talksOutcomeFilter,
      dateFrom: this.talksDateFrom,
      dateTo: this.talksDateTo,
      scrollTop: document.getElementById('talks-view-content')?.scrollTop || 0,
    });
  }

  private restoreTalksTabState(): void {
    const state = readTalksTabState();
    if (!state) return;
    if (typeof state.showIncoming === 'boolean') this.talksShowIncoming = state.showIncoming;
    if (typeof state.showOutgoing === 'boolean') this.talksShowOutgoing = state.showOutgoing;
    if (Array.isArray(state.enabledTypes) && state.enabledTypes.length > 0) this.talksEnabledTypes = new Set(state.enabledTypes);
    if (state.sort) this.talksOutSortMode = state.sort;
    if (state.query) this.talksQuery = state.query;
    // Completion is not restored: the Talks tab always opens on unanswered incoming Talks; answered
    // ones come back only through the filter, for this visit (owner, 2026-11-19).
    if (state.outcome) this.talksOutcomeFilter = state.outcome;
    if (state.dateFrom) this.talksDateFrom = state.dateFrom;
    if (state.dateTo) this.talksDateTo = state.dateTo;
  }

  async refreshCreatorReplies(): Promise<void> {
    if (!this.currentUserId) return;
    // P0 step 5: replies derived from localTalkExchanges — no server call to /api/users/:id/replies.
    // creatorReplyRows also feeds the OUT-row matched-names line in displayTalksList (line ~2313).
    const excluded = this.statisticsExcludedResponders();
    this.creatorReplyRows = (deriveLocalCreatorReplies(this.currentUserId) as CreatorReplyRow[])
      .filter(({ responderId }) => !excluded.has(responderId))
      .map((row) => ({ ...row, responderName: shownName(row.responderId, row.responderName) }));
    if (document.getElementById('talks-view')?.classList.contains('active')) {
      this.displayTalksList();
      if (document.getElementById('creator-replies-panel')?.style.display !== 'none') this.renderCreatorReplies();
    }
  }

  /** Who answered this Talk, person by person: a page of the Talks tab with its own way back (graph-pages.ts). */
  showCreatorRepliesForTalk(talkId: string, title: string): void {
    openReplies(this.tf('repliesScopedToTalk', { title }), { talkId });
  }

  private showCreatorReplies(page: { label: string; scope: ReplyScope } | null): void {
    if (page && page.scope !== this.creatorReplyScope?.scope) resetCreatorReplyFilters();
    this.creatorReplyScope = page ?? this.creatorReplyScope;
    this.creatorReplyVisibleCount = CREATOR_REPLY_PAGE_SIZE;
    if (page) this.renderCreatorReplies();
  }

  private renderCreatorReplies(): void {
    renderCreatorRepliesImpl({
      getRows: () => this.creatorReplyRows,
      readFilterState: () => readCreatorReplyFilterState(),
      getScope: () => this.creatorReplyScope,
      clearScope: () => { this.creatorReplyScope = null; },
      getVisibleCount: () => this.creatorReplyVisibleCount,
      growVisibleCount: () => { this.creatorReplyVisibleCount += CREATOR_REPLY_PAGE_SIZE; },
      getMyConversations: () => this.getMyConversations(),
      getKnownPerson: (userId) => this.getKnownPerson(userId),
      getUiLanguage: () => this.getUiLanguage(),
      getCachedHeadshot: (userId) => this.peerHeadshots.get(userId),
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      formatTalkLanguage: (code) => this.formatTalkLanguage(code),
      showConversationDetail: (conversationId) => this.showConversationDetail(conversationId),
      navigateToGraphNode: (target) => this.navigateToGraphNode(target),
    });
  }

  displayAnswersList(): void {
    renderAnswersList({
      getCurrentIdentity: () =>
        this.currentUser
          ? { stageName: this.currentUser.stageName, ...(this.currentUser.headshot ? { headshot: this.currentUser.headshot } : {}) }
          : null,
      getMyTalks: this.getMyTalks.bind(this),
      escapeHtml: escapeHtml,
      getFlatAnswerHistory,
      showTalkDetail: this.showTalkDetailAsAnswer.bind(this),
      openTalkResponses: (talkId: string, talkTitle: string) => {
        this.showCreatorRepliesForTalk(talkId, talkTitle);
      },
      answerTag: (talkId, liked) => (liked ? this.quickAnswerIncomingTag(talkId, undefined, true) : this.quickIgnoreIncomingTalk(talkId)),
      deleteAnswers: (talkIds) => this.deleteMyAnswers(talkIds),
      setAnswerMode: (question, answer, isTag, mode) => {
        void setAnswerMode(question, answer, isTag, mode).then((done) => {
          this.showNotification(this.t(!done ? 'meAnswerModeFailed' : mode === 'auto' ? 'meAnswerModeAuto' : 'meAnswerModeManual'), done ? 'success' : 'error');
          this.displayAnswersList();
        });
      },
      showItemDetailsPopup: this.showDetailsPopupFor.bind(this),
      getTalkContentKey,
      text: this.t.bind(this),
      formatDate: this.formatUiDate.bind(this),
      formatType: this.formatTalkType.bind(this),
      formatLanguage: this.formatTalkLanguage.bind(this),
      // TODO §R3: fires after both the first chunk and the deferred remainder, so a
      // filter applied before the remainder lands still reaches the rows that arrive
      // after it — a single call right after renderAnswersList returns (the old
      // behavior) would miss those.
      onRowsRendered: () => applyMeAnswerFilter(this.t.bind(this)),
    });
    this.refreshStatusLinks();
    this.showTipOnce('meAnswersIntro', this.t('meAnswersIntro'));
  }

  /** K7-adjacent WP5 wiring: a background update (an incoming synced preference, a delegate
   * grant, …) that changed `user` needs the open Settings page to reflect it without the person
   * having to navigate away and back — same "only if currently on screen" guard
   * `setDelegateEligibility` already uses. */
  refreshSettingsViewIfActive(user: User): void {
    if (document.getElementById('settings-view')?.classList.contains('active')) {
      this.renderSettingsView(user);
    }
  }

  private renderSettingsView(user: User): void {
    const support = this.supportSettings();
    renderSettingsViewImpl(user, {
      currentLocation: this.currentLocation,
      ownTileId: this.ownBottomTileId(),
      currentChatroomId: this.currentChatroom,
      incomingTalkClusters: this.incomingTalkClusters,
      customChatrooms: this.customChatrooms,
      getHomeChatroomId: () => this.getHomeChatroomId(),
      formatReasonCounts: (counts) => this.formatReasonCounts(counts),
      getUiLanguage: () => this.getUiLanguage(),
      formatTalkLanguage: (code) => this.formatTalkLanguage(code),
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      appDownloadTextDeps: () => this.appDownloadTextDeps(),
      techSupportDelegateEligible: support.isDelegateEligible(),
      techSupportDelegateOptedIn: support.isDelegateOptedIn(),
      bindSettingsControls: () => this.bindSettingsControls(),
      refreshStorageInspector: () => this.refreshStorageInspector(),
      refreshCredit: () => refreshOwnCredit(this.currentUser, this.apiBase, { t: this.t.bind(this), tf: this.tf.bind(this) }),
      refreshDownloadAppSection: () => this.refreshDownloadAppSection(),
      renderSupportInboxSectionIfPresent: support.renderInbox,
      renderSupportDelegatesSectionIfPresent: support.renderDelegates,
      renderSupportDelegateOptInSectionIfPresent: support.renderDelegateOptIn,
      renderTechSupportRecoveryBannerIfPresent: support.renderRecoveryBanner,
      applySettingsSectionView: (sectionId) => this.applySettingsSectionView(sectionId),
      settingsActiveSectionId: this.settingsActiveSectionId,
    });
  }

  /**
   * Settings drill-down: shows either the menu list (sectionId === null) or exactly one
   * section's detail view (every other `.settings-section` display:none, back button visible).
   * Never touches DOM node identity — safe to call after any renderSettingsView() re-render to
   * restore whichever page the user was on (e.g. a language change re-renders the whole view).
   */
  private applySettingsSectionView(sectionId: string | null): void {
    applySettingsSectionViewImpl(sectionId, {
      setSettingsActiveSectionId: (id) => { this.settingsActiveSectionId = id; },
    });
  }

  /**
   * The message filters currently in effect for this device (dirty-word list +
   * grammar). Falls back to persisted intake filters when the user record is not
   * loaded, so the same rules apply everywhere. (redesign §9.3)
   */
  private messageFilters(): Pick<TalkIntakeFilters, 'blockDirtyWords' | 'requireGoodGrammar' | 'dirtyWords'> {
    return this.currentUser?.talkFilters ?? getTalkIntakeFilters();
  }

  /**
   * Send-path guard (redesign §9.1/§9.2). Runs the shared outgoing filter; on a
   * hit it fires a warning toast (with `data-content-filter-notification`) and
   * returns false so the caller leaves the composer text intact and sends nothing.
   */
  private allowOutgoingMessage(message: string): boolean {
    const result = filterOutgoingMessage(message, this.messageFilters());
    if (result.passed) return true;
    this.showContentFilterToast(result, 'send');
    return false;
  }

  /**
   * Receive-path check (redesign §9.1/§9.2). Returns true when an incoming message
   * should be hidden at render (it stays in the Gun graph). Fires one toast per
   * hidden message.
   */
  public shouldHideIncomingMessage(message: string, senderId?: string): MessageFilterResult {
    // TechSupport is exempt (docs/TODO.md K6): a strict dirty-word or grammar filter
    // must never silence the only support channel the user has.
    return filterIncomingMessage(message, this.messageFilters(), { senderId });
  }

  private showContentFilterToast(result: MessageFilterResult, direction: 'send' | 'receive'): void {
    showContentFilterToastImpl(result, direction, {
      t: (key) => this.t(key),
      showNotification: (message, type, options) => this.showNotification(message, type, options),
    });
  }

  /**
   * T1 (spec §7.4 FR-FIN-1): when a Talk becomes public (created public or switched to Broadcast
   * On) — the moment it starts going out automatically (OPEN-112) — at most once per day.
   */
  maybeShowPreSendSafetyToast(): void {
    if (!shouldShowCooldownToast(SAFETY_TOAST_T1_KEY)) return;
    this.showNotification(this.t('safetyToastPreSend'), 'warning', { safetyToast: 'pre-send' });
  }

  /** T2 (spec §7.4 FR-FIN-1): immediately after a match is found, at most once per day. */
  maybeShowMatchSafetyToast(): void {
    if (!shouldShowCooldownToast(SAFETY_TOAST_T2_KEY)) return;
    this.showNotification(this.t('safetyToastPostMatch'), 'warning', { safetyToast: 'post-match' });
  }

  /**
   * Wire the dirty-word list editor (chips + add/remove/reset). `onChange` is the
   * settings `sync()` closure — every mutation re-reads the chips and persists.
   */
  /**
   * Open the Identity & devices page (identity architecture WP1). Uses the local display model for
   * the list and the shared pairing protocol for code validation. Pairing-code
   * retention and signed-attestation publishing are delegated to the identity-link
   * service wired by the app. A one-sided attestation is shown as waiting, never as
   * a verified link.
   */
  private async openLinkedDevicesDialog(prefillLinkCode?: string): Promise<void> {
    return openLinkedDevicesDialogImpl(
      {
        t: (key) => this.t(key as any),
        getCurrentUser: () => this.currentUser ?? null,
        identityPasswordStatusReader: this.identityPasswordStatusReader,
        identityPasswordSetter: this.identityPasswordSetter,
        identityPasswordChanger: this.identityPasswordChanger,
        identityPasswordRemover: this.identityPasswordRemover,
        identityPasswordLocker: this.identityPasswordLocker,
        identityLinkCodeCreator: this.identityLinkCodeCreator,
        identityLinkRequestReader: this.identityLinkRequestReader,
        identityLinkRequestApprover: this.identityLinkRequestApprover,
        identityLinkPendingCanceler: this.identityLinkPendingCanceler,
        identityLinkRefresher: this.identityLinkRefresher,
        identityLinkCompleter: this.identityLinkCompleter,
        identityLinkUnlinker: this.identityLinkUnlinker,
        deviceHandoffCheckIncoming: this.deviceHandoffCheckIncoming,
        deviceHandoffImport: this.deviceHandoffImport,
        ...(this.deviceSyncStateFor ? { deviceSyncStateFor: this.deviceSyncStateFor } : {}),
        ...(this.deviceSyncEnable ? { deviceSyncEnable: this.deviceSyncEnable } : {}),
      },
      prefillLinkCode,
    );
  }

  /**
   * TODO §I — URL-fragment same-device linking shortcut's entry point from `app.ts`:
   * a `#link=<code>` fragment decoded and cleared at boot lands here, opening the
   * Identity & devices overlay straight to the Enter-code dialog, pre-filled.
   */
  openLinkedDevicesWithCode(code: string): void {
    void this.openLinkedDevicesDialog(code);
  }

  /**
   * Open the Erase-this-device flow (§11 / item J). Offers a handoff sync when a
   * linked personal device is recorded; otherwise a plain type-`ERASE` wipe. The
   * wipe clears all device storage and reloads to a fresh boot.
   */
  private openEraseDeviceDialog(): void {
    openEraseDeviceDialogImpl({
      t: (key) => this.t(key as any),
      identityLinkUnlinker: this.identityLinkUnlinker,
      deviceHandoffSync: this.deviceHandoffSync,
      eraseKeepingId: this.eraseKeepingId,
      takeBackPublic: this.takeBackPublic,
    });
  }
  private eraseKeepingId?: (revokeLinks: () => Promise<void>) => Promise<void>;
  private takeBackPublic?: () => Promise<void>;
  setErase(keepingId: (revokeLinks: () => Promise<void>) => Promise<void>, takeBackPublic: () => Promise<void>): void { this.eraseKeepingId = keepingId; this.takeBackPublic = takeBackPublic; }

  /** The app wires in who this device is, private key included: a backup without it would be someone else. */
  private backupIdentity: () => import('../../shared/p2p-runtime').SeaPrivateIdentityMaterial | null = () => null;
  setBackupIdentity(read: typeof this.backupIdentity): void { this.backupIdentity = read; }
  private openSaveBackupDialog(): void { showSaveBackupDialog({ t: (key) => this.t(key), identity: this.backupIdentity }); }

  /** Optional handoff-sync hook the app wires for §11.2 (encrypted archive transfer). */
  private deviceHandoffSync?: (
    toPub: string,
    progress: (category: import('../../shared/device-handoff').HandoffCategory) => void,
  ) => Promise<void>;
  setDeviceHandoffSync(fn: (
    toPub: string,
    progress: (category: import('../../shared/device-handoff').HandoffCategory) => void,
  ) => Promise<void>): void {
    this.deviceHandoffSync = fn;
  }

  /** Optional receiver-side handoff hooks the app wires for §11.2 (import + ack). */
  private deviceHandoffCheckIncoming?: () => Promise<{
    fromPub: string;
    fromName: string;
    archive: import('../../shared/device-handoff').HandoffArchive;
  } | null>;
  private deviceHandoffImport?: (
    fromPub: string,
    archive: import('../../shared/device-handoff').HandoffArchive,
  ) => Promise<void>;
  setDeviceHandoffReceive(hooks: {
    checkIncoming: () => Promise<{
      fromPub: string;
      fromName: string;
      archive: import('../../shared/device-handoff').HandoffArchive;
    } | null>;
    importArchive: (
      fromPub: string,
      archive: import('../../shared/device-handoff').HandoffArchive,
    ) => Promise<void>;
  }): void {
    this.deviceHandoffCheckIncoming = hooks.checkIncoming;
    this.deviceHandoffImport = hooks.importArchive;
  }

  /** K7-adjacent WP5 wiring: the Identity & devices page's "Enable sync" affordance per linked row. */
  private deviceSyncStateFor?: (pub: string) => 'inactive' | 'pending' | 'syncing';
  private deviceSyncEnable?: (pub: string) => Promise<void>;
  setDeviceSyncHooks(hooks: {
    stateFor: (pub: string) => 'inactive' | 'pending' | 'syncing';
    enable: (pub: string) => Promise<void>;
  }): void {
    this.deviceSyncStateFor = hooks.stateFor;
    this.deviceSyncEnable = hooks.enable;
  }

  /** Optional hooks the app wires to publish real signed attestations/revocations (§10). */
  private identityLinkCodeCreator?: (now: number) => { payload: PairingPayload; code: string };
  private identityLinkRequestReader?: () => Promise<import('./linked-devices-dialog').IncomingLinkRequestSummary | null>;
  private identityLinkRequestApprover?: (pub: string) => Promise<boolean>;
  private identityLinkPendingCanceler?: (requestId: string) => void;
  private identityLinkRefresher?: () => Promise<void>;
  private identityLinkCompleter?: (code: string) => Promise<'invalid' | 'expired' | 'reused' | 'self' | 'unavailable' | null>;
  private identityLinkUnlinker?: (pub: string) => Promise<'removed' | 'revocation-pending'>;
  /** TODO §I — resolves whether `pub` has a verified, mutual link to the viewer's own identity. */
  private identityLinkChecker?: (pub: string) => Promise<boolean>;
  private identityPasswordStatusReader?: () => Promise<{ state: 'not-set' | 'locked' }>;
  private identityPasswordSetter?: (password: string) => Promise<void>;
  private identityPasswordChanger?: (currentPassword: string, newPassword: string) => Promise<void>;
  private identityPasswordRemover?: (currentPassword: string) => Promise<void>;
  private identityPasswordLocker?: () => Promise<void>;
  setIdentityLinkHooks(hooks: {
    createLinkCode?: (now: number) => { payload: PairingPayload; code: string };
    readIncomingRequest?: () => Promise<import('./linked-devices-dialog').IncomingLinkRequestSummary | null>;
    approveIncomingRequest?: (pub: string) => Promise<boolean>;
    cancelPendingRequest?: (requestId: string) => void;
    refreshRecords?: () => Promise<void>;
    completeFromCode?: (code: string) => Promise<'invalid' | 'expired' | 'reused' | 'self' | 'unavailable' | null>;
    unlink?: (pub: string) => Promise<'removed' | 'revocation-pending'>;
    isLinked?: (pub: string) => Promise<boolean>;
  }): void {
    if (hooks.createLinkCode) this.identityLinkCodeCreator = hooks.createLinkCode;
    if (hooks.readIncomingRequest) this.identityLinkRequestReader = hooks.readIncomingRequest;
    if (hooks.approveIncomingRequest) this.identityLinkRequestApprover = hooks.approveIncomingRequest;
    if (hooks.cancelPendingRequest) this.identityLinkPendingCanceler = hooks.cancelPendingRequest;
    if (hooks.refreshRecords) this.identityLinkRefresher = hooks.refreshRecords;
    if (hooks.completeFromCode) this.identityLinkCompleter = hooks.completeFromCode;
    if (hooks.unlink) this.identityLinkUnlinker = hooks.unlink;
    if (hooks.isLinked) this.identityLinkChecker = hooks.isLinked;
  }

  /** docs/TODO.md K7 follow-on: the master's invite-code generator and a candidate's own
   * invite-code submission — both need direct return values (a code to show, an error to
   * display inline), so like `setIdentityLinkHooks` these are plain function refs, not the
   * fire-and-forget `emit` pattern the rest of the delegates panel uses. */
  setSupportDelegateInviteHooks(hooks: SupportDelegateInviteHooks): void {
    this.supportDelegateInviteHooks = hooks;
  }

  setIdentityPasswordHooks(hooks: {
    getStatus: () => Promise<{ state: 'not-set' | 'locked' }>;
    setPassword?: (password: string) => Promise<void>;
    changePassword?: (currentPassword: string, newPassword: string) => Promise<void>;
    removePassword?: (currentPassword: string) => Promise<void>;
    lockNow?: () => Promise<void>;
  }): void {
    this.identityPasswordStatusReader = hooks.getStatus;
    if (hooks.setPassword) this.identityPasswordSetter = hooks.setPassword;
    if (hooks.changePassword) this.identityPasswordChanger = hooks.changePassword;
    if (hooks.removePassword) this.identityPasswordRemover = hooks.removePassword;
    if (hooks.lockNow) this.identityPasswordLocker = hooks.lockNow;
  }

  showIdentityUnlock(
    publicIdentity: string,
    onUnlock: (password: string) => Promise<void>,
    onErase: () => Promise<void> | void,
  ): Promise<void> {
    return openIdentityUnlockDialog({
      text: (key: string, fallback?: string) => {
        const value = this.t(key as any);
        return value && value !== key ? value : (fallback ?? key);
      },
      publicIdentity,
      onUnlock,
      onErase,
    });
  }

  private bindSettingsControls(): void {
    bindSettingsControlsImpl({
      currentUser: this.currentUser,
      incomingTalkClusters: this.incomingTalkClusters,
      currentLocation: this.currentLocation,
      ownPoint: this.locationConfirmed ? this.currentLocation : undefined,
      t: (key) => this.t(key),
      showNotification: (message, type) => this.showNotification(message, type),
      emit: (event, payload) => this.emit(event, payload),
      setSettingsActiveSectionId: (sectionId) => { this.settingsActiveSectionId = sectionId; },
      applySettingsSectionView: (sectionId) => this.applySettingsSectionView(sectionId),
      clearHiddenMessageToasts: () => this.hiddenMessageToastIds.clear(),
      rerenderOpenConversation: () => this.rerenderOpenConversation(),
      formatReasonCounts: (counts) => this.formatReasonCounts(counts),
      applyShellTranslations: () => this.applyShellTranslations(),
      renderSettingsView: (user) => this.renderSettingsView(user),
      displayTalksList: () => this.displayTalksList(),
      openLinkedDevicesDialog: () => this.openLinkedDevicesDialog(),
      openEraseDeviceDialog: () => this.openEraseDeviceDialog(),
      openSaveBackupDialog: () => this.openSaveBackupDialog(),
      showActionableGuide: () => this.showActionableGuide(),
      showWalkthrough: () => this.showWalkthrough(),
      onStageNameChange: this.onStageNameChange,
      onProfileChange: this.onProfileChange,
      showEditProfileDialog: (user) => this.showEditProfileDialog(user),
      refreshStorageInspector: () => this.refreshStorageInspector(),
      refreshCredit: () => refreshOwnCredit(this.currentUser, this.apiBase, { t: this.t.bind(this), tf: this.tf.bind(this) }),
      refreshDownloadAppSection: () => this.refreshDownloadAppSection(),
    });
  }

  updateConnectivityDiagnostics(value: ConnectivityDiagnostics): void {
    const totalBytes = Object.values(value.bytesByRoute ?? {}).reduce((sum, bytes) => sum + bytes, 0);
    const status = document.getElementById('settings-connectivity-status');
    if (status) status.textContent = `Forwarded ${totalBytes} bytes · ${value.forwardedFrames} frames · ${value.droppedFrames} policy drops`;
    const diagnostics = document.getElementById('settings-connectivity-diagnostics');
    if (diagnostics) diagnostics.textContent = connectivityDiagnosticsText(value);
  }

  private async refreshStorageInspector(): Promise<void> {
    const filters = getTalkIntakeFilters();
    await renderStorageInspector({
      apiBase: this.apiBase,
      text: (key) => this.t(key),
      appState: {
        currentUserId: this.currentUserId,
        supportActive: this.hasSupportContact(),
        allowedLanguages: filters.allowedLanguages
          .map((language) => this.formatTalkLanguage(language))
          .join(', '),
        defaultTalkLanguage: this.formatTalkLanguage(
          this.getPreferredTalkLanguage(),
        ),
        roomVisitCounts: Array.from(this.chatroomVisitCounts.entries()).map(([roomId, counts]) => ({
          roomId,
          ...counts,
        })),
      },
    });
  }

  /** The current local visibility rules for Results, Statistics and reply drill-downs. */
  statisticsExcludedResponders(): ReadonlySet<string> {
    return new Set([...(this.currentUser?.blockedUserIds ?? []), ...getPrunedPeerIds()]);
  }

  refreshOpenStatistics?: () => void;

  private localStatisticsDeps(): LocalStatisticsDeps {
    return {
      apiBase: this.apiBase,
      currentUserId: this.currentUserId,
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      myTalks: () => this.getMyTalks(),
      excludedResponders: () => this.statisticsExcludedResponders(),
      readActivity: (talkIds, isOpen, show) => this.emit('needDashboardActivity', { talkIds, isOpen, show }),
    };
  }

  private displayContextualStatistics(elementId: string, prefix = ''): void {
    displayContextualStatisticsImpl(elementId, prefix, this.localStatisticsDeps());
  }

  private pickIncomingRowTalkId(cluster: any): string {
    return pickLatestTalkIdFromIncomingCluster(cluster || {});
  }

  private quickAnswerIncomingTag(talkId: string, identityKeyFallback: string | undefined, checked: boolean): void {
    const starterTalk = this.findStarterIncomingTalk(talkId, identityKeyFallback);
    if (starterTalk) return this.quickCompleteTagTalk(starterTalk, checked);
    const storedTalk = this.getMyTalks()[talkId]?.fullTalk;
    if (storedTalk && String(storedTalk?.type || '').toLowerCase() === 'tag') {
      this.quickCompleteTagTalk(storedTalk, checked);
      return;
    }
    quickAnswerIncomingTagImpl(talkId, identityKeyFallback, checked, {
      emit: (event, payload) => this.emit(event, payload),
      showNotification: (message, type) => this.showNotification(message, type),
      t: (key) => this.t(key),
      quickCompleteTagTalk: (talk, checked) => this.quickCompleteTagTalk(talk, checked),
      refreshTalksList: () => this.displayTalksList(),
    });
  }

  private quickCompleteTagTalk(talk: any, checked: boolean): void {
    if (String(talk?.type || '').toLowerCase() !== 'tag') {
      this.showTalkResponseDialog(talk, { skipAutoAnswer: true });
      return;
    }
    const question = Array.isArray(talk.questions) ? talk.questions[0] : null;
    const answers = Array.isArray(question?.answers) ? question.answers : [];
    const answer = checked
      ? answers.find((item: any) => item?.isMatch)
      : answers.find((item: any) => item?.isIgnore);
    if (!question || !answer) {
      this.showNotification(this.t('responseInvalidTag'), 'error');
      return;
    }
    const answerText = (checked ? pairTagRoles(question)?.counterpartTag : undefined)
      || answer.text || (checked ? 'Match.' : 'Ignore.');
    const completed = [{
      questionId: question.id,
      answerId: answer.id,
      answerText,
    }];
    this.saveAnswerPreference(
      talk,
      talk.id,
      question,
      answer.id,
      answerText,
      completed.map((item) => ({ questionId: item.questionId, answerText: item.answerText })),
      'auto',
    );
    // A starter interest tag has no other person: the chip's motion is the feedback (OPEN-87).
    if (!isStarterTagTalk(talk)) this.showNotification(this.t(checked ? 'responseMatch' : 'responseTagIgnored'), checked ? 'success' : 'info');
    this.completeTalk(
      talk,
      completed,
      checked ? 'match' : 'mismatch',
      checked ? { forceCopyToMyTalks: true } : undefined,
    );
    if (checked) {
      adoptLikedStarterTag(talk, { id: this.currentUserId, name: this.currentUser?.stageName || '' });
      // A liked tag is public (a starter tag at once, OPEN-112): exchange it with my list now, not
      // at the next periodic catch-up minutes later. Private copies are skipped by the exchange.
      this.emit('publishTalk', { talkId: talk.id });
    }
  }

  private quickIgnoreIncomingTalk(talkId: string, identityKeyFallback?: string): void {
    const starterTalk = this.findStarterIncomingTalk(talkId, identityKeyFallback);
    if (starterTalk) {
      const question = starterTalk.questions?.[0];
      const answers = question ? [{ questionId: question.id, answerId: 'ignore', answerText: 'ignore', mode: 'manual' }] : [];
      // A passed interest tag is passed again automatically when someone sends the same tag.
      if (question && isStarterTagTalk(starterTalk)) this.saveAnswerPreference(starterTalk, starterTalk.id, question, 'ignore', 'ignore', answers, 'suppressed');
      this.completeTalk(starterTalk, answers, 'mismatch', { withholdFromSender: true });
      return;
    }
    const storedTalk = this.getMyTalks()[talkId]?.fullTalk;
    if (storedTalk) {
      const question = storedTalk.questions?.[0];
      const answers = question ? [{ questionId: question.id, answerId: 'ignore', answerText: 'ignore', mode: 'manual' }] : [];
      if (question) {
        this.saveAnswerPreference(storedTalk, storedTalk.id, question, 'ignore', 'ignore', answers, 'suppressed');
      }
      this.completeTalk(storedTalk, answers, 'mismatch', { withholdFromSender: true });
      return;
    }
    quickIgnoreIncomingTalkImpl(talkId, identityKeyFallback, {
      showNotification: (message, type) => this.showNotification(message, type),
      t: this.t.bind(this),
      saveAnswerPreference: (talk, talkInstanceId, currentQuestion, answerId, answerText, fullSessionAnswers, mode) =>
        this.saveAnswerPreference(talk, talkInstanceId, currentQuestion, answerId, answerText, fullSessionAnswers, mode),
      completeTalk: (talk, answers, outcome, meta) => this.completeTalk(talk, answers, outcome, meta),
      emit: (event, payload) => this.emit(event, payload),
      refreshTalksList: () => this.displayTalksList(),
    });
  }

  private quickCopyIncomingTalk(talkId: string, identityKeyFallback: string | undefined, cluster?: any): void {
    cluster ||= this.allIncomingTalkClusters().find((candidate) => String(candidate?.identityKey || '') === String(identityKeyFallback || ''));
    quickCopyIncomingTalkImpl(talkId, identityKeyFallback, cluster, {
      getMyTalks: () => this.getMyTalks(),
      showNotification: (message, type) => this.showNotification(message, type),
      t: this.t.bind(this),
      saveMyTalk: (talkData) => this.saveMyTalk(talkData),
      refreshTalksList: () => this.displayTalksList(),
      emit: (event, payload) => this.emit(event, payload),
    });
  }

  private bindTalksRowGestures(): void {
    bindTalksRowGesturesImpl({
      setSuppressClickUntil: (timestamp) => { this.talksGestureSuppressClickUntil = timestamp; },
      showDetailsPopupFor: (detailsEl, originalParent) => this.showDetailsPopupFor(detailsEl, originalParent),
      actOnRow: (row, intent) => actOnTalkRowFromGesture(row, intent),
    });
  }

  private showTalkDetailAsAnswer(talkId: string, questionId?: string): void {
    this.showTalkDetail(talkId, undefined, { preferAnswerView: true, ...(questionId ? { questionId } : {}) });
  }

  private showTalkDetail(talkId: string, identityKeyFallback?: string, options?: { preferAnswerView?: boolean; questionId?: string }): void {
    const starterTalk = this.findStarterIncomingTalk(talkId, identityKeyFallback);
    if (starterTalk && !this.getMyTalks()[talkId]) {
      this.showTalkResponseDialog(starterTalk, { skipAutoAnswer: true, ...(options?.questionId ? { targetQuestionId: options.questionId } : {}) });
      return;
    }
    showTalkDetailImpl(talkId, identityKeyFallback, options, {
      emit: (event, payload) => this.emit(event, payload),
      showTalkResponseDialog: (talk, opts) => this.showTalkResponseDialog(talk, opts),
      showNotification: (message, type, opts) => this.showNotification(message, type, opts),
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      showTalkDetail: (id, fallback, opts) => this.showTalkDetail(id, fallback, opts),
    });
  }

  private findStarterIncomingTalk(talkId: string, identityKeyFallback?: string): any | null {
    return findStarterTalk(this.starterSeeds().clusters, talkId, identityKeyFallback);
  }

  public getMyConversations(): Record<string, any> {
    return getMyConversations();
  }

  public formatStageNameUpdated(): string {
    return this.t('stageNameUpdated');
  }

  public formatProfileUpdated(): string {
    return this.t('profileUpdated');
  }

  public formatBroadcastNoChatroom(): string {
    return this.t('broadcastNoChatroom');
  }

  public formatBroadcastInProgress(): string {
    return this.t('broadcastInProgress');
  }

  public formatBroadcastCancelled(): string {
    return this.t('broadcastCancelled');
  }

  public formatBroadcastSent(talkCount: number, userCount: number): string {
    const key = talkCount === 1
      ? (userCount === 1 ? 'broadcastSentOneOne' : 'broadcastSentOneMany')
      : (userCount === 1 ? 'broadcastSentManyOne' : 'broadcastSentManyMany');
    return this.tf(key, { talks: talkCount, users: userCount });
  }

  public formatBroadcastFailed(reason: string): string {
    return this.tf('broadcastFailed', { reason });
  }

  /** docs/TODO.md §U. */
  public formatBroadcastGroupSent(offered: number, selected: number, report?: TalkOfferReport): string {
    return formatGroupOfferReport((key, values) => this.tf(key, values), (key) => this.t(key), offered, selected, report);
  }

  public formatTravelEnabled(): string {
    return this.t('travelEnabled');
  }

  public formatTravelReturnedHomeRoom(): string {
    return this.t('travelReturnedHomeRoom');
  }

  public formatTravelReturnedHome(): string {
    return this.t('travelReturnedHome');
  }

  public formatTravelHomeSet(name: string): string {
    return this.tf('travelHomeSet', { name });
  }

  public formatTravelLocationHeld(): string {
    return this.t('travelLocationHeld');
  }

  public formatTravelMovedLocation(): string {
    return this.t('travelMovedLocation');
  }

  public formatLocationUpdateFailed(reason: string): string {
    return this.tf('locationUpdateFailed', { reason });
  }

  public formatChatroomCreateFailed(reason?: string): string {
    return reason ? this.tf('chatroomCreateFailedWithReason', { reason }) : this.t('chatroomCreateFailed');
  }

  public formatChatroomCreated(name: string): string {
    return this.tf('chatroomCreated', { name });
  }

  public formatTalkCreateSyncSlow(): string {
    return this.t('talksCreateSyncSlow');
  }

  public formatTalkCreated(mode: 'sent' | 'saved-only' | 'needs-room'): string {
    if (mode === 'saved-only') return this.t('talksCreatedSavedOnly');
    if (mode === 'needs-room') return this.t('talksCreatedNeedsRoom');
    return this.t('talksCreatedSent');
  }

  public formatTalkCreateFailed(reason: string): string {
    return this.tf('talksCreateFailed', { reason });
  }

  /** docs/TODO.md §V — Auto Linear Capture finalize notices. */
  public formatCaptureTalkCreated(): string {
    return this.t('captureTalkCreatedNotice');
  }

  public formatCaptureTalkAppended(): string {
    return this.t('captureTalkAppendedNotice');
  }

  public formatTalkUpdated(): string {
    return this.t('talksUpdated');
  }

  public formatTalkUpdateFailed(reason: string): string {
    return this.tf('talksUpdateFailed', { reason });
  }

  public formatTalkNotFound(): string {
    return this.t('talksNotFound');
  }

  public formatTalkCouldNotLoad(): string {
    return this.t('talksCouldNotLoad');
  }

  /** "<name> deleted their answer to your Talk", with the person's name as I know it. */
  public formatAnswerDeletedByPeer(userId: string): string {
    return this.tf('answerDeletedByPeer', { name: this.getPeerName(userId) });
  }
  public formatTalkRemovedByPeer(userId: string): string {
    return this.tf('talkRemovedByPeer', { name: this.getPeerName(userId) });
  }

  public formatTalkLoadFailed(reason: string): string {
    return this.tf('talksLoadFailed', { reason });
  }

  public formatTalkMatched(name: string, title: string): string {
    return this.tf('talksMatchNotice', { name, title });
  }

  public formatAgeVoteSubmitted(): string {
    return this.t('contactAgeVoteSubmitted');
  }

  public formatUserBlockChanged(blocked: boolean): string {
    return this.t(blocked ? 'contactBlockedNotice' : 'contactUnblockedNotice');
  }

  public formatMatchToStartConversation(): string {
    return this.t('contactMatchToChat');
  }

  public formatAnswerProcessFailed(reason: string): string {
    return this.tf('conversationAnswerFailed', { reason });
  }

  public formatNotInChatroom(): string {
    return this.t('conversationNotInChatroom');
  }

  public formatMessageSent(): string {
    return this.t('conversationMessageSent');
  }

  public formatMessageSendFailed(reason: string): string {
    return this.tf('conversationSendFailed', { reason });
  }

  /** Generic key+fallback lookup for dialogs built outside UIManager (e.g.
   * device-sync-conflict-dialog.ts) that only know a plain string key, not the UiTranslationKey
   * union — same fallback discipline as `openLinkedDevicesDialog`'s inline `text` wrapper. */
  public translateWithFallback(key: string, fallback: string): string {
    const value = this.t(key as UiTranslationKey);
    return value && value !== key ? value : fallback;
  }

  public formatDelegateGrantExpiringSoonSelf(days: number): string {
    return this.tf('supportDelegateGrantExpiringSoonSelf', { days });
  }

  public formatDelegateGrantExpiringSoonOther(label: string, days: number): string {
    return this.tf('supportDelegateGrantExpiringSoonOther', { label, days });
  }

  public formatMediaShareUploading(fileName: string): string {
    return this.tf('mediaShareUploading', { name: fileName });
  }

  public formatP2PVersionMismatchOlder(localVersion: string, remoteVersion: string): string {
    return this.tf('p2pVersionMismatchOlderReminder', { localVersion, remoteVersion });
  }

  /** Somebody I have a chat with cannot be reached until they update: said once. Not about strangers. */
  public showPeerAppTooOld(userId: string): void {
    const name = Object.values(this.getMyConversations()).find((row) => row?.otherUserId === userId)?.otherUserName;
    if (!name || this.toldTooOld.has(userId)) return;
    this.toldTooOld.add(userId);
    this.showNotification(this.tf('p2pPeerAppTooOld', { name }), 'warning', { peerId: userId, peerName: name });
  }

  public formatP2PVersionMismatchNewer(localVersion: string, remoteVersion: string): string {
    return this.tf('p2pVersionMismatchNewerReminder', { localVersion, remoteVersion });
  }

  public formatMediaShareBlockedRecipient(): string {
    return this.t('mediaShareBlockedRecipient');
  }

  public formatConversationLoadFailed(reason: string): string {
    return this.tf('conversationLoadFailed', { reason });
  }

  private formatTransportMode(mode: string): string {
    if (mode === 'direct-p2p') return this.t('transportDirectP2P');
    if (mode === 'server-relay') return this.t('transportServerRelay');
    return this.t('transportStarGun');
  }

  private formatTransportFallback(mode: string, fallbackReason: unknown): string {
    const reason = String(fallbackReason || '').trim();
    if (reason) return this.tf('transportFallbackReason', { reason });
    return this.t(mode === 'star-gun' ? 'transportNoFallbackActive' : 'transportNoFallbackReported');
  }

  private formatLastHealthyContact(lastMessageTime: unknown): string {
    const timestamp = String(lastMessageTime || '').trim();
    if (!timestamp) return this.t('transportNoHealthyContact');
    return this.tf('transportLastHealthyContact', {
      time: this.formatTalkRelativeTime(new Date(timestamp)),
    });
  }

  private conversationMedia(): ConversationMediaController {
    if (!this.conversationMediaController) {
      this.conversationMediaController = createConversationMediaController({
        getCurrentConversationId: () => this.currentConversationId,
        getCurrentThreadTalkId: () => this.currentThreadTalkId,
        getLastConversationMessages: () => this.lastConversationMessages,
        emit: (event, payload) => this.emit(event, payload),
        t: (key) => this.t(key),
        tf: (key, values) => this.tf(key, values),
        formatTalkRelativeTime: (date) => this.formatTalkRelativeTime(date),
        notify: (message) => this.showNotification(message, 'error'),
      });
    }
    return this.conversationMediaController;
  }

  private conversationDetailViewDeps(): ConversationDetailViewDeps {
    const media = this.conversationMedia();
    return {
      getMyConversations: () => this.getMyConversations(),
      closeMediaGallery: () => media.closeMediaGallery(),
      getCurrentConversationId: () => this.currentConversationId,
      setCurrentConversationId: (conversationId) => { this.currentConversationId = conversationId; },
      getCurrentThreadTalkId: () => this.currentThreadTalkId,
      setCurrentThreadTalkId: (talkId) => { this.currentThreadTalkId = talkId; },
      captureSessionsByConversationId: this.captureSessionsByConversationId,
      currentUserId: this.currentUserId,
      getCurrentUserId: () => this.currentUserId,
      getBlockedUserIds: () => this.currentUser?.blockedUserIds ?? [],
      getCurrentUserStageName: () => this.currentUser?.stageName || '',
      getPeerName: (userId, fallback) => this.getPeerName(userId, fallback),
      resolvePeerStageNameLive: (userId) => this.resolvePeerStageNameLive(userId),
      isUserOnline: (userId) => this.isUserOnline(userId) || (userId === TECHSUPPORT_ROOT_USER_ID && this.peer().isTechSupportOnline()),
      openPerson: (id, name) => this.navigateToGraphNode({ type: 'person', id, name }),
      getMyTalks: () => this.getMyTalks(),
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      showNotification: (message, type) => this.showNotification(message, type),
      formatTransportMode: (mode) => this.formatTransportMode(mode),
      formatTransportFallback: (mode, reason) => this.formatTransportFallback(mode, reason),
      formatLastHealthyContact: (time) => this.formatLastHealthyContact(time),
      updateMatchBadge: () => this.updateMatchBadge(),
      refreshOpenPeerThreadList: () => this.refreshOpenPeerThreadList(),
      allowOutgoingMessage: (message) => this.allowOutgoingMessage(message),
      confirmCapturedQuestionDialog: (captured) => this.confirmCapturedQuestionDialog(captured),
      emit: (event, payload) => this.emit(event, payload),
      bindCapturedQuestionChipDelegation: () => media.bindCapturedQuestionChipDelegation(),
      messageInCurrentThread: (message) => this.messageInCurrentThread(message),
      setLastConversationMessages: (messages) => { this.lastConversationMessages = messages; },
      parseIpfsSharePayload: parseIpfsSharePayloadImpl,
      renderIpfsAttachmentMessage: (share, isOwn, timestamp) => media.renderIpfsAttachmentMessage(share, isOwn, timestamp),
      renderCapturedQuestionMessage: (captured, isOwn, timestamp, messageId) => media.renderCapturedQuestionMessage(captured, isOwn, timestamp, messageId),
      shouldHideIncomingMessage: (message, senderId) => this.shouldHideIncomingMessage(message, senderId),
      hiddenMessageToastIds: this.hiddenMessageToastIds,
      formatTalkRelativeTime: (date) => this.formatTalkRelativeTime(date),
      showContentFilterToast: (result, direction) => this.showContentFilterToast(result, direction),
      hydrateAttachmentImages: (root) => media.hydrateAttachmentImages(root),
    };
  }

  showConversationDetail(conversationId: string, threadTalkId?: string): void {
    showConversationDetailImpl(conversationId, threadTalkId, this.conversationDetailViewDeps());
  }

  async showUserCreationDialog(): Promise<any> {
    // User creation is automatic. The welcome banner appears in Chatrooms after joining.
    // A new user has one language, the system's; more can be picked in Settings (owner 2026-12-19).
    return Promise.resolve({
      languages: [deviceUiLanguage()],
      interests: [],
    });
  }

  async showEditProfileDialog(user: User): Promise<void> {
    return openEditProfileDialog({
      user,
      text: (key) => this.t(key),
      onProfileChange: (userId, updates) => this.onProfileChange?.(userId, updates),
    });
  }

  /** Show the graph-backed activity and the reply details available on this device. */
  refreshOpenTalkResults?: () => void;

  private showSurveyStatsDialog(talkId: string): void {
    const entry = getMyTalk(talkId);
    const initialActivity = this.talkStatsMap[talkId];
    const owner = entry?.role === 'created' || entry?.role === 'copied';
    const readExchanges = () => {
      const excluded = this.statisticsExcludedResponders();
      return readExchangesForTalk(talkId).filter(({ peerId }) => !excluded.has(peerId));
    };
    const exchanges = readExchanges();
    const archived = !entry && exchanges.some((row) => row.direction !== 'received');
    const viewer = this.currentUserId;
    showSurveyStatisticsDialog({
      talkId,
      entry,
      exchanges,
      readExchanges,
      activity: initialActivity,
      readRevision: (versionId, show) => this.emit('needTalkResultRevision', { talkId, versionId, show }),
      onSeen: (stats) => { if (markRepliesReviewed(viewer, talkId, stats)) this.redrawTalksList(); },
      ...(owner || archived ? { readActivity: (isOpen, show) => {
        let generation = 0;
        const refresh = (): void => {
          if (!isOpen() || viewer !== this.currentUserId) {
            if (this.refreshOpenTalkResults === refresh) delete this.refreshOpenTalkResults;
            return;
          }
          const reading = ++generation;
          this.emit('needTalkResultActivity', {
            talkId,
            isOpen: () => isOpen() && reading === generation && viewer === this.currentUserId,
            show,
          });
        };
        this.refreshOpenTalkResults = refresh;
        refresh();
      } } : {}),
      text: (key) => this.t(key),
      formatText: (key, values) => this.tf(key, values),
      downloadCsv: (filename, csvBody) => this.downloadSurveyCsv(filename, csvBody),
      openFollowUp: (draft) => this.showTalkEditorDialog(draft),
      edit: () => this.emit('loadTalkForEdit', { talkId }),
      facts: (entry) => [this.formatTalkType(String(entry.type || 'flow')), this.t(entry.disabled ? 'talksBroadcastOff' : 'talksBroadcastOn'), this.formatTalkExpiration(entry.expiresAt), this.formatTalkLocation(entry.locationRadiusMiles)],
    });
  }

  private downloadSurveyCsv(filename: string, csvBody: string): void {
    downloadTextFile(filename, csvBody, 'text/csv;charset=utf-8;');
    this.showNotification(this.tf('surveyExported', { filename }), 'success');
  }

  displayNewMessage(message: any): void {
    const messagesContainer = document.getElementById('messages-container');
    if (messagesContainer) {
      const messageElement = document.createElement('div');
      messageElement.className = `message ${message.senderId === 'current_user' ? 'sent' : 'received'}`;
      messageElement.innerHTML = `
        <div class="message-bubble">
          ${message.text || message.message}
          <div class="message-time">${new Date().toLocaleTimeString()}</div>
        </div>
      `;
      messagesContainer.appendChild(messageElement);
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
  }

  updateConversation(_conversationId: string, result: any): void {
    console.log('Conversation updated:', result);
  }

  updateChatroomInfo(info: { id: string; name: string } | any): void {
    updateChatroomInfoImpl(info, {
      setCurrentChatroom: (id) => { this.currentChatroom = id; },
    });
  }

  updateUserInfo(user: User): void {
    const userInfo = document.getElementById('user-info');
    if (userInfo) {
      userInfo.innerHTML = `
        <div class="user-avatar">${user.stageName.charAt(0).toUpperCase()}</div>
        <div>
          <div><strong>${user.stageName}</strong></div>
          <div style="font-size: 0.8em; color:var(--text-secondary);">Online</div>
        </div>
      `;
    }
  }

  /**
   * docs/TODO.md §V — Auto Linear Capture's mandatory confirmation step. Owner, 2026-08-01:
   * "yes, make it mandatory" — a successful shorthand parse never silently diverts a send;
   * the sender always confirms first. Declining sends the typed text as an ordinary message
   * instead (the caller falls through to the normal send path on `false`).
   */
  confirmCapturedQuestionDialog(parsed: { question: string; answers: string[] }): Promise<boolean> {
    return confirmCapturedQuestionDialogView(parsed, this.t.bind(this));
  }

  /**
   * Durable bulk-send outcome for QA/E2E. Success toasts auto-hide after ~3s while delivery
   * can run much longer, so tests should assert on these attributes instead of toast text.
   */
  setBroadcastBulkAck(talksSent: number, receiversResolved: number): void {
    const el = document.getElementById('broadcast-bulk-ack');
    if (!el) return;
    el.dataset.broadcastTalksSent = String(talksSent);
    el.dataset.broadcastReceivers = String(receiversResolved);
    const prev = Number(el.dataset.broadcastBulkGen ?? '0');
    el.dataset.broadcastBulkGen = String(Number.isFinite(prev) ? prev + 1 : 1);
  }

  showBroadcastToGroupDialog(): void {
    this.broadcast().showBroadcastToGroupDialog();
  }

  updateStatusBar(
    _stageName: string,
    chatroomName: string,
    memberCount: number,
    totalMatches?: number,
  ): void {
    // Nearby and a Place share one header: "N nearby · G online", N excluding me (in a Place,
    // its occupancy minus me; the short "4 here" counts me). A count the hub made for another scope is not shown here.
    const personal = isPersonalListScope(this.currentChatroom);
    const hubCount = this.nearbyCount !== undefined
      && (this.nearbyCountScope === undefined || this.nearbyCountScope === this.currentChatroom
        || (isNearbyRoomId(this.nearbyCountScope) && isNearbyRoomId(this.currentChatroom)))
      ? this.nearbyCount
      : undefined;
    const near = hubCount ?? this.currentChatroomMembers.length;
    const nearbyText = personal
      ? nearbyHeadcountText({
          text: (key) => this.t(key),
          ...(this.nearbyOnline !== undefined ? { nearbyOnline: this.nearbyOnline } : {}),
        }, near)
      : undefined;
    updateStatusBarImpl(chatroomName, memberCount, totalMatches, {
      tf: this.tf.bind(this),
      getTotalMatches: () => this.getTotalMatches(),
      ...(nearbyText ? {
        baseText: nearbyText,
        shortText: this.tf(isNearbyRoomId(this.currentChatroom) ? 'statusNear' : 'statusHere', { count: isNearbyRoomId(this.currentChatroom) ? near : near + 1 }),
        baseTestId: 'nearby-headcount',
      } : {}),
    });
  }

  private syncStatusBarMatchCount(): void {
    syncStatusBarMatchCountImpl({
      tf: this.tf.bind(this),
      getTotalMatches: () => this.getTotalMatches(),
    });
  }

  getTotalMatches(): number {
    const statsMatches = Object.values(this.talkStatsMap).reduce((sum, s) => sum + s.matches, 0);
    const conversationMatches = countMatchConversations(this.getMyConversations());
    // Use the higher of the two: per-talk stats update immediately on responses, while
    // Gun-backed conversations can lag (bulk matches would otherwise show "1 match" forever).
    return Math.max(statsMatches, conversationMatches);
  }

  displayIncomingTalk(talk: {
    id: string;
    title: string;
    authorName: string;
    type: string;
    questionCount: number;
    timestamp: string;
    isOwnTalk: boolean;
    fullTalk: any;
    autoAnsweredByChatbot?: boolean;
    silentUpdate?: boolean;
  }): void {
    displayIncomingTalkImpl(talk, {
      showNotification: (message, type) => this.showNotification(message, type),
      tf: this.tf.bind(this),
      flashMemberForNewTalk: (authorId) => this.flashMemberForNewTalk(authorId),
      refreshTalksListIfActive: () => this.displayTalksList(),
    });
  }

  /** The open answer dialog's Talk and its chatbot lookups (`graph-chatbot.ts`). */
  private dialogChatbot: { talk: any; mine: boolean; view: ChatbotView | null } | null = null;

  /**
   * The answer dialog, opened once the chatbot's lookups for this Talk are read from the graph
   * (one core call), so each question is pre-filled without waiting.
   */
  showTalkResponseDialog(talk: any, options?: { skipAutoAnswer?: boolean; isTalkSuperseded?: boolean; senderName?: string; targetQuestionId?: string }): void {
    const mine = !!talk?.authorId && String(talk.authorId) === String(this.currentUser?.id || '');
    const opening = { talk, mine, view: null as ChatbotView | null };
    this.dialogChatbot = opening;
    // One answer dialog at a time: a previous one goes now, not when this one has its lookups.
    document.querySelectorAll('#talk-response-modal').forEach((el) => el.remove());
    // The lookups are one core read; the dialog never waits more than a moment for them (a busy
    // core leaves it without pre-filled answers rather than slow to open).
    const lookups = loadChatbotView(talk, mine);
    void Promise.race([lookups, new Promise<null>((resolve) => setTimeout(() => resolve(null), 300))]).then((view) => {
      if (this.dialogChatbot !== opening) return; // another dialog was opened meanwhile
      opening.view = view;
      this.openTalkResponseDialogNow(talk, options);
    });
  }

  private openTalkResponseDialogNow(talk: any, options?: { skipAutoAnswer?: boolean; isTalkSuperseded?: boolean; senderName?: string; targetQuestionId?: string }): void {
    const talkId = String(talk?.id || '');
    openTalkResponseDialog({
      talk,
      autoAnswerMode: getAutoAnswerPreferenceMode(),
      ...(options?.skipAutoAnswer !== undefined ? { skipAutoAnswer: options.skipAutoAnswer === true } : {}),
      ...(options?.isTalkSuperseded ? { isTalkSuperseded: true } : {}),
      ...(options?.senderName ? { senderName: shownName(String(talk?.authorId || ''), options.senderName) } : {}),
      ...(options?.targetQuestionId ? { targetQuestionId: options.targetQuestionId } : {}),
      escapeHtml: escapeHtml,
      showNotification: this.showNotification.bind(this),
      completeTalk: this.completeTalk.bind(this),
      resolveAnswerPreferenceForTalkQuestion: this.resolveAnswerPreferenceForTalkQuestion.bind(this),
      saveAnswerPreference: this.saveAnswerPreference.bind(this),
      text: this.t.bind(this),
      // TODO §Q: Talk → Me-tab Q&A reverse edge — same talkId join P's Q&A → Talk direction
      // already established. Only offered when I've actually answered this talk (viewing my own
      // answer), not while answering it live for the first time.
      ...(talkId && this.hasMeTabAnswerForTalk(talkId)
        ? { viewInMyAnswers: () => this.navigateToMyAnswerForTalk(talkId, String(talk?.title || this.t('graphMyAnswers'))) }
        : {}),
    });
  }

  /** TODO §Q: does this talk have a Me-tab Q&A entry — i.e. did I actually answer it? */
  private hasMeTabAnswerForTalk(talkId: string): boolean {
    const flatHistory = getFlatAnswerHistory();
    if (Object.values(flatHistory).some((record) => record.talkId === talkId)) return true;
    const talk = this.getMyTalks()[talkId];
    return talk?.role === 'answered' || talk?.role === 'copied';
  }

  /**
   * TODO §Q: Talk → Me-tab Q&A reverse edge. Switches to the Me tab and scrolls/highlights the
   * answer entry (or entries, for a multi-question flow/route talk) that came from this talk —
   * the reverse of P's Q&A → Talk `showTalkDetailAsAnswer` direction, same talkId join.
   */
  private navigateToMyAnswerForTalk(talkId: string, label: string): void {
    navigateToMyAnswerForTalkImpl(talkId, label);
  }

  /** Record (locally, quietly) a talk the chatbot already answered for the user — marked 🤖. */
  recordChatbotAnsweredTalk(talk: any, answers: any[], outcome: 'match' | 'mismatch', withholdFromSender = false): void {
    this.completeTalk(talk, answers, outcome, { answeredByChatbot: true, withholdFromSender });
  }

  private completeTalk(
    talk: any,
    answers: any[],
    outcome?: 'match' | 'mismatch',
    meta?: { withholdFromSender?: boolean; forceCopyToMyTalks?: boolean; answeredByChatbot?: boolean },
  ): void {
    completeTalkImpl(talk, answers, outcome, meta, {
      t: (key) => this.t(key),
      emit: (event, payload) => this.emit(event, payload),
      showNotification: (message, type) => this.showNotification(message, type),
      displayTalksList: () => this.displayTalksList(),
    });
  }

  /** The open dialog's pre-filled answer for a question, from the graph (`resolveFromView`). */
  private resolveAnswerPreferenceForTalkQuestion(
    talk: any,
    _questionIndex: number,
    _previousQAPairs: unknown,
    currentQuestion: { id: string; text?: string; answers?: any[]; answerSelectionMode?: string },
    _talkInstanceId: string,
    sessionAnswers: Array<{ questionId: string; answerId?: string; answerIds?: string[] }> = [],
  ): ReturnType<typeof resolveFromView> {
    const open = this.dialogChatbot;
    if (!open || (open.talk !== talk && String(open.talk?.id ?? '') !== String(talk?.id ?? ''))) return null;
    return resolveFromView(open.view, talk, open.mine, currentQuestion, sessionAnswers);
  }

  /**
   * An answer the user gave teaches the chatbot through the answer itself (its history record goes
   * into the graph with each answer's mode, `app-answers.ts`). Only a pass is kept apart: the
   * chatbot passes that tag again.
   */
  private saveAnswerPreference(
    talk: any,
    _talkInstanceId: string,
    _currentQuestion: unknown,
    _answerId: string,
    _answerText: string,
    _fullSessionAnswersIncludingCurrent: unknown,
    mode: 'auto' | 'manual' | 'whenever' | 'permanent' | 'suppressed' = 'auto',
  ): string {
    if (mode === 'suppressed') graphPassTag(talk, true);
    return '';
  }

  /** What the chatbot answers for this Talk by itself, from the graph. */
  async chatbotAnswersFor(talkData: any, talkId?: string): Promise<{ answers: Array<{ questionId: string; answerId: string; answerText: string; mode?: string; answerIds?: string[] }> | null; passed: boolean; answered: boolean }> {
    return graphChatbotAnswers(talkData, talkId);
  }

  showFirstRunWalkthroughIfNeeded(): void { showFirstRunIfNeeded(this.firstRunDeps()); }
  showWalkthrough(onClose: () => void = () => {}): void { showProductReferenceTour(this.firstRunDeps(), onClose); }
  showActionableGuide(): void { showActionableFirstRun(this.firstRunDeps()); }

  /**
   * The starter interest tags (OPEN-87). The first time a new identity is seen, its starter Talks
   * are asked for too: the app makes them as the user's own Talks with Broadcast Off (spec §12.4).
   */
  private starterSeeds() {
    const seeds = starterSeedsFor(this.currentUserId, this.getUiLanguage(), {
      myTalks: readMyTalks() as MyTalkMap, conversations: this.getMyConversations(), knownPeople: this.currentUser?.knownPeople || [], incoming: this.incomingTalkClusters,
      storedDataLoaded: myTalksView.hasSnapshot() && myConversationsView.hasSnapshot() && !!this.currentUser,
    });
    if (seeds.seedStarterTalks) this.emit('seedStarterTalks', { userId: this.currentUserId, ...seeds.seedStarterTalks });
    return seeds;
  }

  private allIncomingTalkClusters(): any[] {
    const actualIncoming = filterIncomingTalkClustersByContactPolicy(
      this.incomingTalkClusters,
      this.currentUser?.talkFilters ?? getTalkIntakeFilters(),
      this.currentUser?.knownPeople,
    );
    const seeds = this.starterSeeds();
    return [...seeds.clusters, ...actualIncoming.map((cluster) => placeInStarterSlot(cluster, seeds.slots))];
  }

  private firstRunDeps() {
    return {
      t: (key: UiTranslationKey) => this.t(key),
      openStarterTalks: () => document.querySelector<HTMLElement>('.nav-btn[data-view="talks"]')?.click(),
    };
  }

  /** The chatbot forgets what it may answer for me; the answers on Me stay. */
  private askEverythingAgain(): void {
    if (!confirm(this.t('meAskAgainAllConfirm'))) return;
    void forgetRememberedAnswers().then((done) => {
      this.showNotification(this.t(done ? 'meAskAgainAllDone' : 'meAnswerModeFailed'), done ? 'success' : 'error');
      this.displayAnswersList();
    });
  }

  private saveMyTalk(talkData: MyTalkEntry): void {
    saveMyTalkImpl(talkData, { displayTalksList: () => this.displayTalksList() });
  }

  getPendingBroadcastTalkIds(): string[] {
    return this.broadcast().getPendingBroadcastTalkIds();
  }

  getBroadcastableTalkIds(): string[] {
    return getBroadcastableTalkIdsImpl();
  }

  getBroadcastTalkPayload(talkId: string): any | null {
    return getBroadcastTalkPayloadImpl(talkId);
  }

  saveCreatedTalk(
    talk: { id: string; title: string; type: string; questions: any[]; language?: string; expiresAt?: number | null; locationRadiusMiles?: number | null },
    options: { selfAnswers: { questionId: string; answerId: string }[]; isPublic?: boolean },
  ): void {
    this.revealCreatedTalk(talk.type);
    saveCreatedTalkImpl(talk, options, {
      currentUserId: this.currentUser?.id,
      saveFlatAnswerHistoryRecord: (talkId, talkArg, completedAnswers, outcome, senders) =>
        saveFlatAnswerHistoryRecord(talkId, talkArg, completedAnswers, outcome, senders),
      refreshTalksListIfActive: () => this.displayTalksList(),
      refreshAnswersListIfActive: () => this.displayAnswersList(),
    });
  }

  private revealCreatedTalk(type: string): void {
    this.talksShowOutgoing = true;
    this.talksEnabledTypes.add(String(type || 'flow').toLowerCase());
    this.talksQuery = '';
    this.talksDateFrom = '';
    this.talksDateTo = '';
    this.persistTalksTabState();
  }

  getChatbotTemplate(talkId: string): { answers: any[]; talkData: any } | null {
    return loadChatbotTemplate(talkId);
  }

  /**
   * My Pair-tag side when I last answered a question with this text (`graph.questionMemory`) — the
   * match veto for a manual answer (`checkIfMatch`'s `responderSelfTag`).
   */
  async getMySelfTagForQuestionText(questionText: string, language?: string): Promise<string | undefined> {
    return (await graphQuestionMemory(questionText, language)).selfTag;
  }

  /**
   * docs/TODO.md §JJ residual gap: the most recent of MY OWN Talks I answered a question with this
   * text on, if any — which of my listings a match I formed as a responder came through.
   */
  async getMySourceTalkIdForQuestionText(questionText: string, language?: string): Promise<string | undefined> {
    return (await graphQuestionMemory(questionText, language)).sourceTalkId;
  }

  saveChatbotTemplate(talkId: string, data: { answers: any[]; talkData: any }): void {
    storeChatbotTemplate(talkId, data);
  }

  getChatbotEnabled(): boolean {
    return getChatbotEnabled();
  }

  setChatbotEnabled(enabled: boolean): void {
    setChatbotEnabled(enabled);
  }

  /**
   * Sets whether a talk is disabled for broadcast.
   * When disabled (checkbox checked), the talk is excluded from getBroadcastableTalkIds()
   * and will not be sent to anyone when broadcasting.
   */
  setTalkDisabled(talkId: string, disabled: boolean): void {
    if (!disabled) this.maybeShowPreSendSafetyToast();
    setTalkDisabledImpl(talkId, disabled, {
      emit: (event, payload) => this.emit(event, payload),
      t: this.t.bind(this),
      displayTalksList: () => this.displayTalksList(),
    });
  }

  /**
   * docs/TODO.md §V — after a content edit mints a new talk (`supersedesTalkId` points at
   * `predecessorTalkId`), retire the predecessor per the user's preference: deleted by
   * default, or kept-but-disabled for advanced users who opted in via Settings. Reuses the
   * existing delete/disable machinery verbatim rather than a parallel implementation —
   * `deleteMyTalk` already handles `answeredByContent` cleanup and the withdrawal-ledger
   * emit; `setTalkDisabled` already handles the hard-retraction tombstone flood.
   */
  applyTalkRevisionPolicy(predecessorTalkId: string): void {
    if (getKeepOldTalkOnEdit()) {
      this.setTalkDisabled(predecessorTalkId, true);
    } else {
      this.deleteMyTalk(predecessorTalkId);
    }
  }

  private deleteMyTalk(talkId: string): void {
    deleteMyTalkImpl(talkId, {
      displayTalksList: () => this.displayTalksList(),
      displayAnswersList: () => this.displayAnswersList(),
      showNotification: (message, type) => this.showNotification(message, type),
      t: (key) => this.t(key),
      emit: (event, payload) => this.emit(event, payload),
    });
  }
  /** "Delete my answer" (Me tab 🗑): asks first; the authors are told through the device graph. */
  private deleteMyAnswers(talkIds: string[]): void {
    if (!talkIds.length || !confirm(this.tf('meDeleteAnswerConfirm', { count: talkIds.length }))) return;
    deleteMyAnswersImpl(talkIds, {
      displayTalksList: () => this.displayTalksList(),
      displayAnswersList: () => this.displayAnswersList(),
      showNotification: (message, type) => this.showNotification(message, type),
      t: (key) => this.t(key),
    });
  }
  private restoreIgnoredTalk(talkId: string): void {
    restoreIgnoredTalkImpl(talkId, {
      displayTalksList: () => this.displayTalksList(),
      displayAnswersList: () => this.displayAnswersList(),
      showNotification: (message, type) => this.showNotification(message, type),
      t: (key) => this.t(key),
    });
  }

  setNotificationsSuppressedForE2e(suppressed: boolean): void {
    this.notificationsSuppressedForE2e = suppressed;
    if (suppressed) {
      document.querySelectorAll('.notification').forEach((el) => el.remove());
    }
  }

  showNotification(
    message: string,
    type: 'success' | 'error' | 'info' | 'warning' = 'info',
    options?: NotificationOptions,
  ): void {
    renderNotificationToast(message, type, options, {
      isSuppressedForE2e: () => this.notificationsSuppressedForE2e,
      t: this.t.bind(this),
      openConversation: (conversationId) => this.showConversationDetail(conversationId),
      navigateToPerson: (person) => this.navigateToGraphNode(person),
    });
  }

  showSystemAnnouncement(announcement: { id: string; text: string }): void {
    renderSystemAnnouncement(announcement);
  }

  /** Best-effort OS sniff for the app-download banner; unmatched UAs fall through to null (no dead link). */
  async renderAppDownloadBanner(): Promise<void> {
    await renderAppDownloadBannerImpl({
      apiBase: this.apiBase,
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      openDownloadAppSettingsSection: () => {
        this.applySettingsSectionView((this.settingsActiveSectionId = 'settings-section-download-app'));
      },
    });
  }

  /** docs/TODO.md OPEN-33: Android-only sideload-update reminder — see app-update-reminder-view.ts. */
  async renderAppUpdateReminderBanner(): Promise<void> {
    await renderAppUpdateReminderBannerImpl({
      apiBase: this.apiBase,
      saveBackup: () => this.openSaveBackupDialog(),
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
    });
  }

  private appDownloadTextDeps(): AppDownloadTextDeps {
    return { text: this.t.bind(this), tf: this.tf.bind(this), escapeHtml };
  }

  /** Populates Settings > "Download the app" from the banner's own manifest. */
  private async refreshDownloadAppSection(): Promise<void> {
    const body = document.getElementById('settings-download-app-body');
    if (!body) return;
    body.innerHTML = renderDownloadAppSectionBody(this.appDownloadTextDeps(), await fetchDownloadManifest(this.apiBase));
  }

  private dismissMatchNotifications(): void {
    document.querySelectorAll('.notification[data-match-notification="true"]').forEach((el) => {
      if (document.body.contains(el)) document.body.removeChild(el);
    });
  }

  showTalkCompletion(_conversationId: string, outcome: string): void {
    const localizedOutcome = outcome === 'match'
      ? this.t('peerMatch')
      : outcome === 'mismatch'
        ? this.t('peerMismatch')
        : outcome;
    this.showNotification(this.tf('talksCompletedOutcome', { outcome: localizedOutcome }), 'success');
  }

  showLinearCaptureInterface(_conversationId: string, _capture: any): void {
    this.showNotification(this.t('talksAutoCaptured'), 'info');
  }

  refreshTalksList(): void {
    // Placeholder for refreshing talks list
  }

  displayChatroomMessage(message: {
    id: string;
    text: string;
    senderName: string;
    timestamp: string;
    isOwnMessage: boolean;
  }): void {
    renderChatroomMessage(message);
  }

  showTalkEditorDialog(existingTalk?: any): void {
    this.talkEditor().showTalkEditorDialog(existingTalk);
  }

  // Public compatibility accessors: route-editor characterization and browser helpers observe
  // this historical state surface dynamically while the controller owns the actual session.
  public get routeEditorQuestions(): any[] { return this.talkEditor().getRouteEditorQuestions(); }
  public set routeEditorQuestions(questions: any[]) { this.talkEditor().setRouteEditorQuestions(questions); }
  public renderRouteEditor(): void { this.talkEditor().renderRouteEditor(); }
  public buildRouteSelfAnswers(matchThreshold?: number): { questionId: string; answerId: string }[] {
    return this.talkEditor().buildRouteSelfAnswers(matchThreshold);
  }
  public collectRouteEditorQuestions(): ReturnType<TalkEditorController['collectRouteEditorQuestions']> {
    return this.talkEditor().collectRouteEditorQuestions();
  }

  /**
   * Set member count for a specific chatroom (can be called for any chatroom)
   */
  setChatroomMemberCount(chatroomId: string, count: number): void {
    // Headcount callbacks fire on every member heartbeat (about once a second) with the same
    // number; re-rendering the room list and its map each time kept an idle phone busy.
    if (this.chatroomMemberCounts.get(chatroomId) === count) return;
    console.log(`📊 Setting member count for ${chatroomId}: ${count} members`);
    this.chatroomMemberCounts.set(chatroomId, count);

    // Refresh chatroom list to show updated counts (without changing view)
    // Only refresh if the DOM element exists (i.e., after initialization)
    const chatroomList = document.getElementById('chatroom-list');
    if (chatroomList) {
      this.renderChatroomList();
    }
  }

  setChatroomVisitCounts(chatroomId: string, counts: { visitCount: number; uniqueVisitorCount: number }): void {
    this.chatroomVisitCounts.set(chatroomId, counts);
    const chatroomList = document.getElementById('chatroom-list');
    if (chatroomList) this.renderChatroomList();
    const status = document.getElementById('current-chatroom-status');
    if (status && this.currentChatroom === chatroomId) {
      const members = this.chatroomMemberCounts.get(chatroomId) || 0;
      status.textContent = this.tf('chatroomMetrics', {
        members: this.tf(members === 1 ? 'chatroomMemberOne' : 'chatroomMembers', { count: members }),
        visits: this.tf(counts.visitCount === 1 ? 'chatroomVisitOne' : 'chatroomVisits', { count: counts.visitCount }),
        unique: this.tf(counts.uniqueVisitorCount === 1 ? 'chatroomUniqueOne' : 'chatroomUniqueVisitors', { count: counts.uniqueVisitorCount }),
      });
    }
  }

  updateChatroomMembers(
    members: Array<{ userId: string; stageName: string }>,
    currentUserId: string,
  ): void {
    this.chatroomShell().updateChatroomMembers(members, currentUserId);
  }

  updateSupportInboxEntries(entries: SupportInboxEntry[]): void {
    this.supportSettings().updateInbox(entries);
  }

  updateTechSupportDelegates(grants: TechSupportDelegateGrant[]): void {
    this.supportSettings().updateDelegates(grants);
  }

  updateTechSupportRecoveryAnchor(record: RecoveryAnchorRecord | null): void {
    this.supportSettings().updateRecoveryAnchor(record);
  }

  updateTechSupportDelegateRequests(requests: TechSupportDelegateRequest[]): void {
    this.supportSettings().updateDelegateRequests(requests);
  }

  setIncomingTargetedDelegateInvite(invite: { expiresAt: number } | null, opts: { notify?: boolean } = {}): void {
    this.supportSettings().setIncomingTargetedInvite(invite, opts);
  }

  updateDelegateActivity(entries: SupportFaqEntry[]): void {
    this.supportSettings().updateDelegateActivity(entries);
  }

  /** Whether my own grant lets me invite helpers: the window for it appears under Settings → Support. */
  setTechSupportDelegateMayInvite(mayInvite: boolean): void {
    this.supportSettings().setMayInvite(mayInvite);
  }

  setTechSupportDelegateEligibility(eligible: boolean, label: string, optedIn: boolean): void {
    this.supportSettings().setDelegateEligibility(eligible, label, optedIn);
  }

  setMemberMatched(userId: string): void {
    markChatroomMemberMatched(userId, this.matchedUserIds, this.t('chatroomMatched'));
    this.refreshMapMatches();
  }

  flashMemberForNewTalk(authorId: string): void {
    flashChatroomMemberForNewTalk(authorId);
    this.animateMapBroadcast('incoming', authorId);
  }

  /**
   * Communication in progress (OPEN-112): with no Broadcast button, this is how sending and
   * receiving stay visible. Outgoing — my Talks or answer reached these people: a ring from me on
   * the map and their rows light up. Incoming — something arrived from this person.
   */
  showExchangeActivity(direction: 'outgoing' | 'incoming', peerIds: readonly string[]): void {
    const people = peerIds.filter(Boolean);
    if (people.length === 0) return;
    if (direction === 'outgoing') {
      flashChatroomMembersSentTo(people);
      this.animateMapBroadcast('outgoing', this.currentUserId, undefined, people);
      return;
    }
    for (const peerId of people) this.flashMemberForNewTalk(peerId);
  }

  /**
   * Rule N2a (redesign §5/§7): clicking a user anywhere pushes two levels in one
   * action — the shared ⟨User⟩ layout, then the default DM ⟨Conv⟩ on top. Back then
   * pops normally: Conversation → User layout → opener.
   */
  public openUserConversationFirst(userId: string, stageName: string): void {
    this.peer().openUserConversationFirst(userId, stageName);
  }

  // Kept as a compatibility shim: focused E2E helpers invoke this private method dynamically.
  public openPeerDetailForUser(userId: string, stageName: string): void {
    this.peer().openPeerDetailForUser(userId, stageName);
  }

  private getKnownPerson(userId: string): KnownPerson | undefined { return this.peer().getKnownPerson(userId); }
  private hasSupportContact(): boolean { return this.peer().hasSupportContact(); }

  public setTechSupportOnlineStatus(online: boolean): void {
    this.peer().setTechSupportOnlineStatus(online);
  }

  public isSupportNotificationsMuted(): boolean {
    return this.peer().isSupportNotificationsMuted();
  }

  // Kept as a compatibility shim: browser reputation helpers invoke it dynamically.
  public saveKnownPerson(
    userId: string,
    details: {
      labels: KnownPerson['labels'];
      nickname?: string;
      customLabel?: string;
      rating?: number;
      notes?: string;
    },
  ): Promise<void> {
    return this.peer().saveKnownPerson(userId, details);
  }

  private getPeerName(userId: string, fallbackName?: string): string {
    return this.peer().getPeerName(userId, fallbackName);
  }

  private resolvePeerStageNameLive(userId: string): Promise<string | null> {
    return this.peer().resolvePeerStageNameLive(userId);
  }

  private rememberPeerName(userId: string, stageName: string): void {
    this.peer().rememberPeerName(userId, stageName);
  }

  updateMatchBadge(): void {
    renderMatchBadge(this.getMyConversations());
  }

  /** True when a message belongs to the currently open thread scope (DM vs per-talk). */
  private messageInCurrentThread(msg: { talkId?: string }): boolean {
    const msgTalkId = String(msg?.talkId || '');
    if (this.currentThreadTalkId) return msgTalkId === this.currentThreadTalkId;
    // DM scope: legacy messages (no talkId) and explicit direct messages.
    return !msgTalkId || msgTalkId === 'direct';
  }

  /** Re-render the thread rows of an open ⟨User⟩ layout (unread badges, snippets). */
  private refreshOpenPeerThreadList(): void {
    const overlay = document.getElementById('peer-detail-overlay');
    if (!overlay || overlay.style.display === 'none') return;
    refreshPeerThreadList();
  }

  /**
   * Re-render the open conversation from the last synced messages (filter toggle, §9). Also
   * called externally after the local TechSupport FAQ-bundle cache refreshes (docs/TODO.md K7):
   * `filterVerifiedSupportMessages` fails closed against that cache, so a delegate's answer
   * whose signature arrives before its bundle finishes syncing renders as if hidden until
   * something re-renders — no new conversation message follows the bundle catching up.
   */
  rerenderOpenConversation(): void {
    if (!this.currentConversationId) return;
    this.displayConversationMessages(this.currentConversationId, this.lastConversationMessages);
  }

  /** app.ts wires this so decrypted attachment bytes become a viewable blob URL. */
  setSharedAttachmentResolver(fn: (cid: string, mimeType: string) => Promise<string | null>): void {
    this.conversationMedia().setSharedAttachmentResolver(fn);
  }

  /** app.ts calls this once a shared attachment's bytes finish downloading, so the image appears. */
  refreshOpenConversationForAttachment(): void {
    this.rerenderOpenConversation();
  }

  async displayConversationMessages(conversationId: string, messages: any[]): Promise<void> {
    return displayConversationMessagesImpl(conversationId, messages, this.conversationDetailViewDeps());
  }

  updateConversationTransportMode(
    conversationId: string,
    transportMode: string,
    transportFallbackReason?: string | null,
  ): void {
    updateConversationTransportModeImpl(conversationId, transportMode, transportFallbackReason, {
      getMyConversations: () => this.getMyConversations(),
      getCurrentConversationId: () => this.currentConversationId,
      t: this.t.bind(this),
      formatTransportMode: (mode) => this.formatTransportMode(mode),
      formatTransportFallback: (mode, reason) => this.formatTransportFallback(mode, reason),
    });
  }

  private conversationListUpdatesDeps(): ConversationListUpdatesDeps {
    return {
      getMyConversations: () => this.getMyConversations(),
      getPeerName: (userId, fallback) => this.getPeerName(userId, fallback),
      getPeerStageName: (userId, fallback) => this.peer().getPeerStageName(userId, fallback),
      updateMatchBadge: () => this.updateMatchBadge(),
      syncStatusBarMatchCount: () => this.syncStatusBarMatchCount(),
      emit: (event, payload) => this.emit(event, payload),
      getTotalMatches: () => this.getTotalMatches(),
      t: (key) => this.t(key),
      tf: (key, values) => this.tf(key, values),
      isSupportNotificationsMuted: () => this.isSupportNotificationsMuted(),
      showNotification: (message, type, options) => this.showNotification(message, type, options),
      displayContactsList: () => void this.displayContactsList(),
      getCurrentConversationId: () => this.currentConversationId,
      getCurrentThreadTalkId: () => this.currentThreadTalkId,
      refreshOpenPeerThreadList: () => this.refreshOpenPeerThreadList(),
      lastNotifiedMessageIdByConversation: this.lastNotifiedMessageIdByConversation,
    };
  }

  addNewConversation(conversationData: {
    conversationId: string;
    otherUserId: string;
    otherUserName: string;
    talkId?: string;
    relatedTalkIds?: string[];
    relatedTalkIdsJson?: string;
    respondedByBot?: boolean;
    supportChannel?: boolean;
    transportMode?: string;
    transportFallbackReason?: string | null;
    /** Step 9: ISO timestamp of when the responder changed their mind to produce this match. */
    changeOfMindAt?: string;
    /** Spec §30.2: whether this conversation's talk declares a selfTag/preferenceSet pair —
     *  gates the "Confirm Deal" UI in showConversationDetail. */
    dealEligible?: boolean;
    /** Route `matchThreshold` scoring result (spec §30.2) — sorted/displayed by
     *  `renderCreatorReplies`'s "Matched items" list. */
    matchScore?: number;
    matchTotal?: number;
  }): void {
    const wasDealEligible = this.getMyConversations()[conversationData.conversationId]?.dealEligible === true;
    addNewConversationImpl(conversationData, this.conversationListUpdatesDeps());
    // The other side's metadata can say "deal" after this thread was opened (it arrives over
    // the direct channel): show Confirm Deal now, not only after reopening (05-taxi, 2026-11-17).
    const isDealEligible = this.getMyConversations()[conversationData.conversationId]?.dealEligible === true;
    const open = document.getElementById('conversation-detail-overlay')?.style.display === 'flex';
    if (!wasDealEligible && isDealEligible && open && this.currentConversationId === conversationData.conversationId) {
      this.showConversationDetail(conversationData.conversationId, this.currentThreadTalkId);
    }
  }

  /**
   * Step 10: Mark a conversation as withdrawn (hard retraction by author).
   * Finds the conversation by otherUserId+talkId (or talkId alone as fallback),
   * sets status:'withdrawn' and records retractedAt.
   *
   * If authorId is provided, the search is narrowed to conversations where
   * the other participant is the retracting author (responder-side call).
   */
  markConversationWithdrawn(
    otherUserId: string,
    talkId: string,
    retractedAt: number,
    reason?: 'talk-removed' | 'answer-deleted',
  ): void {
    markConversationWithdrawnImpl(otherUserId, talkId, retractedAt, this.conversationRecordUpdateDeps(), reason);
  }

  /**
   * Step 9: Mark a conversation as ended (match→ignore change-of-mind).
   * Finds the conversation by otherUserId+talkId, sets status:'ignored' and
   * records the changedAt timestamp.
   */
  markConversationEnded(otherUserId: string, talkId: string, changedAt: string): void {
    markConversationEndedImpl(otherUserId, talkId, changedAt, this.conversationRecordUpdateDeps());
  }

  private conversationRecordUpdateDeps(): ConversationRecordUpdateDeps {
    return {
      getMyConversations: () => this.getMyConversations(),
      updateMatchBadge: () => this.updateMatchBadge(),
      syncStatusBarMatchCount: () => this.syncStatusBarMatchCount(),
    };
  }

  /** Optimistic local update after a `confirmDeal` write — refreshes the deal bar without
   *  waiting on a Gun round-trip. Re-renders the open thread only on a real change (closes the gallery). */
  applyDealConfirmedBy(conversationId: string, dealConfirmedBy: string[]): string[] {
    const conversations = this.getMyConversations();
    const c = conversations[conversationId];
    if (!c) return dealConfirmedBy;
    let existing: string[] = [];
    try {
      const parsed = JSON.parse(c.dealConfirmedByJson || '[]');
      if (Array.isArray(parsed)) existing = parsed.filter((id): id is string => typeof id === 'string');
    } catch {
      /* malformed local cache cannot block a valid synced confirmation */
    }
    // Confirmations are irreversible. A delayed metadata snapshot must not erase either
    // participant's click while their direct control updates are still converging.
    const merged = [...new Set([...existing, ...dealConfirmedBy])];
    if ((c.dealConfirmedByJson ?? '[]') === JSON.stringify(merged)) return merged;
    c.dealConfirmedByJson = JSON.stringify(merged);
    setMyConversations(conversations);
    if (this.currentConversationId === conversationId) {
      this.showConversationDetail(conversationId, this.currentThreadTalkId);
    }
    return merged;
  }

  /**
   * Deal confirmation (spec §30.2): once a Deal locks on one conversation for a given
   * talkId, any OTHER locally-open conversation for that same talkId (other compatible
   * candidates I'd also matched with) is marked ended on THIS device. Cross-device
   * notification to those other candidates' own devices isn't wired yet — a real gap, not
   * silently swept — see docs/TODO.md.
   */
  markOtherDealConversationsEnded(talkId: string, keepOtherUserId: string, changedAt: string): void {
    markOtherDealConversationsEndedImpl(talkId, keepOtherUserId, changedAt, this.conversationRecordUpdateDeps());
  }
  /**
   * Cross-talkId case of the same gap: two DIFFERENT authors' talks (e.g. two drivers) both
   * matched my own request. app.ts's `maybeFinalizeConfirmedDeal` identifies which of my other
   * open conversations share the same content-hash "need" and passes their ids here directly.
   */
  markConversationsSupersededByIds(conversationIds: string[], changedAt: string): void {
    markConversationsSupersededByIdsImpl(conversationIds, changedAt, this.conversationRecordUpdateDeps());
  }
  updateConversationMessage(conversationId: string, message: string, timestamp: string): void {
    updateConversationMessageImpl(conversationId, message, timestamp, this.conversationListUpdatesDeps());
  }

  public syncConversationMessageSummary(conversationId: string, messages: any[], currentUserId: string): void {
    syncConversationMessageSummaryImpl(conversationId, messages, currentUserId, this.conversationListUpdatesDeps());
  }

  public setConversationOnlineStatus(otherUserIds: Set<string>): void {
    if (otherUserIds.size === this.onlineUserIds.size && [...otherUserIds].every((id) => this.onlineUserIds.has(id))) return;
    setConversationOnlineStatusImpl(otherUserIds, {
      getMyConversations: () => this.getMyConversations(),
      setOnlineUserIds: (ids) => { this.onlineUserIds = new Set(ids); },
      refreshContactsListIfActive: () => {
        // Only the online filter changes list membership. Otherwise patch the visible dots.
        if (document.querySelector<HTMLSelectElement>('#contacts-filter-presence')?.value === 'online') {
          this.displayContactsList();
        }
      },
      patchPresenceIndicators: () => this.patchPresenceIndicators(),
    });
  }

  private onlineUserIds = new Set<string>();

  private isUserOnline(userId: string): boolean {
    return this.onlineUserIds.has(userId);
  }

  private patchPresenceIndicators(): void {
    const indicators = document.querySelectorAll<HTMLElement>('.presence-indicator[data-user-id]');
    for (const el of Array.from(indicators)) {
      const online = this.onlineUserIds.has(el.dataset.userId || '');
      el.classList.toggle('online', online);
      el.classList.toggle('away', !online);
      el.setAttribute('aria-label', this.t(online ? 'presenceOnline' : 'presenceAway'));
    }
    syncChatPresence(this.conversationDetailViewDeps().isUserOnline, (key) => this.t(key));
  }
}
