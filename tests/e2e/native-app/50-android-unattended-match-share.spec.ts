/**
 * Steps B and D of "everything goes into the node" on two real phones (owner 2026-12-07): Bob
 * matches Alice's Talk while her app is closed; her phone's node keeps the conversation and sends
 * him the Talk's file (IPFS_SHARE plus a mailbox copy, posted by the node). Journey shared with
 * phone-path/28 (tests/e2e/journeys/unattended-match-share-journey.ts).
 *
 * Alice's app is closed with BACK, which destroys the Activity (and its WebView) on Android 11 and
 * older while the node's foreground service keeps running. Name an Android ≤ 11 phone first.
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice: Android ≤ 11>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/50-android-unattended-match-share.spec.ts
 */
import { expect, test } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_PACKAGE,
  androidFocusedWindow,
  closeAndroidUser,
  attachAndroidFailureDiagnostics,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  resetAndroidAppData,
  type AndroidUser,
} from './helpers/native-app-android';
import { unattendedMatchShareJourney } from '../journeys/unattended-match-share-journey';

const execFileAsync = promisify(execFile);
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

async function sdk(serial: string): Promise<number> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], { timeout: 5_000 });
  return Number(String(stdout).trim());
}

/** The node process is still alive (its pid), whatever the Activity did. */
async function appPid(serial: string): Promise<string> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', 'pidof', ANDROID_PACKAGE], { timeout: 5_000 }).catch(() => ({ stdout: '' }));
  return String(stdout).trim();
}

test.describe('Two real phones: the node keeps a match on my Talk with the app closed', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  test.afterAll(async () => {
    for (const user of users) await closeAndroidUser(user);
  });
  test.afterEach(async ({}, testInfo) => {
    await attachAndroidFailureDiagnostics(users, testInfo);
  });

  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  test('Alice\'s app is closed; Bob matches her Talk and gets its file from her node, once', async ({}, testInfo) => {
    test.setTimeout(900_000);
    const [serialA, serialB] = SERIALS;
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    test.skip((await sdk(serialA!)) > 30, `${serialA}: BACK does not destroy the Activity after Android 11; name an older phone first`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const hubGunUrl = `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
    const setup = await Promise.allSettled(([['Alice', serialA!], ['Bob', serialB!]] as const).map(async ([name, serial]) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serial });
      users.push(user);
      await bootstrapNativeWindow(user.window, `match-share-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return { id: `${name} (${serial})`, runtime: 'android-webview' as const, page: user.window };
    }));
    const actors = setup.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    let pidBefore = '';
    const { timings } = await unattendedMatchShareJourney(actors[0]!, actors[1]!, {
      close: async () => {
        pidBefore = await appPid(serialA!);
        await execFileAsync('adb', ['-s', serialA!, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], { timeout: 15_000 });
        await expect.poll(async () => (await androidFocusedWindow(serialA!)).includes(ANDROID_PACKAGE), { timeout: 15_000, message: 'the app is still on screen' }).toBe(false);
        expect(await appPid(serialA!), 'closing the app must leave its node running').toBe(pidBefore);
      },
      reopen: async () => {
        expect(await appPid(serialA!), 'the node stopped while the app was closed').toBe(pidBefore);
        const user = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serialA!, keepNode: true });
        users.push(user);
        await bootstrapNativeWindow(user.window, 'match-share-alice', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
        return user.window;
      },
    }, { automaticPublication: true });
    console.log(`[match-share] ${JSON.stringify(timings)}`);
    await testInfo.attach('match-share-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
  });
});
