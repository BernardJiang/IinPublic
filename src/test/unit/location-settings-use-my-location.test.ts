/** @jest-environment jsdom */

import { bindQuietPlaces, renderLocationSection, renderQuietSection } from '../../web/ui/location-settings';
import { setClosedLocationEnabled } from '../../web/ui/ui-settings-storage';
import { loadConnectivitySettings } from '../../web/ui/connectivity-settings';
import { LocationPrivacy } from '../../shared/location';
import { isLocationPermissionDenied } from '../../web/services/encounter-location';

// OPEN-54: a phone whose location was denied (or never asked) needs a way to ask the OS again.
describe('Settings → "Use my location"', () => {
  const render = (hasGps: boolean, gpsFixUnavailable: boolean) => {
    document.body.innerHTML = renderLocationSection({
      t: (key) => key,
      connectivity: loadConnectivitySettings(),
      hasGps,
      traveler: gpsFixUnavailable,
      gpsFixUnavailable,
      encounterBlock: '',
    });
    return document.querySelector('[data-testid="settings-use-my-location"]');
  };

  it('is offered when a GPS device has no fix', () => {
    expect(render(true, true)).not.toBeNull();
  });

  it('is not offered once a real fix is in hand', () => {
    expect(render(true, false)).toBeNull();
  });

  it('is not offered on a device that cannot share location at all', () => {
    expect(render(false, true)).toBeNull();
  });
});

describe('Settings → daily whereabouts', () => {
  it('is an explicit resident-device opt-in with a precise-history disclosure', () => {
    document.body.innerHTML = renderLocationSection({
      t: (key) => key,
      connectivity: loadConnectivitySettings(),
      hasGps: true,
      traveler: false,
      whereaboutsTracking: true,
      encounterBlock: '',
    });
    expect(document.querySelector<HTMLInputElement>('[data-testid="settings-whereabouts-tracking"]')?.checked).toBe(true);
    expect(document.querySelector('[data-testid="settings-whereabouts-erase"]')).not.toBeNull();
    expect(document.body.textContent).toContain('whereaboutsTrackingHelp');
  });

  it('allows a Traveler to erase prior GPS history without turning recording back on', () => {
    document.body.innerHTML = renderLocationSection({
      t: (key) => key,
      connectivity: loadConnectivitySettings(),
      hasGps: true,
      traveler: true,
      whereaboutsTracking: true,
      encounterBlock: '',
    });
    expect(document.querySelector('[data-testid="settings-whereabouts-tracking"]')).toBeNull();
    expect(document.querySelector('[data-testid="settings-whereabouts-erase"]')).not.toBeNull();
  });

  it('does not offer Node-owned precise history in a browser-only session', () => {
    document.body.innerHTML = renderLocationSection({
      t: (key) => key,
      connectivity: loadConnectivitySettings(),
      hasGps: true,
      traveler: false,
      whereaboutsAvailable: false,
      encounterBlock: '',
    });
    expect(document.querySelector('[data-testid="settings-whereabouts-tracking"]')).toBeNull();
  });
});

// 2026-10-17 (native-app/35 on a P30): location turned off after a session that saved a real fix.
// The boot reused the saved fix, the denial was treated like a slow fix, and the phone stayed at
// its old position with no "Use my location". A denial must be told apart from other failures.
describe('a refused location request', () => {
  const geolocation = (navigator as unknown as { geolocation?: unknown }).geolocation;
  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', { value: geolocation, configurable: true });
  });

  const failWith = async (code: number): Promise<unknown> => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (_ok: unknown, fail: (error: unknown) => void) => fail({ code, message: 'nope' }) },
    });
    return LocationPrivacy.getCurrentLocation().then(() => null, (error) => error);
  };

  it('is recognised as a denial, so the phone becomes a Traveler even with a saved fix', async () => {
    expect(isLocationPermissionDenied(await failWith(1))).toBe(true);
  });

  it('is not confused with a timeout or an unavailable fix', async () => {
    expect(isLocationPermissionDenied(await failWith(3))).toBe(false);
    expect(isLocationPermissionDenied(await failWith(2))).toBe(false);
    expect(isLocationPermissionDenied(new Error('other'))).toBe(false);
  });
});

// Owner, 2026-12-26: off until switched on, and never asked for by itself.
describe('Settings → "Follow my location while the app is closed"', () => {
  const phone = (status: Record<string, unknown> | null) => {
    (window as any).IinPublicNearby = status ? { permissionStatus: () => JSON.stringify(status), requestBackgroundLocation: () => undefined } : undefined;
    document.body.innerHTML = renderLocationSection({
      t: (key) => key, connectivity: loadConnectivitySettings(), hasGps: true, traveler: false, whereaboutsTracking: true, encounterBlock: '',
    }) + renderQuietSection((key) => key, false);
    return {
      box: document.querySelector<HTMLInputElement>('[data-testid="settings-closed-location"]'),
      tap: document.querySelector<HTMLElement>('[data-testid="settings-quiet-background"]'),
      note: document.querySelector('[data-testid="settings-quiet-only-open"]'),
    };
  };
  afterEach(() => { setClosedLocationEnabled(false); delete (window as any).IinPublicNearby; });

  it('is off at first, and quiet places say that they need the open app', () => {
    const { box, tap } = phone({ location: true, backgroundLocation: false });
    expect(box?.checked).toBe(false);
    expect(tap?.textContent).toContain('quietOnlyWhileOpen');
    const followClosed = jest.fn();
    const rerender = jest.fn();
    bindQuietPlaces({ t: (key) => key, followClosed, rerender });
    tap!.click();
    expect(followClosed).toHaveBeenCalledTimes(1);
    expect(rerender).toHaveBeenCalledTimes(1);
  });

  it('stays off where Android already allows location all the time', () => {
    const { box, tap } = phone({ location: true, backgroundLocation: true });
    expect(box?.checked).toBe(false);
    expect(tap).not.toBeNull();
  });

  it('switched on and allowed, the note is gone', () => {
    setClosedLocationEnabled(true);
    const { box, tap, note } = phone({ location: true, backgroundLocation: true });
    expect(box?.checked).toBe(true);
    expect(tap ?? note).toBeNull();
  });

  it('is not shown in a build without the Android permission, nor in a browser', () => {
    setClosedLocationEnabled(true); // from a build that had it
    const released = phone({ location: true });
    expect([released.box, released.tap]).toEqual([null, null]);
    expect(released.note?.textContent).toBe('quietOnlyWhileOpen');
    const browser = phone(null);
    expect([browser.box, browser.tap, browser.note]).toEqual([null, null, null]);
  });
});
