/** @jest-environment jsdom */
import { resetAnswerHistoryForTests } from '../../web/ui/answer-history-storage';
import { bindGraphLinks, configureGraphPersonPage, getGraphPage, goBackAlongGraph, openContactsTopic, openGraphPage } from '../../web/ui/graph-focus';
import { setupGraphPages } from '../../web/ui/graph-pages';
import { goBackOnce, bindBackKey } from '../../web/ui/back-key';
import { syncSoftKeyboard, watchSoftKeyboard } from '../../web/ui/soft-keyboard';
import { showStatusFacts, stopStatusFacts } from '../../web/ui/status-facts-line';
import { uiText } from '../../web/ui/ui-translations';
import { showStatisticsDialog, type LocalStatisticsDeps } from '../../web/ui/local-statistics';
import { syncChatPresence } from '../../web/ui/conversation-detail-view';
import { upsertExchange } from '../../web/services/exchange-view';

const t = ((key: string) => key) as never;
const active = () => document.querySelector<HTMLElement>('.nav-btn.active')?.dataset.view;
const tab = (view: string) => document.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)!.click();
const shown = (id: string) => document.getElementById(id)!.style.display !== 'none';
const replies: Array<object | null> = [];
const flowReplies = { kind: 'replies', label: 'Coffee?', scope: { talkId: 'flow' } } as const;
const chats: Array<[string, string | undefined]> = [];

const deps: LocalStatisticsDeps = { apiBase: '', currentUserId: 'me', t, tf: ((key: string) => key) as never };

function drawResults(talkId: string): void {
  document.body.insertAdjacentHTML('beforeend', `<div class="modal-overlay graph-page" id="results" data-talk="${talkId}"><div class="modal-content"><button class="app-bar-back-btn">‹</button></div></div>`);
  document.querySelector<HTMLElement>('#results button')!.addEventListener('click', goBackAlongGraph);
}

const overlay = (id: string, backId: string, inner = '') => `<div id="${id}" style="display:none"><button id="${backId}">‹</button>${inner}</div>`;

beforeEach(() => {
  localStorage.clear(); resetAnswerHistoryForTests();
  replies.length = 0; chats.length = 0;
  document.body.innerHTML = ['chatrooms', 'contacts', 'talks', 'me'].map((view) => `<button class="nav-btn" data-view="${view}">${view}</button>`).join('')
    + '<button id="graph-back-btn" hidden></button><button id="back-to-settings-menu" style="display:none"></button><input id="contacts-filter-topic">'
    + '<div id="talks-view"><section id="creator-replies-panel" style="display:none"></section></div>'
    + overlay('peer-detail-overlay', 'back-from-peer-detail', '<div data-peer-id="eve"><span class="peer-detail-name">Eve</span></div>')
    + overlay('conversation-detail-overlay', 'back-from-conversation', '<div id="conversation-status"></div>');
  for (const [id, backId] of [['peer-detail-overlay', 'back-from-peer-detail'], ['conversation-detail-overlay', 'back-from-conversation']] as const) {
    document.getElementById(backId)!.addEventListener('click', () => { document.getElementById(id)!.style.display = 'none'; });
  }
  document.getElementById('graph-back-btn')!.addEventListener('click', goBackAlongGraph);
  const tabs = document.querySelectorAll<HTMLButtonElement>('.nav-btn');
  tabs.forEach((button) => button.addEventListener('click', () => tabs.forEach((other) => other.classList.toggle('active', button === other))));
  bindGraphLinks();
  setupGraphPages({
    showResults: drawResults,
    showStatistics: () => showStatisticsDialog(deps),
    showReplies: (scope) => replies.push(scope),
    openChat: (id, talkId) => { chats.push([id, talkId]); document.getElementById('conversation-detail-overlay')!.style.display = 'flex'; },
  });
  configureGraphPersonPage(() => { document.getElementById('peer-detail-overlay')!.style.display = 'flex'; });
  tab('talks');
});

it('Statistics → a Talk → ‹ comes back to Statistics, and ‹ again to the tab', () => {
  upsertExchange({ peerId: 'eve', peerName: 'Eve', talkId: 'flow', type: 'flow', title: 'Coffee?', direction: 'sent', outcome: 'match', date: '2026-10-27T00:00:00Z' });
  openGraphPage({ kind: 'statistics' });
  document.querySelector<HTMLElement>('[data-testid="stats-talk-row"]')!.click();
  expect(document.getElementById('results')?.dataset.talk).toBe('flow');
  expect(document.getElementById('statistics-dialog')).toBeNull();
  document.querySelector<HTMLElement>('#results button')!.click();
  expect(document.getElementById('results')).toBeNull();
  expect(document.getElementById('statistics-dialog')).not.toBeNull();
  document.getElementById('statistics-close-btn')!.click();
  expect(document.getElementById('statistics-dialog')).toBeNull();
  expect(getGraphPage()).toBeNull();
  expect(active()).toBe('talks');
});

it('a link followed from a page leads back to that page', () => {
  openGraphPage({ kind: 'results', talkId: 'flow' });
  openContactsTopic('Coffee?', { label: 'Coffee?', talkIds: ['flow'], isTag: false });
  expect(active()).toBe('contacts');
  expect(document.getElementById('results')).toBeNull();
  goBackAlongGraph();
  expect(active()).toBe('talks');
  expect(document.getElementById('results')?.dataset.talk).toBe('flow');
});

it('Replies leave with the tab, and ‹ leads back to the person they were opened from', () => {
  document.getElementById('peer-detail-overlay')!.style.display = 'flex';
  tab('contacts');
  openGraphPage(flowReplies);
  expect(active()).toBe('talks');
  expect(shown('creator-replies-panel')).toBe(true);
  expect(shown('peer-detail-overlay')).toBe(false);
  expect(document.getElementById('graph-back-btn')!.hidden).toBe(false);
  goBackAlongGraph();
  expect(active()).toBe('contacts');
  expect(shown('peer-detail-overlay')).toBe(true);
  expect(shown('creator-replies-panel')).toBe(false);

  openGraphPage(flowReplies);
  tab('me'); tab('talks');
  expect(shown('creator-replies-panel')).toBe(false);
  expect(replies.at(-1)).toBeNull();
});

it('a link followed from a chat leads back to that chat', () => {
  const chat = document.getElementById('conversation-detail-overlay')!;
  chat.style.display = 'flex';
  chat.dataset.conversationId = 'conv-1';
  chat.dataset.talkId = 'flow';
  openContactsTopic('Coffee?', { label: 'Coffee?', talkIds: ['flow'], isTag: false });
  expect(shown('conversation-detail-overlay')).toBe(false);
  goBackAlongGraph();
  expect(chats).toEqual([['conv-1', 'flow']]);
});

it('the Back key leaves one thing at a time, and the app only from a tab with nothing to leave', () => {
  expect(goBackOnce()).toBe(false);
  openGraphPage({ kind: 'statistics' });
  document.getElementById('peer-detail-overlay')!.style.display = 'flex';
  document.getElementById('conversation-detail-overlay')!.style.display = 'flex';
  expect(goBackOnce()).toBe(true);
  expect(document.getElementById('statistics-dialog')).toBeNull();
  expect(goBackOnce()).toBe(true);
  expect(shown('conversation-detail-overlay')).toBe(false);
  expect(shown('peer-detail-overlay')).toBe(true);
  expect(goBackOnce()).toBe(true);
  expect(shown('peer-detail-overlay')).toBe(false);
  openContactsTopic('Coffee?');
  expect(goBackOnce()).toBe(true);
  expect(active()).toBe('talks');
  expect(goBackOnce()).toBe(false);
});

it('the Back key cancels a dialog but never takes its action, and leaves one that must be answered', () => {
  const acted = jest.fn();
  document.body.insertAdjacentHTML('beforeend', '<div class="modal-overlay" id="ask"><button id="block-cancel"></button><button id="block-notify-skip"></button></div>');
  document.getElementById('block-notify-skip')!.addEventListener('click', acted);
  document.getElementById('block-cancel')!.addEventListener('click', () => document.getElementById('ask')!.remove());
  expect(goBackOnce()).toBe(true);
  expect(document.getElementById('ask')).toBeNull();
  document.body.insertAdjacentHTML('beforeend', '<div class="modal-overlay" id="must"><button id="save-name"></button></div>');
  document.getElementById('save-name')!.addEventListener('click', acted);
  expect(goBackOnce()).toBe(false);
  expect(acted).not.toHaveBeenCalled();
});

it('a browser’s Back does the same through one history entry of ours', () => {
  bindBackKey();
  document.body.click();
  expect(history.state).toMatchObject({ iinpublicBack: true });
  openGraphPage({ kind: 'statistics' });
  history.replaceState(null, '');
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(document.getElementById('statistics-dialog')).toBeNull();
  expect(history.state).toMatchObject({ iinpublicBack: true });
});

it('the tabs make room only while a text is written with the on-screen keyboard open', () => {
  const field = document.getElementById('contacts-filter-topic')!;
  syncSoftKeyboard(390, 800);
  syncSoftKeyboard(390, 420);
  expect(document.body.classList.contains('keyboard-open')).toBe(false);
  field.focus();
  syncSoftKeyboard(390, 420);
  expect(document.body.classList.contains('keyboard-open')).toBe(true);
  syncSoftKeyboard(390, 800);
  expect(document.body.classList.contains('keyboard-open')).toBe(false);
  // Turned on its side: a lower window is no keyboard.
  syncSoftKeyboard(800, 390);
  expect(document.body.classList.contains('keyboard-open')).toBe(false);
});

it('keeps the tabs out of the keyboard after rotation and restores them when it closes', () => {
  const field = document.getElementById('contacts-filter-topic')!;
  syncSoftKeyboard(400, 820);
  field.focus();
  syncSoftKeyboard(400, 430);
  syncSoftKeyboard(820, 190);
  expect(document.body.classList.contains('keyboard-open')).toBe(true);
  syncSoftKeyboard(820, 400);
  expect(document.body.classList.contains('keyboard-open')).toBe(false);

  syncSoftKeyboard(820, 400, 200);
  expect(document.body.style.getPropertyValue('--keyboard-inset')).toBe('200px');
  syncSoftKeyboard(820, 400, 400, true);
  expect(document.body.classList.contains('keyboard-open')).toBe(true);
  expect(document.body.style.getPropertyValue('--keyboard-inset')).toBe('0px');
  syncSoftKeyboard(820, 190, 190, false);
  expect(document.body.classList.contains('keyboard-open')).toBe(false);
});

it('brings the field into sight after the bars around it gave way, once for each change of the room (UI-44)', () => {
  const frames: FrameRequestCallback[] = [];
  const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => frames.push(run));
  const field = document.getElementById('contacts-filter-topic')!;
  const intoSight = jest.fn();
  field.scrollIntoView = intoSight;
  const ime = (open: boolean) => {
    (window as Window & { __iinpublicImeVisible?: boolean }).__iinpublicImeVisible = open;
    window.dispatchEvent(new Event('iinpublic-ime-change'));
    frames.splice(0).forEach((run) => run(0));
  };
  try {
    watchSoftKeyboard();
    field.focus();
    ime(true);
    expect(document.body.classList.contains('keyboard-open')).toBe(true);
    expect(intoSight).toHaveBeenCalledTimes(1);
    // Nothing changed: what the person scrolled to stays.
    ime(true);
    expect(intoSight).toHaveBeenCalledTimes(1);
    ime(false);
    expect(intoSight).toHaveBeenCalledTimes(1);
  } finally {
    delete (window as Window & { __iinpublicImeVisible?: boolean }).__iinpublicImeVisible;
    window.dispatchEvent(new Event('iinpublic-ime-change'));
    frame.mockRestore();
  }
});

it('the global online count opens Nearby and Back returns to the source tab', () => {
  document.body.insertAdjacentHTML('beforeend', '<div id="status-facts"></div><div id="chatroom-list-container"><section data-testid="nearby-people-section" tabindex="-1"></section></div>');
  const facts = document.getElementById('status-facts')!;
  showStatusFacts(facts, [{ id: 'online', count: 42 }], (key) => uiText('en', key));
  try {
    const link = facts.querySelector<HTMLElement>('[role="link"]')!;
    expect(link.textContent).toBe('42 people online');
    expect(link.getAttribute('aria-label')).toBe('42 people online. Show nearby people');
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(active()).toBe('chatrooms');
    expect(document.activeElement).toBe(document.querySelector('[data-testid="nearby-people-section"]'));
    goBackAlongGraph();
    expect(active()).toBe('talks');
  } finally {
    stopStatusFacts(facts);
  }
});

it('a press outside the field does not lose its place when the keyboard ends its open word (BUG-44)', () => {
  jest.useFakeTimers();
  try {
    const field = document.getElementById('contacts-filter-topic')!;
    const page = field.parentElement!;
    const endWord = () => { page.scrollTop = 273; field.dispatchEvent(new Event('compositionend', { bubbles: true })); };
    const press = (target: Element) => target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    field.focus();
    page.scrollTop = 561;
    press(document.querySelector('[data-view="me"]')!);
    endWord();
    expect(page.scrollTop).toBe(561);
    // The word ends later, or by a press in the field itself: Chrome may show the field.
    jest.runOnlyPendingTimers();
    endWord();
    expect(page.scrollTop).toBe(273);
    page.scrollTop = 561;
    press(field);
    endWord();
    expect(page.scrollTop).toBe(273);
  } finally {
    jest.useRealTimers();
  }
});

it('the chat says whether the other person is online now (BUG-12)', () => {
  const online = new Set<string>();
  const status = document.getElementById('conversation-status')!;
  status.dataset.userId = 'eve';
  syncChatPresence((id) => online.has(id), t);
  expect(status.textContent).toBe('presenceAway');
  online.add('eve');
  syncChatPresence((id) => online.has(id), t);
  expect(status.textContent).toBe('presenceOnline');
});
