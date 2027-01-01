// OPEN-106: the device graph's answers as Me-tab records, one per Talk. How they combine with the
// page's own records (newer ones, deleted Talks) is answer-history-storage.test.ts's.

import { CoreRuntime } from '../../core/core-runtime';
import { ensureGraphAnswerHistory, graphAnsweredBodies, graphHistoryRecordsByTalk, refreshGraphAnswerHistory, setGraphAnswerActivityIncluded, setGraphAnswerHistorySource } from '../../web/ui/graph-answer-history';

const talk = {
  title: 'Tennis partner', type: 'flow', language: 'en',
  questions: [
    { id: 'q_0', text: 'Do you play tennis?', answers: [{ id: 'a_0_0', text: 'Yes', nextQuestionId: 'q_1' }, { id: 'a_0_1', text: 'No', isIgnore: true, isTerminal: true }] },
    { id: 'q_1', text: 'How often do you play?', answers: [{ id: 'a_1_0', text: 'Weekly', isMatch: true, isTerminal: true }] },
  ],
};
const when = Date.parse('2026-11-03T10:00:00Z');
const graphRecord = {
  appTalkId: 'app-1', when, mode: 'manual', mine: false, withUser: 'adam', talk,
  answers: [
    { questionId: 'q_0', answerId: 'a_0_0', answerText: 'Yes' },
    { questionId: 'q_1', answerId: 'a_1_0', answerText: 'Weekly', isMatch: true },
  ],
};

afterEach(() => { setGraphAnswerActivityIncluded(false); setGraphAnswerHistorySource(null); jest.useRealTimers(); });

describe('Me tab answers from the device graph', () => {
  it('reads one record per Talk from the graph, and redraws only on change', async () => {
    setGraphAnswerHistorySource(async () => [graphRecord]);
    expect(await refreshGraphAnswerHistory()).toBe(true);
    expect(await refreshGraphAnswerHistory()).toBe(false);
    const fromGraph = graphHistoryRecordsByTalk().get('app-1');
    expect(fromGraph).toMatchObject({ talkId: 'app-1', title: 'Tennis partner', outcome: 'match', senderIds: ['adam'], answeredAt: new Date(when).toISOString() });
    expect(fromGraph!.items.map((i) => [i.prompt, i.choice])).toEqual([['Do you play tennis?', 'Yes'], ['How often do you play?', 'Weekly']]);
  });

  it('refreshes edited display text and matching bodies even when answer IDs and times are unchanged', async () => {
    let records = [graphRecord];
    setGraphAnswerHistorySource(async () => records);
    expect(await refreshGraphAnswerHistory()).toBe(true);
    records = [{ ...graphRecord, talk: { ...talk, title: 'New title', questions: [
      { ...talk.questions[0]!, text: 'New question' }, talk.questions[1]!,
    ] }, answers: [{ ...graphRecord.answers[0]!, answerText: 'Of course' }, graphRecord.answers[1]!] }];
    expect(await refreshGraphAnswerHistory()).toBe(true);
    const updated = graphHistoryRecordsByTalk().get('app-1');
    expect(updated).toMatchObject({ title: 'New title' });
    expect(updated?.items[0]).toMatchObject({ prompt: 'New question', choice: 'Of course' });
    expect(graphAnsweredBodies().bodies.get('app-1')?.title).toBe('New title');
  });

  it('discards a pending read from a disconnected graph', async () => {
    let finish!: (records: unknown) => void;
    setGraphAnswerHistorySource(() => new Promise((resolve) => { finish = resolve; }));
    const pending = refreshGraphAnswerHistory();
    setGraphAnswerHistorySource(null);
    finish([graphRecord]);
    expect(await pending).toBe(false);
    expect(graphHistoryRecordsByTalk().size).toBe(0);
    expect(graphAnsweredBodies().bodies.size).toBe(0);
  });

  it('shares the full history across redraws and refreshes it on a committed answer change', async () => {
    const initial = Array.from({ length: 1_000 }, (_, i) => ({ ...graphRecord, appTalkId: `talk-${i}` }));
    let records = initial;
    const read = jest.fn(async () => records);
    const changed = jest.fn();
    const core = new CoreRuntime(async () => ({ ok: true }));
    setGraphAnswerHistorySource(read, core, changed);
    await Promise.all(Array.from({ length: 10 }, () => ensureGraphAnswerHistory()));
    expect(graphHistoryRecordsByTalk().size).toBe(1_000);
    await core.request({ name: 'graph.recordVisit', placeId: 'place' });
    for (let redraw = 0; redraw < 30; redraw++) await expect(ensureGraphAnswerHistory()).resolves.toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    records = initial.slice(1);
    await core.request({ name: 'graph.forgetAnswers', talkId: 'talk-0' });
    await ensureGraphAnswerHistory();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(graphHistoryRecordsByTalk().has('talk-0')).toBe(false);
  });

  it('refreshes an older host after the freshness window and when activity details are requested', async () => {
    jest.useFakeTimers({ now: when });
    const read = jest.fn(async () => [graphRecord]);
    setGraphAnswerHistorySource(read);
    await ensureGraphAnswerHistory();
    await ensureGraphAnswerHistory();
    expect(read.mock.calls).toEqual([[false]]);
    setGraphAnswerActivityIncluded(true);
    await ensureGraphAnswerHistory();
    expect(read.mock.calls).toEqual([[false], [true]]);
    jest.setSystemTime(when + 30_000);
    await ensureGraphAnswerHistory();
    expect(read.mock.calls).toEqual([[false], [true], [true]]);
  });

  it('lets a replacement host publish while the disconnected host still has an unanswered read', async () => {
    let finish!: (records: unknown) => void;
    setGraphAnswerHistorySource(() => new Promise((resolve) => { finish = resolve; }));
    const previous = ensureGraphAnswerHistory();
    setGraphAnswerHistorySource(async () => [{ ...graphRecord, appTalkId: 'replacement' }]);
    await ensureGraphAnswerHistory();
    finish([graphRecord]);
    expect(await previous).toBe(false);
    expect([...graphHistoryRecordsByTalk().keys()]).toEqual(['replacement']);
  });

  it('requests activity details even when the ordinary history read was already in flight', async () => {
    jest.useFakeTimers({ now: when });
    let finish!: (records: unknown) => void;
    const read = jest.fn((includeActivity: boolean) => includeActivity
      ? Promise.resolve([{ ...graphRecord, activity: { chatbotAt: {}, changes: {}, partial: false } }])
      : new Promise((resolve) => { finish = resolve; }));
    setGraphAnswerHistorySource(read);
    const ordinary = ensureGraphAnswerHistory();
    setGraphAnswerActivityIncluded(true);
    const activity = ensureGraphAnswerHistory();
    finish([graphRecord]);
    await jest.advanceTimersByTimeAsync(1_500);
    await expect(ordinary).resolves.toBe(true);
    await expect(activity).resolves.toBe(true);
    expect(read.mock.calls).toEqual([[false], [true]]);
    expect(graphHistoryRecordsByTalk().get('app-1')?.activity).toBeDefined();
  });
});
