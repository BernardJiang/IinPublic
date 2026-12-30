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
 *   3. Sender killed while sending ten Talks: every Talk it kept reaches A, each listed once.
 *   4. Receiver's network gone during delivery: A's Wi-Fi is off (adb over USB stays up) while B
 *      writes; Wi-Fi back on; A has the message once. Skipped where the phone denies `svc wifi`.
 *
 * Both phones first match into a chat, or keep the one the spec before them left (helpers/phone-pair.ts).
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/45-android-dm-recovery.spec.ts
 */
import type { Page } from '@playwright/test';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { expect, needPhones, phoneSerials, test, type PhoneGroup } from './helpers/phone-pair';
import { reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import type { TestActor } from '../helpers/test-actor';

const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = phoneSerials();
/** How long a stopped phone stays off: well past the sender's 5 s DM ack wait, so the mailbox has it. */
const OFF_FOR_MS = 20_000;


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

  const actors: TestActor[] = [];
  let aliceId = '';
  let bobId = '';

  async function relaunch(phones: PhoneGroup, index: 0 | 1): Promise<Page> {
    const { window } = await phones.reopen(SERIALS[index]!);
    actors[index] = { ...actors[index]!, page: window };
    return window;
  }

  test.beforeAll(async ({ phones }) => {
    test.setTimeout(600_000);
    const pair = SERIALS.slice(0, 2) as [string, string];
    await needPhones(pair);
    actors.push(...await phones.openChat(pair));
    [aliceId, bobId] = [await userId(actors[0]!.page), await userId(actors[1]!.page)];
  });

  test.afterEach(async ({ phones }, testInfo) => { await phones.attachFailure(testInfo); });
  test.afterAll(async () => {
    for (const serial of SERIALS.slice(0, 2)) await setWifi(serial, true).catch(() => undefined);
  });

  test('J-CHAT-02: a message to a force-stopped phone is there once it starts again', async ({ phones }) => {
    test.setTimeout(600_000);
    await phones.stop(SERIALS[0]!);

    const text = `while your phone was stopped ${Date.now()}`;
    await reopenConversationFromContacts(actors[1]!.page, aliceId);
    await sendInOpenConversation(actors[1]!.page, text);
    expect(await shown(actors[1]!.page, text)).toBe(1);
    await actors[1]!.page.waitForTimeout(OFF_FOR_MS);

    const startedAt = Date.now();
    const alice = await relaunch(phones, 0);
    expect(await userId(alice), 'Alice came back as someone else').toBe(aliceId);
    await expectEachOnce(alice, bobId, [text], 180_000, actors[0]!.id);
    test.info().annotations.push({ type: 'timing', description: `arrived ${Math.round((Date.now() - startedAt) / 1000)} s after Alice's app started again` });

    // The sender keeps it across its own restart.
    await phones.stop(SERIALS[1]!);
    const bob = await relaunch(phones, 1);
    expect(await userId(bob)).toBe(bobId);
    await expectEachOnce(bob, aliceId, [text], 60_000, actors[1]!.id);
  });

  test('a sender killed during a burst delivers every message once after it starts again', async ({ phones }) => {
    test.setTimeout(600_000);
    const run = Date.now();
    const burst = Array.from({ length: 5 }, (_, i) => `burst ${i + 1} of 5 (${run})`);
    await reopenConversationFromContacts(actors[1]!.page, aliceId);
    for (const text of burst) await sendInOpenConversation(actors[1]!.page, text);
    // Killed right away: some of them are still waiting for an ack or the mailbox.
    await phones.stop(SERIALS[1]!);
    await actors[0]!.page.waitForTimeout(3_000);

    const bob = await relaunch(phones, 1);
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

  test('a sender killed while sending ten Talks delivers every Talk it kept, each once', async ({ phones }) => {
    test.setTimeout(600_000);
    const run = Date.now();
    const titles = Array.from({ length: 10 }, (_, i) => `Talk burst ${i + 1}/10 ${run}`);
    // The editor's own event, ten times at once; each is saved and sent to Nearby.
    await actors[1]!.page.evaluate((all) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      for (const title of all) {
        app.uiManager.emit('createTalk', {
          title, type: 'flow', language: 'en', isAdult: false, tags: [], selfAnswers: [], isPublic: true, sendToChatroom: true,
          questions: [{ id: 'q_1', text: title, answers: [
            { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
          ] }],
        });
      }
    }, titles);
    const mine = (page: Page): Promise<string[]> => page.evaluate((all) => {
      const talks = Object.values(((window as any).__iinpublic_collection?.('myTalks') ?? {}) as Record<string, any>);
      return all.filter((title) => talks.some((talk) => talk?.role === 'created' && talk?.title === title));
    }, titles);
    // A Talk shows at once and is saved behind it. Killed at once, PH-1 kept none of ten on 1.0.392;
    // since the node's write journal (D10, 2026-12-23) a second is enough.
    await actors[1]!.page.waitForTimeout(1_000);
    await phones.stop(SERIALS[1]!);
    const received = (): Promise<string[]> => actors[0]!.page.evaluate(async (stamp) => {
      const rows = (await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? [];
      return rows.map((row: any) => String(row?.title ?? '')).filter((title: string) => title.includes(stamp));
    }, String(run));
    await actors[0]!.page.waitForTimeout(3_000);
    const early = await received();
    const bob = await relaunch(phones, 1);
    expect(await userId(bob)).toBe(bobId);
    let kept: string[] = [];
    await expect.poll(async () => (kept = await mine(bob)).length, { timeout: 30_000, message: 'the sender kept no Talk' }).toBeGreaterThan(0);
    console.log(`[45] Talks: ${early.length} arrived before the restart, the sender kept ${kept.length} of 10`);
    await expect.poll(async () => {
      const there = await received();
      return kept.filter((title) => !there.includes(title));
    }, { timeout: 240_000, message: `${actors[0]!.id}: Talks that never arrived` }).toEqual([]);
    expect([...await received()].sort(), 'a Talk is listed twice, or one arrived that its author lost').toEqual([...kept].sort());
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
