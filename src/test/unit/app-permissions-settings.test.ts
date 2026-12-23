import {
  bindAppPermissionsSettings,
  hasAppPermissionsBridge,
  readAppPermissionStatus,
  renderAppPermissionRows,
} from '../../web/ui/app-permissions-settings';
import { uiText, type UiTranslationKey } from '../../web/ui/ui-translations';

const t = (key: UiTranslationKey): string => uiText('en', key);

describe('Settings → App permissions', () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('is shown only when the native shell reports permission status', () => {
    (globalThis as { window?: unknown }).window = {};
    expect(hasAppPermissionsBridge()).toBe(false);
    (globalThis as { window?: unknown }).window = { IinPublicNearby: { permissionStatus: () => '{}' } };
    expect(hasAppPermissionsBridge()).toBe(true);
  });

  it('shows each permission as Android currently reports it', () => {
    (globalThis as { window?: unknown }).window = {
      IinPublicNearby: { permissionStatus: () => JSON.stringify({ notifications: true, location: false, nearby: true, camera: false }) },
    };
    const html = renderAppPermissionRows(t, readAppPermissionStatus());
    expect(html).toContain('data-testid="app-permission-notifications" data-allowed="true"');
    expect(html).toContain('data-testid="app-permission-location" data-allowed="false"');
    expect(html).toContain('data-testid="app-permission-nearby" data-allowed="true"');
    expect(html).toContain('data-testid="app-permission-camera" data-allowed="false"');
    expect(html).toContain('Not allowed');
    expect(html).not.toContain('app-permission-backgroundLocation');
    expect(renderAppPermissionRows(t, { notifications: true, location: true, backgroundLocation: false, nearby: true, camera: true }))
      .toContain('data-testid="app-permission-backgroundLocation" data-allowed="false"');
  });

  it('a Settings redraw replaces its visibility listener instead of adding one more', () => {
    // A page that stayed visible gained one listener per Settings render (2026-12-17).
    const listeners = new Set<unknown>();
    const fakeDocument = {
      getElementById: () => ({ addEventListener: () => undefined, innerHTML: '' }),
      addEventListener: (_type: string, fn: unknown) => { listeners.add(fn); },
      removeEventListener: (_type: string, fn: unknown) => { listeners.delete(fn); },
      visibilityState: 'visible',
    };
    (globalThis as { window?: unknown }).window = {};
    (globalThis as { document?: unknown }).document = fakeDocument;
    try {
      for (let render = 0; render < 5; render += 1) bindAppPermissionsSettings(t);
      expect(listeners.size).toBe(1);
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  it('treats an unreadable status as not allowed rather than failing', () => {
    (globalThis as { window?: unknown }).window = { IinPublicNearby: { permissionStatus: () => 'not json' } };
    expect(readAppPermissionStatus()).toBeNull();
    expect(renderAppPermissionRows(t, null)).not.toContain('data-allowed="true"');
  });
});
