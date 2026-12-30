/** @jest-environment jsdom */
import { IDBFactory } from 'fake-indexeddb';

/**
 * The page's part of "erase my data, keep my ID" (FEAT-14). Each `start()` is a new page: fresh modules over
 * the same localStorage and databases.
 */
(globalThis as any).structuredClone ??= (value: unknown) => JSON.parse(JSON.stringify(value)); // jsdom has none
const erased: Array<string | undefined> = [];
jest.mock('../../web/services/node-core-link', () => ({
  eraseNodeCore: jest.fn(async (_base: unknown, key?: string) => { erased.push(key); if (nodeFails) throw new Error('busy'); return true; }),
}));
let nodeFails = false;

const pair = { pub: 'pub', epub: 'epub', priv: 'priv', epriv: 'epriv' };
const me = { id: 'my-id', stageName: 'Ann', pub: 'pub', profile: [{ id: 'q' }], interests: [], languages: ['en'], blockedUserIds: ['x'], knownPeople: [] };
/** The device core's collections, as the worker or the node keeps them. */
let store: Record<string, Record<string, unknown>>;
let native = false;
let logsInStore: Record<string, unknown> | null;

async function start() {
  jest.resetModules();
  const erase = await import('../../web/services/erase-keeping-id');
  const views = await import('../../web/services/core-views');
  const reload = jest.fn();
  const users = { publishErased: jest.fn(async () => undefined), startAgainAs: jest.fn(async () => undefined) };
  const deviceLocal: Record<string, unknown> = {};
  const bridge = {
    stopForErase: jest.fn(async (key: string) => { expect(key).toBe('epriv'); return { name1: { n: 4, hash: 'h' } }; }),
    putKeptLogs: jest.fn(async (logs: Record<string, unknown>) => { logsInStore = logs; }),
  };
  const app = {
    gun: { getStoredPair: () => pair, isNativeNode: () => native, getBridge: () => bridge as any, putDeviceLocal: async (path: string, value: unknown) => { deviceLocal[path] = value; } },
    users: users as any, reload,
    core: () => async (request: any) => (request.name === 'graph.tabSnapshot' ? { conversations: [{ conversationId: 'chat-with-x' }] } : [{ eventId: 'e1', sourceMessageId: 'm1' }]),
  };
  await erase.startAfterErase(null);
  await views.connectCoreCollections({
    snapshot: async (name: string) => ({ ...store[name] }),
    upsert: async (name: string, entries: Record<string, unknown>) => { store[name] = { ...store[name], ...entries }; },
    remove: async (name: string, keys: string[]) => { for (const key of keys) delete store[name]?.[key]; },
  } as any);
  return { erase, app, reload, users, bridge, deviceLocal, ...(await import('../../web/services/core-storage')) };
}
const databases = async () => (await indexedDB.databases()).map((db) => db.name).sort();
const makeDatabase = (name: string) => new Promise<void>((resolve) => { const r = indexedDB.open(name, 1); r.onsuccess = () => { r.result.close(); resolve(); }; });

beforeEach(async () => {
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
  localStorage.clear();
  erased.length = 0;
  nodeFails = false;
  native = false;
  logsInStore = null;
  store = {
    settings: { iinpublic_ui_language: 'zh', iinpublic_quiet_settings_v1: '{"home":1}', iinpublic_map_view: 'where I was' },
    appData: { peerNameCache: '{"x":"Loud"}', iinpublic_talk_intake_filters: '{"muted":true}' },
    myTalks: { t1: { title: 'Bike' } },
  };
  localStorage.setItem('iinpublic_user_id', 'my-id');
  localStorage.setItem('iinpublic_key_custody_v1', 'the key');
  localStorage.setItem('iinpublic:talk-response-draft:t', 'half an answer');
  for (const name of ['gun-idb', 'iinpublic-identity-custody-v2', 'iinpublic-identity-custody-v3']) await makeDatabase(name);
});
/** What the wipe leaves of the core's store: nothing. */
const storeGone = () => { store = {}; };

it.each([['browser', false], ['app with its own node', true]])('stays the same person over the wipe and brings nothing else (%s)', async (_name, isNative) => {
  native = isNative;
  const before = await start();
  await before.erase.eraseKeepingId(before.app, me as any);
  expect(before.reload).toHaveBeenCalledTimes(1);
  expect(erased).toEqual(['epriv']);
  expect(before.users.publishErased).toHaveBeenCalledWith(expect.objectContaining({ id: 'my-id', profile: [] }), me);
  expect(await databases()).toEqual(['iinpublic-identity-custody-v2', 'iinpublic-identity-custody-v3', 'iinpublic-kept-after-erase']);
  expect(localStorage.getItem('iinpublic_user_id')).toBe('my-id');
  expect(localStorage.getItem('iinpublic_key_custody_v1')).toBe('the key');
  expect(localStorage.getItem('iinpublic_ui_language')).toBe('zh');
  expect(localStorage.getItem('iinpublic:talk-response-draft:t')).toBeNull();

  storeGone();
  // The old page's last words, and a process killed so early that the page's storage lost the ID again.
  localStorage.setItem('iinpublic_core_unsaved_myTalks_v1', '{"t1":{"title":"Bike"}}');
  localStorage.removeItem('iinpublic_user_id');
  const after = await start();
  expect(localStorage.getItem('iinpublic_user_id')).toBe('my-id');
  expect(await after.erase.takeUpAfterErase(after.app)).toBe('done');
  expect(store.myTalks ?? {}).toEqual({});
  expect(store.settings).toEqual({ iinpublic_ui_language: 'zh', iinpublic_quiet_settings_v1: '{"home":1}' });
  // Of the chats only a mark of each message (`erased-messages.test.ts`).
  const [chat, ...rest] = Object.keys(store.appData!).filter((name) => name.startsWith('iinpublic_erased_messages_v1:'));
  expect(rest).toEqual([]);
  expect(JSON.parse(String(store.appData![chat!]))).toEqual([expect.stringMatching(/^[0-9a-f]{16}$/)]);
  expect(store.appData).toEqual({ iinpublic_talk_intake_filters: '{"muted":true}', [chat!]: expect.any(String) });
  expect(after.deviceLocal).toEqual({ 'device-local/current-user-id': { id: 'my-id' } });
  expect(after.users.startAgainAs).toHaveBeenCalledWith(expect.objectContaining({
    id: 'my-id', stageName: 'Ann', profile: [], blockedUserIds: ['x'], knownPeople: [expect.objectContaining({ userId: 'x', nickname: 'Loud' })],
  }));
  expect(logsInStore).toEqual(isNative ? null : { name1: { n: 4, hash: 'h' } });
  expect(await databases()).not.toContain('iinpublic-kept-after-erase');

  const later = await start();
  expect(await later.erase.takeUpAfterErase(later.app)).toBe('nothing');
  expect(await databases()).not.toContain('iinpublic-kept-after-erase');
});

it('finishes at the next start an erase the app was stopped in', async () => {
  const before = await start();
  before.bridge.stopForErase.mockImplementation(() => new Promise(() => undefined)); // the process ends here
  void before.erase.eraseKeepingId(before.app, me as any);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(before.reload).not.toHaveBeenCalled();

  const after = await start();
  expect(await after.erase.takeUpAfterErase(after.app)).toBe('reload');
  expect(after.reload).toHaveBeenCalledTimes(1);
  storeGone();
  const last = await start();
  expect(await last.erase.takeUpAfterErase(last.app)).toBe('done');
  expect(logsInStore).toEqual({ name1: { n: 4, hash: 'h' } });
});

it('tries that once: what the person does afterwards is never erased by a later start', async () => {
  native = true;
  nodeFails = true;
  const before = await start();
  await expect(before.erase.eraseKeepingId(before.app, me as any)).rejects.toThrow('busy');
  const after = await start();
  expect(await after.erase.takeUpAfterErase(after.app)).toBe('failed');
  expect(after.reload).not.toHaveBeenCalled();
  expect(after.users.startAgainAs).not.toHaveBeenCalled();
  expect(store.myTalks).toEqual({ t1: { title: 'Bike' } });
  nodeFails = false;
  const later = await start();
  expect(await later.erase.takeUpAfterErase(later.app)).toBe('nothing');
  expect(later.reload).not.toHaveBeenCalled();
});

it('forgets a request the core refused before anything was deleted', async () => {
  const before = await start();
  before.bridge.stopForErase.mockRejectedValue(new Error('timed out'));
  await expect(before.erase.eraseKeepingId(before.app, me as any)).rejects.toThrow('timed out');
  expect(erased).toEqual([]);
  const after = await start();
  expect(await after.erase.takeUpAfterErase(after.app)).toBe('nothing');
});

it('leaves a restored backup of somebody else alone', async () => {
  const before = await start();
  await before.erase.eraseKeepingId(before.app, me as any);
  storeGone();
  const after = await start();
  after.app.gun.getStoredPair = () => ({ ...pair, pub: 'other' });
  expect(await after.erase.takeUpAfterErase(after.app)).toBe('nothing');
  expect(after.users.startAgainAs).not.toHaveBeenCalled();
  expect(await databases()).not.toContain('iinpublic-kept-after-erase');
});

it('asks busy storage again and lets go of the record only once everything is stored', async () => {
  const before = await start();
  await before.erase.eraseKeepingId(before.app, me as any);
  storeGone();
  const after = await start();
  after.users.startAgainAs.mockRejectedValueOnce(new Error('storage did not answer'));
  expect(await after.erase.takeUpAfterErase(after.app)).toBe('done');
  expect(after.users.startAgainAs).toHaveBeenCalledTimes(2);
  expect(await databases()).not.toContain('iinpublic-kept-after-erase');
});
