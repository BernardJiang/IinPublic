/**
 * Reads the native-shell identity a packaged app (mobile WebView, Electron) exposes to the web
 * bundle it's hosting — either through `window.iinpublicNative` (a real preload-injected bridge
 * object) or the `?native_platform=`/`?app_version=` query params `MainActivity.kt` appends to
 * its loopback URL. Both channels carry the same two fields; this is the one place that reads
 * either, so `settings-view.ts` (the "IinPublic version" line), `app-download-banner.ts`, and
 * `app-update-reminder-view.ts` all agree on exactly what "native" and "this device's version"
 * mean instead of each re-deriving it slightly differently.
 */

import { APP_VERSION } from '../../shared/app-version';

export type NativeHostInfo = {
  version: string;
  platform: string;
};

/** `platform` is `'web'` and `version` is this build's own (`APP_VERSION`) when nothing native
 * answers. A number everywhere: until 1.0.504 a phone's node said 'web' here, so two phones could not
 * tell each other's version. */
export function readNativeHostInfo(): NativeHostInfo {
  // The embedded node runs the same WebRTC session code without a page (Android unattended
  // service): it reports the build's version and its own platform.
  if (typeof window === 'undefined') {
    return {
      version: String(process.env.IINPUBLIC_APP_VERSION || APP_VERSION),
      platform: String(process.env.IINPUBLIC_NATIVE_PLATFORM || 'node'),
    };
  }
  const nativeHost = (
    window as unknown as { iinpublicNative?: { version?: string; platform?: string } }
  ).iinpublicNative;
  const query = new URLSearchParams(window.location.search);
  const version = String(nativeHost?.version || query.get('app_version') || process.env.IINPUBLIC_APP_VERSION || APP_VERSION);
  const platform = nativeHost?.platform || query.get('native_platform') || 'web';
  return { version, platform };
}
