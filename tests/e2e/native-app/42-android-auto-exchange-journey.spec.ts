/**
 * Automatic Talk exchange on two real phones (OPEN-112): the same journey body the browser spec
 * staged/stage2-two-user/98-auto-exchange runs (tests/e2e/journeys/auto-exchange-journey.ts).
 * Phone A switches a private Talk to Broadcast On — no Broadcast step — and phone B receives it
 * and answers with Auto; a second public Talk with the same question is then answered by B's
 * chatbot with nobody tapping. Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/42-android-auto-exchange-journey.spec.ts
 */
import { expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as os from 'os';
import { bootstrapNativeWindow } from './helpers/native-app';
import { closeAndroidUser, collectAndroidDiagnostics, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { autoExchangeJourney } from '../journeys/auto-exchange-journey';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { localIncomingClustersIncludeTitle } from '../helpers/talks-matching-flow';

const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const adb = promisify(execFile);

async function expectNodeBroadcast(user: AndroidUser): Promise<void> {
  const features = await user.window.evaluate(async () => (await (window as any).__iinpublic_app.getApp()
    .coreRequest({ name: 'core.capabilities' })).features as string[]);
  expect(features).toContain('nodeBroadcastOn');
}

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

test.describe('Two real phones: automatic Talk exchange, chatbot answers', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  test.afterEach(async ({}, testInfo) => {
    try {
      if (testInfo.status !== testInfo.expectedStatus) {
        for (const { deviceSerial } of users) {
          const { nodeStdio } = await collectAndroidDiagnostics(deviceSerial);
          await testInfo.attach(`${deviceSerial}-node-stdio.txt`, { body: Buffer.from(nodeStdio), contentType: 'text/plain' });
        }
      }
    } finally {
      await Promise.all(users.splice(0).map(closeAndroidUser));
    }
  });

  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  test('publish → received with no tap → Auto answer → chatbot answers the next one', async ({}, testInfo) => {
    test.setTimeout(900_000);
    const [serialA, serialB] = SERIALS;
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const setup = await Promise.allSettled(([['Alice', serialA!], ['Bob', serialB!]] as const).map(async ([name, serial]) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users.push(user);
      await bootstrapNativeWindow(user.window, `auto-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      await expectNodeBroadcast(user);
      return { id: `${name} (${serial})`, runtime: 'android-webview' as const, page: user.window };
    }));
    const actors = setup.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    const { timings } = await autoExchangeJourney(actors[0]!, actors[1]!);
    console.log(`[auto-exchange] ${JSON.stringify(timings)}`);
    await testInfo.attach('auto-exchange-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
  });

  test('public Talk reaches a new peer after the sender Activity closes', async () => {
    test.setTimeout(420_000);
    const [sender, receiver] = SERIALS as [string, string];
    for (const serial of [sender, receiver]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(sender), resetAndroidAppData(receiver)]);
    const hubGunUrl = `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
    const author = await launchAndroidUserViaAdb({ deviceSerial: sender, hubGunUrl, disableLanDiscovery: true });
    users.push(author);
    await bootstrapNativeWindow(author.window, 'closed-sender', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
    await expectNodeBroadcast(author);
    const title = `Unattended broadcast ${Date.now()}`;
    await createSimpleFlowTalk(author.window, title, 'Yes', 'No', { isPublic: true });
    await expect.poll(() => author.window.evaluate(async (title) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      const rows = await app?.coreRequest({ name: 'collection.snapshot', collection: 'myTalks' });
      return Object.values(rows ?? {}).some((row: any) => row.title === title && row.disabled === false);
    }, title), { timeout: 30_000 }).toBe(true);
    await adb('adb', ['-s', sender, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], { timeout: 15_000 });
    await expect.poll(async () => (await adb('adb', ['-s', sender, 'shell', 'dumpsys', 'activity', 'activities'])).stdout
      .split('\n').some((line) => /(?:mResumedActivity|topResumedActivity).*com\.iinpublic\.app\/.*MainActivity/.test(line)),
    { timeout: 20_000 }).toBe(false);
    const newcomer = await launchAndroidUserViaAdb({ deviceSerial: receiver, hubGunUrl, disableLanDiscovery: true });
    users.push(newcomer);
    await bootstrapNativeWindow(newcomer.window, 'new-nearby-peer', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
    await expect.poll(() => localIncomingClustersIncludeTitle(newcomer.window, title), { timeout: 120_000 }).toBe(true);
  });
});
