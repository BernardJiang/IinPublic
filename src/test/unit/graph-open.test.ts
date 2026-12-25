/** @jest-environment jsdom */
import { resetAnswerHistoryForTests } from '../../web/ui/answer-history-storage';
import { bindGraphLinks, configureGraphPersonPage, getContactsFocus, getGraphPage, getMeFocus, getPlaceFocus, getTalksFocus } from '../../web/ui/graph-focus';
import { bindGraphOpen, followGraphOpen, openReplies, type GraphOpen } from '../../web/ui/graph-open';
import { answersToTopic } from '../../web/ui/topic-answers';
import { displayStatisticsDashboard } from '../../web/ui/local-statistics';
import { showSurveyStatisticsDialog } from '../../web/ui/survey-statistics-dialog';
import { CREATOR_REPLY_PAGE_SIZE, readCreatorReplyFilterState, renderCreatorReplies, resetCreatorReplyFilters, type CreatorReplyRow } from '../../web/ui/creator-replies-view';
import { deriveLocalCreatorReplies } from '../../web/services/local-peer-derivation';
import { setMyTalks } from '../../web/ui/my-talks-storage';
import { readExchanges, upsertExchange } from '../../web/services/exchange-view';
import { uiText, type UiTranslationKey } from '../../web/ui/ui-translations';

const text = (key: UiTranslationKey) => uiText('en', key);
const formatText = (key: UiTranslationKey, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, String(value)), text(key));
const opened: Array<[string, string]> = [];

const flow = { id: 'coffee', title: 'Coffee?', type: 'flow', questions: [
  { id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] },
  { id: 'q2', text: 'When?', answers: [{ id: 'am', text: 'Morning' }, { id: 'pm', text: 'Evening' }] },
] };
const survey = { id: 'poll', title: 'Best food?', type: 'survey', questions: [{ id: 'q1', text: 'Best food?', answers: [{ id: 'rice', text: 'Rice' }, { id: 'bread', text: 'Bread' }] }] };

function answer(peerId: string, talk: { id: string; title: string; type: string }, outcome: string, at: string, room: string, answers: Array<[string, string, string]>): void {
  upsertExchange({
    peerId, peerName: peerId.toUpperCase(), talkId: talk.id, title: talk.title, type: talk.type, direction: 'sent', outcome, date: at, respondedAt: at,
    roomId: `room-${room}`, roomName: room, answers: answers.map(([questionId, answerId, answerText]) => ({ questionId, answerId, answerText })),
  } as never);
}

/** The people (or the survey line's count) the replies page shows for a scope. */
function repliesFor(target: Extract<GraphOpen, { to: 'replies' }>): { names: string[]; surveyAnswers: number } {
  renderCreatorReplies({
    getRows: () => deriveLocalCreatorReplies('me') as CreatorReplyRow[],
    readFilterState: readCreatorReplyFilterState,
    getScope: () => ({ label: target.label, scope: target.scope }),
    clearScope: () => undefined, getVisibleCount: () => CREATOR_REPLY_PAGE_SIZE, growVisibleCount: () => undefined,
    getMyConversations: () => ({}), getKnownPerson: () => undefined, getUiLanguage: () => 'en', t: text, tf: formatText,
    formatTalkLanguage: (code) => code, showConversationDetail: () => undefined, navigateToGraphNode: () => undefined,
  });
  return {
    names: Array.from(document.querySelectorAll<HTMLElement>('.creator-reply-row')).map((row) => row.dataset.responderName!),
    surveyAnswers: Array.from(document.querySelectorAll('.creator-reply-survey span')).reduce((sum, line) => sum + parseInt(line.textContent!, 10), 0),
  };
}

const targetOf = (element: HTMLElement) => JSON.parse(element.dataset.graphOpen!) as GraphOpen;
const links = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>('[data-graph-open]'));

/** The number a figure shows: a table's second column, a card's value, an answer's count. */
function shownCount(element: HTMLElement): number {
  const cell = element.matches('tr') ? Array.from(element.querySelectorAll('td')).find((td, index) => index > 0 && /^\d+$/.test(td.textContent!.trim())) : element.querySelector('b, strong');
  return parseInt(cell?.textContent ?? '', 10);
}

beforeEach(() => {
  localStorage.clear(); resetAnswerHistoryForTests(); opened.length = 0;
  document.body.innerHTML = ['chatrooms', 'contacts', 'talks', 'me'].map((view) => `<button class="nav-btn" data-view="${view}"></button>`).join('')
    + '<button id="graph-back-btn" hidden></button><input id="contacts-filter-topic"><div id="chatrooms-view"></div>'
    + '<input id="reply-filter-query"><select id="reply-filter-outcome"><option value="all"></option><option value="mismatch"></option></select>'
    + '<div id="creator-replies-summary"></div><div id="creator-replies-active-filters"></div><div id="creator-replies-list"></div><div id="statistics-content"></div>';
  bindGraphLinks(); bindGraphOpen();
  configureGraphPersonPage((id, name) => opened.push([id, name]));
  setMyTalks({ coffee: { title: flow.title, type: 'flow', role: 'created', fullTalk: flow }, poll: { title: survey.title, type: 'survey', role: 'created', fullTalk: survey } } as never);
  answer('ann', flow, 'match', '2026-10-26T10:00:00Z', 'Cafe', [['q1', 'yes', 'Yes'], ['q2', 'am', 'Morning']]);
  answer('bob', flow, 'match', '2026-10-27T10:00:00Z', 'Cafe', [['q1', 'yes', 'Yes'], ['q2', 'pm', 'Evening']]);
  answer('cat', flow, 'mismatch', '2026-10-27T11:00:00Z', 'Park', [['q1', 'no', 'No']]);
  answer('dan', survey, 'other', '2026-10-27T12:00:00Z', 'Park', [['q1', 'rice', 'Rice']]);
  answer('eve', survey, 'other', '2026-10-27T13:00:00Z', 'Park', [['q1', 'rice', 'Rice']]);
});

function showResults(talk: typeof flow | typeof survey): HTMLElement {
  showSurveyStatisticsDialog({ talkId: talk.id, entry: { title: talk.title, type: talk.type, fullTalk: talk }, exchanges: readExchanges(), text, formatText, downloadCsv: () => undefined, openFollowUp: () => undefined } as never);
  return document.querySelector<HTMLElement>('[data-testid="talk-results-dialog"]')!;
}

it('every number in a Talk’s results leads to exactly the answers it counts', () => {
  const page = showResults(flow);
  const figures = links(page).filter((element) => !element.textContent!.includes('Last answer'));
  const seen = figures.map((element) => {
    const target = targetOf(element) as Extract<GraphOpen, { to: 'replies' }>;
    expect(repliesFor(target).names).toHaveLength(shownCount(element));
    return JSON.stringify(target.scope);
  });
  // Total, matches, four answers, two pairs of answers, two days, two places.
  expect(seen).toHaveLength(12);
  expect(new Set(seen).size).toBe(12);
  const yes = figures.find((element) => element.matches('.survey-answer-bar') && element.textContent!.includes('Yes'))!;
  expect(repliesFor(targetOf(yes) as never).names.sort()).toEqual(['ANN', 'BOB']);
});

it('a survey shows its totals and leads to nobody', () => {
  const page = showResults(survey);
  expect(page.textContent).toContain('Best food?');
  expect(links(page)).toHaveLength(0);
  const all = repliesFor({ to: 'replies', label: '', scope: {} });
  expect(all).toEqual({ names: ['CAT', 'BOB', 'ANN'], surveyAnswers: 2 });
  expect(document.getElementById('creator-replies-list')!.textContent).not.toMatch(/DAN|EVE/);
  openReplies('Best food?', { talkId: 'poll' });
  expect(getGraphPage()).toEqual({ kind: 'results', talkId: 'poll' });
  openReplies('Coffee?', { talkId: 'coffee' });
  expect(getGraphPage()).toMatchObject({ kind: 'replies', scope: { talkId: 'coffee' } });
});

it('every total and row in Statistics leads to what it counts', () => {
  displayStatisticsDashboard({ apiBase: '', currentUserId: 'me', t: text, tf: formatText, myTalks: () => ({}) });
  const content = document.getElementById('statistics-content')!;
  for (const element of links(content)) {
    const target = targetOf(element);
    if (target.to !== 'replies') continue;
    const { names, surveyAnswers } = repliesFor(target);
    expect(names.length + surveyAnswers).toBe(shownCount(element));
  }
  const rows = (selector: string) => Array.from(content.querySelectorAll<HTMLElement>(selector)).map((row) => row.querySelector('td')!.textContent);
  // Who answered: the survey's two are not named.
  expect(rows('[data-testid="stats-person-row"]').sort()).toEqual(['ANN', 'BOB', 'CAT']);
  const place = links(content).find((element) => element.textContent!.includes('Park'))!;
  expect(targetOf(place)).toEqual({ to: 'place', roomId: 'room-Park', name: 'Park' });
  place.click();
  expect(getPlaceFocus()).toEqual({ roomId: 'room-Park', roomName: 'Park' });
  content.querySelector<HTMLElement>('[data-testid="stats-person-row"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(opened).toHaveLength(1);
});

it('numbers about a person lead to those Talks, and stay right as exchanges arrive', () => {
  answer('ann', { id: 'tea', title: 'Tea?', type: 'flow' }, 'mismatch', '2026-10-28T10:00:00Z', 'Cafe', []);
  upsertExchange({ peerId: 'ann', peerName: 'ANN', talkId: 'theirs', title: 'Theirs', type: 'flow', direction: 'received', outcome: 'match', date: '2026-10-28T10:00:00Z' } as never);
  const talksFor = (which: object) => { followGraphOpen({ to: 'personTalks', id: 'ann', label: 'ANN', ...which }); return getTalksFocus()!.talkIds.sort(); };
  expect(talksFor({})).toEqual(['coffee', 'tea', 'theirs']);
  expect(talksFor({ outcome: 'match' })).toEqual(['coffee', 'theirs']);
  expect(talksFor({ direction: 'sent' })).toEqual(['coffee', 'tea']);
  expect(talksFor({ direction: 'sent', outcome: 'match' })).toEqual(['coffee']);
  answer('ann', { id: 'walk', title: 'Walk?', type: 'flow' }, 'match', '2026-10-29T10:00:00Z', 'Cafe', []);
  expect(getTalksFocus()!.talkIds.sort()).toEqual(['coffee', 'walk']);
});

it('people, my answers and Talks each open their own list', () => {
  followGraphOpen({ to: 'people', label: '✕ Pizza', peerIds: ['bob'] });
  expect(getContactsFocus()).toEqual({ label: '✕ Pizza', peerIds: ['bob'] });
  followGraphOpen({ to: 'myAnswers', label: 'Talks I answered', talkIds: ['theirs'] });
  expect(getMeFocus()?.talkIds).toEqual(['theirs']);
  followGraphOpen({ to: 'talks', label: 'My Talks answered', talkIds: ['coffee'] });
  expect(getTalksFocus()?.talkIds).toEqual(['coffee']);
});

it('a people list narrowed to a question knows what each one answered to it', () => {
  const answersTo = (label: string, talkIds: string[], isTag = false) => Object.fromEntries(answersToTopic({ label, talkIds, isTag }));
  // By the question, only that answer; by the Talk's title, all of them.
  expect(answersTo('When?', ['coffee'])).toEqual({ ann: 'Morning', bob: 'Evening' });
  expect(answersTo('Our coffee', ['coffee'])).toEqual({ ann: 'Yes, Morning', bob: 'Yes, Evening', cat: 'No' });
  // What I answered to someone's Talk is not their answer; a survey and a tag tell nothing.
  upsertExchange({ peerId: 'fay', peerName: 'FAY', talkId: 'theirs', title: 'Theirs', type: 'flow', direction: 'received', outcome: 'match', date: '2026-10-28T10:00:00Z', answers: [{ questionId: 'q', answerId: 'a', answerText: 'Mine' }] } as never);
  expect(answersTo('Theirs', ['theirs'])).toEqual({});
  expect(answersTo('Best food?', ['poll'])).toEqual({});
  expect(answersTo('Coffee?', ['coffee'], true)).toEqual({});
});

it('a number shows all it counted, whatever was filtered before', () => {
  const outcome = document.getElementById('reply-filter-outcome') as HTMLSelectElement;
  outcome.value = 'mismatch';
  (document.getElementById('reply-filter-query') as HTMLInputElement).value = 'cat';
  expect(repliesFor({ to: 'replies', label: '', scope: { talkId: 'coffee' } }).names).toEqual(['CAT']);
  resetCreatorReplyFilters();
  expect(repliesFor({ to: 'replies', label: '', scope: { talkId: 'coffee' } }).names).toHaveLength(3);
});
