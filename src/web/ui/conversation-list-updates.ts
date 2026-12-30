import type { UiTranslationKey } from './ui-translations';
import type { NotificationOptions } from './notification-toast';
import { shownName } from './person-names';
import { mergeConversationRecord } from '../../core/conversation-state';
import { setMyConversations } from './my-conversations-storage';
import { settingsStorage } from '../services/core-storage';

/** When this page loaded: a message newer than this is news, not history. */
const PAGE_LOADED_AT = Date.now();

export interface ConversationListUpdatesDeps {
  getMyConversations: () => Record<string, any>;
  getPeerName: (userId: string, fallback?: string) => string;
  /** What a record keeps: never my nickname. */
  getPeerStageName: (userId: string, fallback?: string) => string;
  updateMatchBadge: () => void;
  syncStatusBarMatchCount: () => void;
  emit: (event: string, payload: unknown) => void;
  getTotalMatches: () => number;
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
  isSupportNotificationsMuted: () => boolean;
  showNotification: (
    message: string,
    type: 'info' | 'success',
    options?: NotificationOptions,
  ) => void;
  displayContactsList: () => void;
  getCurrentConversationId: () => string | undefined;
  getCurrentThreadTalkId: () => string | undefined;
  refreshOpenPeerThreadList: () => void;
  lastNotifiedMessageIdByConversation: Map<string, string>;
}

function refreshContactsIfActive(deps: ConversationListUpdatesDeps): void {
  if (document.querySelector('.nav-btn[data-view="contacts"].active')) deps.displayContactsList();
}

export function addNewConversation(
  conversationData: {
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
  },
  deps: ConversationListUpdatesDeps,
): void {
  const conversations = deps.getMyConversations();
  const existing = conversations[conversationData.conversationId];
  const isNew = !existing;
  // The merge is the device core's (src/core/conversation-state.ts).
  const merged = mergeConversationRecord(existing, conversationData, deps.getPeerStageName, new Date().toISOString());
  conversations[conversationData.conversationId] = merged;

  setMyConversations(conversations);

  // Update badge
  deps.updateMatchBadge();
  deps.syncStatusBarMatchCount();
  deps.emit('conversationAdded', {
    conversationId: conversationData.conversationId,
    isNew,
    totalMatches: deps.getTotalMatches(),
  });

  // Only show toast for genuinely new matches (not when re-syncing or opening edit)
  if (isNew) {
    const name = shownName(conversationData.otherUserId, conversationData.otherUserName?.trim() || deps.t('conversationUnknown'));
    if (conversationData.supportChannel && !deps.isSupportNotificationsMuted()) {
      deps.showNotification(deps.tf('supportChannelReady', { name }), 'info');
    } else {
      if (!conversationData.supportChannel) {
        // Auto-dismiss: this "can now chat" banner starts with "Match!" but is a transient
        // toast, not a durable talk-match notice that should linger until clicked.
        deps.showNotification(deps.tf('matchChatReady', { name }), 'success', {
          persistent: false,
        });
      }
    }
  }

  if (isNew || existing.otherUserId !== merged.otherUserId
    || Boolean(existing.supportChannel) !== merged.supportChannel
    || (!merged.supportChannel && (existing.otherUserName !== merged.otherUserName
      || existing.talkId !== merged.talkId
      || JSON.stringify(existing.relatedTalkIds ?? []) !== JSON.stringify(merged.relatedTalkIds ?? [])))) {
    refreshContactsIfActive(deps);
  }
}

export function updateConversationMessage(
  conversationId: string,
  message: string,
  timestamp: string,
  deps: ConversationListUpdatesDeps,
): void {
  const conversations = deps.getMyConversations();

  const conversation = conversations[conversationId];
  if (conversation) {
    const latestChanged = conversation.lastMessageTime !== timestamp || conversation.lastMessage !== message;
    conversation.lastMessage = message;
    conversation.lastMessageTime = timestamp;

    // If the current conversation is not open, mark as unread
    if (
      deps.getCurrentConversationId() !== conversationId &&
      conversation.supportChannel !== true
    ) {
      conversation.unread = true;
    }

    setMyConversations(conversations);
    deps.updateMatchBadge();
    deps.syncStatusBarMatchCount();

    if (latestChanged && conversation.supportChannel !== true) refreshContactsIfActive(deps);
  }
}

/** How many read messages a thread remembers by id: more than a burst whose confirmations are still on the way. */
const SEEN_IDS_KEPT = 50;

export function syncConversationMessageSummary(
  conversationId: string,
  messages: any[],
  currentUserId: string,
  deps: ConversationListUpdatesDeps,
): void {
  const conversations = deps.getMyConversations();
  const conversation = conversations[conversationId];
  if (!conversation || messages.length === 0) return;
  const ordered = [...messages].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
  const latest = ordered[ordered.length - 1];
  const lastMessage = String(latest.text || '');
  const lastMessageTime = new Date(latest.timestamp || Date.now()).toISOString();
  const latestChanged = conversation.lastMessageTime !== lastMessageTime || conversation.lastMessage !== lastMessage;
  conversation.lastMessage = lastMessage;
  conversation.lastMessageTime = lastMessageTime;

  const cursorKey = 'iinpublic:conversation-read-cursors';
  // `timestamp`: read up to the message with this time (its sender's clock). `at`: when I read it (my clock).
  // `late`: messages that came after that but carry an earlier time, written offline or by a slower clock.
  // `seen`: the last ones that came and were read. Such a message can come once more: closed before it was
  // saved and confirmed, the app gets it again by mail, and it was marked as late (BUG-28).
  let cursors: Record<string, { timestamp: string; id?: string; at?: number; late?: string[]; seen?: string[] }> = {};
  try {
    cursors = JSON.parse(settingsStorage.getItem(cursorKey) || '{}');
  } catch {
    /* ignore malformed local data */
  }

  // Per-thread read state (redesign §5): messages group into the pair DM thread
  // ('direct' / legacy no-talkId) and one thread per matched talk. Cursors are per
  // thread — the DM cursor keeps the legacy `${conversationId}` key, per-talk
  // cursors use `${conversationId}#${talkId}` — so DM and threads never leak reads
  // into each other.
  const threadKeyOf = (message: any): string => {
    const talkId = String(message?.talkId || '');
    return talkId && talkId !== 'direct' ? talkId : 'direct';
  };
  const cursorIdFor = (threadKey: string): string =>
    threadKey === 'direct' ? conversationId : `${conversationId}#${threadKey}`;
  const openThreadKey =
    deps.getCurrentConversationId() === conversationId
      ? deps.getCurrentThreadTalkId() || 'direct'
      : null;

  const byThread = new Map<string, any[]>();
  for (const message of ordered) {
    const key = threadKeyOf(message);
    const bucket = byThread.get(key) || [];
    bucket.push(message);
    byThread.set(key, bucket);
  }

  const threadSummaries: Record<
    string,
    { lastMessage: string; lastMessageTime: string; unreadCount: number }
  > = {};
  let totalUnread = 0;
  let newLate = false;
  for (const [threadKey, bucket] of byThread) {
    const last = bucket[bucket.length - 1];
    const lastTime = new Date(last.timestamp || Date.now()).toISOString();
    let unreadCount = 0;
    if (openThreadKey === threadKey) {
      const came = bucket.filter((message) => message.receivedAt && String(message.senderId || '') !== currentUserId);
      const seen = [...new Set([...(cursors[cursorIdFor(threadKey)]?.seen ?? []), ...came.map((message) => String(message.id))])];
      cursors[cursorIdFor(threadKey)] = {
        timestamp: lastTime, id: String(last.id || ''), at: Date.now(), ...(seen.length ? { seen: seen.slice(-SEEN_IDS_KEPT) } : {}),
      };
    } else {
      const cursor = cursors[cursorIdFor(threadKey)];
      const readUpTo = new Date(cursor?.timestamp || 0).getTime();
      const late = new Set(cursor?.late);
      unreadCount = bucket.filter((message) => {
        if (String(message.senderId || '') === currentUserId) return false;
        if (new Date(message.timestamp || 0).getTime() > readUpTo) return true;
        if (cursor && Number(message.receivedAt || 0) > (cursor.at ?? readUpTo) && !late.has(String(message.id))
          && !cursor.seen?.includes(String(message.id))) {
          late.add(String(message.id));
          cursor.late = [...late];
          newLate = true;
        }
        return late.has(String(message.id));
      }).length;
    }
    totalUnread += unreadCount;
    threadSummaries[threadKey] = {
      lastMessage: String(last.text || ''),
      lastMessageTime: lastTime,
      unreadCount,
    };
  }
  conversation.threadSummaries = threadSummaries;
  conversation.unreadCount = totalUnread;
  conversation.unread = totalUnread > 0;

  settingsStorage.setItem(cursorKey, JSON.stringify(cursors));
  setMyConversations(conversations);
  deps.updateMatchBadge();
  deps.refreshOpenPeerThreadList();

  // Surface a toast when a fresh message arrives from the peer for a conversation the user
  // isn't currently viewing. Without this the only signal is the nav badge, which is easy to
  // miss — the reported bug was that an incoming message produced no visible change until the
  // user manually reopened the chat. Seed the last-notified id on first sight so history/boot
  // loads don't fire a burst of toasts; only genuine deltas notify.
  const latestId = String(latest.id || '');
  const isIncoming = String(latest.senderId || '') !== currentUserId
    && !cursors[cursorIdFor(threadKeyOf(latest))]?.seen?.includes(latestId); // read already, it only came again
  const alreadySeen = deps.lastNotifiedMessageIdByConversation.has(conversationId);
  const isDelta = deps.lastNotifiedMessageIdByConversation.get(conversationId) !== latestId;
  deps.lastNotifiedMessageIdByConversation.set(conversationId, latestId);
  // First sight of a conversation is history (seeded silently, no burst at boot) — unless its
  // latest message arrived after this page loaded: the first update can already carry two new
  // messages, and then none was announced (e2e stage2/73 with slower storage reads, 2026-11-23).
  const arrivedSinceLoad = new Date(latest.timestamp || 0).getTime() > PAGE_LOADED_AT;
  if (
    (newLate || ((alreadySeen ? isDelta : arrivedSinceLoad) && isIncoming)) &&
    deps.getCurrentConversationId() !== conversationId &&
    !conversation.supportChannel
  ) {
    const name = deps.getPeerName(conversation.otherUserId, conversation.otherUserName);
    deps.showNotification(deps.tf('conversationNewMessage', { name }), 'info', {
      conversationId,
      peerId: conversation.otherUserId,
      peerName: name,
    });
  }

  // Contacts uses message recency for ordinary peers. The pinned TechSupport row only
  // shows presence and mute state, even when its poll delivers another message.
  if ((latestChanged || isDelta) && !conversation.supportChannel) refreshContactsIfActive(deps);
}
