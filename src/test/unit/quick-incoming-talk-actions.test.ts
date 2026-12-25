import { resetAnswerHistoryForTests } from '../../web/ui/answer-history-storage';
import { quickIgnoreIncomingTalk, quickCopyIncomingTalk, uncopyIncomingTalk } from '../../web/ui/quick-incoming-talk-actions';
import { getMyTalks } from '../../web/ui/my-talks-storage';

const t = (key: string): string => key;

describe('quickIgnoreIncomingTalk', () => {
  function deps(overrides: Partial<Parameters<typeof quickIgnoreIncomingTalk>[2]> = {}) {
    return {
      showNotification: jest.fn(),
      t,
      saveAnswerPreference: jest.fn(),
      completeTalk: jest.fn(),
      emit: jest.fn(),
      refreshTalksList: jest.fn(),
      ...overrides,
    };
  }

  it('shows an error and resolves nothing when talkId is invalid and there is no identity fallback', () => {
    const d = deps();
    quickIgnoreIncomingTalk('', undefined, d);
    expect(d.showNotification).toHaveBeenCalledWith('talksCouldNotOpen', 'error');
    expect(d.refreshTalksList).toHaveBeenCalledTimes(1); // the row that flew off is shown again
    expect(d.emit).not.toHaveBeenCalled();
  });

  it('requests the full talk by identity when talkId is invalid but a fallback is given', () => {
    const d = deps();
    quickIgnoreIncomingTalk('', 'identity-1', d);
    expect(d.emit).toHaveBeenCalledWith('demandFullTalkByIdentity', expect.objectContaining({ identityKey: 'identity-1' }));
  });

  it('requests the full talk by id when talkId is valid', () => {
    const d = deps();
    quickIgnoreIncomingTalk('550e8400-e29b-41d4-a716-446655440000', undefined, d);
    expect(d.emit).toHaveBeenCalledWith('demandFullTalk', expect.objectContaining({ talkId: expect.any(String) }));
  });

  it('once the full talk resolves: saves an ignore preference and completes the talk as mismatch (withheld)', () => {
    const d = deps();
    quickIgnoreIncomingTalk('', 'identity-1', d);
    const callback = ((d.emit as jest.Mock).mock.calls[0][1] as any).callback;
    const fullTalk = { id: 't1', questions: [{ id: 'q1', text: 'Q1' }] };
    callback(fullTalk);

    expect(d.saveAnswerPreference).toHaveBeenCalledWith(
      fullTalk, 't1', fullTalk.questions[0], 'ignore', 'ignore',
      [{ questionId: 'q1', answerText: 'ignore' }],
      'suppressed',
    );
    expect(d.completeTalk).toHaveBeenCalledWith(
      fullTalk,
      [{ questionId: 'q1', answerId: 'ignore', answerText: 'ignore', mode: 'manual' }],
      'mismatch',
      { withholdFromSender: true },
    );
  });

  it('shows an error and does nothing else when the resolved full talk is null', () => {
    const d = deps();
    quickIgnoreIncomingTalk('', 'identity-1', d);
    const callback = ((d.emit as jest.Mock).mock.calls[0][1] as any).callback;
    callback(null);
    expect(d.showNotification).toHaveBeenCalledWith('talksCouldNotLoad', 'error');
    expect(d.refreshTalksList).toHaveBeenCalledTimes(1);
    expect(d.completeTalk).not.toHaveBeenCalled();
  });

  it('does not add a second toast before completion reports the Ignore action', () => {
    const d = deps();
    quickIgnoreIncomingTalk('', 'identity-1', d);
    const callback = ((d.emit as jest.Mock).mock.calls[0][1] as any).callback;
    callback({ id: 't1', type: 'tag', questions: [] });
    expect(d.showNotification).not.toHaveBeenCalled();
  });

  it('skips saveAnswerPreference (but still completes) when the talk has no questions', () => {
    const d = deps();
    quickIgnoreIncomingTalk('', 'identity-1', d);
    const callback = ((d.emit as jest.Mock).mock.calls[0][1] as any).callback;
    callback({ id: 't1', questions: [] });
    expect(d.saveAnswerPreference).not.toHaveBeenCalled();
    expect(d.completeTalk).toHaveBeenCalledWith({ id: 't1', questions: [] }, [], 'mismatch', { withholdFromSender: true });
  });
});

describe('quickCopyIncomingTalk', () => {
  function deps(overrides: Partial<Parameters<typeof quickCopyIncomingTalk>[3]> = {}) {
    return {
      getMyTalks: jest.fn(() => ({} as Record<string, any>)),
      showNotification: jest.fn(),
      t,
      saveMyTalk: jest.fn(),
      refreshTalksList: jest.fn(),
      emit: jest.fn(),
      ...overrides,
    };
  }

  it('shows an info notification and does nothing when already copied', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const d = deps({ getMyTalks: jest.fn(() => ({ [uuid]: { talkId: uuid, title: 'T', type: 'flow', timestamp: '', role: 'copied' } })) as any });
    quickCopyIncomingTalk(uuid, undefined, undefined, d);
    expect(d.showNotification).toHaveBeenCalledWith('talksAlreadyCopied', 'info');
    expect(d.emit).not.toHaveBeenCalled();
  });

  it('requests the full talk when not already copied', () => {
    const d = deps();
    quickCopyIncomingTalk('550e8400-e29b-41d4-a716-446655440000', undefined, undefined, d);
    expect(d.emit).toHaveBeenCalledWith('demandFullTalk', expect.objectContaining({ talkId: '550e8400-e29b-41d4-a716-446655440000' }));
  });

  it('adds a locally retained answered talk without requiring the old inbox record', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const fullTalk = { id: uuid, title: 'Answered talk', type: 'flow', authorId: 'alice' };
    const d = deps({
      getMyTalks: jest.fn(() => ({
        [uuid]: { talkId: uuid, title: 'Answered talk', type: 'flow', role: 'answered', fullTalk },
      })) as any,
    });

    quickCopyIncomingTalk(uuid, `answered:${uuid}`, undefined, d);

    expect(d.emit).not.toHaveBeenCalled();
    expect(d.saveMyTalk).toHaveBeenCalledWith(expect.objectContaining({
      talkId: uuid,
      role: 'copied',
      fullTalk,
    }));
    expect(d.showNotification).toHaveBeenCalledWith('talksCopiedToList', 'success');
  });

  it('once resolved: saves a role:"copied" entry with deduped sender ids from the cluster, notifies, refreshes', () => {
    const d = deps();
    const cluster = { senders: { a: { senderId: 'u1' }, b: { senderId: 'u1' }, c: { senderId: 'u2' } } };
    quickCopyIncomingTalk('550e8400-e29b-41d4-a716-446655440000', undefined, cluster, d);
    const callback = ((d.emit as jest.Mock).mock.calls[0][1] as any).callback;
    const fullTalk = { id: 't1', title: 'My Talk', type: 'flow' };
    callback(fullTalk);

    expect(d.saveMyTalk).toHaveBeenCalledWith(
      expect.objectContaining({ talkId: 't1', title: 'My Talk', type: 'flow', role: 'copied', fullTalk, senders: ['u1', 'u2'] }),
    );
    expect(d.showNotification).toHaveBeenCalledWith('talksCopiedToList', 'success');
    expect(d.refreshTalksList).toHaveBeenCalledTimes(1);
  });

  it('omits senders entirely when the cluster has none', () => {
    const d = deps();
    quickCopyIncomingTalk('550e8400-e29b-41d4-a716-446655440000', undefined, undefined, d);
    const callback = ((d.emit as jest.Mock).mock.calls[0][1] as any).callback;
    callback({ id: 't1', title: 'T', type: 'flow' });
    const saved = (d.saveMyTalk as jest.Mock).mock.calls[0][0];
    expect(saved.senders).toBeUndefined();
  });

  it('shows an error and does not save when the resolved full talk is null', () => {
    const d = deps();
    quickCopyIncomingTalk('550e8400-e29b-41d4-a716-446655440000', undefined, undefined, d);
    const callback = ((d.emit as jest.Mock).mock.calls[0][1] as any).callback;
    callback(null);
    expect(d.showNotification).toHaveBeenCalledWith('talksCouldNotLoad', 'error');
    expect(d.saveMyTalk).not.toHaveBeenCalled();
  });
});

describe('uncopyIncomingTalk', () => {
  const deps = () => ({ showNotification: jest.fn(), t, refreshTalksList: jest.fn() });
  // My Talks live in the device core's view (OPEN-91 P3); seeds still go in as the old blob.
  const stored = () => getMyTalks();
  beforeEach(() => { localStorage.clear(); resetAnswerHistoryForTests(); resetAnswerHistoryForTests(); });

  it('turns an answered copy back into answered history, keeping its answers', () => {
    localStorage.setItem('myTalks', JSON.stringify({ t1: { talkId: 't1', role: 'copied', completedAnswers: [{ questionId: 'q1', answerId: 'yes' }] } }));
    const d = deps();
    uncopyIncomingTalk('t1', d);
    expect(stored().t1.role).toBe('answered');
    expect(stored().t1.completedAnswers).toHaveLength(1);
    expect(d.refreshTalksList).toHaveBeenCalled();
  });

  it('drops a copy made before answering', () => {
    localStorage.setItem('myTalks', JSON.stringify({ t1: { talkId: 't1', role: 'copied' } }));
    uncopyIncomingTalk('t1', deps());
    expect(stored()).toEqual({});
  });

  it('leaves created and answered rows alone', () => {
    for (const role of ['created', 'answered']) {
      localStorage.setItem('myTalks', JSON.stringify({ t1: { talkId: 't1', role } }));
      const d = deps();
      uncopyIncomingTalk('t1', d);
      expect(stored().t1.role).toBe(role);
      expect(d.refreshTalksList).not.toHaveBeenCalled();
    }
  });
});
