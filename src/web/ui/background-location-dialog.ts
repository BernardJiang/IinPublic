import { readAppPermissionStatus } from './app-permissions-settings';
import { activateModalAccessibility } from './modal-accessibility';
import type { UiTranslationKey } from './ui-translations';

type T = (key: UiTranslationKey) => string;
type Bridge = { requestBackgroundLocation?: () => void };

function bridge(): Bridge | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as { IinPublicNearby?: Bridge }).IinPublicNearby;
}

/** Can this build follow the phone with the app closed? Only a phone app that names the Android permission. */
export function closedLocationOffered(): boolean {
  return readAppPermissionStatus()?.backgroundLocation !== undefined;
}

/** Location is allowed, but only while the app is open. */
export function backgroundLocationMissing(): boolean {
  const status = readAppPermissionStatus();
  return typeof bridge()?.requestBackgroundLocation === 'function' && status?.location === true && status.backgroundLocation === false;
}

/**
 * Says what "Allow all the time" is for before Android asks (Google Play requires this, with the
 * words "even when the app is closed or not in use"). Only after the switch in Settings was turned on, never
 * by itself. Does nothing when it is already allowed.
 */
export function askForBackgroundLocation(t: T): void {
  if (!backgroundLocationMissing() || document.getElementById('background-location-overlay')) return;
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
