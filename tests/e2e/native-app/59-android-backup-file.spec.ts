/**
 * A backup file on two real phones (BUG-8): what `phone-path/39` does with a stand-in shell, through
 * Android's own document picker, key store and app restart (`DeviceBackup.kt`).
 *
 * Alice saves her backup in Downloads and says that she is moving; her app shows only the next steps,
 * also after it is opened again. Then the app's data is wiped (what an uninstall does) and the file
 * opened from Settings. Bob, whom nobody told, finds the same person: old message, new ones both ways.
 * Clears both phones' app data; the file it made in Downloads is removed.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/59-android-backup-file.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import { bootstrapNativeWindow } from './helpers/native-app';
import { ANDROID_PACKAGE, androidFocusedWindow, attachAndroidProcess, closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, wakeAndroidScreen, type AndroidUser } from './helpers/native-app-android';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { waitForAppReady } from '../helpers/timing';

/* eslint-disable @typescript-eslint/no-explicit-any */
const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const PASSWORD = 'a password for the file';
const PICKER = /documentsui/i;
const DOWNLOADS = /text="(downloads?|下载内容|下载)"/i;

function hubGunUrl(): string {
  const lan = process.env.NATIVE_APP_ANDROID_HOST
    || Object.values(os.networkInterfaces()).flat().find((a) => a?.family === 'IPv4' && !a.internal)?.address;
  if (!lan) throw new Error('Set NATIVE_APP_ANDROID_HOST');
  return `http://${lan}:${HUB_GUN_PORT}/gun`;
}
const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 })).stdout);
const userId = (page: Page): Promise<string> => page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));

/** Taps the first of these on Android's own screen, once it is there. */
async function tapSystem(serial: string, what: string, matches: readonly RegExp[], timeout = 30_000): Promise<void> {
  await expect.poll(async () => {
    const xml = await adb(serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty').catch(() => '');
    const nodes = xml.match(/<node [^>]*>/g) ?? [];
    for (const match of matches) {
      const node = nodes.find((candidate) => match.test(candidate) && !/enabled="false"/.test(candidate));
      const at = node && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node)?.slice(1).map(Number);
      if (!at) continue;
      await adb(serial, 'shell', 'input', 'tap', String(Math.round((at[0]! + at[2]!) / 2)), String(Math.round((at[1]! + at[3]!) / 2)));
      return 'tapped';
    }
    return 'not on the screen';
  }, { timeout, intervals: [1_000], message: `${serial}: ${what}` }).toBe('tapped');
}
const pickerOpens = (serial: string) => expect.poll(async () => PICKER.test(await androidFocusedWindow(serial)), {
  timeout: 30_000, message: `${serial}: the document picker is open`,
}).toBe(true);

/**
 * The newest file of this name in the picker. A tap where the list takes one (Android 7); from
 * Android 10 on it takes a finger but not the taps adb makes, so there by keyboard.
 */
async function pickFile(serial: string, name: string): Promise<void> {
  const press = (key: string) => adb(serial, 'shell', 'input', 'keyevent', key);
  const box = (node?: string) => node && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node)?.slice(1).map(Number) as [number, number, number, number] | undefined;
  const look = async () => {
    const nodes = (await adb(serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty').catch(() => '')).match(/<node [^>]*>/g) ?? [];
    return { title: box(nodes.find((node) => node.includes(`text="${name}"`))), row: box(nodes.find((node) => node.includes('focused="true"') && /item_root/.test(node))) };
  };
  const left = async () => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    return !PICKER.test(await androidFocusedWindow(serial));
  };
  await expect(async () => {
    let { title } = await look();
    if (!title) {
      // Android 7 opens it on Recent, which does not list the file.
      await tapSystem(serial, 'Downloads in the picker', [DOWNLOADS], 10_000);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      ({ title } = await look());
    }
    expect(Boolean(title), `${serial}: the picker lists ${name}`).toBe(true);
    await adb(serial, 'shell', 'input', 'tap', String(Math.round((title![0] + title![2]) / 2)), String(Math.round((title![1] + title![3]) / 2)));
    if (await left()) return;
    for (let step = 0; step < 30; step += 1) {
      const { title: at, row } = await look();
      if (at && row && row[0] <= at[0] && row[1] <= at[1] && row[2] >= at[2] && row[3] >= at[3]) {
        await press('KEYCODE_ENTER');
        break;
      }
      await press('KEYCODE_TAB');
    }
    expect(await left(), `${serial}: the picker took the file`).toBe(true);
  }).toPass({ timeout: 90_000 });
}

async function inSettings(page: Page, row: string): Promise<void> {
  await page.locator('.nav-btn[data-view="settings"]').click();
  await page.locator(row).click();
}
async function say(page: Page, text: string): Promise<void> {
  await page.locator('#conversation-message-input').fill(text);
  await page.locator('#send-conversation-message').click();
}
const shows = (page: Page, text: string) =>
  expect(page.locator('#conversation-messages').getByText(text, { exact: true })).toHaveCount(1, { timeout: 120_000 });
const backupFiles = async (serial: string): Promise<string[]> =>
  (await adb(serial, 'shell', 'ls', '/sdcard/Download/').catch(() => '')).split(/\r?\n/).map((name) => name.trim()).filter((name) => /^IinPublic-.*\.iinpublic/.test(name));

test('a person moves to a new install with the backup file and stays the same to a friend', async () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');
  test.setTimeout(900_000);
  const [aliceSerial, bobSerial] = SERIALS as [string, string];
  for (const serial of [aliceSerial, bobSerial]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
  const before = await backupFiles(aliceSerial);
  let alice: AndroidUser | undefined;
  let bob: AndroidUser | undefined;
  let made: string[] = [];
  try {
    [alice, bob] = await Promise.all(([['alice', aliceSerial], ['bob', bobSerial]] as const).map(async ([name, serial]) => {
      await resetAndroidAppData(serial);
      const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serial });
      await bootstrapNativeWindow(user.window, `backup-${name}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return user;
    }));
    await talkMatchChatJourney({ id: 'Alice', runtime: 'android-webview', page: alice!.window }, { id: 'Bob', runtime: 'android-webview', page: bob!.window });
    const [aliceId, bobId] = [await userId(alice!.window), await userId(bob!.window)];
    await reopenConversationFromContacts(alice!.window, bobId);
    await reopenConversationFromContacts(bob!.window, aliceId);
    await say(alice!.window, 'before the move');
    await shows(bob!.window, 'before the move');

    // Save, through Android's own picker.
    await alice!.window.reload();
    await waitForAppReady(alice!.window, 150_000);
    await inSettings(alice!.window, '#settings-save-backup-btn');
    await alice!.window.getByTestId('device-backup-password').fill(PASSWORD);
    await alice!.window.getByTestId('device-backup-password-again').fill(PASSWORD);
    await alice!.window.getByTestId('device-backup-submit').click();
    await pickerOpens(aliceSerial);
    // Android 7 opens it on Recent, where nothing can be saved: then Downloads first.
    await expect(async () => {
      await tapSystem(aliceSerial, 'the Save button of the picker', [/text="(save|保存)"/i, DOWNLOADS], 10_000);
      await alice!.window.waitForTimeout(2_000);
      expect(PICKER.test(await androidFocusedWindow(aliceSerial))).toBe(false);
    }).toPass({ timeout: 60_000 });
    await expect(alice!.window.getByTestId('device-backup-move')).toBeVisible({ timeout: 120_000 });
    made = (await backupFiles(aliceSerial)).filter((name) => !before.includes(name));
    expect(made, 'one new file in Downloads').toHaveLength(1);
    test.info().annotations.push({ type: 'file', description: (await adb(aliceSerial, 'shell', 'ls', '-l', `/sdcard/Download/${made[0]}`)).trim() });
    await alice!.window.getByTestId('device-backup-move').click();
    await expect(alice!.window.getByTestId('device-backup-steps')).toBeVisible();

    // Opened again by mistake: still only the next steps.
    await closeAndroidUser(alice);
    await wakeAndroidScreen(aliceSerial);
    await adb(aliceSerial, 'shell', 'am', 'start', '-n', `${ANDROID_PACKAGE}/.MainActivity`, '--es', 'hub_gun_url', hubGunUrl());
    await showsNextSteps(aliceSerial);
    await say(bob!.window, 'while she was moving');

    // A new install: nothing of hers is left but the file.
    await adb(aliceSerial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE);
    await resetAndroidAppData(aliceSerial);
    alice = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: aliceSerial });
    await waitForAppReady(alice.window, 150_000);
    expect(await userId(alice.window)).not.toBe(aliceId);
    await inSettings(alice.window, '#settings-restore-backup-btn');
    await alice.window.getByTestId('device-backup-file').click();
    await pickerOpens(aliceSerial);
    await pickFile(aliceSerial, made[0]!);
    await alice.window.getByTestId('device-backup-password').fill(PASSWORD);
    const processBefore = (await adb(aliceSerial, 'shell', 'pidof', ANDROID_PACKAGE)).trim();
    await alice.window.getByTestId('device-backup-submit').click();
    // The app ends its process and opens itself again.
    await expect.poll(async () => {
      const now = (await adb(aliceSerial, 'shell', 'pidof', ANDROID_PACKAGE).catch(() => '')).trim();
      return Boolean(now) && now !== processBefore;
    }, { timeout: 120_000, message: `${aliceSerial}: the app did not start again` }).toBe(true);
    alice = await attachAndroidProcess(aliceSerial);
    await waitForAppReady(alice.window, 150_000);

    expect(await userId(alice.window), 'she came back as someone else').toBe(aliceId);
    await reopenConversationFromContacts(alice.window, bobId);
    await shows(alice.window, 'before the move');
    await shows(alice.window, 'while she was moving');
    await say(alice.window, 'I am back');
    await shows(bob!.window, 'I am back');
    await say(bob!.window, 'good to have you back');
    await shows(alice.window, 'good to have you back');
  } finally {
    await closeAndroidUser(alice);
    await closeAndroidUser(bob);
    for (const name of made) await adb(aliceSerial, 'shell', 'rm', `/sdcard/Download/${name}`).catch(() => undefined);
  }
});

/** The stopped copy has no app to attach to (no user signs in), so its screen is read from outside. */
async function showsNextSteps(serial: string): Promise<void> {
  await expect.poll(async () => {
    const xml = await adb(serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty').catch(() => '');
    return (xml.match(/text="([^"]+)"/g) ?? []).join(' ');
  }, { timeout: 60_000, intervals: [1_500], message: `${serial}: the stopped copy shows its next steps` }).toMatch(/backup file|备份文件/i);
}
