/**
 * "Erase my data, keep my ID" (FEAT-14): Talks, answers, chats, contacts and the track go, on this device,
 * and the person stays who they are: key, user ID, stage name, picture, languages, settings, quiet places
 * and blocked people.
 *
 * Three parts: the wipe (`eraseKeepingId`), the page's own storage at the next start (`startAfterErase`, before
 * anything reads it) and the core's once the key is there (`takeUpAfterErase`). A wipe that did not end is
 * ended by the second.
 */
import type { User } from '../../shared/types';
import type { KeptLogs } from '../../core/device-graph/sync/kept-logs';
import { withExclusiveErase } from './device-session-lock';
import { clearPageStorage } from './device-wipe';
import { markMyMessages, type CoreRequester } from './erased-messages';
import { RESTORED_KEY } from './device-backup';
import { eraseNodeCore } from './node-core-link';
import { appStorage, settingsStorage } from './core-storage';
import { appDataView, settingsView } from './core-views';
import { getPeerNameCache } from '../ui/peer-name-cache';
import {
  dropKeptAfterErase, KEPT_APP_DATA, KEPT_IN_PLACE, KEPT_SETTINGS, keptUser, keptValues, readKeptAfterErase, writeKeptAfterErase,
  type KeptAfterErase,
} from './kept-after-erase';

export const USER_ID_STORAGE = 'iinpublic_user_id';
export const CACHED_USER_STORAGE = 'iinpublic_cached_user_v1';

export interface KeepIdApp {
  gun: {
    getStoredPair(): { pub: string; epub: string; epriv: string } | null | undefined;
    isNativeNode(): boolean;
    getBridge(): { stopForErase(privateKey: string): Promise<KeptLogs>; putKeptLogs(logs: KeptLogs): Promise<void> };
    putDeviceLocal(path: string, value: unknown): Promise<void>;
  };
  users: {
    /** What others see of me, without what is erased; best effort. */
    publishErased(user: User, before?: User): Promise<void>;
    /** My private record in the empty store. Resolves once it is stored. */
    startAgainAs(user: User): Promise<void>;
  };
  core(): CoreRequester | undefined;
  reload?: () => void;
}

const TELL_OTHERS_MS = 3_000;
const atMost = (work: Promise<unknown>, ms: number): Promise<unknown> =>
  Promise.race([work.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, ms))]);

/** `revokeLinks`: a linked device would send everything back, so the links go here too. */
export function eraseKeepingId(app: KeepIdApp, user: User, revokeLinks?: () => Promise<void>): Promise<void> {
  return withExclusiveErase(async () => {
    const pair = app.gun.getStoredPair();
    if (!pair?.pub || !user?.id) throw new Error('No identity to keep');
    await revokeLinks?.().catch(() => undefined);
    const core = app.core();
    if (!core) throw new Error('Device graph is unavailable');
    const names = getPeerNameCache();
    const staying = { ...keptUser(user, (userId) => names[userId]), pub: pair.pub, epub: pair.epub };
    const kept: KeptAfterErase = {
      v: 1, pub: pair.pub, at: Date.now(), wiped: false, user: staying,
      // The page's copy of a setting that differs is the newer one (`core-storage.ts`).
      settings: keptValues({ ...settingsView.all(), ...Object.fromEntries(Object.entries(localStorage)) }, KEPT_SETTINGS),
      appData: await markMyMessages(core, pair.epriv, keptValues(appDataView.all(), KEPT_APP_DATA)),
    };
    await atMost(app.users.publishErased(staying, user), TELL_OTHERS_MS);
    await writeKeptAfterErase(kept);
    await wipe(app, kept, pair.epriv);
  });
}

async function wipe(app: KeepIdApp, kept: KeptAfterErase, privateKey: string): Promise<void> {
  if (!app.gun.isNativeNode()) {
    let logs: KeptLogs;
    try {
      logs = await app.gun.getBridge().stopForErase(privateKey);
    } catch (error) {
      // Nothing is gone yet and the core goes on: no later start may erase what comes after this.
      if (!kept.logs) await dropKeptAfterErase().catch(() => undefined);
      throw error;
    }
    // Asked a second time, the store may know less than the record does.
    kept = { ...kept, logs: { ...kept.logs, ...logs } };
    await writeKeptAfterErase(kept);
  }
  await eraseNodeCore(undefined, privateKey);
  await clearPageStorage({ keepIdentity: true });
  await writeKeptAfterErase({ ...kept, wiped: true });
  putInPage(kept);
  (app.reload ?? (() => window.location.reload()))();
}

function putInPage(kept: KeptAfterErase): void {
  localStorage.setItem(USER_ID_STORAGE, kept.user.id);
  localStorage.setItem(CACHED_USER_STORAGE, JSON.stringify({ ...kept.user, cachedAt: Date.now() }));
  for (const [name, value] of Object.entries(kept.settings)) localStorage.setItem(name, value);
}

let atStart: Promise<KeptAfterErase | null> | undefined;
/** `restoredAt`: a backup was put in place then, so what an older erase kept is about another life. */
export function startAfterErase(restoredAt = new URLSearchParams(window.location.search).get('restored_at')): Promise<void> {
  atStart = (async () => {
    const kept = await readKeptAfterErase();
    if (!kept) return null;
    if (Number(restoredAt) > kept.at) { await dropKeptAfterErase(); return null; }
    if (kept.wiped) {
      // The old page may have saved something between the wipe and the reload, and a process that was
      // killed then may have lost what the page put back.
      const stay = new Set<string>(KEPT_IN_PLACE);
      for (const name of Object.keys(localStorage)) if (!stay.has(name)) localStorage.removeItem(name);
      putInPage(kept);
      // This page is newer than that backup, whatever was lost: `startAfterRestore` leaves it alone.
      if (restoredAt) localStorage.setItem(RESTORED_KEY, restoredAt);
    } else if (!localStorage.getItem(USER_ID_STORAGE)) putInPage(kept);
    return kept;
  })().catch((error) => { console.warn('[erase] what stays could not be read:', error); return null; });
  return atStart.then(() => undefined);
}

/**
 * Once the key is there and the core has loaded, before the person is anyone in it. Returns 'reload' when it
 * finished a wipe (the page starts again), 'failed' when that did not work.
 */
export async function takeUpAfterErase(app: KeepIdApp): Promise<'nothing' | 'done' | 'reload' | 'failed'> {
  const kept = await atStart;
  atStart = undefined;
  const pair = app.gun.getStoredPair();
  if (!kept || !pair) return 'nothing';
  if (kept.pub !== pair.pub) { await dropKeptAfterErase(); return 'nothing'; }
  let failed = false;
  if (!kept.wiped) {
    if (!kept.tried) {
      try {
        const again = { ...kept, tried: true };
        await writeKeptAfterErase(again);
        await withExclusiveErase(() => wipe(app, again, pair.epriv));
        return 'reload';
      } catch (error) { console.warn('[erase] could not be finished:', error); }
    }
    failed = true;
  }
  await stored(async () => {
    // Used only for people this device has no log with, so it may be put there twice.
    if (kept.logs && !app.gun.isNativeNode()) await app.gun.getBridge().putKeptLogs(kept.logs);
    await app.gun.putDeviceLocal('device-local/current-user-id', { id: kept.user.id });
    if (failed) return;
    for (const [name, value] of Object.entries(kept.settings)) settingsStorage.setItem(name, value);
    for (const [name, value] of Object.entries(kept.appData)) appStorage.setItem(name, value);
    await Promise.all([settingsView.flush(), appDataView.flush()]);
    await app.users.startAgainAs(kept.user);
  });
  await dropKeptAfterErase();
  if (!failed) void app.users.publishErased(kept.user).catch(() => undefined);
  return failed ? 'failed' : 'done';
}

/**
 * Busy storage is asked again. When it never answers the app does not start: the record stays, and nobody
 * may add data under an ID that the next start would empty again.
 */
async function stored(work: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try { await work(); return; } catch (error) {
      if (attempt >= 5) throw error;
      console.warn('[erase] what stays is not stored yet:', error);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
}
