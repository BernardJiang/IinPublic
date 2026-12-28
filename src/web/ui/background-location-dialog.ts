import { readAppPermissionStatus } from './app-permissions-settings';
import { activateModalAccessibility } from './modal-accessibility';
import { getClosedLocationEnabled } from './ui-settings-storage';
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

/** Switched on here and allowed by Android: a closed app follows the phone. */
export function closedLocationOn(): boolean {
  const status = readAppPermissionStatus();
  return getClosedLocationEnabled() && status?.location === true && status.backgroundLocation === true;
}

/** Somebody who just saved a quiet place wants it to work in their pocket too. Not for who refused location altogether. */
export function closedLocationWorthOffering(): boolean {
  return closedLocationOffered() && readAppPermissionStatus()?.location === true && !closedLocationOn();
}

/**
 * Says what a closed app uses location for, before it is switched on and before Android asks (Google Play requires
 * this, with the words "even when the app is closed or not in use"). `agreed` runs only after a tap on "Agree":
 * closing it in any other way leaves everything off. `granted` runs once Android has allowed it all the time.
 */
export function askForClosedLocation(t: T, on: { agreed: () => void; granted: () => void }): void {
  if (document.getElementById('background-location-overlay')) return;
  const androidAsks = readAppPermissionStatus()?.backgroundLocation === false;
  const overlay = document.createElement('div');
  overlay.id = 'background-location-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-content size-m" role="dialog" aria-modal="true" aria-labelledby="background-location-title">
      <div class="modal-header"><h3 class="modal-title" id="background-location-title">${t('backgroundLocationTitle')}</h3></div>
      <p style="margin-bottom:10px;">${t('backgroundLocationWhy')}</p>
      <p>${t('backgroundLocationHow')}${androidAsks ? ` ${t('backgroundLocationNext')}` : ''}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" id="background-location-later" data-testid="background-location-later">${t('backgroundLocationLater')}</button>
        <button type="button" class="btn primary-btn" id="background-location-agree" data-testid="background-location-agree">${t('backgroundLocationAgree')}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  let deactivate = (): void => {};
  const close = (): void => { deactivate(); overlay.remove(); };
  overlay.querySelector('#background-location-later')?.addEventListener('click', close);
  overlay.querySelector('#background-location-agree')?.addEventListener('click', () => {
    close();
    on.agreed();
    if (!androidAsks) return;
    window.addEventListener('iinpublic-background-location-granted', on.granted, { once: true });
    bridge()?.requestBackgroundLocation?.();
  });
  deactivate = activateModalAccessibility(overlay, {
    initialFocus: overlay.querySelector<HTMLElement>('#background-location-agree'),
    restoreFocusTo: null,
    onEscape: close,
  });
}
