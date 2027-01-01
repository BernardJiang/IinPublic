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
      retractTalk: jest.fn(), offerAttachments: jest.fn(),
      resolveFullTalk: jest.fn(),
      loadFullTalkByIdentity: jest.fn(),
      refreshIncoming: jest.fn(),
      applyStats: jest.fn(),
      readResultActivity: jest.fn(),
      completeTalk: jest.fn(),
      syncBackgroundAgent: jest.fn(),
    });
    expect(names).toEqual([
      'sendTalkToUser', 'createTalk', 'seedStarterTalks', 'finalizeCaptureSession', 'updateTalk', 'withdrawTalk',
      'publishTalk', 'retractTalk', 'demandFullTalk', 'demandFullTalkByIdentity', 'loadTalkForEdit',
      'needIncomingTalkClusters', 'needTalkStats', 'needTalkResultActivity', 'needDashboardActivity', 'needTalkResultRevision', 'talkCompleted', 'answerQuestion',
    ]);
  });
});

describe('Talk creation commands', () => {
  function setup(options: { currentUser?: () => any; waitForCurrentUser?: () => Promise<any> }) {
    const handlers: Record<string, (data: any) => Promise<void>> = {};
    const ui = {
      on: (name: string, fn: any) => { handlers[name] = fn; },
      showNotification: jest.fn(),
      formatTalkCreated: () => 'created',
      formatCaptureTalkCreated: () => 'captured',
      formatTalkCreateFailed: (m: string) => `failed ${m}`,
      saveCreatedTalk: jest.fn(),
      maybeShowPreSendSafetyToast: jest.fn(),
    };
    const talks = { createTalk: jest.fn(async (t: any) => ({ id: 't1', title: t.title, type: 'tag', language: 'en', ...t })) };
    registerTalkEventHandlers({
      ui: ui as any,
      talks: talks as any,
      currentUser: options.currentUser ?? (() => undefined),
      ...(options.waitForCurrentUser ? { waitForCurrentUser: options.waitForCurrentUser } : {}),
      authorLocation: () => undefined,
      publishMediaFile: jest.fn(),
      pinAttachments: jest.fn(),
      broadcastCreated: jest.fn(() => true),
      emitLedger: jest.fn(),
      exchangeCurrentList: jest.fn(),
      schedulePublishedExchange: jest.fn(),
      retractTalk: jest.fn(), offerAttachments: jest.fn(),
      resolveFullTalk: jest.fn(),
      loadFullTalkByIdentity: jest.fn(),
      refreshIncoming: jest.fn(),
      applyStats: jest.fn(),
      readResultActivity: jest.fn(),
      completeTalk: jest.fn(),
      syncBackgroundAgent: jest.fn(),
    });
    return { create: handlers.createTalk!, finalizeCapture: handlers.finalizeCaptureSession!, ui, talks };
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

  it('saves a captured Chinese question with its detected language and Broadcast Off', async () => {
    const { finalizeCapture, ui, talks } = setup({ currentUser: () => ({ id: 'u1', stageName: 'U' }) });
    await finalizeCapture({ conversationId: 'c1', lines: ['你喜欢咖啡吗？喜欢；不喜欢'] });
    expect(talks.createTalk).toHaveBeenCalledWith(expect.objectContaining({
      title: '你喜欢咖啡吗', type: 'flow', language: 'zh', authorId: 'u1',
    }));
    expect(ui.saveCreatedTalk).toHaveBeenCalledWith(expect.objectContaining({ language: 'zh' }), {
      selfAnswers: [], isPublic: false,
    });
  });
});

describe('seedStarterTalks (spec §12.4)', () => {
  beforeEach(() => localStorage.clear());

  it('makes each starter Talk as the user\'s own Talk with Broadcast Off, then notes their ids', async () => {
    const { starterTalkDrafts, seededStarterTalkIds } = await import('../../web/ui/starter-talk-seeds');
    const handlers: Record<string, (data: any) => Promise<void>> = {};
    const ui = { on: (name: string, fn: any) => { handlers[name] = fn; }, saveCreatedTalk: jest.fn(), showNotification: jest.fn() };
    let n = 0;
    const talks = { createTalk: jest.fn(async (t: any) => ({ ...t, id: `starter-${++n}` })) };
    const broadcastCreated = jest.fn(() => true);
    registerTalkEventHandlers({
      ui: ui as any, talks: talks as any, currentUser: () => ({ id: 'u1', stageName: 'U' }) as any,
      // The device's position at first launch (likely home) must not go into a starter Talk.
      authorLocation: () => ({ latitude: 32.7157, longitude: -117.1611 }), publishMediaFile: jest.fn(), pinAttachments: jest.fn(), broadcastCreated,
      emitLedger: jest.fn(), exchangeCurrentList: jest.fn(), schedulePublishedExchange: jest.fn(), retractTalk: jest.fn(), offerAttachments: jest.fn(),
      resolveFullTalk: jest.fn(), loadFullTalkByIdentity: jest.fn(), refreshIncoming: jest.fn(), applyStats: jest.fn(),
      readResultActivity: jest.fn(),
      completeTalk: jest.fn(), syncBackgroundAgent: jest.fn(),
    });
    const drafts = starterTalkDrafts('en');
    await handlers.seedStarterTalks!({ userId: 'u1', drafts });

    expect(talks.createTalk).toHaveBeenCalledTimes(drafts.length);
    for (const call of talks.createTalk.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({ authorId: 'u1' }));
      expect(call[0]).not.toHaveProperty('authorLocation');
    }
    expect(ui.saveCreatedTalk).toHaveBeenCalledTimes(drafts.length);
    for (const call of ui.saveCreatedTalk.mock.calls) expect(call[1]).toEqual({ selfAnswers: [], isPublic: false });
    // Nothing is sent, and nothing announces it.
    expect(broadcastCreated).not.toHaveBeenCalled();
    expect(ui.showNotification).not.toHaveBeenCalled();
    expect(seededStarterTalkIds('u1')).toEqual(drafts.map((_, i) => `starter-${i + 1}`));

    // Each one is noted as soon as it is made, so an app closed half-way goes on from there.
    talks.createTalk.mockImplementation(async (t: any) => { if (++n > drafts.length + 3) throw new Error('the page went away'); return { ...t, id: `starter-${n}` }; });
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await handlers.seedStarterTalks!({ userId: 'u1', made: ['before'], drafts });
    error.mockRestore();
    expect(seededStarterTalkIds('u1')).toEqual(['before', ...[1, 2, 3].map((i) => `starter-${drafts.length + i}`)]);
    expect(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.endsWith(':u1'))!)!).unfinished).toBe(true);
  });

  it('makes nothing for another identity than the one asked for', async () => {
    const handlers: Record<string, (data: any) => Promise<void>> = {};
    const talks = { createTalk: jest.fn() };
    registerTalkEventHandlers({
      ui: { on: (name: string, fn: any) => { handlers[name] = fn; }, saveCreatedTalk: jest.fn() } as any,
      talks: talks as any, currentUser: () => ({ id: 'u2' }) as any,
      authorLocation: () => undefined, publishMediaFile: jest.fn(), pinAttachments: jest.fn(), broadcastCreated: jest.fn(),
      emitLedger: jest.fn(), exchangeCurrentList: jest.fn(), schedulePublishedExchange: jest.fn(), retractTalk: jest.fn(), offerAttachments: jest.fn(),
      resolveFullTalk: jest.fn(), loadFullTalkByIdentity: jest.fn(), refreshIncoming: jest.fn(), applyStats: jest.fn(),
      readResultActivity: jest.fn(),
      completeTalk: jest.fn(), syncBackgroundAgent: jest.fn(),
    });
    await handlers.seedStarterTalks!({ userId: 'u1', drafts: [{ title: 'x' }] });
    expect(talks.createTalk).not.toHaveBeenCalled();
  });
});
