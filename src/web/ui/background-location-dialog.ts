import { settingsStorage } from '../services/core-storage';
import { readAppPermissionStatus } from './app-permissions-settings';
import { activateModalAccessibility } from './modal-accessibility';
import type { UiTranslationKey } from './ui-translations';

type T = (key: UiTranslationKey) => string;
type Bridge = { requestBackgroundLocation?: () => void };
const ASKED_KEY = 'iinpublic_background_location_ask_v1';

function bridge(): Bridge | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as { IinPublicNearby?: Bridge }).IinPublicNearby;
}

/** Location is allowed, but only while the app is open. */
export function backgroundLocationMissing(): boolean {
  const status = readAppPermissionStatus();
  return typeof bridge()?.requestBackgroundLocation === 'function' && status?.location === true && status.backgroundLocation === false;
}

/**
 * Says what "Allow all the time" is for before Android asks (Google Play requires this, with the
 * words "even when the app is closed or not in use"). Does nothing when it is already allowed.
 */
export function askForBackgroundLocation(t: T): void {
  if (!backgroundLocationMissing() || document.getElementById('background-location-overlay')) return;
  settingsStorage.setItem(ASKED_KEY, 'asked');
  const overlay = document.createElement('div');
  overlay.id = 'background-location-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-content size-m" role="dialog" aria-modal="true" aria-labelledby="background-location-title">
      <div class="modal-header"><h3 class="modal-title" id="background-location-title">${t('backgroundLocationTitle')}</h3></div>
      <p style="margin-bottom:10px;">${t('backgroundLocationWhy')}</p>
      <p>${t('backgroundLocationHow')}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="background-location-later">${t('backgroundLocationLater')}</button>
        <button type="button" class="btn primary-btn" id="background-location-continue" data-testid="background-location-continue">${t('backgroundLocationContinue')}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  let deactivate = (): void => {};
  const close = (): void => { deactivate(); overlay.remove(); };
  overlay.querySelector('#background-location-later')?.addEventListener('click', close);
  overlay.querySelector('#background-location-continue')?.addEventListener('click', () => {
    close();
    bridge()?.requestBackgroundLocation?.();
  });
  deactivate = activateModalAccessibility(overlay, {
    initialFocus: overlay.querySelector<HTMLElement>('#background-location-continue'),
    restoreFocusTo: null,
    onEscape: close,
  });
}

/** Once by itself, the second time the app is opened: the first start already asks enough. */
export function askForBackgroundLocationOnce(t: T): void {
  if (!backgroundLocationMissing()) return;
  const seen = settingsStorage.getItem(ASKED_KEY);
  if (!seen) settingsStorage.setItem(ASKED_KEY, 'opened');
  else if (seen === 'opened') askForBackgroundLocation(t);
}
