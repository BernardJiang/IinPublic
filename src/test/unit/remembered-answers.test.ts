import { setAutoAnswerScope } from '../../web/ui/ui-settings-storage';
import { answerModeOf, forgetRememberedAnswers, refreshRememberedAnswers, refreshRememberedAnswersAfterChange, setAnswerMode, setRememberedAnswersSource } from '../../web/ui/remembered-answers';

const item = (key: string, questionText: string, answer: string, reuse: string) => ({ key, questionKey: 'q', questionText, answerTexts: [answer], choices: [], reuse, when: 1 });

describe('what the chatbot remembers, for the rows of Me', () => {
  let items: any[];
  let requests: any[];
  beforeEach(async () => {
    items = [
      item('ctx|1', 'Do you play?', 'Yes', 'auto'),
      item('ctx|2', 'Do you play?', 'No', 'once'),
      item('whenever|q|a', 'Coffee', 'Yes', 'whenever'),
    ];
    requests = [];
    setRememberedAnswersSource(async (request) => {
      requests.push(request);
      return request.name === 'graph.remembered' ? items : { ok: true };
    });
    await refreshRememberedAnswers(0);
    requests.length = 0;
  });
  afterEach(() => setRememberedAnswersSource(null));

  it('finds an answer by its question and its words; a tag by its question alone', () => {
    expect(answerModeOf(' do you  PLAY? ', 'yes', false)).toBe('auto');
    expect(answerModeOf('Do you play?', 'No', false)).toBe('manual');
    expect(answerModeOf('Do you play?', 'Maybe', false)).toBeNull();
    expect(answerModeOf('Coffee', 'Checked', true)).toBe('auto');
  });

  it('changes only the chosen answer, and shows it before the next reading', async () => {
    expect(await setAnswerMode('Do you play?', 'Yes', false, 'manual')).toBe(true);
    expect(requests).toEqual([{ name: 'graph.changeRemembered', key: 'ctx|1', change: { reuse: 'once' } }]);
    expect(answerModeOf('Do you play?', 'Yes', false)).toBe('manual');
    expect(await setAnswerMode('Do you play?', 'No', false, 'auto')).toBe(true);
    expect(answerModeOf('Do you play?', 'No', false)).toBe('auto');
  });

  it('an answer given whenever it is offered stays on the list as manual, and can be Auto again', async () => {
    await setAnswerMode('Coffee', 'Checked', true, 'manual');
    expect(requests).toEqual([{ name: 'graph.changeRemembered', key: 'whenever|q|a', change: { reuse: 'once' } }]);
    expect(answerModeOf('Coffee', 'Checked', true)).toBe('manual');
  });

  it('Auto reaches as far as Settings say', async () => {
    await setAnswerMode('Do you play?', 'No', false, 'auto');
    setAutoAnswerScope('same-context');
    await refreshRememberedAnswers(0);
    await setAnswerMode('Do you play?', 'No', false, 'auto');
    setAutoAnswerScope('whenever');
    expect(requests.filter((request) => request.change).map((request) => request.change)).toEqual([{ reuse: 'whenever' }, { reuse: 'auto' }]);
  });

  it('forgets everything at once, and says when a change did not work', async () => {
    expect(await forgetRememberedAnswers()).toBe(true);
    expect(answerModeOf('Do you play?', 'Yes', false)).toBeNull();
    setRememberedAnswersSource(async (request) => { if (request.name === 'graph.remembered') return items; throw new Error('closed'); });
    await refreshRememberedAnswers(0);
    expect(await setAnswerMode('Do you play?', 'Yes', false, 'manual')).toBe(false);
  });

  it('does not read again within the given age', async () => {
    await refreshRememberedAnswers(60_000);
    expect(requests).toEqual([]);
  });

  it('an answer given right after a reading is read too, and every redraw meanwhile hears of it', async () => {
    items = [...items, item('ctx|3', 'Tea?', 'Yes', 'once')];
    const [first, redraw] = [refreshRememberedAnswersAfterChange(40), refreshRememberedAnswers(60_000)];
    expect(requests).toEqual([]);
    expect(await Promise.all([first, redraw])).toEqual([true, true]);
    expect(answerModeOf('Tea?', 'Yes', false)).toBe('manual');
    expect(requests).toHaveLength(1);
  });

  it('a reading that began before the answer is followed by another one', async () => {
    let reply: (list: any[]) => void = () => undefined;
    const old = items;
    setRememberedAnswersSource((request) => { requests.push(request); return requests.length === 1 ? new Promise((resolve) => { reply = resolve; }) : Promise.resolve(items); });
    const early = refreshRememberedAnswers(0);
    items = [...items, item('ctx|3', 'Tea?', 'Yes', 'once')];
    const after = refreshRememberedAnswersAfterChange(20);
    reply(old);
    expect(await early).toBe(true);
    expect(answerModeOf('Tea?', 'Yes', false)).toBeNull();
    expect(await after).toBe(true);
    expect(answerModeOf('Tea?', 'Yes', false)).toBe('manual');
  });
});
