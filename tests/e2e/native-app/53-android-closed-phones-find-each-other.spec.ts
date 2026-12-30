/**
 * Two phones with no window open find each other and pass a Talk on (owner, 2026-12-23: every
 * function belongs to the node; search is on except at the times and places set in Settings).
 *
 * Bob is hidden by his quiet hours when he closes his app. Alice then opens hers for the first time,
 * makes a Talk that goes out by itself, and closes it. Nobody touches a phone again: when Bob's quiet
 * hours end, his node looks for people, connects to Alice's, and her Talk waits for him. Meanwhile
 * both screens are off, the phones think they are unplugged and Android's Doze is forced on.
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/53-android-closed-phones-find-each-other.spec.ts
 */
import { expect, test } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_PACKAGE, androidFocusedWindow, attachAndroidFailureDiagnostics, closeAndroidUser, closeAndroidWindow, collectAndroidDiagnostics,
  isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, sleepAndroidScreen, type AndroidUser,
} from './helpers/native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */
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
const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 20_000 })).stdout).trim();

test.describe('Two real phones with closed windows', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');
  const users: AndroidUser[] = [];
  const ports: Array<[string, string]> = [];
  /** Screen off, unplugged and in Doze, as in a pocket for a long time. */
  async function doze(serial: string): Promise<void> {
    dozing.push(serial);
    await sleepAndroidScreen(serial);
    await adb(serial, 'shell', 'dumpsys', 'battery', 'unplug');
    await adb(serial, 'shell', 'dumpsys', 'deviceidle', 'force-idle');
    expect(await adb(serial, 'shell', 'dumpsys', 'deviceidle', 'get', 'deep'), `${serial} is not in Doze`).toBe('IDLE');
  }
  const dozing: string[] = [];
  test.afterAll(async () => {
    for (const serial of dozing) {
      await adb(serial, 'shell', 'dumpsys', 'deviceidle', 'unforce').catch(() => undefined);
      await adb(serial, 'shell', 'dumpsys', 'battery', 'reset').catch(() => undefined);
    }
    for (const [serial, port] of ports) await adb(serial, 'forward', '--remove', `tcp:${port}`).catch(() => undefined);
    for (const user of users) await closeAndroidUser(user);
  });
  test.afterEach(async ({ browserName: _browserName }, testInfo) => { await attachAndroidFailureDiagnostics(users, testInfo); });

  test('they find each other when quiet hours end, and the Talk arrives', async ({ browserName: _browserName }, testInfo) => {
    test.setTimeout(900_000);
    const [alice, bob] = SERIALS as [string, string];
    for (const serial of [alice, bob]) {
      test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    }
    await Promise.all([alice, bob].map((serial) => resetAndroidAppData(serial)));
    const open = async (serial: string, name: string): Promise<AndroidUser> => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users.push(user);
      await bootstrapNativeWindow(user.window, name, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return user;
    };

    const bobUser = await open(bob, 'closed-bob');
    // The search runs in the node and hears nobody yet.
    await expect.poll(() => bobUser.window.evaluate(async () => (await (window as any).__iinpublicNearbyOffline?.getDiagnostics?.())?.lanNsd), { timeout: 60_000 }).toBe(true);
    /** Bob hides from an hour ago until the first full minute that is at least this far away. */
    const hideFor = (atLeastMs: number): Promise<number> => bobUser.window.evaluate((least) => {
      const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
      const end = Math.ceil((Date.now() + least) / 60_000) * 60_000;
      const settings = { version: 1, places: [], quietNow: false, quietNowAction: 'hide', schedule: { enabled: true, start: clock(Date.now() - 3_600_000), end: clock(end), action: 'hide' } };
      // As Settings does: in the core and in the start-up copy. A copy that differs would win and bring the old hours back.
      localStorage.setItem('iinpublic_quiet_settings_v1', JSON.stringify(settings));
      (window as any).__iinpublic_collection_edit('settings', { set: { iinpublic_quiet_settings_v1: JSON.stringify(settings) } });
      window.dispatchEvent(new CustomEvent('iinpublic-quiet-settings-changed'));
      return end;
    }, atLeastMs);
    await hideFor(60 * 60_000);
    await expect.poll(() => bobUser.window.evaluate(async () => (await (window as any).__iinpublicNearbyOffline?.getStatus?.()) ?? null),
      { timeout: 30_000, message: 'hiding must stop the search' }).toBeNull();

    // Alice comes only now: the two have never met.
    const aliceUser = await open(alice, 'closed-alice');
    await createSimpleFlowTalk(aliceUser.window, `Closed ${Date.now()}`, 'Yes, count me in', 'Not this time', { isPublic: true, timeoutMs: 60_000, questionText: 'Kites at the pier on Sunday?' });
    await aliceUser.window.waitForTimeout(6_000); // the node has the window's last settings (pushed every 5 s)
    await closeAndroidWindow(alice);

    // The end of his quiet hours is set last, so that nobody waits for more than two minutes.
    const quietEndsAt = await hideFor(60_000);
    await bobUser.window.waitForTimeout(6_000); // his node has the window's last settings too
    await closeAndroidWindow(bob);

    await Promise.all([alice, bob].map(doze));

    const port = await adb(bob, 'forward', 'tcp:0', 'tcp:8088');
    ports.push([bob, port]);
    const waiting = async (): Promise<number> => fetch(`http://127.0.0.1:${port}/api/peer/waiting`)
      .then(async (response) => ((await response.json()) as { count: number }).count).catch(() => -1);
    const bobClock = async () => Number(await adb(bob, 'shell', 'date', '+%s')) * 1_000;
    expect(await bobClock(), 'the setup outlasted the quiet hours').toBeLessThan(quietEndsAt);
    expect(await waiting(), 'nothing may arrive while hidden').toBe(0);

    await expect.poll(bobClock, { timeout: 330_000, intervals: [5_000] }).toBeGreaterThanOrEqual(quietEndsAt);
    await expect.poll(waiting, { timeout: 180_000, intervals: [1_000], message: 'Alice\'s Talk never reached Bob\'s closed phone' }).toBe(1);
    const arrivedMs = (await bobClock()) - quietEndsAt;
    for (const serial of [alice, bob]) expect(await androidFocusedWindow(serial), `${serial} must stay closed`).not.toContain(ANDROID_PACKAGE);
    for (const serial of [alice, bob]) expect(await adb(serial, 'shell', 'dumpsys', 'deviceidle', 'get', 'deep'), `${serial} left Doze`).toBe('IDLE');
    const { nodeStdio } = await collectAndroidDiagnostics(bob);
    expect(nodeStdio).toContain('looking for people again');
    const local = nodeStdio.slice(nodeStdio.lastIndexOf('looking for people again')).split('\n').filter((line) => line.includes('[nearby-local]'));
    console.log(`[closed-phones] the Talk arrived ${arrivedMs} ms after the quiet hours ended\n${local.slice(0, 12).join('\n')}`);
    await testInfo.attach('closed-phones.json', { body: Buffer.from(JSON.stringify({ arrivedMs, local }, null, 2)), contentType: 'application/json' });
    expect(local.length, 'Bob\'s node must search over the radios with no window').toBeGreaterThan(0);
  });
});
