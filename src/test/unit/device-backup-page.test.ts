/** @jest-environment jsdom */
import { TextEncoder } from 'util';
import { showMovedScreen, showRestoreBackupDialog, showSaveBackupDialog } from '../../web/ui/device-backup-dialog';
import { hasMoved, startAfterRestore } from '../../web/services/device-backup';
import { uiText } from '../../web/ui/ui-translations';

Object.assign(globalThis, { TextEncoder });
const flush = jest.fn(async () => undefined);
jest.mock('../../web/services/core-views', () => ({ myTalksView: { flush: () => flush() }, myConversationsView: { flush: () => flush() } }));
const identity = { pub: 'p', priv: 's', epub: 'e', epriv: 't' };
const t = (key: any) => uiText('en', key);
const PASSWORD = 'a long enough password';
const page = window as any;
const byId = (id: string) => document.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;
const status = () => byId('device-backup-status').textContent;
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); };
const submit = async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true })); await settle(); };
const answer = async (detail: unknown) => { window.dispatchEvent(new CustomEvent('iinpublic-backup', { detail })); await settle(); };
let asked: Array<[string, RequestInit]>;
let replies: Record<string, { status: number; body: unknown }>;
let kept: typeof identity | null;

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  asked = [];
  replies = {};
  kept = { pub: 'new', priv: 'new', epub: 'new', epriv: 'new' };
  page.__IINPUBLIC_LOCAL_NODE_TOKEN__ = 'x'.repeat(40);
  page.IinPublicBackup = { choose: jest.fn(), save: jest.fn(), restart: jest.fn() };
  page.IinPublicCustody = {
    describe: () => '{}', read: () => JSON.stringify({ pair: kept }),
    write: (json: string) => { if (kept) return '{"ok":false}'; kept = JSON.parse(json); return '{"ok":true}'; },
    remove: () => { kept = null; return '{"ok":true}'; },
  };
  page.fetch = jest.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/device-backup', '');
    asked.push([path, init]);
    const reply = replies[path] ?? { status: 200, body: { ok: true } };
    return { ok: reply.status === 200, status: reply.status, json: async () => reply.body };
  });
});

const fillSave = (password: string, again = password) => {
  showSaveBackupDialog({ t, identity: () => identity });
  byId('device-backup-password').value = password;
  byId('device-backup-password-again').value = again;
};

it('asks for a password worth having, twice the same', async () => {
  fillSave('too short');
  await submit();
  expect(status()).toBe(t('identityPasswordStrengthGuidance'));
  fillSave(PASSWORD, `${PASSWORD}!`);
  await submit();
  expect(status()).toBe(t('backupPasswordsDiffer'));
  expect(page.IinPublicBackup.choose).not.toHaveBeenCalled();
});

it('stops nothing when no place for the file was chosen', async () => {
  fillSave(PASSWORD);
  await submit();
  expect(page.IinPublicBackup.choose.mock.calls[0][0]).toMatch(/^IinPublic-\d{4}-\d\d-\d\d\.iinpublic$/);
  await answer({ chosen: false });
  expect(page.IinPublicBackup.save).not.toHaveBeenCalled();
  expect(byId('device-backup-submit').disabled).toBe(false);
});

it('saves what the page still holds first, and this copy stops when the person moves', async () => {
  fillSave(PASSWORD);
  await submit();
  await answer({ chosen: true });
  expect(flush).toHaveBeenCalledTimes(2);
  expect(JSON.parse(page.IinPublicBackup.save.mock.calls[0][0])).toEqual({ password: PASSWORD, identity });
  await answer({ saved: true });
  expect(document.body.textContent).toContain(t('backupSavedQuestion'));
  // Neither Escape nor a tap beside it leaves the person in an app that has stopped.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(byId('device-backup-move')).not.toBeNull();
  byId('device-backup-move').click();
  await settle();
  expect(asked.map(([path]) => path)).toEqual(['/saved']);
  expect(byId('device-backup-steps').children).toHaveLength(3);
});

it('says what went wrong and offers to go on', async () => {
  fillSave(PASSWORD);
  await submit();
  await answer({ chosen: true });
  await answer({ error: 'full' });
  expect(status()).toBe(t('backupErrorFull'));
  byId('device-backup-stay').click();
  await settle();
  expect(asked.map(([path]) => path)).toEqual(['/resume']);
  expect(page.IinPublicBackup.restart).toHaveBeenCalledTimes(1);
});

const fillRestore = async () => {
  showRestoreBackupDialog({ t });
  const file = new Blob(['bytes']);
  Object.defineProperty(byId('device-backup-file'), 'files', { value: [file] });
  byId('device-backup-password').value = 'пароль é';
  await submit();
  return file;
};

it('puts the identity and then the data in place, and starts the app again', async () => {
  replies['/restore'] = { status: 200, body: { ok: true, identity } };
  const file = await fillRestore();
  expect(asked.map(([path]) => path)).toEqual(['/restore', '/commit']);
  expect(asked[0]![1].body).toBe(file);
  const header = (asked[0]![1].headers as Record<string, string>)['x-backup-password']!;
  expect(Buffer.from(header, 'base64').toString('utf8')).toBe('пароль é'.normalize('NFC'));
  expect(kept).toEqual(identity);
  expect(page.IinPublicBackup.restart).toHaveBeenCalledTimes(1);
});

it('keeps this device as it is when the file does not open or cannot be put in place', async () => {
  const before = kept;
  replies['/restore'] = { status: 400, body: { ok: false, code: 'password' } };
  await fillRestore();
  expect(status()).toBe(t('backupErrorPassword'));
  expect(kept).toEqual(before);
  replies['/restore'] = { status: 200, body: { ok: true, identity } };
  replies['/commit'] = { status: 400, body: { ok: false, code: 'failed' } };
  await fillRestore();
  expect(status()).toBe(t('backupErrorFailed'));
  expect(kept).toEqual(before);
  expect(page.IinPublicBackup.restart).not.toHaveBeenCalled();
});

it('drops what the page kept from the install before, once per restore', async () => {
  localStorage.setItem('iinpublic_user_id', 'before');
  await startAfterRestore();
  expect(localStorage.getItem('iinpublic_user_id')).toBe('before');
  window.history.replaceState(null, '', '/?restored_at=5');
  await startAfterRestore();
  expect(localStorage.getItem('iinpublic_user_id')).toBeNull();
  localStorage.setItem('iinpublic_user_id', 'after');
  await startAfterRestore();
  expect(localStorage.getItem('iinpublic_user_id')).toBe('after');
});

it('shows only the way on when the data has moved', () => {
  expect(hasMoved()).toBe(false);
  window.history.replaceState(null, '', '/?native_platform=android&moved=1');
  expect(hasMoved()).toBe(true);
  showMovedScreen({ t: (key) => uiText('zh', key) });
  expect(document.body.textContent).toContain('卸载');
});
