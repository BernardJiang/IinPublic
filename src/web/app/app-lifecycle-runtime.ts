import { isLocalOnlyRoomScope } from '../../shared/nearby-rooms';
import { loadConnectivitySettings } from '../ui/connectivity-settings';
import { HostLifecycleHandlers } from './host-lifecycle-handlers';

type Session = { userId: string; roomId?: string };

export interface AppLifecycleRuntimePorts {
  session(): Session | null;
  setStatus(userId: string, status: 'online' | 'away' | 'offline'): void;
  nearbyActive(): boolean;
  startNearby(): void;
  stopNearby(): void;
  resumeRoomConnections(): Promise<unknown> | void;
  announceMembership(): void;
  pullMembers(roomId: string): void;
  recoverDurableWork(): void;
  syncBackgroundAgent(): void;
  replayBackgroundEvents(): Promise<unknown> | void;
  lockIdentity(): Promise<unknown> | void;
  cleanupTimers(): void;
  leavePeerRoom(): void;
  leaveChatroom(roomId: string, userId: string): void;
  log?(message: string, error: unknown): void;
}

/** Owns browser/native lifecycle policy; the composition root supplies platform adapters. */
export class AppLifecycleRuntime {
  constructor(private readonly ports: AppLifecycleRuntimePorts) {}

  register(): void {
    new HostLifecycleHandlers({
      hasSession: () => Boolean(this.ports.session()),
      recoverForeground: () => this.recoverForeground(),
      enterBackground: () => this.enterBackground(),
      beforeUnload: () => this.beforeUnload(),
    }).register();
  }

  recoverForeground(): void {
    const session = this.ports.session();
    if (!session) return;
    this.ports.setStatus(session.userId, 'online');
    if (loadConnectivitySettings().nearbyMode === 'while-open' && !this.ports.nearbyActive()) {
      this.ports.startNearby();
    }
    if (session.roomId && !isLocalOnlyRoomScope(session.roomId)) {
      void Promise.resolve(this.ports.resumeRoomConnections()).catch((error) => {
        this.ports.log?.('Could not refresh room connections after foregrounding', error);
      });
      this.ports.announceMembership();
      this.ports.pullMembers(session.roomId);
    }
    this.ports.recoverDurableWork();
    this.ports.syncBackgroundAgent();
    void this.ports.replayBackgroundEvents();
  }

  enterBackground(): void {
    const session = this.ports.session();
    if (!session) return;
    this.ports.syncBackgroundAgent();
    this.ports.setStatus(session.userId, 'away');
    if (loadConnectivitySettings().nearbyMode === 'while-open') this.ports.stopNearby();
  }

  beforeUnload(): void {
    void this.ports.lockIdentity();
    this.ports.cleanupTimers();
    this.ports.leavePeerRoom();
    const session = this.ports.session();
    if (!session?.roomId) return;
    this.ports.leaveChatroom(session.roomId, session.userId);
    this.ports.setStatus(session.userId, 'offline');
  }
}
