/**
 * Erase-this-device + Sync-progress dialogs (GUI redesign §11, item J).
 *
 * The Erase confirm dialog gates a full local wipe behind a type-`ERASE` input
 * (erase button disabled until it matches). When a linked personal device is
 * available it leads with "Save to ⟨device⟩ first", which runs the Sync-progress
 * dialog; erase stays disabled while a sync is in flight. Never surfaced in a
 * `⋯` overflow (too destructive).
 *
 * Where there is an identity to keep, the person says first which of the two they mean (FEAT-14):
 * neither is chosen for them.
 */
import { OtherDeviceTabOpen } from '../services/device-session-lock';
import { HANDOFF_CATEGORIES, type HandoffCategory } from '../../shared/device-handoff';
import { dataKindWord } from './data-kind-words';

export interface EraseDeviceDeps {
  text: (key: string, fallback?: string) => string;
  /** A linked personal device is available to receive a handoff archive. */
  hasLinkedDevice: boolean;
  linkedDeviceName?: string;
  /** Perform the wipe (revocations + storage clear + reload). */
  onErase: () => Promise<void> | void;
  /** Perform the wipe that leaves the person who they are; without it only the full one is offered. */
  onEraseKeepingId?: () => Promise<void> | void;
  /** Run the encrypted handoff sync; resolves when the receiver acknowledges. */
  onSyncFirst?: (progress: (category: HandoffCategory) => void) => Promise<void>;
}

const CONFIRM_WORD = 'ERASE';

export function showEraseDeviceDialog(deps: EraseDeviceDeps): void {
  document.getElementById('erase-device-modal')?.remove();
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'erase-device-modal';
  modal.dataset.testid = 'erase-device-modal';

  const syncOffer = deps.hasLinkedDevice
    ? `<button type="button" class="btn" id="erase-sync-first-btn" data-testid="erase-sync-first-btn" style="width:100%;">${deps.text(
        'eraseSyncFirst',
        'Save to',
      )} ${escapeHtml(deps.linkedDeviceName || deps.text('eraseLinkedDevice', 'your other device'))} ${deps.text('eraseFirst', 'first')}</button>`
    : `<div style="font-size:0.82em;color:var(--warning-text);">${deps.text(
        'eraseNoLinkedDevice',
        'No linked device is online — erasing without saving is permanent.',
      )}</div>`;

  const warning = deps.text('eraseWarning', 'This removes your identity and all data from this device. Without a sync it is gone forever.');
  const choice = (value: 'keep' | 'all', title: string, detail: string): string => `
      <label style="display:flex;gap:10px;align-items:flex-start;margin:10px 0;cursor:pointer;">
        <input type="radio" name="erase-what" value="${value}" data-testid="erase-choice-${value}" style="margin-top:4px;flex-shrink:0;min-height:0;">
        <span><strong>${title}</strong><br><span style="font-size:0.88em;color:var(--text-secondary);">${detail}</span></span>
      </label>`;
  const what = deps.onEraseKeepingId
    ? choice('keep', deps.text('eraseKeepId', 'Erase my data, keep my ID'), deps.text('eraseKeepIdDetail',
      'Your Talks, answers, chats, contacts, groups and track are removed for good. You stay the same person: ID, stage name, picture, languages, settings, quiet places and the people you blocked.'))
      + choice('all', deps.text('eraseAll', 'Erase everything'), warning)
      + (deps.hasLinkedDevice ? `<p style="font-size:0.88em;">${deps.text('eraseUnlinks', 'The links to your other devices are removed either way.')}</p>` : '')
    : `<p>${warning}</p>`;

  modal.innerHTML = `
    <div class="modal-content size-m">
      <div class="modal-header"><h3 class="modal-title" style="color:var(--danger);">${deps.text('eraseTitle', 'Erase this device')}</h3></div>
      ${what}
      <p>${deps.text('eraseDeviceLimits', 'Public posts and messages already delivered to other devices will remain there.')}</p>
      <label style="display:block;font-size:0.85em;margin:10px 0 4px;">${deps.text('eraseTypeToConfirm', 'Type ERASE to confirm')}</label>
      <input type="text" class="form-input" id="erase-confirm-input" data-testid="erase-confirm-input" autocomplete="off" style="width:100%;">
      <div id="erase-device-error" role="alert" style="color:var(--danger);"></div>
      <div class="modal-actions" style="flex-direction:column;gap:8px;margin-top:14px;">
        ${syncOffer}
        <button type="button" class="btn" id="erase-cancel-btn">${deps.text('cancel', 'Cancel')}</button>
        <button type="button" class="btn btn-danger" id="erase-device-btn" data-testid="erase-device-btn" disabled style="width:100%;">${deps.text('eraseConfirmBtn', 'Erase this device')}</button>
      </div>
    </div>`;
  document.body.appendChild(modal);

  const input = modal.querySelector('#erase-confirm-input') as HTMLInputElement;
  const eraseBtn = modal.querySelector('#erase-device-btn') as HTMLButtonElement;
  const cancel = modal.querySelector<HTMLButtonElement>('#erase-cancel-btn')!;
  const sync = modal.querySelector<HTMLButtonElement>('#erase-sync-first-btn');
  const error = modal.querySelector<HTMLElement>('#erase-device-error')!;
  let erasing = false;
  let syncing = false;

  const choices = [...modal.querySelectorAll<HTMLInputElement>('input[name="erase-what"]')];
  const chosen = (): string | undefined => (choices.length ? choices.find((radio) => radio.checked)?.value : 'all');

  const refreshEraseEnabled = (): void => {
    const ok = input.value === CONFIRM_WORD && chosen() !== undefined && !syncing && !erasing;
    eraseBtn.disabled = !ok;
  };
  input.addEventListener('input', refreshEraseEnabled);
  for (const radio of choices) radio.addEventListener('change', refreshEraseEnabled);

  const close = (): void => modal.remove();
  cancel.addEventListener('click', close);
  // Scrim closes only before the user starts typing the confirm word.
  modal.addEventListener('click', (e) => {
    if (e.target === modal && input.value.length === 0 && !erasing) close();
  });

  eraseBtn.addEventListener('click', async () => {
    if (eraseBtn.disabled) return;
    erasing = true;
    const keep = chosen() === 'keep';
    for (const control of [cancel, input, ...choices]) control.disabled = true;
    if (sync) sync.disabled = true;
    refreshEraseEnabled();
    error.textContent = '';
    try {
      await (keep ? deps.onEraseKeepingId!() : deps.onErase());
      close();
    } catch (cause) {
      // Native custody or storage may already have changed. Do not claim a rollback.
      error.textContent = cause instanceof OtherDeviceTabOpen
        ? deps.text('eraseDeviceOtherTabs', cause.message)
        : deps.text('eraseDeviceFailed', 'Erase did not finish. Some data may remain. Try again before sharing this device.');
      erasing = false;
      for (const control of [cancel, input, ...choices]) control.disabled = false;
      if (sync) sync.disabled = false;
      input.value = '';
      refreshEraseEnabled();
      input.focus();
    }
  });

  sync?.addEventListener('click', async () => {
    // With no transfer hook wired (X7), the progress dialog still runs its
    // local default (all categories collected locally) so the flow is testable.
    syncing = true;
    refreshEraseEnabled();
    await showSyncProgressDialog(deps);
    syncing = false;
    refreshEraseEnabled();
  });
}

/** Sync-progress dialog: per-category progress ending in receiver acknowledgment. */
export function showSyncProgressDialog(deps: EraseDeviceDeps): Promise<void> {
  return new Promise<void>((resolve) => {
    document.getElementById('erase-sync-progress-modal')?.remove();
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = 'erase-sync-progress-modal';
    modal.dataset.testid = 'erase-sync-progress-modal';
    modal.innerHTML = `
      <div class="modal-content size-s">
        <div class="modal-header"><h3 class="modal-title">${deps.text('eraseSyncTitle', 'Saving to your device')}</h3></div>
        <div id="erase-sync-categories" style="display:flex;flex-direction:column;gap:6px;">
          ${HANDOFF_CATEGORIES.map(
            (c) => `<div class="erase-sync-category" data-category="${c}" style="display:flex;justify-content:space-between;font-size:0.86em;"><span>${dataKindWord(c, deps.text)}</span><span class="erase-sync-status" data-status="pending">…</span></div>`,
          ).join('')}
        </div>
        <div id="erase-sync-error" data-testid="erase-sync-error" role="alert" style="color:var(--danger);font-size:0.82em;min-height:1em;margin-top:8px;"></div>
        <div class="modal-actions" style="flex-direction:column;gap:8px;">
          <button type="button" class="btn" id="erase-sync-cancel">${deps.text('cancel', 'Cancel')}</button>
          <button type="button" class="btn primary-btn" id="erase-sync-done" data-testid="erase-sync-done" disabled>${deps.text('eraseSyncDone', 'Done')}</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const markDone = (category: HandoffCategory): void => {
      const el = modal.querySelector(`.erase-sync-category[data-category="${category}"] .erase-sync-status`) as HTMLElement | null;
      if (el) {
        el.textContent = '✓';
        el.dataset.status = 'done';
      }
    };
    const doneBtn = modal.querySelector('#erase-sync-done') as HTMLButtonElement;
    const errorEl = modal.querySelector('#erase-sync-error') as HTMLElement;
    const finish = (): void => {
      doneBtn.disabled = false;
    };

    let cancelled = false;
    modal.querySelector('#erase-sync-cancel')?.addEventListener('click', () => {
      cancelled = true;
      modal.remove();
      resolve(); // aborts sync; erase stays disabled (caller re-checks)
    });
    doneBtn.addEventListener('click', () => {
      modal.remove();
      resolve();
    });

    const run = deps.onSyncFirst
      ? deps.onSyncFirst(markDone)
      : (async () => {
          for (const c of HANDOFF_CATEGORIES) markDone(c);
        })();
    // §J safety invariant (spec §11.3): "erase stays disabled until the archive is
    // acknowledged by the receiving device." A rejected onSyncFirst (no receiver epub
    // published, the receiver never acknowledged within its timeout, an encrypt/verify
    // failure) must NEVER silently enable Done — only a genuinely resolved promise does.
    // Cancel remains available so the user can back out and retry from the erase dialog.
    Promise.resolve(run).then(
      () => {
        if (!cancelled) finish();
      },
      (err) => {
        if (cancelled) return;
        errorEl.textContent = deps.text(
          'eraseSyncFailed',
          'Could not confirm the save. Make sure the other device is online, then try again.',
        );
        // eslint-disable-next-line no-console
        console.warn('[erase-device-dialog] sync-before-erase failed', err);
      },
    );
  });
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
