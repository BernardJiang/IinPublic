/** @jest-environment jsdom */

import { displayConversationMessages, showConversationDetail, type ConversationDetailViewDeps } from '../../web/ui/conversation-detail-view';
import {
  addNewConversation,
  syncConversationMessageSummary,
  updateConversationMessage,
  type ConversationListUpdatesDeps,
} from '../../web/ui/conversation-list-updates';
import { uiText } from '../../web/ui/ui-translations';
import '../../web/ui/modal-accessibility'; // puts the focus on every pressed button, as in the app

function listDeps(
  conversations: Record<string, any>,
  overrides: Partial<ConversationListUpdatesDeps> = {},
): ConversationListUpdatesDeps {
  return {
    getMyConversations: () => conversations,
    getPeerName: (_userId, fallback) => fallback || 'Unknown',
    getPeerStageName: (_userId, fallback) => fallback || 'Unknown',
    updateMatchBadge: jest.fn(),
    syncStatusBarMatchCount: jest.fn(),
    emit: jest.fn(),
    getTotalMatches: () => Object.keys(conversations).length,
    t: (key) => uiText('en', key),
    tf: (key, values) => `${uiText('en', key)} ${Object.values(values).join(' ')}`,
    isSupportNotificationsMuted: () => false,
    showNotification: jest.fn(),
    displayContactsList: jest.fn(),
    getCurrentConversationId: () => undefined,
    getCurrentThreadTalkId: () => undefined,
    refreshOpenPeerThreadList: jest.fn(),
    lastNotifiedMessageIdByConversation: new Map(),
    ...overrides,
  };
}

describe('conversation view and list update extraction', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
  });

  it('offers one-time location to a named private contact only after confirmation', async () => {
    document.body.innerHTML = '<div id="conversation-detail-overlay"></div><button id="conversation-location-btn"></button>';
    let currentConversationId: string | undefined;
    const blocked: string[] = [];
    const emit = jest.fn();
    const notify = jest.fn();
    const conversations = { c1: { otherUserId: 'peer', otherUserName: 'Alex' } };
    const deps = {
      getMyConversations: () => conversations,
      closeMediaGallery: jest.fn(),
      getCurrentConversationId: () => currentConversationId,
      setCurrentConversationId: (id: string | undefined) => { currentConversationId = id; },
      getCurrentThreadTalkId: () => undefined,
      setCurrentThreadTalkId: jest.fn(),
      currentUserId: 'me', getCurrentUserId: () => 'me', getBlockedUserIds: () => blocked,
      getPeerName: () => 'Alex', resolvePeerStageNameLive: async () => null,
      t: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
      tf: (key: Parameters<typeof uiText>[1], values: Record<string, string | number>) => Object.entries(values)
        .reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), uiText('en', key)),
      showNotification: notify, updateMatchBadge: jest.fn(), emit,
    } as unknown as ConversationDetailViewDeps;
    const getCurrentPosition = jest.fn((success: PositionCallback) => success({
      coords: { latitude: 37.1, longitude: -122.1, accuracy: 10 }, timestamp: Date.now(),
    } as GeolocationPosition));
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    showConversationDetail('c1', undefined, deps);
    const button = document.getElementById('conversation-location-btn') as HTMLButtonElement;
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(emit.mock.calls.filter(([event]) => event === 'sendConversationMessage')).toHaveLength(0);
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(emit).toHaveBeenCalledWith('sendConversationMessage', {
      conversationId: 'c1', message: 'Shared location: 37.100000, -122.100000 (estimated accuracy: 10 m)',
    });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('to Alex?'));
    blocked.push('peer');
    button.click();
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('blocked'), 'error');
    confirm.mockRestore();
    Reflect.deleteProperty(navigator, 'geolocation');
  });

  it('hides location sharing for a support conversation', () => {
    document.body.innerHTML = '<div id="conversation-detail-overlay"></div><button id="conversation-location-btn"></button>';
    const deps = {
      getMyConversations: () => ({ conv_support_test: { otherUserId: 'peer', supportChannel: true } }),
      closeMediaGallery: jest.fn(), setCurrentConversationId: jest.fn(),
      getCurrentThreadTalkId: () => undefined, setCurrentThreadTalkId: jest.fn(),
      currentUserId: 'me', t: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
      updateMatchBadge: jest.fn(), emit: jest.fn(),
    } as unknown as ConversationDetailViewDeps;
    showConversationDetail('conv_support_test', undefined, deps);
    expect((document.getElementById('conversation-location-btn') as HTMLButtonElement).hidden).toBe(true);
  });

  it('leaves the detail view untouched when the conversation is unknown', () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deps = { getMyConversations: () => ({}) } as unknown as ConversationDetailViewDeps;

    showConversationDetail('missing', undefined, deps);

    expect(warning).toHaveBeenCalledWith('showConversationDetail: conversation not found', 'missing');
    warning.mockRestore();
  });

  it('never shows ciphertext it could not decrypt', async () => {
    document.body.innerHTML = '<div id="conversation-messages"></div>';
    const deps = {
      getCurrentConversationId: () => 'c1',
      bindCapturedQuestionChipDelegation: jest.fn(),
      getMyConversations: () => ({ c1: { conversationId: 'c1' } }),
      messageInCurrentThread: () => true,
      setLastConversationMessages: jest.fn(),
      parseIpfsSharePayload: () => null,
      shouldHideIncomingMessage: () => ({ passed: true }),
      formatTalkRelativeTime: () => 'now',
      showContentFilterToast: jest.fn(),
      hydrateAttachmentImages: jest.fn(),
      hiddenMessageToastIds: new Set(),
      currentUserId: 'me',
      t: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
    } as unknown as ConversationDetailViewDeps;

    await displayConversationMessages('c1', [
      { id: 'm1', senderId: 'peer', text: 'SEA{"ct":"abc","iv":"def","s":"ghi"}', timestamp: 1 },
      { id: 'm2', senderId: 'peer', text: 'hello', timestamp: 2 },
    ], deps);

    const rendered = document.getElementById('conversation-messages')?.textContent ?? '';
    expect(rendered).toContain('This message could not be decrypted.');
    expect(rendered).toContain('hello');
    expect(rendered).not.toContain('SEA{');
  });

  it('shows sender-local delivery state only on outgoing messages', async () => {
    document.body.innerHTML = '<div id="conversation-messages"></div>';
    const deps = {
      getCurrentConversationId: () => 'c1',
      bindCapturedQuestionChipDelegation: jest.fn(),
      getMyConversations: () => ({ c1: { conversationId: 'c1' } }),
      messageInCurrentThread: () => true,
      setLastConversationMessages: jest.fn(),
      parseIpfsSharePayload: () => null,
      shouldHideIncomingMessage: () => ({ passed: true }),
      formatTalkRelativeTime: () => 'now',
      showContentFilterToast: jest.fn(),
      hydrateAttachmentImages: jest.fn(),
      hiddenMessageToastIds: new Set(),
      currentUserId: 'me',
      t: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
    } as unknown as ConversationDetailViewDeps;

    await displayConversationMessages('c1', [
      { id: 'm1', senderId: 'me', text: 'outgoing', timestamp: 1, deliveryState: 'queued' },
      { id: 'm2', senderId: 'peer', text: 'incoming', timestamp: 2, deliveryState: 'failed' },
    ], deps);

    const states = [...document.querySelectorAll<HTMLElement>('[data-testid="message-delivery-state"]')];
    expect(states).toHaveLength(1);
    expect(states[0].getAttribute('data-delivery-state')).toBe('queued');
    expect(states[0].textContent).toBe('Queued for delivery');
  });

  it('keeps a DM draft while persistence is pending and allows Back immediately', () => {
    document.body.innerHTML = `
      <div id="conversation-detail-overlay" style="display:none"></div>
      <button id="back-from-conversation"></button>
      <textarea id="conversation-message-input"></textarea>
      <button id="send-conversation-message"></button>`;
    const emit = jest.fn();
    let currentConversationId: string | undefined;
    let currentThreadTalkId: string | undefined;
    const deps = {
      getMyConversations: () => ({ c1: { conversationId: 'c1', otherUserId: 'peer', talkId: 'direct' } }),
      closeMediaGallery: jest.fn(),
      getCurrentConversationId: () => currentConversationId,
      setCurrentConversationId: (id: string | undefined) => { currentConversationId = id; },
      getCurrentThreadTalkId: () => currentThreadTalkId,
      setCurrentThreadTalkId: (id: string | undefined) => { currentThreadTalkId = id; },
      captureSessionsByConversationId: new Map(),
      currentUserId: 'me',
      getPeerName: () => 'Peer',
      resolvePeerStageNameLive: async () => null,
      t: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
      updateMatchBadge: jest.fn(),
      refreshOpenPeerThreadList: jest.fn(),
      allowOutgoingMessage: () => true,
      emit,
    } as unknown as ConversationDetailViewDeps;
    showConversationDetail('c1', undefined, deps);
    const input = document.getElementById('conversation-message-input') as HTMLTextAreaElement;
    const button = document.getElementById('send-conversation-message') as HTMLButtonElement;
    // Pressing Send leaves the cursor in the field, so a phone's keyboard stays open (UI-39). With nothing
    // written it may move: Send then puts the cursor back, and that opens a closed keyboard.
    const press = () => button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(press()).toBe(true);
    input.value = 'hello';
    input.focus();
    expect(press()).toBe(false);
    button.click();
    expect(document.activeElement).toBe(input);
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('Send');
    expect(input.value).toBe('');
    document.getElementById('back-from-conversation')?.click();
    expect(currentConversationId).toBeUndefined();
    const first = emit.mock.calls.find(([event]) => event === 'sendConversationMessage')?.[1] as {
      onError: () => void;
    };
    first.onError();
    expect(input.value).toBe('hello');
    button.click();
    expect(input.value).toBe('');
    input.value = 'a newer draft';
    const sends = emit.mock.calls.filter(([event]) => event === 'sendConversationMessage');
    (sends[1][1] as { onError: () => void }).onError();
    expect(input.value).toBe('a newer draft');
  });

  it('a terminator sent before the captured line is saved still makes the Talk (e2e stage2/31)', async () => {
    document.body.innerHTML = `
      <div id="conversation-detail-overlay" style="display:none"></div>
      <button id="back-from-conversation"></button>
      <textarea id="conversation-message-input"></textarea>
      <button id="send-conversation-message"></button>`;
    const emit = jest.fn();
    const sessions = new Map<string, { scopeTalkId: string | undefined; lines: string[] }>();
    const deps = {
      getMyConversations: () => ({ c1: { conversationId: 'c1', otherUserId: 'peer', talkId: 'direct' } }),
      closeMediaGallery: jest.fn(),
      getCurrentConversationId: () => 'c1',
      setCurrentConversationId: jest.fn(),
      getCurrentThreadTalkId: () => undefined,
      setCurrentThreadTalkId: jest.fn(),
      captureSessionsByConversationId: sessions,
      confirmCapturedQuestionDialog: async () => true,
      currentUserId: 'me',
      getPeerName: () => 'Peer',
      resolvePeerStageNameLive: async () => null,
      t: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
      updateMatchBadge: jest.fn(),
      refreshOpenPeerThreadList: jest.fn(),
      allowOutgoingMessage: () => true,
      emit,
    } as unknown as ConversationDetailViewDeps;
    showConversationDetail('c1', undefined, deps);
    const input = document.getElementById('conversation-message-input') as HTMLTextAreaElement;
    const button = document.getElementById('send-conversation-message') as HTMLButtonElement;
    const sends = () => emit.mock.calls.filter(([event]) => event === 'sendConversationMessage')
      .map(([, data]) => data as { message: string; onPersisted: () => void; onError: () => void });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    const capturedLine = '你喜欢咖啡吗？喜欢；不喜欢';
    input.value = capturedLine;
    expect(input.dispatchEvent(new KeyboardEvent('keypress', {
      key: 'Enter', isComposing: true, bubbles: true, cancelable: true,
    }))).toBe(true);
    expect(sends()).toHaveLength(0);
    expect(input.value).toBe(capturedLine);
    input.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
    expect(sends()).toHaveLength(1); // its save has not landed yet
    expect(sends()[0].message).toBe('CAPTURED_QUESTION:{"question":"你喜欢咖啡吗？","answers":["喜欢。","不喜欢。"]}');
    input.value = '那就明天见。';
    button.click();
    await settle();
    sends()[1].onPersisted();
    sends()[0].onPersisted();
    const finalized = emit.mock.calls.filter(([event]) => event === 'finalizeCaptureSession');
    expect(finalized).toHaveLength(1);
    expect(finalized[0][1]).toMatchObject({ conversationId: 'c1', lines: [capturedLine] });
    expect(sessions.has('c1')).toBe(false);

    // A captured line whose save fails leaves no capture; a terminator that fails reopens it.
    input.value = 'Tea? Yes; No.';
    button.click();
    await settle();
    sends()[2].onError();
    expect(sessions.has('c1')).toBe(false);
    input.value = 'Milk? Yes; No.';
    button.click();
    await settle();
    input.value = 'ok then';
    button.click();
    await settle();
    expect(sessions.has('c1')).toBe(false);
    sends()[4].onError();
    expect(sessions.get('c1')?.lines).toEqual(['Milk? Yes; No.']);
  });

  it('adds a conversation while preserving sticky match metadata', () => {
    const conversations: Record<string, any> = {
      c1: {
        conversationId: 'c1',
        otherUserId: 'peer',
        otherUserName: 'Old name',
        respondedByBot: true,
        dealEligible: true,
        relatedTalkIds: ['talk-old'],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    };
    const deps = listDeps(conversations);

    addNewConversation({
      conversationId: 'c1',
      otherUserId: 'peer',
      otherUserName: 'Fresh name',
      talkId: 'talk-new',
    }, deps);

    expect(conversations.c1).toEqual(expect.objectContaining({
      otherUserName: 'Fresh name',
      respondedByBot: true,
      dealEligible: true,
      relatedTalkIds: ['talk-old', 'talk-new'],
      createdAt: '2026-01-01T00:00:00.000Z',
    }));
    expect(deps.emit).toHaveBeenCalledWith('conversationAdded', expect.objectContaining({ isNew: false }));
    expect(deps.showNotification).not.toHaveBeenCalled();
  });

  it('announces messages that arrived since the page loaded, even on the first sight of a conversation', () => {
    // stage2/73: with slower storage reads the first update carried two new messages at once, and
    // the first-sight seed swallowed both. History older than the page load stays silent.
    const conversations: Record<string, any> = { c1: { conversationId: 'c1', otherUserId: 'peer', otherUserName: 'Tom' } };
    const deps = listDeps(conversations);
    syncConversationMessageSummary('c1', [
      { id: 'old', senderId: 'peer', text: 'from yesterday', timestamp: '2026-01-01T00:00:00.000Z' },
    ], 'me', deps);
    expect(deps.showNotification).not.toHaveBeenCalled();

    const fresh: Record<string, any> = { c2: { conversationId: 'c2', otherUserId: 'peer', otherUserName: 'Tom' } };
    const freshDeps = listDeps(fresh);
    const now = Date.now() + 1_000;
    syncConversationMessageSummary('c2', [
      { id: 'm1', senderId: 'peer', text: 'one', timestamp: new Date(now).toISOString() },
      { id: 'm2', senderId: 'peer', text: 'two', timestamp: new Date(now + 1).toISOString() },
    ], 'me', freshDeps);
    expect(freshDeps.showNotification).toHaveBeenCalledTimes(1);
  });

  it('refreshes open Contacts for real conversation changes', () => {
    document.body.innerHTML = '<button class="nav-btn active" data-view="contacts"></button>';
    const deps = listDeps({});
    const direct = { conversationId: 'pair', otherUserId: 'peer', otherUserName: 'Peer', talkId: 'direct' };
    addNewConversation(direct, deps);
    addNewConversation(direct, deps);
    expect(deps.displayContactsList).toHaveBeenCalledTimes(1);

    const match = { ...direct, talkId: 'match' };
    addNewConversation(match, deps);
    addNewConversation(match, deps);
    expect(deps.displayContactsList).toHaveBeenCalledTimes(2);
  });

  it('does not refresh Contacts for repeated summaries or TechSupport messages', () => {
    document.body.innerHTML = '<button class="nav-btn active" data-view="contacts"></button>';
    const deps = listDeps({
      pair: { conversationId: 'pair', otherUserId: 'peer' },
      support: { conversationId: 'support', otherUserId: 'techsupport', supportChannel: true },
    });
    const timestamp = new Date().toISOString();
    const messages = [{ id: 'm1', senderId: 'peer', timestamp, text: 'Hello' }];
    syncConversationMessageSummary('pair', messages, 'me', deps);
    syncConversationMessageSummary('pair', messages, 'me', deps);
    expect(deps.displayContactsList).toHaveBeenCalledTimes(1);

    syncConversationMessageSummary('support', messages, 'me', deps);
    updateConversationMessage('support', 'Reply', timestamp, deps);
    expect(deps.displayContactsList).toHaveBeenCalledTimes(1);

    syncConversationMessageSummary('pair', [{ ...messages[0], text: 'Hello again' }], 'me', deps);
    expect(deps.displayContactsList).toHaveBeenCalledTimes(2);
  });

  // talks-matching/08-retraction: a re-sync after the author retracted kept 'withdrawn' but
  // dropped retractedAt, so the list lost the "match gone" time.
  it('keeps a withdrawn conversation\'s retraction time when it is re-synced', () => {
    const conversations: Record<string, any> = {
      c1: {
        conversationId: 'c1',
        otherUserId: 'author',
        talkId: 'talk-1',
        status: 'withdrawn',
        retractedAt: '2026-10-14T12:00:00.000Z',
        createdAt: '2026-10-14T11:00:00.000Z',
      },
    };

    addNewConversation({ conversationId: 'c1', otherUserId: 'author', otherUserName: 'Tom', talkId: 'talk-1' }, listDeps(conversations));

    expect(conversations.c1).toEqual(expect.objectContaining({
      status: 'withdrawn',
      retractedAt: '2026-10-14T12:00:00.000Z',
    }));
  });

  it('marks a new message unread only when its conversation is closed', () => {
    const conversations = {
      c1: { conversationId: 'c1', supportChannel: false, unread: false },
    };
    const deps = listDeps(conversations, { getCurrentConversationId: () => 'other' });

    updateConversationMessage('c1', 'hello', '2026-09-12T01:00:00.000Z', deps);

    expect(conversations.c1).toEqual(expect.objectContaining({
      lastMessage: 'hello',
      lastMessageTime: '2026-09-12T01:00:00.000Z',
      unread: true,
    }));
    expect(deps.updateMatchBadge).toHaveBeenCalledTimes(1);
    expect(deps.syncStatusBarMatchCount).toHaveBeenCalledTimes(1);
  });

  it('keeps direct and per-talk read cursors isolated', () => {
    const conversations: Record<string, any> = {
      c1: { conversationId: 'c1', otherUserId: 'peer', otherUserName: 'Peer' },
    };
    const deps = listDeps(conversations, {
      getCurrentConversationId: () => 'c1',
      getCurrentThreadTalkId: () => 'talk-a',
    });

    syncConversationMessageSummary('c1', [
      { id: 'dm', senderId: 'peer', text: 'direct', timestamp: '2026-09-12T01:00:00.000Z' },
      { id: 'a', senderId: 'peer', text: 'thread A', talkId: 'talk-a', timestamp: '2026-09-12T01:01:00.000Z' },
      { id: 'b', senderId: 'peer', text: 'thread B', talkId: 'talk-b', timestamp: '2026-09-12T01:02:00.000Z' },
    ], 'me', deps);

    expect(conversations.c1.threadSummaries).toEqual(expect.objectContaining({
      direct: expect.objectContaining({ unreadCount: 1 }),
      'talk-a': expect.objectContaining({ unreadCount: 0 }),
      'talk-b': expect.objectContaining({ unreadCount: 1 }),
    }));
    expect(conversations.c1.unreadCount).toBe(2);
    expect(deps.refreshOpenPeerThreadList).toHaveBeenCalledTimes(1);
  });

  // Written offline or with a clock behind mine: its time is before my last message, and it was
  // neither counted as unread nor announced.
  it('a message that comes late, timed before the last one I read, is unread and announced once', () => {
    const conversations: Record<string, any> = { c1: { conversationId: 'c1', otherUserId: 'peer', otherUserName: 'Tom' } };
    let open: string | undefined = 'c1';
    const deps = listDeps(conversations, { getCurrentConversationId: () => open });
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const early = { id: 'm1', senderId: 'peer', text: 'hello', timestamp: minutesAgo(30), receivedAt: Date.now() - 1 };
    const mine = { id: 'm2', senderId: 'me', text: 'are you there?', timestamp: minutesAgo(1) };
    syncConversationMessageSummary('c1', [early, mine], 'me', deps);
    open = undefined;
    syncConversationMessageSummary('c1', [early, mine], 'me', deps);
    expect(conversations.c1.unreadCount).toBe(0);

    const late = { id: 'm3', senderId: 'peer', text: 'written on the train', timestamp: minutesAgo(10), receivedAt: Date.now() + 5 };
    syncConversationMessageSummary('c1', [early, late, mine], 'me', deps);
    expect(conversations.c1.unreadCount).toBe(1);
    expect(deps.showNotification).toHaveBeenCalledTimes(1);
    // After a restart the time it came is not known any more; it stays unread, and quiet.
    const { receivedAt: _receivedAt, ...stored } = late;
    syncConversationMessageSummary('c1', [early, stored, mine], 'me', deps);
    expect(conversations.c1.unreadCount).toBe(1);
    expect(deps.showNotification).toHaveBeenCalledTimes(1);

    open = 'c1';
    syncConversationMessageSummary('c1', [early, stored, mine], 'me', deps);
    open = undefined;
    syncConversationMessageSummary('c1', [early, stored, mine], 'me', deps);
    expect(conversations.c1.unreadCount).toBe(0);
  });

  // Closed before a message was saved and confirmed, the app gets it once more by mail (stage2/29, 2026-12-27).
  it('a message already read stays read, and quiet, when it comes again after a restart (BUG-28)', () => {
    const conversations: Record<string, any> = { c1: { conversationId: 'c1', otherUserId: 'peer', otherUserName: 'Tom' } };
    let open: string | undefined = 'c1';
    const before = listDeps(conversations, { getCurrentConversationId: () => open });
    const at = (id: string, minutes: number, receivedAt?: number) => ({ id, senderId: 'peer', text: id,
      timestamp: new Date(Date.now() - minutes * 60_000).toISOString(), ...(receivedAt ? { receivedAt } : {}) });
    const [m1, m2, m3] = [at('m1', 3, Date.now()), at('m2', 2, Date.now()), at('m3', 1, Date.now())];
    syncConversationMessageSummary('c1', [m1, m2, m3], 'me', before);
    open = undefined;

    const deps = listDeps(conversations, { getCurrentConversationId: () => undefined });
    const again = (message: typeof m1) => ({ ...message, receivedAt: Date.now() + 60_000 });
    const { receivedAt: _receivedAt, ...stored } = m2;
    syncConversationMessageSummary('c1', [stored], 'me', deps); // only this one had been saved
    syncConversationMessageSummary('c1', [again(m1), stored], 'me', deps);
    syncConversationMessageSummary('c1', [again(m1), stored, again(m3)], 'me', deps);
    expect(conversations.c1.unreadCount).toBe(0);
    expect(deps.showNotification).not.toHaveBeenCalled();

    // One that really comes late is still unread and announced.
    syncConversationMessageSummary('c1', [again(m1), stored, again(at('late', 2)), again(m3)], 'me', deps);
    expect(conversations.c1.unreadCount).toBe(1);
    expect(deps.showNotification).toHaveBeenCalledTimes(1);
  });

  it('a re-synced conversation record keeps its thread previews (stage2/69)', () => {
    const conversations: Record<string, any> = {
      c1: { conversationId: 'c1', otherUserId: 'peer', otherUserName: 'Peer', talkId: 'talk-a' },
    };
    const deps = listDeps(conversations);
    syncConversationMessageSummary('c1', [
      { id: 'r', senderId: 'me', text: 'thread reply', talkId: 'talk-a', timestamp: '2026-09-12T01:05:00.000Z' },
      { id: 'd', senderId: 'peer', text: 'direct', timestamp: '2026-09-12T01:06:00.000Z' },
    ], 'me', deps);

    // The Gun conversation record arrives again (match/thread metadata update).
    addNewConversation({ conversationId: 'c1', otherUserId: 'peer', otherUserName: 'Peer', talkId: 'talk-a' }, deps);

    expect(conversations.c1.threadSummaries['talk-a']).toEqual(expect.objectContaining({ lastMessage: 'thread reply' }));
    expect(conversations.c1.unreadCount).toBe(1);
  });
});
