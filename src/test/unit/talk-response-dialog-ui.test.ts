/** @jest-environment jsdom */
import { resetAnswerHistoryForTests } from '../../web/ui/answer-history-storage';

import { showTalkResponseDialog } from '../../web/ui/talk-response-dialog';

function talk() {
  return {
    id: 'talk-1',
    authorId: 'sender-1',
    title: 'Meet for coffee?',
    type: 'flow',
    language: 'en',
    questions: [{
      id: 'q1',
      text: 'Would you like to meet for coffee?',
      answers: [
        { id: 'yes', text: 'Yes', isMatch: true, isTerminal: true },
        { id: 'later', text: 'Not now', isIgnore: true, isTerminal: true },
      ],
    }],
  };
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    talk: talk(),
    skipAutoAnswer: true,
    escapeHtml: (value: string) => value,
    showNotification: jest.fn(),
    completeTalk: jest.fn(),
    resolveAnswerPreferenceForTalkQuestion: jest.fn(() => null),
    saveAnswerPreference: jest.fn(() => 'context-hash'),
    ...overrides,
  } as Parameters<typeof showTalkResponseDialog>[0];
}

describe('talk response dialog answer controls', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear(); resetAnswerHistoryForTests();
  });

  it('likes a tag with a tap: the chatbot may reuse it', () => {
    const options = deps({ talk: {
      id: 'tag-1', authorId: 'sender-1', title: 'Coffee', type: 'tag', language: 'en',
      questions: [{ id: 'q1', text: 'Coffee', answers: [
        { id: 'yes', text: 'Coffee', isMatch: true, isTerminal: true },
        { id: 'no', text: 'No', isIgnore: true, isTerminal: true },
      ] }],
    } });
    showTalkResponseDialog(options);
    (document.getElementById('tag-like-btn') as HTMLButtonElement).click();
    expect(options.completeTalk).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ mode: 'auto' })], 'match');
  });

  it('answers a Talk made from a template like any other tag (owner 2026-12-14)', () => {
    // An older Talk may still carry the retired template mark: it changes nothing.
    const flagged = {
      id: 'template-tag', authorId: 'sender-1', title: 'Coffee', type: 'tag', language: 'en', starterManualAnswers: true,
      questions: [{ id: 'q1', text: 'Coffee', answers: [
        { id: 'yes', text: 'Coffee', isMatch: true, isTerminal: true },
        { id: 'no', text: 'No', isIgnore: true, isTerminal: true },
      ] }],
    };
    const options = deps({ talk: flagged });
    showTalkResponseDialog(options);
    expect(document.getElementById('starter-tag-auto-opt-in')).toBeNull();
    expect(options.resolveAnswerPreferenceForTalkQuestion).toHaveBeenCalled();
    (document.getElementById('tag-like-btn') as HTMLButtonElement).click();
    expect(options.completeTalk).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ mode: 'auto' })], 'match');
  });

  it('passes a tag with its ✕: remembered, and nothing is sent to its author', () => {
    const options = deps({ talk: {
      id: 'tag-1', authorId: 'sender-1', title: 'Coffee', type: 'tag', language: 'en',
      questions: [{ id: 'q1', text: 'Coffee', answers: [
        { id: 'yes', text: 'Coffee', isMatch: true, isTerminal: true },
        { id: 'no', text: 'No', isIgnore: true, isTerminal: true },
      ] }],
    } });
    showTalkResponseDialog(options);
    (document.getElementById('tag-pass-btn') as HTMLButtonElement).click();
    expect(options.saveAnswerPreference).toHaveBeenCalledWith(
      expect.anything(), 'tag-1', expect.anything(), 'ignore', 'ignore', expect.anything(), 'suppressed',
    );
    expect(options.completeTalk).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'mismatch', { withholdFromSender: true });
  });

  it('gives each answer one Auto | Manual button, without a header row or an Ignore button', () => {
    const options = deps({ autoAnswerMode: 'whenever' });
    showTalkResponseDialog(options);
    const modal = document.getElementById('talk-response-modal')!;
    expect(modal.querySelectorAll('[data-testid="auto-manual"]')).toHaveLength(2);
    expect(modal.querySelector('.answer-grid-header')).toBeNull();
    expect(modal.querySelector('[data-testid="receiver-ignore-btn"]')).toBeNull();
    expect(modal.querySelectorAll('input.choice-radio')).toHaveLength(4);
    expect(modal.querySelectorAll('input.choice-radio[data-mode="whenever"]')).toHaveLength(2);
    expect(modal.querySelector('input.choice-radio')?.getAttribute('aria-label')).toBe('Yes: Auto');
    expect(modal.querySelector('.answer-radio-grid')?.textContent).not.toContain('Whenever offered');
    // ✕ only closes the window.
    (modal.querySelector('[data-testid="close-response-btn"]') as HTMLButtonElement).click();
    expect(document.getElementById('talk-response-modal')).toBeNull();
    expect(options.completeTalk).not.toHaveBeenCalled();
  });

  it('marks the half chosen before when the Talk is opened again', () => {
    showTalkResponseDialog(deps({ resolveAnswerPreferenceForTalkQuestion: jest.fn(() => ({ answerId: 'yes', answerText: 'Yes', mode: 'manual' })) }));
    const chosen = Array.from(document.querySelectorAll<HTMLInputElement>('input.choice-radio:checked')).map((input) => input.value);
    expect(chosen).toEqual(['yes_manual']);
  });

  it('review: the remembered answers are marked, and another half changes the answer and how it is kept', () => {
    const options = deps({
      skipAutoAnswer: false, autoAnswerMode: 'whenever',
      resolveAnswerPreferenceForTalkQuestion: jest.fn(() => ({ answerId: 'yes', answerText: 'Yes', mode: 'auto' })),
    });
    showTalkResponseDialog(options);
    const half = (value: string) => document.querySelector(`input.review-radio[value="${value}"]`) as HTMLInputElement;
    expect(half('yes_auto').checked).toBe(true);
    half('later_manual').click();
    half('later_auto').click();
    (document.getElementById('review-submit-btn') as HTMLButtonElement).click();
    expect(options.completeTalk).toHaveBeenCalledWith(
      expect.anything(), [expect.objectContaining({ answerId: 'later', mode: 'whenever' })], 'mismatch',
    );
  });

  it('maps the visible Auto choice to the global internal scope', () => {
    const options = deps({ autoAnswerMode: 'whenever' });
    showTalkResponseDialog(options);

    (document.querySelector('input.choice-radio[data-answer-id="yes"][data-mode="whenever"]') as HTMLInputElement).click();

    expect(options.saveAnswerPreference).toHaveBeenCalledWith(
      expect.anything(), 'talk-1', expect.anything(), 'yes', 'Yes', expect.anything(), 'whenever',
    );
  });
});
