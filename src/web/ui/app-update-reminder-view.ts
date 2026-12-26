import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';
import { isNewerVersion } from '../../shared/semver-compare';
import { readNativeHostInfo } from './native-host-info';
import { renderUpdateAvailableBadge } from './notification-badges';
import { settingsStorage } from '../services/core-storage';

import { fetchWithTimeout } from '../services/fetch-with-timeout';

/** Every hub call here gives up after 5 s (docs/testing/gui-responsiveness-audit.md F16). */
const boundedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => fetchWithTimeout(input, init, 5_000);
/**
 * docs/TODO.md OPEN-33: a sideloaded Android APK (not Play Store) has no update channel at all —
 * this is a reminder only, never a silent self-update. Compares `GET /api/downloads`'s published
 * `version` against this device's own running version (the `?app_version=` query param
 * MainActivity.kt already appends — the same value settings-view.ts reads for the "IinPublic
 * version" line) and, when the server's is newer, shows a dismissible banner linking straight to
 * the APK. Deliberately Android-only for now: the web build always serves its current version on
 * load (nothing to remind), and desktop's own in-app electron-updater (OPEN-33's other half)
 * already covers Mac/Windows without needing this banner too.
 *
 * A Play install is updated by Google Play: no notice. The phone's own node passes the question on to
 * the hub (`downloads-routes.ts`); until 1.0.461 it answered for itself, so nobody ever saw this.
 * Android updates an app only with a file of the same signer. When the website's file has another one,
 * the notice leads to the backup file instead (BUG-8).
 */

export type AppUpdateReminderDeps = {
  apiBase: string;
  /** Settings → Save a backup file. */
  saveBackup?: () => void;
  t: (key: UiTranslationKey) => string;
  tf: (key: UiTranslationKey, values: Record<string, string | number>) => string;
};

const DISMISSED_VERSION_STORAGE_KEY = 'iinpublic_update_reminder_dismissed_version';

/** Pure — no DOM, no fetch — so the actual "should this banner show" decision is unit-testable
 * without a browser environment. `dismissedVersion` is whatever version the operator already
 * dismissed a reminder for (or null); a reminder for that SAME version stays dismissed, but a
 * still-newer version published afterward reminds again. */
export function shouldShowUpdateReminder(
  serverVersion: string | null | undefined,
  runningVersion: string,
  dismissedVersion: string | null,
): boolean {
  if (!serverVersion) return false;
  if (!isNewerVersion(serverVersion, runningVersion)) return false;
  if (dismissedVersion && !isNewerVersion(serverVersion, dismissedVersion)) return false;
  return true;
}

function readDismissedVersion(): string | null {
  try {
    return settingsStorage.getItem(DISMISSED_VERSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeDismissedVersion(version: string): void {
  try {
    settingsStorage.setItem(DISMISSED_VERSION_STORAGE_KEY, version);
  } catch {
    /* localStorage unavailable/full — the banner just reappears next launch, harmless */
  }
}

export async function renderAppUpdateReminderBanner(deps: AppUpdateReminderDeps): Promise<void> {
  const { version: runningVersion, platform: nativePlatform } = readNativeHostInfo();
  if (nativePlatform !== 'android') return; // desktop has its own in-app updater; web is always current
  const query = new URLSearchParams(window.location.search);
  if (query.get('install_source') === 'play') return;
  if (!deps.apiBase) return;
  const shell = document.querySelector('.app-container');
  if (!shell || document.getElementById('app-update-reminder-banner')) return;

  let manifest: { version?: string; android?: string | null; androidSigner?: string | null } = {};
  try {
    const res = await boundedFetch(`${deps.apiBase}/api/downloads`, { cache: 'no-store' });
    if (res.ok) manifest = await res.json();
  } catch {
    return; // offline/unreachable — no reminder this launch, not an error state to show
  }

  if (!shouldShowUpdateReminder(manifest.version, runningVersion, readDismissedVersion())) return;
  const downloadUrl = manifest.android || null;
  if (!downloadUrl) return; // server knows a newer version exists but hasn't published the APK yet

  const serverVersion = manifest.version as string;
  const signer = query.get('app_signer');
  const otherSigner = Boolean(deps.saveBackup && signer && manifest.androidSigner && signer !== manifest.androidSigner);
  const banner = document.createElement('div');
  banner.id = 'app-update-reminder-banner';
  banner.className = 'app-download-banner';
  banner.setAttribute('data-testid', 'app-update-reminder-banner');
  banner.innerHTML = `
    <span class="app-download-banner-text">${escapeHtml(deps.tf(otherSigner ? 'appUpdateReminderMove' : 'appUpdateReminderText', { version: serverVersion }))}</span>
    ${otherSigner
    ? `<button type="button" class="app-download-banner-link" data-testid="app-update-reminder-backup">${escapeHtml(deps.t('backupSaveTitle'))}</button>`
    : `<a class="app-download-banner-link" href="${escapeHtml(downloadUrl)}" data-testid="app-update-reminder-link">${escapeHtml(deps.t('appUpdateReminderGetUpdate'))}</a>`}
    <button type="button" class="app-download-banner-dismiss" aria-label="${escapeHtml(deps.t('appDownloadBannerDismiss'))}" data-testid="app-update-reminder-dismiss">×</button>`;
  banner.querySelector('[data-testid="app-update-reminder-backup"]')?.addEventListener('click', () => deps.saveBackup?.());
  banner.querySelector('.app-download-banner-dismiss')?.addEventListener('click', () => {
    writeDismissedVersion(serverVersion);
    banner.remove();
    renderUpdateAvailableBadge(false);
  });
  shell.prepend(banner);
  renderUpdateAvailableBadge(true);
}
