import { AppLifecycleRuntime, type AppLifecycleRuntimePorts } from '../../web/app/app-lifecycle-runtime';
import { loadConnectivitySettings } from '../../web/ui/connectivity-settings';

const ports = (overrides: Partial<AppLifecycleRuntimePorts> = {}) => {
  const value: AppLifecycleRuntimePorts = {
    session: () => ({ userId: 'user-1', roomId: 'room-1' }),
    setStatus: jest.fn(),
    nearbyActive: () => false,
    startNearby: jest.fn(),
    stopNearby: jest.fn(),
    resumeRoomConnections: jest.fn(),
    announceMembership: jest.fn(),
    pullMembers: jest.fn(),
    recoverDurableWork: jest.fn(),
    syncBackgroundAgent: jest.fn(),
    replayBackgroundEvents: jest.fn(),
    lockIdentity: jest.fn(),
    cleanupTimers: jest.fn(),
    leavePeerRoom: jest.fn(),
    leaveChatroom: jest.fn(),
    log: jest.fn(),
    ...overrides,
  };
  return value;
};

describe('AppLifecycleRuntime', () => {
  it('recovers foreground connectivity and durable work as one policy', () => {
    const host = ports();
    new AppLifecycleRuntime(host).recoverForeground();

    expect(host.setStatus).toHaveBeenCalledWith('user-1', 'online');
    // Nearby restarts on foreground only in 'while-open' mode: the default here, but 'always' in
    // a phone's WebView, where the Android service keeps Nearby running (90d84e37).
    expect(host.startNearby).toHaveBeenCalledTimes(loadConnectivitySettings().nearbyMode === 'while-open' ? 1 : 0);
    expect(host.resumeRoomConnections).toHaveBeenCalledTimes(1);
    expect(host.pullMembers).toHaveBeenCalledWith('room-1');
    expect(host.recoverDurableWork).toHaveBeenCalledTimes(1);
    expect(host.replayBackgroundEvents).toHaveBeenCalledTimes(1);
  });

  it('does no session work when logged out', () => {
    const host = ports({ session: () => null });
    const runtime = new AppLifecycleRuntime(host);
    runtime.recoverForeground();
    runtime.enterBackground();

    expect(host.setStatus).not.toHaveBeenCalled();
    expect(host.recoverDurableWork).not.toHaveBeenCalled();
  });

  it('centralizes unload cleanup and offline presence', () => {
    const host = ports();
    new AppLifecycleRuntime(host).beforeUnload();

    expect(host.lockIdentity).toHaveBeenCalledTimes(1);
    expect(host.cleanupTimers).toHaveBeenCalledTimes(1);
    expect(host.leavePeerRoom).toHaveBeenCalledTimes(1);
    expect(host.leaveChatroom).toHaveBeenCalledWith('room-1', 'user-1');
    expect(host.setStatus).toHaveBeenCalledWith('user-1', 'offline');
  });
});
