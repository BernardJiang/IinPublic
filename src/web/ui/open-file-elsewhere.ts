import { saveObjectUrlAs } from './browser-file-save';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

/** The Android shell (SharedFileBridge.kt): the page hands over the bytes, the phone picks the app. */
export type SharedFileBridge = {
  begin: (name: string, mimeType: string) => string;
  append: (token: string, base64: string) => boolean;
  open: (token: string) => boolean;
};

type OpenFileDeps = {
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
  notify: (message: string) => void;
};

/** A multiple of 3, so every part is base64 without padding in the middle. */
const PART_BYTES = 384 * 1024;

export function sharedFileBridge(): SharedFileBridge | null {
  const bridge = (window as unknown as { IinPublicFiles?: SharedFileBridge }).IinPublicFiles;
  return bridge && typeof bridge.begin === 'function' ? bridge : null;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

/** False when no app on the phone opens this kind of file. */
export async function handToPhoneApp(bridge: SharedFileBridge, bytes: Uint8Array, name: string, mimeType: string): Promise<boolean> {
  const token = bridge.begin(name, mimeType);
  if (!token) return false;
  for (let i = 0; i < bytes.length; i += PART_BYTES) {
    if (!bridge.append(token, base64(bytes.subarray(i, i + PART_BYTES)))) return false;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return bridge.open(token);
}

/**
 * IinPublic shows photos itself and nothing else (owner, 2026-12-25). Any other file goes to its own
 * app, after a warning that this leaves IinPublic: on the phone directly, in a browser as a saved
 * file. Never in a browser tab: a page made from a stranger's file would run as part of this app.
 */
export function openFileElsewhere(objectUrl: string, name: string, mimeType: string, deps: OpenFileDeps): void {
  const bridge = sharedFileBridge();
  document.getElementById('leave-app-modal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'leave-app-modal';
  modal.dataset.testid = 'leave-app-modal';
  modal.className = 'modal-overlay';
  modal.style.zIndex = '2000';
  modal.innerHTML = `
    <div class="modal-content size-s">
      <div class="modal-header"><h2 class="modal-title">${escapeHtml(deps.t('leaveAppTitle'))}</h2></div>
      <p class="leave-app-text">${escapeHtml(deps.tf(bridge ? 'leaveAppOpenBody' : 'leaveAppSaveBody', { name }))}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-testid="leave-app-cancel">${escapeHtml(deps.t('cancel'))}</button>
        <button type="button" class="btn btn-primary" data-testid="leave-app-open">${escapeHtml(deps.t(bridge ? 'leaveAppOpen' : 'leaveAppSave'))}</button>
      </div>
    </div>`;
  const close = () => modal.remove();
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  modal.querySelector('[data-testid="leave-app-cancel"]')!.addEventListener('click', close);
  modal.querySelector('[data-testid="leave-app-open"]')!.addEventListener('click', () => {
    close();
    void (async () => {
      if (!bridge) return saveObjectUrlAs(objectUrl, name, mimeType);
      const bytes = new Uint8Array(await (await fetch(objectUrl)).arrayBuffer());
      if (!await handToPhoneApp(bridge, bytes, name, mimeType)) deps.notify(deps.tf('leaveAppNoApp', { name }));
    })().catch((error) => {
      console.warn('[files] could not hand over a file:', error);
      deps.notify(deps.tf('leaveAppNoApp', { name }));
    });
  });
  document.body.appendChild(modal);
}
