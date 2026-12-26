/**
 * What a Google Play user goes through: an older release with data in it is updated in place, while
 * the people they talk to still have the older one. Three phones start on the old build: Uma (updates),
 * Olga (stays on the old one) and Bea (blocked by Uma). After the update Uma's phone holds what it held
 * before, and Uma and Olga exchange Talks and messages both ways. Then Olga updates too.
 *
 * Needs a DEBUG build of the old release, made from its tag (docs: 52-android-update-keeps-data.md).
 * Removes com.iinpublic.app from the three phones first: designated test phones only.
 *
 *   E2E_REAL_ANDROID_UPDATE=1 E2E_UPDATE_OLD_APK=<old debug apk> NATIVE_APP_ANDROID_SERIALS=<a>,<b>,<c> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts --workers=1 tests/e2e/native-app/52-android-update-keeps-data.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_PACKAGE, attachAndroidFailureDiagnostics, closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser,
} from './helpers/native-app-android';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { blockJourney } from '../journeys/mismatch-block-leave-journey';
import { createSimpleFlowTalk, goToChatrooms } from '../helpers/broadcast-cancellation-helpers';
import { clickBroadcastUntilBulkAck, readCreatedTalkFromMyTalks } from '../helpers/talk-demo-ui';
import { localIncomingClustersIncludeTitle } from '../helpers/talks-matching-flow';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import { openCurrentRoom, stageName, userId } from '../phone-path/phone-path-helpers';

const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_UPDATE === '1';
const OLD_APK = path.resolve(process.env.E2E_UPDATE_OLD_APK || '');
const NEW_APK = path.resolve(process.env.E2E_UPDATE_NEW_APK || path.resolve(__dirname, '../../../android/app/build/outputs/apk/debug/app-debug.apk'));
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
process.env.E2E_PORT_OFFSET = String(HUB_PORT - 8080);

function hubGunUrl(): string {
  const lan = process.env.NATIVE_APP_ANDROID_HOST
    || Object.values(os.networkInterfaces()).flat().find((a) => a?.family === 'IPv4' && !a.internal)?.address;
  if (!lan) throw new Error('Set NATIVE_APP_ANDROID_HOST');
  return `http://${lan}:${HUB_PORT}/gun`;
}

const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 300_000, maxBuffer: 16 * 1024 * 1024 })).stdout);

async function versionOn(serial: string): Promise<string> {
  return /versionName=(\S+)/.exec(await adb(serial, 'shell', 'dumpsys', 'package', ANDROID_PACKAGE))?.[1] ?? '';
}

async function install(serial: string, apk: string, update: boolean): Promise<string> {
  const attempt = async (): Promise<string> => {
    if (!update) await adb(serial, 'uninstall', ANDROID_PACKAGE).catch(() => '');
    return adb(serial, 'install', ...(update ? ['-r'] : []), '--no-streaming', apk);
  };
  // Once more: an install left over from a stopped run can still be finishing on the phone.
  expect(await attempt().catch(attempt), `install on ${serial}`).toMatch(/Success/);
  if (!update) await resetAndroidAppData(serial); // grants the permissions the specs expect
  return versionOn(serial);
}

async function open(serial: string, name: string, firstTime: boolean): Promise<AndroidUser> {
  const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serial });
  await bootstrapNativeWindow(user.window, name, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000, updateStageName: firstTime });
  return user;
}

/** Back to the lists: an open conversation, and the person's page under it, lie over the bottom bar. */
async function backToLists(page: Page): Promise<void> {
  const conversation = page.locator('#conversation-detail-overlay');
  if (await conversation.isVisible().catch(() => false)) await page.locator('#back-from-conversation').click();
  const person = page.locator('#peer-detail-overlay');
  for (let i = 0; i < 3 && await person.isVisible().catch(() => false); i += 1) await page.locator('#back-from-peer-detail').click();
  await expect(person).toBeHidden();
}

type Held = {
  id: string; name: string; talks: string[]; answers: string[]; people: string[]; messages: string[]; blocked: boolean;
};

/** What this phone holds, as the app itself reports it. */
async function held(page: Page, partnerId: string, blockedId: string): Promise<Held> {
  const [id, name] = [await userId(page), await stageName(page)];
  await reopenConversationFromContacts(page, partnerId);
  await expect(page.locator('#conversation-messages .message-text').first()).toBeVisible({ timeout: 60_000 });
  const messages = await page.locator('#conversation-messages .message-text').allTextContents();
  await backToLists(page);
  const stored = await page.evaluate(async ({ me, other }) => {
    const read = (window as any).__iinpublic_collection;
    const app = (window as any).__iinpublic_app?.getApp?.();
    const talks = Object.entries((read?.('myTalks') ?? {}) as Record<string, any>);
    const exchanges = await app?.getExchangesForE2e?.();
    const status = await fetch(`/api/users/${encodeURIComponent(me)}/block-status/${encodeURIComponent(other)}`, { cache: 'no-store' });
    return {
      talks: talks.map(([talkId, talk]) => `${talk?.role} ${talkId} ${talk?.title ?? ''}`).sort(),
      answers: Object.keys(exchanges?.outcomes ?? {}).sort(),
      people: Object.values((read?.('myConversations') ?? {}) as Record<string, any>).map((row) => String(row?.otherUserId ?? '')).sort(),
      blocked: status.ok ? Boolean((await status.json()).blocked) : false,
    };
  }, { me: id, other: blockedId });
  return { id, name, messages: messages.map((text) => text.trim()), ...stored };
}

/** Nothing that was there may be gone; more may have arrived meanwhile. */
function expectKept(before: Held, after: Held): void {
  expect({ id: after.id, name: after.name, blocked: after.blocked }).toEqual({ id: before.id, name: before.name, blocked: before.blocked });
  for (const kind of ['talks', 'answers', 'people', 'messages'] as const) {
    expect(before[kind].filter((entry) => !after[kind].includes(entry)), `${kind} missing after the update`).toEqual([]);
  }
  expect(after.messages.filter((text, i) => after.messages.indexOf(text) !== i), 'messages shown twice').toEqual([]);
}

async function sendDm(from: Page, to: Page, fromId: string, toId: string, text: string): Promise<void> {
  await Promise.all([reopenConversationFromContacts(from, toId), reopenConversationFromContacts(to, fromId)]);
  await from.locator('#conversation-message-input').fill(text);
  await from.locator('#send-conversation-message').click();
  await waitForMessageVisible(to, text, 90_000);
  for (const page of [from, to]) await backToLists(page);
}

async function broadcastTalk(from: Page, title: string, minSent = 1): Promise<void> {
  await backToLists(from);
  await createSimpleFlowTalk(from, title, 'Yes match', 'No mismatch', { isPublic: false });
  await goToChatrooms(from);
  await openCurrentRoom(from);
  const { talkId } = await readCreatedTalkFromMyTalks(from, title);
  await clickBroadcastUntilBulkAck(from, { minSent, talkIds: [talkId] });
}

async function sendTalk(from: Page, to: Page, title: string): Promise<void> {
  await broadcastTalk(from, title);
  await expect.poll(() => localIncomingClustersIncludeTitle(to, title), { timeout: 90_000, message: `"${title}" never arrived` }).toBe(true);
}

test.describe.serial('An update keeps the data and talks to people who have not updated', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_UPDATE=1 and E2E_UPDATE_OLD_APK.');
  test.skip(SERIALS.length < 3, 'NATIVE_APP_ANDROID_SERIALS needs three phones.');
  const [umaSerial, olgaSerial, beaSerial] = SERIALS as [string, string, string];
  let uma: AndroidUser | undefined; let olga: AndroidUser | undefined; let bea: AndroidUser | undefined;
  let before: Held; let olgaBefore: Held; let umaId = ''; let olgaId = ''; let beaId = '';

  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await attachAndroidFailureDiagnostics([uma, olga, bea].filter((u): u is AndroidUser => Boolean(u)), testInfo);
  });
  test.afterAll(async () => { await Promise.all([uma, olga, bea].map((user) => closeAndroidUser(user))); });

  test('the old release: a match, messages, a block', async () => {
    test.setTimeout(900_000);
    for (const serial of [umaSerial, olgaSerial, beaSerial]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    const installs = await Promise.allSettled([umaSerial, olgaSerial, beaSerial].map((serial) => install(serial, OLD_APK, false)));
    const versions = installs.map((result) => { if (result.status === 'rejected') throw result.reason; return result.value; });
    console.log(`[update] old release on all three: ${versions.join(', ')}`);
    [uma, bea] = await Promise.all([open(umaSerial, 'Uma', true), open(beaSerial, 'Bea', true)]);
    [umaId, beaId] = [await userId(uma.window), await userId(bea.window)];
    await blockJourney({ id: 'Bea', runtime: 'android-webview', page: bea.window }, { id: 'Uma', runtime: 'android-webview', page: uma.window }, { olderRelease: true });
    olga = await open(olgaSerial, 'Olga', true);
    olgaId = await userId(olga.window);
    await talkMatchChatJourney({ id: 'Olga', runtime: 'android-webview', page: olga.window }, { id: 'Uma', runtime: 'android-webview', page: uma.window });
    [before, olgaBefore] = [await held(uma.window, olgaId, beaId), await held(olga.window, umaId, beaId)];
    console.log(`[update] Uma holds ${before.talks.length} Talks, ${before.answers.length} outcomes, ${before.people.length} people, ${before.messages.length} messages, blocked ${before.blocked}`);
    expect(before.blocked).toBe(true);
    expect(before.messages.length).toBeGreaterThan(1);
  });

  test('Uma updates: everything is still there', async () => {
    test.setTimeout(420_000);
    await closeAndroidUser(uma);
    const from = await versionOn(umaSerial);
    const to = await install(umaSerial, NEW_APK, true);
    expect(to).not.toBe(from);
    const started = Date.now();
    uma = await open(umaSerial, 'Uma', false);
    console.log(`[update] ${from} -> ${to}, app ready in ${Date.now() - started} ms`);
    expectKept(before, await held(uma.window, olgaId, beaId));
  });

  test('Uma (new) and Olga (old) exchange Talks and messages both ways', async () => {
    test.setTimeout(600_000);
    const stamp = Date.now();
    await sendTalk(uma!.window, olga!.window, `New to old ${stamp}`);
    await sendTalk(olga!.window, uma!.window, `Old to new ${stamp}`);
    await sendDm(uma!.window, olga!.window, umaId, olgaId, `new to old ${stamp}`);
    await sendDm(olga!.window, uma!.window, olgaId, umaId, `old to new ${stamp}`);
    // The block still holds after the update.
    const blockedTitle = `From Bea ${stamp}`;
    await broadcastTalk(bea!.window, blockedTitle, 0);
    await uma!.window.waitForTimeout(15_000);
    expect(await localIncomingClustersIncludeTitle(uma!.window, blockedTitle), 'a blocked person reached Uma').toBe(false);
  });

  test('Olga updates too, and both still talk', async () => {
    test.setTimeout(600_000);
    await closeAndroidUser(olga);
    await install(olgaSerial, NEW_APK, true);
    olga = await open(olgaSerial, 'Olga', false);
    expectKept(olgaBefore, await held(olga.window, umaId, beaId));
    const stamp = Date.now();
    await sendTalk(olga.window, uma!.window, `Both new ${stamp}`);
    await sendDm(uma!.window, olga.window, umaId, olgaId, `both new ${stamp}`);
    await sendDm(olga.window, uma!.window, olgaId, umaId, `both new back ${stamp}`);
  });
});
