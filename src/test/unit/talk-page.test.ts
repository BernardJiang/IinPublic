/** @jest-environment jsdom */
import { bindGraphLinks, configureGraphPages, getGraphPage, goBackAlongGraph, openGraphPage, talkEdited } from '../../web/ui/graph-focus';
import { showSurveyStatisticsDialog, updateTalkResultsActivity, type SurveyStatisticsDialogOptions } from '../../web/ui/survey-statistics-dialog';
import { questionsWithCounts, unansweredBranches } from '../../web/ui/survey-statistics-model';
import { uiText, type UiTranslationKey } from '../../web/ui/ui-translations';
import { hasUnreviewedReplies, markRepliesReviewed } from '../../web/ui/talk-reply-review';

const text = (key: UiTranslationKey) => uiText('en', key);
const formatText = (key: UiTranslationKey, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, String(value)), text(key));
const questions = [
  { id: 'q1', text: 'Coffee?', answers: [{ id: 'no', text: 'No' }, { id: 'yes', text: 'Yes' }] },
  { id: 'q2', text: 'When?', answers: [{ id: 'am', text: 'Morning' }, { id: 'pm', text: 'Evening' }] },
];

/** The Talk's page (UI-21), answered with `given`: one [question, answer, words] list per person. */
function show(over: { type?: string; role?: string; edit?: () => void; activity?: SurveyStatisticsDialogOptions['activity']; given?: Array<Array<[string, string, string]>> } = {}): HTMLElement {
  document.querySelector('.graph-page')?.remove();
  const type = over.type ?? 'flow';
  const exchanges = (over.given ?? []).map((answers, index) => ({
    peerId: `p${index}`, peerName: `P${index}`, talkId: 'coffee', title: 'Our coffee', type, direction: 'sent', outcome: 'match', date: '2026-10-26T10:00:00Z', respondedAt: '2026-10-26T10:00:00Z',
    answers: answers.map(([questionId, answerId, answerText]) => ({ questionId, answerId, answerText })),
  }));
  showSurveyStatisticsDialog({
    talkId: 'coffee', entry: { title: 'Our coffee', type, role: over.role ?? 'created', fullTalk: { type, questions } }, exchanges, activity: over.activity, text, formatText,
    downloadCsv: () => undefined, openFollowUp: () => undefined, facts: () => ['Flow', '', 'Broadcast Off'], edit: over.edit ?? (() => undefined),
  } as unknown as SurveyStatisticsDialogOptions);
  return document.querySelector<HTMLElement>('.graph-page')!;
}
const shownAnswers = (page: HTMLElement) => Array.from(page.querySelectorAll('.survey-answer-bar')).map((row) => row.textContent!.replace(/\s+/g, ' ').trim());

beforeEach(() => { document.body.innerHTML = '<button class="nav-btn active" data-view="talks"></button><button id="graph-back-btn" hidden></button>'; });

it('a Talk nobody answered yet shows what I wrote, and no empty figures', () => {
  const page = show();
  expect(page.querySelector('h2')!.textContent).toBe('Our coffee');
  expect(page.querySelector('.graph-page-title p')!.textContent).toBe('Flow · Broadcast Off');
  expect(shownAnswers(page)).toEqual(['No 0 · 0%', 'Yes 0 · 0%', 'Morning 0 · 0%', 'Evening 0 · 0%']);
  expect(page.querySelector('[data-testid="talk-page-no-answers"]')).not.toBeNull();
  expect(page.querySelector('.stats-cards, .stats-options, .stats-export, [data-graph-open]')).toBeNull();
});

it('with answers, every answer stays in the order written; one nobody chose leads nowhere', () => {
  const page = show({ given: [[['q1', 'yes', 'Yes'], ['q2', 'pm', 'Evening']]] });
  expect(shownAnswers(page)).toEqual(['No 0 · 0%', 'Yes 1 · 100%', 'Morning 0 · 0%', 'Evening 1 · 100%']);
  expect(Array.from(page.querySelectorAll('.survey-answer-bar[data-graph-open] span')).map((row) => row.textContent)).toEqual(['Yes', 'Evening']);
  expect(page.querySelector('.stats-cards')).not.toBeNull();
});

// Everyone who updates has such replies: versions were not kept before 1.0.534.
it('replies that name no version of the Talk are shown with the Talk as it is written', () => {
  document.querySelector('.graph-page')?.remove();
  const given = { peerId: 'ann', peerName: 'Ann', talkId: 'coffee', type: 'flow', direction: 'sent', outcome: 'match', date: '2026-10-26T10:00:00Z', answers: [{ questionId: 'q1', answerId: 'yes', answerText: 'Yes' }] };
  showSurveyStatisticsDialog({
    talkId: 'coffee', entry: { title: 'Our coffee', type: 'flow', role: 'created', fullTalk: { type: 'flow', questions, graphVersionId: 'now' } }, exchanges: [given], text, formatText,
    downloadCsv: () => undefined, openFollowUp: () => undefined, facts: () => [], edit: () => undefined, readExchanges: () => [given], readRevision: () => undefined,
    readActivity: (_open: unknown, update: (activity: unknown) => void) => update({ responses: 1, matches: 1, ignores: 0, knownResponders: 1, cohort: { ann: { responseId: 'resp_coffee_ann', version: 1 } } }),
  } as unknown as SurveyStatisticsDialogOptions);
  expect(shownAnswers(document.querySelector<HTMLElement>('.graph-page')!)).toEqual(['No 0 · 0%', 'Yes 1 · 100%', 'Morning 0 · 0%', 'Evening 0 · 0%']);
});

it('answers given before an edit took them out of the Talk are still counted, after the others', () => {
  const merged = questionsWithCounts([{ id: 'q1', text: 'Coffee?', answers: [{ id: 'yes', text: 'Yes!' }] }], [
    { questionId: 'gone', total: 1, skipCount: 1, completionRate: 50, answers: [{ answerId: 'x', answerText: 'X', count: 1, percentage: 100 }] },
    { questionId: 'q1', total: 2, skipCount: 0, completionRate: 100, answers: [{ answerId: 'maybe', answerText: 'Maybe', count: 1, percentage: 50 }, { answerId: 'yes', answerText: 'Yes', count: 1, percentage: 50 }] },
  ]);
  expect(merged.map((question) => [question.questionId, question.answers.map((answer) => `${answer.answerText} ${answer.count}`)])).toEqual([['q1', ['Yes! 1', 'Maybe 1']], ['gone', ['X 1']]]);
});

it('uses available Route evidence to rule out a branch and leaves a missing parent unknown', () => {
  const questions = [{ id: 'root' }, { id: 'branch', contextPath: [{ questionId: 'root', answerId: 'yes' }] }];
  const reply = { responseId: 'r', talkId: 't', talkType: 'route' as const, responderId: 'p', region: 'unknown', createdAt: 1 };
  expect(unansweredBranches(questions, [
    { ...reply, answers: [{ questionId: 'root', answerId: 'no', answerText: 'No' }] },
    { ...reply, responseId: 'unknown', answers: [] },
  ], 'route')).toEqual(new Map([['branch', 1]]));
});

it('replies count as seen by being on the page, also those that come while it is open; there is no button for it', () => {
  document.querySelector('.graph-page')?.remove();
  const seen: unknown[] = [];
  let update!: (activity: unknown) => void;
  showSurveyStatisticsDialog({
    talkId: 'coffee', entry: { title: 'Our coffee', type: 'flow', role: 'created', fullTalk: { type: 'flow', questions } }, exchanges: [], text, formatText,
    downloadCsv: () => undefined, openFollowUp: () => undefined, facts: () => [], edit: () => undefined, readExchanges: () => [],
    readActivity: (_open: unknown, show: (activity: unknown) => void) => { update = show; }, onSeen: (activity: unknown) => seen.push(activity),
  } as unknown as SurveyStatisticsDialogOptions);
  const stats = { responses: 1, matches: 1, ignores: 0, knownResponders: 1, latestObservedAt: 100 };
  update({ ...stats, cohortPending: true });
  update(undefined);
  expect(seen).toEqual([]);
  const [first, second] = [{ ...stats, cohort: {} }, { ...stats, latestObservedAt: 200, cohort: {} }];
  update(first);
  update(second);
  expect(seen).toEqual([first, second]);
  expect(document.querySelectorAll('#survey-stats-body > button')).toHaveLength(0);
});

it('a reply received in the same millisecond as a reviewed reply still needs attention', () => {
  const first = { responses: 1, ignores: 0, matches: 1, latestObservedAt: 100, latestObservedKeys: ['first'] };
  expect(hasUnreviewedReplies('an-owner', 'a-talk', first)).toBe(true);
  markRepliesReviewed('an-owner', 'a-talk', first);
  expect(hasUnreviewedReplies('an-owner', 'a-talk', first)).toBe(false);
  expect(hasUnreviewedReplies('a-different-owner', 'a-talk', first)).toBe(true);
  const second = { ...first, responses: 2, latestObservedKeys: ['first', 'second'] };
  expect(hasUnreviewedReplies('an-owner', 'a-talk', second)).toBe(true);
  // With the screen off nobody sees them, though the page with the results is open.
  const paused = window as unknown as { __iinpublicNativePaused?: boolean };
  paused.__iinpublicNativePaused = true;
  expect(markRepliesReviewed('an-owner', 'a-talk', second)).toBe(false);
  expect(hasUnreviewedReplies('an-owner', 'a-talk', second)).toBe(true);
  delete paused.__iinpublicNativePaused;
  expect(markRepliesReviewed('an-owner', 'a-talk', second)).toBe(true);
  expect(hasUnreviewedReplies('an-owner', 'a-talk', first)).toBe(false);
  expect(hasUnreviewedReplies('an-owner', 'a-talk', second)).toBe(false);
});

it('a survey with one or two answers shows its choices, but not how they were chosen', () => {
  const page = show({ type: 'survey', given: [[['q1', 'yes', 'Yes']]] });
  expect(shownAnswers(page).slice(0, 2)).toEqual(['No', 'Yes']);
  expect(page.textContent).toContain('Hidden until at least 3 people have answered.');
});

it('shows known respondents separately when only some reply details are available', () => {
  const page = show({ given: [[['q1', 'yes', 'Yes']]], activity: {
    knownResponders: 2, responses: 2, matches: 1, ignores: 1, unknownReceiptCount: 2,
  } });
  const overview = page.querySelector<HTMLElement>('[data-testid="talk-results-activity"]')!;
  expect(overview.textContent).toContain('Known responders: 2');
  expect(overview.textContent).toContain('Available reply details (1)');
  expect(shownAnswers(page)).toContain('Yes 1 · 100%');

  updateTalkResultsActivity(overview, { knownResponders: 3, responses: 3, matches: 1, ignores: 2 }, text, formatText);
  expect(overview.textContent).toContain('Known responders: 3');
  expect(shownAnswers(page)).toContain('Yes 1 · 100%');
});

it('Edit is in the top bar of a Talk of mine, a copied one too; not for a tag or a Talk I only answered', () => {
  const edit = jest.fn();
  show({ edit }).querySelector<HTMLElement>('.graph-page-header #talk-page-edit-btn')!.click();
  expect(edit).toHaveBeenCalledTimes(1);
  expect(show({ role: 'copied' }).querySelector('#talk-page-edit-btn')).not.toBeNull();
  expect(show({ type: 'tag' }).querySelector('#talk-page-edit-btn')).toBeNull();
  expect(show({ role: 'answered' }).querySelector('#talk-page-edit-btn')).toBeNull();
});

it('after an edit the page shows the Talk as it is now, and an edited copy is a new Talk, on the way back too', () => {
  bindGraphLinks();
  const drawn: Array<string | null> = [];
  configureGraphPages((page) => { drawn.push(page?.kind === 'results' ? page.talkId : page?.kind ?? null); }, () => undefined);
  openGraphPage({ kind: 'results', talkId: 'mine' });
  talkEdited('other');
  expect(drawn).toEqual(['mine']);
  talkEdited('mine');
  expect(drawn).toEqual(['mine', 'mine']);
  // From the copy's page on to Statistics: the edit there changes where ‹ leads.
  openGraphPage({ kind: 'statistics' });
  talkEdited('mine', 'newer');
  expect(getGraphPage()).toEqual({ kind: 'statistics' });
  goBackAlongGraph();
  expect(drawn.at(-1)).toBe('newer');
});
