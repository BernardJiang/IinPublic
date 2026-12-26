import { activateModalAccessibility } from './modal-accessibility';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';
import type { SeaPrivateIdentityMaterial } from '../../shared/p2p-runtime';
import { BackupFailed, backupPassword, keepUsing, restoreBackup, saveBackup, stopForGood, type BackupErrorCode } from '../services/device-backup';

/** Settings → App data: save this device into a file, or take one in; also the screen of a copy whose data moved on (BUG-8). */
export type BackupDialogDeps = { t: (key: UiTranslationKey) => string };
export const WEBSITE = 'https://www.iinpublic.com';

const ERRORS: Record<BackupErrorCode, UiTranslationKey> = {
  password: 'backupErrorPassword', 'not-a-backup': 'backupErrorNotABackup', newer: 'backupErrorNewer',
  damaged: 'backupErrorDamaged', full: 'backupErrorFull', failed: 'backupErrorFailed',
};
const errorText = (deps: BackupDialogDeps, error: unknown): string => deps.t(ERRORS[error instanceof BackupFailed ? error.code : 'failed']);

function open(deps: BackupDialogDeps, title: UiTranslationKey, body: string, closable = true) {
  document.getElementById('device-backup-modal')?.remove();
  const opener = document.activeElement as HTMLElement | null;
  const modal = document.createElement('div');
  modal.id = 'device-backup-modal';
  modal.className = 'modal-overlay';
  modal.dataset.testid = 'device-backup-modal';
  modal.innerHTML = `
    <div class="modal-content size-s" role="dialog" aria-modal="true" aria-labelledby="device-backup-title">
      <div class="modal-header"><h3 class="modal-title" id="device-backup-title">${escapeHtml(deps.t(title))}</h3></div>
      ${body}
      <p id="device-backup-status" data-testid="device-backup-status" role="alert" class="device-backup-status"></p>
    </div>`;
  document.body.appendChild(modal);
  let busy = !closable;
  const close = (): void => { if (busy) return; deactivate(); modal.remove(); };
  const deactivate = activateModalAccessibility(modal, {
    initialFocus: modal.querySelector<HTMLElement>('input') ?? modal.querySelector<HTMLElement>('.primary-btn, #device-backup-stay'), restoreFocusTo: opener, onEscape: close,
  });
  modal.querySelector('[data-backup-cancel]')?.addEventListener('click', close);
  const status = modal.querySelector<HTMLElement>('#device-backup-status')!;
  // Above the buttons: below them it is off a small phone's screen.
  modal.querySelector('.modal-actions')?.before(status);
  return {
    modal,
    say: (text: string) => { status.textContent = text; if (text) status.scrollIntoView?.({ block: 'nearest' }); },
    lock: (on: boolean) => {
      busy = on;
      modal.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input').forEach((control) => { control.disabled = on; });
    },
    shut: () => { deactivate(); modal.remove(); },
  };
}

const passwordField = (deps: BackupDialogDeps, id: string, label: UiTranslationKey): string => `
  <label class="device-backup-field"><span>${escapeHtml(deps.t(label))}</span>
    <input type="password" class="form-input" id="${id}" data-testid="${id}" autocomplete="new-password" autocapitalize="off" spellcheck="false"></label>`;
const actions = (deps: BackupDialogDeps, submit: UiTranslationKey): string => `
  <div class="modal-actions">
    <button type="button" class="btn" data-backup-cancel>${escapeHtml(deps.t('cancel'))}</button>
    <button type="submit" class="btn primary-btn" data-testid="device-backup-submit">${escapeHtml(deps.t(submit))}</button>
  </div>`;
const paragraphs = (deps: BackupDialogDeps, ...keys: UiTranslationKey[]): string => keys.map((key) => `<p class="device-backup-text">${escapeHtml(deps.t(key))}</p>`).join('');

export function showSaveBackupDialog(deps: BackupDialogDeps & { identity: () => SeaPrivateIdentityMaterial | null | undefined }): void {
  const { modal, say, lock, shut } = open(deps, 'backupSaveTitle', `
    ${paragraphs(deps, 'backupSaveIntro', 'backupSavePasswordHelp')}
    <form id="device-backup-form">
      ${passwordField(deps, 'device-backup-password', 'backupPassword')}
      ${passwordField(deps, 'device-backup-password-again', 'backupPasswordAgain')}
      ${actions(deps, 'backupSaveAction')}
    </form>`);
  const field = (id: string) => modal.querySelector<HTMLInputElement>(`#${id}`)!;
  modal.querySelector('form')!.addEventListener('submit', async (event) => {
    event.preventDefault();
    const identity = deps.identity();
    let password: string;
    try { password = backupPassword(field('device-backup-password').value); } catch { say(deps.t('identityPasswordStrengthGuidance')); return; }
    if (password !== field('device-backup-password-again').value.normalize('NFC')) { say(deps.t('backupPasswordsDiffer')); return; }
    if (!identity) { say(deps.t('backupErrorFailed')); return; }
    lock(true);
    say(deps.t('backupSaving'));
    try {
      if (!await saveBackup(password, identity)) { lock(false); say(''); return; }
      shut();
      showSavedDialog(deps);
    } catch (error) {
      console.warn('[backup]', error);
      const text = errorText(deps, error);
      shut();
      showFailedDialog(deps, text);
    }
  });
}

function goOn(deps: BackupDialogDeps, dialog: ReturnType<typeof open>, button: string): void {
  dialog.modal.querySelector(button)!.addEventListener('click', () => {
    dialog.lock(true);
    void keepUsing().catch(() => { dialog.lock(false); dialog.say(deps.t('backupErrorFailed')); });
  });
}

/** This device stands still from here on: the file holds exactly what it has. */
function showSavedDialog(deps: BackupDialogDeps): void {
  const dialog = open(deps, 'backupSavedTitle', `
    ${paragraphs(deps, 'backupSavedQuestion')}
    <div class="modal-actions">
      <button type="button" class="btn" id="device-backup-move" data-testid="device-backup-move">${escapeHtml(deps.t('backupMoveAction'))}</button>
      <button type="button" class="btn primary-btn" id="device-backup-stay" data-testid="device-backup-stay">${escapeHtml(deps.t('backupStayAction'))}</button>
    </div>`, false);
  goOn(deps, dialog, '#device-backup-stay');
  dialog.modal.querySelector('#device-backup-move')!.addEventListener('click', () => {
    dialog.lock(true);
    void stopForGood().then(() => { dialog.shut(); showMovedScreen(deps); }).catch(() => { dialog.lock(false); dialog.say(deps.t('backupErrorFailed')); });
  });
}

function showFailedDialog(deps: BackupDialogDeps, text: string): void {
  const dialog = open(deps, 'backupNotSavedTitle', `
    <div class="modal-actions"><button type="button" class="btn primary-btn" id="device-backup-stay" data-testid="device-backup-stay">${escapeHtml(deps.t('backupStayAction'))}</button></div>`, false);
  dialog.say(text);
  goOn(deps, dialog, '#device-backup-stay');
}

/** All that a copy shows whose data is in a backup file: used in two places, a person would be there twice. */
export function showMovedScreen(deps: BackupDialogDeps): void {
  const dialog = open(deps, 'backupMovedTitle', `
    <p class="device-backup-text">${escapeHtml(deps.t('backupMovedIntro'))}</p>
    <ol class="device-backup-text" data-testid="device-backup-steps">
      <li>${escapeHtml(deps.t('backupMovedStepUninstall'))}</li>
      <li>${escapeHtml(deps.t('backupMovedStepInstall'))} <a href="${WEBSITE}" rel="noopener">iinpublic.com</a></li>
      <li>${escapeHtml(deps.t('backupMovedStepRestore'))}</li>
    </ol>
    <div class="modal-actions"><button type="button" class="btn" id="device-backup-stay" data-testid="device-backup-stay">${escapeHtml(deps.t('backupStayAction'))}</button></div>`, false);
  dialog.modal.classList.add('device-backup-moved');
  goOn(deps, dialog, '#device-backup-stay');
}

export function showRestoreBackupDialog(deps: BackupDialogDeps): void {
  const { modal, say, lock } = open(deps, 'backupRestoreTitle', `
    ${paragraphs(deps, 'backupRestoreIntro')}
    <form id="device-backup-form">
      <label class="device-backup-field"><span>${escapeHtml(deps.t('backupFile'))}</span>
        <input type="file" id="device-backup-file" data-testid="device-backup-file"></label>
      ${passwordField(deps, 'device-backup-password', 'backupPassword')}
      ${actions(deps, 'backupRestoreAction')}
    </form>`);
  modal.querySelector('form')!.addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = modal.querySelector<HTMLInputElement>('#device-backup-file')!.files?.[0];
    const password = modal.querySelector<HTMLInputElement>('#device-backup-password')!.value;
    if (!file || !password) { say(deps.t('backupRestoreMissing')); return; }
    lock(true);
    say(deps.t('backupRestoring'));
    // Done, the app starts again: nothing to say after it.
    try { await restoreBackup(file, password); } catch (error) {
      console.warn('[backup]', error);
      lock(false);
      say(errorText(deps, error));
    }
  });
}
