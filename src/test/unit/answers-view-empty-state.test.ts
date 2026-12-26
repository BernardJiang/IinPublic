/**
 * @jest-environment jsdom
 */
import { displayAnswersList } from '../../web/ui/answers-view';
import { uiText } from '../../web/ui/ui-translations';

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

  it('says that nothing is answered yet, not that the filters hide it', () => {
    expect(render()).toContain(uiText('en', 'meNoAnswers'));
  });
});
