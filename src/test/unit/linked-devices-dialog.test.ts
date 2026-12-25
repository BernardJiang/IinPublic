/** @jest-environment jsdom */

// TODO §I — loopback same-device shortcut: mocked so tests control reachability
// deterministically instead of depending on a real local server.
jest.mock('../../web/services/loopback-probe', () => ({
  ...jest.requireActual('../../web/services/loopback-probe'),
  probeLoopbackNode: jest.fn(),
}));

import {
  showLinkedDevicesDialog,
  openLinkedDevicesDialog,
  readLinkedDeviceRecords,
  givenDeviceName,
  type LinkedDevicesDeps,
  type OpenLinkedDevicesDialogDeps,
  type LinkedDeviceRow,
} from '../../web/ui/linked-devices-dialog';
import { probeLoopbackNode } from '../../web/services/loopback-probe';
import { createPairingPayload, encodePairingCode, type LinkCrypto } from '../../shared/identity-linking';
import { appStorage } from '../../web/services/core-storage';

const mockedProbeLoopbackNode = probeLoopbackNode as jest.MockedFunction<typeof probeLoopbackNode>;

const crypto: LinkCrypto = {
  sign: async () => 'sig',
  verify: async () => true,
  hash: async () => 'hash',
  randomSecret: () => 'secret-value',
};

function baseDeps(overrides: Partial<LinkedDevicesDeps> = {}): LinkedDevicesDeps {
  return {
    text: (_key, fallback) => fallback || '',
    listRecords: () => [],
    identity: { pub: 'pub-self', stageName: 'Alice', createdAt: Date.now(), status: 'available' },
    device: () => ({ schemaVersion: 1, name: 'This browser', platform: 'browser', createdAt: Date.now() }),
    appVersion: 'test',
    renameDevice: (name) => ({ schemaVersion: 1, name, platform: 'browser', createdAt: Date.now() }),
    randomSecret: () => 'secret',
    selfPub: () => 'pub-self',
    completeFromCode: async () => null,
    unlink: async () => 'removed',
    ...overrides,
  };
}

describe('linked devices dialog', () => {
  afterEach(() => {
    jest.useRealTimers();
    document.body.innerHTML = '';
    mockedProbeLoopbackNode.mockReset();
  });

  it('keeps the close button stable while the background record refresh resolves', async () => {
    let finishRefresh: (() => void) | undefined;
    const refreshRecords = jest.fn(() => new Promise<void>((resolve) => {
      finishRefresh = resolve;
    }));
    let records: Array<{
      pub: string;
      stageName: string;
      platform: string;
      linkedAt: number;
      state: 'linked';
    }> = [];

    showLinkedDevicesDialog({
      text: (_key, fallback) => fallback || '',
      listRecords: () => records,
      identity: {
        pub: 'pub-self',
        stageName: 'Alice',
        createdAt: Date.now(),
        status: 'available',
      },
      device: () => ({ schemaVersion: 1, name: 'This browser', platform: 'browser', createdAt: Date.now() }),
      appVersion: 'test',
      renameDevice: (name) => ({ schemaVersion: 1, name, platform: 'browser', createdAt: Date.now() }),
      randomSecret: () => 'secret',
      selfPub: () => 'pub-self',
      refreshRecords,
      completeFromCode: async () => null,
      unlink: async () => 'removed',
    });

    const closeBeforeRefresh = document.getElementById('linked-devices-close');
    expect(closeBeforeRefresh).not.toBeNull();

    records = [{
      pub: 'pub-peer',
      stageName: 'Second device',
      platform: 'browser',
      linkedAt: Date.now(),
      state: 'linked',
    }];
    finishRefresh?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(document.getElementById('linked-devices-close')).toBe(closeBeforeRefresh);
    expect(document.querySelectorAll('[data-testid="linked-device-row"]')).toHaveLength(1);

    closeBeforeRefresh?.click();
    expect(document.getElementById('linked-devices-overlay')).toBeNull();
  });

  it('shows an incoming handoff that arrives after the dialog opens', async () => {
    jest.useFakeTimers();
    const checkIncomingHandoff = jest.fn(async () => ({ fromPub: 'pub-peer', fromName: 'Other device' }));
    showLinkedDevicesDialog(baseDeps({ checkIncomingHandoff }));

    expect(document.querySelector('[data-testid="incoming-handoff-card"]')).toBeNull();
    await jest.advanceTimersByTimeAsync(1_000);
    expect(checkIncomingHandoff).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="incoming-handoff-card"]')).not.toBeNull();

    document.getElementById('linked-devices-close')?.click();
    await jest.advanceTimersByTimeAsync(2_000);
    expect(checkIncomingHandoff).toHaveBeenCalledTimes(1);
  });
});

describe('linked devices dialog — URL-fragment prefill (TODO §I)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    mockedProbeLoopbackNode.mockReset();
  });

  it('opens the Enter-code dialog pre-filled and shows the peer preview when prefillLinkCode is given', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    const payload = createPairingPayload('pub-peer', crypto);
    const code = encodePairingCode(payload);

    showLinkedDevicesDialog(baseDeps(), { prefillLinkCode: code });

    expect(document.getElementById('enter-link-code-modal')).not.toBeNull();
    const input = document.getElementById('enter-link-code-input') as HTMLInputElement;
    expect(input.value).toBe(code);
    const preview = document.getElementById('enter-link-peer-preview') as HTMLElement;
    expect(preview.hidden).toBe(false);
  });

  it('does not open the Enter-code dialog when no prefill code is given', () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    showLinkedDevicesDialog(baseDeps());
    expect(document.getElementById('enter-link-code-modal')).toBeNull();
  });
});

describe('linked devices dialog — clipboard shortcuts (TODO §I)', () => {
  const originalClipboard = (navigator as any).clipboard;

  afterEach(() => {
    document.body.innerHTML = '';
    mockedProbeLoopbackNode.mockReset();
    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true });
  });

  it('Paste button reads the clipboard, fills the input, and shows the peer preview', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    const payload = createPairingPayload('pub-peer', crypto);
    const code = encodePairingCode(payload);
    const readText = jest.fn().mockResolvedValue(code);
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText, writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    showLinkedDevicesDialog(baseDeps());
    document.getElementById('enter-link-code-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const pasteBtn = document.getElementById('paste-link-code');
    expect(pasteBtn).not.toBeNull();
    pasteBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();

    const input = document.getElementById('enter-link-code-input') as HTMLInputElement;
    expect(input.value).toBe(code);
    const preview = document.getElementById('enter-link-peer-preview') as HTMLElement;
    expect(preview.hidden).toBe(false);
  });

  it('hides the Paste button when the clipboard read API is unavailable', () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: jest.fn() },
      configurable: true,
    });
    showLinkedDevicesDialog(baseDeps());
    document.getElementById('enter-link-code-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.getElementById('paste-link-code')).toBeNull();
  });

  it('Copy link copies a #link=<code> URL, not the bare code', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText, readText: jest.fn() },
      configurable: true,
    });

    showLinkedDevicesDialog(baseDeps());
    document.getElementById('link-a-device-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('[data-testid="confirm-generate-link-code"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const code = document.getElementById('link-device-code')?.textContent || '';
    expect(code).not.toBe('');
    document.getElementById('link-device-copy-link')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`#link=${code}`));
  });
});

describe('linked devices dialog — loopback shortcut (TODO §I)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    mockedProbeLoopbackNode.mockReset();
  });

  it('shows the "link with the app on this computer" button once the loopback probe resolves reachable', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(true);
    showLinkedDevicesDialog(baseDeps());
    document.getElementById('link-a-device-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('[data-testid="confirm-generate-link-code"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const loopbackBtn = document.getElementById('link-device-loopback') as HTMLButtonElement;
    expect(loopbackBtn).not.toBeNull();
    expect(loopbackBtn.hidden).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(loopbackBtn.hidden).toBe(false);
  });

  it('keeps the loopback button hidden when no local node is reachable', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    showLinkedDevicesDialog(baseDeps());
    document.getElementById('link-a-device-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('[data-testid="confirm-generate-link-code"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const loopbackBtn = document.getElementById('link-device-loopback') as HTMLButtonElement;
    await Promise.resolve();
    await Promise.resolve();
    expect(loopbackBtn.hidden).toBe(true);
  });
});

describe('readLinkedDeviceRecords', () => {
  const LOCAL_KEY = 'iinpublic_linked_devices';
  afterEach(() => {
    localStorage.clear();
  });

  it('forces every row to "waiting" until the graph state is resolved', () => {
    const rows: LinkedDeviceRow[] = [
      { pub: 'pub-1', stageName: 'Phone', platform: 'android', linkedAt: Date.now(), state: 'linked' },
    ];
    localStorage.setItem(LOCAL_KEY, JSON.stringify(rows));

    expect(readLinkedDeviceRecords(false)).toEqual([{ ...rows[0], state: 'waiting' }]);
    expect(readLinkedDeviceRecords(true)).toEqual(rows);
  });

  it('returns an empty array for missing, malformed, or non-array localStorage content', () => {
    expect(readLinkedDeviceRecords(true)).toEqual([]);
    localStorage.setItem(LOCAL_KEY, 'not json');
    expect(readLinkedDeviceRecords(true)).toEqual([]);
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ not: 'an array' }));
    expect(readLinkedDeviceRecords(true)).toEqual([]);
  });
});

describe('givenDeviceName', () => {
  it('is empty for a device nobody named here, also in records kept from earlier versions', () => {
    expect(givenDeviceName({ stageName: 'Kitchen tablet' })).toBe('Kitchen tablet');
    expect(givenDeviceName({ stageName: 'Linked identity' })).toBe('');
    expect(givenDeviceName({ stageName: '' })).toBe('');
    expect(givenDeviceName(undefined)).toBe('');
  });
});

describe('openLinkedDevicesDialog (UIManager decomposition cluster #10)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    mockedProbeLoopbackNode.mockReset();
  });

  function baseOpenDeps(overrides: Partial<OpenLinkedDevicesDialogDeps> = {}): OpenLinkedDevicesDialogDeps {
    return {
      t: (key) => key,
      getCurrentUser: () => ({ pub: 'pub-self', stageName: 'Alice', createdAt: new Date() }),
      ...overrides,
    };
  }

  it('resolves current-user identity and opens the dialog with no optional hooks wired', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    await openLinkedDevicesDialog(baseOpenDeps());

    expect(document.getElementById('linked-devices-overlay')).not.toBeNull();
    expect(document.body.textContent).toContain('Alice');
  });

  it('falls back to "unavailable" identity display when there is no current user', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    await openLinkedDevicesDialog(baseOpenDeps({ t: (key) => (key === 'unavailable' ? 'Unavailable' : key), getCurrentUser: () => null }));

    expect(document.body.textContent).toContain('Unavailable');
  });

  it('completeFromCode: rejects a code encoding the viewer\'s own pub as "self"', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    const payload = createPairingPayload('pub-self', crypto);
    const code = encodePairingCode(payload);
    const identityLinkCompleter = jest.fn();
    await openLinkedDevicesDialog(baseOpenDeps({ identityLinkCompleter }));

    document.getElementById('enter-link-code-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    (document.getElementById('enter-link-code-input') as HTMLInputElement).value = code;
    document.getElementById('enter-link-code-submit')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(identityLinkCompleter).not.toHaveBeenCalled();
    expect(document.getElementById('enter-link-code-error')?.textContent).not.toBe('');
  });

  it('completeFromCode: rejects a pub already present in the local record list as "reused"', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    const payload = createPairingPayload('pub-peer', crypto);
    const code = encodePairingCode(payload);
    localStorage.setItem('iinpublic_linked_devices', JSON.stringify([
      { pub: 'pub-peer', stageName: 'Old', platform: 'web', linkedAt: Date.now(), state: 'linked' },
    ]));
    const identityLinkCompleter = jest.fn();
    await openLinkedDevicesDialog(baseOpenDeps({ identityLinkCompleter }));

    document.getElementById('enter-link-code-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    (document.getElementById('enter-link-code-input') as HTMLInputElement).value = code;
    document.getElementById('enter-link-code-submit')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(identityLinkCompleter).not.toHaveBeenCalled();
  });

  it('completeFromCode: on success, persists the new row and forwards to identityLinkCompleter', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    const payload = createPairingPayload('pub-peer', crypto);
    const code = encodePairingCode(payload);
    const identityLinkCompleter = jest.fn(async () => null);
    await openLinkedDevicesDialog(baseOpenDeps({ t: (key) => (key === 'linkedDeviceDefaultName' ? 'Linked device' : key), identityLinkCompleter }));

    document.getElementById('enter-link-code-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    (document.getElementById('enter-link-code-input') as HTMLInputElement).value = code;
    document.getElementById('enter-link-code-submit')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(identityLinkCompleter).toHaveBeenCalledWith(code);
    const stored = JSON.parse(appStorage.getItem('iinpublic_linked_devices') || '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ pub: 'pub-peer', stageName: 'Linked device', state: 'waiting' });
  });

  it('unlink: defaults to "revocation-pending" and persists it when no identityLinkUnlinker is wired', async () => {
    mockedProbeLoopbackNode.mockResolvedValue(false);
    localStorage.setItem('iinpublic_linked_devices', JSON.stringify([
      { pub: 'pub-peer', stageName: 'Peer', platform: 'web', linkedAt: Date.now(), state: 'linked' },
    ]));
    await openLinkedDevicesDialog(baseOpenDeps());

    // Clicking the row's Unlink button opens a confirmation modal; confirming it calls
    // deps.unlink.
    document.querySelector('[data-testid="linked-device-unlink-btn"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('unlink-confirm-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();

    const stored = JSON.parse(appStorage.getItem('iinpublic_linked_devices') || '[]');
    expect(stored[0].state).toBe('revocation-pending');
  });

  it('unlink: the confirm tap closes the dialog and shows pending before the revocation is published', async () => {
    // A slow hub held the publish for many seconds and the dialog with it (phone-path/23, 2026-11-30).
    mockedProbeLoopbackNode.mockResolvedValue(false);
    localStorage.setItem('iinpublic_linked_devices', JSON.stringify([
      { pub: 'pub-peer', stageName: 'Peer', platform: 'web', linkedAt: Date.now(), state: 'linked' },
    ]));
    let publish: ((state: 'removed') => void) | undefined;
    await openLinkedDevicesDialog(baseOpenDeps({
      identityLinkUnlinker: () => new Promise((resolve) => { publish = resolve; }),
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    document.querySelector('[data-testid="linked-device-unlink-btn"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('unlink-confirm-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.getElementById('unlink-confirm-btn')).toBeNull();
    expect(JSON.parse(appStorage.getItem('iinpublic_linked_devices') || '[]')[0].state).toBe('revocation-pending');

    const focusedBefore = document.activeElement?.id;
    publish?.('removed');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.parse(appStorage.getItem('iinpublic_linked_devices') || '[]')[0].state).toBe('removed');
    // The redraw after publishing keeps focus in the page (stage1/71: Escape must still close it).
    expect(document.activeElement?.id).toBe(focusedBefore);
    expect(document.activeElement).not.toBe(document.body);
  });
});
