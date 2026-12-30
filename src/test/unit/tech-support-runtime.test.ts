import type { User } from '../../shared/types';
import { TECHSUPPORT_ROOT_USER_ID } from '../../shared/techsupport';
import { TechSupportRuntime, type TechSupportRuntimePorts } from '../../web/app/tech-support-runtime';

const user = (id = 'user-1'): User => ({ id, stageName: id === TECHSUPPORT_ROOT_USER_ID ? 'TechSupport' : 'Pat' } as unknown as User);

const ports = (current = user(), overrides: Partial<TechSupportRuntimePorts> = {}) => {
  const value: TechSupportRuntimePorts = {
    currentUser: () => current,
    locale: () => 'en',
    persistConversation: jest.fn(),
    addConversation: jest.fn(),
    upsertGreeting: jest.fn(async () => undefined),
    conversation: jest.fn(),
    updatePreview: jest.fn(),
    notificationsMuted: () => false,
    notify: jest.fn(),
    now: () => new Date('2026-01-02T03:04:05.000Z'),
    ...overrides,
  };
  return value;
};

describe('TechSupportRuntime', () => {
  it('materializes the same deterministic support thread for the ordinary user', () => {
    const host = ports();
    const runtime = new TechSupportRuntime(host);

    expect(runtime.ensureConversation()).toBe(`conv_support_${TECHSUPPORT_ROOT_USER_ID}_user-1`);
    expect(host.persistConversation).toHaveBeenCalledWith(expect.objectContaining({ ordinaryUserId: 'user-1' }));
    expect(host.addConversation).toHaveBeenCalledWith(expect.objectContaining({
      otherUserId: TECHSUPPORT_ROOT_USER_ID,
      supportChannel: true,
      transportMode: 'star-gun',
    }));
  });

  it('uses the ordinary peer id when the operator opens the same thread', () => {
    const host = ports(user(TECHSUPPORT_ROOT_USER_ID));
    const runtime = new TechSupportRuntime(host);

    expect(runtime.ensureConversation('user-1', 'Pat')).toBe(`conv_support_${TECHSUPPORT_ROOT_USER_ID}_user-1`);
    expect(host.addConversation).toHaveBeenCalledWith(expect.objectContaining({
      otherUserId: 'user-1',
      otherUserName: 'Pat',
    }));
  });

  it('bootstraps the signed greeting once per session', async () => {
    const host = ports();
    const runtime = new TechSupportRuntime(host);

    await runtime.ensureBootstrap();
    await runtime.ensureBootstrap();

    expect(host.upsertGreeting).toHaveBeenCalledTimes(1);
    expect(host.updatePreview).toHaveBeenCalledWith(
      `conv_support_${TECHSUPPORT_ROOT_USER_ID}_user-1`,
      expect.stringContaining('Pat'),
      '2026-01-02T03:04:05.000Z',
    );
    expect(host.notify).toHaveBeenCalledTimes(1);
  });

  it('leaves the greeting at the head of a chat that has gone on, at the next start', async () => {
    const chat = { createdAt: '2025-12-24T08:00:00.000Z', lastMessage: 'the answer to my question' };
    const host = ports(user(), { conversation: () => chat });
    const runtime = new TechSupportRuntime(host);

    await runtime.ensureBootstrap();

    expect(host.upsertGreeting).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ timestamp: chat.createdAt }));
    expect(host.updatePreview).not.toHaveBeenCalled();
    expect(host.notify).not.toHaveBeenCalled();
  });

  it('greets by the new name after a rename, in the list too as long as nothing else was written', async () => {
    const chat: { createdAt: string; lastMessage: string | null } = { createdAt: '2025-12-24T08:00:00.000Z', lastMessage: null };
    const current = user();
    const host = ports(current, { conversation: () => chat, updatePreview: jest.fn((_id, text) => { chat.lastMessage = text; }) });
    const runtime = new TechSupportRuntime(host);
    await runtime.renderGreeting({ notify: false });
    expect(host.upsertGreeting).not.toHaveBeenCalled();
    await runtime.ensureBootstrap();
    (current as { stageName: string }).stageName = 'Quinn';
    await runtime.renderGreeting({ notify: false });
    expect(chat.lastMessage).toContain('Quinn');
    chat.lastMessage = 'my question';
    await runtime.renderGreeting({ notify: false });
    expect(chat.lastMessage).toBe('my question');
  });
});
