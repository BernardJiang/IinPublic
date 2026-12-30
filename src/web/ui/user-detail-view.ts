import { escapeHtml } from './ui-formatters';
import type { PeerRelationshipStats, TalkHistoryItem } from '../../shared/peer-summary-types';
import type { KnownPerson } from '../../shared/types';
import { graphOpenAttrs } from './graph-open';
import { onLongPress } from './long-press';
import { sendMyTalksToPerson, showOffTalksPicker, showSendTalksState, type SendTalksDeps } from './send-talks-to-person';
import { historyResult, historyResultLabel } from './history-result';
import { fillPersonHead } from './person-head';
import type { UiTranslationKey } from './ui-translations';
import {
  exchangeStatsFor,
  localTalkHistoryForPeer,
} from '../services/local-peer-derivation';
import { matchScore } from '../../shared/talk-engine';
import { onExchangesChanged } from '../services/exchange-view';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { renderTransportHtml } from './peer-transport-view';
import { sameTalkIndex, threadTalkIds } from '../services/same-talk';
import { talkTypeWordHtml } from './talk-type-look';
import { similarityCounter } from './tag-graph-view';
import { showBlockConfirmModal, type BlockNotifyResult } from './block-notify-modal';
import { meetsBlockSignalThreshold, type ReceivedBlockSignals } from '../../shared/block-signal';
import { publicProfileFromFoundation } from './public-profile-foundation';

type PublicProfileFoundation = {
  headshot?: string | null;
  languagesJson?: string;
  profileJson?: string;
  interestsJson?: string;
};

export type UserDetailViewDeps = {
  currentUserId: string;
  apiBase: string;
  getMyConversations: () => Record<string, any>;
  getMyTalks: () => Record<string, any>;
  getIncomingTalkClusters?: () => any[];
  getCurrentInterests?: () => Array<{ name?: string; weight?: number; popularity?: number } | string>;
  getProfileLanguages?: () => string[];
  showConversationDetail: (conversationId: string, threadTalkId?: string) => void;
  showNotification?: (message: string, type: 'info') => void;
  registerTalkForPeer: (talkId: string, talkData: any, peerId: string, peerName: string) => Promise<void>;
  isBlockedByMe: (userId: string) => boolean;
  setBlocked: (userId: string, blocked: boolean, notify?: BlockNotifyResult) => Promise<void>;
  /** For the opt-in friend-circle block-notify modal (showBlockConfirmModal, contacts-view.ts). */
  getKnownPeople: () => KnownPerson[];
  /** This viewer's own received friend-circle block signals (src/shared/block-signal.ts) —
   *  purely local, never a network call. Used to show the contact-scoped threshold warning,
   *  distinct from the public reputation.blockCount flag. */
  getReceivedBlockSignals: () => ReceivedBlockSignals | undefined;
  /** Scenario 2 (§16) — identifies build authenticity only, unrelated to this person's
   * trustworthiness/reputation or the age-verification vouching system; see the badge's own
   * tooltip text. Optional: absent for any call site that hasn't wired attestation in yet. */
  getBuildTrustLabel?: () => import('../../shared/official-build-credential').BuildTrustLabel | undefined;
  isSupportContact: (userId: string) => boolean;
  isSupportNotificationsMuted: () => boolean;
  setSupportNotificationsMuted: (muted: boolean) => Promise<void>;
  /** Opens (creating on demand) the pair's DM conversation (C4b). Optional talkId (TODO §O)
   *  scopes the newly-created conversation's active thread to that talk from the first message. */
  openDirectConversation: (peerId: string, peerName: string, talkId?: string) => void;
  /** Switches to the Talks tab and opens #creator-replies-panel scoped to this one talk —
   *  only offered for 'sent' history items, since only talks I authored have a full
   *  responder list available locally. */
  openTalkResponses?: (talkId: string, talkTitle: string) => void;
  /** The page's first row: picture, relationship, how alike; opens Relationship & Credit. */
  renderPeerContext?: (container: HTMLElement, peerId: string, peerName: string) => void;
  /** What we share: tags in common, our Talks, where we met. */
  renderPeerTags?: (container: HTMLElement, peerId: string, peerName: string) => void;
  getTransportStatus: () => {
    mode: string;
    fallbackReason?: string | null;
    lastHealthyAt?: string | null;
  };
  text: (key: UiTranslationKey) => string;
  formatRelativeTime: (date: Date) => string;
  formatType: (type: string) => string;
  formatLanguage: (code: string) => string;
  getPublicProfileFoundation?: (userId: string) => Promise<PublicProfileFoundation | null>;
  /** Resolves the peer's CURRENT stage name from the live graph (self-heals stale records). */
  resolvePeerStageName?: (userId: string) => Promise<string | null>;
  /**
   * TODO §I — does the viewer have a verified, mutual `LINK_IDENTITY` edge to this peer's
   * SEA identity (i.e. this "peer" is actually one of the viewer's own linked
   * devices/installations)? v1 semantics (docs/architecture/identity-v1-semantics.md):
   * direct mutual links only, no transitive cluster or merged data — this is purely
   * informational display, never a signal to combine Contacts, blocks, reputation,
   * conversations, or Q&A across the two identities.
   */
  isLinkedIdentity?: (peerId: string) => Promise<boolean>;
  knownPerson?: KnownPerson;
};

type FilterMode = 'all' | 'sent' | 'received';
type OutcomeFilterMode = 'all' | 'match' | 'mismatch';

/** Module-level state for the currently-open peer detail view. */
let currentState: {
  peerId: string;
  peerName: string;
  deps: UserDetailViewDeps;
  history: TalkHistoryItem[];
  filter: FilterMode;
  outcomeFilter: OutcomeFilterMode;
} | null = null;

function format(deps: UserDetailViewDeps, key: UiTranslationKey, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (label, [placeholder, value]) => label.replace(`{${placeholder}}`, String(value)),
    deps.text(key),
  );
}

function renderPeerShellCopy(deps: UserDetailViewDeps): void {
  const textBySelector: Array<[string, UiTranslationKey]> = [
    ['#peer-talk-history-title', 'peerTalkHistory'],
    ['.peer-filter-tab[data-filter="sent"]', 'sent'],
    ['.peer-filter-tab[data-filter="received"]', 'received'],
    ['.peer-outcome-tab[data-outcome="match"]', 'match'],
    ['.peer-outcome-tab[data-outcome="mismatch"]', 'mismatch'],
    ['#peer-more-title', 'peerMoreAbout'],
  ];
  for (const [selector, key] of textBySelector) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element) element.textContent = deps.text(key);
  }
  const back = document.getElementById('back-from-peer-detail');
  if (back) {
    back.textContent = '‹';
    back.title = deps.text('back');
  }
  const sendTalks = document.getElementById('peer-send-talks-btn');
  if (sendTalks) {
    showSendTalksState(sendTalks, '📤', deps.text('peerSendMyTalks'));
  }
}

export function openPeerDetailView(
  peerId: string,
  peerName: string,
  deps: UserDetailViewDeps,
): void {
  currentState = { peerId, peerName, deps, history: [], filter: 'all', outcomeFilter: 'all' };

  const overlay = document.getElementById('peer-detail-overlay');
  if (!overlay) return;
  // The same person drawn again (a new nickname) keeps what was open; another starts closed.
  if (overlay.dataset.peerId !== peerId) document.getElementById('peer-more')?.removeAttribute('open');
  overlay.dataset.peerId = peerId;
  renderPeerShellCopy(deps);

  // Set header
  const nameEl = document.getElementById('peer-detail-name');
  if (nameEl) nameEl.textContent = getPrimaryDisplayName(peerName, deps.knownPerson);
  const subtitleEl = document.getElementById('peer-detail-subtitle');
  if (subtitleEl) subtitleEl.textContent = buildLoadingSubtitle(peerName, deps);

  // Self-heal a stale header name: the opener passes the best locally-known name,
  // which can be a placeholder (User<id>) captured before the peer's profile synced.
  // Resolve the live stage name and patch the header in place.
  if (deps.resolvePeerStageName) {
    void deps.resolvePeerStageName(peerId).then((liveName) => {
      if (!liveName || liveName === peerName) return;
      if (!currentState || currentState.peerId !== peerId) return;
      currentState.peerName = liveName;
      const liveNameEl = document.getElementById('peer-detail-name');
      if (liveNameEl) liveNameEl.textContent = getPrimaryDisplayName(liveName, deps.knownPerson);
    });
  }

  // Reset sections
  const statsEl = document.getElementById('peer-stats-section');
  if (statsEl) statsEl.innerHTML = `<div style="padding:12px;color:var(--text-tertiary);text-align:center;">${deps.text('peerLoadingStats')}</div>`;
  const historyEl = document.getElementById('peer-talk-history-list');
  if (historyEl) historyEl.innerHTML = `<div style="padding:12px;color:var(--text-tertiary);text-align:center;">${deps.text('peerLoadingHistory')}</div>`;
  const historyControls = document.getElementById('peer-history-controls');
  if (historyControls) historyControls.style.display = 'none';
  const contextEl = document.getElementById('peer-context-section');
  if (contextEl) {
    contextEl.innerHTML = '';
    deps.renderPeerContext?.(contextEl, peerId, peerName);
  }
  const tagsEl = document.getElementById('peer-tags-place');
  if (tagsEl) {
    tagsEl.innerHTML = '';
    deps.renderPeerTags?.(tagsEl, peerId, peerName);
  }

  // TODO §I — verified-link badge, informational only (see UserDetailViewDeps.isLinkedIdentity's
  // own doc comment). Reset first so a stale badge never survives a switch to a different peer;
  // async-checked and guarded against a stale response landing after the overlay moved on,
  // matching resolvePeerStageName's own pattern above.
  const linkedIdentityEl = document.getElementById('peer-linked-identity-section');
  if (linkedIdentityEl) linkedIdentityEl.innerHTML = '';
  if (deps.isLinkedIdentity) {
    void deps.isLinkedIdentity(peerId).then((linked) => {
      if (!linked) return;
      if (!currentState || currentState.peerId !== peerId) return;
      const el = document.getElementById('peer-linked-identity-section');
      if (!el) return;
      el.innerHTML = `
        <div class="peer-linked-identity-badge" data-testid="peer-linked-identity-badge"
             style="margin:8px 16px;padding:10px 12px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-subtle);">
          <div style="font-weight:700;">${escapeHtml(deps.text('peerLinkedIdentityBadge'))}</div>
          <div style="font-size:0.85em;color:var(--text-tertiary);margin-top:4px;">${escapeHtml(deps.text('peerLinkedIdentityNote'))}</div>
        </div>
      `;
    }).catch(() => { /* best effort — never block peer detail on this */ });
  }

  overlay.style.display = 'flex';

  // Back button
  const backBtn = document.getElementById('back-from-peer-detail');
  if (backBtn) {
    const fresh = backBtn.cloneNode(true) as HTMLElement;
    backBtn.replaceWith(fresh);
    fresh.addEventListener('click', () => closePeerDetailView());
  }

  // ⋯ overflow menu (destructive actions live here — redesign §5)
  const overflowBtn = document.getElementById('peer-overflow-btn');
  const overflowPanel = document.getElementById('peer-overflow-panel');
  if (overflowBtn && overflowPanel) {
    const fresh = overflowBtn.cloneNode(true) as HTMLElement;
    overflowBtn.replaceWith(fresh);
    overflowPanel.classList.remove('open');
    fresh.addEventListener('click', (event) => {
      event.stopPropagation();
      overflowPanel.classList.toggle('open');
    });
  }

  bindHistoryFilters();

  // Send-my-talks button
  const sendBtn = document.getElementById('peer-send-talks-btn');
  if (sendBtn) {
    const fresh = sendBtn.cloneNode(true) as HTMLButtonElement;
    sendBtn.replaceWith(fresh);
    fresh.disabled = deps.isBlockedByMe(peerId);
    const send = (): SendTalksDeps => ({ ...deps, sent: () => { if (currentState?.peerId === peerId) void fetchAndRenderHistory(peerId, deps); } });
    // Tapped: everything new with Broadcast on. Held: pick among those with Broadcast off.
    onLongPress(fresh, () => showOffTalksPicker(peerId, currentState?.peerName || peerName, send()));
    fresh.addEventListener('click', () => void sendMyTalksToPerson(peerId, currentState?.peerName || peerName, send(), fresh));
  }

  const blockBtn = document.getElementById('peer-block-user-btn');
  if (blockBtn) {
    const fresh = blockBtn.cloneNode(true) as HTMLElement;
    blockBtn.replaceWith(fresh);
    const supportContact = deps.isSupportContact(peerId);
    const supportMuted = supportContact && deps.isSupportNotificationsMuted();
    const blockLabel = deps.text(
      supportContact
        ? (supportMuted ? 'contactUnmuteSupport' : 'contactMuteSupport')
        : (deps.isBlockedByMe(peerId) ? 'contactUnblockUser' : 'contactBlockUser'),
    );
    fresh.innerHTML = `<span class="app-bar-btn-icon">${supportContact ? '🔕' : '🚫'}</span><span class="app-bar-btn-label">${escapeHtml(blockLabel)}</span>`;
    fresh.addEventListener('click', async () => {
      document.getElementById('peer-overflow-panel')?.classList.remove('open');
      if (supportContact) {
        await deps.setSupportNotificationsMuted(!supportMuted);
      } else {
        const nextBlocked = !deps.isBlockedByMe(peerId);
        const decision = nextBlocked
          ? await showBlockConfirmModal({
              getKnownPeople: deps.getKnownPeople,
              isBlockedByMe: deps.isBlockedByMe,
              escapeHtml,
              text: deps.text,
            })
          : {};
        if (!decision) return;
        await deps.setBlocked(peerId, nextBlocked, decision.notify);
      }
      closePeerDetailView();
    });
  }

  // Load data
  fetchAndRenderStats(peerId, peerName, deps);
  fetchAndRenderHistory(peerId, deps);
  // An exchange recorded while the page is open (an answer that completes after the tap) shows.
  stopHistoryWatch?.();
  stopHistoryWatch = onExchangesChanged(() => {
    if (currentState?.peerId === peerId) void fetchAndRenderHistory(peerId, deps);
  });
}

/** Sent / Received and Match / Mismatch: one of each at most; a second tap shows all again. */
function bindHistoryFilters(): void {
  const bind = (selector: string, read: (button: HTMLElement) => string, apply: (value: string) => void): void => {
    document.querySelectorAll<HTMLElement>(selector).forEach((button) => {
      const fresh = button.cloneNode(true) as HTMLElement;
      button.replaceWith(fresh);
      fresh.setAttribute('aria-pressed', 'false');
      fresh.addEventListener('click', () => {
        const on = fresh.getAttribute('aria-pressed') !== 'true';
        document.querySelectorAll(selector).forEach((other) => other.setAttribute('aria-pressed', String(on && other === fresh)));
        apply(on ? read(fresh) : 'all');
        renderHistory();
      });
    });
  };
  bind('.peer-filter-tab', (button) => button.dataset.filter || 'all', (value) => { if (currentState) currentState.filter = value as FilterMode; });
  bind('.peer-outcome-tab', (button) => button.dataset.outcome || 'all', (value) => { if (currentState) currentState.outcomeFilter = value as OutcomeFilterMode; });
}

/** Whose person page is on screen, if any. */
export function shownPeerDetailId(): string | null {
  const overlay = document.getElementById('peer-detail-overlay');
  if (!currentState || !overlay || getComputedStyle(overlay).display === 'none') return null;
  return currentState.peerId;
}

export function closePeerDetailView(): void {
  const overlay = document.getElementById('peer-detail-overlay');
  if (overlay) overlay.style.display = 'none';
  currentState = null;
  stopHistoryWatch?.();
  stopHistoryWatch = null;
}

let stopHistoryWatch: (() => void) | null = null;

/** Server-authoritative block edges for disabling Send My Talks (matches register-receivers / delivery). */
type PeerBlockStatus = { eitherBlocked: boolean; blocked: boolean; blockedBy: boolean };

async function readPeerBlockStatus(
  peerId: string,
  deps: UserDetailViewDeps,
): Promise<PeerBlockStatus> {
  if (deps.isSupportContact(peerId)) {
    return { eitherBlocked: false, blocked: false, blockedBy: false };
  }
  // Bounded: on a phone the node asks the hub too, and an unanswered call left the whole view
  // on "Loading…" (stats, profile and matched threads all wait on this).
  const ac = new AbortController();
  const timeoutId = window.setTimeout(() => ac.abort(), 5_000);
  try {
    const r = await fetch(
      `${deps.apiBase}/api/users/${encodeURIComponent(deps.currentUserId)}/block-status/${encodeURIComponent(peerId)}`,
      { signal: ac.signal },
    );
    if (r.ok) {
      const s = (await r.json()) as { eitherBlocked?: boolean; blocked?: boolean; blockedBy?: boolean };
      return {
        eitherBlocked: Boolean(s.eitherBlocked || s.blocked || s.blockedBy),
        blocked: Boolean(s.blocked),
        blockedBy: Boolean(s.blockedBy),
      };
    }
  } catch {
    /* fall through */
  } finally {
    window.clearTimeout(timeoutId);
  }
  const blocked = deps.isBlockedByMe(peerId);
  return { eitherBlocked: blocked, blocked, blockedBy: false };
}

async function applySendButtonFromBlockStatus(
  peerId: string,
  deps: UserDetailViewDeps,
  status?: PeerBlockStatus,
): Promise<void> {
  const sendBtn = document.getElementById('peer-send-talks-btn') as HTMLButtonElement | null;
  if (!sendBtn) return;
  const resolved = status || await readPeerBlockStatus(peerId, deps);
  sendBtn.disabled = resolved.eitherBlocked;
}

// fetchPeerDetailWithTimeout, renderBlockedPeerDetail, isPeerDetailBlocked, and
// publicUserHasProfileFoundation removed — no longer needed after P0 step 5.

async function readPublicProfileFoundation(peerId: string, deps: UserDetailViewDeps): Promise<any | null> {
  if (!deps.getPublicProfileFoundation) return null;
  const read = deps.getPublicProfileFoundation;
  const readOnce = (): Promise<PublicProfileFoundation | null> => Promise.race([
    read(peerId).catch(() => null),
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1_500)),
  ]);
  // A person's profile can still be arriving, so it is worth retrying. Support profiles usually
  // do not exist; read once in case one is present, but do not spend another 8.5 s polling for it.
  let foundation = await readOnce();
  if (!deps.isSupportContact(peerId) && peerId !== TECHSUPPORT_ROOT_USER_ID) {
    const deadline = Date.now() + 8_500;
    while (!foundation && Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      foundation = await readOnce();
    }
  }
  if (!foundation) return null;
  return publicProfileFromFoundation(foundation);
}

/** This person's exchange counts, by direction, each Talk once (OPEN-88; `exchangeStatsFor`). */
function computeLocalStats(peerId: string): PeerRelationshipStats {
  return exchangeStatsFor(peerId);
}

async function fetchAndRenderStats(peerId: string, peerName: string, deps: UserDetailViewDeps): Promise<void> {
  const statsEl = document.getElementById('peer-stats-section');
  // Still this person's page? A slow read must not paint over someone else's.
  const stillShown = (): boolean => shownPeerDetailId() === peerId;
  try {
    // P0 step 5: relationship stats derived locally — no server call. Shown at once: the block
    // status (hub, up to 5 s) and the public profile (up to 8.5 s of retries) used to keep the
    // whole section on "Loading…" (gui-responsiveness-audit.md).
    const stats = computeLocalStats(peerId);
    const render = (publicUser: any): void => {
      if (!stillShown()) return;
      const subtitleEl = document.getElementById('peer-detail-subtitle');
      if (subtitleEl) subtitleEl.textContent = buildStatsSubtitle(peerName, stats, deps);
      if (statsEl) {
        fillPersonHead({
          name: getPrimaryDisplayName(peerName, deps.knownPerson), text: deps.text,
          headshot: String(publicUser?.headshot || '').trim(), alike: alikePercent(peerId, publicUser, deps),
        });
        statsEl.innerHTML = renderProfileHtml(publicUser, deps, peerId) +
          renderTransportHtml(deps) +
          renderStatsHtml(peerId, getPrimaryDisplayName(peerName, deps.knownPerson), stats, deps);
        // A warning from my own contacts is seen without a tap.
        if (statsEl.querySelector('.peer-contact-block-warning')) document.getElementById('peer-more')?.setAttribute('open', '');
      }
    };
    render(null);
    renderMatchedConversations(peerId, deps);

    // Public profile still fetched from Gun (local Gun cache, not a REST endpoint).
    const profileRead = readPublicProfileFoundation(peerId, deps).catch(() => null);
    const blockStatus = await readPeerBlockStatus(peerId, deps);
    if (!stillShown()) return;
    if (blockStatus.blockedBy) {
      const subtitleEl = document.getElementById('peer-detail-subtitle');
      if (subtitleEl) subtitleEl.textContent = `${peerName} · blocked`;
      if (statsEl) {
        // A block is not something to hide behind a tap.
        document.getElementById('peer-more')?.setAttribute('open', '');
        statsEl.innerHTML = `<div style="padding:12px;color:var(--text-tertiary);">${deps.text('contactProfileUnavailable')} ${deps.text('peerBlockedDetail')}</div>`;
      }
      await applySendButtonFromBlockStatus(peerId, deps, blockStatus);
      return;
    }
    await applySendButtonFromBlockStatus(peerId, deps, blockStatus);
    const publicUser = await profileRead;
    if (publicUser) render(publicUser);
  } catch {
    if (statsEl && stillShown()) statsEl.innerHTML = `<div style="padding:12px;color:var(--danger);">${deps.text('peerStatsUnavailable')}</div>`;
    await applySendButtonFromBlockStatus(peerId, deps);
  }
}

// renderStatsUnavailableHtml removed — P0 step 5 uses inline error handling.

function interestNames(list: unknown): string[] {
  return (Array.isArray(list) ? list : [])
    .map((interest) => String(typeof interest === 'string' ? interest : interest?.name || '').trim()).filter(Boolean);
}

/**
 * The same "% alike" as Contacts and Nearby (tags we both like); typed interests only when no tag
 * is shared; no number at all when there is nothing to compare.
 */
function alikePercent(peerId: string, publicUser: any, deps: UserDetailViewDeps): number | null {
  const alike = similarityCounter()(peerId);
  if (alike.shared > 0) return Math.round(alike.score * 100);
  const mine = interestNames(deps.getCurrentInterests?.());
  const theirs = interestNames(publicUser?.interests);
  if (!mine.length || !theirs.length) return null;
  return Math.min(100, Math.round((matchScore(mine, theirs) / Math.max(mine.length, theirs.length)) * 100));
}

function renderProfileHtml(publicUser: any, deps: UserDetailViewDeps, peerId: string): string {
  const languages = Array.isArray(publicUser?.languages) ? publicUser.languages.filter(Boolean) : [];
  const ownLanguages = new Set(
    (deps.getProfileLanguages?.() || []).map((code) => String(code).trim().toLowerCase()).filter(Boolean),
  );
  const languageLabels = languages.map((code: string) => {
    const language = deps.formatLanguage(code);
    return ownLanguages.has(String(code).trim().toLowerCase())
      ? format(deps, 'contactSharedLanguage', { language })
      : language;
  });
  const interests = interestNames(publicUser?.interests);
  const profile = Array.isArray(publicUser?.profile) ? publicUser.profile.filter((qa: any) => qa?.question && qa?.answer) : [];
  const ownKeys = new Set(interestNames(deps.getCurrentInterests?.()).map((interest) => interest.toLowerCase()));
  const sharedInterests = interests.filter((interest: string) => ownKeys.has(interest.toLowerCase()));
  // Friend-circle block signal (src/shared/block-signal.ts) — entirely local, distinct from
  // the public reputation.blockCount flag above: this only reflects THIS viewer's own
  // contacts, never visible to anyone else, and makes no network call.
  const showsContactBlockWarning = meetsBlockSignalThreshold(deps.getReceivedBlockSignals(), peerId);
  const contactBlockWarningHtml = showsContactBlockWarning
    ? `<div class="peer-contact-block-warning" data-testid="peer-contact-block-warning" title="${escapeHtml(deps.text('contactCircleBlockWarningTitle'))}" style="margin-top:8px;padding:8px 10px;border:1px solid var(--warning-border);border-radius:8px;background:var(--warning-soft);color:var(--text-primary);font-size:0.85em;">
        ⚠ ${escapeHtml(deps.text('contactCircleBlockWarning'))}
      </div>`
    : '';
  // Scenario 2 (§16): a bare software-authenticity label, never a social-trust signal — the
  // tooltip says so explicitly so it's never confused with reputation/age-verification. Silent
  // for 'unverified-build' (the default/common case for now) rather than flagging most peers as
  // suspicious just because this feature is new.
  const buildTrustLabel = deps.getBuildTrustLabel?.();
  const buildTrustBadgeHtml = buildTrustLabel && buildTrustLabel !== 'unverified-build'
    ? `<div class="peer-build-trust-badge" data-testid="peer-build-trust-badge" data-build-trust="${escapeHtml(buildTrustLabel)}" title="${escapeHtml(deps.text('buildTrustTooltip'))}" style="margin-top:8px;padding:4px 10px;border-radius:10px;display:inline-block;font-size:0.8em;${
        buildTrustLabel === 'official-verified'
          ? 'border:1px solid var(--success-border,var(--border));background:var(--success-soft,var(--bg-subtle));color:var(--text-primary);'
          : 'border:1px solid var(--border);background:var(--bg-subtle);color:var(--text-secondary);'
      }">
        ${buildTrustLabel === 'official-verified' ? '✓ ' : ''}${escapeHtml(deps.text(
          buildTrustLabel === 'official-verified'
            ? 'buildTrustOfficialVerified'
            : buildTrustLabel === 'officially-signed-unavailable'
              ? 'buildTrustOfficiallySignedUnavailable'
              : 'buildTrustCommunityBuild',
        ))}
      </div>`
    : '';
  const answers = profile.slice(0, 4).map((qa: any) => `
        <div class="peer-profile-answer"><span>${escapeHtml(String(qa.question))}</span><b>${escapeHtml(String(qa.answer))}</b></div>`).join('');
  const line = (label: string, value: string): string => `<div>${label}: ${escapeHtml(value)}</div>`;
  return `
    <div class="peer-profile contact-public-profile-summary">
      <div class="peer-section-title">${deps.text('publicProfile')}</div>
      <div class="contact-profile-languages">${deps.text('languagesLabel')}: ${escapeHtml(languageLabels.length > 0 ? languageLabels.join(', ') : deps.text('notListed'))}</div>
      ${interests.length > 0 ? line(deps.text('interestsLabel'), interests.join(', ')) : ''}
      ${sharedInterests.length > 0 ? `<div class="peer-shared-tags"><strong>Shared tags</strong><span>${escapeHtml(sharedInterests.join(', '))}</span></div>` : ''}
      ${contactBlockWarningHtml}
      ${buildTrustBadgeHtml}
      ${answers || `<div class="peer-profile-empty">${deps.text('noPublicProfile')}</div>`}
    </div>
  `;
}

function renderStatsHtml(peerId: string, peerName: string, stats: PeerRelationshipStats, deps: UserDetailViewDeps): string {
  // Each number leads to the Talks it counts (UI-19).
  const talks = (label: string, count: number, which: { direction?: 'sent' | 'received'; outcome?: 'match' } = {}): string => (count > 0
    ? ` ${graphOpenAttrs({ to: 'personTalks', id: peerId, label: [peerName, label].filter(Boolean).join(' · '), ...which })}`
    : '');
  const matched = deps.text('peerMatch');
  const tile = (label: string, count: number, open: string, sub = ''): string => `
      <div class="peer-stat-card"${open}>
        <div class="peer-stat-value">${count}</div>
        <div class="peer-stat-label">${label}</div>
        ${sub}
      </div>`;
  const matchedOf = (count: number, direction: 'sent' | 'received', label: string): string => (count > 0
    ? `<div class="peer-stat-sub"${talks(`${label} · ${matched}`, count, { direction, outcome: 'match' })}>${format(deps, 'peerMatchedCount', { count })}</div>`
    : '');
  // Four figures in one row; the relationship, the name and the tags are above.
  return `
    <div class="peer-stats-grid">
      ${tile(deps.text('navTalks'), stats.totalTalks, talks('', stats.totalTalks))}
      ${tile(deps.text('sent'), stats.sent.talks, talks(deps.text('sent'), stats.sent.talks, { direction: 'sent' }), matchedOf(stats.sent.matches, 'sent', deps.text('sent')))}
      ${tile(deps.text('received'), stats.received.talks, talks(deps.text('received'), stats.received.talks, { direction: 'received' }), matchedOf(stats.received.matches, 'received', deps.text('received')))}
      ${tile(deps.text('repliesMatches'), stats.mutualMatchedTalks, talks(matched, stats.mutualMatchedTalks, { outcome: 'match' }))}
    </div>
  `;
}

/** My nickname when I gave one, else the stage name; the line below the name then has the stage name. */
function getPrimaryDisplayName(stageName: string, knownPerson?: KnownPerson): string {
  return String(knownPerson?.nickname || '').trim() || String(stageName || 'Unknown').trim() || 'Unknown';
}

function buildLoadingSubtitle(stageName: string, deps: UserDetailViewDeps): string {
  const nickname = String(deps.knownPerson?.nickname || '').trim();
  const baseStageName = String(stageName || 'Unknown').trim() || 'Unknown';
  if (nickname && nickname.toLowerCase() !== baseStageName.toLowerCase()) {
    return `${format(deps, 'peerStageName', { name: baseStageName })} · ${deps.text('loading')}`;
  }
  return deps.text('loading');
}

function buildStatsSubtitle(stageName: string, stats: PeerRelationshipStats, deps: UserDetailViewDeps): string {
  const nickname = String(deps.knownPerson?.nickname || '').trim();
  const baseStageName = String(stageName || 'Unknown').trim() || 'Unknown';
  const parts: string[] = [];
  if (nickname && nickname.toLowerCase() !== baseStageName.toLowerCase()) {
    parts.push(format(deps, 'peerStageName', { name: baseStageName }));
  }
  const stageLine = stats.totalTalks === 0
    ? deps.text('stranger')
    : format(deps, stats.totalTalks === 1 ? 'peerTalkExchangedOne' : 'peerTalksExchangedCount', { count: stats.totalTalks });
  parts.push(stageLine);
  // Which way they went: no longer on the person's row (UI-14).
  if (stats.totalTalks > 0) parts.push(`↑${stats.sent.talks} ↓${stats.received.talks}`);
  return parts.join(' · ');
}

/** Re-render the messaging area of an open ⟨User⟩ layout (badges/snippets refresh). */
export function refreshPeerThreadList(): void {
  if (!currentState) return;
  if (threadListPress) { threadListPress.redraw = true; return; }
  renderMatchedConversations(currentState.peerId, currentState.deps);
}

/**
 * A row under the finger or the mouse button. Redrawn between press and release it was gone, and the
 * browser sent no click: a tap while a message came in did nothing (BUG-29). The redraw waits for the
 * release, and for a press whose release never comes (outside the window) two seconds.
 */
let threadListPress: { redraw: boolean } | null = null;

function holdRedrawWhilePressed(section: HTMLElement): void {
  if (section.dataset.holdsRedraw) return;
  section.dataset.holdsRedraw = '1';
  section.addEventListener('pointerdown', () => {
    const press = threadListPress = { redraw: false };
    const release = (): void => {
      clearTimeout(timer);
      for (const type of ['pointerup', 'pointercancel']) window.removeEventListener(type, afterClick, true);
      if (threadListPress !== press) return;
      threadListPress = null;
      if (press.redraw) refreshPeerThreadList();
    };
    // The click comes right after the release.
    const afterClick = (): void => { setTimeout(release, 0); };
    const timer = setTimeout(release, 2_000);
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, afterClick, true);
  });
}

/**
 * The messaging area of the shared ⟨User⟩ layout (redesign §5): an email-style
 * thread list — the pair's DM thread first, then one row per matched talk — each
 * row showing title, latest-reply snippet, timestamp, and an unread badge.
 * Conversations are one-per-pair (`conv_pair_…`); per-talk threads are scoped by
 * `conversationId + talkId` (message `talkId` field). Opening a row pushes the
 * ⟨Thread⟩/⟨Conv⟩ page on top of the User layout (rule N2); the layout stays open
 * underneath so back returns here.
 */
function renderMatchedConversations(peerId: string, deps: UserDetailViewDeps): void {
  const section = document.getElementById('peer-conversations-section');
  if (!section) return;
  holdRedrawWhilePressed(section);

  const conversations = deps.getMyConversations();
  // When TechSupport is on either side of this pairing (peerId is TechSupport, or I'm
  // TechSupport looking at an ordinary user's page), the pair's real conversation is always
  // the dedicated support-channel record — never a plain conv_pair_ entry. Requiring
  // supportChannel === true here matters when a stale conv_pair_ record for the same peerId
  // already exists (e.g. from before this routing was fixed): without this guard, whichever
  // entry Object.entries happens to enumerate first would win, silently reusing the broken,
  // disconnected conversation instead of falling through to openDirectConversation's
  // deterministic conv_support_ id below.
  const involvesTechSupport =
    peerId === TECHSUPPORT_ROOT_USER_ID || deps.currentUserId === TECHSUPPORT_ROOT_USER_ID;
  const pairEntry = Object.entries(conversations).find(
    ([, c]: [string, any]) => c.otherUserId === peerId && (!involvesTechSupport || c.supportChannel === true),
  );
  const convId = pairEntry?.[0] || '';
  const conv: any = pairEntry?.[1] || null;
  const summaries: Record<string, { lastMessage?: string; lastMessageTime?: string; unreadCount?: number }> =
    conv?.threadSummaries && typeof conv.threadSummaries === 'object' ? conv.threadSummaries : {};

  const listedTalkIds: string[] = Array.isArray(conv?.relatedTalkIds)
    ? conv.relatedTalkIds.filter((id: unknown) => id && id !== 'direct')
    : (conv?.talkId && conv.talkId !== 'direct' ? [String(conv.talkId)] : []);

  const myTalks = deps.getMyTalks();
  const peerName = currentState?.peerName || '';
  const same = sameTalkIndex(myTalks, deps.getIncomingTalkClusters?.());
  const relatedTalkIds = threadTalkIds(listedTalkIds, same, (id) => !!summaries[id]?.lastMessage);
  const exchangedTitles = new Map(localTalkHistoryForPeer(peerId, conversations, myTalks, '')
    .map((item) => [item.talkId, item.title] as const));

  const threadRow = (
    talkKey: string,
    title: string,
    testid: string,
    summary: { lastMessage?: string; lastMessageTime?: string; unreadCount?: number },
  ): string => {
    const lastMsg = summary?.lastMessage
      ? escapeHtml(String(summary.lastMessage).slice(0, 60))
      : deps.text('peerStartChatting');
    const timeLabel = summary?.lastMessageTime
      ? deps.formatRelativeTime(new Date(summary.lastMessageTime))
      : '';
    const unread = Number(summary?.unreadCount || 0) || 0;
    const unreadBadge = unread > 0
      ? `<span class="thread-unread-badge" data-unread-count="${unread}">${unread > 99 ? '99+' : unread}</span>`
      : '';
    return `
      <div class="peer-thread-item" data-testid="${testid}" data-conv-id="${escapeHtml(convId)}" data-talk-id="${escapeHtml(talkKey)}" role="button" tabindex="0">
        <div class="peer-thread-main">
          <div class="peer-thread-title">${escapeHtml(title)}</div>
          <div class="peer-thread-snippet">${lastMsg}</div>
        </div>
        <div class="peer-thread-side">
          <span class="peer-thread-time">${escapeHtml(timeLabel)}</span>
          ${unreadBadge}
        </div>
      </div>
    `;
  };

  const dmSummary = summaries['direct'] || {
    lastMessage: conv?.lastMessage || '',
    lastMessageTime: conv?.lastMessageTime || '',
    unreadCount: 0,
  };
  const dmRow = conv
    ? threadRow('direct', deps.text('peerDirectMessages'), 'dm-thread-entry', dmSummary)
    : `
      <div class="peer-thread-item peer-thread-new-dm" data-testid="dm-thread-entry" data-talk-id="direct" role="button" tabindex="0">
        <div class="peer-thread-main">
          <div class="peer-thread-title">${escapeHtml(deps.text('peerDirectMessages'))}</div>
          <div class="peer-thread-snippet">${deps.text('peerStartChatting')}</div>
        </div>
        <div class="peer-thread-side"><span style="color:var(--text-tertiary);">›</span></div>
      </div>
    `;

  const sortedTalkIds = [...relatedTalkIds].sort((a, b) => {
    const at = new Date(summaries[a]?.lastMessageTime || 0).getTime();
    const bt = new Date(summaries[b]?.lastMessageTime || 0).getTime();
    return bt - at;
  });
  // A Talk we wrote about is a row with its last message; the others are only named, side by side
  // (UI-9). The latest few; the rest open on a tap, so the page below stays within reach.
  const threads = sortedTalkIds.map((talkId) => {
    const title = String(same.titleOf(talkId) || exchangedTitles.get(talkId) || deps.text('peerTalkFallback'));
    const written = !!summaries[talkId]?.lastMessage;
    return { written, html: written
      ? threadRow(talkId, title, 'matched-talk-thread', summaries[talkId]!)
      : `<span class="peer-thread-item peer-thread-chip" data-testid="matched-talk-thread" data-conv-id="${escapeHtml(convId)}" data-talk-id="${escapeHtml(talkId)}" role="button" tabindex="0" title="${escapeHtml(deps.text('peerStartChatting'))}">${escapeHtml(title)}</span>` };
  });
  const listOf = (written: boolean, few: number): string => {
    const all = threads.filter((thread) => thread.written === written).map((thread) => thread.html);
    const more = all.length > few
      ? `<details class="peer-more-threads"><summary>${escapeHtml(format(deps, 'peerMoreThreads', { count: all.length - few }))}</summary>${all.slice(few).join('')}</details>`
      : '';
    return all.slice(0, few).join('') + more;
  };

  section.innerHTML = `
    <div class="peer-thread-list" id="peer-conv-list">
      ${dmRow}
      ${sortedTalkIds.length > 0 ? `<div class="peer-thread-group-label">${format(deps, 'peerConversations', { count: sortedTalkIds.length })}</div>` : ''}
      ${listOf(true, 3)}<div class="peer-thread-chips">${listOf(false, 9)}</div>
    </div>
  `;

  section.querySelectorAll<HTMLElement>('.peer-thread-item').forEach((row) => {
    row.addEventListener('click', () => {
      const rowConvId = row.dataset.convId;
      const talkKey = row.dataset.talkId || 'direct';
      if (rowConvId) {
        // Keep the User layout open underneath — back from the thread lands here (N2).
        deps.showConversationDetail(rowConvId, talkKey === 'direct' ? undefined : talkKey);
      } else {
        deps.openDirectConversation(peerId, peerName);
      }
    });
  });
}

async function fetchAndRenderHistory(peerId: string, deps: UserDetailViewDeps): Promise<void> {
  // P0 step 5: history derived from local stores only — no server call.
  const fallbackTitle = deps.text('peerTalkFallback');
  const localItems = localTalkHistoryForPeer(
    peerId,
    deps.getMyConversations(),
    deps.getMyTalks(),
    fallbackTitle,
    deps.getIncomingTalkClusters?.(),
  );
  // Convert LocalTalkHistoryItem → TalkHistoryItem (add missing fields with safe defaults)
  const history: TalkHistoryItem[] = localItems.map((item) => ({
    talkId: item.talkId,
    identityKey: item.identityKey || item.talkId,
    title: item.title,
    type: item.type || '',
    direction: item.direction,
    outcome: item.outcome,
    date: item.date,
  }));

  if (currentState && currentState.peerId === peerId) {
    currentState.history = history;
    const controls = document.getElementById('peer-history-controls');
    if (controls) controls.style.display = history.length > 0 ? 'flex' : 'none';
    renderHistory();
  }
}

function renderHistory(): void {
  if (!currentState) return;
  const { peerId, peerName, history, filter, outcomeFilter, deps } = currentState;
  const historyEl = document.getElementById('peer-talk-history-list');
  if (!historyEl) return;

  let items = [...history];

  // Filter
  if (filter !== 'all') {
    items = items.filter((i) => i.direction === filter);
  }
  if (outcomeFilter !== 'all') {
    items = items.filter((i) => historyResult(i) === outcomeFilter);
  }

  items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  if (items.length === 0) {
    historyEl.innerHTML = `<div style="padding:16px;text-align:center;color:var(--text-tertiary);">${deps.text('peerNoHistory')}</div>`;
    return;
  }

  historyEl.innerHTML = items
    .map((item) => {
      const dirIcon = item.direction === 'sent' ? '📤' : '📥';
      const dirLabel = deps.text(item.direction === 'sent' ? 'sent' : 'received');
      const result = historyResult(item);
      const outcomeClass = `peer-outcome-${result}`;
      const outcomeLabel = historyResultLabel(result, deps.text);
      const typeLabel = item.type ? talkTypeWordHtml(item.type, deps.formatType(item.type)) : '';
      const dateLabel = deps.formatRelativeTime(new Date(item.date));
      // Only a talk *I* authored (direction 'sent') has a full responses list to show —
      // deriveLocalCreatorReplies only has complete responder data for talks I sent, not
      // ones I answered. For those, the title is a separate click target (View Responses);
      // for 'received' items it's plain text and the whole row keeps opening the DM thread.
      const titleContent = escapeHtml(item.title) + ' ' + typeLabel;
      const titleHtml = item.direction === 'sent'
        ? `<button type="button" class="peer-history-title peer-history-title-link" data-talk-id="${escapeHtml(item.talkId)}" data-talk-title="${escapeHtml(item.title)}" style="background:none;border:none;padding:0;font:inherit;text-align:left;color:inherit;cursor:pointer;text-decoration:underline dotted;">${titleContent}</button>`
        : `<div class="peer-history-title">${titleContent}</div>`;
      return `
        <div class="peer-history-item ${outcomeClass}" data-talk-id="${escapeHtml(item.talkId)}" role="button" tabindex="0" style="cursor:pointer;">
          <div class="peer-history-direction" title="${dirLabel}">${dirIcon}</div>
          <div class="peer-history-body">
            ${titleHtml}
            <div class="peer-history-meta">
              <span class="peer-history-outcome">${outcomeLabel}</span>
              <span class="peer-history-date">${dateLabel}</span>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  // TODO §O: every exchanged talk (not only ones already in relatedTalkIds) opens the DM with
  // that talk as the active thread context — a mismatch/pending talk with no conversation yet
  // creates one on demand; an existing conversation just re-scopes to this talk.
  historyEl.querySelectorAll<HTMLElement>('.peer-history-item').forEach((row) => {
    row.addEventListener('click', () => {
      const talkId = row.dataset.talkId || '';
      if (!talkId) return;
      const conversations = deps.getMyConversations();
      const pairEntry = Object.entries(conversations).find(
        ([, c]: [string, any]) => c.otherUserId === peerId,
      );
      if (pairEntry) {
        deps.showConversationDetail(pairEntry[0], talkId);
      } else {
        deps.openDirectConversation(peerId, peerName, talkId);
      }
    });
  });
  historyEl.querySelectorAll<HTMLElement>('.peer-history-title-link').forEach((titleBtn) => {
    titleBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const talkId = titleBtn.dataset.talkId || '';
      const talkTitle = titleBtn.dataset.talkTitle || '';
      if (talkId) deps.openTalkResponses?.(talkId, talkTitle);
    });
  });
}
