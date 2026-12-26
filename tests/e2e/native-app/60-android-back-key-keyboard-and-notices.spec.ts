/**
 * What only a real phone shows (UI-18, TEST-2), on two phones that match and chat:
 *   J-DM-02    a message that comes while Bob is elsewhere shows a notice, and a tap on it opens the chat;
 *   UI-18      a finger on the message field brings the keyboard: the field and Send stay in sight, the tabs
 *              make room, and a finger on Send sends and leaves the keyboard open (UI-39); the phone's Back key closes it, then leaves
 *              one page at a time, and only on a tab's first page the app, which comes back as it was;
 *   BUG-9      a message written without a network, older than what Alice read last, is still unread;
 *   J-FILE-01  a Talk turned off gives its file to nobody (journeys/withdrawn-file-journey.ts);
 *   J-MAP-01   a finger on a Place on the map opens it.
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/60-android-back-key-keyboard-and-notices.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import type { TestActor } from '../helpers/test-actor';
import { openSettingsSection } from '../helpers/settings-nav';
import { dmToastJourney } from '../journeys/dm-toast-journey';
import { reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import { withdrawnFileJourney } from '../journeys/withdrawn-file-journey';
import { clickAppBarAction, createPlace, currentRoomId, memberItem, openCurrentRoom, userId, waitForRoomRow } from '../phone-path/phone-path-helpers';
import { bootstrapNativeWindow, enterNearbyAt } from './helpers/native-app';
import {
  ANDROID_MAIN_ACTIVITY,
  ANDROID_PACKAGE,
  androidFocusedWindow,
  attachAndroidFailureDiagnostics,
  closeAndroidUser,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  resetAndroidAppData,
  type AndroidUser,
} from './helpers/native-app-android';
import { RELEASE_HUB_LOCATION, setPlaceMinFriendMarks } from './helpers/release-hub';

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

const shell = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, 'shell', ...args], { timeout: 20_000 })).stdout);

const back = (serial: string) => shell(serial, 'input', 'keyevent', 'KEYCODE_BACK');
const appInFront = async (serial: string) => (await androidFocusedWindow(serial)).includes(ANDROID_PACKAGE);
const tab = (page: Page, view: string) => page.locator(`.nav-btn[data-view="${view}"]`).evaluate((element) => (element as HTMLElement).click());

/** Where the page lies on the glass: it does not move, and the tool that knows fails while anything on the screen does. */
const pageOnGlass = new Map<string, [number, number, number]>();
async function findPageOnGlass(serial: string): Promise<[number, number, number]> {
  await expect.poll(async () => {
    const xml = await shell(serial, 'uiautomator', 'dump', '/sdcard/iinpublic-ui.xml')
      .then(() => shell(serial, 'cat', '/sdcard/iinpublic-ui.xml')).catch(() => '');
    const bounds = xml.match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (bounds) pageOnGlass.set(serial, bounds.slice(1, 4).map(Number) as [number, number, number]);
    return pageOnGlass.has(serial);
  }, { timeout: 45_000, message: `${serial}: no page on the glass` }).toBe(true);
  return pageOnGlass.get(serial)!;
}

/** Touch the glass where the page shows `selector`. A script's click opens no keyboard and hits covered things. */
async function touch(serial: string, page: Page, selector: string): Promise<void> {
  const [left, top, right] = pageOnGlass.get(serial) ?? await findPageOnGlass(serial);
  const at = await page.locator(selector).first().evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, width: window.innerWidth };
  });
  const scale = (right - left) / at.width;
  await shell(serial, 'input', 'tap', String(Math.round(left + at.x * scale)), String(Math.round(top + at.y * scale)));
}

/** Write as a person does: a finger on the field, the keyboard opens, a finger on Send while it is open. */
async function writeByFinger(serial: string, page: Page, text: string): Promise<void> {
  if (!(await page.locator('body.keyboard-open').count())) await touch(serial, page, '#conversation-message-input');
  await expect(page.locator('body'), 'the keyboard did not open, or the page did not notice').toHaveClass(/keyboard-open/, { timeout: 15_000 });
  await page.waitForTimeout(700); // the keyboard has stopped moving
  await page.locator('#conversation-message-input').fill(text);
  await touch(serial, page, '#send-conversation-message');
  await expect(page.locator('#conversation-messages .message-text').filter({ hasText: text }), 'a finger on Send did not send').toBeVisible({ timeout: 15_000 });
}

/** Back until the chat is gone: the first may only close the keyboard. */
async function leaveChat(serial: string, page: Page): Promise<void> {
  for (let i = 0; i < 4 && await page.locator('#conversation-detail-overlay, #peer-detail-overlay').filter({ visible: true }).count(); i += 1) {
    await back(serial);
    await page.waitForTimeout(900);
  }
  await expect(page.locator('#conversation-detail-overlay')).toBeHidden();
}

test.describe.serial('Two real phones: notices, keyboard, Back key, late message, withdrawn file, map', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const [serialA, serialB] = SERIALS as [string, string];
  const users: AndroidUser[] = [];
  const actors: TestActor[] = [];
  test.afterEach(async ({ browserName: _browserName }, testInfo) => {
    await attachAndroidFailureDiagnostics([{ deviceSerial: serialA }, { deviceSerial: serialB }], testInfo);
  });
  test.afterAll(async () => {
    await shell(serialB, 'svc', 'wifi', 'enable').catch(() => '');
    await Promise.all(users.map((user) => closeAndroidUser(user)));
  });

  test('J-DM-02: a message shows a notice elsewhere in the app, and a tap on it opens the chat', async () => {
    test.setTimeout(480_000);
    for (const serial of [serialA, serialB]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(serialA), resetAndroidAppData(serialB)]);
    await Promise.all(([['Alice', serialA], ['Bob', serialB]] as const).map(async ([name, serial], index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users[index] = user;
      await bootstrapNativeWindow(user.window, `${name} Notice`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      actors[index] = { id: `${name} (${serial})`, runtime: 'android-webview', page: user.window };
    }));
    const { toastAfterMs } = await dmToastJourney(actors[0]!, actors[1]!);
    console.log(`[phone-60] notice ${toastAfterMs} ms after the send`);
  });

  for (const [index, name] of ['Alice', 'Bob'].entries()) {
    test(`UI-18: keyboard and Back key on ${name}'s phone`, async () => {
      test.setTimeout(300_000);
      const serial = [serialA, serialB][index]!;
      const page = actors[index]!.page;
      const otherId = await userId(actors[1 - index]!.page);
      const chat = page.locator('#conversation-detail-overlay');
      const gone = async (selector: string, what: string) => {
        await back(serial);
        await expect(page.locator(selector), `Back did not leave ${what}`).toBeHidden({ timeout: 10_000 });
        expect(await appInFront(serial), `Back left the app instead of ${what}`).toBe(true);
      };

      // The keyboard: the field and Send stay in sight, the tabs make room.
      await reopenConversationFromContacts(page, otherId);
      await touch(serial, page, '#conversation-message-input');
      await expect(page.locator('body'), 'the keyboard did not open, or the page did not notice').toHaveClass(/keyboard-open/, { timeout: 15_000 });
      await expect(page.locator('.bottom-nav')).toBeHidden();
      const sight = () => page.evaluate(() => ['#conversation-message-input', '#send-conversation-message'].every((selector) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        const onTop = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return box.top >= 0 && box.bottom <= window.innerHeight && !!onTop?.closest(selector);
      }));
      await expect.poll(sight, { timeout: 10_000, message: 'the keyboard covers the message field or Send' }).toBe(true);
      const typed = `typed by ${name} ${Date.now()}`;
      await writeByFinger(serial, page, typed);
      // The other phone may be on any page by now, so ask what it keeps.
      const myId = await userId(page);
      await expect.poll(() => actors[1 - index]!.page.evaluate((from) => Object.values((window as any).__iinpublic_collection('myConversations') ?? {})
        .filter((conversation: any) => conversation.otherUserId === from).map((conversation: any) => conversation.lastMessage), myId),
      { timeout: 30_000, message: 'the message did not reach the other phone' }).toContain(typed);
      // UI-39: Send leaves the keyboard open and my message in sight, so the next one needs no touch on the field.
      await page.waitForTimeout(1_500);
      await expect(page.locator('body'), 'Send closed the keyboard').toHaveClass(/keyboard-open/);
      await expect(page.locator('#conversation-messages .message-text').filter({ hasText: typed }), 'my message is out of sight').toBeInViewport({ ratio: 0.95 });
      // UI-38: an everyday question with its answer goes out like any message, nothing is asked first.
      // (No "I'm" in it: the PH-1's keyboard corrects that to "In".)
      const everyday = `Are you there? Yes ${name} ${Date.now()}`;
      await shell(serial, 'input', 'text', everyday.replace(/ /g, '%s').replace('?', '\\?'));
      await expect(page.locator('#conversation-message-input'), 'the keyboard does not write into the field').toHaveValue(everyday, { timeout: 15_000 });
      await touch(serial, page, '#send-conversation-message');
      await expect(page.locator('#conversation-messages .message-text').filter({ hasText: everyday }), 'a finger on Send did not send, or the message is out of sight').toBeInViewport({ ratio: 0.95, timeout: 15_000 });
      await back(serial);
      await expect(page.locator('body')).not.toHaveClass(/keyboard-open/, { timeout: 10_000 });
      await expect(chat, 'Back closed more than the keyboard').toBeVisible();
      await expect(page.locator('.bottom-nav')).toBeVisible();
      await gone('#conversation-detail-overlay', 'the chat');

      // One page at a time.
      await tab(page, 'contacts');
      await page.locator(`#contacts-list .contact-item[data-contact-user-id="${otherId}"] .contact-item-name`).first().evaluate((element) => (element as HTMLElement).click());
      for (let steps = 0; steps < 2 && await page.locator('#conversation-detail-overlay, #peer-detail-overlay').filter({ visible: true }).count(); steps += 1) {
        await back(serial);
        await page.waitForTimeout(700);
      }
      await expect(page.locator('#peer-detail-overlay')).toBeHidden();
      await tab(page, 'talks');
      await clickAppBarAction(page, '#talks-statistics-btn');
      await expect(page.getByTestId('statistics-dialog')).toBeVisible();
      await gone('[data-testid="statistics-dialog"]', 'the statistics');
      await clickAppBarAction(page, '#create-talk-btn');
      await expect(page.locator('.modal-overlay').first()).toBeVisible({ timeout: 15_000 });
      await gone('.modal-overlay', 'the new Talk');
      await page.locator('#app-bar-overflow-btn').evaluate((element) => (element as HTMLElement).click());
      await expect(page.locator('#app-bar-overflow-panel')).toHaveClass(/\bopen\b/);
      await gone('#app-bar-overflow-panel', 'the menu');
      await openCurrentRoom(page);
      await expect(page.locator('#back-to-chatrooms')).toBeVisible({ timeout: 15_000 });
      await gone('#back-to-chatrooms', 'the people nearby');
      await tab(page, 'settings');
      await openSettingsSection(page, 'settings-section-appearance');
      await gone('#settings-section-appearance', 'a settings page');

      // Nothing left to leave: the app goes to the back, and comes back as it was.
      await back(serial);
      await expect.poll(() => appInFront(serial), { timeout: 10_000, message: 'Back on a first page did not leave the app' }).toBe(false);
      expect((await shell(serial, 'pidof', ANDROID_PACKAGE)).trim(), 'the app stopped').not.toBe('');
      await shell(serial, 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY);
      await expect.poll(() => appInFront(serial), { timeout: 15_000 }).toBe(true);
      await expect(page.locator('.nav-btn[data-view="settings"]')).toHaveClass(/active/);
      await expect(page.locator('#settings-menu-container')).toBeVisible();
    });
  }

  test('BUG-9: a message written without a network is unread when it comes, although I wrote later', async () => {
    test.setTimeout(240_000);
    const [alice, bob] = [actors[0]!.page, actors[1]!.page];
    const [aliceId, bobId] = [await userId(alice), await userId(bob)];
    const wifi = await shell(serialB, 'svc', 'wifi', 'enable').then(() => true, () => false);
    test.skip(!wifi, 'this phone lets nobody switch its Wi-Fi over adb');
    const unread = () => alice.evaluate((other) => Object.values((window as any).__iinpublic_collection('myConversations') ?? {})
      .filter((conversation: any) => conversation.otherUserId === other).reduce((sum: number, conversation: any) => sum + (conversation.unreadCount || 0), 0), bobId);
    await reopenConversationFromContacts(bob, aliceId);
    await reopenConversationFromContacts(alice, bobId);
    await shell(serialB, 'svc', 'wifi', 'disable');
    await bob.waitForTimeout(4_000);
    const late = `written in the tunnel ${Date.now()}`;
    await writeByFinger(serialB, bob, late);
    await alice.waitForTimeout(2_000);
    await writeByFinger(serialA, alice, `Where are you? I'm still waiting ${Date.now()}`);
    const cameWithoutWifi = await alice.locator('#conversation-messages .message-text').filter({ hasText: late }).count() > 0;
    await leaveChat(serialA, alice);
    test.skip(cameWithoutWifi, 'the message found another way (mobile data): nothing was late');
    expect(await unread()).toBe(0);
    await shell(serialB, 'svc', 'wifi', 'enable');
    await expect.poll(unread, { timeout: 120_000, message: 'the late message was not marked as unread' }).toBe(1);
    await reopenConversationFromContacts(alice, bobId);
    await expect(alice.locator('#conversation-messages .message-text').filter({ hasText: late })).toBeVisible({ timeout: 15_000 });
    await expect.poll(unread, { timeout: 10_000 }).toBe(0);
  });

  test('J-FILE-01: a Talk turned off gives its file to nobody', async () => {
    test.setTimeout(240_000);
    await reopenConversationFromContacts(actors[0]!.page, await userId(actors[1]!.page));
    await withdrawnFileJourney(actors[0]!, actors[1]!);
  });

  test('J-MAP-01: a finger on a Place on the map opens it', async () => {
    test.setTimeout(240_000);
    const [alice, bob] = [actors[0]!.page, actors[1]!.page];
    await leaveChat(serialB, bob);
    // A new person may not create a Place yet: lift that rule on Alice's page too (the test hub already has).
    await setPlaceMinFriendMarks(users[0]!, 0);
    await enterNearbyAt(bob, { ...RELEASE_HUB_LOCATION, timestamp: new Date() });
    // Alice stays inside: an open app hears of somebody's new Place while it has people, or else only every 10 minutes.
    const placeId = await createPlace(alice, `Phone Cafe ${Date.now()}`);
    await waitForRoomRow(bob, placeId, 60_000);
    await clickAppBarAction(bob, '#chatroom-map-view-btn');
    const marker = `.chatroom-map-marker[data-chatroom-id="${placeId}"]`;
    await expect(bob.locator(marker)).toBeVisible({ timeout: 30_000 });
    await bob.waitForTimeout(1_500); // the map has stopped moving
    await touch(serialB, bob, marker);
    await expect.poll(() => currentRoomId(bob), { timeout: 60_000, message: 'a finger on the Place did not open it' }).toBe(placeId);
    await expect(memberItem(alice, await userId(bob)), 'Alice does not see Bob in her Place').toBeAttached({ timeout: 60_000 });
  });
});
