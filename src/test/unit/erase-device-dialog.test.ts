/**
 * @jest-environment jsdom
 *
 * TODO §J — "erase stays disabled until the archive is acknowledged by the receiving
 * device" (spec §11.3). A rejected onSyncFirst (no receiver online, ack timeout, a
 * verify/decrypt failure) must show an error and never enable Done.
 */

import { showEraseDeviceDialog, showSyncProgressDialog, type EraseDeviceDeps } from '../../web/ui/erase-device-dialog';

function baseDeps(overrides: Partial<EraseDeviceDeps> = {}): EraseDeviceDeps {
  return {
    text: (_key, fallback) => fallback || '',
    hasLinkedDevice: true,
    onErase: async () => {},
    ...overrides,
  };
}

describe('showSyncProgressDialog', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('names what it saves in the app\'s own words', () => {
    void showSyncProgressDialog(baseDeps({ onSyncFirst: () => new Promise<void>(() => undefined) }));
    expect([...document.querySelectorAll('.erase-sync-category > span:first-child')].map((word) => word.textContent))
      .toEqual(['Profile', 'Contacts', 'Content Filters', 'My Answers', 'Talks', 'Messages']);
  });

  it('enables Done when onSyncFirst resolves', async () => {
    let resolveSync!: () => void;
    const onSyncFirst = jest.fn(() => new Promise<void>((resolve) => { resolveSync = resolve; }));
    const promise = showSyncProgressDialog(baseDeps({ onSyncFirst }));

    const doneBtn = document.getElementById('erase-sync-done') as HTMLButtonElement;
    expect(doneBtn.disabled).toBe(true);
    resolveSync();
    await Promise.resolve();
    await Promise.resolve();
    expect(doneBtn.disabled).toBe(false);

    doneBtn.click();
    await promise;
  });

  it('shows an error and keeps Done disabled when onSyncFirst rejects (no silent success)', async () => {
    let rejectSync!: (err: Error) => void;
    const onSyncFirst = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectSync = reject; }));
    showSyncProgressDialog(baseDeps({ onSyncFirst }));

    const doneBtn = document.getElementById('erase-sync-done') as HTMLButtonElement;
    rejectSync(new Error('receiver never acknowledged'));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(doneBtn.disabled).toBe(true);
    const errorEl = document.getElementById('erase-sync-error') as HTMLElement;
    expect(errorEl.textContent).not.toBe('');
  });

  it('a rejection after Cancel does not resurrect the error UI (already resolved/torn down)', async () => {
    let rejectSync!: (err: Error) => void;
    const onSyncFirst = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectSync = reject; }));
    showSyncProgressDialog(baseDeps({ onSyncFirst }));

    document.getElementById('erase-sync-cancel')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.getElementById('erase-sync-progress-modal')).toBeNull();

    // The in-flight sync now fails after the user already backed out — must not throw
    // or touch a removed DOM node.
    expect(() => rejectSync(new Error('late failure'))).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });
});

it('blocks duplicate erases, reports an incomplete wipe and requires confirmation again', async () => {
  let reject!: () => void;
  const onErase = jest.fn().mockImplementationOnce(() => new Promise<void>((_, fail) => {
    reject = () => fail(new Error('private failure details'));
  })).mockResolvedValue(undefined);
  showEraseDeviceDialog(baseDeps({ onErase }));
  const input = document.querySelector<HTMLInputElement>('#erase-confirm-input')!;
  const erase = document.querySelector<HTMLButtonElement>('#erase-device-btn')!;
  const cancel = document.querySelector<HTMLButtonElement>('#erase-cancel-btn')!;
  const confirm = () => { input.value = 'ERASE'; input.dispatchEvent(new Event('input')); erase.click(); };
  confirm();
  erase.click();
  cancel.click();
  expect(onErase).toHaveBeenCalledTimes(1);
  expect(input.disabled).toBe(true);
  expect(cancel.disabled).toBe(true);
  reject();
  await Promise.resolve();
  expect(document.querySelector('#erase-device-error')?.textContent).toContain('Some data may remain');
  expect(input.value).toBe('');
  expect(erase.disabled).toBe(true);
  expect(cancel.disabled).toBe(false);
  confirm();
  await Promise.resolve();
  expect(onErase).toHaveBeenCalledTimes(2);
  expect(document.querySelector('#erase-device-modal')).toBeNull();
});

describe('which erase is meant (FEAT-14)', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  const open = (overrides: Partial<EraseDeviceDeps> = {}) => {
    const deps = baseDeps({ onErase: jest.fn(async () => {}), onEraseKeepingId: jest.fn(async () => {}), ...overrides });
    showEraseDeviceDialog(deps);
    const button = document.getElementById('erase-device-btn') as HTMLButtonElement;
    const input = document.getElementById('erase-confirm-input') as HTMLInputElement;
    return {
      deps, button,
      type: (word: string) => { input.value = word; input.dispatchEvent(new Event('input')); },
      choose: (value: string) => { document.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click(); },
    };
  };

  it('chooses neither for the person: the word alone does not erase', () => {
    const { button, type, choose } = open();
    expect(document.querySelectorAll('input[name="erase-what"]:checked')).toHaveLength(0);
    type('ERASE');
    expect(button.disabled).toBe(true);
    choose('keep');
    expect(button.disabled).toBe(false);
    type('');
    expect(button.disabled).toBe(true);
  });

  it.each([['keep', 1, 0], ['all', 0, 1]])('does what was chosen: %s', async (value, keeping, everything) => {
    const { deps, button, type, choose } = open();
    choose(value as string);
    type('ERASE');
    button.click();
    await Promise.resolve();
    expect(deps.onEraseKeepingId).toHaveBeenCalledTimes(keeping as number);
    expect(deps.onErase).toHaveBeenCalledTimes(everything as number);
  });

  it('says that links to other devices end, only to someone who has one', () => {
    open({ hasLinkedDevice: true });
    expect(document.body.textContent).toContain('links to your other devices are removed');
    open({ hasLinkedDevice: false });
    expect(document.body.textContent).not.toContain('links to your other devices are removed');
  });

  it('offers only the full erase where there is no identity to keep', () => {
    showEraseDeviceDialog(baseDeps());
    expect(document.querySelectorAll('input[name="erase-what"]')).toHaveLength(0);
    expect(document.body.textContent).toContain('removes your identity');
  });
});
