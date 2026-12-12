// OPEN-106: the device graph's answers as Me-tab records, one per Talk. How they combine with the
// page's own records (newer ones, deleted Talks) is answer-history-storage.test.ts's.

import { graphAnsweredBodies, graphHistoryRecords, graphRecentAnswerRecords, refreshGraphAnswerHistory, refreshGraphRecentAnswers, setGraphAnswerHistorySource, setGraphRecentAnswerSource, startGraphRecentBackfill } from '../../web/ui/graph-answer-history';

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

afterEach(() => { setGraphAnswerHistorySource(null); setGraphRecentAnswerSource(null); });

describe('Me tab answers from the device graph', () => {
  it('reads one record per Talk from the graph, and redraws only on change', async () => {
    setGraphAnswerHistorySource(async () => [graphRecord]);
    expect(await refreshGraphAnswerHistory()).toBe(true);
    expect(await refreshGraphAnswerHistory()).toBe(false);
    const [fromGraph] = graphHistoryRecords();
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
    expect(graphHistoryRecords()[0]).toMatchObject({ title: 'New title' });
    expect(graphHistoryRecords()[0]?.items[0]).toMatchObject({ prompt: 'New question', choice: 'Of course' });
    expect(graphAnsweredBodies().bodies.get('app-1')?.title).toBe('New title');
  });

  it('discards a pending read from a disconnected graph', async () => {
    let finish!: (records: unknown) => void;
    setGraphAnswerHistorySource(() => new Promise((resolve) => { finish = resolve; }));
    const pending = refreshGraphAnswerHistory();
    setGraphAnswerHistorySource(null);
    finish([graphRecord]);
    expect(await pending).toBe(false);
    expect(graphHistoryRecords()).toEqual([]);
    expect(graphAnsweredBodies().bodies.size).toBe(0);
  });

  it('uses the indexed recent answers after backfill finishes', async () => {
    const request = jest.fn(async (input: any) => input.name === 'graph.backfillRecentAnswerHistory'
      ? { done: true, missing: 0, scanned: 1 }
      : { records: [graphRecord], coverage: 'partial' });
    setGraphRecentAnswerSource(request as any);
    let ready!: () => void;
    const completed = new Promise<void>((resolve) => { ready = resolve; });
    startGraphRecentBackfill(ready);
    await completed;
    expect(await refreshGraphRecentAnswers()).toBe(true);
    expect(graphRecentAnswerRecords()?.[0]).toMatchObject({ talkId: 'app-1', title: 'Tennis partner' });
    expect(request).toHaveBeenCalledWith({ name: 'graph.recentAnswerHistory', limit: 50 });
  });

  it('can show a previously backfilled index while its new audit continues', async () => {
    let release!: (value: unknown) => void;
    let calls = 0;
    const request = jest.fn((input: any) => {
      if (input.name === 'graph.recentAnswerHistory') return Promise.resolve({ records: [graphRecord], coverage: 'partial' });
      calls += 1;
      return calls === 1 ? Promise.resolve({ done: false, missing: 0, scanned: 100, usable: true })
        : new Promise((resolve) => { release = resolve; });
    });
    setGraphRecentAnswerSource(request as any);
    let ready!: () => void;
    const completed = new Promise<void>((resolve) => { ready = resolve; });
    startGraphRecentBackfill(ready);
    await completed;
    expect(await refreshGraphRecentAnswers()).toBe(true);
    expect(graphRecentAnswerRecords()?.[0]?.talkId).toBe('app-1');
    // Disconnect before the next scheduled slice; no pending audit can update this view.
    setGraphRecentAnswerSource(null);
    if (release) release({ done: true, missing: 0, scanned: 0 });
  });

  it('keeps the existing view if migration found missing graph data', async () => {
    const request = jest.fn(async () => ({ done: true, missing: 1, scanned: 1 }));
    setGraphRecentAnswerSource(request as any);
    const ready = jest.fn();
    startGraphRecentBackfill(ready);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ready).not.toHaveBeenCalled();
    expect(graphRecentAnswerRecords()).toBeNull();
    expect(await refreshGraphRecentAnswers()).toBe(false);
  });

  it('retries a failed audit when the view is opened again', async () => {
    const request = jest.fn()
      .mockRejectedValueOnce(new Error('temporary core failure'))
      .mockResolvedValueOnce({ done: true, missing: 0, scanned: 1 })
      .mockResolvedValue({ records: [graphRecord], coverage: 'partial' });
    setGraphRecentAnswerSource(request as any);
    startGraphRecentBackfill(jest.fn());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(graphRecentAnswerRecords()).toBeNull();
    let ready!: () => void;
    const completed = new Promise<void>((resolve) => { ready = resolve; });
    startGraphRecentBackfill(ready);
    await completed;
    expect(await refreshGraphRecentAnswers()).toBe(true);
    expect(graphRecentAnswerRecords()?.[0]?.talkId).toBe('app-1');
    expect(request.mock.calls.slice(0, 2).map(([input]) => input.name)).toEqual([
      'graph.backfillRecentAnswerHistory', 'graph.backfillRecentAnswerHistory',
    ]);
  });

  it('does not let a disconnected audit failure restart the replacement audit', async () => {
    let rejectOld!: (error: Error) => void;
    const old = jest.fn(() => new Promise((_resolve, reject) => { rejectOld = reject; }));
    setGraphRecentAnswerSource(old as any);
    startGraphRecentBackfill(jest.fn());
    const replacement = jest.fn(() => new Promise(() => undefined));
    setGraphRecentAnswerSource(replacement as any);
    startGraphRecentBackfill(jest.fn());
    rejectOld(new Error('old graph disconnected'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    startGraphRecentBackfill(jest.fn());
    expect(replacement).toHaveBeenCalledTimes(1);
  });

  it('continues through more than five pages of stale events', async () => {
    let pages = 0;
    const request = jest.fn(async (input: any) => {
      if (input.name === 'graph.backfillRecentAnswerHistory') return { done: true, missing: 0, scanned: 1 };
      pages += 1;
      return pages <= 6
        ? { records: [], coverage: 'partial', next: { day: '2026-12-06', eventId: `event-${10 - pages}` } }
        : { records: [graphRecord], coverage: 'partial' };
    });
    setGraphRecentAnswerSource(request as any);
    let ready!: () => void;
    const completed = new Promise<void>((resolve) => { ready = resolve; });
    startGraphRecentBackfill(ready);
    await completed;
    expect(await refreshGraphRecentAnswers()).toBe(true);
    expect(pages).toBe(7);
    expect(graphRecentAnswerRecords()?.[0]?.talkId).toBe('app-1');
  });
});
