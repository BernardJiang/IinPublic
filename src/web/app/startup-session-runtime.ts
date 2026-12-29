import type { User } from '../../shared/types';

const CACHED_USER_STORAGE = 'iinpublic_cached_user_v1';
export const DEVICE_LOCAL_CACHED_USER_PATH = 'device-local/cached-user';

/** Every field of `user` as text, to see later which of them changed. */
export function userFields(user: User): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(user).map(([key, value]) => [key, JSON.stringify(value)]));
}

/**
 * `read` is my record as it was asked for when the app started; `now` is me at this moment. What I
 * changed in between stays: a new name used to be replaced by the old one when this read took longer
 * than the rename (BUG-43).
 */
export function withChangesSince(asked: Record<string, string | undefined>, now: User, read: User): User {
  const result: Record<string, unknown> = { ...read };
  const mine = now as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(asked), ...Object.keys(mine)])) {
    if (JSON.stringify(mine[key]) === asked[key]) continue;
    if (mine[key] === undefined) delete result[key];
    else result[key] = mine[key];
  }
  return result as unknown as User;
}

type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;

export interface StartupSessionRuntimePorts {
  storage: StoragePort;
  durableMirrorReady(): boolean;
  readMirror(path: string): Promise<unknown>;
  writeMirror(path: string, value: unknown): Promise<unknown>;
  now?(): number;
}

/** Owns startup serialization and the crash-resistant local session cache. */
/** How long a Talk made during start-up waits for the user (start-up's hub reads are bounded below this). */
const USER_INITIALIZATION_WAIT_MS = 20_000;

export class StartupSessionRuntime {
  // Declared before `initialized`: its initializer sets this, and a later field would overwrite it.
  private settleInitialized!: () => void;
  /** Settles when start-up's user initialization has finished (made a user or failed). */
  private readonly initialized = new Promise<void>((resolve) => { this.settleInitialized = resolve; });

  constructor(private readonly ports: StartupSessionRuntimePorts) {}

  async initializeOnce<T>(nativeNodePresent: boolean, initialize: () => Promise<T>): Promise<T> {
    try {
      if (!nativeNodePresent && typeof navigator !== 'undefined' && navigator.locks) {
        return await navigator.locks.request('iinpublic-device-user-initialization', initialize);
      }
      return await initialize();
    } finally {
      this.settleInitialized();
    }
  }

  /** Resolves once user initialization has finished, or after `timeoutMs`. */
  async whenInitialized(timeoutMs = USER_INITIALIZATION_WAIT_MS): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([this.initialized, new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
    } finally { clearTimeout(timer); }
  }

  async readNewestCachedUser(expectedUserId: string): Promise<User | null> {
    let mirrored: string | null = null;
    if (this.ports.durableMirrorReady()) {
      try {
        const node = await this.ports.readMirror(DEVICE_LOCAL_CACHED_USER_PATH);
        mirrored = node && typeof node === 'object' && typeof (node as { json?: unknown }).json === 'string'
          ? (node as { json: string }).json
          : null;
      } catch { /* local cache remains usable */ }
    }
    let local: string | null = null;
    try { local = this.ports.storage.getItem(CACHED_USER_STORAGE); } catch { /* storage blocked */ }
    const newest = this.cachedAt(mirrored) > this.cachedAt(local) ? mirrored : local;
    if (newest && newest !== local) {
      try { this.ports.storage.setItem(CACHED_USER_STORAGE, newest); } catch { /* best effort */ }
    }
    return this.parseCachedUser(expectedUserId, newest);
  }

  writeCachedUser(user: User): void {
    if (!user?.id || typeof user.stageName !== 'string' || !user.stageName) return;
    const json = JSON.stringify({ ...user, cachedAt: this.ports.now?.() ?? Date.now() });
    try { this.ports.storage.setItem(CACHED_USER_STORAGE, json); } catch { /* best effort */ }
    if (this.ports.durableMirrorReady()) {
      void this.ports.writeMirror(DEVICE_LOCAL_CACHED_USER_PATH, { json }).catch(() => undefined);
    }
  }

  private cachedAt(raw: string | null): number {
    try { return raw ? Number(JSON.parse(raw)?.cachedAt) || 0 : -1; } catch { return -1; }
  }

  private parseCachedUser(expectedUserId: string, raw: string | null): User | null {
    try {
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      delete parsed.cachedAt;
      if (!parsed || parsed.id !== expectedUserId || typeof parsed.stageName !== 'string' || !parsed.stageName) return null;
      if (typeof parsed.createdAt === 'string') parsed.createdAt = new Date(parsed.createdAt);
      if (typeof parsed.lastActive === 'string') parsed.lastActive = new Date(parsed.lastActive);
      return parsed as User;
    } catch { return null; }
  }
}
