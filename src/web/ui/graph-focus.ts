/**
 * Travelling the graph from an answer (owner design 2026-10-25). Every Me row is a question I
 * answered (a tag is a one-question Talk, answered ♡ or ✕) and leads two ways:
 * - 👥 to the people who exchanged it with me — for a tag, the people who like it — the one who
 *   most recently got my answer first: Contacts' "Tag or question" filter, which anyone can also
 *   type into, so a tag typed there lists the same people;
 * - 💬 to the Talks that asked it: the Talks list narrowed to them.
 * Leaving the tab, or a chip's ✕, shows everything again.
 */
import { readLocalTalkExchanges } from '../services/local-peer-derivation';
import { buildTagGraph, tagNodeFor, type TagGraph, type TagGraphInput } from '../../core/tag-graph';
import { tagPopularity, type TagPopularity } from '../../core/tag-stats';
import { STARTER_TAGS_SOURCE_ID } from '../../shared/starter-tags';
import { NEARBY_V3_ROOM_ID } from '../../shared/nearby-rooms';
import { exchangesRevision, readExchanges } from '../services/exchange-view';
import { getFlatAnswerHistory } from './answer-history-storage';
import { uiText, type UiTranslationKey } from './ui-translations';
import { escapeHtml } from './ui-formatters';
import { pairHalvesHtml } from './talk-type-look';
import { getActiveMatchCollectionSession, getLatestMatchCollectionSession } from '../services/match-collection-session';
import { graphPeopleForPlace, graphPeopleForTalk, graphPlaceScopesForPerson, graphTalkIdsForPerson } from '../services/graph-tab-projection';

/** `peerIds`, when set, are the people themselves (a place's), not derived from the Talks. */
export type GraphTopic = { label: string; talkIds: string[]; isTag: boolean; peerIds?: string[]; roomId?: string };
export type GraphPlace = { roomId: string; roomName: string; at: number };
export type ContactsFocus = { label: string; peerIds: string[] };
export type TalksFocus = { label: string; talkIds: string[]; peerId?: string; roomId?: string; direction?: 'sent' | 'received'; outcome?: 'match' };

type PlaceFocus = { roomId: string; roomName: string };
let placeFocus: PlaceFocus | null = null;
let navigating = false;
let graphText: (key: UiTranslationKey) => string = (key) => uiText('en', key);
export function configureGraphText(text: (key: UiTranslationKey) => string): void { graphText = text; }

const TOPIC_INPUT_ID = 'contacts-filter-topic';
let talksFocus: TalksFocus | null = null;
let meFocus: TalksFocus | null = null;
let tagGraphInput: (() => TagGraphInput) | null = null;

/**
 * Back along the graph: where each followed link was followed from — the tab, its narrowing, and
 * the person page if one was open. The AppBar's ‹ steps back; a tab tapped by hand starts afresh.
 */
type TrailStep = { page: GraphPage | null; pageScroll: number; chat: { id: string; talkId?: string } | null; view: string; topic: string; contactTopic: GraphTopic | undefined; talks: TalksFocus | null; me: TalksFocus | null; person: { id: string; name: string } | null; place: PlaceFocus | null; chatrooms: { list: string; detail: string } };
const trail: TrailStep[] = [];
let openPersonPage: ((peerId: string, name: string) => void) | null = null;

/**
 * A page of its own over the tabs: a Talk's results, the statistics of all my Talks, or the replies
 * to a Talk (inside the Talks tab). One is a stop on the trail like a tab, so ‹ leads back to it.
 */
export type GraphPage =
  | { kind: 'statistics' }
  | { kind: 'results'; talkId: string }
  | { kind: 'replies'; label: string; scope: ReplyScope };

/** Which answers to my Talks the replies page shows: all that fit every part given. */
export type ReplyScope = {
  talkId?: string;
  outcome?: 'match';
  type?: string;
  /** A day as the statistics count it (`bucketKey`), and the place I was in, by its name. */
  day?: string;
  place?: string;
  lastDays?: number;
  answers?: Array<{ questionId: string; answerId: string }>;
};
let graphPage: GraphPage | null = null;
let drawGraphPage: (page: GraphPage | null, scrollTop: number) => void = () => undefined;
let openChat: (conversationId: string, talkId?: string) => void = () => undefined;

/** How to draw a page (null: none) and how to reopen a chat when stepping back to it (graph-pages.ts). */
export function configureGraphPages(draw: typeof drawGraphPage, chat: typeof openChat): void {
  drawGraphPage = draw;
  openChat = chat;
}

export function getGraphPage(): GraphPage | null { return graphPage; }

/** Opens a page; its ‹ (goBackAlongGraph) leads to whatever is on screen now. */
export function openGraphPage(next: GraphPage): void {
  if (next.kind === 'replies') {
    openTab('talks');
  } else rememberStep();
  graphPage = next;
  drawGraphPage(graphPage, 0);
}

/**
 * One of my Talks was edited: its page shows it as it is now, and so does every step back to it. An
 * edited copy of someone's Talk is a new Talk of mine, with its own id.
 */
export function talkEdited(talkId: string, newTalkId = talkId): void {
  const now = (page: GraphPage | null): GraphPage | null => (page?.kind === 'results' && page.talkId === talkId ? { ...page, talkId: newTalkId } : page);
  for (const step of trail) step.page = now(step.page);
  if (graphPage?.kind !== 'results' || graphPage.talkId !== talkId) return;
  graphPage = now(graphPage);
  drawGraphPage(graphPage, document.querySelector('.graph-page .modal-content')?.scrollTop ?? 0);
}

/** How to reopen a person page when stepping back to it (the peer controller). */
export function configureGraphPersonPage(open: (peerId: string, name: string) => void): void {
  openPersonPage = open;
}

function shownOverlay(id: string): HTMLElement | null {
  const overlay = document.getElementById(id);
  return overlay && getComputedStyle(overlay).display !== 'none' ? overlay : null;
}

/** A person page or a chat covers the tab under it: step out of both. */
function closeOverlays(): void {
  for (const [overlayId, backId] of [['peer-detail-overlay', 'back-from-peer-detail'], ['conversation-detail-overlay', 'back-from-conversation']] as const) {
    if (shownOverlay(overlayId)) document.getElementById(backId)?.click();
  }
}

function syncBackButton(): void {
  const button = document.getElementById('graph-back-btn');
  if (button) button.hidden = trail.length === 0;
}

function currentStep(): TrailStep {
  const view = (document.querySelector('.nav-btn.active') as HTMLElement | null)?.dataset.view || 'chatrooms';
  const personEl = shownOverlay('peer-detail-overlay')?.querySelector<HTMLElement>('[data-peer-id]') ?? null;
  const chatEl = shownOverlay('conversation-detail-overlay');
  const chatId = chatEl?.dataset.conversationId || '';
  return {
    page: graphPage,
    pageScroll: document.querySelector('.graph-page .modal-content')?.scrollTop ?? 0,
    chat: chatId ? { id: chatId, ...(chatEl?.dataset.talkId ? { talkId: chatEl.dataset.talkId } : {}) } : null,
    view,
    place: placeFocus,
    chatrooms: { list: document.getElementById('chatroom-list-container')?.style.display || '', detail: document.getElementById('chatroom-detail-container')?.style.display || '' },
    topic: (document.getElementById(TOPIC_INPUT_ID) as HTMLInputElement | null)?.value || '',
    contactTopic: linkedTopics.get(norm((document.getElementById(TOPIC_INPUT_ID) as HTMLInputElement | null)?.value || '')),
    talks: talksFocus,
    me: meFocus,
    person: personEl ? { id: personEl.dataset.peerId || '', name: personEl.dataset.peerName || '' } : null,
  };
}

/** The AppBar's ‹: back to where the last link was followed from. */
export function goBackAlongGraph(): void {
  const step = trail.pop();
  syncBackButton();
  if (!step) return;
  // Results and Statistics lie over a tab they left untouched: taking them away is enough.
  if (graphPage && graphPage.kind !== 'replies') {
    graphPage = step.page;
    drawGraphPage(graphPage, step.pageScroll);
    return;
  }
  if (step.contactTopic) linkedTopics.set(norm(step.topic), step.contactTopic);
  else linkedTopics.delete(norm(step.topic));
  placeFocus = step.place;
  talksFocus = step.talks;
  meFocus = step.me;
  const input = document.getElementById(TOPIC_INPUT_ID) as HTMLInputElement | null;
  if (input && input.value !== step.topic) {
    input.value = step.topic;
    input.dispatchEvent(new Event('input'));
  }
  openTab(step.view as 'contacts' | 'talks' | 'me' | 'chatrooms', { record: false });
  if (step.view === 'chatrooms') {
    const list = document.getElementById('chatroom-list-container');
    const detail = document.getElementById('chatroom-detail-container');
    if (list) list.style.display = step.chatrooms.list;
    if (detail) detail.style.display = step.chatrooms.detail;
  }
  if (step.person && openPersonPage) {
    openPersonPage(step.person.id, step.person.name);
    bindPersonBack(trail.at(-1));
  }
  if (step.chat) openChat(step.chat.id, step.chat.talkId);
  graphPage = step.page;
  if (graphPage) drawGraphPage(graphPage, step.pageScroll);
}
/** Topics a link opened that my answer history does not hold (a tag I created, say), by text. */
const linkedTopics = new Map<string, GraphTopic>();
let navBound = false;

// A typed search (Contacts' topic box) ignores case; tags themselves match exactly (cid.ts).
const norm = (text: string): string => text.trim().toLowerCase();

/** The person↔tag graph's data (configured by the peer controller via tag-graph-view.ts). */
export function configureTagGraphSource(input: () => TagGraphInput, inputKey?: () => readonly unknown[]): void {
  tagGraphInput = input;
  tagGraphInputKey = inputKey ?? null;
  tagGraphCache = null;
}

let tagGraphInputKey: (() => readonly unknown[]) | null = null;
let tagGraphCache: { key: readonly unknown[]; graph: TagGraph } | null = null;
const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** The graph, rebuilt only when its inputs changed (each Talks row asked for it: C10 2026-11-22). */
export function currentTagGraph(): TagGraph | null {
  if (!tagGraphInput) return null;
  const key = tagGraphInputKey?.();
  if (key && tagGraphCache && sameKey(key, tagGraphCache.key)) return tagGraphCache.graph;
  const graph = buildTagGraph(tagGraphInput());
  tagGraphCache = key ? { key, graph } : null;
  return graph;
}

/**
 * Tests and diagnostics: the tags counted as shared with a person, from the cached graph and from
 * one built fresh now (they differ only if the cache is stale), with each tag's Talk ids.
 */
if (typeof window !== 'undefined') {
  (window as any).__iinpublic_sharedTagsWith = (peerId: string) => {
    const shared = (graph: TagGraph | null) => (graph ? Array.from(graph.tags.values()) : [])
      .filter((tag) => tag.mine && tag.likers.has(peerId))
      .map((tag) => ({ label: tag.label, key: tag.key, talkIds: tag.talkIds }));
    return { cached: shared(currentTagGraph()), fresh: shared(tagGraphInput ? buildTagGraph(tagGraphInput()) : null) };
  };
}

/** One popularity table per render (rows ask one by one); rebuilt after half a second. */
let popularityCache: { at: number; graph: TagGraph; table: Map<unknown, TagPopularity> } | null = null;

/** A tag's likes, passes and rank among the tags I know of (OPEN-113); null for an unknown tag. */
export function tagPopularityFor(talkIds: readonly string[]): TagPopularity | null {
  const now = Date.now();
  if (!popularityCache || now - popularityCache.at > 500) {
    const graph = currentTagGraph();
    if (!graph) return null;
    popularityCache = { at: now, graph, table: tagPopularity(graph) };
  }
  for (const id of talkIds) {
    const node = tagNodeFor(popularityCache.graph, id);
    if (node) return popularityCache.table.get(node) ?? null;
  }
  return null;
}

/** The cached table goes when an exchange arrives, so the next render counts it. */
export function invalidateTagPopularity(): void {
  popularityCache = null;
}

/** A tag's keyword from its title: "🍕 Pizza" → "Pizza". */
export function tagKeyword(title: string): string {
  return String(title || '').replace(/^[^\p{L}\p{N}]+/u, '').trim() || String(title || '').trim();
}

/**
 * Who likes any of these tags: whoever sent it to me or matched it with me (the tag graph), the
 * one who most recently exchanged it with me first. The one answer to "who likes Pizza" on every
 * tab.
 */
export function peopleWhoLike(tagKeys: Iterable<string>): string[] {
  const keys = [...tagKeys];
  const graph = currentTagGraph();
  if (!graph) return peopleWhoExchanged(keys, true);
  const ordered = peopleWhoExchanged(keys, false);
  const likers = new Set(keys.flatMap((key) => [...(tagNodeFor(graph, key)?.likers.keys() ?? [])]));
  return [...ordered.filter((peerId) => likers.has(peerId)), ...[...likers].filter((peerId) => !ordered.includes(peerId))];
}

/** The people a question leads to: for a tag, who like it; otherwise, who exchanged it with me. */
export function peopleForTopic(topic: Pick<GraphTopic, 'talkIds' | 'isTag' | 'peerIds'>): string[] {
  if (topic.peerIds) return topic.peerIds;
  return topic.isTag ? peopleWhoLike(topic.talkIds) : peopleWhoExchanged(topic.talkIds, false);
}

/** My answered questions plus every tag someone sent me or matched with me, by text. */
function allTopics(): Map<string, GraphTopic> {
  const topics = answerTopics();
  for (const tag of currentTagGraph()?.tags.values() ?? []) {
    const label = tagKeyword(tag.label);
    if (!label) continue;
    const topic = topics.get(norm(label)) ?? { label, talkIds: [], isTag: true };
    for (const id of tag.talkIds.length ? tag.talkIds : [tag.key]) if (!topic.talkIds.includes(id)) topic.talkIds.push(id);
    topic.isTag = true;
    topics.set(norm(label), topic);
  }
  return topics;
}

/** Every question I answered, by its text: the Talks that asked it, and whether it is a tag. */
export function answerTopics(): Map<string, GraphTopic> {
  const topics = new Map<string, GraphTopic>();
  for (const record of Object.values(getFlatAnswerHistory())) {
    for (const item of record.items || []) {
      const label = String(item.prompt || '').trim();
      if (!label) continue;
      const topic = topics.get(norm(label)) ?? { label, talkIds: [], isTag: false };
      if (!topic.talkIds.includes(record.talkId)) topic.talkIds.push(record.talkId);
      topic.isTag ||= item.kind === 'tag' && item.booleanTag !== false;
      topics.set(norm(label), topic);
    }
  }
  return topics;
}

/**
 * The people who exchanged any of these Talks with me, most recent first. `likedOnly` keeps the
 * matched exchanges: for a tag, the people who like it.
 */
type IndexedExchange = ReturnType<typeof readLocalTalkExchanges>[number];
let exchangeIndex: { revision: number; byTalk: Map<string, IndexedExchange[]> } | null = null;

/** The exchanges of these Talks, from an index kept per log change (each Talks row asked: C10 2026-11-22). */
function exchangesOfTalks(talkIds: Set<string>): IndexedExchange[] {
  const revision = exchangesRevision();
  if (exchangeIndex?.revision !== revision) {
    const byTalk = new Map<string, IndexedExchange[]>();
    for (const exchange of readLocalTalkExchanges()) {
      const talkId = String(exchange?.talkId || '');
      const list = byTalk.get(talkId);
      if (list) list.push(exchange);
      else byTalk.set(talkId, [exchange]);
    }
    exchangeIndex = { revision, byTalk };
  }
  return [...talkIds].flatMap((talkId) => exchangeIndex!.byTalk.get(talkId) ?? []);
}

export function peopleWhoExchanged(talkIds: Iterable<string>, likedOnly: boolean): string[] {
  const ids = new Set(talkIds);
  const latest = new Map<string, number>();
  if (!likedOnly) {
    for (const talkId of ids) {
      for (const person of graphPeopleForTalk(talkId)) latest.set(person.userId, Math.max(person.when, latest.get(person.userId) ?? 0));
    }
  }
  for (const exchange of exchangesOfTalks(ids)) {
    const peerId = String(exchange?.peerId || '');
    if (!peerId || peerId === STARTER_TAGS_SOURCE_ID) continue;
    if (likedOnly && exchange?.outcome !== 'match') continue;
    const at = Date.parse(String(exchange?.date || '')) || 0;
    if (at >= (latest.get(peerId) ?? -1)) latest.set(peerId, at);
  }
  return [...latest].sort((a, b) => b[1] - a[1]).map(([peerId]) => peerId);
}

const topicText = (): string => (document.getElementById(TOPIC_INPUT_ID) as HTMLInputElement | null)?.value.trim() || '';

/** The question or tag behind that filter: its Talks, and whether it is a tag. */
export function getContactsTopic(): GraphTopic | null {
  const text = topicText();
  if (!text) return null;
  const linked = linkedTopics.get(norm(text));
  return (linked?.isTag ? allTopics().get(norm(text)) ?? linked : linked ?? allTopics().get(norm(text))) ?? null;
}

/** What Contacts' "Tag or question" filter currently narrows to, if it names a question I answered. */
export function getContactsFocus(): ContactsFocus | null {
  const text = topicText();
  if (!text) return null;
  const topic = getContactsTopic();
  return {
    label: topic?.isTag ? `♡ ${topic.label}` : topic?.label ?? text,
    peerIds: topic?.roomId ? placeSummary(topic.roomId).peerIds : topic ? peopleForTopic(topic) : [],
  };
}

function resolveFocus(focus: TalksFocus | null): TalksFocus | null {
  if (focus?.peerId || focus?.roomId) return { ...focus, talkIds: [...new Set([
    ...(focus.peerId && !focus.direction && !focus.outcome ? graphTalkIdsForPerson(focus.peerId) : []),
    ...readExchanges()
    .filter((exchange) => (!focus.peerId || exchange.peerId === focus.peerId) && (!focus.roomId || exchange.roomId === focus.roomId)
      && (!focus.outcome || exchange.outcome === focus.outcome)
      && (!focus.direction || (exchange.direction === 'received') === (focus.direction === 'received')))
    .map((exchange) => exchange.talkId),
  ])] };
  return focus;
}

export function getTalksFocus(): TalksFocus | null { return resolveFocus(talksFocus); }

function rememberStep(): void {
  trail.push(currentStep());
  graphPage = null;
  syncBackButton();
}

function bindPersonBack(returnStep: TrailStep | undefined): void {
  document.getElementById('back-from-peer-detail')?.addEventListener('click', () => {
    if (!navigating && returnStep && trail.at(-1) === returnStep) goBackAlongGraph();
  });
}

/** Map nodes lead to identity; edges lead to exchanged content. No Contact is created. */
export function openMapPerson(peerId: string, name: string, open = openPersonPage): void {
  openTab('contacts');
  const returnStep = trail.at(-1);
  open?.(peerId, name);
  bindPersonBack(returnStep);
}

export function openMapMe(): void {
  rememberStep();
  meFocus = null;
  openTab('me', { record: false });
}

export function openPeerTalks(peerId: string, label: string): void {
  rememberStep();
  talksFocus = { peerId, label, talkIds: [] };
  openTab('talks', { record: false });
}

/** The Me rows a person page or a Talks tag leads to: only the answers to these Talks. */
export function getMeFocus(): TalksFocus | null {
  return resolveFocus(meFocus);
}

export function openMeFocus(next: TalksFocus): void {
  rememberStep();
  meFocus = next;
  openTab('me', { record: false });
}

export function clearMeFocus(): void {
  meFocus = null;
}

/** Contacts' 🏷️: the "Tag or question" filter, ready to type into. */
export function focusContactsTopicFilter(): void {
  const input = document.getElementById(TOPIC_INPUT_ID) as HTMLInputElement | null;
  if (!input) return;
  const content = input.closest('.filter-bar-content');
  if (content && !content.classList.contains('open')) {
    (content.parentElement?.querySelector('.filter-bar-toggle') as HTMLElement | null)?.click();
  }
  input.focus();
}

/** Any other tab ends a narrowing (capture phase, before the tab switch renders). */
function bindNavReset(): void {
  if (navBound) return;
  navBound = true;
  document.addEventListener('click', (event) => {
    const nav = (event.target as HTMLElement | null)?.closest?.('.nav-btn') as HTMLElement | null;
    if (!nav || nav.dataset.focusOpening) return;
    // A tab tapped by hand starts afresh: no way back along links followed before it.
    trail.length = 0;
    graphPage = null;
    drawGraphPage(null, 0);
    // The tabs stay in reach under a person page or a chat: a hand's tap leaves both.
    if (event.isTrusted) closeOverlays();
    placeFocus = null;
    renderGraphPlaceView();
    syncBackButton();
    clearContactsFocus();
    talksFocus = null;
    meFocus = null;
  }, true);
}

function openTab(view: 'contacts' | 'talks' | 'me' | 'chatrooms', options: { record?: boolean } = {}): void {
  bindNavReset();
  if (options.record !== false) rememberStep();
  graphPage = null;
  drawGraphPage(null, 0);
  navigating = true;
  try {
    // A person page or a chat thread sits over the tabs: step back out of it first, so the list shows.
    closeOverlays();
    const tab = document.querySelector<HTMLElement>(`.nav-btn[data-view="${view}"]`);
    if (!tab) return;
    tab.dataset.focusOpening = '1';
    try {
      tab.click();
    } finally {
      delete tab.dataset.focusOpening;
    }
  } finally { navigating = false; renderGraphPlaceView(); }
}

/** Shows Contacts filtered to a question's people: the same as typing it into the filter. */
export function openContactsTopic(label: string, fallback?: GraphTopic): void {
  rememberStep();
  if (fallback) linkedTopics.set(norm(label), fallback);
  const input = document.getElementById(TOPIC_INPUT_ID) as HTMLInputElement | null;
  if (input) input.value = label;
  openTab('contacts', { record: false });
}

/**
 * The Nearby status line (AppBar, Chatrooms tab) leads to the current match collection: Contacts
 * narrowed to the people its Talks reached, behind the usual ✕ chip. No collection yet: Contacts.
 * Owner rule 2026-11-09: no extra buttons inside views, so this is the collection's only entry.
 */
export function openMatchCollectionContacts(): void {
  const session = getActiveMatchCollectionSession() ?? getLatestMatchCollectionSession();
  if (!session) {
    openTab('contacts');
    return;
  }
  const label = `📣 ${session.label}`;
  openContactsTopic(label, { label, talkIds: [], isTag: false, peerIds: [...session.reachedPeerIds] });
}

/** The global count is aggregate-only. Nearby shows the people this device can discover. */
export function openOnlinePeople(): void {
  const list = document.getElementById('chatroom-list-container');
  const tab = document.querySelector('.nav-btn[data-view="chatrooms"].active');
  if (!tab || placeFocus || list?.style.display === 'none') {
    rememberStep();
    placeFocus = null;
    openTab('chatrooms', { record: false });
    if (list?.style.display === 'none') document.getElementById('back-to-chatrooms')?.click();
  }
  const map = document.getElementById('chatroom-map');
  const destination = map && !map.hidden ? map : list?.querySelector<HTMLElement>('[data-testid="nearby-people-section"]');
  destination?.focus();
}

export function clearContactsFocus(): void {
  const input = document.getElementById(TOPIC_INPUT_ID) as HTMLInputElement | null;
  if (input) input.value = '';
}

/** Shows the Talks list narrowed to the Talks that asked a question. */
export function openTalksFocus(next: TalksFocus): void {
  rememberStep();
  talksFocus = next;
  openTab('talks', { record: false });
}

export function clearTalksFocus(): void {
  talksFocus = null;
}

/**
 * A filter-bar chip ("♡ Pizza ✕") saying a list is narrowed, whose ✕ shows everything again;
 * hidden otherwise. The list's own summary line says how many.
 */
export function syncFocusChip(
  chipId: string,
  label: string | null,
  text: (key: UiTranslationKey) => string,
  onClear: () => void,
): void {
  const chip = document.getElementById(chipId);
  if (!chip) return;
  chip.hidden = !label;
  const labelEl = chip.querySelector('.focus-chip-label');
  if (labelEl) labelEl.textContent = label ?? '';
  const clear = chip.querySelector<HTMLButtonElement>('.focus-chip-clear');
  if (!clear) return;
  clear.title = text('focusShowAll');
  clear.setAttribute('aria-label', clear.title);
  clear.onclick = onClear;
}

/** Fills the "Tag or question" filter's suggestions with the questions I answered. */
export function syncTopicOptions(): void {
  const list = document.getElementById(`${TOPIC_INPUT_ID}-options`);
  if (!list) return;
  list.replaceChildren(...[...allTopics().values()].map((topic) => {
    const option = document.createElement('option');
    option.value = topic.label;
    return option;
  }));
}

/**
 * One face for a tag on the Talks and Me tabs: ✕ when I passed it (a liked tag needs no mark, UI-10),
 * its text, and — once people exchanged it with me — "👥 N", a link to them.
 */
export function tagFaceHtml(
  face: { state: 'liked' | 'passed' | 'open'; text: string; topic: string; people: number; talkIds?: string[]; suffixHtml?: string; pair?: { counterpartTag: string; authorTag: string } | undefined },
  deps: { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string },
): string {
  const mark = face.state === 'passed'
    ? `<span class="answer-tag-mark" data-testid="answer-tag-mark" role="img" aria-label="${deps.escapeHtml(deps.text('meFilterPassed'))}">✕</span>`
    : '';
  const text = face.pair ? pairHalvesHtml(face.pair) : `${deps.escapeHtml(face.text)}${face.suffixHtml ?? ''}`;
  return `${mark}<span class="talk-tag-text">${text}</span>${peopleLinkHtml(face.topic, face.people, deps, face.talkIds, true)}`;
}

/**
 * A tag's popularity among the people I exchanged with (OPEN-113): "#2" when anyone likes it, and
 * "✕ N" when people passed it. The same numbers on Talks and Me, from the tag graph.
 */
export function popularityHtml(
  talkIds: readonly string[],
  deps: { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string },
): string {
  const stats = tagPopularityFor(talkIds);
  if (!stats || (stats.rank === 0 && stats.passes === 0)) return '';
  const parts = [...(stats.rank > 0 ? [`#${stats.rank}`] : []), ...(stats.passes > 0 ? [`✕ ${stats.passes}`] : [])];
  const title = deps.text('tagPopularityTitle')
    .replace('{likes}', String(stats.likes)).replace('{passes}', String(stats.passes)).replace('{rank}', String(stats.rank || '–'));
  return `<span class="tag-popularity" data-testid="tag-popularity" data-likes="${stats.likes}" data-passes="${stats.passes}" data-rank="${stats.rank}" title="${deps.escapeHtml(title)}">${parts.join(' · ')}</span>`;
}

/** "👥 N" — a link to the people who exchanged a question with me; nothing when nobody did. */
export function peopleLinkHtml(
  topic: string,
  count: number,
  deps: { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string },
  talkIds?: string[],
  isTag = false,
): string {
  if (count <= 0) return '';
  const ids = talkIds?.length ? ` data-talk-ids="${deps.escapeHtml(talkIds.join(' '))}"${isTag ? ' data-tag="1"' : ''}` : '';
  return `<span class="graph-link graph-people-link" data-testid="answer-people" data-topic="${deps.escapeHtml(topic)}"${ids} role="link" tabindex="0" title="${deps.escapeHtml(deps.text('mePeopleWhoExchanged'))}">👥 ${count}</span>`;
}

/** "💬 N" — a link to the Talks that asked a question; nothing when there are none. */
export function talksLinkHtml(
  topic: string,
  talkIds: string[],
  deps: { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string },
): string {
  if (talkIds.length === 0) return '';
  return `<span class="graph-link graph-talks-link" data-testid="answer-talks" data-topic="${deps.escapeHtml(topic)}" data-talk-ids="${deps.escapeHtml(talkIds.join(' '))}" role="link" tabindex="0" title="${deps.escapeHtml(deps.text('meTalksWithQuestion'))}">💬 ${talkIds.length}</span>`;
}

let linksBound = false;

/**
 * The 👥 / 💬 links anywhere: capture phase, so a link inside a tag chip opens its list instead of
 * also liking or passing the tag.
 */
export function bindGraphLinks(): void {
  if (linksBound) return;
  linksBound = true;
  bindNavReset();
  document.addEventListener('keydown', (event) => {
    const link = (event.target as HTMLElement | null)?.closest?.('.graph-link') as HTMLElement | null;
    if (!link || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    link.click();
  }, true);
  document.addEventListener('click', (event) => {
    // Links that carry their topic; others (a person page's) handle their own clicks.
    if ((event.target as HTMLElement | null)?.closest?.('#graph-back-btn')) {
      goBackAlongGraph();
      return;
    }
    const link = (event.target as HTMLElement | null)?.closest?.('.graph-link[data-topic]') as HTMLElement | null;
    if (!link) return;
    event.stopPropagation();
    event.preventDefault();
    // Followed from a row's long-press details: put them back into their row first.
    if (link.closest('#item-details-popup')) document.getElementById('close-item-details-popup')?.click();
    const topic = link.dataset.topic || '';
    const talkIds = (link.dataset.talkIds || '').split(' ').filter(Boolean);
    const peerIds = link.dataset.peerIds ? link.dataset.peerIds.split(' ').filter(Boolean) : undefined;
    if (link.classList.contains('graph-place-link')) {
      openPlace(link.dataset.roomId || '', topic);
    } else if (peerIds) {
      openContactsTopic(topic, { label: topic, talkIds, isTag: false, peerIds, ...(link.dataset.roomId ? { roomId: link.dataset.roomId } : {}) });
    } else if (link.classList.contains('graph-answer-link')) {
      openMeFocus({ label: topic, talkIds, ...(link.dataset.roomId ? { roomId: link.dataset.roomId } : {}) });
    } else if (link.classList.contains('graph-people-link')) {
      openContactsTopic(topic, talkIds.length ? { label: topic, talkIds, isTag: link.dataset.tag === '1' } : undefined);
    } else {
      openTalksFocus({ label: `💬 ${topic}`, talkIds, ...(link.dataset.roomId ? { roomId: link.dataset.roomId } : {}) });
    }
  }, true);
}

/** A tag's text on both tabs: its title when that ends with the keyword ("🍕 Pizza"), else the keyword. */
export function tagText(title: string, keyword: string): string {
  const cleanTitle = String(title || '').trim();
  const cleanKeyword = String(keyword || '').trim();
  if (!cleanKeyword || cleanTitle.toLowerCase().endsWith(cleanKeyword.toLowerCase())) return cleanTitle || cleanKeyword;
  return cleanKeyword;
}

// ─── Places (OPEN-89): where exchanges happened ────────────────────────────────

/** The places these Talks were exchanged in — or, with `peerId`, where I exchanged with that person — latest first. */
export function placesOf(filter: { talkIds?: Iterable<string>; peerId?: string }): GraphPlace[] {
  const ids = filter.talkIds ? new Set(filter.talkIds) : null;
  const places = new Map<string, GraphPlace>();
  if (filter.peerId && !ids) {
    for (const scope of graphPlaceScopesForPerson(filter.peerId)) {
      places.set(scope.scopeId, { roomId: scope.scopeId, roomName: scope.scopeId, at: scope.at });
    }
  }
  for (const exchange of ids ? exchangesOfTalks(ids) : readLocalTalkExchanges()) {
    const roomId = String(exchange?.roomId || '');
    if (!roomId) continue;
    if (filter.peerId && String(exchange?.peerId || '') !== filter.peerId) continue;
    const at = Date.parse(String(exchange?.date || '')) || 0;
    const known = places.get(roomId);
    // The stored name can carry a sign of its own (older records: 💬, 🏪, 🚪); the links add the one for places.
    const roomName = String(exchange?.roomName || roomId).replace(/^(?:📍|💬|🏪|🚪)\s*/u, '');
    if (!known || at >= known.at) places.set(roomId, { roomId, roomName, at });
  }
  return [...places.values()].sort((a, b) => b.at - a.at);
}

/** What happened in one place: the people I exchanged with there (latest first) and the Talks. */
export function placeSummary(roomId: string): { peerIds: string[]; talkIds: string[] } {
  const latest = new Map<string, number>(graphPeopleForPlace(roomId).map((peerId) => [peerId, 0]));
  const talkIds = new Set<string>();
  for (const exchange of readLocalTalkExchanges()) {
    if (String(exchange?.roomId || '') !== roomId) continue;
    const peerId = String(exchange?.peerId || '');
    const at = Date.parse(String(exchange?.date || '')) || 0;
    if (peerId && peerId !== STARTER_TAGS_SOURCE_ID && at >= (latest.get(peerId) ?? -1)) latest.set(peerId, at);
    if (exchange?.talkId) talkIds.add(String(exchange.talkId));
  }
  return { peerIds: [...latest].sort((a, b) => b[1] - a[1]).map(([peerId]) => peerId), talkIds: [...talkIds] };
}

/** A place's own links: "👥 N met here" and "💬 N Talks here"; nothing when nothing happened there. */
export function placeLinksHtml(
  roomId: string,
  roomName: string,
  deps: { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string },
): string {
  const { peerIds, talkIds } = placeSummary(roomId);
  if (peerIds.length === 0 && talkIds.length === 0) return '';
  const name = roomName || placesOf({}).find((place) => place.roomId === roomId)?.roomName || roomId;
  const topic = `📍 ${name}`;
  const people = peerIds.length
    ? `<span class="graph-link graph-people-link" data-testid="place-people" data-room-id="${deps.escapeHtml(roomId)}" data-topic="${deps.escapeHtml(topic)}" data-peer-ids="${deps.escapeHtml(peerIds.join(' '))}" role="link" tabindex="0">👥 ${deps.escapeHtml(deps.text('placeMetHere').replace('{count}', String(peerIds.length)))}</span>`
    : '';
  const talks = talkIds.length
    ? `<span class="graph-link graph-talks-link" data-testid="place-talks" data-room-id="${deps.escapeHtml(roomId)}" data-topic="${deps.escapeHtml(topic)}" data-talk-ids="${deps.escapeHtml(talkIds.join(' '))}" role="link" tabindex="0">💬 ${deps.escapeHtml(deps.text('placeTalksHere').replace('{count}', String(talkIds.length)))}</span>`
    : '';
  const answers = answersLinkHtml(topic, talkIds, deps, roomId, 'placeAnsweredHere');
  return `<div class="place-graph-links" data-testid="place-graph-links" data-room-id="${deps.escapeHtml(roomId)}">${people}${talks}${answers}</div>`;
}

/** Every known exchange Place has its own inspectable link. */
export function placeLinkHtml(
  places: GraphPlace[],
  deps: { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string },
): string {
  return places.map((place) => `<span class="graph-link graph-place-link" data-testid="answer-place" data-topic="${deps.escapeHtml(place.roomName)}" data-room-id="${deps.escapeHtml(place.roomId)}" role="link" tabindex="0" title="${deps.escapeHtml(deps.text('placeWhereExchanged'))}">📍 ${deps.escapeHtml(place.roomName)}</span>`).join(' ');
}

/** My answers associated with these Talks; available for every Talk type. */
export function answersLinkHtml(topic: string, talkIds: string[], deps: { escapeHtml: (text: string) => string; text: (key: UiTranslationKey) => string; answeredTalkIds?: ReadonlySet<string> }, roomId?: string, countLabel?: UiTranslationKey): string {
  const known = deps.answeredTalkIds ?? answeredTalkIds();
  const answered = [...new Set(talkIds)].filter((id) => known.has(id));
  if (!answered.length) return '';
  const label = countLabel ? `✍️ ${deps.text(countLabel).replace('{count}', String(answered.length))}` : deps.text('graphMyAnswers');
  return `<span class="graph-link graph-answer-link" data-testid="graph-my-answers" data-topic="${deps.escapeHtml(topic)}" data-talk-ids="${deps.escapeHtml(answered.join(' '))}"${roomId ? ` data-room-id="${deps.escapeHtml(roomId)}"` : ''} role="link" tabindex="0">${deps.escapeHtml(label)}</span>`;
}

/** Every Talk id I answered (Me's rows). */
export function answeredTalkIds(): Set<string> {
  return new Set(Object.values(getFlatAnswerHistory()).map((record) => record.talkId));
}

/** The Place the Chatrooms tab is showing the history of, if any. */
export function getPlaceFocus(): { roomId: string; roomName: string } | null { return placeFocus; }

/** Inspect exchange history, including unlisted Places, without joining or travelling. */
export function openPlace(roomId: string, roomName = ''): void {
  rememberStep();
  placeFocus = { roomId, roomName: roomName || placesOf({}).find((place) => place.roomId === roomId)?.roomName || (roomId === NEARBY_V3_ROOM_ID ? graphText('chatroomNearbyName') : graphText('graphUnknownPlace')) };
  openTab('chatrooms', { record: false });
}

/** Kept separate from the live audience, whose map and list retain their state behind this view. */
export function renderGraphPlaceView(): void {
  document.body.toggleAttribute('data-graph-place-active', !!placeFocus && document.querySelector('.nav-btn.active')?.getAttribute('data-view') === 'chatrooms');
  const view = document.getElementById('chatrooms-view');
  if (!view) return;
  view.classList.toggle('graph-place-focused', !!placeFocus);
  let panel = document.getElementById('graph-place-panel');
  if (!placeFocus) { panel?.remove(); return; }
  if (!panel) {
    panel = document.createElement('section');
    panel.id = 'graph-place-panel';
    panel.setAttribute('data-testid', 'graph-place-panel');
    view.appendChild(panel);
  }
  const { roomId, roomName } = placeFocus;
  panel.dataset.roomId = roomId;
  panel.innerHTML = `<h2>${escapeHtml(roomName)}</h2><p>${escapeHtml(graphText('graphPlaceHistory'))}</p>`
    + (placeLinksHtml(roomId, roomName, { escapeHtml, text: graphText }) || `<p role="status">${escapeHtml(graphText('graphPlaceEmpty'))}</p>`);
}
