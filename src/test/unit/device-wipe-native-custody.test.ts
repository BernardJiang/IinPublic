/** @jest-environment jsdom */

import { eraseDevice, eraseDeviceStorage } from '../../web/services/device-wipe';

import { channelCoreRequester, eraseNodeCore } from '../../web/services/node-core-link';
import { channelGunTransport, httpGunTransport } from '../../web/services/remote-gun';
import { DeviceChannel, DeviceChannelUnavailable } from '../../web/services/device-channel';

const pair = { pub: 'public', epub: 'epublic', priv: 'private', epriv: 'eprivate' };

function installAndroidBridge(options: { removeFails?: boolean; retainAfterRemove?: boolean } = {}): void {
  let stored: typeof pair | null = { ...pair };
  Object.defineProperty(globalThis, 'IinPublicCustody', {
    configurable: true,
    value: {
      describe: () => '{"version":1,"provider":"android-keystore","available":true,"hardwareBacked":true}',
      read: () => JSON.stringify({ pair: stored }),
      write: () => '{"ok":true}',
      remove: () => {
        if (options.removeFails) return '{"ok":false,"reason":"commit-failed"}';
        if (!options.retainAfterRemove) stored = null;
        return '{"ok":true}';
      },
    },
  });
}

afterEach(() => {
  delete (globalThis as any).IinPublicCustody;
  localStorage.clear();
});

it.each(['blocked', 'failed'])('does not reload when a database deletion is %s', async (state) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const reload = jest.fn();
  jest.useFakeTimers();
  try {
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        deleteDatabase() {
          const request = { error: new Error('database unavailable') } as IDBOpenDBRequest;
          setTimeout(() => {
            if (state === 'blocked') request.onblocked?.(new Event('blocked') as IDBVersionChangeEvent);
            else request.onerror?.(new Event('error'));
          }, 1);
          return request;
        },
      },
    });
    const failure = expect(eraseDevice({ reload })).rejects.toThrow(
      state === 'blocked' ? 'timed out' : 'database unavailable',
    );
    await jest.advanceTimersByTimeAsync(10_001);
    await failure;
    expect(reload).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});

it.each(['never answers', 'refuses'])('erases and starts again when the server %s (BUG-65)', async (server) => {
  const reload = jest.fn();
  const order: string[] = [];
  localStorage.setItem('identity-owned-data', 'present');
  jest.useFakeTimers();
  try {
    const erased = eraseDevice({ reload, takeBackPublic: () => {
      order.push(localStorage.getItem('identity-owned-data') ?? 'gone');
      return server === 'refuses' ? Promise.reject(new Error('503')) : new Promise(() => undefined);
    } });
    await jest.advanceTimersByTimeAsync(3_001);
    await erased;
    expect(order).toEqual(['present']); // my keys were still there to sign with
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0);
  } finally { jest.useRealTimers(); }
});

describe('native custody device wipe', () => {
  it('removes and verifies OS-keystore custody before clearing browser storage', async () => {
    installAndroidBridge();
    localStorage.setItem('identity-owned-data', 'present');
    await eraseDeviceStorage();
    expect(localStorage.length).toBe(0);
    expect(JSON.parse((globalThis as any).IinPublicCustody.read()).pair).toBeNull();
  });

  it('fails closed when the native bridge refuses removal', async () => {
    installAndroidBridge({ removeFails: true });
    localStorage.setItem('identity-owned-data', 'present');
    await expect(eraseDeviceStorage()).rejects.toThrow('Native custody operation failed');
    expect(localStorage.getItem('identity-owned-data')).toBe('present');
  });

  it('fails closed when native custody remains after a claimed successful removal', async () => {
    installAndroidBridge({ retainAfterRemove: true });
    localStorage.setItem('identity-owned-data', 'present');
    await expect(eraseDeviceStorage()).rejects.toThrow('remained after erase');
    expect(localStorage.getItem('identity-owned-data')).toBe('present');
  });
});

describe('embedded node device core wipe (phones, desktop)', () => {
  const token = 't'.repeat(64);
  afterEach(() => {
    delete (window as any).__IINPUBLIC_LOCAL_NODE_TOKEN__;
    delete (globalThis as any).fetch;
  });

  it('asks the node to erase its core with the shell secret before clearing the page (phone-path/23)', async () => {
    (window as any).__IINPUBLIC_LOCAL_NODE_TOKEN__ = token;
    const calls: Array<{ url: string; auth: string | undefined; storedThen: string | null }> = [];
    (globalThis as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, auth: init?.headers?.authorization, storedThen: localStorage.getItem('identity-owned-data') });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    });
    localStorage.setItem('identity-owned-data', 'present');
    await eraseDeviceStorage();
    expect(calls).toEqual([{ url: `${window.location.origin}/api/core/erase`, auth: `Bearer ${token}`, storedThen: 'present' }]);
    expect(localStorage.length).toBe(0);
  });

  it('fails closed, keeping the page as it was, when the node does not confirm', async () => {
    (window as any).__IINPUBLIC_LOCAL_NODE_TOKEN__ = token;
    (globalThis as any).fetch = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: 'disk busy' }) }));
    localStorage.setItem('identity-owned-data', 'present');
    await expect(eraseDeviceStorage()).rejects.toThrow('disk busy');
    expect(localStorage.getItem('identity-owned-data')).toBe('present');
  });

  it('blocks old WebView commands, batched writes and HTTP fallback while erase stays retryable', async () => {
    (window as any).__IINPUBLIC_LOCAL_NODE_TOKEN__ = token;
    const fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: 'busy' }) })
      .mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    (globalThis as any).fetch = fetch;
    let drop!: (reason: Error) => void;
    const pending = new Promise((_, reject) => { drop = reject; });
    const socket = { isReady: true, request: jest.fn(() => pending) } as unknown as DeviceChannel;
    const fallback = jest.fn();
    const core = channelCoreRequester(socket, fallback);
    const http = httpGunTransport('', token);
    const gun = channelGunTransport(socket, http);
    const probe = { name: 'delivery.get', objectId: 'a', recipientId: 'b' } as const;
    const started = [core(probe), gun.call({ op: 'put' })];
    const batched = core({ name: 'collection.upsert', collection: 'settings', entries: { old: true } });
    await expect(eraseNodeCore()).rejects.toThrow('busy');
    drop(new DeviceChannelUnavailable());
    await Promise.all([...started, batched, core(probe), gun.call({ op: 'put' }), http.call({ op: 'put' })]
      .map((request) => expect(request).rejects.toThrow('session retired')));
    expect(fallback).not.toHaveBeenCalled();
    expect(socket.request).toHaveBeenCalledTimes(2);
    await expect(eraseNodeCore()).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    await channelCoreRequester(null, fallback)(probe);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('does not call any node in a browser (no shell secret)', async () => {
    (globalThis as any).fetch = jest.fn();
    await eraseDeviceStorage();
    expect((globalThis as any).fetch).not.toHaveBeenCalled();
  });
});
