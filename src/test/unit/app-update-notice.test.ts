/** @jest-environment jsdom */
import { renderAppUpdateReminderBanner } from '../../web/ui/app-update-reminder-view';
import { hubDownloads } from '../../server/routes/downloads-routes';
import { uiText } from '../../web/ui/ui-translations';

const APK = 'https://www.iinpublic.com/downloads/IinPublic-1.0.500-android.apk';
const [OURS, PLAYS] = ['a'.repeat(64), 'b'.repeat(64)];
const saveBackup = jest.fn();
async function notice(query: string, manifest: Record<string, unknown> = {}): Promise<HTMLElement | null> {
  document.body.innerHTML = '<div class="app-container"></div>';
  window.history.replaceState(null, '', `/?native_platform=android&app_version=1.0.462${query}`);
  (window as any).fetch = jest.fn(async () => ({ ok: true, json: async () => ({ version: '1.0.500', android: APK, ...manifest }) }));
  await renderAppUpdateReminderBanner({
    apiBase: 'http://127.0.0.1:8088', saveBackup, t: (key) => uiText('en', key),
    tf: (key, values) => uiText('en', key).replace('{version}', String(values.version)),
  });
  return document.getElementById('app-update-reminder-banner');
}

it('leads a website install to the new file', async () => {
  const banner = await notice('&install_source=other&app_signer=' + OURS, { androidSigner: OURS });
  expect(banner!.querySelector('a')!.getAttribute('href')).toBe(APK);
  // Without knowing the signers it says the same as before.
  expect((await notice('&install_source=other'))!.querySelector('a')).not.toBeNull();
});

it('says nothing in an install from Google Play', async () => {
  expect(await notice('&install_source=play')).toBeNull();
  expect((window as any).fetch).not.toHaveBeenCalled();
});

it('leads to the backup file when Android would refuse the new one', async () => {
  const banner = await notice('&install_source=other&app_signer=' + OURS, { androidSigner: PLAYS });
  expect(banner!.querySelector('a')).toBeNull();
  banner!.querySelector<HTMLElement>('[data-testid="app-update-reminder-backup"]')!.click();
  expect(saveBackup).toHaveBeenCalledTimes(1);
});

it('turns the hub’s own links into ones a phone can open', () => {
  expect(hubDownloads({ version: '1.0.500', android: '/downloads/a.apk', mac: null, windows: 'https://x.example/w.exe', androidSigner: OURS }, 'https://www.iinpublic.com'))
    .toEqual({ version: '1.0.500', android: 'https://www.iinpublic.com/downloads/a.apk', mac: null, windows: 'https://x.example/w.exe', androidSigner: OURS });
});
