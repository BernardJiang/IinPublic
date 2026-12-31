/**
 * A phone on mobile data comes home and joins its Wi-Fi, in the middle of an exchange (FEAT-15; owner, 2026-12-31: "If two
 * phones can connect through cellular and wifi, it should automatically use wifi for talk exchange"). The exchange goes on
 * over the Wi-Fi network by itself, and no Talk is lost. Whether the link itself moves or a new one is made depends on the
 * phone: Android keeps mobile data for about 30 s, a Huawei P30 for less than one, and that phone then leaves its Wi-Fi
 * once more for 1 to 9 s.
 *
 * The first phone needs a SIM with mobile data; any Android will do. The hub is reached over USB. Clears the IinPublic
 * data on both phones.
 *
 *   E2E_REAL_ANDROID_LINK_MOVES=1 NATIVE_APP_ANDROID_CELLULAR=<serial with SIM> NATIVE_APP_ANDROID_WIFI_PEER=<serial> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/65-android-link-moves-to-wifi.spec.ts
 */
import { expect, test } from '@playwright/test';
import { bootstrapNativeWindow, enterNearbyAt } from './helpers/native-app';
import { attachAndroidFailureDiagnostics, closeAndroidUser, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { adb, internetOver, linkMovesToWifi, linkOf, onWifi, type Person } from './helpers/phone-networks';

const RUN = process.env.E2E_REAL_ANDROID_LINK_MOVES === '1';
const SIM = String(process.env.NATIVE_APP_ANDROID_CELLULAR || '').trim();
const PEER = String(process.env.NATIVE_APP_ANDROID_WIFI_PEER || '').trim();
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const HERE = { latitude: 40.758, longitude: -73.9855, accuracy: 10, timestamp: '2026-12-31T12:00:00.000Z' };

process.env.E2E_PORT_OFFSET = String(HUB_GUN_PORT - 8080);

test.describe('Two real phones: the first one joins its Wi-Fi', () => {
  test.skip(!RUN || !SIM || !PEER, 'Set E2E_REAL_ANDROID_LINK_MOVES=1, NATIVE_APP_ANDROID_CELLULAR (with a SIM) and NATIVE_APP_ANDROID_WIFI_PEER.');
  const users: AndroidUser[] = [];

  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => { await attachAndroidFailureDiagnostics(users, testInfo); });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    for (const user of users) await closeAndroidUser(user);
    for (const serial of [SIM, PEER]) await adb(serial, 'reverse', '--remove', `tcp:${HUB_GUN_PORT}`).catch(() => '');
    await adb(SIM, 'shell', 'svc', 'wifi', 'enable');
    await expect.poll(async () => await onWifi(SIM) && await internetOver(SIM), { timeout: 60_000, message: 'the first phone should be back on its Wi-Fi network' }).toBe('wlan0');
  });

  test('an exchange over mobile data goes on over the Wi-Fi network, and nothing is lost', async () => {
    test.setTimeout(420_000);
    await expect.poll(() => internetOver(SIM), { timeout: 20_000, message: 'the first phone should start on Wi-Fi' }).toBe('wlan0');
    const people: Person[] = [];
    for (const [index, serial] of [SIM, PEER].entries()) {
      await resetAndroidAppData(serial);
      await adb(serial, 'reverse', `tcp:${HUB_GUN_PORT}`, `tcp:${HUB_GUN_PORT}`);
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://127.0.0.1:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users.push(user);
      people.push({ page: user.window, id: await bootstrapNativeWindow(user.window, `Moves ${index + 1}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000, pinStableLocation: false }) });
    }
    const [a, b] = people as [Person, Person];
    await Promise.all(people.map(({ page }) => enterNearbyAt(page, HERE)));
    await expect.poll(async () => (await Promise.all([linkOf(a, b), linkOf(b, a)])).every((link) => link?.confirmed), { timeout: 120_000, intervals: [500], message: 'the phones should be linked' }).toBe(true);
    await linkMovesToWifi(SIM, [a, b], { baseline: process.env.E2E_LINK_MOVES_BASELINE === '1' });
  });
});
