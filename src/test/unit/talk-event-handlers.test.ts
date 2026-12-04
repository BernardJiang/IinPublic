/** @jest-environment jsdom */
import { registerTalkEventHandlers } from '../../web/app/talk-event-handlers';

describe('registerTalkEventHandlers', () => {
  it('registers the complete Talk command surface', () => {
    const names: string[] = [];
    const ui = { on: (name: string) => names.push(name) };
    registerTalkEventHandlers({
      ui: ui as any,
      talks: {} as any,
      currentUser: () => undefined,
      authorLocation: () => undefined,
      publishMediaFile: jest.fn(),
      pinAttachments: jest.fn(),
      broadcastCreated: jest.fn(),
      emitLedger: jest.fn(),
      exchangeCurrentList: jest.fn(),
      schedulePublishedExchange: jest.fn(),
      retractTalk: jest.fn(),
      resolveFullTalk: jest.fn(),
      loadFullTalkByIdentity: jest.fn(),
      refreshIncoming: jest.fn(),
      applyStats: jest.fn(),
      completeTalk: jest.fn(),
      syncBackgroundAgent: jest.fn(),
    });
    expect(names).toEqual([
      'sendTalkToUser', 'createTalk', 'finalizeCaptureSession', 'updateTalk', 'withdrawTalk',
      'publishTalk', 'retractTalk', 'demandFullTalk', 'demandFullTalkByIdentity', 'loadTalkForEdit',
      'needIncomingTalkClusters', 'needTalkStats', 'talkCompleted', 'answerQuestion',
    ]);
  });
});

describe('createTalk during start-up (responsiveness/04)', () => {
  function setup(options: { waitForCurrentUser?: () => Promise<any> }) {
    const handlers: Record<string, (data: any) => Promise<void>> = {};
    const ui = {
      on: (name: string, fn: any) => { handlers[name] = fn; },
      showNotification: jest.fn(),
      formatTalkCreated: () => 'created',
      formatTalkCreateFailed: (m: string) => `failed ${m}`,
      saveCreatedTalk: jest.fn(),
      maybeShowPreSendSafetyToast: jest.fn(),
    };
    const talks = { createTalk: jest.fn(async (t: any) => ({ id: 't1', title: t.title, type: 'tag', language: 'en', ...t })) };
    registerTalkEventHandlers({
      ui: ui as any,
      talks: talks as any,
      currentUser: () => undefined,
      ...(options.waitForCurrentUser ? { waitForCurrentUser: options.waitForCurrentUser } : {}),
      authorLocation: () => undefined,
      publishMediaFile: jest.fn(),
      pinAttachments: jest.fn(),
      broadcastCreated: jest.fn(() => true),
      emitLedger: jest.fn(),
      exchangeCurrentList: jest.fn(),
      schedulePublishedExchange: jest.fn(),
      retractTalk: jest.fn(),
      resolveFullTalk: jest.fn(),
      loadFullTalkByIdentity: jest.fn(),
      refreshIncoming: jest.fn(),
      applyStats: jest.fn(),
      completeTalk: jest.fn(),
      syncBackgroundAgent: jest.fn(),
    });
    return { create: handlers.createTalk!, ui, talks };
  }

  it('waits for start-up to make the user, then saves the Talk', async () => {
    let makeUser!: (u: any) => void;
    const userMade = new Promise((resolve) => { makeUser = resolve; });
    const { create, ui, talks } = setup({ waitForCurrentUser: () => userMade });
    const done = create({ title: 'Made during boot', isPublic: false });
    await Promise.resolve();
    expect(talks.createTalk).not.toHaveBeenCalled();
    makeUser({ id: 'u1', stageName: 'U' });
    await done;
    expect(talks.createTalk).toHaveBeenCalledWith(expect.objectContaining({ title: 'Made during boot', authorId: 'u1' }));
    expect(ui.saveCreatedTalk).toHaveBeenCalled();
  });

  it('still says so when start-up never makes a user', async () => {
    const { create, ui, talks } = setup({ waitForCurrentUser: async () => undefined });
    await create({ title: 'x' });
    expect(talks.createTalk).not.toHaveBeenCalled();
    expect(ui.showNotification).toHaveBeenCalledWith('failed Current user is unavailable', 'error');
  });
});
