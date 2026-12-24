/** @jest-environment jsdom */
import { noteTalkOpened, pairHalvesHtml, talkDirectionHtml, talkTypeIconHtml, talkTypeRowWordHtml, talkTypeWordHtml, TYPE_WORD_UNTIL_OPENED } from '../../web/ui/talk-type-look';
import { errorWithQuestionNumbers } from '../../web/ui/editor-error-text';

describe('Talk types in words', () => {
  it('says the type, and an unknown type looks like a Flow', () => {
    expect(talkTypeWordHtml('survey', 'Survey')).toContain('is-survey');
    expect(talkTypeWordHtml('other', '<b>')).toContain('is-flow');
    expect(talkTypeWordHtml('other', '<b>')).toContain('&lt;b&gt;');
  });

  it('the word leaves the rows once three different Talks of the type were opened; screen readers keep it', () => {
    for (let i = 1; i < TYPE_WORD_UNTIL_OPENED; i++) { noteTalkOpened('survey', `s${i}`); noteTalkOpened('survey', `s${i}`); }
    expect(talkTypeRowWordHtml('survey', 'Survey')).toContain('data-testid="talk-type-word"');
    noteTalkOpened('survey', 'last');
    const learned = talkTypeRowWordHtml('survey', 'Survey');
    expect(learned).toContain('visually-hidden');
    expect(learned).toContain('Survey');
    expect(talkTypeRowWordHtml('route', 'Route')).toContain('data-testid="talk-type-word"');
  });

  it('each type has its own icon, each direction its own arrow with a name', () => {
    const icons = ['flow', 'survey', 'route'].map((type) => talkTypeIconHtml(type, type).replace(/data-type="\w+"|title="\w+"/g, ''));
    expect(new Set(icons).size).toBe(3);
    expect(talkDirectionHtml('in', 'In')).toContain('data-direction="in"');
    expect(talkDirectionHtml('out', '<Out>')).toContain('&lt;Out&gt;');
  });

  it('a Pair tag: the question on the left half, the answer on the right one', () => {
    document.body.innerHTML = pairHalvesHtml({ counterpartTag: 'buy <x>?', authorTag: 'sell' });
    expect([...document.querySelectorAll('.pair-half')].map((half) => half.textContent)).toEqual(['buy <x>?', 'sell']);
    expect(document.querySelector('.is-long')).toBeNull();
    expect(pairHalvesHtml({ counterpartTag: 'teach guitar', authorTag: 'learn' })).toContain('is-long');
  });
});

describe('editor errors name questions as the screen does', () => {
  it('Flow: by position', () => {
    document.body.innerHTML = '<div class="question-item" data-question-index="1"></div>';
    expect(errorWithQuestionNumbers('Flow question "q_1": the first answer must be a match.', 'Question'))
      .toBe('Flow Question 2: the first answer must be a match.');
  });

  it('Route: by the number on its box; an id that is not on screen stays', () => {
    document.body.innerHTML = '<div class="route-node" data-qid="q_5" data-label="1.2"></div>';
    expect(errorWithQuestionNumbers('Pair tag question "q_5" needs an answer.', 'Question')).toBe('Pair tag Question 1.2 needs an answer.');
    expect(errorWithQuestionNumbers('question "q_9" is empty', 'Question')).toBe('question "q_9" is empty');
    expect(errorWithQuestionNumbers('answer "q_5_a1" is empty', 'Question')).toBe('answer "q_5_a1" is empty');
  });
});
