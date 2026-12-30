import type { User } from '../../shared/types';
import { StartupSessionRuntime, userFields, withChangesSince, type StartupSessionRuntimePorts } from '../../web/app/startup-session-runtime';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
};

describe('StartupSessionRuntime', () => {
  const bareRuntime = () => new StartupSessionRuntime({
    storage: memoryStorage(), durableMirrorReady: () => false, readMirror: async () => null, writeMirror: async () => undefined,
  });

  it('whenInitialized waits for user initialization to finish, even when it fails (responsiveness/04)', async () => {
    const runtime = bareRuntime();
    let finished = false;
    const waiting = runtime.whenInitialized(60_000).then(() => { finished = true; });
    let fail!: (error: Error) => void;
    const init = runtime.initializeOnce(true, () => new Promise<void>((_, reject) => { fail = reject; }));
    await Promise.resolve();
    expect(finished).toBe(false);
    fail(new Error('hub down'));
    await expect(init).rejects.toThrow('hub down');
    await waiting;
    expect(finished).toBe(true);
  });

  it('whenInitialized gives up after its timeout when start-up never finishes', async () => {
    await expect(bareRuntime().whenInitialized(5)).resolves.toBeUndefined();
  });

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

describe('my record arrives after I changed something (BUG-43)', () => {
  const saved = { id: 'me', stageName: 'User1', languages: ['en'], blockedUserIds: ['spam'], headshot: 'old' } as unknown as User;

  it('keeps what I changed meanwhile and takes the rest from the record', () => {
    const asked = userFields(saved);
    const now = { ...saved, stageName: 'Jerry', blockedUserIds: ['spam', 'rude'] } as User;
    const read = { ...saved, languages: ['en', 'zh'], interests: [{ name: 'Tea' }] } as unknown as User;
    expect(withChangesSince(asked, now, read)).toMatchObject({
      stageName: 'Jerry', blockedUserIds: ['spam', 'rude'], languages: ['en', 'zh'], interests: [{ name: 'Tea' }],
    });
  });

  it('works when the user object itself was changed in place, and when a field was removed', () => {
    const me = { ...saved };
    const asked = userFields(me);
    me.stageName = 'Jerry';
    delete (me as Partial<User>).headshot;
    const result = withChangesSince(asked, me, { ...saved });
    expect(result.stageName).toBe('Jerry');
    expect(result).not.toHaveProperty('headshot');
  });

  it('takes the record as it is when nothing changed', () => {
    expect(withChangesSince(userFields(saved), { ...saved }, { ...saved, stageName: 'Renamed on my other phone' }).stageName)
      .toBe('Renamed on my other phone');
  });
});
