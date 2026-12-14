/**
 * @jest-environment jsdom
 */
import * as graphAnswerHistory from '../../web/ui/graph-answer-history';
import { displayAnswersList } from '../../web/ui/answers-view';
import { uiText } from '../../web/ui/ui-translations';

// test:all 2026-12-14 (stage1/00-ui-navigation-settings): a new user's Me tab showed either the
// "nothing answered yet" text or a filter panel saying "no choices match", depending on whether the
// recent-answer index had loaded. Both cases mean nothing answered, and must read the same.
describe('Me answers empty state', () => {
  const render = () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({}),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Tag',
      formatLanguage: () => 'English',
    });
    return document.getElementById('answers-content')!.textContent ?? '';
  };

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['before the index loads', null],
    ['after the index loads empty', []],
  ])('shows the empty-state text %s', (_label, records) => {
    jest.spyOn(graphAnswerHistory, 'graphRecentAnswerRecords').mockReturnValue(records);
    expect(render()).toContain(uiText('en', 'meNoAnswers'));
  });
});
