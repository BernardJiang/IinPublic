/**
 * One real phone, turned (UI-8, UI-44, UI-47, UI-48, PLAY-1):
 *   - every main page stands between Android's own bars, upright and on its side, with nothing past its edges, and the
 *     map shows its legend and credits;
 *   - with the keyboard open, the chat keeps its field and Send in sight and what was typed through every turn, also
 *     where a small phone on its side has only 100 px left; closing the keyboard brings the tabs back;
 *   - the Talk editor's field stays in sight the same way;
 *   - a window of another size, as in split screen, keeps the page and what is being typed (UI-47);
 *   - so does the switch to night, and the colours follow (UI-48).
 * Clears the phone's app data and turns its screen; its own rotation setting and size come back at the end.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<phone> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/62-android-turned-phone.spec.ts
 *
 * E2E_TURNED_PICTURES=<folder> keeps a picture of each page: numbers do not show an ugly one.
 */
import type { Page } from '@playwright/test';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { newestMessageInSight } from '../helpers/conversation-e2e';
import { openSettingsSection } from '../helpers/settings-nav';
import { clickAppBarAction } from '../phone-path/phone-path-helpers';
import { freeOfBars, holdPhone, pageBox, pressBack, shell, touch, turnPhone, withDayAndNight, withOtherWindowSize, type Way } from './helpers/glass';
import { expect, needPhones, phoneSerials, test } from './helpers/phone-pair';

/* eslint-disable @typescript-eslint/no-explicit-any */
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const PICTURES = process.env.E2E_TURNED_PICTURES || '';
const FIELD = '#conversation-message-input';
const SEND = '#send-conversation-message';

async function picture(serial: string, name: string): Promise<void> {
  if (!PICTURES) return;
  const { stdout } = await promisify(execFile)('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
  fs.mkdirSync(PICTURES, { recursive: true });
  fs.writeFileSync(path.join(PICTURES, `${serial.slice(0, 4)}-${name}.png`), stdout);
}

/** What stands past the edge of the page, in words. */
const pastTheEdge = (page: Page): Promise<string[]> => page.evaluate(() => {
  const found: string[] = [];
  const [width, height] = [window.innerWidth, window.innerHeight];
  const wider = document.documentElement.scrollWidth - width;
  if (wider > 1) found.push(`the page is ${wider}px wider than the screen`);
  const shown = (element: Element): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  const scrollsSideways = (element: Element): boolean => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (['auto', 'scroll'].includes(getComputedStyle(parent).overflowX) && parent.scrollWidth > parent.clientWidth) return true;
    }
    return false;
  };
  for (const element of document.querySelectorAll('button, a, input, textarea, select, [role="button"], h1, h2, h3')) {
    const rect = element.getBoundingClientRect();
    // Hidden for the eye on purpose: 1px large, or far outside.
    if (!shown(element) || rect.width < 3 || rect.height < 3 || rect.right < -1_000 || element.closest('.maplibregl-map .maplibregl-marker')) continue;
    if ((rect.left < -1 || rect.right > width + 1) && !scrollsSideways(element)) {
      found.push(`${element.tagName.toLowerCase()} ${element.id || element.className} from ${Math.round(rect.left)} to ${Math.round(rect.right)} of ${width}`);
    }
  }
  const mustFit = '.top-header, .bottom-nav, .talk-editor-header, .talk-editor-actions, .conversation-input-container, .chatroom-map-user-legend, .maplibregl-ctrl-attrib';
  for (const element of document.querySelectorAll(mustFit)) {
    if (!shown(element)) continue;
    const rect = element.getBoundingClientRect();
    const room = element.closest('.chatroom-map')?.parentElement!.getBoundingClientRect() ?? { top: 0, bottom: height };
    if (rect.top < room.top - 1 || rect.bottom > room.bottom + 1) found.push(`${element.className} from ${Math.round(rect.top)} to ${Math.round(rect.bottom)}, its room is ${Math.round(room.top)} to ${Math.round(room.bottom)}`);
  }
  return found;
});

/** In sight as a whole, with nothing over it. */
const inSight = (page: Page, ...selectors: string[]): Promise<string[]> => page.evaluate((all) => all.flatMap((selector) => {
  const element = document.querySelector(selector)!;
  const rect = element.getBoundingClientRect();
  if (rect.top < -1 || rect.bottom > window.innerHeight + 1 || !rect.height) return [`${selector} from ${Math.round(rect.top)} to ${Math.round(rect.bottom)} of ${window.innerHeight}`];
  const onTop = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return onTop?.closest(selector) ? [] : [`${selector} is under ${onTop?.id || onTop?.className}`];
}), selectors);

const tab = (page: Page, view: string) => page.locator(`.nav-btn[data-view="${view}"]`).evaluate((element) => (element as HTMLElement).click());
const stepOut = (page: Page) => page.evaluate(() => { while ((window as any).__iinpublic_goBack?.()) { /* one page at a time */ } });

async function openSupportChat(page: Page, onPerson: () => Promise<void> = async () => undefined): Promise<void> {
  await tab(page, 'contacts');
  await page.locator('.contact-item[data-support-contact="true"] .contact-item-name').first().click();
  await page.locator('#peer-detail-overlay .peer-thread-item').first().waitFor();
  await onPerson();
  await page.locator('#peer-detail-overlay .peer-thread-item').first().click();
  await page.locator(FIELD).waitFor();
}

test.describe('One real phone, turned', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(phoneSerials().length < 1, 'NATIVE_APP_ANDROID_SERIALS needs a phone.');

  const serial = phoneSerials()[0]!;
  let hold: { letGo: () => Promise<void> } | undefined;
  test.beforeAll(async () => { if (RUN) hold = await holdPhone(serial).catch(() => undefined); });
  test.afterEach(async ({ phones }, testInfo) => { await phones.attachFailure(testInfo); });
  test.afterAll(async () => { await hold?.letGo(); });

  test('UI-8, PLAY-1: every main page stands between the bars, upright and on its side', async ({ phones }) => {
    test.setTimeout(420_000);
    await needPhones([serial]);
    const page = (await phones.open([serial]))[0]!.page;
    await page.evaluate(() => { (window as any).__beforeTheTurn = true; });
    const faults: string[] = [];
    const look = async (way: Way, name: string) => {
      await page.waitForTimeout(400);
      faults.push(...(await pastTheEdge(page)).map((fault) => `${way}, ${name}: ${fault}`));
      await picture(serial, `${way}-${name}`);
    };
    for (const way of ['portrait', 'landscape'] as const) {
      await turnPhone(serial, page, way);
      expect(await page.evaluate(() => (window as any).__beforeTheTurn), 'the turn loaded the page anew').toBe(true);
      const [onGlass, free] = [await pageBox(serial, page), await freeOfBars(serial, way)];
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        // One pixel of the page is up to three on the glass.
        if (Math.abs(onGlass[side] - free[side]) > 3) faults.push(`${way}: the page's ${side} is at ${onGlass[side]}, Android's bars leave ${JSON.stringify(free)} free`);
      }

      for (const view of ['contacts', 'talks', 'me', 'settings', 'chatrooms']) {
        await tab(page, view);
        await expect(page.locator(`.nav-btn[data-view="${view}"]`)).toHaveClass(/active/);
        if (view === 'chatrooms') await clickAppBarAction(page, '#chatroom-list-view-btn');
        await look(way, view);
      }
      await clickAppBarAction(page, '#chatroom-map-view-btn');
      await expect(page.locator('.chatroom-map .maplibregl-ctrl-attrib')).toBeVisible({ timeout: 30_000 });
      await look(way, 'map');
      await clickAppBarAction(page, '#chatroom-list-view-btn');
      await tab(page, 'talks');
      await clickAppBarAction(page, '#talks-statistics-btn');
      await look(way, 'statistics');
      await stepOut(page);
      await clickAppBarAction(page, '#create-talk-btn');
      await page.locator('#talk-editor-modal').waitFor();
      await look(way, 'editor');
      await stepOut(page);
      await tab(page, 'settings');
      await openSettingsSection(page, 'settings-section-appearance');
      await look(way, 'settings-page');
      await stepOut(page);
      await openSupportChat(page, () => look(way, 'person'));
      await look(way, 'chat');
      await stepOut(page);
    }
    expect(faults).toEqual([]);
  });

  test('UI-44: field and Send stay in sight above the keyboard through every turn', async ({ phones }) => {
    test.setTimeout(300_000);
    await needPhones([serial]);
    const page = (await phones.open([serial]))[0]!.page;
    const keyboard = async (open: boolean, when: string) => {
      const body = expect(page.locator('body'), `${when}: ${open ? 'the keyboard did not open' : 'the keyboard is still open'}, or the page did not notice`);
      await (open ? body.toHaveClass(/keyboard-open/, { timeout: 20_000 }) : body.not.toHaveClass(/keyboard-open/, { timeout: 15_000 }));
      await expect(page.locator('.bottom-nav'), when)[open ? 'toBeHidden' : 'toBeVisible']();
    };
    const sees = async (when: string, ...selectors: string[]) => {
      await expect.poll(() => inSight(page, ...selectors), { timeout: 10_000, message: when }).toEqual([]);
      console.log(`[turned] ${serial} ${when}: ${await page.evaluate(() => `${window.innerWidth}x${window.innerHeight}`)}`);
      await picture(serial, `keyboard-${when.replace(/ /g, '-')}`);
    };

    await turnPhone(serial, page, 'portrait');
    await openSupportChat(page);
    await touch(serial, page, FIELD);
    await keyboard(true, 'chat upright');
    await sees('chat upright', FIELD, SEND);
    await shell(serial, 'input', 'text', 'Before%sthe%sturn');
    await expect(page.locator(FIELD)).toHaveValue('Before the turn', { timeout: 15_000 });
    await turnPhone(serial, page, 'landscape');
    await keyboard(true, 'chat turned');
    await sees('chat on its side', FIELD, SEND);
    await expect(page.locator(FIELD), 'the turn took what was typed').toHaveValue('Before the turn');
    await turnPhone(serial, page, 'portrait');
    await keyboard(true, 'chat turned back');
    await sees('chat turned back', FIELD, SEND);

    await turnPhone(serial, page, 'landscape');
    await pressBack(serial);
    await keyboard(false, 'closed on its side');
    await sees('chat closed on its side', FIELD, SEND, '#back-from-conversation');
    await touch(serial, page, FIELD);
    await keyboard(true, 'opened on its side');
    await sees('chat opened on its side', FIELD, SEND);
    await touch(serial, page, SEND);
    await expect(page.locator('#conversation-messages .message-text').filter({ hasText: 'Before the turn' }), 'a finger on Send did not send').toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => newestMessageInSight(page), { timeout: 10_000, message: 'the newest message is out of sight' }).toBe(true);
    await keyboard(true, 'after Send on its side');
    await pressBack(serial);
    await turnPhone(serial, page, 'portrait');
    await keyboard(false, 'turned back closed');
    await stepOut(page);

    await tab(page, 'talks');
    await clickAppBarAction(page, '#create-talk-btn');
    await page.locator('#talk-editor-modal').waitFor();
    await touch(serial, page, '#talk-title');
    await keyboard(true, 'editor upright');
    await sees('editor upright', '#talk-title');
    await turnPhone(serial, page, 'landscape');
    await keyboard(true, 'editor turned');
    await sees('editor on its side', '#talk-title');
    await pressBack(serial);
    await expect(page.locator('body')).not.toHaveClass(/keyboard-open/, { timeout: 15_000 });
    await sees('editor closed on its side', '#talk-submit-btn', '#close-talk-editor-btn');
  });

  test('UI-47: another window size, as in split screen, keeps the page and what is being typed', async ({ phones }) => {
    test.setTimeout(240_000);
    await needPhones([serial]);
    const page = (await phones.open([serial]))[0]!.page;
    await turnPhone(serial, page, 'portrait');
    await openSupportChat(page);
    await page.locator(FIELD).fill('Half a sentence');
    await page.evaluate(() => { (window as any).__beforeTheSplit = true; });
    const width = () => page.evaluate(() => window.innerWidth).catch(() => { throw new Error('Android started the window anew: what was typed is gone'); });
    const before = await width();
    const kept = async (when: string) => {
      expect(await page.evaluate(() => (window as any).__beforeTheSplit === true), `${when}: the page was loaded anew`).toBe(true);
      await expect(page.locator(FIELD), when).toHaveValue('Half a sentence');
    };
    const done = await withOtherWindowSize(serial, async () => {
      await expect.poll(width, { timeout: 20_000, message: 'the window did not change' }).toBeLessThan(before);
      await kept('smaller');
      await expect.poll(() => inSight(page, FIELD, SEND), { timeout: 10_000 }).toEqual([]);
    });
    test.skip(!done, 'this phone has a resolution of its own choice');
    await expect.poll(width, { timeout: 20_000 }).toBe(before);
    await kept('as before');
  });

  test('UI-48: when day turns to night, the page and what is being typed stay, and the colours follow', async ({ phones }) => {
    test.setTimeout(240_000);
    await needPhones([serial]);
    const page = (await phones.open([serial]))[0]!.page;
    const done = await withDayAndNight(serial, async (turn) => {
      const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
      await expect.poll(scheme, { timeout: 20_000 }).toBe('light');
      await openSupportChat(page);
      await page.locator(FIELD).fill('Half a sentence');
      await page.evaluate(() => { (window as any).__beforeTheNight = true; });
      const byDay = await paper();
      for (const night of [true, false, true]) {
        await turn(night);
        const when = night ? 'at night' : 'by day again';
        await expect.poll(() => scheme().catch(() => 'the page went away'), { timeout: 20_000, message: `${when}: the page did not follow` }).toBe(night ? 'dark' : 'light');
        expect(await page.evaluate(() => (window as any).__beforeTheNight === true), `${when}: the page was loaded anew`).toBe(true);
        await expect(page.locator(FIELD), when).toHaveValue('Half a sentence');
        if (night) expect(await paper(), 'the paper stayed white').not.toBe(byDay);
        else expect(await paper()).toBe(byDay);
      }
      // Loaded again in the same window (after an erase), the page is told too.
      await page.reload();
      await expect.poll(() => scheme().catch(() => ''), { timeout: 30_000, message: 'loaded again at night' }).toBe('dark');
    });
    test.skip(!done, 'this Android does not switch between day and night on command');
  });
});
