import {
  buildCustomPromptTalkDraft,
  FEATURED_TALK_TEMPLATES,
  STARTER_TALK_CATALOG_VERSION,
  TALK_TEMPLATES,
} from '../../web/ui/talk-templates';
import { TalkValidator } from '../../shared/talk-engine';

describe('starter Talk catalog', () => {
  it('features six distinct real-life starters across tag, flow, survey, and route', () => {
    expect(FEATURED_TALK_TEMPLATES.map((template) => template.id)).toEqual([
      'sharedInterest',
      'activityMeetup',
      'quickPoll',
      'buySell',
      'job',
      'lostFound',
    ]);
    expect(new Set(FEATURED_TALK_TEMPLATES.map((template) => template.type))).toEqual(
      new Set(['tag', 'flow', 'survey', 'route']),
    );
    expect(TALK_TEMPLATES.every((template) => template.version === STARTER_TALK_CATALOG_VERSION)).toBe(true);
  });

  it('builds fresh, localized drafts without persistence or delivery metadata', () => {
    for (const template of FEATURED_TALK_TEMPLATES) {
      const english = template.build('en');
      const chinese = template.build('zh');
      expect(english).not.toBe(template.build('en'));
      expect(english.language).toBe('en');
      expect(chinese.language).toBe('zh');
      expect(english.questions.length).toBeGreaterThan(0);
      expect(english).not.toHaveProperty('id');
      expect(english).not.toHaveProperty('author');
      expect(english).not.toHaveProperty('timestamp');
      expect(english).not.toHaveProperty('broadcast');
      expect(english).not.toHaveProperty('recipients');
    }
  });

  it('turns custom copy into an editable flow draft without publishing it', () => {
    const draft = buildCustomPromptTalkDraft('  Need a tennis partner?  ', 'en');
    expect(draft).toEqual(expect.objectContaining({
      type: 'flow',
      title: 'Need a tennis partner?',
      language: 'en',
    }));
    expect(draft.questions[0].text).toBe('Need a tennis partner?');
    expect(draft).not.toHaveProperty('id');
  });

  it.each(['en', 'zh'] as const)('builds an editable, unpublished %s offer survey', (locale) => {
    const template = TALK_TEMPLATES.find((entry) => entry.id === 'offerFeedback')!;
    const draft = template.build(locale);
    expect(draft).toMatchObject({ type: 'survey', language: locale, isAdult: false });
    expect(draft.questions).toHaveLength(3);
    for (const question of draft.questions) {
      expect(question.isAggregatable).toBe(true);
      expect(question.answers).toHaveLength(4);
      expect(question.answers[3]).toMatchObject({ isIgnore: true, isTerminal: true });
    }
    expect(() => TalkValidator.validateTalk(draft)).not.toThrow();
    expect(draft).not.toHaveProperty('id');
    expect(draft).not.toHaveProperty('recipients');
    draft.questions[0].text = 'Edited';
    expect(template.build(locale).questions[0].text).not.toBe('Edited');
  });

  it.each(['taxi', 'roommate', 'petSitting', 'tutor', 'dating'])(
    'localizes every question and answer in the %s route without changing its branches',
    (id) => {
      const template = TALK_TEMPLATES.find((entry) => entry.id === id)!;
      const english = template.build('en');
      const chinese = template.build('zh');
      expect(chinese.language).toBe('zh');
      expect(chinese.title).not.toBe(english.title);
      expect(chinese.questions).toHaveLength(english.questions.length);
      for (let i = 0; i < english.questions.length; i++) {
        const enQuestion = english.questions[i];
        const zhQuestion = chinese.questions[i];
        // A blank question is the author's own word (dating's "I am"): nothing to translate.
        if (enQuestion.text) expect(zhQuestion.text).not.toBe(enQuestion.text);
        else expect(zhQuestion.text).toBe('');
        expect(zhQuestion.contextPath).toEqual(enQuestion.contextPath);
        expect(zhQuestion.answers).toHaveLength(enQuestion.answers.length);
        for (let j = 0; j < enQuestion.answers.length; j++) {
          const { text: enText, ...enRoute } = enQuestion.answers[j];
          const { text: zhText, ...zhRoute } = zhQuestion.answers[j];
          expect(zhText).not.toBe(enText);
          expect(zhRoute).toEqual(enRoute);
        }
      }
    },
  );

  it('keeps the Chinese dating draft adult-only with a shared reciprocal vocabulary', () => {
    const draft = TALK_TEMPLATES.find((entry) => entry.id === 'dating')!.build('zh');
    expect(draft.isAdult).toBe(true);
    expect(draft.questions[0].builtIn.kind).toBe('ageRange');
    expect(draft.questions[0].answers[0]).toMatchObject({
      nextQuestionIds: ['q_1', 'q_2', 'q_3'], parallelMatchThreshold: 1,
    });
    const genderBranches = draft.questions.filter((question: any) => question.reciprocalTagContext);
    expect(genderBranches.map((question: any) => question.answers[0].text)).toEqual(['男性', '女性', '非二元性别者']);
  });

  // Like a C++ template (owner 2026-12-14): the author's own facts have no default, so a saved
  // dating Talk holds only values the author chose.
  it.each(['en', 'zh'] as const)('leaves the author\'s own facts blank in the %s dating draft', (locale) => {
    const draft = TALK_TEMPLATES.find((entry) => entry.id === 'dating')!.build(locale);
    expect(draft.questions[0].builtIn).toEqual({ kind: 'ageRange' });
    const genderBranches = draft.questions.filter((question: any) => question.reciprocalTagContext);
    expect(genderBranches.map((question: any) => question.text)).toEqual(['', '', '']);
  });
});
