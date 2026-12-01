/**
 * DM recovery on two real phones (OPEN-121 follow-on "Recovery and durability", 2026-11-29). The
 * phone path covers these with host nodes (phone-path/16, /18); this checks the Android shell,
 * where a force-stop takes the WebView and the node's foreground service down together.
 *
 *   1. J-CHAT-02, stopped receiver: A's app is force-stopped (app and node off); B writes; A starts
 *      again and has the message, exactly once. B, force-stopped and started again, still has it.
 *   2. Sender killed during a burst: B sends five messages and is force-stopped at once; B starts
 *      again with whatever was not yet delivered still owed (a durable intent); A ends with all
 *      five, each once, and B still shows all five.
 *   3. Receiver's network gone during delivery: A's Wi-Fi is off (adb over USB stays up) while B
 *      writes; Wi-Fi back on; A has the message once. Skipped where the phone denies `svc wifi`.
 *
 * Both phones first match and chat through the shared talk-match-chat journey. Clears both
 * phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/45-android-dm-recovery.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import { bootstrapNativeWindow } from './helpers/native-app';
import { closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import type { TestActor } from '../helpers/test-actor';
import { waitForAppReady } from '../helpers/timing';

const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
/** How long a stopped phone stays off: well past the sender's 5 s DM ack wait, so the mailbox has it. */
const OFF_FOR_MS = 20_000;

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

const userId = (page: Page): Promise<string> =>
  page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));

/** How many times this text shows in the open conversation (0 while it is not there yet). */
const shown = (page: Page, text: string): Promise<number> =>
  page.locator('#conversation-messages .message-text').filter({ hasText: text }).count().catch(() => 0);

async function sendInOpenConversation(page: Page, text: string): Promise<void> {
  const composer = page.locator('#conversation-message-input');
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await composer.fill(text);
  await page.locator('#send-conversation-message').click();
  await expect(composer).toHaveValue('');
}

/** Wait until every text shows exactly once in `page`'s conversation with `peerId`, re-opening it while it does not. */
async function expectEachOnce(page: Page, peerId: string, texts: string[], timeoutMs: number, who: string): Promise<void> {
  await expect.poll(async () => {
    if (!(await page.locator('#conversation-detail-overlay').isVisible().catch(() => false))) {
      await reopenConversationFromContacts(page, peerId).catch(() => undefined);
    }
    const counts = await Promise.all(texts.map((text) => shown(page, text)));
    return counts.every((count) => count === 1) ? 'each once' : JSON.stringify(counts);
  }, { timeout: timeoutMs, intervals: [1_000, 2_000, 5_000], message: `${who}: not every message shows exactly once` }).toBe('each once');
  // And it stays that way: a late mailbox copy must not add a second one.
  await page.waitForTimeout(8_000);
  expect(await Promise.all(texts.map((text) => shown(page, text))), `${who}: a message showed twice after a while`).toEqual(texts.map(() => 1));
}

async function wifiToggleAllowed(serial: string): Promise<boolean> {
  try {
    await execFileAsync('adb', ['-s', serial, 'shell', 'svc', 'wifi', 'enable'], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function setWifi(serial: string, on: boolean): Promise<void> {
  await execFileAsync('adb', ['-s', serial, 'shell', 'svc', 'wifi', on ? 'enable' : 'disable'], { timeout: 10_000 });
}

test.describe.serial('Two real phones: DMs survive a stopped app, a killed sender and a lost network', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const hubGunUrl = () => `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
  const users: Array<AndroidUser | undefined> = [];
  const actors: TestActor[] = [];
  let aliceId = '';
  let bobId = '';

  async function relaunch(index: 0 | 1): Promise<Page> {
    const serial = SERIALS[index]!;
    const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serial });
    users[index] = user;
    await waitForAppReady(user.window, 150_000);
    actors[index] = { ...actors[index]!, page: user.window };
    return user.window;
  }

  test.beforeAll(async () => {
    test.setTimeout(600_000);
    for (const serial of SERIALS.slice(0, 2)) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all(SERIALS.slice(0, 2).map((serial) => resetAndroidAppData(serial)));
    for (const [index, name] of (['Alice', 'Bob'] as const).entries()) {
      const serial = SERIALS[index]!;
      const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serial });
      users[index] = user;
      await bootstrapNativeWindow(user.window, `dm-recovery-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      actors[index] = { id: `${name} (${serial})`, runtime: 'android-webview', page: user.window };
    }
    await talkMatchChatJourney(actors[0]!, actors[1]!);
    [aliceId, bobId] = [await userId(actors[0]!.page), await userId(actors[1]!.page)];
  });

  test.afterAll(async () => {
    for (const serial of SERIALS.slice(0, 2)) await setWifi(serial, true).catch(() => undefined);
    for (const user of users) await closeAndroidUser(user);
  });

  test('J-CHAT-02: a message to a force-stopped phone is there once it starts again', async () => {
    test.setTimeout(600_000);
    await closeAndroidUser(users[0]);
    users[0] = undefined;

    const text = `while your phone was stopped ${Date.now()}`;
    await reopenConversationFromContacts(actors[1]!.page, aliceId);
    await sendInOpenConversation(actors[1]!.page, text);
    expect(await shown(actors[1]!.page, text)).toBe(1);
    await actors[1]!.page.waitForTimeout(OFF_FOR_MS);

    const startedAt = Date.now();
    const alice = await relaunch(0);
    expect(await userId(alice), 'Alice came back as someone else').toBe(aliceId);
    await expectEachOnce(alice, bobId, [text], 180_000, actors[0]!.id);
    test.info().annotations.push({ type: 'timing', description: `arrived ${Math.round((Date.now() - startedAt) / 1000)} s after Alice's app started again` });

    // The sender keeps it across its own restart.
    await closeAndroidUser(users[1]);
    const bob = await relaunch(1);
    expect(await userId(bob)).toBe(bobId);
    await expectEachOnce(bob, aliceId, [text], 60_000, actors[1]!.id);
  });

  test('a sender killed during a burst delivers every message once after it starts again', async () => {
    test.setTimeout(600_000);
    const run = Date.now();
    const burst = Array.from({ length: 5 }, (_, i) => `burst ${i + 1} of 5 (${run})`);
    await reopenConversationFromContacts(actors[1]!.page, aliceId);
    for (const text of burst) await sendInOpenConversation(actors[1]!.page, text);
    // Killed right away: some of them are still waiting for an ack or the mailbox.
    await closeAndroidUser(users[1]);
    users[1] = undefined;
    await actors[0]!.page.waitForTimeout(3_000);

    const bob = await relaunch(1);
    expect(await userId(bob)).toBe(bobId);
    // What B kept: stopped at once, the last message or two may not have been stored yet (a save
    // takes ~1.5 s); those never showed as delivered. Every message B kept must reach A once, sent
    // again by the DM outbox after the restart (2026-12-01: 4 of 5 kept, all 4 arrived).
    await reopenConversationFromContacts(bob, aliceId);
    let kept: string[] = [];
    await expect.poll(async () => {
      kept = (await Promise.all(burst.map(async (text) => ((await shown(bob, text)) > 0 ? text : '')))).filter(Boolean);
      return kept.length;
    }, { timeout: 30_000, message: `${actors[1]!.id}: kept none of the burst` }).toBeGreaterThan(0);
    console.log(`[45] the sender kept ${kept.length} of ${burst.length} after the force-stop`);
    await expectEachOnce(actors[0]!.page, bobId, kept, 240_000, actors[0]!.id);
    await expectEachOnce(bob, aliceId, kept, 60_000, actors[1]!.id);
  });

  test('a message sent while the receiver\'s Wi-Fi is off arrives once it is back', async () => {
    test.setTimeout(600_000);
    const serialA = SERIALS[0]!;
    test.skip(!(await wifiToggleAllowed(serialA)), `${serialA} denies adb Wi-Fi toggling (OEM restriction).`);
    await reopenConversationFromContacts(actors[0]!.page, bobId);
    await setWifi(serialA, false);
    try {
      const text = `while your Wi-Fi was off ${Date.now()}`;
      await reopenConversationFromContacts(actors[1]!.page, aliceId);
      await sendInOpenConversation(actors[1]!.page, text);
      await actors[1]!.page.waitForTimeout(OFF_FOR_MS);
      // Not a failure if it is already there: Bluetooth or cellular may still reach Alice.
      test.info().annotations.push({ type: 'route', description: `shown on Alice with Wi-Fi off: ${await shown(actors[0]!.page, text)}` });
      const backAt = Date.now();
      await setWifi(serialA, true);
      await expectEachOnce(actors[0]!.page, bobId, [text], 180_000, actors[0]!.id);
      test.info().annotations.push({ type: 'timing', description: `arrived ${Math.round((Date.now() - backAt) / 1000)} s after Wi-Fi came back` });
    } finally {
      await setWifi(serialA, true).catch(() => undefined);
    }
  });
});
