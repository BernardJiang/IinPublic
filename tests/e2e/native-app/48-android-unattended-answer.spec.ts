/**
 * J-AUTO-04 on two real phones (owner direction 2026-12-06, step 3): the phone's node answers a
 * Talk while the app is closed. The journey body is shared with phone-path/27
 * (tests/e2e/journeys/unattended-answer-journey.ts).
 *
 * Alice's app is closed with BACK on the main screen, which destroys the Activity (and its
 * WebView) on Android 11 and older while the node's foreground service keeps running. Name an
 * Android ≤ 11 phone first. The app is opened again without a force-stop, on the same node.
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice: Android ≤ 11>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/48-android-unattended-answer.spec.ts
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
import { answerWithClosedApp, prepareUnattendedAnswer } from '../journeys/unattended-answer-journey';
import { fetchUnattendedAttachment, prepareUnattendedAttachment } from './helpers/unattended-attachment';
import type { TestActor } from '../helpers/test-actor';

const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const REUSE_ATTACHMENT = process.env.E2E_ANDROID_REUSE_UNATTENDED_ATTACHMENT === '1';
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

test.describe.serial('Two real phones: the node answers with the app closed', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  test.afterAll(async () => {
    for (const user of users) await closeAndroidUser(user);
  });
  test.afterEach(async ({}, testInfo) => {
    await attachAndroidFailureDiagnostics(users, testInfo);
  });

  const [serialA, serialB] = SERIALS;
  const hubGunUrl = () => `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
  let actors: [TestActor, TestActor];
  let prepared: Awaited<ReturnType<typeof prepareUnattendedAnswer>>;
  let pidBefore = '';
  let closedAt = 0;

  async function preparePair(): Promise<void> {
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    test.skip((await sdk(serialA!)) > 30, `${serialA}: BACK does not destroy the Activity after Android 11; name an older phone first`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const setup = await Promise.allSettled(([['Alice', serialA!], ['Bob', serialB!]] as const).map(async ([name, serial], index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serial });
      users[index] = user;
      await bootstrapNativeWindow(user.window, `unattended-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return { id: `${name} (${serial})`, runtime: 'android-webview' as const, page: user.window };
    }));
    const pages = setup.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    actors = [pages[0]!, pages[1]!];
    prepared = await prepareUnattendedAnswer(actors[0], actors[1], { useStarterTalk: true });
  }

  async function expectClosedNode(): Promise<void> {
    expect((await androidFocusedWindow(serialA!)).includes(ANDROID_PACKAGE), 'the app must stay closed').toBe(false);
    expect(await appPid(serialA!), 'the node stopped while the app was closed').toBe(pidBefore);
  }

  async function closeActivity(): Promise<void> {
    pidBefore = await appPid(serialA!);
    expect(pidBefore).not.toBe('');
    closedAt = Date.now();
    await execFileAsync('adb', ['-s', serialA!, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], { timeout: 15_000 });
    await expect.poll(async () => (await androidFocusedWindow(serialA!)).includes(ANDROID_PACKAGE), { timeout: 15_000, message: 'the app is still on screen' }).toBe(false);
    await expectClosedNode();
  }

  if (REUSE_ATTACHMENT) {
    // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
    test('Bob fetches Alice\'s published file from her node after she closed the app', async ({}, testInfo) => {
      test.setTimeout(600_000);
      await preparePair();
      const attachment = await prepareUnattendedAttachment(actors[0].page, actors[1].page);
      await closeActivity();
      const timings = await fetchUnattendedAttachment(actors[1].page, attachment);
      await expectClosedNode();
      await testInfo.attach('attachment-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
    });
  }

  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  test('J-AUTO-04: Alice\'s app is closed; her node\'s chatbot answers Bob\'s Talk', async ({}, testInfo) => {
    test.setTimeout(900_000);
    if (!REUSE_ATTACHMENT) {
      await preparePair();
      await closeActivity();
    }
    await expectClosedNode();
    const { timings } = await answerWithClosedApp(actors[0], actors[1], prepared, {
      reopen: async () => {
        await expectClosedNode();
        const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serialA!, keepNode: true });
        users.push(user);
        await bootstrapNativeWindow(user.window, 'unattended-alice', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
        return user.window;
      },
    }, closedAt);
    console.log(`[unattended] ${JSON.stringify(timings)}`);
    await testInfo.attach('unattended-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
  });
});
