/**
 * @jest-environment jsdom
 */
import { resetAnswerHistoryForTests } from '../../web/ui/answer-history-storage';

import { answerTalkMatchesQuery, applyMeAnswerFilter, buildAnswerItemModels, displayAnswersList, getAnswerDisplayText } from '../../web/ui/answers-view';
import { longPress } from './helpers/long-press';
import { bindGraphLinks, clearContactsFocus, clearMeFocus, getContactsFocus, getMeFocus, invalidateTagPopularity, openMeFocus, tagFaceHtml } from '../../web/ui/graph-focus';
import { configureTagGraphView } from '../../web/ui/tag-graph-view';
import {
  appendAutoUse,
  createEmptyExactChatbotMemoryState,
  saveTemporaryAnswer,
} from '../../shared/exact-chatbot-memory';
import { uiText } from '../../web/ui/ui-translations';
import { tagRowDetailsHtml } from '../../web/ui/tag-row-details';

describe('answers view models', () => {
  it('renders tags as checked or unchecked choices', () => {
    const talk = {
      type: 'tag',
      title: 'Tennis',
      questions: [
        {
          id: 'q_0',
          text: 'Tennis',
          answers: [
            { id: 'a_match', text: 'Match.', isMatch: true },
            { id: 'a_ignore', text: 'Ignore.', isIgnore: true },
          ],
        },
      ],
    };

    const variants = buildAnswerItemModels(
      talk,
      [{ questionId: 'q_0', answerId: 'a_match', answerText: 'Match.' }],
      'talk-1',
      'Tennis',
      'match',
      1000,
      ['sender-1'],
      undefined,
    );

    expect(variants).toHaveLength(1);
    expect(variants[0].choice).toBe('Checked');
    expect(variants[0].contextKey).toBe('');
  });

  it('preserves question answer text and context metadata', () => {
    const talk = {
      type: 'route',
      title: 'Route talk',
      questions: [
        {
          id: 'q_0',
          text: 'Need coffee?',
          answers: [{ id: 'a_0_1', text: 'Yes, please' }],
        },
        {
          id: 'q_1',
          text: 'Choose a cafe',
          contextHashId: 'cafefeed',
          contextPath: [{ questionId: 'q_0', answerId: 'a_0_1' }],
          answers: [{ id: 'a_1_0', text: 'Blue Bottle' }],
        },
      ],
    };

    const variants = buildAnswerItemModels(
      talk,
      [{ questionId: 'q_1', answerId: 'a_1_0', answerText: 'Blue Bottle' }],
      'talk-1',
      'Route talk',
      'match',
      1000,
      [],
      undefined,
    );

    expect(variants[0].choice).toBe('Blue Bottle');
    expect(variants[0].contextKey).toBe('Need coffee?→Yes, please');
    expect(variants[0].contextLabel).toBe('Need coffee?→Yes, please');
  });

  it('merges route branches with the same prompt into one row, keeping each context distinct as its own sub-line', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    const baseRecord = {
      id: 'route-history',
      talkId: 'route-talk',
      title: 'Branching cafe talk',
      type: 'route',
      language: 'en',
      outcome: 'match' as const,
      answeredAt: '2026-06-11T00:00:00.000Z',
      senderIds: ['u1'],
      items: [
        {
          questionId: 'q_level',
          answerId: 'a_beginner',
          prompt: 'Skill level?',
          choice: 'Beginner',
          kind: 'question' as const,
          contextPath: [],
          contextHash: 'hash_tennis',
          contextLabel: 'Tennis?→Yes',
        },
        {
          questionId: 'q_level',
          answerId: 'a_pro',
          prompt: 'Skill level?',
          choice: 'Professional',
          kind: 'question' as const,
          contextPath: [],
          contextHash: 'hash_badminton',
          contextLabel: 'Badminton?→Yes',
        },
      ],
    };

    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({ history: baseRecord }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Route',
      formatLanguage: () => 'English',
    });

    // One merged row for the shared questionId, not two separate top-level rows.
    expect(document.querySelectorAll('.answer-question-item').length).toBe(1);
    const row = document.querySelector<HTMLElement>('.answer-question-item')!;
    expect(row.dataset.contextCount).toBe('2');
    expect(row.querySelectorAll('.answer-context-jump').length).toBe(2);

    const content = document.getElementById('answers-content')?.textContent || '';
    expect(content).toContain('Tennis? -> Yes');
    expect(content).toContain('Badminton? -> Yes');
    expect(row.querySelector('.answer-recent-context')?.textContent).toContain('Branching cafe talk');
    expect(document.querySelector('.answer-copy-talk-jump')).toBeNull();
  });

  it('does not invent an answer time for an old record', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({ old: {
        id: 'old', talkId: 'old-talk', title: 'Old Talk', type: 'flow', language: 'en',
        outcome: 'match', answeredAt: '', senderIds: [],
        items: [{ questionId: 'q', answerId: 'a', prompt: 'Question?', choice: 'Yes', kind: 'question', contextPath: [] }],
      } }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(), showItemDetailsPopup: jest.fn(), getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key), formatDate: () => 'date', formatType: () => 'Flow', formatLanguage: () => 'English',
    });
    const row = document.querySelector<HTMLElement>('.answer-question-item')!;
    expect(row.dataset.answeredAt).toBe('0');
    expect(row.querySelector('.answer-recent-context')?.textContent).toContain('Old Talk · Answer time unknown');
  });

  it('shows current answers separately by Talk, newest first, without duplicate Talk rows', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    const record = (talkId: string, answeredAt: string, choice: string) => ({
      id: `${talkId}-${answeredAt}`, talkId, title: talkId, type: 'flow', language: 'en',
      outcome: 'match' as const, answeredAt, senderIds: [],
      items: [{ questionId: 'q', answerId: choice, prompt: 'Question?', choice, kind: 'question' as const, contextPath: [] }],
    });
    displayAnswersList({
      getMyTalks: () => ({}), getFlatAnswerHistory: () => ({
        old: record('Talk A', '2026-01-01T00:00:00Z', 'Old'),
        current: record('Talk A', '2026-03-01T00:00:00Z', 'Current'),
        second: record('Talk B', '2026-02-01T00:00:00Z', 'Other'),
      }),
      escapeHtml: (value) => value, showTalkDetail: jest.fn(), showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(), text: (key) => uiText('en', key),
      formatDate: () => 'date', formatType: () => 'Flow', formatLanguage: () => 'English',
    });
    const rows = Array.from(document.querySelectorAll('[data-testid="recent-answer-talk"]'));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Talk A');
    expect(rows[0]?.textContent).toContain('Current');
    expect(rows[0]?.textContent).not.toContain('Old');
    expect(rows[1]?.textContent).toContain('Talk B');
  });

  it('limits recent answers to 50 and leaves invalid times after known times', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    const records = Array.from({ length: 52 }, (_, i) => ({
      id: `t${i}`, talkId: `t${i}`, title: `Talk ${i}`, type: 'flow', language: 'en',
      outcome: 'match' as const, answeredAt: i === 51 ? 'invalid' : new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), senderIds: [],
      items: [{ questionId: 'q', answerId: 'a', prompt: 'Question?', choice: 'Yes', kind: 'question' as const, contextPath: [] }],
    }));
    displayAnswersList({
      getMyTalks: () => ({}), getFlatAnswerHistory: () => Object.fromEntries(records.map((record) => [record.id, record])),
      escapeHtml: (value) => value, showTalkDetail: jest.fn(), showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(), text: (key) => uiText('en', key),
      formatDate: () => 'date', formatType: () => 'Flow', formatLanguage: () => 'English',
    });
    const rows = Array.from(document.querySelectorAll('[data-testid="recent-answer-talk"]'));
    expect(rows).toHaveLength(50);
    expect(rows[0]?.textContent).toContain('Talk 50');
    expect(rows.some((row) => row.textContent?.includes('Talk 51'))).toBe(false);
    expect(document.querySelector('[data-testid="recent-answers-by-talk"]')?.textContent).toContain('Up to 50');
  });

  const contextLines = (records: Array<{ talkId: string; day: string; choice: string; contextLabel: string; contextHash?: string }>): string[] => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => Object.fromEntries(records.map((record) => [record.talkId, {
        id: record.talkId,
        talkId: record.talkId,
        title: record.talkId,
        type: 'flow',
        language: 'en',
        outcome: 'match' as const,
        answeredAt: `2026-06-${record.day}T00:00:00.000Z`,
        senderIds: ['u1'],
        items: [{
          questionId: 'q_1',
          answerId: 'a_1_0',
          prompt: 'How often do you play?',
          choice: record.choice,
          kind: 'question' as const,
          contextPath: [],
          contextLabel: record.contextLabel,
          ...(record.contextHash ? { contextHash: record.contextHash } : {}),
        }],
      }])),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Flow',
      formatLanguage: () => 'English',
    });
    return Array.from(document.querySelectorAll('.answer-context-jump'))
      .map((line) => (line.textContent || '').replace(/\s+/g, ' ').trim());
  };

  // The stored hash covers positional ids only, so step 2 of any two flows shares it.
  it('keeps two Talks apart when their step ids hash the same', () => {
    expect(contextLines([
      { talkId: 'sport', day: '01', choice: 'Weekly', contextLabel: 'Do you play sport?→Tennis', contextHash: 'd61994b8' },
      { talkId: 'music', day: '02', choice: 'Daily', contextLabel: 'Do you play music?→Piano', contextHash: 'd61994b8' },
    ])).toEqual([
      '→ Daily (Do you play music? -> Piano)',
      '→ Weekly (Do you play sport? -> Tennis)',
    ]);
  });

  it('shows a context-free answer beside an answer that has a context', () => {
    expect(contextLines([
      { talkId: 'sport', day: '01', choice: 'Weekly', contextLabel: 'Do you play sport?→Tennis' },
      { talkId: 'first', day: '02', choice: 'Daily', contextLabel: '' },
    ])).toEqual(['→ Daily', '→ Weekly (Do you play sport? -> Tennis)']);
  });

  it('renders stored contextLabel even when source talk is unavailable', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({
        persisted: {
          id: 'persisted',
          talkId: 'missing-talk',
          title: 'Withdrawn flow',
          type: 'flow',
          language: 'en',
          outcome: 'mismatch',
          answeredAt: '2026-06-11T00:00:00.000Z',
          senderIds: [],
          items: [
            {
              questionId: 'q2',
              answerId: 'a2',
              prompt: 'Second question?',
              choice: 'Answer B',
              kind: 'question',
              contextPath: [],
              contextHash: 'deadbeef',
              contextLabel: 'First question?→Answer A',
            },
          ],
        },
      }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Flow',
      formatLanguage: () => 'English',
    });

    const content = document.getElementById('answers-content')?.textContent || '';
    expect(content).toContain('First question? -> Answer A');
  });

  it('derives flow context labels from earlier answered rows when backfill data is missing', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({
        flow: {
          id: 'flow',
          talkId: 'flow-talk',
          title: 'Three-step flow',
          type: 'flow',
          language: 'en',
          outcome: 'match',
          answeredAt: '2026-06-11T00:00:00.000Z',
          senderIds: [],
          items: [
            {
              questionId: 'q1',
              answerId: 'a1',
              prompt: 'Q1?',
              choice: 'A1',
              kind: 'question',
              contextPath: [],
              contextHash: '',
            },
            {
              questionId: 'q2',
              answerId: 'a2',
              prompt: 'Q2?',
              choice: 'A2',
              kind: 'question',
              contextPath: [],
              contextHash: 'hash_q2',
            },
            {
              questionId: 'q3',
              answerId: 'a3',
              prompt: 'Q3?',
              choice: 'A3',
              kind: 'question',
              contextPath: [],
              contextHash: 'hash_q3',
            },
          ],
        },
      }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Flow',
      formatLanguage: () => 'English',
    });

    // q1 is universal (no context) — plain "Q1? -> A1" on the row itself.
    // q3's context breadcrumb (Q1->A1 · Q2->A2) lives in its detail popup content.
    const content = document.getElementById('answers-content')?.textContent || '';
    expect(content).toContain('Q1?');
    expect(content).toContain('A1');
    expect(content).toContain('Q1? -> A1 · Q2? -> A2');
  });

  it('falls back to the talk answer text when a stored answer says ignore', () => {
    const talk = {
      type: 'flow',
      questions: [
        {
          id: 'q_0',
          text: 'Coffee?',
          answers: [{ id: 'a_0_1', text: 'No thanks' }],
        },
      ],
    };

    expect(
      getAnswerDisplayText(talk, { questionId: 'q_0', answerId: 'a_0_1', answerText: 'ignore' }),
    ).toBe('No thanks');
  });

  it('surfaces exact chatbot memory auto-use metrics for answer history', () => {
    const talk = {
      type: 'flow',
      questions: [
        {
          id: 'q_0',
          text: 'Favorite fruit?',
          answers: [{ id: 'a_apple', text: 'Apple' }],
        },
      ],
    };
    const state = createEmptyExactChatbotMemoryState();
    const saved = saveTemporaryAnswer(state, 'local', 'Favorite fruit?', 'Apple', 1000);
    appendAutoUse(state, 'local', saved.questionId, saved.eventId, 2000);

    const variants = buildAnswerItemModels(
      talk,
      [{ questionId: 'q_0', answerId: 'a_apple', answerText: 'Apple', mode: 'auto' }],
      'talk-1',
      'Fruit talk',
      'match',
      1000,
      [],
      undefined,
      state,
    );

    expect(variants[0].chatbotGenerated).toBe(true);
    expect(variants[0].autoUseCount).toBe(1);
    expect(variants[0].latestAutoUseAt).toBe(2000);
  });

  it('does not display auto-use metrics from another language', () => {
    const talk = {
      type: 'flow',
      language: 'zh',
      questions: [{ id: 'q_0', text: 'Tea?', answers: [{ id: 'a_yes', text: 'Yes' }] }],
    };
    const state = createEmptyExactChatbotMemoryState();
    const saved = saveTemporaryAnswer(state, 'local', 'Tea?', 'Yes', 1000, { language: 'en' });
    appendAutoUse(state, 'local', saved.questionId, saved.eventId, 2000);

    const variants = buildAnswerItemModels(
      talk,
      [{ questionId: 'q_0', answerId: 'a_yes', answerText: 'Yes', mode: 'auto' }],
      'talk-1',
      'Tea talk',
      'match',
      1000,
      [],
      undefined,
      state,
    );

    expect(variants[0].autoUseCount).toBe(0);
  });

  it('folds the same question text asked via different talks/languages into one row', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    // docs/TODO.md §LL.2 follow-up: grouping is text-based now (not questionContentId) — both
    // records share the prompt "Tea?", so they merge regardless of their (here, coincidentally
    // matching) cidId/questionId.
    const baseRecord = {
      title: 'Tea',
      type: 'flow',
      outcome: 'match' as const,
      answeredAt: '2026-05-25T00:00:00.000Z',
      senderIds: [],
      items: [{
        questionId: 'q_0',
        questionContentId: 'cid_tea_yesno',
        answerId: 'a_yes',
        prompt: 'Tea?',
        choice: 'Yes',
        kind: 'question' as const,
        contextPath: [],
      }],
    };
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({
        en: { ...baseRecord, id: 'en', talkId: 'talk_en', language: 'en' },
        zh: { ...baseRecord, id: 'zh', talkId: 'talk_zh', language: 'zh' },
      }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Flow',
      formatLanguage: (code) => (code === 'zh' ? 'Chinese' : 'English'),
    });

    // Same prompt text from two different talks merges into one row...
    expect(document.querySelectorAll('.answer-question-item').length).toBe(1);
    // ...and both contributing talks are still tracked on the merged row (aggregate
    // data-talk-ids), even though this is a context-free question — only the most recent
    // instance's answer is shown, no per-language sub-lines.
    const row = document.querySelector<HTMLElement>('.answer-question-item')!;
    expect(row.dataset.talkIds?.split(' ').sort()).toEqual(['talk_en', 'talk_zh']);
  });

  it('does NOT merge two different questions that coincidentally share the same talk-local questionId but have no matching content id', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    // Regression test for the real bug this fix addresses: two unrelated talks' first
    // questions both get the positional id 'q_0' from the editor's own convention. Without
    // a real questionContentId to merge on, they must NOT be folded together.
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({
        tom: {
          id: 'tom', talkId: 'talk_tom', title: 'Tom Out Talk', type: 'flow', language: 'en',
          outcome: 'mismatch' as const, answeredAt: '2026-05-25T00:00:00.000Z', senderIds: [],
          items: [{
            questionId: 'q_0', answerId: 'a_no', prompt: 'Do you want to join Tom?',
            choice: 'No thanks.', kind: 'question' as const, contextPath: [],
          }],
        },
        jerry: {
          id: 'jerry', talkId: 'talk_jerry', title: 'Jerry Out Talk', type: 'flow', language: 'en',
          outcome: 'match' as const, answeredAt: '2026-05-25T00:01:00.000Z', senderIds: [],
          items: [{
            questionId: 'q_0', answerId: 'a_yes', prompt: 'Do you want to join Jerry?',
            choice: "Yes, let's do it.", kind: 'question' as const, contextPath: [],
          }],
        },
      }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Flow',
      formatLanguage: () => 'English',
    });

    expect(document.querySelectorAll('.answer-question-item').length).toBe(2);
    const content = document.getElementById('answers-content')?.textContent || '';
    expect(content).toContain('Do you want to join Tom?');
    expect(content).toContain('Do you want to join Jerry?');
  });

  it('hides support-channel messages while retaining answered TechSupport talks', () => {
    document.body.innerHTML = '<div id="answers-content"></div>';
    const record = {
      type: 'flow',
      language: 'en',
      outcome: 'match' as const,
      answeredAt: '2026-05-25T00:00:00.000Z',
      senderIds: ['iinpublic-root-techsupport'],
      items: [{
        questionId: 'q_0',
        answerId: 'a_yes',
        prompt: 'Need assistance?',
        choice: 'Yes',
        kind: 'question' as const,
        contextPath: [],
      }],
    };
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({
        support: {
          ...record,
          id: 'support',
          talkId: 'support_message',
          title: 'Welcome to IinPublic',
          supportMessage: true,
          supportChannel: true,
        },
        answered: {
          ...record,
          id: 'answered',
          talkId: 'answered_talk',
          title: 'TechSupport check-in',
        },
      }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Flow',
      formatLanguage: () => 'English',
    });

    const content = document.getElementById('answers-content')?.textContent || '';
    expect(content).not.toContain('Welcome to IinPublic');
    expect(content).toContain('Need assistance?');
    // docs/TODO.md §LL.2 follow-up: talk titles are no longer shown on this page at all — the
    // answered TechSupport talk is still retained (not filtered out like the support message
    // record), verified via its talk id reaching the rendered row's jump target instead.
    expect(document.querySelector<HTMLElement>('.answer-context-jump')?.dataset.talkId).toBe('answered_talk');
  });

  it('shows a pointer only where a tap does something (phone-path/10, 2026-12-17)', () => {
    // An answer line has no action of its own: only the row opens Contacts, and only when someone
    // exchanged the question with me. A pointer on a dead line made the hung-hub sweep tap it.
    document.body.innerHTML = '<div id="answers-content"></div>';
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({
        history: {
          id: 'starter-history', talkId: 'starter-talk', title: 'Bike', type: 'flow', language: 'en',
          outcome: 'match' as const, answeredAt: '2026-12-16T00:00:00.000Z', senderIds: [],
          items: [{ questionId: 'q_price', answerId: 'a_range', prompt: 'Price?', choice: '80 – 150', kind: 'question' as const, contextPath: [], contextHash: 'h', contextLabel: 'Sell→Buy' }],
        },
      }),
      escapeHtml: (value) => value,
      showTalkDetail: jest.fn(),
      showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(),
      text: (key) => uiText('en', key),
      formatDate: () => 'date',
      formatType: () => 'Flow',
      formatLanguage: () => 'English',
    });
    const lines = Array.from(document.querySelectorAll<HTMLElement>('.answer-context-jump'));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.style.cursor).toBe('');
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item'));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.style.cursor).toBe(Number(row.dataset.peopleCount || 0) > 0 ? 'pointer' : '');
  });

  it('matches answer history search queries against normalized rendered text', () => {
    const model = { searchText: 'coffee survey choose a cafe blue bottle auto' };

    expect(answerTalkMatchesQuery(model, 'blue bottle')).toBe(true);
    expect(answerTalkMatchesQuery(model, '  CAFE ')).toBe(true);
    expect(answerTalkMatchesQuery(model, 'tennis')).toBe(false);
  });

  describe('TODO §R3: progressive render for long answer lists', () => {
    function buildFlatHistory(count: number): Record<string, unknown> {
      const history: Record<string, unknown> = {};
      for (let i = 0; i < count; i += 1) {
        const id = `answer-${String(i).padStart(3, '0')}`;
        history[id] = {
          id,
          talkId: `talk-${id}`,
          title: `Answer Talk ${i}`,
          type: 'flow',
          language: 'en',
          outcome: 'match',
          answeredAt: new Date(2026, 0, 1, 0, 0, i).toISOString(),
          senderIds: [],
          items: [{
            questionId: `q-${id}`,
            answerId: `a-${id}`,
            prompt: `Question ${i}?`,
            choice: `Answer ${i}`,
            kind: 'question' as const,
            contextPath: [],
            contextHash: '',
          }],
        };
      }
      return history;
    }

    function baseDeps(count: number, overrides: Record<string, unknown> = {}) {
      return {
        getMyTalks: () => ({}),
        getFlatAnswerHistory: () => buildFlatHistory(count),
        escapeHtml: (value: string) => value,
        showTalkDetail: jest.fn(),
        showItemDetailsPopup: jest.fn(),
        getTalkContentKey: jest.fn(),
        text: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
        formatDate: () => 'date',
        formatType: () => 'Flow',
        formatLanguage: () => 'English',
        ...overrides,
      };
    }

    beforeEach(() => {
      document.body.innerHTML = '<div id="answers-content"></div>';
      localStorage.clear(); resetAnswerHistoryForTests();
    });

    it('pins an older question above the newest-first answer order and toggles it off', () => {
      const deps = baseDeps(3, {
        // Production calls the filter/sort pass after every chunk; it must preserve
        // the pinned tier while applying the selected answer ordering beneath it.
        onRowsRendered: () => applyMeAnswerFilter((key) => uiText('en', key)),
      });
      document.body.insertAdjacentHTML('beforeend', '<button id="me-pin-btn" disabled></button>');
      const pin = document.getElementById('me-pin-btn') as HTMLButtonElement;
      displayAnswersList(deps as any);
      expect(document.querySelector('[data-question-id="q-answer-000"] button')).toBeNull();

      // No button on the row: a long-press selects it and the AppBar's 📌 Pin acts on it.
      jest.useFakeTimers();
      try {
        longPress(document.querySelector('[data-question-id="q-answer-000"] .qa-question')!);
      } finally {
        jest.useRealTimers();
      }
      expect(pin.disabled).toBe(false);
      pin.click();
      let ids = Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item')).map((row) => row.dataset.questionId);
      expect(ids).toEqual(['q-answer-000', 'q-answer-002', 'q-answer-001']);
      expect(document.querySelector('[data-question-id="q-answer-000"] [data-testid="answer-pin-badge"]')).not.toBeNull();

      pin.click();
      ids = Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item')).map((row) => row.dataset.questionId);
      expect(ids).toEqual(['q-answer-002', 'q-answer-001', 'q-answer-000']);
    });

    it('renders the first chunk immediately; the remainder fills in without dropping or duplicating', async () => {
      displayAnswersList(baseDeps(40) as any);

      const immediate = document.querySelectorAll('.answer-talk-item').length;
      expect(immediate).toBeGreaterThan(0);
      expect(immediate).toBeLessThanOrEqual(25);

      await new Promise((resolve) => setTimeout(resolve, 300));

      const ids = Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item'))
        .map((row) => row.dataset.questionId);
      expect(ids).toHaveLength(40);
      expect(new Set(ids).size).toBe(40);
    });

    it('does not duplicate rows across several rapid successive re-renders', async () => {
      for (let i = 0; i < 5; i += 1) displayAnswersList(baseDeps(40) as any);

      await new Promise((resolve) => setTimeout(resolve, 300));

      const ids = Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item'))
        .map((row) => row.dataset.questionId);
      expect(ids).toHaveLength(40);
      expect(new Set(ids).size).toBe(40);
    });

    it('fires onRowsRendered after the first chunk and again after the deferred remainder', async () => {
      const onRowsRendered = jest.fn();
      displayAnswersList(baseDeps(40, { onRowsRendered }) as any);

      expect(onRowsRendered).toHaveBeenCalledTimes(1);

      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(onRowsRendered).toHaveBeenCalledTimes(2);
    });

    it('a deferred-remainder row is fully interactive: 💬 Talk on it opens the current deps\' showTalkDetail', async () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="me-talk-btn" disabled></button>');
      const showTalkDetail = jest.fn();
      displayAnswersList(baseDeps(40, { showTalkDetail }) as any);
      await new Promise((resolve) => setTimeout(resolve, 300));

      // A second render (fresh deps object, matching how ui-manager.ts rebuilds deps
      // every call) — the delegated listener must read this new one, not the first.
      const showTalkDetail2 = jest.fn();
      displayAnswersList(baseDeps(40, { showTalkDetail: showTalkDetail2 }) as any);
      await new Promise((resolve) => setTimeout(resolve, 300));

      const remainderRow = document.querySelector<HTMLElement>('.answer-talk-item[data-question-id="q-answer-039"]');
      expect(remainderRow).toBeTruthy();

      // A tap on a row nobody exchanged leads nowhere; the Talk opens from the AppBar's 💬.
      remainderRow!.querySelector<HTMLElement>('.answer-context-jump')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(showTalkDetail2).not.toHaveBeenCalled();
      jest.useFakeTimers();
      try {
        longPress(remainderRow!.querySelector('.qa-question')!);
      } finally {
        jest.useRealTimers();
      }
      document.getElementById('me-talk-btn')!.click();
      expect(showTalkDetail2).toHaveBeenCalledWith('talk-answer-039', 'q-answer-039');
      expect(showTalkDetail).not.toHaveBeenCalled();
    });

    it('💬 Talk opens a self-answered own Talk as my answer, even on the draw that lists no senders', () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="me-talk-btn" disabled></button>');
      const showTalkDetail = jest.fn();
      const openTalkResponses = jest.fn();
      const deps = baseDeps(1, { showTalkDetail, openTalkResponses }) as any;
      const talkId = 'talk-answer-000';
      deps.getMyTalks = () => ({ [talkId]: { role: 'created', title: 'Mine', fullTalk: { id: talkId } } });
      displayAnswersList(deps);
      const row = document.querySelector<HTMLElement>(`.answer-talk-item[data-talk-id="${talkId}"]`)!;
      expect(row.dataset.hasSenders).toBe('0');
      jest.useFakeTimers();
      try {
        longPress(row.querySelector('.qa-question')!);
      } finally {
        jest.useRealTimers();
      }
      document.getElementById('me-talk-btn')!.click();
      expect(showTalkDetail).toHaveBeenCalledWith(talkId, expect.anything());
      expect(openTalkResponses).not.toHaveBeenCalled();
    });

    it('puts no Preferences button inside the Me view (it is an AppBar icon)', () => {
      displayAnswersList({
        getMyTalks: () => ({}),
        getFlatAnswerHistory: () => ({}),
        escapeHtml: (value: string) => value,
        showTalkDetail: jest.fn(),
        showItemDetailsPopup: jest.fn(),
        getTalkContentKey: jest.fn(),
        text: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
        formatDate: () => 'date',
        formatType: () => 'Flow',
        formatLanguage: () => 'English',
      } as any);

      expect(document.querySelector('#answers-content #view-preferences-btn')).toBeNull();
      expect(document.querySelector('#answers-content .btn')).toBeNull();
    });
  });

  describe('spec §13.7.1: pinned identity header + sectioning', () => {
    beforeEach(() => {
      document.body.innerHTML = '<div id="answers-content"></div>';
    });

    function baseDeps(overrides: Record<string, unknown> = {}) {
      return {
        getMyTalks: () => ({}),
        getFlatAnswerHistory: () => ({}),
        escapeHtml: (value: string) => value,
        showTalkDetail: jest.fn(),
        showItemDetailsPopup: jest.fn(),
        getTalkContentKey: jest.fn(),
        text: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
        formatDate: () => 'date',
        formatType: () => 'Flow',
        formatLanguage: () => 'English',
        ...overrides,
      };
    }

    it('renders the pinned identity header (StageName) above the answer list', () => {
      displayAnswersList(
        baseDeps({
          getCurrentIdentity: () => ({ stageName: 'Robin' }),
          getFlatAnswerHistory: () => ({
            a: {
              id: 'a', talkId: 'talk-a', title: 'Hobby', type: 'tag', language: 'en', outcome: 'match',
              answeredAt: new Date().toISOString(), senderIds: [],
              items: [{ questionId: 'q0', answerId: 'a0', prompt: 'Tennis', choice: 'Checked', kind: 'tag', contextPath: [], contextHash: '' }],
            },
          }),
        }) as any,
      );

      const header = document.querySelector('[data-testid="me-identity-header"]');
      expect(header).toBeTruthy();
      expect(document.querySelector('[data-testid="me-identity-stage-name"]')?.textContent).toBe('Robin');
    });

    it('omits the identity header when no identity is supplied (deps.getCurrentIdentity absent)', () => {
      displayAnswersList(
        baseDeps({
          getFlatAnswerHistory: () => ({
            a: {
              id: 'a', talkId: 'talk-a', title: 'Hobby', type: 'tag', language: 'en', outcome: 'match',
              answeredAt: new Date().toISOString(), senderIds: [],
              items: [{ questionId: 'q0', answerId: 'a0', prompt: 'Tennis', choice: 'Checked', kind: 'tag', contextPath: [], contextHash: '' }],
            },
          }),
        }) as any,
      );

      expect(document.querySelector('[data-testid="me-identity-header"]')).toBeNull();
    });

    it('lists every distinct question once in a flat list, with no per-talk sections', () => {
      displayAnswersList(
        baseDeps({
          getFlatAnswerHistory: () => ({
            tag1: {
              id: 'tag1', talkId: 'talk-tag', title: 'Hobby Tag', type: 'tag', language: 'en', outcome: 'match',
              answeredAt: new Date(2026, 0, 1).toISOString(), senderIds: [],
              items: [{ questionId: 'q0', answerId: 'a0', prompt: 'Tennis', choice: 'Checked', kind: 'tag', contextPath: [], contextHash: '' }],
            },
            flow1: {
              id: 'flow1', talkId: 'talk-notebook', title: 'Sell Used Notebook', type: 'flow', language: 'en', outcome: 'match',
              answeredAt: new Date(2026, 0, 2).toISOString(), senderIds: [],
              items: [
                { questionId: 'qf0', answerId: 'af0', prompt: 'Are you selling?', choice: 'Yes', kind: 'question', contextPath: [], contextHash: '' },
                { questionId: 'qf1', answerId: 'af1', prompt: 'What model?', choice: 'ModelX', kind: 'question', contextPath: [], contextHash: '' },
              ],
            },
          }),
        }) as any,
      );

      // docs/TODO.md §LL.2 follow-up: no more "General"/talk-titled sections — one flat list.
      expect(document.querySelectorAll('.answer-section').length).toBe(0);
      expect(document.querySelectorAll('.answer-question-item').length).toBe(3);

      const content = document.getElementById('answers-content')?.textContent || '';
      expect(content).toContain('Tennis');
      expect(content).toContain('Are you selling?');
      expect(content).toContain('What model?');
    });

    it('merges the same question text asked by two different talks into one row with a sub-line per context', () => {
      displayAnswersList(
        baseDeps({
          getFlatAnswerHistory: () => ({
            flowA: {
              id: 'flowA', talkId: 'talk-notebook', title: 'Sell Used Notebook', type: 'flow', language: 'en', outcome: 'match',
              answeredAt: new Date(2026, 0, 2).toISOString(), senderIds: [],
              items: [
                { questionId: 'qa0', answerId: 'aa0', prompt: 'Are you selling?', choice: 'Yes', kind: 'question', contextPath: [], contextHash: '' },
                { questionId: 'qa1', answerId: 'aa1', prompt: 'What model?', choice: 'ModelX', kind: 'question', contextPath: [], contextHash: 'hash_notebook', contextLabel: 'Notebook' },
              ],
            },
            flowB: {
              id: 'flowB', talkId: 'talk-bike', title: 'Sell Used Bike', type: 'flow', language: 'en', outcome: 'match',
              answeredAt: new Date(2026, 0, 3).toISOString(), senderIds: [],
              items: [
                { questionId: 'qb0', answerId: 'ab0', prompt: 'Are you selling a bike?', choice: 'Yes', kind: 'question', contextPath: [], contextHash: '' },
                { questionId: 'qb1', answerId: 'ab1', prompt: 'What model?', choice: 'BrandY', kind: 'question', contextPath: [], contextHash: 'hash_bike', contextLabel: 'Bike' },
              ],
            },
          }),
        }) as any,
      );

      // "Are you selling?" and "Are you selling a bike?" are different text — stay separate.
      // Both talks' "What model?" question — identical text — merges into ONE row with 2
      // context-tagged answer sub-lines, not two separate rows under two talks.
      expect(document.querySelectorAll('.answer-question-item').length).toBe(3);
      const modelRows = Array.from(document.querySelectorAll<HTMLElement>('.answer-question-item'))
        .filter((row) => row.textContent?.includes('What model?'));
      expect(modelRows).toHaveLength(1);
      expect(modelRows[0].querySelectorAll('.answer-context-jump').length).toBe(2);
      expect(modelRows[0].textContent).toContain('ModelX');
      expect(modelRows[0].textContent).toContain('BrandY');
    });
  });
});

describe('applyMeAnswerFilter', () => {
  const t = (key: string): string => (key === 'meNoMatchingAnswers' ? 'No matching answers' : key);

  function row(attrs: Record<string, string>): string {
    const dataAttrs = Object.entries(attrs)
      .map(([k, v]) => `data-${k}="${v}"`)
      .join(' ');
    return `<div class="answer-talk-item" ${dataAttrs} style="display:flex;"></div>`;
  }

  function renderFixture(rows: string): void {
    document.body.innerHTML = `
      <input type="checkbox" class="me-talk-type-checkbox" value="flow" checked>
      <input type="checkbox" class="me-talk-type-checkbox" value="tag" checked>
      <input type="checkbox" class="me-tag-state-checkbox" value="checked" checked>
      <input type="checkbox" class="me-tag-state-checkbox" value="unchecked">
      <input type="text" id="answers-search-input">
      <select id="me-outcome-filter">
        <option value="all" selected>All</option>
        <option value="match">Match</option>
        <option value="mismatch">Mismatch</option>
      </select>
      <select id="me-answer-sort">
        <option value="answered-desc" selected>Newest</option>
        <option value="answered-asc">Oldest</option>
        <option value="chatbot-recent">Chatbot recent</option>
        <option value="chatbot-count">Chatbot count</option>
      </select>
      <input type="text" id="me-answer-filter">
      <input type="date" id="me-answer-date-from">
      <input type="date" id="me-answer-date-to">
      <div id="answers-content"><div id="answers-list">${rows}</div></div>
    `;
  }

  function visibleIds(): string[] {
    return Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item'))
      .filter((el) => el.style.display !== 'none')
      .map((el) => el.getAttribute('data-question-id') || '');
  }

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('shows rows whose talk type matches an active type checkbox', () => {
    renderFixture(
      row({ 'question-id': 'q1', 'talk-type': 'flow', outcome: 'match', 'answered-at': '100' }) +
        row({ 'question-id': 'q2', 'talk-type': 'route', outcome: 'match', 'answered-at': '200' }),
    );
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual(['q1']);
  });

  it('hides everything when no talk-type checkbox is active', () => {
    renderFixture(row({ 'question-id': 'q1', 'talk-type': 'flow', outcome: 'match', 'answered-at': '100' }));
    document.querySelectorAll<HTMLInputElement>('.me-talk-type-checkbox').forEach((cb) => (cb.checked = false));
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual([]);
  });

  it('a row with a non-empty tag-state is filtered by the tag-state checkboxes', () => {
    renderFixture(
      row({ 'question-id': 'q1', 'talk-type': 'tag', 'tag-state': 'checked', outcome: 'match', 'answered-at': '1' }) +
        row({ 'question-id': 'q2', 'talk-type': 'tag', 'tag-state': 'unchecked', outcome: 'match', 'answered-at': '2' }),
    );
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual(['q1']); // only "checked" tag-state box is checked in the fixture
  });

  it('a row with no tag-state (an ordinary question, not a tag) is never filtered by tag-state', () => {
    renderFixture(row({ 'question-id': 'q1', 'talk-type': 'flow', outcome: 'match', 'answered-at': '1' }));
    document.querySelectorAll<HTMLInputElement>('.me-tag-state-checkbox').forEach((cb) => (cb.checked = false));
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual(['q1']);
  });

  it('filters by the search-text query', () => {
    renderFixture(
      row({ 'question-id': 'q1', 'talk-type': 'flow', outcome: 'match', 'answered-at': '1', 'search-text': 'bicycle repair' }) +
        row({ 'question-id': 'q2', 'talk-type': 'flow', outcome: 'match', 'answered-at': '2', 'search-text': 'car wash' }),
    );
    (document.getElementById('answers-search-input') as HTMLInputElement).value = 'bicycle';
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual(['q1']);
  });

  it('filters by the answer-text query', () => {
    renderFixture(
      row({ 'question-id': 'q1', 'talk-type': 'flow', outcome: 'match', 'answered-at': '1', 'answer-text': 'yes please' }) +
        row({ 'question-id': 'q2', 'talk-type': 'flow', outcome: 'match', 'answered-at': '2', 'answer-text': 'no thanks' }),
    );
    (document.getElementById('me-answer-filter') as HTMLInputElement).value = 'yes';
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual(['q1']);
  });

  it('filters by outcome', () => {
    renderFixture(
      row({ 'question-id': 'q1', 'talk-type': 'flow', outcome: 'match', 'answered-at': '1' }) +
        row({ 'question-id': 'q2', 'talk-type': 'flow', outcome: 'mismatch', 'answered-at': '2' }),
    );
    (document.getElementById('me-outcome-filter') as HTMLSelectElement).value = 'match';
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual(['q1']);
  });

  it('filters by an inclusive date range', () => {
    const inRange = new Date('2026-06-15T12:00:00Z').getTime();
    const beforeRange = new Date('2026-01-01T12:00:00Z').getTime();
    renderFixture(
      row({ 'question-id': 'in', 'talk-type': 'flow', outcome: 'match', 'answered-at': String(inRange) }) +
        row({ 'question-id': 'out', 'talk-type': 'flow', outcome: 'match', 'answered-at': String(beforeRange) }),
    );
    (document.getElementById('me-answer-date-from') as HTMLInputElement).value = '2026-06-01';
    (document.getElementById('me-answer-date-to') as HTMLInputElement).value = '2026-06-30';
    applyMeAnswerFilter(t);
    expect(visibleIds()).toEqual(['in']);
  });

  it('sorts visible rows by answered-desc (default), newest first', () => {
    renderFixture(
      row({ 'question-id': 'older', 'talk-type': 'flow', outcome: 'match', 'answered-at': '100' }) +
        row({ 'question-id': 'newer', 'talk-type': 'flow', outcome: 'match', 'answered-at': '200' }),
    );
    applyMeAnswerFilter(t);
    const order = Array.from(document.querySelectorAll('.answer-talk-item')).map((el) =>
      el.getAttribute('data-question-id'),
    );
    expect(order).toEqual(['newer', 'older']);
  });

  it('sorts by answered-asc when selected', () => {
    renderFixture(
      row({ 'question-id': 'older', 'talk-type': 'flow', outcome: 'match', 'answered-at': '100' }) +
        row({ 'question-id': 'newer', 'talk-type': 'flow', outcome: 'match', 'answered-at': '200' }),
    );
    (document.getElementById('me-answer-sort') as HTMLSelectElement).value = 'answered-asc';
    applyMeAnswerFilter(t);
    const order = Array.from(document.querySelectorAll('.answer-talk-item')).map((el) =>
      el.getAttribute('data-question-id'),
    );
    expect(order).toEqual(['older', 'newer']);
  });

  it('shows the empty-state placeholder text only when rows exist but none match', () => {
    renderFixture(row({ 'question-id': 'q1', 'talk-type': 'flow', outcome: 'match', 'answered-at': '1' }));
    (document.getElementById('me-outcome-filter') as HTMLSelectElement).value = 'mismatch';
    applyMeAnswerFilter(t);
    const empty = document.getElementById('answers-filter-empty')!;
    expect(empty.style.display).toBe('block');
    expect(empty.textContent).toBe('No matching answers');
  });

  it('never shows the empty-state placeholder when there are no rows at all', () => {
    renderFixture('');
    applyMeAnswerFilter(t);
    const empty = document.getElementById('answers-filter-empty')!;
    expect(empty.style.display).toBe('none');
  });
});

describe('Me rows lead through the graph (owner design 2026-10-25)', () => {
  const tagHistory = (keyword: string, talkId: string, liked: boolean) => ({
    [talkId]: {
      id: talkId,
      talkId,
      title: keyword,
      type: 'tag',
      language: 'en',
      outcome: liked ? 'match' : 'mismatch',
      answeredAt: new Date(2026, 0, 1).toISOString(),
      senderIds: [],
      items: [{ questionId: 'q_0', answerId: liked ? 'q_0_match' : 'q_0_ignore', prompt: keyword, choice: liked ? 'Checked' : 'Unchecked', kind: 'tag' as const, booleanTag: true, contextPath: [], contextHash: '' }],
    },
  });
  const deps = (history: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
    getMyTalks: () => ({}),
    getFlatAnswerHistory: () => history,
    escapeHtml: (value: string) => value,
    showTalkDetail: jest.fn(),
    showItemDetailsPopup: jest.fn(),
    getTalkContentKey: jest.fn(),
    text: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
    formatDate: () => 'date',
    formatType: () => 'Tag',
    formatLanguage: () => 'English',
    ...overrides,
  });

  beforeEach(() => {
    document.body.innerHTML = '<div id="answers-content"></div><button class="nav-btn" data-view="contacts"></button><input id="contacts-filter-topic"><button id="me-like-btn" disabled></button><button id="me-pass-btn" disabled></button>';
    localStorage.clear(); resetAnswerHistoryForTests();
  });

  it('a Pair tag keeps its two halves: the question on the left, my answer on the right', () => {
    displayAnswersList(deps({ sell: {
      id: 'sell', talkId: 'sell', title: 'Buy', type: 'tag', outcome: 'match', answeredAt: '2026-12-23T10:00:00.000Z', senderIds: [],
      items: [{ questionId: 'q', answerId: 'a', prompt: 'Buy', choice: 'Sell', kind: 'tag', booleanTag: false, contextPath: [] }],
    } }) as any);
    const row = document.querySelector<HTMLElement>('.answer-talk-item[data-talk-id="sell"]')!;
    expect([...row.querySelectorAll('.pair-half')].map((half) => half.textContent)).toEqual(['Buy?', 'Sell']);
  });

  it('a liked tag shows its keyword only, and leads to the people who like it, the latest first', () => {
    localStorage.setItem('localTalkExchanges', JSON.stringify({
      'ann::tag-pizza': { peerId: 'ann', talkId: 'tag-pizza', type: 'tag', outcome: 'match', date: '2026-10-25T10:00:00.000Z' },
      'ben::tag-pizza': { peerId: 'ben', talkId: 'tag-pizza', type: 'tag', outcome: 'match', date: '2026-10-25T11:00:00.000Z' },
      'cy::tag-pizza': { peerId: 'cy', talkId: 'tag-pizza', type: 'tag', outcome: 'mismatch', date: '2026-10-25T12:00:00.000Z' },
    }));
    displayAnswersList(deps({ ...tagHistory('Pizza', 'tag-pizza', true), ...tagHistory('Jazz', 'tag-jazz', true) }) as any);

    const pizza = document.querySelector<HTMLElement>('.answer-talk-item[data-talk-id="tag-pizza"]')!;
    expect(pizza.querySelector('[data-testid="answer-tag-mark"]')).toBeNull();
    expect(pizza.textContent).not.toMatch(/Checked|Liked/);
    expect(pizza.dataset.peopleCount).toBe('2');
    expect(pizza.querySelector('[data-testid="answer-people"]')?.textContent).toContain('2');
    expect(pizza.querySelector('[data-testid="answer-talks"]')?.textContent).toContain('1');

    let opened = false;
    document.querySelector('.nav-btn[data-view="contacts"]')!.addEventListener('click', () => {
      opened = true;
      expect(getContactsFocus()).toEqual({ label: '♡ Pizza', peerIds: ['ben', 'ann'] });
    });
    pizza.click();
    expect(opened).toBe(true);

    // A tag nobody asked me about stays alone.
    opened = false;
    clearContactsFocus();
    const jazz = document.querySelector<HTMLElement>('.answer-talk-item[data-talk-id="tag-jazz"]')!;
    expect(jazz.querySelector('[data-testid="answer-people"]')).toBeNull();
    jazz.click();
    expect(opened).toBe(false);
  });

  it('a tag row shows its popularity (#rank · ✕ passes) after 👥, as on Talks (OPEN-113, spec §6.1b)', () => {
    // Phone check 2026-11-25: Me rows showed 👥 but never the rank; the face was drawn without Talk ids.
    const tagTalk = { id: 'tag-pizza', type: 'tag', title: 'Pizza', questions: [{ id: 'q_0', text: 'Pizza', answers: [{ id: 'm', text: 'Pizza', isMatch: true }] }] };
    configureTagGraphView({
      graphInput: () => ({
        currentUserId: 'me',
        incoming: [],
        myTalks: { 'tag-pizza': { role: 'created', likesTag: true, fullTalk: tagTalk } },
        exchanges: {
          a: { peerId: 'ann', peerName: 'ann', talkId: 'tag-pizza', type: 'tag', title: 'Pizza', outcome: 'match' },
          b: { peerId: 'ben', peerName: 'ben', talkId: 'tag-pizza', type: 'tag', title: 'Pizza', outcome: 'mismatch' },
        },
      }),
      t: (key) => key,
    });
    invalidateTagPopularity();
    try {
      displayAnswersList(deps(tagHistory('Pizza', 'tag-pizza', true)) as any);
      const pizza = document.querySelector<HTMLElement>('.answer-talk-item[data-talk-id="tag-pizza"]')!;
      const popularity = pizza.querySelector<HTMLElement>('[data-testid="tag-popularity"]');
      expect(popularity?.textContent).toBe('#1 · ✕ 1');
      expect(popularity?.dataset.rank).toBe('1');
    } finally {
      invalidateTagPopularity();
      configureTagGraphView({ graphInput: () => ({ currentUserId: '', incoming: [], myTalks: {}, exchanges: {} }), t: (key) => key });
    }
  });

  it('a passed tag shows ✕ and can be liked again from the AppBar; a liked one can be passed', () => {
    const answerTag = jest.fn();
    displayAnswersList(deps({ ...tagHistory('Horror', 'tag-horror', false), ...tagHistory('Pizza', 'tag-pizza', true) }, { answerTag }) as any);
    const horror = document.querySelector<HTMLElement>('.answer-talk-item[data-talk-id="tag-horror"]')!;
    expect(horror.querySelector('[data-testid="answer-tag-mark"]')?.textContent).toBe('✕');
    const like = document.getElementById('me-like-btn') as HTMLButtonElement;
    const pass = document.getElementById('me-pass-btn') as HTMLButtonElement;

    jest.useFakeTimers();
    try {
      longPress(horror.querySelector('.qa-question')!);
    } finally {
      jest.useRealTimers();
    }
    expect(like.disabled).toBe(false);
    expect(pass.disabled).toBe(true);
    like.click();
    expect(answerTag).toHaveBeenCalledWith('tag-horror', true);

    jest.useFakeTimers();
    try {
      longPress(document.querySelector('.answer-talk-item[data-talk-id="tag-pizza"] .qa-question')!);
    } finally {
      jest.useRealTimers();
    }
    expect(like.disabled).toBe(true);
    pass.click();
    expect(answerTag).toHaveBeenCalledWith('tag-pizza', false);
  });

  it('hides passed tags until the Passed filter is ticked', () => {
    document.body.insertAdjacentHTML('beforeend', `
      <label class="me-talk-type-filter"><input type="checkbox" class="me-talk-type-checkbox" value="tag" checked></label>
      <input type="checkbox" class="me-tag-state-checkbox" value="checked" checked>
      <input type="checkbox" class="me-tag-state-checkbox" id="passed" value="unchecked">`);
    displayAnswersList(deps({ ...tagHistory('Horror', 'tag-horror', false), ...tagHistory('Pizza', 'tag-pizza', true) }) as any);
    applyMeAnswerFilter((key) => uiText('en', key));
    const shown = () => Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item')).filter((row) => row.style.display !== 'none').map((row) => row.dataset.talkId);
    expect(shown()).toEqual(['tag-pizza']);
    (document.getElementById('passed') as HTMLInputElement).checked = true;
    applyMeAnswerFilter((key) => uiText('en', key));
    expect(shown().sort()).toEqual(['tag-horror', 'tag-pizza']);
  });
});

describe('Me focus: a person page or a Talks tag shows only its answers (graph-focus.ts)', () => {
  it('shows only the focused answers, even a passed tag the filters hide, until ✕', () => {
    document.body.innerHTML = `
      <div id="answers-content"></div><button class="nav-btn" data-view="me"></button>
      <span id="me-focus-chip" hidden><span class="focus-chip-label"></span><button type="button" class="focus-chip-clear">✕</button></span>
      <label class="me-talk-type-filter"><input type="checkbox" class="me-talk-type-checkbox" value="tag" checked></label>
      <input type="checkbox" class="me-tag-state-checkbox" value="checked" checked>
      <input type="checkbox" class="me-tag-state-checkbox" value="unchecked">`;
    const tag = (keyword: string, talkId: string, liked: boolean) => ({
      [talkId]: {
        id: talkId, talkId, title: keyword, type: 'tag', language: 'en', outcome: liked ? 'match' : 'mismatch',
        answeredAt: new Date(2026, 0, 1).toISOString(), senderIds: [],
        items: [{ questionId: 'q_0', answerId: 'x', prompt: keyword, choice: liked ? 'Checked' : 'Unchecked', kind: 'tag' as const, booleanTag: true, contextPath: [], contextHash: '' }],
      },
    });
    displayAnswersList({
      getMyTalks: () => ({}),
      getFlatAnswerHistory: () => ({ ...tag('Pizza', 'tag-pizza', true), ...tag('Horror', 'tag-horror', false), ...tag('Jazz', 'tag-jazz', true) }),
      escapeHtml: (value: string) => value, showTalkDetail: jest.fn(), showItemDetailsPopup: jest.fn(),
      getTalkContentKey: jest.fn(), text: (key: Parameters<typeof uiText>[1]) => uiText('en', key),
      formatDate: () => 'date', formatType: () => 'Tag', formatLanguage: () => 'English',
    } as any);
    const t = (key: Parameters<typeof uiText>[1]) => uiText('en', key);
    const shown = () => Array.from(document.querySelectorAll<HTMLElement>('.answer-talk-item')).filter((row) => row.style.display !== 'none').map((row) => row.dataset.talkId).sort();
    try {
      openMeFocus({ label: '♡ Ann', talkIds: ['tag-pizza', 'tag-horror'] });
      applyMeAnswerFilter(t);
      expect(shown()).toEqual(['tag-horror', 'tag-pizza']);
      expect(document.getElementById('me-focus-chip')!.hidden).toBe(false);
      document.querySelector<HTMLElement>('#me-focus-chip .focus-chip-clear')!.click();
      expect(shown()).toEqual(['tag-jazz', 'tag-pizza']);
    } finally {
      clearMeFocus();
    }
  });

  it('a liked tag has no mark; my answer to it is a link in its long-press details, which close first', () => {
    const deps = { escapeHtml: (v: string) => v, text: (key: any) => uiText('en', key), answeredTalkIds: new Set(['tag-pizza']) };
    const face = (state: 'liked' | 'passed') => tagFaceHtml({ state, text: '🍕 Pizza', topic: 'Pizza', people: 2, talkIds: ['tag-pizza'] }, deps);
    expect(face('liked')).not.toContain('answer-tag-mark');
    expect(face('passed')).toContain('✕');
    expect(tagRowDetailsHtml('tag-nobody', 'Nobody', { ...deps, answeredTalkIds: new Set() })).toBe('');
    document.body.innerHTML = `<button class="nav-btn" data-view="me"></button>
      <div id="item-details-popup"><button id="close-item-details-popup"></button>${tagRowDetailsHtml('tag-pizza', 'Pizza', deps)}</div>`;
    const closed = jest.fn();
    document.getElementById('close-item-details-popup')!.addEventListener('click', closed);
    bindGraphLinks();
    try {
      document.querySelector<HTMLElement>('[data-testid="graph-my-answers"]')!.click();
      expect(closed).toHaveBeenCalledTimes(1);
      expect(getMeFocus()).toEqual({ label: 'Pizza', talkIds: ['tag-pizza'] });
    } finally {
      clearMeFocus();
    }
  });
});
