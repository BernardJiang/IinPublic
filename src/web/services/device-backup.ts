/**
 * The backup file from the page's side (BUG-8; `src/node-app/device-backup.ts` writes and reads it).
 * Only where the app has a node of its own and a shell that can put a file where the person wants it
 * (`window.IinPublicBackup`, Android): a browser tab keeps its data in the browser.
 */
import { detectNativeCustodyBridge } from '../../shared/native-custody-bridge';
import { normalizeIdentityPassword } from '../../shared/identity-password-custody';
import { retireNativeDeviceSession } from '../../shared/native-device-session';
import type { SeaPrivateIdentityMaterial } from '../../shared/p2p-runtime';
import { clearPageStorage } from './device-wipe';
import { myConversationsView, myTalksView } from './core-views';
import { nodeRequest } from './node-core-link';

/** The shell. Both calls answer with an `iinpublic-backup` event: the person decides in between. */
type BackupShell = {
  /** Asks where the file goes: `{ chosen: boolean }`. */
  choose(fileName: string): void;
  /** Writes the node's answer to this request there: `{ saved: true }` or `{ error: code }`. */
  save(requestJson: string): void;
  /** Ends the app's process and opens it again. */
  restart(): void;
};
export type BackupErrorCode = 'password' | 'not-a-backup' | 'newer' | 'damaged' | 'full' | 'failed';
export class BackupFailed extends Error {
  constructor(readonly code: BackupErrorCode) { super(code); }
}

const CODES: readonly string[] = ['password', 'not-a-backup', 'newer', 'damaged', 'full'];
const failed = (code: unknown): BackupFailed => new BackupFailed(CODES.includes(String(code)) ? code as BackupErrorCode : 'failed');
const shell = (): BackupShell | undefined => (window as unknown as { IinPublicBackup?: BackupShell }).IinPublicBackup;
export const canBackUp = (): boolean => typeof window !== 'undefined' && Boolean(shell());

/** Throws when the password is too short; both sides of a move must read the same letters (NFC). */
export function backupPassword(password: string): string {
  normalizeIdentityPassword(password);
  return password.normalize('NFC');
}

const answerOf = (ask: () => void): Promise<{ chosen?: boolean; saved?: boolean; error?: string }> => new Promise((resolve) => {
  window.addEventListener('iinpublic-backup', (event) => resolve((event as CustomEvent).detail ?? {}), { once: true });
  ask();
});

async function post(path: string, init: RequestInit = {}): Promise<any> {
  const response = await nodeRequest(`/api/device-backup${path}`, { method: 'POST', ...init });
  const answer = await response?.json().catch(() => null);
  if (!response?.ok || !answer?.ok) throw failed(answer?.code);
  return answer;
}

/**
 * Asks where the file goes, then writes it. False when the person chose no place: nothing happened.
 * Otherwise this device has stopped, done or not, until the app starts again (`keepUsing`).
 */
export async function saveBackup(password: string, identity: SeaPrivateIdentityMaterial, now = new Date()): Promise<boolean> {
  const { pub, priv, epub, epriv } = identity;
  // The day here, not in UTC.
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  const { chosen } = await answerOf(() => shell()!.choose(`IinPublic-${day}.iinpublic`));
  if (!chosen) return false;
  // What the page still has to hand over.
  await Promise.all([myTalksView.flush(), myConversationsView.flush()]);
  retireNativeDeviceSession();
  const { saved, error } = await answerOf(() => shell()!.save(JSON.stringify({ password, identity: { pub, priv, epub, epriv } })));
  if (!saved) throw failed(error);
  return true;
}

/** The person goes on with this copy: the app starts again, as nothing in it runs any more. */
export async function keepUsing(): Promise<void> {
  await post('/resume');
  shell()!.restart();
}
/** The file goes to another install: this copy stays stopped. */
export const stopForGood = (): Promise<void> => post('/saved').then(() => undefined);
export const hasMoved = (): boolean => new URLSearchParams(window.location.search).get('moved') === '1';

/** Opens a backup file and puts it in place of what this device has, then starts the app again. */
export async function restoreBackup(file: Blob, password: string): Promise<void> {
  const custody = detectNativeCustodyBridge();
  if (!custody || !shell()) throw failed('failed');
  const bytes = new TextEncoder().encode(password.normalize('NFC'));
  const { identity } = await post('/restore', {
    body: file,
    headers: { 'content-type': 'application/octet-stream', 'x-backup-password': btoa(String.fromCharCode(...bytes)) },
  }) as { identity: SeaPrivateIdentityMaterial };
  const before = await custody.read();
  const put = async (from: SeaPrivateIdentityMaterial | null, to: SeaPrivateIdentityMaterial | null): Promise<void> => {
    if (from) await custody.remove({ pub: from.pub, epub: from.epub });
    if (to) await custody.write(to);
  };
  retireNativeDeviceSession();
  try {
    await put(before, identity);
    await post('/commit');
  } catch (error) {
    await custody.read().then((now) => put(now, before)).catch(() => undefined);
    throw error instanceof BackupFailed ? error : failed('failed');
  }
  shell()!.restart();
}

/**
 * The first start after a restore: what this page kept (start-up copies, an identity password's
 * record) belongs to the install before it. Not cleared at the restore itself: the browser engine
 * writes such changes seconds later, and the app ends right then.
 */
export const RESTORED_KEY = 'iinpublic_restored_at';
export async function startAfterRestore(): Promise<void> {
  const at = new URLSearchParams(window.location.search).get('restored_at');
  if (!at || localStorage.getItem(RESTORED_KEY) === at) return;
  await clearPageStorage().catch((error) => console.warn('[backup] page storage:', error));
  localStorage.setItem(RESTORED_KEY, at);
}
