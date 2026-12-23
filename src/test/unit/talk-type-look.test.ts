/** @jest-environment jsdom */
import { talkTypeWordHtml } from '../../web/ui/talk-type-look';
import { errorWithQuestionNumbers } from '../../web/ui/editor-error-text';

describe('Talk types in words', () => {
  it('says the type, and an unknown type looks like a Flow', () => {
    expect(talkTypeWordHtml('survey', 'Survey')).toContain('is-survey');
    expect(talkTypeWordHtml('other', '<b>')).toContain('is-flow');
    expect(talkTypeWordHtml('other', '<b>')).toContain('&lt;b&gt;');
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
