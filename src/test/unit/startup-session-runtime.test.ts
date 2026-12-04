import type { User } from '../../shared/types';
import { StartupSessionRuntime, type StartupSessionRuntimePorts } from '../../web/app/startup-session-runtime';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
};

describe('StartupSessionRuntime', () => {
  it('selects the newest crash-resistant cache and repairs local storage', async () => {
    const storage = memoryStorage();
    storage.setItem('iinpublic_cached_user_v1', JSON.stringify({ id: 'user-1', stageName: 'Old', cachedAt: 10 }));
    const mirror = { json: JSON.stringify({ id: 'user-1', stageName: 'New', cachedAt: 20 }) };
    const runtime = new StartupSessionRuntime({
      storage,
      durableMirrorReady: () => true,
      readMirror: async () => mirror,
      writeMirror: async () => undefined,
    });

    await expect(runtime.readNewestCachedUser('user-1')).resolves.toEqual(expect.objectContaining({ stageName: 'New' }));
    expect(JSON.parse(storage.getItem('iinpublic_cached_user_v1') ?? '{}').stageName).toBe('New');
  });

  it('rejects partial or wrong-identity cache records', async () => {
    const storage = memoryStorage();
    storage.setItem('iinpublic_cached_user_v1', JSON.stringify({ id: 'other', cachedAt: 10 }));
    const runtime = new StartupSessionRuntime({
      storage,
      durableMirrorReady: () => false,
      readMirror: async () => null,
      writeMirror: async () => undefined,
    });

    await expect(runtime.readNewestCachedUser('user-1')).resolves.toBeNull();
  });

  it('writes local and durable copies with the same timestamped record', async () => {
    const storage = memoryStorage();
    const writeMirror = jest.fn(async () => undefined);
    const ports: StartupSessionRuntimePorts = {
      storage,
      durableMirrorReady: () => true,
      readMirror: async () => null,
      writeMirror,
      now: () => 42,
    };
    const runtime = new StartupSessionRuntime(ports);
    runtime.writeCachedUser({ id: 'user-1', stageName: 'Pat' } as unknown as User);
    await Promise.resolve();

    const local = storage.getItem('iinpublic_cached_user_v1');
    expect(JSON.parse(local ?? '{}').cachedAt).toBe(42);
    expect(writeMirror).toHaveBeenCalledWith('device-local/cached-user', { json: local });
  });
});
