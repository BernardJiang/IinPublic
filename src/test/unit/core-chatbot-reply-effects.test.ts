import {
  ChatbotReplyEffects,
  type ChatbotDecisionWithAnswers,
  type ChatbotReplyEffectsPorts,
  type ChatbotReplyParams,
} from '../../core/chatbot-reply-effects';
import { buildTalkIdentityKey } from '../../shared/cid';

const params: ChatbotReplyParams = {
  talkId: 'talk-1',
  talkData: { questions: [{ id: 'q1' }] },
  authorId: 'author-1',
  authorName: 'Author',
};

function ports(overrides: Partial<ChatbotReplyEffectsPorts> = {}): ChatbotReplyEffectsPorts {
  return {
    currentUserId: jest.fn(() => 'me'),
    decide: jest.fn(async (): Promise<ChatbotDecisionWithAnswers> => ({ act: 'answer', contentId: 'content-1', answers: [{ questionId: 'q1', answerId: 'a1' }] })),
    recordPass: jest.fn(),
    resolveAnswers: jest.fn(async (_params, answers) => answers),
    submitAnswer: jest.fn(),
    classifyOutcome: jest.fn(async () => 'match'),
    recordAnswer: jest.fn(),
    incomingRows: jest.fn(async () => []),
    talkBody: jest.fn(async () => null),
    schedule: jest.fn(),
    onEvent: jest.fn(),
    onFailure: jest.fn(),
    ...overrides,
  };
}

describe('ChatbotReplyEffects', () => {
  it('records a passed tag locally without sending a response', async () => {
    const host = ports({ decide: jest.fn(async (): Promise<ChatbotDecisionWithAnswers> => ({ act: 'pass', contentId: 'content-1' })) });
    const effects = new ChatbotReplyEffects(host);

    await expect(effects.reply(params)).resolves.toBe('passed');
    expect(effects.isHandled(params.talkId, params.authorId, params.talkData)).toBe(true);
    expect(host.recordPass).toHaveBeenCalledWith(params);
    expect(host.submitAnswer).not.toHaveBeenCalled();
  });

  it('owns one bounded retry timer per talk/author revision', async () => {
    const scheduled: Array<() => void> = [];
    const host = ports({
      decide: jest.fn(async (): Promise<ChatbotDecisionWithAnswers> => ({ act: 'wait', contentId: 'content-1' })),
      schedule: jest.fn((task) => { scheduled.push(task); }),
    });
    const effects = new ChatbotReplyEffects(host, {
      fastRetries: 1,
      slowRetries: 1,
      fastDelayMs: 10,
      slowDelayMs: 20,
    });

    await expect(effects.reply(params)).resolves.toBe('waiting');
    await expect(effects.reply(params)).resolves.toBe('waiting');
    expect(host.schedule).toHaveBeenCalledTimes(1);
    expect(host.schedule).toHaveBeenLastCalledWith(expect.any(Function), 10);

    scheduled.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    expect(host.schedule).toHaveBeenLastCalledWith(expect.any(Function), 20);
  });

  it('marks before dispatch and releases the pair when no usable answer exists', async () => {
    const host = ports({ resolveAnswers: jest.fn(async () => null) });
    const effects = new ChatbotReplyEffects(host);

    await expect(effects.reply(params)).resolves.toBe('failed');
    expect(effects.isHandled(params.talkId, params.authorId, params.talkData)).toBe(false);
    expect(host.submitAnswer).not.toHaveBeenCalled();
  });

  it('submits, classifies and records a reusable answer in order', async () => {
    const order: string[] = [];
    const answers = [{ questionId: 'q1', answerId: 'a1' }];
    const host = ports({
      resolveAnswers: jest.fn(async () => { order.push('resolve'); return answers; }),
      submitAnswer: jest.fn(() => { order.push('submit'); }),
      classifyOutcome: jest.fn(async () => { order.push('classify'); return 'mismatch'; }),
      recordAnswer: jest.fn(() => { order.push('record'); }),
    });
    const effects = new ChatbotReplyEffects(host);

    await expect(effects.reply(params)).resolves.toBe('answered');
    expect(order).toEqual(['resolve', 'submit', 'classify', 'record']);
    expect(host.recordAnswer).toHaveBeenCalledWith(params, answers, 'mismatch');
  });

  it.each(['rejected', 'incomplete'] as const)('keeps an answer retryable when submission is %s', async (failure) => {
    const host = ports({
      submitAnswer: failure === 'rejected'
        ? jest.fn(async () => { throw new Error('unavailable'); })
        : jest.fn(async () => false),
    });
    const effects = new ChatbotReplyEffects(host);
    // A throw (a storage stall) is tried again later; a refusal is not.
    await expect(effects.reply(params)).resolves.toBe(failure === 'rejected' ? 'waiting' : 'failed');
    expect(effects.isHandled(params.talkId, params.authorId, params.talkData)).toBe(false);
    expect(host.recordAnswer).not.toHaveBeenCalled();
    expect(host.schedule).toHaveBeenCalledTimes(failure === 'rejected' ? 1 : 0);
  });

  it('answers on a later try after a submission threw in a storage stall', async () => {
    const scheduled: Array<{ task: () => void; delayMs: number }> = [];
    let calls = 0;
    const host = ports({
      submitAnswer: jest.fn(async () => { calls += 1; if (calls < 3) throw new Error('storage did not answer'); }),
      schedule: jest.fn((task, delayMs) => { scheduled.push({ task, delayMs }); }),
    });
    const effects = new ChatbotReplyEffects(host, { failureDelaysMs: [10, 20, 30] });

    await expect(effects.reply(params)).resolves.toBe('waiting');
    expect(scheduled.map((s) => s.delayMs)).toEqual([10]);
    scheduled[0]!.task();
    await new Promise((resolve) => setImmediate(resolve));
    expect(scheduled.map((s) => s.delayMs)).toEqual([10, 20]);
    scheduled[1]!.task();
    await new Promise((resolve) => setImmediate(resolve));
    expect(host.submitAnswer).toHaveBeenCalledTimes(3);
    expect(host.recordAnswer).toHaveBeenCalledTimes(1);
    expect(effects.isHandled(params.talkId, params.authorId, params.talkData)).toBe(true);
    expect(scheduled).toHaveLength(2);
  });

  it('gives up after the last retry delay and says so', async () => {
    const scheduled: Array<() => void> = [];
    const host = ports({
      submitAnswer: jest.fn(async () => { throw new Error('storage did not answer'); }),
      schedule: jest.fn((task) => { scheduled.push(task); }),
    });
    const effects = new ChatbotReplyEffects(host, { failureDelaysMs: [10, 20] });

    await expect(effects.reply(params)).resolves.toBe('waiting');
    scheduled[0]!();
    await new Promise((resolve) => setImmediate(resolve));
    scheduled[1]!();
    await new Promise((resolve) => setImmediate(resolve));
    expect(host.submitAnswer).toHaveBeenCalledTimes(3);
    expect(scheduled).toHaveLength(2);
    expect(host.onEvent).toHaveBeenLastCalledWith({ type: 'gave-up', talkId: 'talk-1', authorId: 'author-1', tries: 3 });
  });

  it('answers matching starter-tag senders from live host rows', async () => {
    const starter = { type: 'tag', tag: 'cats', questions: [{ id: 'q1', text: 'Cats?' }] };
    const identityKey = buildTalkIdentityKey(starter);
    const host = ports({
      incomingRows: jest.fn(async () => [{
        identityKey,
        senders: {
          one: { senderId: 'author-1', senderName: 'Author', lastTalkId: 'talk-1' },
          self: { senderId: 'me', senderName: 'Me', lastTalkId: 'talk-self' },
        },
      }]),
      talkBody: jest.fn(async () => ({ ...starter })),
    });

    await expect(new ChatbotReplyEffects(host).answerSendersOfStarterTag(starter)).resolves.toBe(1);
    expect(host.talkBody).toHaveBeenCalledTimes(1);
    expect(host.submitAnswer).toHaveBeenCalledTimes(1);
  });
});
