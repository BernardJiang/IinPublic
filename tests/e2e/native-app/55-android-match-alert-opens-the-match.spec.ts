/**
 * Someone matches Alice's Talk while her app is away. Android says so, she taps the alert, and sees
 * the conversation with that person, in that Talk, not just the app. Twice: with the app left by
 * HOME (its window still exists) and closed (its window is gone, and the app starts anew).
 * Later her icon brings back that same window, not a second one.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice>,<bob> NATIVE_APP_E2E_GUN_PORT=9078 \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/55-android-match-alert-opens-the-match.spec.ts
 */
import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { enableAuthoredTalkBroadcast, readCreatedTalkFromMyTalks } from '../helpers/talk-demo-ui';
import { openIncomingTalkModalByTalkId, waitForResponseModalClosed } from '../helpers/talks-matching-flow';
import { userId } from '../phone-path/phone-path-helpers';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_MAIN_ACTIVITY, ANDROID_PACKAGE, androidFocusedWindow, attachAndroidFailureDiagnostics, attachAndroidProcess,
  closeAndroidUser, closeAndroidWindow, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser,
} from './helpers/native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */
const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const YES = 'Yes, save me a seat';

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}
const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 20_000, maxBuffer: 32 * 1024 * 1024 })).stdout).trim();

/** Pull the shade down and tap the match alert, as a person does. */
async function tapMatchAlert(serial: string): Promise<void> {
  await adb(serial, 'shell', 'cmd', 'statusbar', 'expand-notifications');
  let bounds: RegExpMatchArray | null = null;
  // What each look saw, never the text of other apps' notifications.
  const looks: string[] = [];
  try {
    await expect.poll(async () => {
      const xml = await adb(serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty').catch((error) => `failed: ${(error as Error).message.split('\n')[0]}`);
      bounds = xml.match(/text="(?:New match|1 个新匹配)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
      if (bounds) return true;
      const awake = /mWakefulness=(\w+)/.exec(await adb(serial, 'shell', 'dumpsys', 'power').catch(() => ''))?.[1];
      looks.push(xml.includes('<hierarchy')
        ? `${awake}, list ${/notification_stack_scroller/.test(xml) ? 'open' : 'not open'}, ${(xml.match(/app_name_text/g) ?? []).length} entries in view, IinPublic ${/text="IinPublic/.test(xml) ? 'in it' : 'not in it'}`
        : `${awake}, not readable (${xml.slice(0, 80).trim() || 'empty'})`);
      // Under four notifications of other apps its title was below the screen (P30, 2026-12-27): scroll,
      // straight up only, a swipe to the side would dismiss somebody's notification.
      const list = xml.match(/notification_stack_scroller"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
      if (list) {
        const [x1, y1, x2, y2] = list as [number, number, number, number];
        const at = (part: number) => String(Math.round(y1 + (y2 - y1) * part));
        const middle = String(Math.round((x1 + x2) / 2));
        await adb(serial, 'shell', 'input', 'swipe', middle, at(0.7), middle, at(0.35), '600');
      }
      // A swipe at the end of the list closes it on some phones.
      await adb(serial, 'shell', 'cmd', 'statusbar', 'expand-notifications');
      return false;
    }, { timeout: 45_000, message: `${serial} shows no match alert to tap` }).toBe(true);
  } finally {
    if (looks.length) console.log(`[match-alert] ${serial} looks without the alert: ${looks.join(' | ')}`);
  }
  // On its first letters: Huawei's round "clear all" button floats over the middle of the list.
  const [x1, y1, , y2] = bounds!.slice(1).map(Number) as [number, number, number, number];
  await adb(serial, 'shell', 'input', 'tap', String(x1 + 30), String(Math.round((y1 + y2) / 2)));
}

test.describe('Two real phones: the match alert', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');
  const users: AndroidUser[] = [];
  test.afterAll(async () => { for (const user of users) await closeAndroidUser(user); });
  test.afterEach(async ({ browserName: _browserName }, testInfo) => { await attachAndroidFailureDiagnostics(users, testInfo); });

  test('opens the conversation with the person who matched', async ({ browserName: _browserName }, testInfo) => {
    test.setTimeout(600_000);
    const [alice, bob] = SERIALS as [string, string];
    for (const serial of [alice, bob]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([alice, bob].map((serial) => resetAndroidAppData(serial)));
    const [aliceUser, bobUser] = await Promise.all([[alice, 'alert-alice'], [bob, 'alert-bob']].map(async ([serial, name]) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial! });
      users.push(user);
      await bootstrapNativeWindow(user.window, name!, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return user;
    })) as [AndroidUser, AndroidUser];
    const bobId = await userId(bobUser.window);
    let page = aliceUser.window;
    const results: Array<Record<string, unknown>> = [];

    for (const key of ['HOME', 'CLOSED']) {
      const title = `${key} seat ${Date.now()}`;
      await createSimpleFlowTalk(page, title, YES, 'No thanks', { isPublic: false });
      const { talkId } = await readCreatedTalkFromMyTalks(page, title);
      await enableAuthoredTalkBroadcast(page, talkId);
      await openIncomingTalkModalByTalkId(bobUser.window, talkId, title);

      await page.evaluate(() => { (window as any).__sameWindow = true; });
      const pid = await adb(alice, 'shell', 'pidof', ANDROID_PACKAGE);
      if (key === 'HOME') await adb(alice, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
      else await closeAndroidWindow(alice);
      await expect.poll(async () => (await androidFocusedWindow(alice)).includes(ANDROID_PACKAGE), { timeout: 15_000, message: 'the app is still on screen' }).toBe(false);
      await bobUser.window.locator(`input.choice-radio[data-answer-text="${YES}"][data-mode="manual"]`).first().click();
      await waitForResponseModalClosed(bobUser.window);
      const answeredAt = Date.now();
      const alertShown = new RegExp(`NotificationRecord\\([^\\n]*pkg=${ANDROID_PACKAGE.replace(/\./g, '\\.')}[^\\n]* id=6 `);
      await expect.poll(async () => alertShown.test(await adb(alice, 'shell', 'dumpsys', 'notification', '--noredact')),
        { timeout: 120_000, message: `${alice} never announced the match` }).toBe(true);
      const alertMs = Date.now() - answeredAt;

      await tapMatchAlert(alice);
      const tappedAt = Date.now();
      await expect.poll(async () => (await androidFocusedWindow(alice)).includes(ANDROID_PACKAGE), { timeout: 30_000, message: 'the tap did not open the app' }).toBe(true);
      expect(await adb(alice, 'shell', 'pidof', ANDROID_PACKAGE), 'the node must go on running').toBe(pid);
      const sameWindow = await page.evaluate(() => (window as any).__sameWindow === true).catch(() => false);
      if (!sameWindow) {
        // The window that is closing may still be listed: take the one that stays.
        let user: AndroidUser | undefined;
        await expect.poll(async () => { user = await attachAndroidProcess(alice).catch(() => undefined); return !!user; },
          { timeout: 90_000, message: 'the new window could not be reached' }).toBe(true);
        users.push(user!);
        page = user!.window;
      }
      await expect(page.locator('#conversation-detail-overlay')).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('#conversation-thread-scope')).toHaveAttribute('data-talk-id', talkId);
      await expect(page.locator('#conversation-user-name')).toHaveText(/alert-bob/, { timeout: 15_000 });
      results.push({ key, sameWindow, alertMs, tapToConversationMs: sameWindow ? Date.now() - tappedAt
        : await page.evaluate(() => Math.round(performance.getEntriesByName('iinpublic-opened-match')[0]?.startTime ?? -1)) });
      // It stays: nothing that start-up still does may put another page over it.
      await page.waitForTimeout(5_000);
      await expect(page.locator('#conversation-detail-overlay')).toBeVisible();
      expect(await page.evaluate((id) => Object.values((window as any).__iinpublic_collection('myConversations')).filter((row: any) => row.otherUserId === id).length, bobId)).toBe(1);
      await page.evaluate(() => { document.querySelector<HTMLElement>('#back-from-conversation')?.click(); });
      await expect(page.locator('#conversation-detail-overlay')).toBeHidden();
    }
    // The alert started this window. Her icon finds it again: it must not lay a second one over it.
    await page.evaluate(() => { (window as any).__sameWindow = true; });
    await adb(alice, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
    await expect.poll(async () => (await androidFocusedWindow(alice)).includes(ANDROID_PACKAGE), { timeout: 15_000, message: 'the app is still on screen' }).toBe(false);
    await adb(alice, 'shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-f', '0x10200000', '-n', ANDROID_MAIN_ACTIVITY);
    await expect.poll(async () => (await androidFocusedWindow(alice)).includes(ANDROID_PACKAGE), { timeout: 15_000, message: 'the icon did not open the app' }).toBe(true);
    const windows = new Set((await adb(alice, 'shell', 'dumpsys', 'activity', 'activities'))
      .match(new RegExp(`Hist +#\\d+: ActivityRecord\\{\\w+ \\w+ ${ANDROID_MAIN_ACTIVITY.replace(/[./]/g, '\\$&')}`, 'g')));
    expect(windows.size, 'the app has one window').toBe(1);
    expect(await page.evaluate(() => (window as any).__sameWindow)).toBe(true);
    console.log(`[match-alert] ${JSON.stringify(results)}`);
    await testInfo.attach('match-alert.json', { body: Buffer.from(JSON.stringify(results, null, 2)), contentType: 'application/json' });
  });
});
