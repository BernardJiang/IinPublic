// OPEN-106: the device graph's answers as Me-tab records, one per Talk. How they combine with the
// page's own records (newer ones, deleted Talks) is answer-history-storage.test.ts's.

import { graphAnsweredBodies, graphHistoryRecordsByTalk, refreshGraphAnswerHistory, setGraphAnswerHistorySource } from '../../web/ui/graph-answer-history';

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

afterEach(() => { setGraphAnswerHistorySource(null); });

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

});
