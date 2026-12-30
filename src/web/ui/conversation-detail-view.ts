import {
  FlowCapture,
  encodeCapturedQuestionMessage,
  decodeCapturedQuestionMessage,
} from '../../shared/talk-engine';
import type { MessageFilterResult } from '../../shared/message-content-filter';
import { escapeHtml } from './ui-formatters';
import { filterVerifiedSupportMessages } from './verified-support-messages';
import type { UiTranslationKey } from './ui-translations';
import { setMyConversations } from './my-conversations-storage';
import { settingsStorage } from '../services/core-storage';
import { currentLocationForShare, shareConversationLocation } from './conversation-location-share';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { openTalksFocus } from './graph-focus';
import { shownPeerDetailId } from './user-detail-view';

export interface ConversationDetailViewDeps {
  getMyConversations: () => Record<string, any>;
  closeMediaGallery: () => void;
  getCurrentConversationId: () => string | undefined;
  setCurrentConversationId: (conversationId: string | undefined) => void;
  getCurrentThreadTalkId: () => string | undefined;
  setCurrentThreadTalkId: (talkId: string | undefined) => void;
  captureSessionsByConversationId: Map<
    string,
    { scopeTalkId: string | undefined; lines: string[] }
  >;
  currentUserId: string | undefined;
  getCurrentUserId: () => string | undefined;
  getBlockedUserIds: () => readonly string[];
  getCurrentUserStageName: () => string;
  getPeerName: (userId: string, fallback?: string) => string;
  resolvePeerStageNameLive: (userId: string) => Promise<string | null>;
  isUserOnline: (userId: string) => boolean;
  openPerson: (userId: string, name: string) => void;
  getMyTalks: () => Record<string, any>;
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
  showNotification: (message: string, type: 'error') => void;
  formatTransportMode: (mode: string) => string;
  formatTransportFallback: (mode: string, fallbackReason: unknown) => string;
  formatLastHealthyContact: (lastMessageTime: unknown) => string;
  updateMatchBadge: () => void;
  refreshOpenPeerThreadList: () => void;
  allowOutgoingMessage: (message: string) => boolean;
  confirmCapturedQuestionDialog: (captured: {
    question: string;
    answers: string[];
  }) => Promise<boolean>;
  emit: (event: string, payload: unknown) => void;
  bindCapturedQuestionChipDelegation: () => void;
  messageInCurrentThread: (message: { talkId?: string }) => boolean;
  setLastConversationMessages: (messages: any[]) => void;
  parseIpfsSharePayload: (text: string) => any;
  renderIpfsAttachmentMessage: (share: any, isOwn: boolean, timestamp: string) => string;
  renderCapturedQuestionMessage: (
    captured: { question: string; answers: string[] },
    isOwn: boolean,
    timestamp: string,
    messageId: string,
  ) => string;
  shouldHideIncomingMessage: (message: string, senderId?: string) => MessageFilterResult;
  hiddenMessageToastIds: Set<string>;
  formatTalkRelativeTime: (date: Date) => string;
  showContentFilterToast: (result: MessageFilterResult, direction: 'receive') => void;
  hydrateAttachmentImages: (root: HTMLElement) => void;
}

/** The chat says whether the other person is online, the same as their dot in Contacts. */
export function syncChatPresence(isUserOnline: (userId: string) => boolean, t: (key: UiTranslationKey) => string): void {
  const status = document.getElementById('conversation-status');
  if (status?.dataset.userId) status.textContent = t(isUserOnline(status.dataset.userId) ? 'presenceOnline' : 'presenceAway');
}

/** The chat's name leads to the person, and its Talk title to that Talk. */
function bindChatLinks(conversation: any, deps: ConversationDetailViewDeps): void {
  const peerId = String(conversation.otherUserId || '');
  const support = conversation.supportChannel === true || peerId === TECHSUPPORT_ROOT_USER_ID;
  const link = (id: string, target: boolean, open: () => void): void => {
    const element = document.getElementById(id);
    if (!element) return;
    element.classList.toggle('graph-link', target);
    element.onclick = target ? open : null;
    if (target) { element.setAttribute('role', 'link'); element.tabIndex = 0; }
    else { element.removeAttribute('role'); element.removeAttribute('tabindex'); }
  };
  link('conversation-user-name', !!peerId && !support, () => {
    // Opened from that person's page: it is right behind the chat.
    if (shownPeerDetailId() === peerId) document.getElementById('back-from-conversation')?.click();
    else deps.openPerson(peerId, deps.getPeerName(peerId, conversation.otherUserName));
  });
  const talkId = deps.getCurrentThreadTalkId() || '';
  link('conversation-thread-scope', !!talkId && !support, () => {
    const title = (document.getElementById('conversation-thread-scope')?.textContent || '').replace(/^🧵\s*/u, '');
    openTalksFocus({ label: `💬 ${title}`, talkIds: [talkId] });
  });
}

export function showConversationDetail(
  conversationId: string,
  threadTalkId: string | undefined,
  deps: ConversationDetailViewDeps,
): void {
  const conversations = deps.getMyConversations();
  const conversation = conversations[conversationId];

  if (!conversation) {
    console.warn('showConversationDetail: conversation not found', conversationId);
    return;
  }

  const overlay = document.getElementById('conversation-detail-overlay');
  if (overlay) {
    overlay.style.display = 'flex';
    // Which chat this is: a link followed from it leads back to it (graph-focus.ts).
    overlay.dataset.conversationId = conversationId;
    overlay.dataset.talkId = threadTalkId && threadTalkId !== 'direct' ? threadTalkId : '';
  }
  // Always land on the message thread, not a leftover media gallery from a prior conversation.
  deps.closeMediaGallery();

  deps.setCurrentConversationId(conversationId);
  // Per-talk Thread scope (redesign §5): messages and the composer are bound to one
  // matched talk; without a talkId this is the pair's talk-independent DM thread.
  deps.setCurrentThreadTalkId(threadTalkId && threadTalkId !== 'direct' ? threadTalkId : undefined);

  // Update header with user name. The name embedded in the conversation record was
  // captured at match time and goes stale when the peer renames. Resolve the live name
  // (roster-first, synchronous) and then self-heal asynchronously from the public-user
  // read so the header matches the chatroom's current stage name after a rename.
  const userName = document.getElementById('conversation-user-name');
  if (userName) {
    const liveName = conversation.otherUserId
      ? deps.getPeerName(conversation.otherUserId, conversation.otherUserName)
      : conversation.otherUserName;
    userName.textContent = liveName || deps.t('conversationUnknown');
    if (conversation.otherUserId) {
      void deps.resolvePeerStageNameLive(conversation.otherUserId).then((resolved) => {
        // Only apply if this conversation is still the one on screen.
        if (resolved && deps.getCurrentConversationId() === conversationId) {
          userName.textContent = resolved;
        }
      });
    }
  }
  const status = document.getElementById('conversation-status');
  if (status) status.dataset.userId = String(conversation.otherUserId || '');
  syncChatPresence(deps.isUserOnline, deps.t);
  bindChatLinks(conversation, deps);
  // Per-talk Thread pages (redesign §5) share this component; show the talk scope line
  // when this view is bound to a matched talk.
  const threadScope = document.getElementById('conversation-thread-scope');
  if (threadScope) {
    const talkId = deps.getCurrentThreadTalkId() || '';
    if (talkId && conversation.supportChannel !== true) {
      const talk = deps.getMyTalks()[talkId] as any;
      const talkTitle =
        talk?.title ||
        talk?.fullTalk?.title ||
        `${deps.t('peerTalkFallback')} ${talkId.slice(0, 8)}`;
      threadScope.textContent = `🧵 ${talkTitle}`;
      threadScope.style.display = 'block';
      threadScope.dataset.talkId = talkId;
    } else {
      threadScope.textContent = '';
      threadScope.style.display = 'none';
      delete threadScope.dataset.talkId;
    }
  }

  // Spec §30.2 deal confirmation: only shown when the thread's own talk declares a Pair-tag
  // question (`isDealEligibleTalk`, app.ts) — a match there isn't exclusive on its own, so both
  // sides must explicitly confirm before the talk disables. Plain talks show no deal bar.
  const dealBar = document.getElementById('conversation-deal-bar');
  const dealStatusEl = document.getElementById('conversation-deal-status');
  const dealBtn = document.getElementById(
    'conversation-confirm-deal-btn',
  ) as HTMLButtonElement | null;
  const isDealEligible = conversation.dealEligible === true;
  if (dealBar && dealStatusEl && dealBtn) {
    if (!isDealEligible || conversation.supportChannel === true) {
      dealBar.style.display = 'none';
    } else {
      let confirmedBy: string[] = [];
      try {
        confirmedBy = JSON.parse(conversation.dealConfirmedByJson || '[]');
      } catch {
        /* ignore malformed */
      }
      const myId = deps.currentUserId || '';
      const iConfirmed = myId ? confirmedBy.includes(myId) : false;
      const otherConfirmed = confirmedBy.some((id) => id && id !== myId);
      dealBar.style.display = 'flex';
      if (iConfirmed && otherConfirmed) {
        dealStatusEl.textContent = '✅ Deal confirmed';
        dealBtn.style.display = 'none';
      } else if (iConfirmed) {
        dealStatusEl.textContent = 'Waiting for the other side to confirm...';
        dealBtn.style.display = 'none';
      } else {
        dealStatusEl.textContent = '';
        dealBtn.style.display = 'inline-block';
        dealBtn.textContent = 'Confirm Deal';
        dealBtn.replaceWith(dealBtn.cloneNode(true));
        const freshDealBtn = document.getElementById('conversation-confirm-deal-btn');
        freshDealBtn?.addEventListener('click', () => {
          deps.emit('confirmDeal', { conversationId });
        });
      }
    }
  }

  const transportStatus = document.getElementById('conversation-transport-status');
  if (transportStatus) {
    const mode = String(conversation.transportMode || 'star-gun');
    transportStatus.dataset.transportMode = mode;
    transportStatus.textContent = `${deps.t('conversationTransport')}: ${deps.formatTransportMode(mode)}`;
    const fallbackStatus = document.getElementById('conversation-fallback-status');
    if (fallbackStatus) {
      fallbackStatus.textContent = deps.formatTransportFallback(
        mode,
        conversation.transportFallbackReason,
      );
    }
    const healthStatus = document.getElementById('conversation-health-status');
    if (healthStatus) {
      healthStatus.textContent = deps.formatLastHealthyContact(conversation.lastMessageTime);
    }
  }
  const messagesContainer = document.getElementById('conversation-messages');
  if (messagesContainer) {
    messagesContainer.innerHTML = `<p style="text-align: center; padding: 20px; color:var(--text-tertiary);">${escapeHtml(deps.t('conversationStart'))}</p>`;
  }

  // Record the read cursor for the OPENED scope only (per-thread read state,
  // redesign §5); other threads of the pair keep their unread counts.
  const openKey = deps.getCurrentThreadTalkId() || 'direct';
  const summaries = (
    conversation.threadSummaries && typeof conversation.threadSummaries === 'object'
      ? conversation.threadSummaries
      : {}
  ) as Record<string, { lastMessage?: string; lastMessageTime?: string; unreadCount?: number }>;
  if (summaries[openKey]) {
    summaries[openKey].unreadCount = 0;
    const cursorKey = 'iinpublic:conversation-read-cursors';
    let cursors: Record<string, { timestamp: string; id?: string; at?: number; late?: string[]; seen?: string[] }> = {};
    try {
      cursors = JSON.parse(settingsStorage.getItem(cursorKey) || '{}');
    } catch {
      /* ignore malformed local data */
    }
    const cursorId = openKey === 'direct' ? conversationId : `${conversationId}#${openKey}`;
    const seen = [...(cursors[cursorId]?.seen ?? []), ...(cursors[cursorId]?.late ?? [])];
    cursors[cursorId] = {
      timestamp: summaries[openKey].lastMessageTime || new Date().toISOString(),
      at: Date.now(),
      ...(seen.length ? { seen } : {}),
    };
    settingsStorage.setItem(cursorKey, JSON.stringify(cursors));
  }
  const remainingUnread = Object.values(summaries).reduce(
    (total, summary) => total + (Number(summary?.unreadCount) || 0),
    0,
  );
  conversation.unreadCount = remainingUnread;
  conversation.unread = remainingUnread > 0;
  setMyConversations(conversations);
  deps.updateMatchBadge();

  // Load messages
  deps.emit('loadConversation', { conversationId });

  // Setup back button
  const backBtn = document.getElementById('back-from-conversation');
  if (backBtn) {
    backBtn.title = deps.t('back');
    backBtn.replaceWith(backBtn.cloneNode(true)); // Remove old listeners
    const newBackBtn = document.getElementById('back-from-conversation');
    newBackBtn?.addEventListener('click', () => {
      if (overlay) overlay.style.display = 'none';
      deps.setCurrentConversationId(undefined);
      deps.setCurrentThreadTalkId(undefined);
      // If the shared ⟨User⟩ layout is open underneath (rule N2a), refresh its
      // thread rows so snippets/unread badges reflect this visit.
      deps.refreshOpenPeerThreadList();
    });
  }

  // Setup send message button
  const sendBtn = document.getElementById('send-conversation-message');
  const messageInput = document.getElementById('conversation-message-input') as HTMLTextAreaElement;

  const locationBtn = document.getElementById('conversation-location-btn') as HTMLButtonElement | null;
  if (locationBtn) {
    locationBtn.replaceWith(locationBtn.cloneNode(true));
    const button = document.getElementById('conversation-location-btn') as HTMLButtonElement;
    const peerId = typeof conversation.otherUserId === 'string' ? conversation.otherUserId : '';
    const senderId = deps.currentUserId;
    const threadId = deps.getCurrentThreadTalkId();
    button.hidden = !peerId || !senderId || peerId === TECHSUPPORT_ROOT_USER_ID
      || conversation.supportChannel === true || conversationId.startsWith('conv_support_');
    button.title = deps.t('conversationShareLocation');
    button.setAttribute('aria-label', deps.t('conversationShareLocation'));
    button.addEventListener('click', () => {
      const current = () => deps.getCurrentConversationId() === conversationId
        && deps.getCurrentThreadTalkId() === threadId && deps.getCurrentUserId() === senderId
        && deps.getMyConversations()[conversationId]?.otherUserId === peerId
        && !deps.getBlockedUserIds().includes(peerId);
      if (button.hidden || !current()) { deps.showNotification(deps.t('conversationLocationChanged'), 'error'); return; }
      button.disabled = true;
      void shareConversationLocation({
        peerName: deps.getPeerName(peerId, conversation.otherUserName) || deps.t('conversationUnknown'),
        current, getPosition: currentLocationForShare, format: deps.tf, text: deps.t,
        confirm: (message) => window.confirm(message),
        send: (message) => deps.emit('sendConversationMessage', {
          conversationId, message, ...(threadId ? { talkId: threadId } : {}),
        }),
        notify: (message) => deps.showNotification(message, 'error'),
      }).finally(() => { button.disabled = false; });
    });
  }

  if (sendBtn && messageInput) {
    sendBtn.textContent = deps.t('conversationSend');
    messageInput.placeholder = deps.t('conversationMessagePlaceholder');
    sendBtn.replaceWith(sendBtn.cloneNode(true)); // Remove old listeners
    const newSendBtn = document.getElementById('send-conversation-message') as HTMLButtonElement | null;

    const sendMessage = async () => {
      const message = messageInput.value.trim();
      // An empty Send takes the user to the composer rather than doing nothing visible.
      if (!message) { messageInput.focus(); return; }
      // Send-path content filter (redesign §9): a blocked message is not sent
      // and the composer text is preserved for editing.
      if (!deps.allowOutgoingMessage(message)) return;

      // docs/TODO.md §V — Auto Linear Capture: recognize the shorthand *before* the
      // ordinary send, not after (unlike the IPFS-share precedent, which only ever parses
      // already-sent text at render time). Mandatory confirm, never silent.
      const capturedLine = FlowCapture.parseChatLine(message);
      let outgoingMessage = message;
      let onStored: (() => void) | undefined;
      let onFailed: (() => void) | undefined;
      if (capturedLine) {
        const confirmed = await deps.confirmCapturedQuestionDialog(capturedLine);
        if (confirmed) {
          const session = deps.captureSessionsByConversationId.get(conversationId) ?? {
            scopeTalkId: deps.getCurrentThreadTalkId(),
            lines: [],
          };
          outgoingMessage = encodeCapturedQuestionMessage(capturedLine);
          // Joins the session at once, not when its save lands: the message shows and is
          // delivered before the save, and a terminator sent in between found no session and
          // the captured Talk was never made (e2e stage2/31). A failed save takes it out again.
          session.lines.push(message);
          deps.captureSessionsByConversationId.set(conversationId, session);
          onFailed = () => {
            const at = session.lines.lastIndexOf(message);
            if (at >= 0) session.lines.splice(at, 1);
            if (session.lines.length === 0 && deps.captureSessionsByConversationId.get(conversationId) === session) {
              deps.captureSessionsByConversationId.delete(conversationId);
            }
          };
        }
      } else {
        const activeSession = deps.captureSessionsByConversationId.get(conversationId);
        if (activeSession) {
          // FR-TK-7: a non-captured message closes the capture at once — a captured line sent
          // after it starts a new one — and what was gathered is finalized once this message is
          // stored. If it is not stored, the capture is open again.
          deps.captureSessionsByConversationId.delete(conversationId);
          onStored = () => {
            deps.emit('finalizeCaptureSession', { conversationId, ...activeSession });
          };
          onFailed = () => {
            if (!deps.captureSessionsByConversationId.has(conversationId)) {
              deps.captureSessionsByConversationId.set(conversationId, activeSession);
            }
          };
        }
      }

      // Saving and delivery run behind the composer: it clears now and stays ready for the next
      // message. The text only comes back if the save fails, unless a new draft has replaced it.
      messageInput.value = '';
      deps.emit('sendConversationMessage', {
        conversationId,
        message: outgoingMessage,
        ...(deps.getCurrentThreadTalkId() ? { talkId: deps.getCurrentThreadTalkId() } : {}),
        onPersisted: () => onStored?.(),
        onError: () => {
          onFailed?.();
          if (!messageInput.value) messageInput.value = message;
        },
      });
    };

    // The cursor stays in the field, so a phone's keyboard stays open for the next message (UI-39).
    // With nothing written the button may take it: sendMessage then puts it back, which opens the keyboard.
    newSendBtn?.addEventListener('mousedown', (event) => {
      if (messageInput.value.trim()) event.preventDefault();
    });
    newSendBtn?.addEventListener('click', sendMessage);
    messageInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage();
      }
    });
  }

  // Attach-media button (share a link to any file via IPFS — not the bytes inline).
  // Clone to drop stale listeners; read deps.getCurrentConversationId() at pick time so a
  // media share always routes to the conversation currently on screen.
  const attachBtn = document.getElementById('conversation-attach-btn');
  const attachInput = document.getElementById(
    'conversation-attach-input',
  ) as HTMLInputElement | null;
  if (attachBtn && attachInput) {
    attachBtn.replaceWith(attachBtn.cloneNode(true));
    const newAttachBtn = document.getElementById('conversation-attach-btn');
    const freshInput = attachInput.cloneNode(true) as HTMLInputElement;
    attachInput.replaceWith(freshInput);
    newAttachBtn?.addEventListener('click', () => freshInput.click());
    freshInput.addEventListener('change', () => {
      const file = freshInput.files?.[0];
      if (!file) return;
      const targetConversationId = deps.getCurrentConversationId();
      if (targetConversationId) {
        deps.emit('shareConversationMedia', { conversationId: targetConversationId, file });
      }
      freshInput.value = '';
    });
  }
}

export async function displayConversationMessages(
  conversationId: string,
  messages: any[],
  deps: ConversationDetailViewDeps,
): Promise<void> {
  if (deps.getCurrentConversationId() !== conversationId) return;

  const messagesContainer = document.getElementById('conversation-messages');
  if (!messagesContainer) return;

  deps.bindCapturedQuestionChipDelegation();

  const isSupportChannel = deps.getMyConversations()[conversationId]?.supportChannel === true;
  if (isSupportChannel) {
    messages = await filterVerifiedSupportMessages(messages, deps.getCurrentUserStageName());
    if (deps.getCurrentConversationId() !== conversationId) return; // stale by the time verify resolved
  }

  // Thread isolation (redesign §5): only the open scope's messages render here.
  messages = messages.filter((msg) => deps.messageInCurrentThread(msg));
  // Cache for filter-toggle re-render (§9): toggling a filter off must reveal
  // previously hidden messages without waiting for a new sync event.
  deps.setLastConversationMessages(messages);

  if (messages.length === 0) {
    // A DM opened by tapping a person (talkId 'direct') did not come from a match.
    const emptyKey = deps.getMyConversations()[conversationId]?.talkId === 'direct'
      ? 'conversationStart'
      : 'conversationMatchedStart';
    messagesContainer.innerHTML = `
        <div style="text-align: center; padding: 40px 20px; color:var(--text-tertiary);">
          <p>${escapeHtml(deps.t(emptyKey))}</p>
        </div>
      `;
    return;
  }

  const toastQueue: MessageFilterResult[] = [];
  messagesContainer.innerHTML = messages
    .map((msg) => {
      // `Message` objects from GunMessageStore never carry `isOwnMessage` (that field
      // is only set by the unrelated chatroom-message path in app.ts); derive ownership
      // from senderId here so a user's own DMs render with the "message-own" style
      // instead of always falling through to "message-other".
      const isOwn = !!deps.currentUserId && String(msg.senderId || '') === deps.currentUserId;
      const rawText = String(msg.text || '');
      // The store keeps ciphertext it could not decrypt so a later read can retry; never show it.
      const text = rawText.startsWith('SEA{') ? deps.t('conversationMessageUnreadable') : rawText;
      // Matched-talk IPFS auto-share (L5): render the shared photo/file as an attachment
      // card (with an image preview once the decrypted bytes arrive) instead of raw JSON.
      const share = deps.parseIpfsSharePayload(text);
      if (share) {
        return deps.renderIpfsAttachmentMessage(share, isOwn, msg.timestamp);
      }
      // docs/TODO.md §V, UI-1d: a confirmed captured question renders as tappable chips,
      // not a plain bubble — same detect-a-marked-payload shape as the IPFS share above.
      const capturedQuestion = decodeCapturedQuestionMessage(text);
      if (capturedQuestion) {
        const messageId = String(msg.id || `${msg.senderId || ''}:${msg.timestamp || ''}`);
        return deps.renderCapturedQuestionMessage(
          capturedQuestion,
          isOwn,
          msg.timestamp,
          messageId,
        );
      }
      // Receive-path content filter (redesign §9): a receiver's own filters hide
      // incoming messages at render (they stay in the Gun graph). Never hide your
      // own outgoing messages.
      if (!isOwn) {
        const verdict = deps.shouldHideIncomingMessage(text, String(msg.senderId || ''));
        if (!verdict.passed) {
          const msgKey = String(msg.id || `${msg.senderId || ''}:${msg.timestamp || ''}`);
          if (!deps.hiddenMessageToastIds.has(msgKey)) {
            deps.hiddenMessageToastIds.add(msgKey);
            toastQueue.push(verdict);
          }
          return `
              <div class="message message-other message-hidden" data-testid="hidden-message-placeholder">
                <div class="message-content">
                  <div class="message-text" style="font-style:italic;color:var(--text-muted);">${escapeHtml(`1 ${deps.t('messageHiddenPlaceholder')}`)}</div>
                </div>
              </div>
            `;
        }
      }
      // TechSupport's own repeat-bot (docs/TODO.md K5): `isFromChatbot` is set only on a
      // locally-rendered auto-answer/acknowledgement (handleSupportQuestion, app.ts) — never on
      // an ordinary human-typed message — so this badge only ever appears there today.
      const botBadge = msg.isFromChatbot
        ? `<span class="message-bot-badge" title="${escapeHtml(deps.t('conversationBotAnswered'))}" aria-label="${escapeHtml(deps.t('conversationBotAnswered'))}">🤖</span>`
        : '';
      const deliveryLabels: Record<string, string> = {
        sending: deps.t('peerSending'),
        sent: deps.t('peerSentStatus'),
        queued: deps.t('conversationMessageQueued'),
        failed: deps.t('conversationMessageFailed'),
      };
      const deliveryLabel = isOwn ? deliveryLabels[String(msg.deliveryState || '')] : undefined;
      const deliveryStatus = deliveryLabel
        ? ` · <span class="message-delivery-state" data-testid="message-delivery-state" data-delivery-state="${msg.deliveryState}">${escapeHtml(deliveryLabel)}</span>`
        : '';
      return `
          <div class="message ${isOwn ? 'message-own' : 'message-other'}">
            <div class="message-content">
              <div class="message-text">${botBadge}${escapeHtml(text)}</div>
              <div class="message-time">${deps.formatTalkRelativeTime(new Date(msg.timestamp))}${deliveryStatus}</div>
            </div>
          </div>
        `;
    })
    .join('');
  // Fire one toast per newly-hidden message (rule §9.1).
  for (const verdict of toastQueue) deps.showContentFilterToast(verdict, 'receive');

  // Swap decrypted bytes into image attachment previews (async, best-effort).
  deps.hydrateAttachmentImages(messagesContainer);

  // Scroll to bottom
  messagesContainer.scrollTop = messagesContainer.scrollHeight;
}
