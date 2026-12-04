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
    conversationPreview: jest.fn(),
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
});
