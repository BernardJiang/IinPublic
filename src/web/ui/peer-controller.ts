import type { KnownPerson, User } from '../../shared/types';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import {
  openRelationshipDialog,
  saveKnownPerson as saveKnownPersonImpl,
  setBlocked as setBlockedImpl,
  type ContactsViewDeps,
} from './contacts-view';
import type { BlockNotifyResult } from './block-notify-modal';
import { getPeerNameCache, rememberPeerName } from './peer-name-cache';
import { personHeadElement } from './person-head';
import { configurePersonNames, nicknameOf, shownName } from './person-names';
import { formatRelationshipLabel } from './person-row-data';
import { registerTalkForPeer } from './talk-peer-registration';
import { openPeerDetailView, shownPeerDetailId } from './user-detail-view';
import type { UiTranslationKey } from './ui-translations';
import { configureTagGraphView, renderPeerPlacesInto, renderPeerTagsInto } from './tag-graph-view';
import { readLocalTalkExchanges } from '../services/local-peer-derivation';
import { exchangesRevision } from '../services/exchange-view';
import { myTalksRevision, readMyTalks } from './my-talks-storage';
import { settingsStorage } from '../services/core-storage';

export interface PeerControllerDeps {
  getCurrentUser: () => User | undefined;
  getCurrentUserId: () => string;
  getApiBase: () => string;
  getCurrentChatroomMembers: () => Array<{ userId: string; stageName: string }>;
  getIncomingTalkClusters: () => any[];
  getMyConversations: () => Record<string, any>;
  /** The same map without a copy, for lookups that only read it (a name per Talks row). */
  readMyConversations?: () => Readonly<Record<string, any>>;
  getMyTalks: () => Record<string, any>;
  getContactsViewDeps: () => ContactsViewDeps;
  getPublicProfileFoundationReader: () => ((userId: string) => Promise<any>) | undefined;
  getHandshakeDiagnosticsReader: () =>
    | ((conversationId: string, localUserId: string) => import('../../shared/p2p-handshake').HandshakeDiagnostics | null)
    | undefined;
  getIdentityLinkChecker: () => ((pub: string) => Promise<boolean>) | undefined;
  showConversationDetail: (conversationId: string, talkId?: string) => void;
  showCreatorRepliesForTalk: (talkId: string, title: string) => void;
  displayContactsList: () => void;
  showNotification: (message: string, type: 'info') => void;
  emit: (event: string, payload: unknown) => void;
  t: (key: UiTranslationKey) => string;
  formatTalkRelativeTime: (date: Date) => string;
  formatTalkType: (type: string) => string;
  formatTalkLanguage: (language: string) => string;
}

export interface PeerController {
  getKnownPeople(): KnownPerson[];
  getKnownPerson(userId: string): KnownPerson | undefined;
  isBlockedByMe(userId: string): boolean;
  hasSupportContact(): boolean;
  isTechSupportOnline(): boolean;
  setTechSupportOnlineStatus(online: boolean): void;
  isSupportNotificationsMuted(): boolean;
  setSupportNotificationsMuted(muted: boolean): Promise<void>;
  saveKnownPerson(
    userId: string,
    details: {
      labels: KnownPerson['labels'];
      nickname?: string;
      customLabel?: string;
      rating?: number;
      notes?: string;
    },
  ): Promise<void>;
  submitPeerReview(userId: string, rating: number): Promise<void>;
  vouchAgeVerified(userId: string): Promise<void>;
  setBlocked(userId: string, blocked: boolean, notify?: BlockNotifyResult): Promise<void>;
  /** The name to show: my nickname for them, else their stage name. */
  getPeerName(userId: string, fallbackName?: string): string;
  /** Their own name, for records and for anything sent to others; never my nickname. */
  getPeerStageName(userId: string, fallbackName?: string): string;
  rememberPeerName(userId: string, stageName: string): void;
  resolvePeerStageNameLive(userId: string): Promise<string | null>;
  isLinkedIdentityLive(peerId: string): Promise<boolean>;
  openPeerDetailForUser(userId: string, stageName: string): void;
  openDirectConversationWithPeer(peerId: string, peerName: string, talkId?: string): Promise<void>;
  openUserConversationFirst(userId: string, stageName: string): void;
}

export function createPeerController(deps: PeerControllerDeps): PeerController {
  let techSupportOnline = false;
  let controller: PeerController;

  const patchTechSupportPresenceIndicators = () => {
    document.querySelectorAll<HTMLElement>('.techsupport-presence-indicator').forEach((element) => {
      element.classList.toggle('online', techSupportOnline);
      element.classList.toggle('away', !techSupportOnline);
      element.setAttribute('data-techsupport-online', String(techSupportOnline));
      element.setAttribute(
        'aria-label',
        deps.t(techSupportOnline ? 'contactsSupportOnline' : 'contactsSupportAway'),
      );
    });
  };

  const renderPeerContextSection = (
    container: HTMLElement,
    peerId: string,
    peerName: string,
  ) => {
    const contactDeps = deps.getContactsViewDeps();
    const support = peerId === TECHSUPPORT_ROOT_USER_ID;
    const opens = deps.t(support ? 'contactSupportControls' : 'contactRelationshipCredit');
    const known = controller.getKnownPerson(peerId);
    container.replaceChildren(personHeadElement({
      name: shownName(peerId, peerName), known, opens, text: deps.t,
      relation: support ? opens : formatRelationshipLabel(known, contactDeps),
      blockedByMe: controller.isBlockedByMe(peerId),
    }, () => { void openRelationshipDialog(contactDeps, peerId, peerName); }));
  };

  const renderPeerTagsSection = (container: HTMLElement, peerId: string, peerName: string): void => {
    renderPeerTagsInto(container, peerId, shownName(peerId, peerName));
    renderPeerPlacesInto(container, peerId);
  };

  const openingPeers = new Set<string>();
  const openDirectConversationWithPeer = async (
    peerId: string,
    peerName: string,
    talkId?: string,
  ) => {
    // The channel can take a while (the phone route): open the chat only if the screen is still the
    // one it was asked from, not over wherever the user has gone since.
    const screen = (): string => [
      (document.querySelector('.nav-btn.active') as HTMLElement | null)?.dataset.view ?? '',
      shownPeerDetailId() ?? '',
    ].join('|');
    const askedFrom = screen();
    // One open per person at a time; a slow open says so instead of looking like a dead tap
    // (gui-responsiveness-audit.md F2).
    if (openingPeers.has(peerId)) return;
    openingPeers.add(peerId);
    // Safety release: an open that never settles must not leave this person's taps dead.
    const release = setTimeout(() => openingPeers.delete(peerId), 15_000);
    const slowNotice = setTimeout(() => deps.showNotification(deps.t('peerOpeningConversation'), 'info'), 400);
    try {
      const conversationId = await new Promise<string>((resolve, reject) => {
        deps.emit('openDirectConversation', { peerId, peerName: controller.getPeerStageName(peerId, peerName), resolve, reject });
      });
      if (conversationId && screen() === askedFrom) deps.showConversationDetail(conversationId, talkId);
    } catch {
      // The peer layout stays open when its DM channel cannot be opened.
    } finally {
      clearTimeout(slowNotice);
      clearTimeout(release);
      openingPeers.delete(peerId);
    }
  };

  const openPeerDetailForUser = (userId: string, shown: string) => {
    const stageName = shown && shown !== nicknameOf(userId) ? shown : controller.getPeerStageName(userId);
    const knownPerson = controller.getKnownPerson(userId);
    openPeerDetailView(userId, stageName, {
      currentUserId: deps.getCurrentUserId(),
      apiBase: deps.getApiBase(),
      getMyConversations: deps.getMyConversations,
      getMyTalks: deps.getMyTalks,
      getIncomingTalkClusters: deps.getIncomingTalkClusters,
      getCurrentInterests: () => deps.getCurrentUser()?.interests || [],
      getProfileLanguages: () => deps.getCurrentUser()?.languages || ['en'],
      showConversationDetail: deps.showConversationDetail,
      registerTalkForPeer,
      showNotification: deps.showNotification,
      isBlockedByMe: controller.isBlockedByMe,
      setBlocked: controller.setBlocked,
      getKnownPeople: controller.getKnownPeople,
      getReceivedBlockSignals: () => deps.getCurrentUser()?.receivedBlockSignals,
      isSupportContact: (candidateId) => candidateId === TECHSUPPORT_ROOT_USER_ID,
      isSupportNotificationsMuted: controller.isSupportNotificationsMuted,
      setSupportNotificationsMuted: controller.setSupportNotificationsMuted,
      getTransportStatus: () => {
        const conversation = Object.values(deps.getMyConversations())
          .filter((candidate: any) => candidate?.otherUserId === userId)
          .sort((a: any, b: any) =>
            new Date(b.lastMessageTime || b.createdAt || 0).getTime()
            - new Date(a.lastMessageTime || a.createdAt || 0).getTime())[0] as any;
        return {
          mode: String(conversation?.transportMode || 'direct-p2p'),
          fallbackReason: conversation?.transportFallbackReason ?? null,
          lastHealthyAt: conversation?.lastMessageTime ?? null,
        };
      },
      // Scenario 2 (§16): conversationId here must match WebConversationService.
      // buildPairConversationId's own sorted-pair scheme exactly — inlined rather than importing
      // the whole service class into this UI module just for one pure static function.
      getBuildTrustLabel: () => {
        const reader = deps.getHandshakeDiagnosticsReader();
        if (!reader) return undefined;
        const sortedIds = [deps.getCurrentUserId(), userId].sort();
        const conversationId = `conv_pair_${sortedIds[0]}_${sortedIds[1]}`;
        return reader(conversationId, deps.getCurrentUserId())?.buildTrust;
      },
      text: deps.t,
      formatRelativeTime: deps.formatTalkRelativeTime,
      formatType: deps.formatTalkType,
      formatLanguage: deps.formatTalkLanguage,
      ...(deps.getPublicProfileFoundationReader()
        ? { getPublicProfileFoundation: deps.getPublicProfileFoundationReader()! }
        : {}),
      openDirectConversation: (targetId, targetName, talkId) => {
        void openDirectConversationWithPeer(targetId, targetName, talkId);
      },
      openTalkResponses: deps.showCreatorRepliesForTalk,
      renderPeerContext: renderPeerContextSection,
      renderPeerTags: renderPeerTagsSection,
      resolvePeerStageName: (peerId) => controller.resolvePeerStageNameLive(peerId),
      isLinkedIdentity: (peerId) => controller.isLinkedIdentityLive(peerId),
      ...(knownPerson ? { knownPerson } : {}),
    });
  };

  controller = {
    getKnownPeople: () => {
      const people = deps.getCurrentUser()?.knownPeople;
      return Array.isArray(people) ? people : [];
    },
    getKnownPerson(userId) {
      return controller.getKnownPeople().find((entry) => entry.userId === userId);
    },
    isBlockedByMe(userId) {
      const blocked = deps.getCurrentUser()?.blockedUserIds;
      return Array.isArray(blocked) && blocked.includes(userId);
    },
    hasSupportContact() {
      return Object.values(deps.getMyConversations()).some(
        (conversation: any) => conversation?.supportChannel === true
          && conversation?.otherUserId === TECHSUPPORT_ROOT_USER_ID,
      );
    },
    isTechSupportOnline: () => techSupportOnline,
    setTechSupportOnlineStatus(online) {
      if (techSupportOnline === online) return;
      techSupportOnline = online;
      if (document.querySelector('.nav-btn[data-view="contacts"]')?.classList.contains('active')) {
        deps.displayContactsList();
      }
      patchTechSupportPresenceIndicators();
    },
    isSupportNotificationsMuted() {
      const userId = deps.getCurrentUserId();
      return !!userId
        && settingsStorage.getItem(`iinpublic_support_notifications_muted:${userId}`) === '1';
    },
    async setSupportNotificationsMuted(muted) {
      const userId = deps.getCurrentUserId();
      if (!userId) return;
      settingsStorage.setItem(`iinpublic_support_notifications_muted:${userId}`, muted ? '1' : '0');
      deps.showNotification(
        deps.t(muted ? 'contactSupportMutedNotice' : 'contactSupportUnmutedNotice'),
        'info',
      );
      deps.displayContactsList();
    },
    async saveKnownPerson(userId, details) {
      saveKnownPersonImpl(userId, details, {
        getCurrentUser: deps.getCurrentUser,
        emit: deps.emit,
        refreshContactsList: () => void deps.displayContactsList(),
      });
      // Their page is behind the window: the new name and relationship show at once.
      if (shownPeerDetailId() === userId) openPeerDetailForUser(userId, controller.getPeerStageName(userId));
    },
    async submitPeerReview(userId, rating) {
      deps.emit('submitPeerReview', { userId, rating });
    },
    async vouchAgeVerified(userId) {
      deps.emit('vouchAgeVerified', { userId });
    },
    async setBlocked(userId, blocked, notify) {
      return setBlockedImpl(userId, blocked, {
        getCurrentUser: deps.getCurrentUser,
        apiBase: deps.getApiBase(),
        currentUserId: deps.getCurrentUserId(),
        emit: deps.emit,
        refreshContactsList: () => void deps.displayContactsList(),
      }, notify);
    },
    getPeerName(userId, fallbackName) {
      return nicknameOf(userId) || controller.getPeerStageName(userId, fallbackName);
    },
    getPeerStageName(userId, given) {
      // A row that shows the nickname passes it on as the name.
      const fallbackName = given && given === nicknameOf(userId) ? undefined : given;
      const currentMember = deps.getCurrentChatroomMembers()
        .find((member) => member.userId === userId);
      const conversation = Object.values((deps.readMyConversations ?? deps.getMyConversations)()).find(
        (candidate: any) => candidate.otherUserId === userId && candidate.otherUserName,
      ) as { otherUserName?: string } | undefined;
      const incomingName = deps.getIncomingTalkClusters()
        .flatMap((cluster: any) => Object.values(cluster?.senders || {}) as any[])
        .find((sender) => sender?.senderId === userId && sender?.senderName)?.senderName;
      const resolved = currentMember?.stageName
        || conversation?.otherUserName
        || incomingName
        || getPeerNameCache()[userId]
        || fallbackName
        || 'Unknown';
      if (resolved !== 'Unknown') controller.rememberPeerName(userId, resolved);
      return resolved;
    },
    rememberPeerName(userId, stageName) {
      rememberPeerName(userId, stageName, deps.getMyConversations);
    },
    async resolvePeerStageNameLive(userId) {
      try {
        const app = (window as any).__iinpublic_app?.getApp?.();
        const user = await app?.gunService?.getPublicUser?.(userId);
        const name = String(user?.stageName || '').trim();
        if (!name) return null;
        controller.rememberPeerName(userId, name);
        return name;
      } catch {
        return null;
      }
    },
    async isLinkedIdentityLive(peerId) {
      const checker = deps.getIdentityLinkChecker();
      if (!checker) return false;
      try {
        const app = (window as any).__iinpublic_app?.getApp?.();
        const user = await app?.gunService?.getPublicUser?.(peerId);
        const pub = String(user?.pub || '').trim();
        return pub ? await checker(pub) : false;
      } catch {
        return false;
      }
    },
    openPeerDetailForUser,
    openDirectConversationWithPeer,
    openUserConversationFirst(userId, stageName) {
      openPeerDetailForUser(userId, stageName);
      void openDirectConversationWithPeer(userId, stageName);
    },
  };

  configurePersonNames(() => controller.getKnownPeople());

  // OPEN-87: the person↔tag graph behind person-page tags, Contacts' tag filter and 👥 counts.
  configureTagGraphView({
    graphInput: () => ({
      currentUserId: deps.getCurrentUserId(),
      incoming: deps.getIncomingTalkClusters(),
      myTalks: readMyTalks(),
      exchanges: readLocalTalkExchanges(),
    }),
    graphInputKey: () => [deps.getCurrentUserId(), deps.getIncomingTalkClusters(), myTalksRevision(), exchangesRevision()],
    openPerson: (peerId, name) => openPeerDetailForUser(peerId, name),
    peerName: (peerId, fallback) => controller.getPeerName(peerId, fallback),
    t: deps.t,
  });

  return controller;
}
