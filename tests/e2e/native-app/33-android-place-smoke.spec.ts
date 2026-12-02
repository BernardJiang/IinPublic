/**
 * Release smoke: Places on two real Android phones (docs/testing/journey-coverage.md, J-PLACE-*).
 *
 * Phone 1 creates a Place through the New Room dialog; phone 2 finds it in its room list and
 * enters it; each sees the other in the member list; both go home and phone 2 still sees the
 * empty Place under "Places near you" and can enter it again.
 *
 * J-PLACE-06 on real phones (OPEN-121 follow-on, 2026-11-29): while both phones are in the Place, a
 * plain browser on this Mac (the website route, its core in the web worker) opens the app from the
 * same hub, finds the phone-made Place, enters it, and phone 1 sees the browser user in its member
 * list. `E2E_PLACE_SMOKE_WEB_VIEWER=0` leaves the browser out.
 *
 * The phones talk to a hub this spec starts on the Mac's LAN address with the release capacity
 * (498) — never www.iinpublic.com, so no public, undeletable Place is created.
 *
 * Opt-in and destructive: clears IinPublic app data on both phones.
 *   E2E_REAL_ANDROID_PLACE_SMOKE=1 NATIVE_APP_ANDROID_SERIALS=<serial1>,<serial2> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/33-android-place-smoke.spec.ts
 * or as part of `npm run test:android:release-smoke`.
 */
import { test, expect, chromium, type Browser } from '@playwright/test';
import type { ChildProcess } from 'child_process';
import * as os from 'os';
import {
  closeAndroidUser,
  collectAndroidDiagnostics,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  resetAndroidAppData,
  type AndroidUser,
} from './helpers/native-app-android';
import { resolveAndroidMatrixDevices } from './helpers/android-device-config';
import { preparePlacePhone, startReleaseCapacityHub } from './helpers/release-hub';
import {
  closeUsers,
  createPlace,
  enterRoomFromList,
  memberItem,
  openUser,
  returnHome,
  userId,
  waitForRoomRow,
  type JourneyUser,
} from '../phone-path/phone-path-helpers';
import { RELEASE_HUB_LOCATION } from './helpers/release-hub';

const RUN = process.env.E2E_REAL_ANDROID_PLACE_SMOKE === '1';
const HUB_PORT = Number(process.env.E2E_PLACE_SMOKE_HUB_PORT || '9178');
const WEB_VIEWER = process.env.E2E_PLACE_SMOKE_WEB_VIEWER !== '0';
const DEVICES = resolveAndroidMatrixDevices(process.env.NATIVE_APP_ANDROID_SERIALS || '');

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  throw new Error('No LAN IPv4 address found; set NATIVE_APP_ANDROID_HOST.');
}

test.describe('Android release smoke: Places on two phones', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_PLACE_SMOKE=1 (clears app data on two phones).');

  let hub: ChildProcess | undefined;
  const users: AndroidUser[] = [];
  let webBrowser: Browser | undefined;
  let web: JourneyUser | undefined;

  test.beforeAll(async () => {
    hub = await startReleaseCapacityHub(HUB_PORT);
  });

  test.afterAll(async () => {
    await closeUsers(web).catch(() => {});
    await webBrowser?.close().catch(() => {});
    for (const user of users) await closeAndroidUser(user).catch(() => {});
    hub?.kill('SIGTERM');
  });

  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const user of users) {
      const diagnostics = await collectAndroidDiagnostics(user.deviceSerial);
      await testInfo.attach(`${user.deviceSerial}-logcat.txt`, { body: Buffer.from(diagnostics.logcat), contentType: 'text/plain' });
      await testInfo.attach(`${user.deviceSerial}-node-stdio.txt`, { body: Buffer.from(diagnostics.nodeStdio), contentType: 'text/plain' });
    }
  });

  test('phone 1 creates a Place; phone 2 finds, enters, leaves and re-enters it', async () => {
    test.setTimeout(900_000);
    const ready = [];
    for (const device of DEVICES) if (await isAndroidDeviceReady(device.serial)) ready.push(device);
    test.skip(ready.length < 2, `Needs two connected phones; found ${ready.length}.`);
    const [first, second] = ready;
    const hubGunUrl = `http://${lanIp()}:${HUB_PORT}/gun`;

    for (const device of [first, second]) {
      await resetAndroidAppData(device.serial);
      users.push(await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: device.serial, disableLanDiscovery: true }));
    }
    const [one, two] = users;
    await preparePlacePhone(one, 'Place Smoke 1');
    await preparePlacePhone(two, 'Place Smoke 2');
    const [oneId, twoId] = [await userId(one.window), await userId(two.window)];

    const name = `Smoke Place ${Date.now()}`;
    const placeId = await createPlace(one.window, name);
    await enterRoomFromList(two.window, placeId);
    await expect(memberItem(one.window, twoId)).toBeAttached({ timeout: 60_000 });
    await expect(memberItem(two.window, oneId)).toBeAttached({ timeout: 60_000 });

    if (WEB_VIEWER) {
      // J-PLACE-06: a website user finds the phone-made Place and enters it; phone 1 sees them.
      webBrowser = await chromium.launch({ headless: process.env.PW_HEADED !== '1' });
      web = await openUser(webBrowser, 'Web', 'hub', {
        // 127.0.0.1, not the LAN address: Chromium gives plain http on a LAN IP no WebCrypto (not a
        // secure context), and the app stays blank. Same hub the phones use.
        baseUrl: `http://127.0.0.1:${HUB_PORT}`,
        coords: { latitude: RELEASE_HUB_LOCATION.latitude, longitude: RELEASE_HUB_LOCATION.longitude },
      });
      await enterRoomFromList(web.page, placeId);
      const webId = await userId(web.page);
      await expect(memberItem(one.window, webId)).toBeAttached({ timeout: 90_000 });
      await expect(memberItem(web.page, oneId)).toBeAttached({ timeout: 60_000 });
      await closeUsers(web);
      web = undefined;
    }

    await returnHome(two.window);
    await returnHome(one.window);
    await waitForRoomRow(two.window, placeId, 60_000);
    await enterRoomFromList(two.window, placeId);
  });
});
