import type { KnownPerson } from '../../shared/types';
import { TECHSUPPORT_ROOT_USER_ID, TECHSUPPORT_STAGE_NAME } from '../../shared/techsupport';
import type { PeerSummary } from '../../shared/peer-summary-types';
import { avatarInnerHtml } from './profile-avatar';
import { personRowHtml, personRowText } from './person-row';
import { shortWhen } from './short-when';
import { syncFilterSummary } from './filter-summary';
import { buildDisplayName, formatRelationshipLabel } from './person-row-data';
import { answeredByChatbot, avatarMarksHtml } from './avatar-marks';
import type { UiTranslationKey } from './ui-translations';
import {
  deriveLocalPeers,
} from '../services/local-peer-derivation';
import { renderRowsKeyed } from './render-rows-keyed';
import { redrawAfterPointerPress } from './pointer-redraw';
import { getPinnedIds, pinnedFirst } from './list-pins';
import type { BlockNotifyResult } from './block-notify-modal';
import { contactsRowSelection } from './contacts-row-selection';
import { answersToTopic } from './topic-answers';
import { clearContactsFocus, getContactsFocus, getContactsTopic, syncFocusChip, syncTopicOptions } from './graph-focus';
import { sharedTagCounter, sharedTagsChipHtml, similarityCounter } from './tag-graph-view';
import { getPrunedPeerIds } from '../services/contacts-prune';
import { settingsStorage } from '../services/core-storage';
import { readCredit, type CreditAnswer } from '../services/credit-reader';
import { starsText } from './credit-view';
import { graphLatestInteractions } from '../services/graph-tab-projection';
import { recentMatchedTalksForPeers } from '../services/exchange-view';
import { graphOpenAttrs } from './graph-open';

/**
 * TODO §R1: how many contact rows render synchronously, immediately — matches
 * CREATOR_REPLY_PAGE_SIZE's existing precedent (ui-manager.ts) for "above the fold".
 * The rest renders quietly in the background (`renderRowsKeyed`), never behind
 * a manual "load more" control — the requirement asks for automatic quiet fill.
 */
const CONTACTS_FIRST_CHUNK_SIZE = 25;

function scheduleContactEnrichment(run: () => void): void {
  const idle = (window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  }).requestIdleCallback;
  if (idle) {
    idle(run, { timeout: 1_000 });
    return;
  }
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => window.setTimeout(run, 0));
    return;
  }
  window.setTimeout(run, 0);
}

export type ContactsViewDeps = {
  apiBase: string;
  currentUserId: string;
  escapeHtml: (text: string) => string;
  getKnownPeople: () => KnownPerson[];
  getKnownPerson: (userId: string) => KnownPerson | undefined;
  isBlockedByMe: (userId: string) => boolean;
  /** Their own stage name; the nickname comes from `getKnownPeople` (`buildDisplayName`). */
  getPeerStageName: (userId: string, fallbackName?: string) => string;
  /** Optional async lookup of the peer's CURRENT stage name (rename-fresh); used to patch
   *  rendered rows/detail whose recorded names were captured before a rename. */
  resolvePeerStageName?: (userId: string) => Promise<string | null>;
  /** Tapping the contact's name specifically — opens a DM with them directly. */
  openPeerDetail: (userId: string, stageName: string) => void;
  /** Tapping the row anywhere else — opens the person's details popup without also
   *  jumping straight into a DM. */
  openPeerDetailOnly: (userId: string, stageName: string) => void;
  /** Called once the list is drawn: the AppBar's links line (status-links.ts) reads the same
   *  scope. There is no stats line inside the view any more (owner, 2026-11-16). */
  updateStatsStrip: (prefix: string) => void;
  getMyConversations: () => Record<string, any>;
  getMyTalks: () => Record<string, any>;
  saveKnownPerson: (
    userId: string,
    details: { labels: KnownPerson['labels']; nickname?: string; customLabel?: string; rating?: number; notes?: string },
  ) => Promise<void>;
  submitPeerReview: (userId: string, rating: number) => Promise<void>;
  vouchAgeVerified: (userId: string) => Promise<void>;
  setBlocked: (userId: string, blocked: boolean, notify?: BlockNotifyResult) => Promise<void>;
  hasSupportContact: () => boolean;
  isSupportNotificationsMuted: () => boolean;
  setSupportNotificationsMuted: (muted: boolean) => Promise<void>;
  /** Liveness, never headcount (K1-2, docs/TODO.md) — see ui-manager.ts `setTechSupportOnlineStatus`. */
  isTechSupportOnline: () => boolean;
  /** Same real-presence signal as isTechSupportOnline, generalized to any contact. */
  isUserOnline: (userId: string) => boolean;
  text: (key: UiTranslationKey) => string;
  formatLanguage: (code: string) => string;
  getProfileLanguages: () => string[];
  beforeRender?: () => Promise<void>;
  getPublicProfileFoundation?: (userId: string) => Promise<{
    headshot?: string | null;
    languagesJson?: string;
    profileJson?: string;
    interestsJson?: string;
  } | null>;
  /** Sort strategies (registry from find-similar.ts) */
  sortStrategies?: Record<string, { id: string; label: string }>;
  /** Current active sort strategy id */
  activeSortId?: string;
  /** Handler to change sort strategy */
  onSortChange?: (sortId: string) => void;
  /** Returns distance in miles to a peer; undefined when location is unavailable (peers without distance sort last) */
  distanceMiles?: (userId: string) => number | undefined;
  /** Synchronous cache read for first paint (TODO §M6) — null means not yet resolved. */
  getCachedHeadshot?: (userId: string) => string | null;
  /** Async fetch-and-cache, used by the row self-heal loop to fill in headshots without
   *  blocking first render; resolves from cache on subsequent calls (no re-fetch on re-sort). */
  resolvePeerHeadshot?: (userId: string) => Promise<string | null>;
};

function formatText(deps: Pick<ContactsViewDeps, 'text'>, key: UiTranslationKey, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, String(value)),
    deps.text(key),
  );
}

function formatCountText(
  deps: ContactsViewDeps,
  count: number,
  singular: UiTranslationKey,
  plural: UiTranslationKey,
): string {
  return formatText(deps, count === 1 ? singular : plural, { count });
}

async function runBeforeRender(deps: ContactsViewDeps): Promise<void> {
  if (!deps.beforeRender) return;
  await Promise.race([
    deps.beforeRender(),
    new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
  ]);
}

function rankingMetrics(peer: PeerSummary, known: KnownPerson | undefined, deps: ContactsViewDeps): {
  matchedTalks: number;
  matchRate: number;
  relevance: number;
  explanation: string;
} {
  const matchedTalks = peer.stats.mutualMatchedTalks;
  const matchRate = peer.stats.totalTalks > 0 ? matchedTalks / peer.stats.totalTalks : 0;
  const relationshipBoost = known?.labels?.length ? 10 : 0;
  const lastAt = new Date(peer.lastInteractionAt || 0).getTime();
  const daysOld = lastAt > 0 ? Math.max(0, Math.floor((Date.now() - lastAt) / (24 * 60 * 60 * 1000))) : 30;
  const recencyBoost = Math.max(0, 30 - Math.min(30, daysOld));
  const relevance = matchedTalks * 100 + Math.round(matchRate * 25) + relationshipBoost + recencyBoost;
  return {
    matchedTalks,
    matchRate,
    relevance,
    explanation: formatText(deps, 'contactsRankingExplanation', {
      matches: matchedTalks,
      rate: Math.round(matchRate * 25),
      relationship: relationshipBoost,
      recency: recencyBoost,
    }),
  };
}

function closeRelationshipModal(): void {
  document.getElementById('contact-relationship-modal')?.remove();
}

async function openSupportControlsDialog(deps: ContactsViewDeps): Promise<void> {
  closeRelationshipModal();
  const muted = deps.isSupportNotificationsMuted();
  const modal = document.createElement('div');
  modal.id = 'contact-relationship-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:var(--backdrop);display:flex;align-items:center;justify-content:center;z-index:6000;padding:20px;';
  modal.innerHTML = `
    <div style="width:min(520px, 96vw); background:var(--surface); border-radius:16px; box-shadow:0 20px 60px rgba(15,23,42,0.2);">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding:16px 18px; border-bottom:1px solid var(--border);">
        <div>
          <div style="font-weight:700; font-size:1.05em;">${deps.text('contactSupportControls')}</div>
          <div style="font-size:0.88em; color:var(--text-tertiary);">${TECHSUPPORT_STAGE_NAME}</div>
        </div>
        <button type="button" id="close-contact-relationship-modal" style="background:none;border:none;font-size:24px;cursor:pointer;color:var(--text-tertiary);">&times;</button>
      </div>
      <div style="padding:18px; display:grid; gap:14px;">
        <div style="padding:12px;border-radius:12px;background:var(--bg-subtle);border:1px solid var(--border);">
          <div style="font-weight:700;">${deps.text('contactsSupportBuiltIn')}</div>
          <div style="font-size:0.9em;margin-top:5px;">${deps.text('contactSupportDescription')}</div>
        </div>
        <div id="contact-support-status-wrap" style="padding:12px;border-radius:12px;background:var(--bg-subtle);border:1px solid var(--border);">
          <div style="font-weight:700;">${deps.text('contactSupportNotificationStatus')}</div>
          <div id="contact-support-status-text" style="font-size:0.9em;color:var(--text-secondary);margin-top:5px;">${deps.text(muted ? 'contactSupportNotificationsMuted' : 'contactSupportNotificationsOn')}</div>
        </div>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px; padding:16px 18px; border-top:1px solid var(--border);">
        <button type="button" class="btn primary-btn" id="contact-support-mute-btn">${deps.text(muted ? 'contactUnmuteSupport' : 'contactMuteSupport')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  const close = () => closeRelationshipModal();
  (document.getElementById('close-contact-relationship-modal') as HTMLButtonElement | null)?.addEventListener('click', close);
  (document.getElementById('contact-support-mute-btn') as HTMLButtonElement | null)?.addEventListener('click', async () => {
    await deps.setSupportNotificationsMuted(!muted);
    close();
  });
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
}

function relationshipModalCreditInnerHtml(deps: ContactsViewDeps, { credit, blockedBy }: CreditAnswer): string {
  const note = (key: UiTranslationKey): string => `<div style="margin-top:6px;color:var(--text-muted);">${deps.text(key)}</div>`;
  if (blockedBy) return note('contactProfileUnavailable');
  if (!credit) return note('contactCreditUnavailable');
  if (credit.isHidden) return note('contactCreditHidden');
  return `<div style="margin-top:6px;font-weight:700;">${starsText(credit)} ★</div>
            <div style="font-size:0.88em;color:var(--text-secondary);margin-top:4px;">${formatText(deps, 'contactCreditSummary', {
              reviews: credit.reviewCount || 0,
              friends: credit.friendsCount || 0,
              liked: credit.likedCount || 0,
              disliked: credit.dislikedCount || 0,
              blocks: credit.blockCount || 0,
            })}</div>`;
}

function applyRelationshipModalProfileFetch(
  deps: ContactsViewDeps,
  blockedByMe: boolean,
  answer: CreditAnswer,
): void {
  const creditPanel = document.getElementById('contact-relationship-credit-panel');
  if (creditPanel) {
    creditPanel.innerHTML = `<div style="font-size:0.8em;color:var(--text-tertiary);">${deps.text('contactPublicCredit')}</div>${relationshipModalCreditInnerHtml(deps, answer)}`;
  }
  document.getElementById('contact-age-vouch-btn')?.style.setProperty('display', blockedByMe || answer.blockedBy ? 'none' : '');
}

async function fetchContactBlockStatus(
  deps: ContactsViewDeps,
  userId: string,
): Promise<{ blocked: boolean; blockedBy: boolean }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ac = new AbortController();
    const timeoutId = window.setTimeout(() => ac.abort(), 2_500);
    try {
      const res = await fetch(
        `${deps.apiBase}/api/users/${encodeURIComponent(deps.currentUserId)}/block-status/${encodeURIComponent(userId)}`,
        { cache: 'no-store', signal: ac.signal },
      );
      if (res.ok) {
        const blockStatus = (await res.json()) as { blocked?: boolean; blockedBy?: boolean };
        return { blocked: !!blockStatus.blocked, blockedBy: !!blockStatus.blockedBy };
      }
    } catch {
      // retry below
    } finally {
      window.clearTimeout(timeoutId);
    }
    await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
  }
  return { blocked: deps.isBlockedByMe(userId), blockedBy: false };
}

export async function openRelationshipDialog(
  deps: ContactsViewDeps,
  userId: string,
  stageName: string,
): Promise<void> {
  if (userId === TECHSUPPORT_ROOT_USER_ID) {
    await openSupportControlsDialog(deps);
    return;
  }
  document.getElementById('broadcast-preamble-modal')?.remove();
  closeRelationshipModal();
  const known = deps.getKnownPerson(userId);
  // Open at once from what this device knows; the hub's view of the block (up to ~1.2 s, more on
  // a hung network) updates the dialog when it arrives (gui-responsiveness-audit.md).
  let blockedByMe = deps.isBlockedByMe(userId);
  const blockStatusRead = fetchContactBlockStatus(deps, userId).catch(() => ({ blocked: blockedByMe, blockedBy: false }));

  const modal = document.createElement('div');
  modal.id = 'contact-relationship-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:var(--backdrop);display:flex;align-items:center;justify-content:center;z-index:6000;padding:20px;';
  modal.innerHTML = `
    <div style="width:min(640px, 96vw); max-height:90vh; overflow:auto; background:var(--surface); border-radius:16px; box-shadow:0 20px 60px rgba(15,23,42,0.2);">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding:16px 18px; border-bottom:1px solid var(--border);">
        <div>
          <div style="font-weight:700; font-size:1.05em;">${deps.text('contactRelationshipCredit')}</div>
          <div style="font-size:0.88em; color:var(--text-tertiary);">${deps.escapeHtml(stageName)}</div>
        </div>
        <button type="button" id="close-contact-relationship-modal" style="background:none;border:none;font-size:24px;cursor:pointer;color:var(--text-tertiary);">&times;</button>
      </div>
      <div style="padding:18px; display:grid; gap:16px;">
        <label style="display:flex; flex-direction:column; gap:6px; font-size:0.9em;">
          <span>${deps.text('relationship')}</span>
          <div id="contact-relationship-labels" style="display:flex; flex-wrap:wrap; gap:8px;">
            ${['friend', 'relative', 'coworker', 'acquaintance', 'partner', 'custom']
              .map((label) => `
                <label style="display:flex; align-items:center; gap:5px; padding:6px 10px; border:1px solid var(--border-strong); border-radius:8px; font-size:0.85em; cursor:pointer;">
                  <input type="checkbox" class="contact-relationship-label-checkbox" value="${label}" ${(known?.labels || []).includes(label as any) ? 'checked' : ''}>
                  ${formatRelationshipLabel(label, deps)}
                </label>`)
              .join('')}
          </div>
        </label>
        <label style="display:flex; flex-direction:column; gap:6px; font-size:0.9em;">
          <span>${deps.text('contactNickname')}</span>
          <input id="contact-relationship-nickname" type="text" value="${deps.escapeHtml(String(known?.nickname || ''))}" style="padding:10px;border:1px solid var(--border-strong);border-radius:10px;">
        </label>
        <label style="display:flex; flex-direction:column; gap:6px; font-size:0.9em;">
          <span>${deps.text('contactCustomLabel')}</span>
          <input id="contact-relationship-custom-label" type="text" value="${deps.escapeHtml(String(known?.customLabel || ''))}" placeholder="${deps.text('contactCustomLabelHelp')}" style="padding:10px;border:1px solid var(--border-strong);border-radius:10px;">
        </label>
        <div style="display:grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap:12px;">
          <label style="display:flex; flex-direction:column; gap:6px; font-size:0.9em;">
            <span>${deps.text('contactMyRating')}</span>
            <select id="contact-relationship-rating" style="padding:10px;border:1px solid var(--border-strong);border-radius:10px;">
              <option value="">${deps.text('contactNoRating')}</option>
              ${[1, 2, 3, 4, 5]
                .map((rating) => `<option value="${rating}" ${known?.rating === rating ? 'selected' : ''}>${rating} ${deps.text(rating === 1 ? 'contactStar' : 'contactStars')}</option>`)
                .join('')}
            </select>
          </label>
          <div id="contact-relationship-credit-panel" style="padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--bg-subtle);">
            <div style="font-size:0.8em;color:var(--text-tertiary);">${deps.text('contactPublicCredit')}</div>
            <div style="margin-top:6px;color:var(--text-muted);">${deps.text('loading')}</div>
          </div>
        </div>
        <label style="display:flex; flex-direction:column; gap:6px; font-size:0.9em;">
          <span>${deps.text('contactNotes')}</span>
          <textarea id="contact-relationship-notes" rows="4" style="padding:10px;border:1px solid var(--border-strong);border-radius:10px;">${deps.escapeHtml(String(known?.notes || ''))}</textarea>
        </label>
      </div>
      <div class="relationship-actions">
        <button type="button" class="btn" id="contact-age-vouch-btn" title="${deps.text('contactVouchAdult')}" style="${blockedByMe ? 'display:none;' : ''}">${deps.text('contactVouchAdult')}</button>
        <button type="button" class="btn primary-btn" id="contact-relationship-save-btn">${deps.text('contactSave')}</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  const close = () => closeRelationshipModal();
  (document.getElementById('close-contact-relationship-modal') as HTMLButtonElement | null)?.addEventListener('click', close);
  (document.getElementById('contact-age-vouch-btn') as HTMLButtonElement | null)?.addEventListener('click', async () => {
    await deps.vouchAgeVerified(userId);
    close();
  });
  (document.getElementById('contact-relationship-save-btn') as HTMLButtonElement | null)?.addEventListener('click', async () => {
    const labels = Array.from(
      document.querySelectorAll('.contact-relationship-label-checkbox:checked'),
    ).map((el) => (el as HTMLInputElement).value) as KnownPerson['labels'];
    const nickname = (document.getElementById('contact-relationship-nickname') as HTMLInputElement).value.trim();
    const customLabel = (document.getElementById('contact-relationship-custom-label') as HTMLInputElement).value.trim();
    const ratingRaw = (document.getElementById('contact-relationship-rating') as HTMLSelectElement).value;
    const notes = (document.getElementById('contact-relationship-notes') as HTMLTextAreaElement).value.trim();
    const rating = ratingRaw ? Number(ratingRaw) : undefined;
    await deps.saveKnownPerson(userId, {
      labels,
      ...(nickname ? { nickname } : {}),
      ...(customLabel ? { customLabel } : {}),
      ...(typeof rating === 'number' ? { rating } : {}),
      ...(notes ? { notes } : {}),
    });
    // Said again at every save, in case the last time never arrived; the hub counts it once.
    // "No rating" takes an earlier one back (0).
    if (rating || known?.rating) await deps.submitPeerReview(userId, rating ?? 0);
    close();
  });
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });

  const stillOpen = (): boolean => document.getElementById('contact-relationship-modal') === modal;
  const answer = await readCredit(deps.apiBase, userId, deps.currentUserId);
  const status = await blockStatusRead;
  if (!stillOpen()) return;
  blockedByMe = blockedByMe || status.blocked;
  applyRelationshipModalProfileFetch(deps, blockedByMe, { ...answer, blockedBy: answer.blockedBy || status.blockedBy });
}

export function showContactsList(deps: ContactsViewDeps): void {
  const listContainer = document.getElementById('contacts-list-container');
  const detailContainer = document.getElementById('contact-detail-container');
  if (listContainer) listContainer.style.display = 'block';
  if (detailContainer) detailContainer.style.display = 'none';
  const backBtn = document.getElementById('back-to-contacts-list') as HTMLElement | null;
  if (backBtn) backBtn.style.display = 'none';
  void displayContactsList(deps);
}

let contactsRenderSeq = 0;
let contactsCoreRenderSeq = 0;

/**
 * TODO §R1: renders whatever's already available locally, without waiting on
 * `beforeRender`'s enrichment chain. Called twice per `displayContactsList` invocation —
 * once immediately (so first paint never blocks on the prefetch chain), once again after
 * that chain resolves in the background (so newly-discovered contacts and
 * enriched badges/distance appear). Purely synchronous itself; row-level async patches
 * (rename self-heal, headshot fill) remain fire-and-forget, as before.
 */
function renderContactsListCore(deps: ContactsViewDeps, listEl: HTMLElement): void {
    const coreSeq = ++contactsCoreRenderSeq;
    // P0 step 5: peers derived from local stores only — no server call.
    const pruned = getPrunedPeerIds(); // OPEN-87: people pruned beyond the Contacts cap stay hidden
    const rawPeers = deriveLocalPeers({
      currentUserId: deps.currentUserId,
      conversations: deps.getMyConversations() || {},
      knownPeople: deps.getKnownPeople(),
    }).filter((peer) => !pruned.has(peer.peerId));
    const peers: PeerSummary[] = rawPeers.map((p) => ({
      ...p,
      stageName: deps.getPeerStageName(p.peerId, p.stageName),
    }));
    const knownMap = new Map(
      deps.getKnownPeople().map((entry) => [entry.userId, entry] as const),
    );
    const controls = {
      name: document.getElementById('contacts-filter-name') as HTMLInputElement | null,
      relation: document.getElementById('contacts-filter-relation') as HTMLSelectElement | null,
      outcome: document.getElementById('contacts-filter-outcome') as HTMLSelectElement | null,
      presence: document.getElementById('contacts-filter-presence') as HTMLSelectElement | null,
      sort: document.getElementById('contacts-sort-order') as HTMLSelectElement | null,
    };
    const savedState = (() => {
      try {
        return JSON.parse(settingsStorage.getItem('iinpublic_contacts_tab_state') || '{}') as Partial<
          Record<'name' | 'relation' | 'outcome' | 'presence' | 'sort', string> & { scrollTop: number }>;
      } catch {
        return {};
      }
    })();
    // Restore saved tab state only while a control still shows its markup default —
    // never clobber a live user selection (a slow in-flight render racing a fresh
    // change used to revert the select).
    if (controls.name && controls.name.value === '' && savedState.name) controls.name.value = savedState.name;
    if (controls.relation && controls.relation.value === 'all' && savedState.relation) controls.relation.value = savedState.relation;
    if (controls.outcome && controls.outcome.value === 'all' && savedState.outcome) controls.outcome.value = savedState.outcome;
    if (controls.presence && controls.presence.value === 'all' && savedState.presence) controls.presence.value = savedState.presence;
    if (controls.sort && controls.sort.value === 'recent' && savedState.sort) controls.sort.value = savedState.sort;
    const persistControls = () => {
      settingsStorage.setItem('iinpublic_contacts_tab_state', JSON.stringify({
        name: controls.name?.value || '',
        relation: controls.relation?.value || 'all',
        outcome: controls.outcome?.value || 'all',
        presence: controls.presence?.value || 'all',
        sort: controls.sort?.value || 'recent',
        scrollTop: listEl.scrollTop || 0,
      }));
    };
    // Bind persistent listeners exactly once per control element ({ once: true }
    // re-arming dropped change events that fired while a render was in flight).
    for (const control of [controls.name, controls.relation, controls.outcome, controls.presence, controls.sort]) {
      if (!control || control.dataset.contactsControlBound === '1') continue;
      control.dataset.contactsControlBound = '1';
      for (const eventName of ['input', 'change']) {
        control.addEventListener(eventName, () => {
          persistControls();
          void displayContactsList(deps);
        });
      }
    }

    const nameFilter = (controls.name?.value || '').trim().toLowerCase();
    const relationFilter = controls.relation?.value || 'all';
    const outcomeFilter = controls.outcome?.value || 'all';
    const onlineOnly = controls.presence?.value === 'online'; // their app reached the hub lately
    const sortOrder = controls.sort?.value || 'recent';
    const supportNameMatches = !nameFilter || TECHSUPPORT_STAGE_NAME.toLowerCase().includes(nameFilter);
    const showSupportContact = deps.hasSupportContact() && relationFilter === 'all' && supportNameMatches;
    // By the name on the row: my nickname, else the stage name.
    const nameOf = (peer: PeerSummary): string => buildDisplayName(peer.stageName, knownMap.get(peer.peerId));
    const tieBreak = (a: PeerSummary, b: PeerSummary): number =>
      nameOf(a).localeCompare(nameOf(b));
    // OPEN-87: one graph snapshot per render, for the "Most tags in common" sort and each row.
    const sharedTags = sharedTagCounter();
    const similarity = similarityCounter();
    const interactions = graphLatestInteractions();
    const recentMatches = sortOrder === 'recent-matches'
      ? recentMatchedTalksForPeers(peers.map((peer) => peer.peerId), Date.now() - 30 * 86_400_000)
      : null;
    const similarityText = { alike: deps.text('contactsAlike'), mostAlike: deps.text('contactsMostAlike') };
    const visiblePeersByCurrentSort = peers
      .filter((peer) => {
        // Never show the current user as their own contact.
        if (!peer.peerId || peer.peerId === deps.currentUserId) return false;
        const known = knownMap.get(peer.peerId);
        // Found by either name.
        const names = `${nameOf(peer)} ${peer.stageName}`.toLowerCase();
        const relationshipLabel = known?.labels?.length ? formatRelationshipLabel(known, deps).toLowerCase() : '';
        if (nameFilter && !`${names} ${relationshipLabel}`.includes(nameFilter)) return false;
        if (relationFilter !== 'all' && !(known?.labels || []).includes(relationFilter as KnownPerson['labels'][number])) return false;
        if (onlineOnly && !deps.isUserOnline(peer.peerId)) return false;
        if (outcomeFilter !== 'all') {
          const matchedTalks = peer.stats.mutualMatchedTalks;
          if (outcomeFilter === 'matched' && matchedTalks === 0) return false;
          if (outcomeFilter === 'unmatched' && matchedTalks > 0) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (recentMatches) {
          const difference = (recentMatches.get(b.peerId)?.size ?? 0) - (recentMatches.get(a.peerId)?.size ?? 0);
          return difference || (interactions?.get(b.peerId)?.when ?? 0) - (interactions?.get(a.peerId)?.when ?? 0)
            || tieBreak(a, b) || a.peerId.localeCompare(b.peerId);
        }
        if (sortOrder === 'shared-tags') {
          const shared = sharedTags(b.peerId) - sharedTags(a.peerId);
          if (shared !== 0) return shared;
          // Same tie-break as the "#k most alike" rank (OPEN-113), so the top row is #1.
          const alike = similarity(b.peerId).score - similarity(a.peerId).score;
          if (alike !== 0) return alike;
        }
        const aKnown = knownMap.get(a.peerId);
        const bKnown = knownMap.get(b.peerId);
        const aMetrics = rankingMetrics(a, aKnown, deps);
        const bMetrics = rankingMetrics(b, bKnown, deps);
        if (sortOrder === 'name') {
          return tieBreak(a, b);
        }
        if (sortOrder === 'relationship') {
          const aRelationship = aKnown?.labels?.length ? formatRelationshipLabel(aKnown, deps) : deps.text('stranger');
          const bRelationship = bKnown?.labels?.length ? formatRelationshipLabel(bKnown, deps) : deps.text('stranger');
          const relationshipDiff = aRelationship.localeCompare(bRelationship);
          return relationshipDiff !== 0 ? relationshipDiff : tieBreak(a, b);
        }
        if (sortOrder === 'matches' && bMetrics.matchedTalks !== aMetrics.matchedTalks) return bMetrics.matchedTalks - aMetrics.matchedTalks;
        if (sortOrder === 'match-rate' && bMetrics.matchRate !== aMetrics.matchRate) return bMetrics.matchRate - aMetrics.matchRate;
        if (sortOrder === 'weighted' && bMetrics.relevance !== aMetrics.relevance) return bMetrics.relevance - aMetrics.relevance;
        if (sortOrder === 'talks' && b.stats.totalTalks !== a.stats.totalTalks) return b.stats.totalTalks - a.stats.totalTalks;
        if (sortOrder === 'distance') {
          const aDist = deps.distanceMiles?.(a.peerId);
          const bDist = deps.distanceMiles?.(b.peerId);
          if (aDist !== undefined && bDist !== undefined && aDist !== bDist) return aDist - bDist;
          if (aDist !== undefined && bDist === undefined) return -1;
          if (aDist === undefined && bDist !== undefined) return 1;
        }
        const timeDiff = sortOrder === 'recent'
          ? (interactions?.get(b.peerId)?.when ?? 0) - (interactions?.get(a.peerId)?.when ?? 0)
          : new Date(b.lastInteractionAt || 0).getTime() - new Date(a.lastInteractionAt || 0).getTime();
        return timeDiff !== 0 ? timeDiff : tieBreak(a, b);
      });
    // A Me row's people (contacts-focus.ts): only them, whoever most recently got my answer first.
    const focus = getContactsFocus();
    const topic = focus ? getContactsTopic() : null;
    const theirAnswers = answersToTopic(topic);
    const byChatbot = answeredByChatbot(topic?.talkIds ?? []); // 🤖: who let their chatbot answer the Talk this list came from
    syncFocusChip('contacts-focus-chip', focus?.label ?? null, deps.text, () => { clearContactsFocus(); void displayContactsList(deps); });
    syncTopicOptions();
    const topicInput = document.getElementById('contacts-filter-topic') as HTMLInputElement | null;
    if (topicInput) topicInput.oninput = () => void displayContactsList(deps);
    const peerById = new Map(peers.map((peer) => [peer.peerId, peer]));
    const visiblePeers = focus
      ? focus.peerIds.flatMap((peerId) => peerById.get(peerId) ?? [])
      : pinnedFirst(visiblePeersByCurrentSort, 'contacts', (peer) => peer.peerId);
    const pinnedContactIds = getPinnedIds('contacts');
    syncFilterSummary('contacts', formatCountText(deps, visiblePeers.length, 'contactsPeopleOne', 'contactsPeople'), deps.text);

    if (visiblePeers.length === 0 && !showSupportContact) {
      redrawAfterPointerPress(listEl, () => {
        if (coreSeq !== contactsCoreRenderSeq) return;
        listEl.innerHTML = `<p style="text-align: center; padding: 40px 20px; color:var(--text-tertiary);">${deps.text(peers.length ? 'contactsNoMatch' : 'contactsEmpty')}</p>`;
      });
      return;
    }

    // The count goes to the AppBar's links line, not a line inside the view.
    deps.updateStatsStrip(formatCountText(deps, visiblePeers.length, 'contactsCountOne', 'contactsCount') + ' · ');

    const supportOnline = deps.isTechSupportOnline();
    // TODO §M5: compact to a single line — the "Built-in" badge already conveys what the old
    // dedicated "Built-in support contact" line said, so that line is dropped entirely rather
    // than merged; mute state becomes a small inline icon (full explanation still reachable via
    // openSupportControlsDialog, not lost) instead of its own full-sentence line.
    const supportMuted = deps.isSupportNotificationsMuted();
    const supportRow = showSupportContact && !focus
      ? `
          <div class="contact-item contact-support-item" data-support-contact="true" data-contact-user-id="${TECHSUPPORT_ROOT_USER_ID}" data-contact-name="${TECHSUPPORT_STAGE_NAME}" style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px; margin-bottom: 8px; background: var(--surface); border-radius: 12px; border: 1px solid var(--border-strong); cursor: pointer;">
            <div style="min-width:0;">
              <div class="contact-item-name" style="font-weight:700;">${TECHSUPPORT_STAGE_NAME}<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:var(--bg-muted);color:var(--text-secondary);font-size:0.72em;font-weight:700;margin-left:8px;">${deps.text('contactsSupportPinned')}</span><span class="techsupport-presence-indicator ${supportOnline ? 'online' : 'away'}" data-techsupport-online="${supportOnline}" aria-label="${deps.text(supportOnline ? 'contactsSupportOnline' : 'contactsSupportAway')}"></span><span class="techsupport-mute-indicator" data-support-muted="${supportMuted}" aria-label="${deps.text(supportMuted ? 'contactSupportNotificationsMuted' : 'contactSupportNotificationsOn')}" style="margin-left:6px;font-size:0.85em;">${supportMuted ? '🔕' : '🔔'}</span></div>
            </div>
            <span style="color:var(--text-tertiary); flex-shrink:0;">›</span>
          </div>
        `
      : '';
    const renderContactRow = (peer: PeerSummary): string => {
      const known = knownMap.get(peer.peerId);
      const resolvedStageName = peer.stageName;
      const displayName = nameOf(peer);
      const metrics = rankingMetrics(peer, known, deps);
      const matchPercent = Math.round(metrics.matchRate * 100);
      const blockedBadge = deps.isBlockedByMe(peer.peerId)
        ? `<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:var(--warning-soft);color:var(--warning-text);font-size:0.72em;font-weight:700;margin-left:8px;">${deps.text('contactsBlocked')}</span>`
        : '';
      // Sorting by match rate or relevance adds that figure to the same line (still one line).
      const matchRateChip = ` · <span class="contact-item-match-rate" data-match-percent="${matchPercent}" data-matched-talks="${metrics.matchedTalks}" data-total-talks="${peer.stats.totalTalks}" style="color:var(--accent-text);font-weight:700;">${deps.text('matchRate')} ${matchPercent}%</span>`;
      const rankChip = ` · <span class="contact-item-rank" title="${deps.escapeHtml(metrics.explanation)}" style="color:var(--text-secondary);">${deps.text('relevanceScore')} ${metrics.relevance}</span>`;
      const interaction = interactions?.get(peer.peerId);
      const fullTime = interaction
        ? formatText(deps, 'contactsLastKnownInteraction', { date: new Date(interaction.when).toLocaleString() })
        : deps.text('contactsInteractionTimeUnknown');
      const whenHtml = `<span class="person-row-when contact-item-last-interaction" title="${deps.escapeHtml(fullTime)}">${interaction ? deps.escapeHtml(shortWhen(interaction.when)) : ''}</span>`;
      const pinned = pinnedContactIds.has(peer.peerId);
      const matchedIds = [...(recentMatches?.get(peer.peerId) ?? [])];
      const recentLabel = formatText(deps, 'contactsRecentMatchCount', { count: matchedIds.length });
      const recentLink = matchedIds.length
        ? `<span ${graphOpenAttrs({ to: 'talks', label: recentLabel, talkIds: matchedIds })}>${deps.escapeHtml(recentLabel)}</span>`
        : deps.escapeHtml(recentLabel);
      return personRowHtml({
        kind: 'contact',
        userId: peer.peerId,
        displayName,
        headshot: deps.getCachedHeadshot?.(peer.peerId) ?? null,
        avatarBadgeHtml: avatarMarksHtml(peer.peerId, deps.text, { chatbot: byChatbot.has(peer.peerId) }),
        online: deps.isUserOnline(peer.peerId),
        ...(known?.labels?.length ? { relationship: formatRelationshipLabel(known, deps) } : {}),
        stats: {
          totalTalks: peer.stats.totalTalks,
          matches: peer.stats.mutualMatchedTalks,
          sent: peer.stats.sent.talks,
          received: peer.stats.received.talks,
        },
        metaExtraHtml: recentMatches ? ` · ${recentLink}`
          : sortOrder === 'match-rate' ? matchRateChip : sortOrder === 'weighted' ? rankChip : '',
        whenHtml,
        // Narrowed to a question: what this person answered to it comes first (UI-20).
        chipHtml: theirAnswers.has(peer.peerId)
          ? `<span class="contact-item-answer" data-testid="contact-answer">${deps.escapeHtml(theirAnswers.get(peer.peerId)!)}</span>`
          : sharedTagsChipHtml(sharedTags(peer.peerId), deps.text('tagsInCommon'), similarity(peer.peerId), similarityText),
        nameBadgesHtml: blockedBadge,
        trailingHtml: pinned ? `<span class="list-pin-badge" data-testid="contact-pin-badge" role="img" title="${deps.escapeHtml(deps.text('unpinItem'))}" aria-label="${deps.escapeHtml(deps.text('unpinItem'))}">📌</span>` : '',
        rowClass: 'contact-item',
        rowAttrs: `data-contact-user-id="${deps.escapeHtml(peer.peerId)}" data-contact-name="${deps.escapeHtml(resolvedStageName)}" data-match-percent="${matchPercent}" data-matched-talks="${metrics.matchedTalks}"`,
        nameTitle: deps.text('contactsOpenDm'),
        text: personRowText(deps.text),
        escapeHtml: deps.escapeHtml,
      });
    };

    // TODO §R1: first CONTACTS_FIRST_CHUNK_SIZE rows render synchronously (right now,
    // whatever this call's data already is); the rest — which, on the very first call of
    // a tab visit, is most of a 500-contact list — renders quietly a moment later, off the
    // blocking render path. Never touches the support row or already-rendered first-chunk
    // nodes when it does.
    renderRowsKeyed(listEl, visiblePeers, {
      firstChunkSize: CONTACTS_FIRST_CHUNK_SIZE,
      prefixHtml: supportRow,
      renderRow: renderContactRow,
      isStale: () => coreSeq !== contactsCoreRenderSeq,
      onFirstChunkRendered: () => contactsRowSelection({ rerender: () => void displayContactsList(deps) }).reapply(),
      onRemainderRendered: () => contactsRowSelection({ rerender: () => void displayContactsList(deps) }).reapply(),
    });
    contactsRowSelection({ rerender: () => void displayContactsList(deps) }).reapply();

    // Delegated click handling (bound once, survives every re-render/re-chunk): a row
    // rendered into the deferred remainder is clickable the instant it lands in the DOM,
    // with no per-row listener to (re-)attach. `deps` is stashed on the element and read
    // at click time rather than closed over at bind time — `renderContactsListCore` runs
    // twice per `displayContactsList` call (and again on every subsequent re-render), each
    // with its own freshly-built `deps`, and the bind-once guard means only the FIRST
    // call's listener closure would ever fire without this indirection.
    (listEl as unknown as { __contactsDeps?: ContactsViewDeps }).__contactsDeps = deps;
    if (listEl.dataset.contactsClickBound !== '1') {
      listEl.dataset.contactsClickBound = '1';
      listEl.addEventListener('click', (event) => {
        const currentDeps = (listEl as unknown as { __contactsDeps?: ContactsViewDeps }).__contactsDeps;
        if (!currentDeps) return;
        const target = event.target as HTMLElement;
        const row = target.closest('.contact-item') as HTMLElement | null;
        const userId = row?.dataset.contactUserId;
        const stageName = row?.dataset.contactName;
        if (!userId || !stageName) return;
        // Both callbacks now lead to the relationship page; keeping the two entry points
        // lets consumers distinguish a name click without introducing an implicit DM.
        if (target.closest('.contact-item-name')) {
          currentDeps.openPeerDetail(userId, stageName);
        } else {
          currentDeps.openPeerDetailOnly(userId, stageName);
        }
      });
    }

    // Stage-name/headshot self-heal is non-critical and can issue one async read per contact.
    // Scheduling all of those reads inside the navigation click kept the first chunk behind
    // 100ms+ long tasks with a 500-person local list. Let the first chunk and deferred remainder
    // paint first, skip filtered-out peers, then patch only still-current rows in place.
    if (deps.resolvePeerStageName || deps.resolvePeerHeadshot) {
      scheduleContactEnrichment(() => {
        if (coreSeq !== contactsCoreRenderSeq) return;
        for (const peer of visiblePeers) {
          if (peer.peerId === TECHSUPPORT_ROOT_USER_ID) continue;
          if (deps.resolvePeerStageName) {
            void deps.resolvePeerStageName(peer.peerId).then((liveName) => {
              if (!liveName || liveName === peer.stageName) return;
              const row = listEl.querySelector(
                `.contact-item[data-contact-user-id="${(window.CSS?.escape ?? ((v: string) => v))(peer.peerId)}"]`,
              ) as HTMLElement | null;
              if (!row) return;
              row.dataset.contactName = liveName;
              const nameEl = row.querySelector('.contact-item-name');
              if (nameEl) {
                const known = deps.getKnownPerson(peer.peerId);
                const display = buildDisplayName(liveName, known);
                for (const child of Array.from(nameEl.childNodes)) {
                  if (child.nodeType === Node.TEXT_NODE) {
                    child.nodeValue = display;
                    return;
                  }
                }
                nameEl.insertBefore(document.createTextNode(display), nameEl.firstChild);
              }
            });
          }
          if (deps.resolvePeerHeadshot && !deps.getCachedHeadshot?.(peer.peerId)) {
            void deps.resolvePeerHeadshot(peer.peerId).then((headshot) => {
              if (!headshot) return;
              const row = listEl.querySelector(
                `.contact-item[data-contact-user-id="${(window.CSS?.escape ?? ((v: string) => v))(peer.peerId)}"]`,
              ) as HTMLElement | null;
              const avatarEl = row?.querySelector('.contact-item-avatar');
              if (avatarEl) avatarEl.innerHTML = avatarInnerHtml(headshot, '?', deps.escapeHtml);
            });
          }
        }
      });
    }
    window.setTimeout(() => {
      if (typeof savedState.scrollTop === 'number') listEl.scrollTop = savedState.scrollTop;
    }, 0);
    if (listEl.dataset.contactsScrollBound !== '1') {
      listEl.dataset.contactsScrollBound = '1';
      // A scroll fires many events: save once it settles, not on each one.
      let scrollSave: ReturnType<typeof setTimeout> | undefined;
      listEl.addEventListener('scroll', () => {
        clearTimeout(scrollSave);
        scrollSave = setTimeout(persistControls, 400);
      }, { passive: true });
    }
}

/**
 * TODO §R1: renders immediately from whatever's already available locally — never
 * blocks first paint on `beforeRender`'s enrichment chain (mesh exchange sync + location
 * prefetch, up to ~3.2s worst case) — then re-renders in the background once that chain
 * resolves, so newly-discovered contacts and enriched badges/distance appear without a
 * second blocking wait. `contactsRenderSeq` lets a newer render (e.g. a fast sort change
 * right after the tab opens) win over a stale enrichment re-render, same guard the
 * function already relied on before this split.
 */
export async function displayContactsList(deps: ContactsViewDeps): Promise<void> {
  const renderSeq = ++contactsRenderSeq;
  const listEl = document.getElementById('contacts-list');
  if (!listEl) return;

  if (!deps.apiBase || !deps.currentUserId) {
    listEl.innerHTML = `<p style="text-align: center; padding: 40px 20px; color:var(--text-tertiary);">${deps.text('contactsUnavailable')}</p>`;
    return;
  }

  try {
    renderContactsListCore(deps, listEl);
  } catch {
    listEl.innerHTML = `<p style="text-align: center; padding: 40px 20px; color:var(--danger);">${deps.text('contactsUnavailable')}</p>`;
    return;
  }

  try {
    await runBeforeRender(deps);
  } catch {
    return;
  }
  // A newer render started while we awaited — let it win (its control values are fresher).
  if (renderSeq !== contactsRenderSeq) return;
  try {
    renderContactsListCore(deps, listEl);
  } catch {
    // The first-chunk render above already succeeded; leave it up rather than replacing
    // working content with an error from the enrichment-driven re-render.
  }
}

/**
 * Upserts a known-person entry (relationship label, nickname, custom label, rating, notes) on
 * the current user in place, then notifies listeners (`emit('saveKnownPerson', ...)`, e.g. for
 * persisting the updated user record) and refreshes the Contacts list.
 */
export function saveKnownPerson(
  userId: string,
  details: {
    labels: KnownPerson['labels'];
    nickname?: string;
    customLabel?: string;
    rating?: number;
    notes?: string;
  },
  deps: {
    getCurrentUser: () => { knownPeople?: KnownPerson[] } | null | undefined;
    emit: (event: string, payload: unknown) => void;
    refreshContactsList: () => void;
  },
): void {
  const currentUser = deps.getCurrentUser();
  if (!currentUser) return;
  const existing = (currentUser.knownPeople || []).find((entry) => entry.userId === userId);
  const nextEntry: KnownPerson = {
    userId,
    ...(existing?.identityPub ? { identityPub: existing.identityPub } : {}), ...(existing?.identityEpub ? { identityEpub: existing.identityEpub } : {}), ...(existing?.identityPinnedAt ? { identityPinnedAt: existing.identityPinnedAt } : {}),
    labels: details.labels,
    ...(details.nickname ? { nickname: details.nickname } : {}),
    ...(details.customLabel ? { customLabel: details.customLabel } : {}),
    ...(typeof details.rating === 'number' ? { rating: details.rating } : {}),
    ...(details.notes ? { notes: details.notes } : {}),
    addedAt: existing?.addedAt ?? new Date(),
  };
  const knownPeople = [
    ...(currentUser.knownPeople || []).filter((entry) => entry.userId !== userId),
    nextEntry,
  ];
  currentUser.knownPeople = knownPeople;
  deps.emit('saveKnownPerson', { userId, ...details });
  deps.refreshContactsList();
}

type SetBlockedDeps = {
  getCurrentUser: () => { blockedUserIds?: string[] } | null | undefined;
  apiBase: string;
  currentUserId: string | undefined;
  emit: (event: string, payload: unknown) => void;
  refreshContactsList: () => void;
};

/**
 * Blocks or unblocks a user: applied to `currentUser.blockedUserIds` at once, then the app layer
 * persists it (device first, hub in the background — see `setUserBlocked` in app.ts). Blocking is
 * a safety action: it must take effect immediately and offline (gui-responsiveness-audit.md F5).
 */
export async function setBlocked(
  userId: string, blocked: boolean, deps: SetBlockedDeps, notify?: BlockNotifyResult,
): Promise<void> {
  const currentUser = deps.getCurrentUser();
  if (!currentUser) return;
  currentUser.blockedUserIds = blocked
    ? Array.from(new Set([...(currentUser.blockedUserIds || []), userId]))
    : (currentUser.blockedUserIds || []).filter((candidate) => candidate !== userId);
  deps.emit('setUserBlocked', { userId, blocked, ...(notify?.recipientUserIds.length ? { notify } : {}) });
  deps.refreshContactsList();
}
