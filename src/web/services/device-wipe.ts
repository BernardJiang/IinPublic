/**
 * Local device wipe engine for public-device exit (GUI redesign §11.1, item J).
 *
 * Destroys all device-local state so the next person on a public/library PC gets
 * a brand-new auto-created identity with none of the previous person's data
 * reachable. Verifiable post-reload: localStorage/IndexedDB empty, new pub.
 *
 * Legacy key custody lives in localStorage; password-protected/browser-v3 custody lives
 * in dedicated IndexedDB databases; native custody lives behind an OS-keystore bridge.
 * All of them, plus Gun radata, the embedded node's device core (phones, desktop) and caches, are
 * cleared before the caller reloads.
 */
import { IDENTITY_CUSTODY_DATABASE_NAME } from './identity-custody-store';
import { PASSWORD_FREE_CUSTODY_DATABASE_NAME } from './identity-password-free-custody-store';
import { detectNativeCustodyBridge } from '../../shared/native-custody-bridge';
import { withExclusiveErase } from './device-session-lock';
import { MAP_STORE_DATABASE } from './map-store';
import { eraseNodeCore } from './node-core-link';
import { KEPT_AFTER_ERASE_DATABASE, KEPT_IN_PLACE } from './kept-after-erase';

export interface EraseHooks {
  /** Best-effort signed link revocations for any linked identities, while online. */
  revokeLinks?: () => Promise<void>;
  /** Take back what the server shows of me, while online and while I still have my keys (BUG-65). */
  takeBackPublic?: () => Promise<void>;
  /** Reload to a fresh boot (defaults to location.reload). */
  reload?: () => void;
}

/** How long an erase waits for the others to be told: it goes on without them. */
const TELL_OTHERS_MS = 3_000;
export const tellOthers = (work: Promise<unknown>): Promise<unknown> =>
  Promise.race([work.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, TELL_OTHERS_MS))]);

/** Clear every device storage surface. Native-custody removal is mandatory and verified. */
export async function eraseDeviceStorage(): Promise<void> {
  // Native custody is outside Web Storage/IndexedDB. Clear and verify it first; if the OS
  // keystore bridge refuses the operation, fail the erase instead of reloading and silently
  // restoring the supposedly erased identity on the next boot.
  const nativeCustody = detectNativeCustodyBridge();
  if (nativeCustody) {
    const pair = await nativeCustody.read();
    if (pair) {
      await nativeCustody.remove({ pub: pair.pub, epub: pair.epub });
      if (await nativeCustody.read()) {
        throw new Error('Native identity custody remained after erase');
      }
    }
  }
  // On a phone or desktop app the person's records are in the embedded node's store, not the
  // page's. Wiped first, while the page still holds the shell's secret; a refusal fails the erase.
  await eraseNodeCore();
  await clearPageStorage();
}

/**
 * What the page itself keeps, without the node's store and the identity key in the OS. `keepIdentity`: the
 * key stays, and the record that says who I am (`erase-keeping-id.ts`).
 */
export async function clearPageStorage(options: { keepIdentity?: boolean } = {}): Promise<void> {
  const clearLocal = (): void => {
    if (!options.keepIdentity) { localStorage.clear(); return; }
    const stay = new Set<string>(KEPT_IN_PLACE);
    for (const name of Object.keys(localStorage)) if (!stay.has(name)) localStorage.removeItem(name);
  };
  clearLocal();
  sessionStorage.clear();
  const idb = globalThis.indexedDB;
  if (idb) {
    const names = new Set(['radata', 'gun', 'gun-idb', 'iinpublic', MAP_STORE_DATABASE,
      IDENTITY_CUSTODY_DATABASE_NAME, PASSWORD_FREE_CUSTODY_DATABASE_NAME]);
    if (typeof idb.databases === 'function') {
      for (const db of await idb.databases()) if (db.name) names.add(db.name);
    }
    if (options.keepIdentity) {
      for (const name of [IDENTITY_CUSTODY_DATABASE_NAME, PASSWORD_FREE_CUSTODY_DATABASE_NAME, KEPT_AFTER_ERASE_DATABASE]) names.delete(name);
    } else names.add(KEPT_AFTER_ERASE_DATABASE);
    // A blocked deletion is pending, never proof that the user's records are gone.
    const results = await Promise.allSettled([...names].map((name) => new Promise<void>((resolve, reject) => {
      const request = idb.deleteDatabase(name);
      const timer = setTimeout(() => reject(new Error('Device database deletion timed out')), 10_000);
      request.onsuccess = () => { clearTimeout(timer); resolve(); };
      request.onerror = () => { clearTimeout(timer); reject(request.error ?? new Error('Could not erase device database')); };
    })));
    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }
  const storage = globalThis.caches;
  if (storage?.keys) {
    const keys = await storage.keys();
    await Promise.all(keys.map((key) => storage.delete(key)));
  }
  // Background callbacks may have written again while the persistent store closed.
  clearLocal();
  sessionStorage.clear();
}

/**
 * Full erase: best-effort revocations and my public record taken back while still online, then
 * wipe storage and reload to a fresh boot.
 */
export function eraseDevice(hooks: EraseHooks = {}): Promise<void> {
  return withExclusiveErase(() => eraseAndReload(hooks));
}

async function eraseAndReload(hooks: EraseHooks): Promise<void> {
  try {
    await hooks.revokeLinks?.();
  } catch {
    /* best effort */
  }
  if (hooks.takeBackPublic) await tellOthers(hooks.takeBackPublic());
  await eraseDeviceStorage();
  const reload = hooks.reload ?? (() => window.location.reload());
  reload();
}

/** True when the primary storage surfaces are empty of prior identity data. */
export function isDeviceStorageWiped(): boolean {
  try {
    return localStorage.length === 0;
  } catch {
    return false;
  }
}
