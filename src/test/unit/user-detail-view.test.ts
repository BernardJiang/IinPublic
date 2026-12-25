/**
 * @jest-environment jsdom
 *
 * TODO §I — "Show verified direct links in peer detail without merging Contacts,
 * authorship, reputation, blocks, or Q&A." Covers openPeerDetailView's new
 * isLinkedIdentity-driven badge: rendered only when the dep resolves true, cleared on
 * every open (including a stale in-flight resolution for a peer the user has since
 * navigated away from), and purely informational — it renders no merged data.
 */

import { historyResult } from '../../web/ui/history-result';
import { openPeerDetailView, type UserDetailViewDeps } from '../../web/ui/user-detail-view';
import { uiText } from '../../web/ui/ui-translations';
import { TECHSUPPORT_ROOT_USER_ID, TECHSUPPORT_STAGE_NAME } from '../../shared/techsupport';

describe('openPeerDetailView — linked-identity badge (TODO §I)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div class="peer-detail-overlay" id="peer-detail-overlay" style="display: none;">
        <div class="peer-detail-header">
          <button id="back-from-peer-detail"></button>
          <div id="peer-detail-name"></div>
          <div id="peer-detail-subtitle"></div>
          <button id="peer-send-talks-btn"></button>
          <button id="peer-overflow-btn"></button>
          <div id="peer-overflow-panel"></div>
          <button id="peer-block-user-btn"></button>
        </div>
        <div class="peer-detail-body">
          <div id="peer-context-section"></div>
          <div id="peer-linked-identity-section"></div>
          <div id="peer-stats-section"></div>
          <div id="peer-conversations-section"></div>
          <textarea id="peer-dm-input"></textarea>
          <button id="peer-dm-send-btn"></button>
          <div id="peer-history-controls" style="display:none;"></div>
          <div id="peer-talk-history-list"></div>
          <input type="checkbox" id="peer-auto-mode-checkbox">
        </div>
      </div>
    `;
  });

  function baseDeps(overrides: Partial<UserDetailViewDeps> = {}): UserDetailViewDeps {
    return {
      currentUserId: 'me',
      apiBase: 'http://localhost',
      getMyConversations: () => ({}),
      getMyTalks: () => ({}),
      showConversationDetail: () => {},
      registerTalkForPeer: async () => {},
      isBlockedByMe: () => false,
      setBlocked: async () => {},
      getKnownPeople: () => [],
      getReceivedBlockSignals: () => undefined,
      isSupportContact: () => false,
      isSupportNotificationsMuted: () => false,
      setSupportNotificationsMuted: async () => {},
      sendDirectMessage: async () => {},
      openDirectConversation: () => {},
      getTransportStatus: () => ({ mode: 'direct-p2p' }),
      text: (key) => uiText('en', key),
      formatRelativeTime: () => '',
      formatType: (type) => type,
      formatLanguage: (code) => code,
      ...overrides,
    };
  }

  function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('keeps the peer DM draft during key lookup and after a send error', async () => {
    let rejectSend: (error: Error) => void = () => undefined;
    const sendDirectMessage = jest.fn(() => new Promise<void>((_resolve, reject) => {
      rejectSend = reject;
    }));
    openPeerDetailView('peer-1', 'Peer One', baseDeps({ sendDirectMessage }));
    const input = document.getElementById('peer-dm-input') as HTMLTextAreaElement;
    const button = document.getElementById('peer-dm-send-btn') as HTMLButtonElement;
    input.value = 'hello';
    button.click();
    expect(button.disabled).toBe(false);
    expect(input.value).toBe('');
    document.getElementById('back-from-peer-detail')?.click();
    expect(document.getElementById('peer-detail-overlay')?.style.display).toBe('none');
    rejectSend(new Error('Recipient has no epub published'));
    await flush();
    expect(button.disabled).toBe(false);
    expect(input.value).toBe('hello');
  });

  describe('public profile reads', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const readsDuring = async (peerId: string, name: string): Promise<number> => {
      const getPublicProfileFoundation = jest.fn(async () => null);
      openPeerDetailView(peerId, name, baseDeps({ getPublicProfileFoundation }));
      await jest.advanceTimersByTimeAsync(12_000);
      return getPublicProfileFoundation.mock.calls.length;
    };

    it('reads a missing TechSupport profile once instead of retrying for 8.5 s', async () => {
      expect(await readsDuring(TECHSUPPORT_ROOT_USER_ID, TECHSUPPORT_STAGE_NAME)).toBe(1);
    });

    it('keeps retrying for an ordinary person whose profile may still be arriving', async () => {
      expect(await readsDuring('peer-1', 'Peer One')).toBeGreaterThan(1);
    });
  });

  it('renders the badge when isLinkedIdentity resolves true', async () => {
    const deps = baseDeps({ isLinkedIdentity: async () => true });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-linked-identity-section')!;
    expect(section.innerHTML).toContain('peer-linked-identity-badge');
    expect(section.textContent).toContain(uiText('en', 'peerLinkedIdentityBadge'));
    expect(section.textContent).toContain(uiText('en', 'peerLinkedIdentityNote'));
  });

  it('renders nothing when isLinkedIdentity resolves false', async () => {
    const deps = baseDeps({ isLinkedIdentity: async () => false });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-linked-identity-section')!;
    expect(section.innerHTML).toBe('');
  });

  it('renders nothing when isLinkedIdentity is not provided', async () => {
    const deps = baseDeps();
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-linked-identity-section')!;
    expect(section.innerHTML).toBe('');
  });

  it('clears a previous badge immediately when opening a different peer', async () => {
    const deps = baseDeps({ isLinkedIdentity: async () => true });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    expect(document.getElementById('peer-linked-identity-section')!.innerHTML).not.toBe('');

    const deps2 = baseDeps({ isLinkedIdentity: async () => false });
    openPeerDetailView('peer-2', 'Peer Two', deps2);
    // Reset happens synchronously, before the async isLinkedIdentity check resolves.
    expect(document.getElementById('peer-linked-identity-section')!.innerHTML).toBe('');
    await flush();
    expect(document.getElementById('peer-linked-identity-section')!.innerHTML).toBe('');
  });

  it('discards a stale resolution for a peer the user has since navigated away from', async () => {
    let resolveFirst!: (linked: boolean) => void;
    const firstCheck = new Promise<boolean>((resolve) => { resolveFirst = resolve; });
    const deps = baseDeps({ isLinkedIdentity: () => firstCheck });
    openPeerDetailView('peer-1', 'Peer One', deps);

    // Navigate to a second peer before the first peer's check resolves.
    const deps2 = baseDeps({ isLinkedIdentity: async () => false });
    openPeerDetailView('peer-2', 'Peer Two', deps2);

    // The first (stale) check now resolves true — must NOT paint the badge, since the
    // overlay is showing peer-2, not peer-1.
    resolveFirst(true);
    await flush();
    expect(document.getElementById('peer-linked-identity-section')!.innerHTML).toBe('');
  });
});

describe('openPeerDetailView — scenario 2 build-trust badge (§16)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div class="peer-detail-overlay" id="peer-detail-overlay" style="display: none;">
        <div class="peer-detail-header">
          <button id="back-from-peer-detail"></button>
          <div id="peer-detail-name"></div>
          <div id="peer-detail-subtitle"></div>
          <button id="peer-send-talks-btn"></button>
          <button id="peer-overflow-btn"></button>
          <div id="peer-overflow-panel"></div>
          <button id="peer-block-user-btn"></button>
        </div>
        <div class="peer-detail-body">
          <div id="peer-context-section"></div>
          <div id="peer-linked-identity-section"></div>
          <div id="peer-stats-section"></div>
          <div id="peer-conversations-section"></div>
          <textarea id="peer-dm-input"></textarea>
          <button id="peer-dm-send-btn"></button>
          <div id="peer-history-controls" style="display:none;"></div>
          <div id="peer-talk-history-list"></div>
          <input type="checkbox" id="peer-auto-mode-checkbox">
        </div>
      </div>
    `;
  });

  function baseDeps(overrides: Partial<UserDetailViewDeps> = {}): UserDetailViewDeps {
    return {
      currentUserId: 'me',
      apiBase: 'http://localhost',
      getMyConversations: () => ({}),
      getMyTalks: () => ({}),
      showConversationDetail: () => {},
      registerTalkForPeer: async () => {},
      isBlockedByMe: () => false,
      setBlocked: async () => {},
      getKnownPeople: () => [],
      getReceivedBlockSignals: () => undefined,
      isSupportContact: () => false,
      isSupportNotificationsMuted: () => false,
      setSupportNotificationsMuted: async () => {},
      sendDirectMessage: async () => {},
      openDirectConversation: () => {},
      getTransportStatus: () => ({ mode: 'direct-p2p' }),
      text: (key) => uiText('en', key),
      formatRelativeTime: () => '',
      formatType: (type) => type,
      formatLanguage: (code) => code,
      ...overrides,
    };
  }

  function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('renders an "Official build" badge for official-verified', async () => {
    const deps = baseDeps({ getBuildTrustLabel: () => 'official-verified' });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-stats-section')!;
    expect(section.innerHTML).toContain('peer-build-trust-badge');
    expect(section.querySelector('[data-testid="peer-build-trust-badge"]')?.getAttribute('data-build-trust')).toBe('official-verified');
    expect(section.textContent).toContain(uiText('en', 'buildTrustOfficialVerified'));
  });

  it('renders the officially-signed-unavailable badge text for that label', async () => {
    const deps = baseDeps({ getBuildTrustLabel: () => 'officially-signed-unavailable' });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-stats-section')!;
    expect(section.textContent).toContain(uiText('en', 'buildTrustOfficiallySignedUnavailable'));
  });

  it('renders the community-build badge text for that label', async () => {
    const deps = baseDeps({ getBuildTrustLabel: () => 'community-build' });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-stats-section')!;
    expect(section.textContent).toContain(uiText('en', 'buildTrustCommunityBuild'));
  });

  it('renders no badge at all for unverified-build (the common/default case)', async () => {
    const deps = baseDeps({ getBuildTrustLabel: () => 'unverified-build' });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-stats-section')!;
    expect(section.innerHTML).not.toContain('peer-build-trust-badge');
  });

  it('renders no badge when getBuildTrustLabel is not provided at all', async () => {
    const deps = baseDeps();
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const section = document.getElementById('peer-stats-section')!;
    expect(section.innerHTML).not.toContain('peer-build-trust-badge');
  });

  it('does not retry the known-absent TechSupport public profile', async () => {
    const getPublicProfileFoundation = jest.fn(async () => null);
    const deps = baseDeps({
      isSupportContact: () => true,
      getPublicProfileFoundation,
    });

    openPeerDetailView('support', 'TechSupport', deps);
    await flush();

    expect(getPublicProfileFoundation).toHaveBeenCalledTimes(1);
    expect(document.getElementById('peer-stats-section')?.textContent).not.toContain('Loading relationship stats');
  });

  it('includes the "not a trust signal" tooltip text, distinct from the social-trust badge', async () => {
    const deps = baseDeps({ getBuildTrustLabel: () => 'official-verified' });
    openPeerDetailView('peer-1', 'Peer One', deps);
    await flush();
    const badge = document.querySelector('[data-testid="peer-build-trust-badge"]');
    expect(badge?.getAttribute('title')).toBe(uiText('en', 'buildTrustTooltip'));
  });

  it('shows the initial of a person without a photo, as everywhere else', async () => {
    openPeerDetailView('peer-1', 'nadia', baseDeps());
    await flush();
    expect(document.querySelector('#peer-stats-section .user-avatar')?.textContent).toBe('N');
  });
});

describe('what the person page says about an exchanged Talk', () => {
  const survey = { type: 'survey' };

  it('never calls a survey a match or a mismatch', () => {
    expect(historyResult({ ...survey, direction: 'received', outcome: 'mismatch' })).toBe('answered');
    expect(historyResult({ ...survey, direction: 'received', outcome: 'match' })).toBe('answered');
    expect(historyResult({ ...survey, direction: 'received', outcome: 'pending' })).toBe('pending');
  });

  it('does not tell the author of a survey who answered it', () => {
    for (const outcome of ['match', 'mismatch', 'pending'] as const) {
      expect(historyResult({ ...survey, direction: 'sent', outcome })).toBe('sent');
    }
  });

  it('keeps the outcome of every other Talk', () => {
    expect(historyResult({ type: 'flow', direction: 'received', outcome: 'mismatch' })).toBe('mismatch');
    expect(historyResult({ type: 'tag', direction: 'sent', outcome: 'match' })).toBe('match');
    expect(historyResult({ type: '', direction: 'sent', outcome: 'pending' })).toBe('pending');
  });
});
