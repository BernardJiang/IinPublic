import { buildTalkIdentityKey } from '../../shared/cid';
import type { GPSCoordinate, User } from '../../shared/types';
import { getFlatAnswerHistory } from './answer-history-storage';
import { resolveExpiresAtMs } from './broadcast-audience-preview';
import type { CreatorReplyRow } from './creator-replies-view';
import { BROADCAST_ICON, noteTalkOpened, talkDirectionHtml, talkTypeIconHtml, talkTypeRowWordHtml } from './talk-type-look';
import { tagRowDetailsHtml } from './tag-row-details';
import { getMyTalks, readMyTalks } from './my-talks-storage';
import { shownName } from './person-names';
import { uncopyIncomingTalk } from './quick-incoming-talk-actions';
import { avatarInnerHtml } from './profile-avatar';
import { answeredByChatbot, avatarMarksHtml } from './avatar-marks';
import { renderRowsKeyed, type FlowRuns } from './render-rows-keyed';
import { redrawAfterPointerPress } from './pointer-redraw';
import { getPinnedIds, pinnedFirst, toggleListItemPin } from './list-pins';
import { filterIncomingTalkClusters, getTalkIntakeFilters } from './talk-intake-filters';
import { formatTalkExpiryTone, getIncomingQuestionCount } from './talk-list-metadata';
import { escapeHtml, tagAnswerSuffix, talkPairTagLabel } from './ui-formatters';
import { unansweredClusters } from './waiting-talks';
import { flyTagChips, starterChipsScrolledPast, starterGroupHeadings } from './tag-chip-fly';
import { applyStarterSections, toggleStarterSection } from './starter-sections';
import { syncFilterSummary } from './filter-summary';
import {
  clearTalkRowSelection,
  flowTagChips,
  getSelectedTalkRow,
  reapplyTalkRowSelection,
  toolbarActionApplies,
  type TalkToolbarAction,
} from './tag-tap-mode';
import { STARTER_TAGS_CONTACT_ID } from '../../shared/starter-tags';
import { isNearbyRoomId } from '../../shared/nearby-rooms';
import { pairTagRoles } from '../../shared/pair-tags';
import { incomingSortTime } from './starter-talk-seeds';
import type { TalkRowIntent } from './talks-row-gestures';
import { talkGroupKeys } from './talk-groups';
import { arrangeTalkGroups, bindTalkGroups, openChooseTalkGroup, toggleTalkGroup } from './talk-groups-view';
import { canShareIosTalk } from '../services/ios-app-ui';
import type { TalkStatsView } from '../../shared/talk-stats';
import { hasUnreviewedReplies } from './talk-reply-review';
import { formatKnownTalkActivity } from './survey-statistics-model';

/** A starter interest tag row, the local one or a person's copy in its place. */
const isStarterTagRow = (cluster: any): boolean => cluster?.starterContactId === STARTER_TAGS_CONTACT_ID || cluster?.starterSlot === true;
import type { UiTranslationKey } from './ui-translations';
import { graphOpenAttrs } from './graph-open';
import { answersLinkHtml, peopleLinkHtml, peopleWhoExchanged, bindGraphLinks, clearTalksFocus, getTalksFocus, peopleWhoLike, placeLinkHtml, placesOf, syncFocusChip, tagFaceHtml, tagText } from './graph-focus';
import { settingsStorage } from '../services/core-storage';
import { readExchanges } from '../services/exchange-view';
import { TALKS_TAB_STATE_KEY } from './talks-tab-state';

const TALKS_FIRST_CHUNK_SIZE = 25;
// Consecutive tag chips side by side, as `flowTagChips` lays them out.
const TALK_CHIP_FLOW: FlowRuns = { itemClass: 'talk-tag-chip', wrapperClass: 'talk-tag-chip-flow', groupedAfterClass: 'starter-tag-group-heading', groupedClass: 'is-grouped', mineItemClass: 'talk-tag-out', mineClass: 'is-mine' };

type PersonTarget = { type: 'person'; id: string; name: string };

type TalksListDocumentState = {
  renderSeq: number;
  mousedownDelegationBound: boolean;
  broadcastCheckboxBound: boolean;
  clickDelegationBound: boolean;
  latestDeps?: DisplayTalksListDeps;
};

const documentStates = new WeakMap<Document, TalksListDocumentState>();

function getDocumentState(): TalksListDocumentState {
  let state = documentStates.get(document);
  if (!state) {
    state = {
      renderSeq: 0,
      mousedownDelegationBound: false,
      broadcastCheckboxBound: false,
      clickDelegationBound: false,
    };
    documentStates.set(document, state);
  }
  return state;
}

export type DisplayTalksListDeps = {
  currentUser: User | undefined;
  currentLocation: GPSCoordinate | undefined;
  creatorReplyRows: CreatorReplyRow[];
  incomingTalkClusters: any[];
  talkStatsMap: Record<string, TalkStatsView>;
  talksShowIncoming: boolean;
  talksShowOutgoing: boolean;
  talksEnabledTypes: Set<string>;
  talksOutSortMode: 'attention' | 'recent' | 'oldest' | 'latest-reply' | 'matches' | 'responses' | 'match-rate' | 'weighted' | 'title';
  talksQuery: string;
  talksCompletionFilter: 'all' | 'unanswered' | 'answered' | 'ignored';
  talksOutcomeFilter: 'all' | 'match' | 'mismatch';
  talksDateFrom: string;
  talksDateTo: string;
  syncStatusBarMatchCount: () => void;
  deleteMyTalk: (talkId: string) => void;
  restoreIgnoredTalk: (talkId: string) => void;
  quickAnswerIncomingTag: (talkId: string, identityKey: string | undefined, checked: boolean) => void;
  quickIgnoreIncomingTalk: (talkId: string, identityKey: string | undefined) => void;
  quickCopyIncomingTalk: (talkId: string, identityKey: string | undefined) => void;
  showTalkDetail: (talkId: string, identityKey?: string) => void;
  showSurveyStatsDialog: (talkId: string) => void;
  showCreatorRepliesForTalk: (talkId: string, talkTitle: string) => void;
  setTalkDisabled: (talkId: string, disabled: boolean) => void;
  showNotification: (message: string, type: 'success' | 'error' | 'info' | 'warning') => void;
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
  bindTalksRowGestures: () => void;
  getMyConversations: () => Record<string, any>;
  formatReasonCounts: (counts: Record<string, number>) => string;
  displayContextualStatistics: (elementId: string, prefix?: string) => void;
  /** A tip shown once per device (then never again), e.g. how to tap a tag. */
  showTipOnce?: (key: string, message: string) => void;
  /** People I exchanged answers on this Talk's content with (the device graph's exchange index). */
  getCoExchangedPeople: (talk: any, excludePeerIds: Set<string>) => Array<{ id: string; name: string }>;
  formatTalkDistanceFromAuthor: (location: { latitude?: number; longitude?: number } | null | undefined) => string;
  formatTalkExpiration: (expiresAt: number | null | undefined) => string;
  formatTalkLanguage: (code: string) => string;
  formatTalkLocation: (radiusMiles: number | null | undefined) => string;
  formatTalkRelativeTime: (date: Date) => string;
  formatTalkType: (type: string) => string;
  getIncomingResponseCount: (talkId: string) => number;
  getPreferredTalkLanguage: () => string;
  pickIncomingRowTalkId: (cluster: any) => string;
  showTalkEditorDialog: (existingTalk?: any) => void;
  showTalkTemplatePicker: () => void;
  navigateToGraphNode: (target: PersonTarget) => void;
  showChooseWhoToDmPicker: (people: Array<{ id: string; name: string; byChatbot?: boolean }>) => void;
  emit: (event: string, payload: unknown) => unknown;
  persistTalksTabState: () => void;
  getTalksGestureSuppressClickUntil: () => number;
};

/** Owns Talks-tab filtering, rendering, delegated events, and progressive-render lifecycle. */
/**
 * Like or Pass a Talks row — the same on every row (owner design 2026-11-21). Like is a tap, a
 * swipe right or down, or the AppBar's ♡; Pass is the row's ✕, a swipe left, or the AppBar's ✕.
 * - Incoming tag (Pair-tag too): Like likes it and moves it to Outgoing; liking a starter tag also
 *   passes the starter tags scrolled past above it. Pass passes that tag only.
 * - Incoming Flow / Survey / Route: Like opens it to answer; Pass ignores it.
 * - My own row (Outgoing): Pass is undo — a liked tag is passed, a copy is removed, a Talk I made
 *   is deleted. Like does nothing there (a tap on a card opens it, as before).
 * - A passed row: Like takes it back; Pass does nothing.
 */
export function actOnTalkRow(row: HTMLElement, intent: TalkRowIntent, deps: DisplayTalksListDeps): void {
  if (row.getAttribute('aria-busy') === 'true') return;
  const talkId = row.dataset.talkId || '';
  const identityKey = row.dataset.identityKey || undefined;
  const role = row.dataset.role || '';
  const isTag = row.classList.contains('talk-tag-chip');
  if (!talkId && !identityKey) return;
  if (role === 'ignored') {
    if (intent !== 'like') return;
    if (isTag) deps.quickAnswerIncomingTag(talkId, undefined, true);
    else deps.restoreIgnoredTalk(talkId);
    return;
  }
  if (role === 'copied' || role === 'created') {
    if (!talkId) return;
    if (intent !== 'pass') {
      // A tag switched off in an earlier version is open: a tap likes it, and a liked tag is public.
      if (isTag && row.classList.contains('talk-broadcast-disabled')) {
        deps.setTalkDisabled(talkId, false);
        deps.showNotification(deps.t('talksBroadcastEnabled'), 'success');
      }
      else if (isTag && role === 'created' && canShareIosTalk()) deps.showSurveyStatsDialog(talkId);
      // Already mine: a tap points at the ✕ (undo) instead of doing nothing (phone-path 10).
      else if (isTag) hintRowPass(row);
      return;
    }
    const undo = (): void => {
      if (role === 'created') deps.deleteMyTalk(talkId);
      else if (isTag) deps.quickIgnoreIncomingTalk(talkId, undefined);
      else uncopyIncomingTalk(talkId, { showNotification: deps.showNotification, t: deps.t, refreshTalksList: () => displayTalksList(deps) });
    };
    if (isTag) flyTagChips([{ chip: row, direction: 'pass' }], undo);
    else undo();
    return;
  }
  if (!isTag) {
    if (intent === 'like') {
      noteTalkOpened(row.dataset.incomingType || '', talkId);
      deps.showTalkDetail(talkId, identityKey);
    }
    else deps.quickIgnoreIncomingTalk(talkId, identityKey);
    return;
  }
  // Liked or passed a moment ago, waiting for the list to redraw: nothing more to do.
  if (row.dataset.decided === 'true') return;
  const like = intent === 'like';
  // A tag I already decided myself is never passed by a Like below it: someone's copy of it can
  // arrive and sit undecided for a moment before the chatbot answers it (browser starter-tags,
  // 2026-11-22: Dee's liked Thrillers was passed by her next Like).
  const decided = decidedTagIdentities();
  const passedAbove = like ? starterChipsScrolledPast(row).filter((chip) => !decided.has(chip.dataset.identityKey || '')) : [];
  // Decided now, on the page too: until the list redraws, these chips must not count as unanswered.
  for (const chip of [...passedAbove, row]) chip.dataset.decided = 'true';
  flyTagChips([
    ...passedAbove.map((above) => ({ chip: above, direction: 'pass' as const })),
    { chip: row, direction: like ? 'like' as const : 'pass' as const },
  ], () => {
    for (const above of passedAbove) deps.quickIgnoreIncomingTalk(above.dataset.talkId || '', above.dataset.identityKey || undefined);
    if (like) deps.quickAnswerIncomingTag(talkId, identityKey, true);
    else deps.quickIgnoreIncomingTalk(talkId, identityKey);
  });
}

/** Content identities of the tags I liked or passed myself. */
function decidedTagIdentities(): Set<string> {
  const decided = new Set<string>();
  for (const entry of Object.values<any>(readMyTalks())) {
    const talk = entry?.fullTalk;
    if (String(talk?.type || '').toLowerCase() !== 'tag' || !['copied', 'ignored', 'created'].includes(String(entry?.role || ''))) continue;
    try { decided.add(buildTalkIdentityKey(talk)); } catch { /* not a tag we can key */ }
  }
  return decided;
}

const ROW_PASS_HINT_MS = 900;

/** Briefly highlights a row's ✕: the answer to a tap on a tag that is already mine. */
function hintRowPass(row: HTMLElement): void {
  const pass = row.querySelector<HTMLElement>('.talk-row-pass');
  if (!pass) return;
  pass.classList.add('talk-row-pass-hint');
  window.setTimeout(() => pass.classList.remove('talk-row-pass-hint'), ROW_PASS_HINT_MS);
}

/** A swipe on a row (talks-row-gestures.ts), with the deps of the latest render. */
export function actOnTalkRowFromGesture(row: HTMLElement, intent: TalkRowIntent): void {
  const deps = getDocumentState().latestDeps;
  if (deps) actOnTalkRow(row, intent, deps);
}

/** A toolbar action on the long-press-selected row. */
function actOnSelectedRow(action: TalkToolbarAction, deps: DisplayTalksListDeps): void {
  const row = getSelectedTalkRow();
  if (!row || !toolbarActionApplies(action, row)) return;
  if (action === 'pin') {
    toggleListItemPin('talks', row.dataset.pinId || '');
    displayTalksList(deps);
    return;
  }
  if (action === 'group') return openChooseTalkGroup(row);
  clearTalkRowSelection();
  actOnTalkRow(row, action, deps);
}

export function displayTalksList(deps: DisplayTalksListDeps, requestStats = true): void {
  bindGraphLinks();
  const documentState = getDocumentState();
  documentState.latestDeps = deps;
  const talksList = document.getElementById('talks-list');
  if (!talksList) return;
  const renderSeq = ++documentState.renderSeq;
  deps.syncStatusBarMatchCount();

  const myTalks = getMyTalks();
  const pinnedTalkIds = getPinnedIds('talks');
  const incomingPinKey = (cluster: any, talkId: string): string => `in:${String(cluster?.identityKey || talkId)}`;
  // Pinning is a toolbar mode (📌, tag-tap-mode.ts); a row shows a badge only while it is pinned.
  const pinButtonHtml = (pinKey: string): string => {
    if (!pinnedTalkIds.has(pinKey)) return '';
    const label = deps.t('unpinItem');
    return `<span class="talk-pin-badge" data-testid="talk-pin-badge" data-pin-id="${escapeHtml(pinKey)}" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">📌</span>`;
  };
  // One ✕ per row, top right (owner 2026-11-21): Pass on an incoming row, undo on my own row.
  const passButtonHtml = (undo: boolean): string => {
    const label = deps.t(undo ? 'talksRowUndo' : 'talksTagPass');
    return `<button type="button" class="talk-row-pass" data-testid="talk-row-pass" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">×</button>`;
  };
  // A non-tag talk is copied into My Talks (and so re-broadcast) only by the user's own choice:
  // this toggle. Same look as the pin; ✓ once copied.
  const copyButtonHtml = (talkId: string, identityKey: string): string => {
    const copied = myTalks[talkId]?.role === 'copied';
    const label = deps.t(copied ? 'talksRemoveCopy' : 'talksCopyToMyTalks');
    return `<button type="button" class="list-pin-button talk-copy-button ${copied ? 'is-copied' : ''}" data-testid="talk-copy-toggle" data-talk-id="${escapeHtml(talkId)}" data-identity-key="${escapeHtml(identityKey)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" aria-pressed="${copied}">📋</button>`;
  };

  // One-time delegation on body: use mousedown so we run before any re-render can replace the DOM (click fires later and target can be gone)
  if (!documentState.mousedownDelegationBound) {
    documentState.mousedownDelegationBound = true;
    document.body.addEventListener(
      'mousedown',
      (e) => {
        if (e.button !== 0) return; // only left button
        const target = e.target as HTMLElement;
        // #item-details-popup: the long-press details popup relocates a row's
        // .talk-item-details out of #talks-list (showDetailsPopupFor) — its surviving
        // interactive content (survey-stats-btn) needs to still be reachable there.
        if (!target.closest('#talks-list') && !target.closest('#item-details-popup')) return;
        // 📊 Results inside the long-press details popup (every type but a Tag; the row's own
        // 📊 count does the same through the click handler below).
        const surveyStatsBtn = target.closest('.survey-stats-btn');
        if (surveyStatsBtn) {
          e.preventDefault();
          e.stopPropagation();
          const talkId = (surveyStatsBtn as HTMLElement).dataset.talkId;
          if (talkId) {
            setTimeout(() => {
              document.getElementById('close-item-details-popup')?.click();
              deps.showSurveyStatsDialog(talkId);
            }, 0);
          }
          return;
        }
        // Only reachable from inside the long-press details popup (OUT rows with ≥1 response).
        const viewResponsesBtn = target.closest('.talk-view-responses-btn');
        if (viewResponsesBtn) {
          e.preventDefault();
          e.stopPropagation();
          const el = viewResponsesBtn as HTMLElement;
          const talkId = el.dataset.talkId || '';
          const talkTitle = el.dataset.talkTitle || '';
          if (talkId) {
            setTimeout(() => {
              // Close via the popup's own close button (not a raw .remove()) so it
              // properly returns .talk-item-details — this button's own container —
              // to its row first, instead of deleting it along with the modal.
              document.getElementById('close-item-details-popup')?.click();
              deps.showCreatorRepliesForTalk(talkId, talkTitle);
            }, 0);
          }
          return;
        }
      },
      { capture: true },
    );
  }
  // Broadcast on/off is one 📣 icon over a native checkbox (UI-11), so it uses 'change' — not the
  // mousedown-capture pattern above, which exists to hijack custom-behavior elements before a
  // native default (checked state, focus) applies.
  if (!documentState.broadcastCheckboxBound) {
    documentState.broadcastCheckboxBound = true;
    document.body.addEventListener('change', (e) => {
      const checkbox = (e.target as HTMLElement).closest('.talk-broadcast-toggle-checkbox') as HTMLInputElement | null;
      if (!checkbox) return;
      const talkId = checkbox.dataset.talkId;
      if (!talkId) return;
      const disabled = !checkbox.checked;
      deps.setTalkDisabled(talkId, disabled);
      deps.showNotification(deps.t(disabled ? 'talksBroadcastDisabled' : 'talksBroadcastEnabled'), 'success');
    });
  }
  deps.bindTalksRowGestures();
  bindTalkGroups({ t: deps.t, tf: deps.tf, refresh: () => displayTalksList(documentState.latestDeps || deps) });

  // Sort all talks by last interaction
  const allEntries = Object.entries(myTalks)
    .filter(([, talk]: [string, any]) => talk?.fullTalk?.practiceOnly !== true)
    .sort(
      ([, a]: [string, any], [, b]: [string, any]) =>
        new Date(b.lastInteraction || 0).getTime() - new Date(a.lastInteraction || 0).getTime(),
    );
  // OUT: talks this user created or copied (can broadcast)
  const conversations = deps.getMyConversations();
  const repliesByTalk = new Map<string, CreatorReplyRow[]>();
  for (const reply of deps.creatorReplyRows) {
    const replies = repliesByTalk.get(reply.talkId);
    if (replies) replies.push(reply);
    else repliesByTalk.set(reply.talkId, [reply]);
  }
  const conversationsByTalk = new Map<string, number>();
  for (const conversation of Object.values(conversations)) {
    const talkId = conversation.talkId;
    if (talkId) conversationsByTalk.set(talkId, (conversationsByTalk.get(talkId) ?? 0) + 1);
  }
  type OutMetrics = {
    responses: number;
    matches: number;
    ignores: number;
    mismatches: number;
    matchRate: number;
    latestResponseAt: number;
    unreviewed: boolean;
    weighted: number;
  };
  const metricsByTalk = new Map<string, OutMetrics>();
  const outMetrics = (talkId: string): OutMetrics => {
    const cached = metricsByTalk.get(talkId);
    if (cached) return cached;
    const stats = deps.talkStatsMap[talkId];
    const replies = repliesByTalk.get(talkId) ?? [];
    const derivedMatches = conversationsByTalk.get(talkId) ?? 0;
    const matches = Math.max(stats?.matches ?? 0, derivedMatches, replies.filter((reply) => reply.outcome === 'match').length);
    const responses = Math.max(stats?.responses ?? 0, derivedMatches, replies.length);
    const ignores = Math.max(stats?.ignores ?? 0, replies.filter((reply) => reply.outcome === 'ignore').length);
    const mismatches = Math.max(0, replies.filter((reply) => reply.outcome === 'mismatch').length || responses - matches - ignores);
    const matchRate = responses > 0 ? matches / responses : 0;
    const latestResponseAt = stats?.latestObservedAt ?? 0;
    const unreviewed = deps.talksOutSortMode === 'attention' && hasUnreviewedReplies(deps.currentUser?.id ?? '', talkId, stats);
    // Visible factors only: matches dominate, then match rate and reply volume; ignores/mismatches lower rank.
    const weighted = matches * 100 + Math.round(matchRate * 25) + Math.min(responses, 20) - ignores * 4 - mismatches * 2;
    const metrics = { responses, matches, ignores, mismatches, matchRate, latestResponseAt, unreviewed, weighted };
    metricsByTalk.set(talkId, metrics);
    return metrics;
  };
  // OUT: talks this user created or copied (can broadcast), with creator-selectable ranking.
  const outEntries = allEntries
    .filter(([, t]: [string, any]) => t.role === 'created' || t.role === 'copied')
    .sort(([idA, a]: [string, any], [idB, b]: [string, any]) => {
      const aa = outMetrics(idA);
      const bb = outMetrics(idB);
      if (deps.talksOutSortMode === 'attention') {
        if (aa.unreviewed !== bb.unreviewed) return Number(bb.unreviewed) - Number(aa.unreviewed);
        if (aa.unreviewed && aa.latestResponseAt !== bb.latestResponseAt) return bb.latestResponseAt - aa.latestResponseAt;
      }
      if (deps.talksOutSortMode === 'oldest') return new Date(a.lastInteraction || 0).getTime() - new Date(b.lastInteraction || 0).getTime();
      if (deps.talksOutSortMode === 'latest-reply' && bb.latestResponseAt !== aa.latestResponseAt) return bb.latestResponseAt - aa.latestResponseAt;
      if (deps.talksOutSortMode === 'matches' && bb.matches !== aa.matches) return bb.matches - aa.matches;
      if (deps.talksOutSortMode === 'responses') {
        const knownA = deps.talkStatsMap[idA]?.knownResponders ?? -1;
        const knownB = deps.talkStatsMap[idB]?.knownResponders ?? -1;
        if (knownA !== knownB) return knownB - knownA;
      }
      if (deps.talksOutSortMode === 'match-rate' && bb.matchRate !== aa.matchRate) return bb.matchRate - aa.matchRate;
      if (deps.talksOutSortMode === 'weighted' && bb.weighted !== aa.weighted) return bb.weighted - aa.weighted;
      if (deps.talksOutSortMode === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
      return new Date(b.lastInteraction || 0).getTime() - new Date(a.lastInteraction || 0).getTime();
    });
  // IN: backend-consolidated incoming talks (content-hash merged)
  const rawIncomingEntries = (deps.incomingTalkClusters || []).filter((c: any) => c && c.identityKey);
  // Starter tags are chosen by the UI language already (OPEN-87); intake filters apply to people.
  const isStarter = (c: any) => c?.starterContactId === STARTER_TAGS_CONTACT_ID;
  const filteredIncoming = filterIncomingTalkClusters(
    rawIncomingEntries.filter((c: any) => !isStarter(c)),
    deps.currentUser?.talkFilters || getTalkIntakeFilters(),
    deps.currentLocation,
  );
  const incomingFilterResult = { ...filteredIncoming, visible: [...rawIncomingEntries.filter(isStarter), ...filteredIncoming.visible] };
  const hiddenReasonsText = deps.formatReasonCounts(incomingFilterResult.hiddenByReason);
  const backendInEntries = unansweredClusters(incomingFilterResult.visible);
  // Answered talks are retained locally after they leave the actionable inbox. Put
  // them back in IN as read-only history so All/IN remains a complete talk ledger.
  const answeredIncomingEntries = allEntries
    // Completion and ownership are independent dimensions. Auto-save (or a manual Add
    // before answering) changes a received talk's role to `copied`, but it must still be
    // recoverable as read/answered IN history. Self-authored completions have no senders and
    // remain OUT-only.
    .filter(([, talk]: [string, any]) => {
      const hasCompletedAnswers = Array.isArray(talk?.completedAnswers) && talk.completedAnswers.length > 0;
      const hasSenders = Array.isArray(talk?.senders) && talk.senders.length > 0;
      const isAcceptedCopiedTag = String(talk?.type || talk?.fullTalk?.type || '').toLowerCase() === 'tag'
        && talk?.role === 'copied';
      return !isAcceptedCopiedTag && (talk?.role === 'answered' || (hasCompletedAnswers && hasSenders));
    })
    .map(([talkId, talk]: [string, any]) => {
      const fullTalk = talk?.fullTalk || {};
      const senderNames = Array.isArray(talk?.senders) ? talk.senders : [];
      const primaryName = String(senderNames[0] || talk?.senderName || deps.t('settingsUnknown'));
      return {
        identityKey: `answered:${talkId}`,
        title: String(talk?.title || fullTalk?.title || deps.t('talksIncomingFallback')),
        type: String(talk?.type || fullTalk?.type || 'flow'),
        language: String(fullTalk?.language || talk?.language || 'en'),
        latestTalk: fullTalk,
        senders: { [talkId]: { senderName: primaryName } },
        isAnswered: true,
        outcome: talk?.outcome,
        ...(talk?.answeredBy === 'chatbot' ? { answeredBy: 'chatbot' } : {}),
        questionCount: Array.isArray(fullTalk?.questions) ? fullTalk.questions.length : 0,
        updatedAt: talk?.lastInteraction || talk?.timestamp || Date.now(),
        expiresAt: fullTalk?.expiresAt ?? talk?.expiresAt,
        locationRadiusMiles: fullTalk?.locationRadiusMiles ?? talk?.locationRadiusMiles,
        latestTalkId: talkId,
      };
    });
  const ignoredIncomingEntries = allEntries
    .filter(([, talk]: [string, any]) => talk?.role === 'ignored')
    .map(([talkId, talk]: [string, any]) => {
      const fullTalk = talk?.fullTalk || {};
      const senderIds = Array.isArray(talk?.senders) ? talk.senders : [];
      const senders = Object.fromEntries(senderIds.map((senderId: string, index: number) => [
        `${talkId}:${index}`,
        { senderId, senderName: senderId },
      ]));
      return {
        identityKey: `ignored:${talkId}`,
        title: String(talk?.title || fullTalk?.title || deps.t('talksIncomingFallback')),
        type: String(talk?.type || fullTalk?.type || 'flow'),
        language: String(fullTalk?.language || talk?.language || 'en'),
        latestTalk: fullTalk,
        senders,
        isIgnored: true,
        isAnswered: false,
        outcome: talk?.outcome,
        questionCount: Array.isArray(fullTalk?.questions) ? fullTalk.questions.length : 0,
        updatedAt: talk?.lastInteraction || talk?.timestamp || Date.now(),
        expiresAt: fullTalk?.expiresAt ?? talk?.expiresAt,
        locationRadiusMiles: fullTalk?.locationRadiusMiles ?? talk?.locationRadiusMiles,
        latestTalkId: talkId,
      };
    });
  const allIncomingEntries = [...ignoredIncomingEntries, ...answeredIncomingEntries, ...backendInEntries];
  // A Me answer's 💬 (graph-focus.ts): only the Talks that asked that question.
  const focus = getTalksFocus();
  syncFocusChip('talks-focus-chip', focus?.label ?? null, deps.t, () => { clearTalksFocus(); displayTalksList(deps); });
  const focusIds = (entry: any, isIncoming: boolean): string[] => (isIncoming
    ? [entry?.latestTalkId, entry?.latestTalk?.id, String(entry?.identityKey || '').replace(/^ignored:/, ''), ...Object.keys(entry?.talkIds || {})]
    : [entry[0], entry[1]?.fullTalk?.id]).filter(Boolean).map(String);
  const matchesTalkFilter = (entry: any, isIncoming: boolean): boolean => {
    // Narrowed to a question's Talks: exactly those, whatever the other filters say (as Me does).
    if (focus) return focusIds(entry, isIncoming).some((id) => focus.talkIds.includes(id));
    const talk = isIncoming ? entry : entry[1];
    const type = String(talk?.type || talk?.fullTalk?.type || talk?.latestTalk?.type || 'flow').toLowerCase();
    const title = String(talk?.title || talk?.fullTalk?.title || talk?.latestTalk?.title || '').toLowerCase();
    const query = deps.talksQuery.trim().toLowerCase();
    const answered = isIncoming ? !!talk?.isAnswered : false;
    const ignored = isIncoming ? !!talk?.isIgnored : false;
    const outcome = String(talk?.outcome || talk?.latestTalk?.outcome || '').toLowerCase();
    const timestamp = new Date(talk?.updatedAt || talk?.lastInteraction || talk?.timestamp || 0).getTime();
    const from = deps.talksDateFrom ? new Date(`${deps.talksDateFrom}T00:00:00`).getTime() : Number.NEGATIVE_INFINITY;
    const to = deps.talksDateTo ? new Date(`${deps.talksDateTo}T23:59:59.999`).getTime() : Number.POSITIVE_INFINITY;
    return (!query || title.includes(query))
      && deps.talksEnabledTypes.has(type)
      && (!isIncoming || deps.talksOutcomeFilter === 'all' || outcome === deps.talksOutcomeFilter)
      && timestamp >= from && timestamp <= to
      && (!isIncoming || (deps.talksCompletionFilter === 'ignored'
        ? ignored
        : !ignored && (deps.talksCompletionFilter === 'all'
          || (deps.talksCompletionFilter === 'answered' && answered)
          || (deps.talksCompletionFilter === 'unanswered' && !answered))));
  };
  const filteredOutEntries = deps.talksShowOutgoing || focus
    ? outEntries.filter((entry) => matchesTalkFilter(entry, false))
    : [];
  const inEntries = deps.talksShowIncoming || focus
    ? allIncomingEntries
        .filter((entry) => matchesTalkFilter(entry, true))
        .sort((a: any, b: any) => {
          if (a.isAnswered !== b.isAnswered) return a.isAnswered ? 1 : -1;
          if (deps.talksOutSortMode === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
          if (deps.talksOutSortMode === 'oldest') return incomingSortTime(a) - incomingSortTime(b);
          return incomingSortTime(b) - incomingSortTime(a);
        })
    : [];
  // The In / Out boxes carry their counts; the other tabs' numbers are the AppBar's links
  // (status-links.ts), so there is no stats line inside the view (owner, 2026-11-16).
  const inCount = document.getElementById('talks-count-in');
  if (inCount) inCount.textContent = String(inEntries.length);
  const outCount = document.getElementById('talks-count-out');
  if (outCount) outCount.textContent = String(filteredOutEntries.length);
  const talksIncomingCheckbox = document.getElementById('talks-filter-incoming') as HTMLInputElement | null;
  if (talksIncomingCheckbox) talksIncomingCheckbox.checked = deps.talksShowIncoming;
  const talksOutgoingCheckbox = document.getElementById('talks-filter-outgoing') as HTMLInputElement | null;
  if (talksOutgoingCheckbox) talksOutgoingCheckbox.checked = deps.talksShowOutgoing;
  document.querySelectorAll<HTMLInputElement>('.talks-type-checkbox').forEach((checkbox) => {
    checkbox.checked = deps.talksEnabledTypes.has(checkbox.value);
  });
  const talksSort = document.getElementById('talks-out-sort-order') as HTMLSelectElement | null;
  if (talksSort) talksSort.value = deps.talksOutSortMode;
  const talksQuery = document.getElementById('talks-filter-query') as HTMLInputElement | null;
  if (talksQuery && talksQuery.value !== deps.talksQuery) talksQuery.value = deps.talksQuery;
  const talksCompletionFilter = document.getElementById('talks-filter-completion') as HTMLSelectElement | null;
  if (talksCompletionFilter) talksCompletionFilter.value = deps.talksCompletionFilter;
  const talksOutcomeFilter = document.getElementById('talks-filter-outcome') as HTMLSelectElement | null;
  if (talksOutcomeFilter) talksOutcomeFilter.value = deps.talksOutcomeFilter;
  const talksDateFrom = document.getElementById('talks-filter-date-from') as HTMLInputElement | null;
  const talksDateTo = document.getElementById('talks-filter-date-to') as HTMLInputElement | null;
  if (talksDateFrom) talksDateFrom.value = deps.talksDateFrom;
  if (talksDateTo) talksDateTo.value = deps.talksDateTo;
  syncFilterSummary('talks', deps.tf('talksPlainSummary', { count: inEntries.filter((entry: any) => !entry.isAnswered).length, mine: filteredOutEntries.length }), deps.t);

  if (filteredOutEntries.length === 0 && inEntries.length === 0) {
    const hasTalkHistory = allEntries.length > 0 || rawIncomingEntries.length > 0;
    redrawAfterPointerPress(talksList, () => {
      if (renderSeq !== documentState.renderSeq) return;
      talksList.innerHTML = `
      <div class="empty-state" style="padding: 60px 20px; text-align: center;">
        <div style="font-size: 3em; margin-bottom: 16px;">💬</div>
        <p style="font-size: 1.2em; color:var(--text-secondary); margin-bottom: 8px;">${deps.t('talksNoTalks')}</p>
        <p style="font-size: 0.9em; color:var(--text-tertiary);">${deps.t(focus?.peerId ? 'mapTalksEmpty' : 'talksNoTalksHelp')}</p>
        ${hiddenReasonsText ? `<p style="font-size: 0.85em; color:var(--text-tertiary); margin-top: 8px;">${escapeHtml(hiddenReasonsText)}</p>` : ''}
        ${!hasTalkHistory && !focus ? `<div class="talks-starter-actions">
          <button type="button" class="btn" id="talks-starter-more" data-testid="talks-starter-more">${escapeHtml(deps.t('talksStarterMore'))}</button>
          <button type="button" class="btn" id="talks-starter-scratch" data-testid="talks-starter-scratch">${escapeHtml(deps.t('talksStarterScratch'))}</button>
        </div>` : ''}
      </div>
    `;
      talksList.querySelector('#talks-starter-more')?.addEventListener('click', deps.showTalkTemplatePicker);
      talksList.querySelector('#talks-starter-scratch')?.addEventListener('click', () => deps.showTalkEditorDialog());
    });
  } else {
    // TODO §R2: named so it can be passed to renderListProgressively as `renderRow`,
    // instead of an inline .map() callback over the entire list at once.
    const renderOutRow = ([talkId, talk]: [string, any]): string => {
                const stats = deps.talkStatsMap[talkId];
                // A Talk I created under its own id travels under its graph id: a conversation the
                // other side opened through it carries that one. The exchange log records the match
                // under my id either way.
                const ownIds = new Set([talkId, String(talk?.fullTalk?.graphTalkId || '')].filter(Boolean));
                const matchedPeople = Object.values(conversations)
                  .filter((c: any) => ownIds.has(String(c.talkId || '')) && c.otherUserId)
                  .map((c: any) => ({
                    id: String(c.otherUserId),
                    name: shownName(String(c.otherUserId), String(c.otherUserName || '')),
                  }));
                for (const exchange of readExchanges()) {
                  if (exchange.talkId !== talkId || exchange.outcome !== 'match' || exchange.direction === 'received') continue;
                  if (matchedPeople.some((p) => p.id === exchange.peerId)) continue;
                  matchedPeople.push({ id: exchange.peerId, name: shownName(exchange.peerId, String(exchange.peerName || exchange.peerId)) });
                }
                const matchedNames = matchedPeople.map((p) => p.name);
                const byChatbot = matchedPeople.length > 1 ? answeredByChatbot(ownIds) : null; // only the chooser shows avatars
                const metrics = outMetrics(talkId);
                const observedActivity = formatKnownTalkActivity(stats, deps.t, deps.tf);
                const resultCount = stats?.knownResponders ?? metrics.responses;
                const statsLine = stats || metrics.responses > 0
                  ? deps.tf('talksStats', {
                      responses: metrics.responses,
                      matches: metrics.matches,
                      mismatches: metrics.mismatches,
                      ignores: metrics.ignores,
                      rate: Math.round(metrics.matchRate * 100),
                    })
                  : deps.t('talksNoStats');
                // The row says how many answered (📊) and matched; the rest is in the long-press details.
                const rowMatches = metrics.matches > 0
                  ? deps.tf(metrics.matches === 1 ? 'statusBarMatch' : 'statusBarMatches', { count: metrics.matches })
                  : '';
                const rankLine = deps.talksOutSortMode === 'weighted'
                  ? `<div class="talk-weighted-score" style="font-size:0.82em;color:var(--text-tertiary);margin-top:4px;">${deps.tf('talksWeightedScore', { score: metrics.weighted })}</div>`
                  : metrics.unreviewed && deps.talksOutSortMode === 'attention'
                    ? `<div class="talk-weighted-score" data-unreviewed-replies>${escapeHtml(deps.t('talksUnreviewedReplies'))}</div>`
                  : deps.talksOutSortMode === 'latest-reply' && observedActivity
                    ? `<div class="talk-weighted-score" style="font-size:0.82em;color:var(--text-tertiary);margin-top:4px;">${escapeHtml(observedActivity)}</div>`
                    : '';
                const matchedLine =
                  matchedPeople.length > 0
                    ? `<div class="talk-item-matched talk-matched-people one-line" data-matched-people="${escapeHtml(JSON.stringify(matchedPeople.map((p) => (byChatbot?.has(p.id) ? { ...p, byChatbot: true } : p))))}" style="font-size: 0.85em; color: var(--success-text); margin-top: 4px; cursor: pointer;">${deps.tf('talksMatchedWith', { names: escapeHtml(matchedNames.join(', ')) })}</div>`
                    : '';
                // TODO §Q build-order item 17: "people I've separately exchanged this same
                // content with" (e.g. a separate broadcast round), from this device's own graph
                // only. Excludes people already shown by matchedLine above (this row's own partners).
                const coExchangedPeople = talk.fullTalk
                  ? deps.getCoExchangedPeople(talk.fullTalk, new Set(matchedPeople.map((p) => p.id)))
                  : [];
                const coExchangedLine =
                  coExchangedPeople.length > 0
                    ? `<div class="talk-item-co-exchanged talk-matched-people" data-matched-people="${escapeHtml(JSON.stringify(coExchangedPeople))}" style="font-size: 0.85em; color: var(--accent-text); margin-top: 4px; cursor: pointer;">${deps.tf('talksAlsoExchangedWith', { names: escapeHtml(coExchangedPeople.map((p) => p.name).join(', ')) })}</div>`
                    : '';
                const disabled = !!talk.disabled;
                const expText = deps.formatTalkExpiration(talk.expiresAt);
                const locText = deps.formatTalkLocation(talk.locationRadiusMiles);
                // TODO §Z popup-variant review: match the IN details popup's tone-colored
                // expiry chip (formatTalkExpiryTone) instead of OUT's own plain, uncolored
                // text — my own sent talks approaching expiry deserve the same at-a-glance
                // urgency cue an incoming talk's expiry already gets.
                const expiryTone = formatTalkExpiryTone(talk.expiresAt);
                // Icon-only badges, not text: direction/copy-state and type are already
                // conveyed by shape (this icon) and color (typeAccent border) — a text
                // label alongside both would just repeat the same fact in words. The
                // translated label still exists for a11y/tooltip/screen-reader purposes.
                const roleBadge = talk.role === 'copied'
                  ? `<span class="talk-badge talk-badge-copied" title="${escapeHtml(deps.t('talksCopied'))}" style="background:var(--accent-soft);color:var(--accent-text);">📋<span class="visually-hidden"> ${deps.t('talksCopied')}</span></span>`
                  : `<span class="talk-badge talk-badge-created" title="${escapeHtml(deps.t('talksCreated'))}" style="background:var(--accent-soft);color:var(--accent-text);">📝<span class="visually-hidden"> ${deps.t('talksCreated')}</span></span>`;
                // A received talk the chatbot answered (and auto-copy saved here): same 🤖 record.
                const outByChatbot = talk.role === 'copied' && talk.answeredBy === 'chatbot';
                const outChatbotBadge = outByChatbot
                  ? `<span class="talk-badge talk-badge-chatbot" data-testid="talk-answered-by-chatbot" title="${escapeHtml(deps.t('talksAnsweredByChatbot'))}">🤖<span class="visually-hidden"> ${escapeHtml(deps.t('talksAnsweredByChatbot'))}</span></span>`
                  : '';
                const talkTypeLower = String(talk.type || talk.fullTalk?.type || '').toLowerCase();
                const talkLanguage = String(talk.language || talk.fullTalk?.language || 'en').toLowerCase();
                if (talkTypeLower === 'tag') {
                  return `
      <div class="talk-list-item talk-tag-chip talk-tag-out is-liked${talkPairTagLabel(talk) ? ' talk-type-pair' : ''} ${disabled ? 'talk-broadcast-disabled' : 'talk-broadcast-enabled'}" data-talk-id="${talkId}" data-pin-id="${escapeHtml(`out:${talkId}`)}" data-role="${talk.role || 'created'}" data-talk-type="tag" title="${escapeHtml(observedActivity)}" data-pass-label="${escapeHtml(deps.t('talksRowUndo'))}" role="button" tabindex="0" aria-label="${escapeHtml(`${deps.t('talksTagLiked')}: ${talk.title || ''}`)}">
        ${talkDirectionHtml('out', deps.t('talksOutgoingSection'))}
        ${tagFace({ state: 'liked', talk, talkId, suffixHtml: tagAnswerSuffix(talk) })}
        ${pinButtonHtml(`out:${talkId}`)}
        ${passButtonHtml(true)}
      </div>
    `;
                }
                // Row is a single tap target (opens the editor) plus a gesture, not a row of
                // buttons: the 📣 icon at the top left is the one persistent explicit control
                // (broadcast on/off; a tag has none, a liked tag is always public); everything
                // else that used to be a button moved to a different mechanism — 🗑️ delete ->
                // swipe-left gesture, ℹ️ details -> long-press (still the exact same
                // .talk-item-details/showDetailsPopupFor content, nothing dropped), 📊 survey
                // results -> the at-a-glance number now lives in the stats line, with the full
                // breakdown dashboard one tap away inside that same long-press popup instead of
                // its own row button. matchedLine stays visible on the row: it's the interactive
                // N3 click-to-DM affordance, not decorative detail.
                return `
      <div class="talk-list-item talk-direction-out talk-type-${escapeHtml(talkTypeLower || 'flow')} ${disabled ? 'talk-broadcast-disabled' : 'talk-broadcast-enabled'}${outByChatbot ? ' talk-answered-by-chatbot' : ''}" data-talk-id="${talkId}" data-pin-id="${escapeHtml(`out:${talkId}`)}" data-role="${talk.role || 'created'}" data-talk-type="${escapeHtml(talkTypeLower || 'flow')}" data-pass-label="${escapeHtml(deps.t('talksRowUndo'))}"${outByChatbot ? ' data-answered-by="chatbot"' : ''}>
        ${talkDirectionHtml('out', deps.t('talksOutgoingSection'))}
        <div class="talk-item-header">
          <label class="talk-icon-badge talk-broadcast-toggle" title="${escapeHtml(deps.t(disabled ? 'talksBroadcastOff' : 'talksBroadcastOn'))}">
            <input type="checkbox" role="switch" class="talk-broadcast-toggle-checkbox" data-talk-id="${talkId}" ${disabled ? '' : 'checked'} aria-label="${escapeHtml(deps.t('talksBroadcast'))}">
            <span class="talk-broadcast-icon" aria-hidden="true">${BROADCAST_ICON}</span>
          </label>
          ${outChatbotBadge}
          <div class="talk-item-title one-line">${escapeHtml(talk.title)}</div>
          ${pinButtonHtml(`out:${talkId}`)}
          ${passButtonHtml(true)}
        </div>
        <div class="talk-item-status-line">
          <span style="display:flex;align-items:center;gap:6px;min-width:0;">
            ${talkTypeRowWordHtml(talkTypeLower || 'flow', deps.formatTalkType(talkTypeLower || 'flow'))}
            <span class="talk-results-link" data-talk-id="${escapeHtml(talkId)}" data-testid="talk-results-link" role="button" tabindex="0" title="${escapeHtml(observedActivity || deps.t('talksResultsHint'))}" aria-label="${escapeHtml(`${deps.t('talksResults')}: ${resultCount}`)}" style="flex:none;font-size:0.85em;color:var(--accent-text);cursor:pointer;white-space:nowrap;">📊 ${resultCount}</span>
            <span class="talk-item-status-summary" style="font-size:0.85em;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${[rowMatches ? `<span class="graph-link talk-matches-link" data-testid="talk-matches-link" ${graphOpenAttrs({ to: 'replies', label: `${talk.title} · ${deps.t('statsCardMatches')}`, scope: { talkId, outcome: 'match' } })}>${escapeHtml(rowMatches)}</span>` : '', escapeHtml(deps.formatTalkRelativeTime(new Date(talk.lastInteraction || 0)))].filter(Boolean).join(' · ')}</span>
          </span>
          ${talkGraphLinks(talkId, talk.title, undefined, talkTypeLower !== 'survey')}
        </div>
        ${matchedLine}
        <div class="talk-item-details" data-talk-id="${talkId}" style="display:none;">
          ${roleBadge}
          <span class="talk-badge talk-badge-type" title="${escapeHtml(deps.formatTalkType(String(talk.type || 'flow')))}">${deps.formatTalkType(String(talk.type || 'flow'))}</span>
          <span class="talk-badge talk-badge-language" data-language="${escapeHtml(talkLanguage)}">${escapeHtml(deps.formatTalkLanguage(talkLanguage))}</span>
          <div class="talk-item-meta">
            <span class="talk-item-time">${deps.formatTalkRelativeTime(new Date(talk.lastInteraction || 0))}</span>
          </div>
          <div class="talk-info-chips">
            <span class="talk-info-chip talk-expiry-${expiryTone}">${escapeHtml(deps.tf('talksExpiration', { value: expText }))}</span>
            <span class="talk-info-chip">${escapeHtml(deps.tf('talksLocation', { value: locText }))}</span>
          </div>
          <div class="talk-item-stats" style="font-size: 0.85em; color: var(--text-secondary); margin-top: 6px;">
            ${statsLine}
          </div>
          <div class="talk-item-observed-activity" style="font-size:0.82em;color:var(--text-secondary);">${escapeHtml(observedActivity)}</div>
          ${rankLine}
          ${talkTypeLower !== 'tag' ? `<button type="button" class="btn survey-stats-btn talk-icon-btn" data-talk-id="${escapeHtml(talkId)}" data-testid="survey-stats-button" style="margin-top:6px;color:var(--accent-text);">📊 ${deps.t('talksResults')}</button>` : ''}
          ${metrics.responses > 0 && talkTypeLower !== 'survey' ? `<button type="button" class="btn talk-view-responses-btn talk-icon-btn" data-talk-id="${escapeHtml(talkId)}" data-talk-title="${escapeHtml(talk.title)}" data-testid="talk-view-responses-button" style="margin-top:6px;color:var(--accent-text);">👥 ${escapeHtml(deps.tf('talksViewResponses', { count: metrics.responses }))}</button>` : ''}
          ${coExchangedLine}
          ${talkPlacesHtml(talkId, talk.title)}
        </div>
      </div>
    `;
    };

    // TODO §R2: named so it can be passed to renderListProgressively as `renderRow`.
    // OPEN-87: starter tags sit under their group heading (icon + label), set after sorting below.
    let starterHeadings = new Map<string, { id: string; icon: string; label: string; count: number }>();
    let lastStarterKey = '';
    const renderInRow = (cluster: any): string => {
              const sendersObj = cluster?.senders && typeof cluster.senders === 'object' ? cluster.senders : {};
              const senderNames = Array.from(
                new Set(
                  Object.values(sendersObj)
                    .map((s: any) => shownName(s?.senderId, String(s?.senderName || '').trim()))
                    .filter(Boolean),
                ),
              );
              const senderList = Object.values(sendersObj) as Array<{ senderId?: string; senderName?: string; headshot?: string }>;
              const primarySender = senderList[0] || {};
              const primarySenderName = shownName(primarySender.senderId, String(primarySender.senderName || senderNames[0] || deps.t('settingsUnknown')));
              const senderPeopleById = new Map<string, string>();
              for (const s of senderList) {
                if (s?.senderId && s?.senderName) senderPeopleById.set(String(s.senderId), shownName(String(s.senderId), String(s.senderName)));
              }
              const senderPeople = Array.from(senderPeopleById, ([id, name]) => ({ id, name }));
              const senderPeopleJson = escapeHtml(JSON.stringify(senderPeople));
              const senderInitial = primarySenderName.trim().charAt(0).toUpperCase() || '?';
              const talkId = deps.pickIncomingRowTalkId(cluster);
              const identityKey = String(cluster?.identityKey || '');
              const pinKey = incomingPinKey(cluster, talkId);
              // TODO §Q build-order item 17: other people I've separately exchanged this same
              // content with (e.g. a different sender who sent me the identical talk), from this
              // device's own graph only. Excludes this cluster's own sender(s).
              const clusterTalk = (() => {
                try { return { type: cluster?.type, questions: JSON.parse(String(cluster?.questionsJson || '[]')) }; } catch { return null; }
              })();
              const coExchangedPeople = clusterTalk && clusterTalk.questions.length
                ? deps.getCoExchangedPeople(clusterTalk, new Set(senderPeople.map((p) => p.id)))
                : [];
              const coExchangedLine =
                coExchangedPeople.length > 0
                  ? `<div class="talk-item-co-exchanged talk-matched-people" data-matched-people="${escapeHtml(JSON.stringify(coExchangedPeople))}" style="font-size: 0.85em; color: var(--accent-text); margin-top: 4px; cursor: pointer;">${deps.tf('talksAlsoExchangedWith', { names: escapeHtml(coExchangedPeople.map((p) => p.name).join(', ')) })}</div>`
                  : '';
              const isAnswered = !!cluster?.isAnswered;
              const isIgnored = !!cluster?.isIgnored;
              const titleStyle = isAnswered
                ? 'font-weight: 500; color: var(--text-muted);'
                : 'font-weight: 700; color:var(--title-in);';
              const metaStyle = isAnswered ? 'color: var(--text-muted);' : 'color: var(--text-tertiary);';
              const statusBadge = isAnswered
                ? `<span class="talk-badge" style="background:var(--bg-muted);color:var(--text-tertiary);">✅ ${deps.t('talksAnswered')}</span>`
                : `<span class="talk-badge" style="background:var(--incoming);color:var(--on-incoming);font-weight:700;">🆕 ${deps.t('talksNew')}</span>`;
              const incomingType = String(cluster?.type || 'flow').toLowerCase();
              const incomingLanguage = String(cluster?.language || cluster?.latestTalk?.language || 'en').toLowerCase();
              const questionCount = getIncomingQuestionCount(cluster);
              const responseCount = deps.getIncomingResponseCount(talkId);
              const expiresAt = cluster?.expiresAt ?? cluster?.latestTalk?.expiresAt;
              const expiryTone = formatTalkExpiryTone(expiresAt);
              const expText = deps.formatTalkExpiration(Number.isFinite(resolveExpiresAtMs(expiresAt)) ? resolveExpiresAtMs(expiresAt) : null);
              const locRadius = cluster?.locationRadiusMiles ?? cluster?.latestTalk?.locationRadiusMiles;
              const locText = deps.formatTalkLocation(locRadius);
              const distanceText = deps.formatTalkDistanceFromAuthor(cluster?.authorLocation || cluster?.latestTalk?.authorLocation);
              const showLanguageBadge = incomingLanguage && incomingLanguage !== deps.getPreferredTalkLanguage();
              const progressChip = (incomingType === 'flow' || incomingType === 'route') && questionCount > 0
                ? `<span class="talk-info-chip talk-progress-chip" style="--progress: 0%;"><span class="talk-progress-ring" aria-hidden="true"></span>${escapeHtml(`Q1/${questionCount}`)}</span>`
                : questionCount > 0
                  ? `<span class="talk-info-chip">${escapeHtml(`${questionCount} Q`)}</span>`
                  : '';
              const languageChip = showLanguageBadge
                ? `<span class="talk-info-chip talk-language-alert">${escapeHtml(deps.formatTalkLanguage(incomingLanguage))}</span>`
                : '';
              const responseChip = responseCount > 0
                ? `<span class="talk-info-chip">${escapeHtml(deps.tf(responseCount === 1 ? 'talksResponseOne' : 'talksResponses', { count: responseCount }))}</span>`
                : '';
              const distanceChip = distanceText
                ? `<span class="talk-info-chip">${escapeHtml(distanceText)}</span>`
                : '';
              if (isIgnored) {
                if (incomingType === 'tag') {
                  return `
      <div class="talk-list-item talk-tag-chip talk-tag-passed${talkPairTagLabel(cluster?.latestTalk || cluster) ? ' talk-type-pair' : ''} talk-ignored-row" data-talk-id="${escapeHtml(talkId)}" data-role="ignored" data-incoming-type="tag" role="button" tabindex="0" aria-label="${escapeHtml(`${deps.t('talksTagPassed')}: ${cluster?.title || ''}`)}">
        ${tagFace({ state: 'passed', talk: cluster?.latestTalk || cluster, talkId: String(talkId) })}
      </div>
    `;
                }
                return `
      <div class="talk-list-item talk-direction-in talk-type-${escapeHtml(incomingType)} talk-ignored-row" data-talk-id="${escapeHtml(talkId)}" data-role="ignored" data-incoming-type="${escapeHtml(incomingType)}">
        ${talkDirectionHtml('in', deps.t('talksFilterIn'))}
        <div class="talk-item-header">
          ${talkTypeIconHtml(incomingType, deps.formatTalkType(incomingType))}
          <span class="talk-item-title">${escapeHtml(cluster?.title || deps.t('talksIncomingFallback'))}</span>
          <button type="button" class="btn talk-restore-ignored-btn" data-talk-id="${escapeHtml(talkId)}">${escapeHtml(deps.t('talksRestore'))}</button>
        </div>
      </div>
    `;
              }
              if (incomingType === 'tag') {
                const heading = starterHeadings.get(identityKey);
                return `${heading ? `
      <div class="starter-tag-group-heading" data-testid="starter-tag-group-heading" data-starter-group="${escapeHtml(heading.id)}" role="button" tabindex="0"><span aria-hidden="true">${escapeHtml(heading.icon)}</span> ${escapeHtml(heading.label)} <span class="starter-tag-group-count">${heading.count}</span></div>` : ''}
      <div class="talk-list-item talk-tag-chip talk-tag-in${talkPairTagLabel(cluster?.latestTalk || cluster) ? ' talk-type-pair' : ''} ${isAnswered ? 'talk-incoming-answered' : 'talk-incoming-new'}" data-talk-id="${talkId}" data-pin-id="${escapeHtml(pinKey)}" data-identity-key="${escapeHtml(identityKey)}" data-role="incoming" data-incoming-type="tag"${isStarterTagRow(cluster) ? ' data-starter-tag="true"' : ''}${cluster?.starterGroup?.id ? ` data-starter-group="${escapeHtml(cluster.starterGroup.id)}"` : ''} data-pass-label="${escapeHtml(deps.t('talksTagPass'))}" data-like-label="${escapeHtml(deps.t('talksTagLike'))}" role="button" tabindex="0" aria-label="${escapeHtml(cluster?.title || deps.t('talksIncomingFallback'))}">
        ${talkDirectionHtml('in', deps.t('talksFilterIn'))}
        ${tagFace({ state: 'open', talk: cluster?.latestTalk || cluster, talkId: String(talkId) })}
        ${pinButtonHtml(pinKey)}
        ${passButtonHtml(false)}
      </div>${identityKey === lastStarterKey ? `
      <div class="starter-tag-create-prompt" data-testid="starter-tag-create-prompt">
        <div class="starter-tag-create-title">✨ ${escapeHtml(deps.t('starterCreatePromptTitle'))}</div>
        <div class="starter-tag-create-body">${escapeHtml(deps.t('starterCreatePromptBody'))}</div>
        <button type="button" class="btn primary-btn starter-tag-create-btn" data-testid="starter-tag-create-btn">${escapeHtml(deps.t('starterCreatePromptAction'))}</button>
      </div>` : ''}
    `;
              }
              // Row is a single tap target (opens the talk to answer). A swipe right or down opens it
              // too, a swipe left or the row's ✕ passes it, 📋 keeps it in My Talks, and a long-press
              // shows the details popup (sender identity, co-exchanged people) and selects the row.
              // Row 2 carries the quick glance: time, sender count, location, question progress.
              const questionProgressText = (incomingType === 'flow' || incomingType === 'route') && questionCount > 0
                ? `Q1/${questionCount}`
                : questionCount > 0 ? `${questionCount} Q` : '';
              // Only what is not the usual case: several senders, a distance limit.
              // Who asks comes first, and leads to them (UI-20); several: the list to choose from.
              const senderHtml = senderPeople.length > 1
                ? `<span class="graph-link talk-sender-link talk-sender-people" data-testid="talk-sender-link" data-sender-people="${senderPeopleJson}" role="button" tabindex="0">👥 ${escapeHtml(deps.tf('talksSenders', { count: senderPeople.length }))}</span>`
                : senderPeople[0]
                  ? `<span class="graph-link talk-sender-link" data-testid="talk-sender-link" ${graphOpenAttrs({ to: 'person', ...senderPeople[0] })}>${escapeHtml(senderPeople[0].name)}</span>`
                  : '';
              const row2Parts = [
                senderHtml,
                ...[
                  deps.formatTalkRelativeTime(new Date(cluster?.updatedAt || Date.now())),
                  locRadius ? `📍 ${locText}` : '',
                  questionProgressText,
                ].map(escapeHtml),
              ].filter(Boolean);
              // Answered automatically by the receiver's chatbot: a distinct 🤖 marker and tint so
              // the user has a record of it without having done anything; opening the row reviews
              // (and can re-answer) it like any answered talk.
              const byChatbot = isAnswered && cluster?.answeredBy === 'chatbot';
              const chatbotBadge = byChatbot
                ? `<span class="talk-badge talk-badge-chatbot" data-testid="talk-answered-by-chatbot" title="${escapeHtml(deps.t('talksAnsweredByChatbot'))}">🤖<span class="visually-hidden"> ${escapeHtml(deps.t('talksAnsweredByChatbot'))}</span></span>`
                : '';
              return `
      <div class="talk-list-item talk-direction-in talk-type-${escapeHtml(incomingType)} ${isAnswered ? 'talk-incoming-answered' : 'talk-incoming-new'}${byChatbot ? ' talk-answered-by-chatbot' : ''}" data-talk-id="${talkId}" data-pin-id="${escapeHtml(pinKey)}" data-identity-key="${escapeHtml(identityKey)}" data-role="incoming" data-incoming-type="${escapeHtml(incomingType)}"${byChatbot ? ' data-answered-by="chatbot"' : ''} data-ignore-label="${escapeHtml(deps.t('talksIgnore'))}" data-like-label="${escapeHtml(deps.t('talksAnswerAction'))}">
        ${talkDirectionHtml('in', deps.t('talksFilterIn'))}
        <div class="talk-item-header">
          ${talkTypeIconHtml(incomingType, deps.formatTalkType(incomingType))}
          ${chatbotBadge}
          <button type="button" class="talk-item-title one-line view-talk-btn" data-talk-id="${talkId}" data-identity-key="${escapeHtml(identityKey)}" style="${titleStyle}background:none;border:none;padding:0;text-align:left;cursor:pointer;font:inherit;">${escapeHtml(cluster?.title || deps.t('talksIncomingFallback'))}${pairLabelHtml(cluster?.latestTalk)}</button>
          ${copyButtonHtml(talkId, identityKey)}
          ${pinButtonHtml(pinKey)}
          ${passButtonHtml(false)}
        </div>
        <div class="talk-item-status-line">
          ${talkTypeRowWordHtml(incomingType, deps.formatTalkType(incomingType))}
          <span class="talk-item-status-summary" style="${metaStyle}font-size:0.85em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${row2Parts.join(' · ')}</span>
          ${talkGraphLinks(String(talkId), cluster?.title, identityKey)}
        </div>
        <div class="talk-item-details" data-talk-id="${talkId}" style="display:none;">
          ${statusBadge}
          <span class="talk-badge talk-badge-type" title="${escapeHtml(deps.formatTalkType(String(cluster?.type || 'flow')))}">${deps.formatTalkType(String(cluster?.type || 'flow'))}</span>
          <div class="talk-incoming-sender talk-sender-people" data-sender-people="${senderPeopleJson}" style="cursor:pointer;display:flex;align-items:center;gap:6px;margin-bottom:8px;margin-top:8px;">
            <span class="chatroom-member-avatar-wrap is-small"><span class="talk-incoming-avatar">${avatarInnerHtml(primarySender.headshot, senderInitial, escapeHtml)}</span>${avatarMarksHtml(String(primarySender.senderId ?? ''), deps.t)}</span>
            <span class="talk-incoming-sender-name">${escapeHtml(primarySenderName)}</span>
            ${senderNames.length > 1 ? `<span class="talk-info-chip">${deps.tf('talksSenders', { count: senderNames.length })}</span>` : ''}
          </div>
          <div class="talk-info-chips">
            ${progressChip}
            ${languageChip}
            <span class="talk-info-chip talk-expiry-${expiryTone}">${escapeHtml(expText)}</span>
            <span class="talk-info-chip">${escapeHtml(locText)}</span>
            ${distanceChip}
            ${responseChip}
          </div>
          <div class="talk-item-meta" style="${metaStyle}">
            <span class="talk-item-time">${deps.formatTalkRelativeTime(new Date(cluster?.updatedAt || Date.now()))}</span>
          </div>
          ${coExchangedLine}
          ${talkPlacesHtml(String(talkId), cluster?.title, identityKey)}
        </div>
      </div>
    `;
    };

    // One face for a tag on Talks and Me (graph-focus.ts): ✕ if passed, its text, and "👥 N".
    const answeredTalkIds = new Set(Object.values(getFlatAnswerHistory()).map((record) => record.talkId));
    // My survey names nobody (FR-SV-4): its row leads to the totals only.
    const talkGraphLinks = (talkId: string, title: string, identityKey?: string, people = true): string => {
      const ids = [...new Set([talkId, ...(identityKey ? [identityKey] : [])])];
      const linkDeps = { escapeHtml, text: deps.t };
      return `<span class="talk-graph-links">${people ? peopleLinkHtml(title, peopleWhoExchanged(ids, false).length, linkDeps, ids) : ''}${placeLinkHtml(placesOf({ talkIds: ids }).filter((place) => !isNearbyRoomId(place.roomId)), linkDeps)}</span>`;
    };
    // Nearly every Talk was exchanged Nearby, so the row names only a Place; the details name all,
    // and lead to my answers.
    const talkPlacesHtml = (talkId: string, title: string, identityKey?: string): string => {
      const ids = [talkId, ...(identityKey ? [identityKey] : [])];
      const links = answersLinkHtml(title, ids, { escapeHtml, text: deps.t, answeredTalkIds }) + placeLinkHtml(placesOf({ talkIds: ids }), { escapeHtml, text: deps.t });
      return links ? `<div class="tag-details-links">${links}</div>` : '';
    };
    const pairLabelHtml = (talk: any): string => {
      const pair = talkPairTagLabel(talk);
      return pair && pair !== talk?.title
        ? `<span class="talk-tag-answer-suffix" data-drop="1" style="color:var(--text-tertiary);font-weight:400;"> · ${escapeHtml(pair)}</span>`
        : '';
    };
    const tagFace = (face: { state: 'liked' | 'passed' | 'open'; talk: any; talkId: string; suffixHtml?: string }): string => {
      const questions = face.talk?.fullTalk?.questions || face.talk?.questions || [];
      const keyword = String(questions[0]?.text || '');
      const title = String(face.talk?.title || face.talk?.fullTalk?.title || deps.t('talksIncomingFallback'));
      const pair = talkPairTagLabel(face.talk);
      const simple = questions.length === 1 && !questions[0]?.pairTag;
      const people = face.state === 'open' ? 0 : peopleWhoLike([face.talkId]).length;
      return tagFaceHtml({
        state: face.state,
        text: pair || (simple ? tagText(title, keyword) : title),
        pair: pairTagRoles(questions[0]),
        topic: keyword || title,
        people,
        talkIds: [face.talkId],
        ...(face.suffixHtml ? { suffixHtml: face.suffixHtml } : {}),
      }, { escapeHtml, text: deps.t }) + tagRowDetailsHtml(face.talkId, keyword || title, { escapeHtml, text: deps.t, answeredTalkIds });
    };

    const isStale = () => renderSeq !== documentState.renderSeq;

    // Incoming and outgoing have separate sections so the reply orders can apply to
    // outgoing Talks without changing the priority of incoming Talks to answer.
    type MergedTalkRow = { direction: 'in' | 'out' | 'divider' | 'group'; member?: boolean; sortTime: number; needsAnswer: boolean; pinKey: string; payload: any };
    const outRows: MergedTalkRow[] = filteredOutEntries.map(([id, talk]: [string, any]) => ({
      direction: 'out' as const,
      sortTime: new Date(talk.lastInteraction || 0).getTime(),
      needsAnswer: false,
      pinKey: `out:${id}`,
      payload: [id, talk] as [string, any],
    }));
    const inRows: MergedTalkRow[] = inEntries.map((cluster: any) => ({
      direction: 'in' as const,
      sortTime: incomingSortTime(cluster),
      needsAnswer: !cluster?.isAnswered,
      pinKey: incomingPinKey(cluster, deps.pickIncomingRowTalkId(cluster)),
      payload: cluster,
    }));
    // Incoming first (unanswered on top, then recency), then a divider, then outgoing (owner,
    // 2026-10-24); pins float to the top of their own section.
    const byActionThenRecency = (a: MergedTalkRow, b: MergedTalkRow): number =>
      (a.needsAnswer !== b.needsAnswer ? (a.needsAnswer ? -1 : 1) : b.sortTime - a.sortTime);
    const inSection = pinnedFirst(deps.talksShowIncoming && deps.talksShowOutgoing ? [...inRows].sort(byActionThenRecency) : inRows, 'talks', (row) => row.pinKey);
    const usesReplyOrder = ['attention', 'latest-reply', 'responses'].includes(deps.talksOutSortMode);
    const outSection = pinnedFirst(deps.talksShowIncoming && deps.talksShowOutgoing && !usesReplyOrder ? [...outRows].sort(byActionThenRecency) : outRows, 'talks', (row) => row.pinKey);
    const divider: MergedTalkRow = { direction: 'divider', sortTime: 0, needsAnswer: false, pinKey: '', payload: null };
    // My groups come first (talk-groups.ts); a search or a narrowed list shows every match as it is.
    const narrowed = !!focus || !!deps.talksQuery.trim() || deps.talksCompletionFilter === 'ignored';
    const { grouped, rest } = narrowed ? { grouped: [], rest: [...inSection, ...outSection] } : arrangeTalkGroups([...inSection, ...outSection], {
      keysOf: ({ direction, payload }) => (direction === 'out'
        ? talkGroupKeys(payload[0], undefined, payload[1]?.fullTalk)
        : talkGroupKeys(deps.pickIncomingRowTalkId(payload), payload?.identityKey, payload?.isAnswered ? payload.latestTalk : undefined)),
      isTag: ({ direction, payload }) => String((direction === 'out' ? payload[1]?.type || payload[1]?.fullTalk?.type : payload?.type) || '').toLowerCase() === 'tag',
      needsAnswer: (row) => row.needsAnswer,
    }, deps);
    const restIn = rest.filter((row) => row.direction === 'in');
    const restOut = rest.filter((row) => row.direction === 'out');
    const mergedRows: MergedTalkRow[] = [
      ...grouped.map((entry) => ('html' in entry ? { ...divider, direction: 'group' as const, payload: entry.html } : { ...entry.row, member: true })),
      ...restIn, ...(restIn.length > 0 && restOut.length > 0 ? [divider] : []), ...restOut,
    ];
    const inPayloads = restIn.map((row) => row.payload);
    starterHeadings = starterGroupHeadings(inPayloads);
    // The last starter interest tag carries the "Create my tag" prompt.
    lastStarterKey = String([...inPayloads].reverse()
      .find(isStarterTagRow)?.identityKey || '');
    const renderMergedRow = (row: MergedTalkRow): string =>
      row.member ? renderPlainRow(row).replace('class="talk-list-item', 'class="talk-list-item in-talk-group') : renderPlainRow(row);
    const renderPlainRow = (row: MergedTalkRow): string =>
      row.direction === 'group' ? row.payload : row.direction === 'divider'
        ? `<div class="talks-direction-divider" data-testid="talks-direction-divider" role="separator"><span>${escapeHtml(deps.t('talksOutgoingSection'))}</span></div>`
        : row.direction === 'out' ? renderOutRow(row.payload) : renderInRow(row.payload);

    // mergedRows is guaranteed non-empty here — the outer `filteredOutEntries.length
    // === 0 && inEntries.length === 0` check above already handled the true-empty case.
    // The row gestures are a one-time tip, not a line kept in the list (owner, 2026-11-16). A new
    // key since the gestures changed (2026-11-21), so people who saw the old tip see this one.
    deps.showTipOnce?.('talksGestureHint', deps.t('talksTapHint'));
    // Unchanged rows keep their nodes; only new or changed rows are parsed (C10, 2026-11-22).
    renderRowsKeyed(talksList, mergedRows, {
      firstChunkSize: TALKS_FIRST_CHUNK_SIZE,
      renderRow: renderMergedRow,
      prefixHtml: '',
      flow: TALK_CHIP_FLOW,
      onFirstChunkRendered: () => { flowTagChips(talksList); applyStarterSections(talksList); reapplyTalkRowSelection(); },
      onRemainderRendered: () => { flowTagChips(talksList); applyStarterSections(talksList); reapplyTalkRowSelection(); },
      isStale,
    });

    // Request stats for out talks (created/copied) only
    if (requestStats && filteredOutEntries.length > 0) {
      const talkIds = filteredOutEntries.map(([id]) => id);
      deps.emit('needTalkStats', { talkIds });
    }

    // TODO §R2: delegated (bound once) — replaces two per-render listener-binding loops
    // so a row landing in renderListProgressively's deferred remainder is interactive
    // immediately, with nothing to (re-)attach. `getMyTalks()` is re-read at click time
    // (not closed over), so a stale snapshot from an earlier render can't be used either.
    if (!documentState.clickDelegationBound) {
      documentState.clickDelegationBound = true;
      // Delegated on body, not #talks-list: the sender/matched-people click-to-DM
      // affordance (§N3) now also lives inside `.talk-item-details`, which the details
      // popup relocates to document.body when opened (showDetailsPopupFor) — a listener
      // scoped to #talks-list would stop catching it once moved. The row-click-to-edit
      // branch below is unaffected: it requires a `.talk-list-item` ancestor, which
      // popup content never has once relocated, so it naturally no-ops there.
      // Keyboard: Enter/Space taps a tag; Delete/Backspace passes it.
      document.body.addEventListener('keydown', (e) => {
        const results = (e.target as HTMLElement | null)?.closest?.('#talks-list .talk-results-link') as HTMLElement | null;
        if (results && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          const talkId = results.dataset.talkId || '';
          if (talkId) (documentState.latestDeps || deps).showSurveyStatsDialog(talkId);
          return;
        }
        if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLElement && (toggleStarterSection(e.target) || toggleTalkGroup(e.target))) {
          e.preventDefault();
          return;
        }
        const chip = (e.target as HTMLElement | null)?.closest?.('#talks-list .talk-tag-chip') as HTMLElement | null;
        if (!chip) return;
        const currentDeps = documentState.latestDeps || deps;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          actOnTalkRow(chip, 'like', currentDeps);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          actOnTalkRow(chip, 'pass', currentDeps);
        }
      });
      document.body.addEventListener('click', (e) => {
        // A row-drag gesture (ignore/copy/delete) or a long-press-for-details just
        // committed or cancelled — the click that naturally follows pointerup should
        // not also open the talk.
        const currentDeps = documentState.latestDeps || deps;
        if (Date.now() < currentDeps.getTalksGestureSuppressClickUntil()) return;
        const target = e.target as HTMLElement;

        // AppBar ✕ Pass · ♡ Like · 📌 Pin act on the long-pressed row (tag-tap-mode.ts).
        const toolbarButton = target.closest('.talks-tap-mode-btn') as HTMLButtonElement | null;
        if (toolbarButton) {
          e.preventDefault();
          const action = toolbarButton.id.replace('talks-tap-', '').replace('-btn', '') as TalkToolbarAction;
          actOnSelectedRow(action, currentDeps);
          return;
        }
        if (target.closest('#talks-list')) clearTalkRowSelection();
        if (toggleStarterSection(target) || toggleTalkGroup(target)) return;
        // The row's ✕: Pass, or undo on my own row (see actOnTalkRow).
        const passButton = target.closest('#talks-list .talk-row-pass') as HTMLElement | null;
        const passRow = passButton?.closest('.talk-list-item') as HTMLElement | null;
        if (passRow) {
          e.preventDefault();
          e.stopPropagation();
          actOnTalkRow(passRow, 'pass', currentDeps);
          return;
        }
        // The 📊 count on my own row's stats line: that Talk's results, not the editor.
        const resultsLink = target.closest('#talks-list .talk-results-link') as HTMLElement | null;
        if (resultsLink) {
          e.preventDefault();
          e.stopPropagation();
          const talkId = resultsLink.dataset.talkId || '';
          if (talkId) currentDeps.showSurveyStatsDialog(talkId);
          return;
        }
        // A plain tap on a tag likes it at once (see actOnTalkRow); graph links inside go on.
        const tappedChip = target.closest('#talks-list .talk-tag-chip') as HTMLElement | null;
        if (tappedChip && !target.closest('.graph-link')) {
          e.preventDefault();
          e.stopPropagation();
          actOnTalkRow(tappedChip, 'like', currentDeps);
          return;
        }

        if (target.closest('[data-testid="starter-tag-create-btn"]')) {
          e.preventDefault();
          e.stopPropagation();
          // A new Talk opens as a tag (talk-editor-dialog.ts defaults to it).
          document.getElementById('create-talk-btn')?.click();
          return;
        }

        const restoreButton = target.closest('.talk-restore-ignored-btn') as HTMLElement | null;
        if (restoreButton) {
          e.preventDefault();
          e.stopPropagation();
          const talkId = restoreButton.dataset.talkId || '';
          if (talkId) currentDeps.restoreIgnoredTalk(talkId);
          return;
        }

        const copyButton = target.closest('.talk-copy-button') as HTMLElement | null;
        if (copyButton) {
          e.preventDefault();
          e.stopPropagation();
          const talkId = copyButton.dataset.talkId || '';
          if (getMyTalks()[talkId]?.role === 'copied') {
            uncopyIncomingTalk(talkId, {
              showNotification: (message, type) => currentDeps.showNotification(message, type),
              t: currentDeps.t,
              refreshTalksList: () => displayTalksList(currentDeps),
            });
          }
          else currentDeps.quickCopyIncomingTalk(talkId, copyButton.dataset.identityKey || undefined);
          return;
        }

        const viewButton = target.closest('.view-talk-btn') as HTMLElement | null;
        if (viewButton) {
          e.preventDefault();
          e.stopPropagation();
          const talkId = viewButton.dataset.talkId || '';
          const identityKey = viewButton.dataset.identityKey || '';
          noteTalkOpened((viewButton.closest('.talk-list-item') as HTMLElement | null)?.dataset.incomingType || '', talkId);
          if (talkId || identityKey) currentDeps.showTalkDetail(talkId, identityKey || undefined);
          return;
        }

        // TODO §N3: trace back from a talk row to whom it was exchanged with, then DM
        // them. Single exchange partner navigates straight through the dispatcher;
        // multiple partners opens the "choose who to DM" picker.
        const peopleEl = target.closest('.talk-matched-people, .talk-sender-people') as HTMLElement | null;
        if (peopleEl) {
          e.stopPropagation();
          let people: Array<{ id: string; name: string; byChatbot?: boolean }> = [];
          try {
            people = JSON.parse(peopleEl.dataset.matchedPeople || peopleEl.dataset.senderPeople || '[]');
          } catch {
            return;
          }
          // Long-press moves the sender row into a modal. Restore and close it before
          // navigating, otherwise that modal remains above the opened person page.
          if (peopleEl.closest('#item-details-popup')) {
            document.getElementById('close-item-details-popup')?.click();
          }
          if (people.length === 1) {
            deps.navigateToGraphNode({ type: 'person', id: people[0].id, name: people[0].name });
          } else if (people.length > 1) {
            deps.showChooseWhoToDmPicker(people);
          }
          return;
        }

        // Row click opens edit/detail only when not clicking an action button (handled
        // in the mousedown-capture delegation above).
        if (target.closest('.talk-item-actions, .talk-item-inline-actions, .talk-tag-decision-actions, .talk-broadcast-toggle, .view-talk-btn, .talk-copy-button, .talk-matched-people, .talk-sender-people, .talk-item-details')) return;
        const item = target.closest('.talk-list-item') as HTMLElement | null;
        if (!item) return;
        const talkId = item.dataset.talkId || '';
        const identityKey = item.dataset.identityKey || '';
        const role = item.dataset.role;
        if (role === 'incoming' && !talkId && !identityKey) return;
        if (role !== 'incoming' && !talkId) return;
        noteTalkOpened(item.dataset.talkType || item.dataset.incomingType || '', talkId);
        // My own Talk opens its page, with Edit in its top bar (UI-21).
        if (role === 'copied' || role === 'created') {
          deps.showSurveyStatsDialog(talkId);
        } else {
          deps.showTalkDetail(talkId, identityKey || undefined);
        }
      });
    }
  }

  // Restore the remembered scroll "spot" for this tab — deferred a tick so it applies
  // after the just-rendered content lands. `.talks-list`'s own `overflow-y:auto` never
  // actually engages (its flex parent, `.view-content`, isn't itself a flex container),
  // so `#talks-view-content` — not `#talks-list` — is the element that really scrolls.
  const talksScrollContainer = document.getElementById('talks-view-content');
  if (talksScrollContainer) {
    if (talksScrollContainer.dataset.talksScrollRestored !== '1') {
      talksScrollContainer.dataset.talksScrollRestored = '1';
      try {
        const raw = settingsStorage.getItem(TALKS_TAB_STATE_KEY);
        const savedScrollTop = raw ? (JSON.parse(raw) as { scrollTop?: number }).scrollTop : undefined;
        if (typeof savedScrollTop === 'number') {
          window.setTimeout(() => { talksScrollContainer.scrollTop = savedScrollTop; }, 0);
        }
      } catch {
        /* local-only preference persistence is optional */
      }
    }
    if (talksScrollContainer.dataset.talksScrollBound !== '1') {
      talksScrollContainer.dataset.talksScrollBound = '1';
      // A scroll fires many events: save once it settles, not on each one.
      let scrollSave: ReturnType<typeof setTimeout> | undefined;
      talksScrollContainer.addEventListener('scroll', () => {
        clearTimeout(scrollSave);
        scrollSave = setTimeout(() => deps.persistTalksTabState(), 400);
      }, { passive: true });
    }
  }

  deps.syncStatusBarMatchCount();
}
