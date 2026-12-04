/** @jest-environment jsdom */

import { eraseDeviceStorage } from '../../web/services/device-wipe';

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

  it('does not call any node in a browser (no shell secret)', async () => {
    (globalThis as any).fetch = jest.fn();
    await eraseDeviceStorage();
    expect((globalThis as any).fetch).not.toHaveBeenCalled();
  });
});
