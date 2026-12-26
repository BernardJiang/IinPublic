/**
 * J-DEAL-01 on two real phones: Adam buys what Eve sells and sells what she buys, with price ranges that
 * overlap but are not equal. Both chatbots answer the price questions, and one conversation opens.
 * The steps are shared with phone-path/22 (`journeys/deal-journey.ts`). Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/61-android-deal-match.spec.ts
 */
import { test } from '@playwright/test';
import * as os from 'os';
import { dealJourney } from '../journeys/deal-journey';
import type { TestActor } from '../helpers/test-actor';
import { bootstrapNativeWindow } from './helpers/native-app';
import { attachAndroidFailureDiagnostics, closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';

const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

test.describe('Two real phones: a deal', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  test.afterEach(async ({ browserName: _browserName }, testInfo) => {
    await attachAndroidFailureDiagnostics(SERIALS.slice(0, 2).map((deviceSerial) => ({ deviceSerial })), testInfo);
    await Promise.all(users.map((user) => closeAndroidUser(user)));
  });

  test('J-DEAL-01: overlapping prices open one conversation on both phones', async () => {
    test.setTimeout(600_000);
    const [serialA, serialB] = SERIALS as [string, string];
    for (const serial of [serialA, serialB]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(serialA), resetAndroidAppData(serialB)]);
    const actors = await Promise.all(([['Adam', serialA], ['Eve', serialB]] as const).map(async ([name, serial], index): Promise<TestActor> => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users[index] = user;
      await bootstrapNativeWindow(user.window, `${name} Deal`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return { id: `${name} (${serial})`, runtime: 'android-webview', page: user.window };
    }));
    await dealJourney(actors[0]!, actors[1]!, { timeoutMs: 120_000 });
  });
});
