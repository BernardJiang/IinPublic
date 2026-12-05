/** @jest-environment jsdom */

import { displayIncomingTalk, notifyIfChatbotFailed, notifyNativeWhileHidden } from '../../web/ui/incoming-talk-notification';

const tf = (key: string, vars: Record<string, string | number>): string => `${key}(${JSON.stringify(vars)})`;

function deps(overrides: Partial<Parameters<typeof displayIncomingTalk>[1]> = {}) {
  return {
    showNotification: jest.fn(),
    tf,
    flashMemberForNewTalk: jest.fn(),
    refreshTalksListIfActive: jest.fn(),
    ...overrides,
  };
}

function talk(overrides: Partial<Parameters<typeof displayIncomingTalk>[0]> = {}) {
  return {
    id: 't1',
    title: 'My Talk',
    authorName: 'Alice',
    type: 'flow',
    questionCount: 1,
    timestamp: new Date().toISOString(),
    isOwnTalk: false,
    fullTalk: { authorId: 'u1' },
    ...overrides,
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('displayIncomingTalk', () => {
  it('shows a notification and flashes the author for a talk from someone else', () => {
    const d = deps();
    displayIncomingTalk(talk(), d);
    expect(d.showNotification).toHaveBeenCalledWith(
      tf('newTalkNotification', { name: 'Alice', title: 'My Talk' }),
      'info',
    );
    expect(d.flashMemberForNewTalk).toHaveBeenCalledWith('u1');
  });

  it('does not notify or flash for the user\'s own talk', () => {
    const d = deps();
    displayIncomingTalk(talk({ isOwnTalk: true }), d);
    expect(d.showNotification).not.toHaveBeenCalled();
    expect(d.flashMemberForNewTalk).not.toHaveBeenCalled();
  });

  it('does not flash when the full talk has no authorId', () => {
    const d = deps();
    displayIncomingTalk(talk({ fullTalk: {} }), d);
    expect(d.showNotification).toHaveBeenCalledTimes(1);
    expect(d.flashMemberForNewTalk).not.toHaveBeenCalled();
  });

  it('refreshes the talks list only when the Talks tab is currently active', () => {
    const d = deps();
    displayIncomingTalk(talk(), d);
    expect(d.refreshTalksListIfActive).not.toHaveBeenCalled();

    document.body.innerHTML = '<div id="tab-talks" class="active"></div>';
    displayIncomingTalk(talk(), d);
    expect(d.refreshTalksListIfActive).toHaveBeenCalledTimes(1);
  });

  it('still refreshes the talks list for the user\'s own talk when the Talks tab is active', () => {
    document.body.innerHTML = '<div id="tab-talks" class="active"></div>';
    const d = deps();
    displayIncomingTalk(talk({ isOwnTalk: true }), d);
    expect(d.refreshTalksListIfActive).toHaveBeenCalledTimes(1);
  });
});

describe('native notification while hidden (OPEN-38)', () => {
  const setVisibility = (state: 'hidden' | 'visible') =>
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  afterEach(() => {
    setVisibility('visible');
    delete (window as any).IinPublicNearby;
  });

  it('hands the message (without the leading emoji) to the native shell, which decides', () => {
    const notifyNewActivity = jest.fn();
    (window as any).IinPublicNearby = { notifyNewActivity };
    // Even "visible": an un-paused Android WebView reports visible with the screen off, so the
    // foreground decision belongs to the native side (MainActivity.isInForeground).
    setVisibility('visible');
    notifyNativeWhileHidden('📥 New talk from Tom: Tennis');
    expect(notifyNewActivity).toHaveBeenCalledWith('New talk from Tom: Tennis');
  });

  it('is a no-op without the bridge method (browsers, older builds)', () => {
    setVisibility('hidden');
    expect(() => notifyNativeWhileHidden('x')).not.toThrow();
  });
});

describe('incoming talk the chatbot answers (OPEN-42)', () => {
  it('notifies for failed or rejected automatic responses, but not completed ones', async () => {
    const notify = jest.fn();
    const log = jest.fn();
    const notice = talk({ autoAnsweredByChatbot: true });
    await notifyIfChatbotFailed(Promise.resolve('answered'), notice, notify, log);
    expect(notify).not.toHaveBeenCalled();
    await notifyIfChatbotFailed(Promise.resolve('failed'), notice, notify, log);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ autoAnsweredByChatbot: false }));
    await notifyIfChatbotFailed(Promise.reject(new Error('submit failed')), notice, notify, log);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
    await notifyIfChatbotFailed(Promise.resolve('failed'), { ...notice, silentUpdate: true }, notify, log);
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it('says the chatbot answered it instead of "New talk"', () => {
    const d = deps();
    displayIncomingTalk(talk({ autoAnsweredByChatbot: true }), d);
    expect(d.showNotification).toHaveBeenCalledWith(
      tf('talksAutoAnsweredNotification', { name: 'Alice', title: 'My Talk' }),
      'info',
    );
    expect(d.showNotification).not.toHaveBeenCalledWith(expect.stringContaining('newTalkNotification'), expect.anything());
  });

  it('does not post a native alert for a Talk already answered by the chatbot', () => {
    const notifyNewActivity = jest.fn();
    (window as any).IinPublicNearby = { notifyNewActivity };
    try {
      displayIncomingTalk(talk({ autoAnsweredByChatbot: true }), deps());
      expect(notifyNewActivity).not.toHaveBeenCalled();
      displayIncomingTalk(talk(), deps());
      expect(notifyNewActivity).toHaveBeenCalledTimes(1);
    } finally {
      delete (window as any).IinPublicNearby;
    }
  });
});
