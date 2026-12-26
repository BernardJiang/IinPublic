/**
 * Leaving a Place on its own (owner decision 2026-12-13). Entering stays a tap; leaving returns me
 * to Nearby when I walk away from a Place I entered while there, or when the app comes back after
 * a long time in the background. A visitor from afar is never removed for distance.
 *
 * The times are shortened with `?e2e_place_leave=<awayMs>,<idleMs>,<checkMs>` (test builds only):
 * away 3 s, idle 4 s, checked every 0.5 s.
 */
import { chromium, Browser, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser, pinStableE2eLocation } from '../../helpers/talks-matching-flow';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { clickAppBarActionAt } from '../../helpers/list-row-actions';

const HOME = { latitude: 32.7157, longitude: -117.1611 };
const FAR = { latitude: 32.95, longitude: -117.1611 }; // ~26 km north

const currentRoom = (page: Page) => page.evaluate(() =>
  String((window as any).__iinpublic_app?.getApp?.()?.currentChatroomId || ''));

async function setVisibility(page: Page, state: 'visible' | 'hidden'): Promise<void> {
  await page.evaluate((next) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => next === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

test.describe('Places: leaving happens on its own', () => {
  let browser: Browser;

  test.beforeAll(async () => {
    browser = await chromium.launch({ headless });
    await clearGunForStage1Spec();
  });

  test.afterAll(async () => {
    await browser?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('walking away, or a long time in the background, returns me to Nearby', async () => {
    test.setTimeout(180_000);
    const { page } = await bootstrapUser(browser, 'Owner', 'Place Walker', undefined,
      `${webAppURLStableChatroom()}&e2e_place_leave=3000,4000,500`, HOME);

    // I create a Place here (the real UI), which enters it: I am a Resident there.
    const roomName = `Auto Leave Cafe ${Date.now()}`;
    await clickAppBarActionAt(page, '#create-custom-chatroom-btn');
    await page.locator('[data-testid="custom-room-name-input"]').fill(roomName);
    await page.locator('[data-testid="custom-room-submit-btn"]').click();
    await expect.poll(() => currentRoom(page), { timeout: 30_000 }).toMatch(/^place_/);
    const placeId = await currentRoom(page);

    // 1. I walk away: after the away time I am back in Nearby, and told why.
    await pinStableE2eLocation(page, FAR);
    await expect.poll(() => currentRoom(page), { timeout: 30_000 }).toBe('nearby-v3');
    await expect(page.locator('.notification', { hasText: 'you walked away' })).toBeVisible({ timeout: 10_000 });

    // Looking at another tab and coming back leaves me there: the tab must not open the Place again.
    await page.locator('.nav-btn[data-view="talks"]').click();
    await expect(page.locator('#talks-view')).toHaveClass(/active/);
    await page.locator('.nav-btn[data-view="chatrooms"]').click();
    await expect(page.locator('#chatrooms-view')).toHaveClass(/active/);
    await page.waitForTimeout(1_500); // on purpose: nothing may happen
    expect(await currentRoom(page), 'the Nearby tab must not take me back into the Place').toBe('nearby-v3');

    // 2. From afar I enter it again on purpose: a visitor is never removed for distance.
    await page.evaluate((id) => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.emit('chatroomChanged', id), placeId);
    await expect.poll(() => currentRoom(page), { timeout: 30_000 }).toBe(placeId);
    await page.waitForTimeout(6_000); // twice the away time, on purpose: nothing may happen
    expect(await currentRoom(page)).toBe(placeId);

    // 3. A short time in the background changes nothing ...
    await setVisibility(page, 'hidden');
    await page.waitForTimeout(1_000);
    await setVisibility(page, 'visible');
    await page.waitForTimeout(1_000);
    expect(await currentRoom(page)).toBe(placeId);

    // ... a long one returns me to Nearby when the app comes back.
    await setVisibility(page, 'hidden');
    await page.waitForTimeout(4_500);
    await setVisibility(page, 'visible');
    await expect.poll(() => currentRoom(page), { timeout: 30_000 }).toBe('nearby-v3');
    await expect(page.locator('.notification', { hasText: 'the app was idle' })).toBeVisible({ timeout: 10_000 });
  });
});
