/**
 * REQ-MOBILE-BG-02 on two real phones: an attachment Alice published stays available from her
 * phone's node with her app closed. Alice's app stores a file through its node's content service
 * (Helia, src/node-app/content-node-service.ts) and closes with BACK (the Activity and WebView go,
 * the node stays). Bob's app asks his own node for the CID; it fetches the block from Alice's node
 * over bitswap, found on the LAN (mDNS). Bob's side checks the bytes.
 *
 * Name an Android ≤ 11 phone first (BACK destroys the Activity there). Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice: Android ≤ 11>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/49-android-unattended-attachment.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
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

async function appPid(serial: string): Promise<string> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', 'pidof', ANDROID_PACKAGE], { timeout: 5_000 }).catch(() => ({ stdout: '' }));
  return String(stdout).trim();
}

/** The app's content service runs in its node (the page is the node's client). */
function contentInNode(page: Page): Promise<boolean> {
  return page.evaluate(() => Boolean((window as any).__iinpublic_peer_host?.()?.inNode));
}

test.describe('Two real phones: an attachment stays available with the app closed', () => {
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
  test('Bob fetches Alice\'s published file from her node after she closed the app', async ({}, testInfo) => {
    test.setTimeout(600_000);
    const [serialA, serialB] = SERIALS;
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    test.skip((await sdk(serialA!)) > 30, `${serialA}: BACK does not destroy the Activity after Android 11; name an older phone first`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const hubGunUrl = `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
    const setup = await Promise.allSettled(([['Alice', serialA!], ['Bob', serialB!]] as const).map(async ([name, serial]) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serial });
      users.push(user);
      await bootstrapNativeWindow(user.window, `attachment-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return user.window;
    }));
    const pages = setup.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    const [alice, bob] = pages as [Page, Page];
    expect(await contentInNode(alice), 'Alice\'s app must use its node\'s content service').toBe(true);
    expect(await contentInNode(bob), 'Bob\'s app must use its node\'s content service').toBe(true);

    const text = `a public file from Alice ${Date.now()}`;
    const cid = await alice.evaluate(async (body) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      const attachment = await app.contentNodeService.publishAttachmentBytes({
        talkId: 'unattended-attachment',
        attachment: { cid: 'pending', name: 'note.txt', mimeType: 'text/plain', sizeBytes: body.length, enc: 'none' },
        bytes: body,
        publicOptIn: true,
      });
      return String(attachment.cid);
    }, text);
    expect(cid).toMatch(/^bafk/);
    const status = await alice.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.contentNodeService?.host?.({ name: 'content.status' }));
    console.log(`[attachment] Alice's node: ${JSON.stringify(status)}`);

    const pid = await appPid(serialA!);
    await execFileAsync('adb', ['-s', serialA!, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], { timeout: 15_000 });
    await expect.poll(async () => (await androidFocusedWindow(serialA!)).includes(ANDROID_PACKAGE), { timeout: 15_000, message: 'the app is still on screen' }).toBe(false);
    expect(await appPid(serialA!), 'closing the app must leave its node running').toBe(pid);

    const closedAt = Date.now();
    let fetched = '';
    await expect.poll(async () => {
      fetched = await bob.evaluate(async (wanted) => {
        const app = (window as any).__iinpublic_app?.getApp?.();
        const bytes = await app.contentNodeService.fetchAttachmentBytes({ cid: wanted, enc: 'none' }).catch(() => null);
        return bytes ? new TextDecoder().decode(bytes) : '';
      }, cid);
      return fetched;
    }, { timeout: 240_000, intervals: [2_000], message: `Bob's node never fetched ${cid} from Alice's node` }).toBe(text);
    const timings = { closedToFetchedMs: Date.now() - closedAt };
    const bobStatus = await bob.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.contentNodeService?.host?.({ name: 'content.status' }));
    console.log(`[attachment] ${JSON.stringify(timings)} Bob's node: ${JSON.stringify(bobStatus)}`);
    expect(await appPid(serialA!), 'Alice\'s node stopped while her app was closed').toBe(pid);
    await testInfo.attach('attachment-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
  });
});
