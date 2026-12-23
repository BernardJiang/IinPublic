import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync } from '../../helpers/timing';
import { webBaseURL } from '../../helpers/ports';

const WIDTH = 360;

test.describe('Windows on a 360 px wide phone', () => {
  let context: BrowserContext | undefined;
  let page: Page;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: WIDTH, height: 740 }, isMobile: true, hasTouch: true });
    page = await context.newPage();
    await injectIdbClear(page);
    await gotoWebApp(page, `${webBaseURL()}/?native_platform=android`);
    await afterSync();
  });

  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.()).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  const openSettings = async (section: string) => {
    await page.locator('.nav-btn[data-view="settings"]').tap();
    await page.locator(`.settings-jump-menu-item[data-target="settings-section-${section}"]`).tap();
  };

  test('a survey that cannot be saved says why on screen', async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
    await page.locator('input[name="talk-type-radio"][value="survey"]').check();
    await page.locator('#talk-title').fill('Farmers market');
    await page.locator('.question-text').first().fill('How often do you go to the farmers market?');
    for (const [index, answer] of ['Every week', 'Once a month'].entries()) {
      const row = page.locator('.answer-item').nth(index);
      await row.locator('.answer-text').fill(answer);
      await row.locator('.answer-next').selectOption('noticed');
    }
    await page.locator('#talk-submit-btn').tap();
    await expect(page.locator('#talk-validation-errors')).toBeInViewport();
    await expect(page.locator('#talk-validation-errors')).toContainText('How often do you go to the farmers market?');
    // Following the advice saves it.
    await page.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
    await page.locator('#talk-submit-btn').tap();
    await expect(page.locator('#talk-editor-modal')).toBeHidden();
  });

  test('Settings: "Your location" stays inside the screen', async () => {
    await openSettings('distance-home');
    await expect(page.locator('#settings-nearby-privacy-mode')).toBeVisible();
    const tooWide = await page.evaluate((width) => Array.from(document.querySelectorAll<HTMLElement>('#settings-section-distance-home *'))
      .filter((element) => element.getClientRects().length && element.tagName !== 'OPTION' && element.getBoundingClientRect().right > width)
      .map((element) => `${element.tagName}#${element.id} ${Math.round(element.getBoundingClientRect().right)}`), WIDTH);
    expect(tooWide).toEqual([]);
  });

  test('Edit Profile: a question and its answer can be typed', async () => {
    await openSettings('profile');
    await page.locator('#settings-edit-profile-btn').tap();
    for (const field of ['.profile-question-input', '.profile-answer-input']) {
      const box = await page.locator(field).first().boundingBox();
      expect(box!.width).toBeGreaterThan(200);
    }
  });

  test('dark mode: the Filters button can be read', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('.nav-btn[data-view="talks"]').tap();
    const [text, background] = await page.locator('[data-testid="talks-filter-toggle"]').evaluate((button) => {
      const lightness = (color: string) => color.match(/\d+/g)!.slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3;
      const style = getComputedStyle(button);
      return [lightness(style.color), lightness(style.backgroundColor)];
    });
    expect(text - background).toBeGreaterThan(120);
  });
});
