import { filterIncomingTalkClusters, intakeFilterRejectReasons, talkPassesIntakeFilters } from '../../web/ui/talk-intake-filters';
import { normalizeDirtyWords } from '../../shared/talk-intake-filters';
import type { TalkIntakeFilters } from '../../shared/types';

describe('talk intake filters', () => {
  const baseFilters: TalkIntakeFilters = {
    allowedLanguages: ['en', 'zh'],
    requireGoodGrammar: false,
    blockDirtyWords: false,
    allowedTalkTypes: ['flow', 'survey', 'tag', 'route'],
  };

  it('filters by talk type and sent-after time', () => {
    const result = filterIncomingTalkClusters(
      [
        { title: 'Old tag', type: 'tag', updatedAt: '2026-04-20T10:00:00.000Z' },
        { title: 'Fresh flow', type: 'flow', updatedAt: '2026-04-28T10:00:00.000Z' },
      ],
      {
        ...baseFilters,
        allowedTalkTypes: ['flow'],
        sentAfter: '2026-04-25T00:00:00.000Z',
      },
    );

    expect(result.visible).toHaveLength(1);
    expect(result.hiddenCount).toBe(1);
    expect(result.hiddenByReason).toEqual({ intake_talk_type: 1 });
    expect(result.visible[0].title).toBe('Fresh flow');
  });

  it('summarizes each hidden reason so Settings can explain filtered incoming talks', () => {
    const result = filterIncomingTalkClusters(
      [
        { title: 'Español', type: 'flow', language: 'es' },
        { title: 'Blocked topic', type: 'flow', language: 'en', questions: [{ text: 'Avoid spoilers' }] },
        { title: 'Visible', type: 'flow', language: 'en' },
      ],
      { ...baseFilters, allowedLanguages: ['en'], customBlockedTerms: ['spoilers'] },
    );

    expect(result.visible.map((talk) => talk.title)).toEqual(['Visible']);
    expect(result.hiddenCount).toBe(2);
    expect(result.hiddenByReason).toEqual({
      intake_language: 1,
      intake_custom_blocked_terms: 1,
    });
  });

  it('filters by language and dirty words', () => {
    const englishDirty = {
      title: 'Fake bot message',
      type: 'flow',
      questionsJson: JSON.stringify([{ text: 'This is fake spam', answers: [{ text: 'ok' }] }]),
    };
    const chineseClean = {
      title: '你好',
      type: 'tag',
      language: 'zh',
      questionsJson: JSON.stringify([{ text: '你好', answers: [{ text: 'Match.' }] }]),
    };

    expect(
      talkPassesIntakeFilters(englishDirty, { ...baseFilters, blockDirtyWords: true }, undefined),
    ).toBe(false);
    expect(talkPassesIntakeFilters(chineseClean, baseFilters, undefined)).toBe(true);
  });

  const dirtyWords = ['ＦＵＣＫ', 'shit', 'cunt', 'ass', 'cock', 'free money', '恶意推销'];

  it.each([
    'f.u.c.k', 'f u c k', 'fuuck', 'sh1t', 'scammed', 'fucking', 'asses', 'botting',
    'free money now', '请勿发布恶.意.推.销', '别点钓 鱼 链 接', '已经被诈·骗了', '你说ｓｈ１ｔ吗',
  ])('rejects a blocked word or phrase in an answer: %s', (text) => {
    const talk = { title: 'Discussion', questionsJson: JSON.stringify([{ answers: [{ text }] }]) };
    expect(intakeFilterRejectReasons(talk, { ...baseFilters, blockDirtyWords: true, dirtyWords })).toEqual(['intake_dirty_words']);
  });

  it.each([
    'Scunthorpe', 'class', 'cocktail', 'chickens', 'passage', 'assistant', 'asset', 'robotics',
    'botanical garden', 'boot', 'boots', 'booting', 'booted', 'a Sh1taki label', 'scampi', 'we offer carefree money management',
    '今天的课程', '请看餐牌上的cocktail鸡尾酒', '去河边钓鱼', '垃圾分类指南', '请转发官方链接', '诚意推荐',
  ])('keeps innocent text visible: %s', (title) => {
    expect(intakeFilterRejectReasons({ title }, { ...baseFilters, blockDirtyWords: true, dirtyWords, customBlockedTerms: dirtyWords })).toEqual([]);
  });

  it('honors custom blocked phrases independently of the dirty-word switch', () => {
    const filters = { ...baseFilters, customBlockedTerms: dirtyWords };
    expect(intakeFilterRejectReasons({ title: 'sh1t' }, filters)).toEqual(['intake_custom_blocked_terms']);
    expect(intakeFilterRejectReasons({ title: '拒绝恶 意 推 销' }, filters)).toEqual(['intake_custom_blocked_terms']);
    expect(intakeFilterRejectReasons({ title: 'free', questions: [{ text: 'money' }] }, filters)).toEqual([]);
    expect(intakeFilterRejectReasons({ title: 'scam' }, filters)).toEqual([]);
  });

  // Scripts without spaces between words, or with endings hung on them, and terms that mix them with Latin letters.
  it.each([
    ['A片', '免费A片下载'], ['加QQ', '请加QQ联系我'], ['V信', '加V信聊'], ['スパム', 'これはスパムです'], ['สแปม', 'นี่คือสแปมนะ'],
    ['스팸', '이것은 스팸입니다'], ['.ru', 'visit site.ru now'], ['$$$', 'make $$$ fast'],
  ])('finds a term of mine in the middle of a sentence: %s in %s', (term, title) => {
    expect(intakeFilterRejectReasons({ title }, { ...baseFilters, customBlockedTerms: [term] })).toEqual(['intake_custom_blocked_terms']);
    expect(intakeFilterRejectReasons({ title }, { ...baseFilters, blockDirtyWords: true, dirtyWords: [term] })).toEqual(['intake_dirty_words']);
  });

  it('keeps a mixed term whole where its Latin letters meet other Latin letters', () => {
    expect(intakeFilterRejectReasons({ title: '加QQQ群' }, { ...baseFilters, customBlockedTerms: ['加QQ'] })).toEqual([]);
  });

  it('folds fullwidth dirty words before deduplication', () => {
    expect(normalizeDirtyWords(['ＦＵＣＫ', ' fuck ', '　诈骗　'])).toEqual(['fuck', '诈骗']);
  });

  it('does not reject short survey answer labels as grammar failures', () => {
    const survey = {
      title: 'Restaurant survey',
      type: 'survey',
      language: 'en',
      questions: [
        {
          text: 'Which restaurant has the best burger?',
          answers: [{ text: 'KFC' }, { text: 'others' }, { text: 'Ignore.' }],
        },
      ],
    };

    expect(talkPassesIntakeFilters(survey, { ...baseFilters, requireGoodGrammar: true }, undefined)).toBe(true);
  });

  it('does not reject a route talk whose parallel branches legitimately reuse the same short question text (docs/TODO.md §DD)', () => {
    // Mirrors the reshaped Dating template's shape: 3 Pair-tag branches all declaring the same
    // author-side word ("men") paired with different accepted counterparts — real, deliberate
    // structural repetition, not spam. Found via a real end-to-end probe: before this fix, the
    // repeated "men. men. men." subject text scored as spam and the whole talk was rejected at
    // delivery, before matching ever ran.
    const dating = {
      title: 'Dating',
      type: 'route',
      language: 'en',
      questions: [
        { text: 'Age range', answers: [] },
        { text: 'men', answers: [{ text: 'men' }] },
        { text: 'Confirm: interested in men', answers: [{ text: 'Yes' }] },
        { text: 'men', answers: [{ text: 'women' }] },
        { text: 'Confirm: interested in women', answers: [{ text: 'Yes' }] },
        { text: 'men', answers: [{ text: 'non-binary people' }] },
        { text: 'Confirm: interested in non-binary people', answers: [{ text: 'Yes' }] },
      ],
    };

    expect(talkPassesIntakeFilters(dating, { ...baseFilters, requireGoodGrammar: true }, undefined)).toBe(true);
  });

  it('still checks punctuated answers for dirty words', () => {
    const survey = {
      title: 'Restaurant survey',
      type: 'survey',
      language: 'en',
      questions: [
        {
          text: 'Which restaurant has the best burger?',
          answers: [{ text: 'KFC' }, { text: 'FAKE!' }],
        },
      ],
    };

    expect(talkPassesIntakeFilters(survey, { ...baseFilters, blockDirtyWords: true }, undefined)).toBe(false);
  });

  it('filters by min and max distance when author location is available', () => {
    const cluster = {
      title: 'Nearby',
      type: 'flow',
      authorLocation: { latitude: 37.78, longitude: -122.42 },
    };
    const me = {
      latitude: 37.7749,
      longitude: -122.4194,
      accuracy: 100,
      timestamp: new Date('2026-04-28T12:00:00.000Z'),
    };

    // The distance filter was removed: the room defines who is in range, so a Talk is never
    // hidden for being near or far.
    expect(talkPassesIntakeFilters(cluster, baseFilters, me)).toBe(true);
    expect(talkPassesIntakeFilters({ ...cluster, authorLocation: { latitude: 51.5, longitude: -0.12 } }, baseFilters, me)).toBe(true);
  });
});
