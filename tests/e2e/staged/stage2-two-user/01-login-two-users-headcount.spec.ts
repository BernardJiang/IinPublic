import { chromium, Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import * as fs from 'fs';
import {injectIdbClear, gotoWebApp} from '../../helpers/clear-database';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { ensureWindowFitsViewport } from '../../helpers/browser-window';
import { wait, afterLoad, afterSync, afterNav, delay, headless } from '../../helpers/timing';
import { webBaseURL, e2eTestScreenshotsDir } from '../../helpers/ports';
import { attachE2eBrowserTabLabel } from '../../helpers/e2e-tab-title';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { expectNearbyRoster } from '../../helpers/nearby-v3';

test.describe('Login — two users headcount', () => {
  let browser: Browser;
  let browser2: Browser;
  let context: BrowserContext;
  let context2: BrowserContext;
  let page: Page;
  let page2: Page;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browser = await chromium.launch({
      headless,
      slowMo: headless ? 0 : delay(50, 150),
      args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=0,0', '--window-size=960,1400', '--force-device-scale-factor=1'],
    });
    browser2 = await chromium.launch({
      headless,
      slowMo: headless ? 0 : delay(50, 150),
      args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=960,0', '--window-size=960,1400', '--force-device-scale-factor=1'],
    });
  });

  test.afterAll(async () => {
    if (browser) await browser.close();
    if (browser2) await browser2.close();
    await clearGunForStage2Spec();
  });

  test('Two users: Nearby headcount excludes TechSupport across leave and rejoin', async () => {
    test.setTimeout(240_000);
    const screenshotDir = e2eTestScreenshotsDir('01-login');
    if (!fs.existsSync(screenshotDir)) fs.mkdirSync(screenshotDir, { recursive: true });
    const activeHeadcount = (targetPage: Page) =>
      targetPage.locator('[data-testid="nearby-headcount"]');

    context = await browser.newContext({ viewport: { width: 960, height: 1200 }, deviceScaleFactor: 1 });
    page = await context.newPage();
    page.on('console', (m) => console.log('[User1]:', m.text()));
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
    await ensureWindowFitsViewport(page, 960, 1200);
    await afterLoad();
    attachE2eBrowserTabLabel(page, 'User1');
    await expect(activeHeadcount(page)).toHaveAttribute('data-status-bar-base', /^0 nearby/, { timeout: 20000 });

    context2 = await browser2.newContext({ viewport: { width: 960, height: 1200 }, deviceScaleFactor: 1 });
    page2 = await context2.newPage();
    page2.on('console', (m) => console.log('[User2]:', m.text()));
    await injectIdbClear(page2);
    await page2.goto(webBaseURL());
    await page2.waitForLoadState('load');
    await ensureWindowFitsViewport(page2, 960, 1200);
    await afterLoad();
    attachE2eBrowserTabLabel(page2, 'User2');
    await expect(activeHeadcount(page)).toHaveAttribute('data-status-bar-base', /^1 nearby/, { timeout: 20000 });
    await expect(activeHeadcount(page2)).toHaveAttribute('data-status-bar-base', /^1 nearby/, { timeout: 20000 });

    await page2.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup());
    await wait(1000, 3000);
    await page2.close();
    await afterSync();

    await expectNearbyRoster(page, 0);

    page2 = await context2.newPage();
    page2.on('console', (m) => console.log('[User2]:', m.text()));
    await page2.goto(webBaseURL());
    await page2.waitForLoadState('load');
    await afterNav();
    await afterLoad();
    attachE2eBrowserTabLabel(page2, 'User2 re-login');
    await expect(activeHeadcount(page)).toHaveAttribute('data-status-bar-base', /^1 nearby/, { timeout: 20000 });
    await expect(activeHeadcount(page2)).toHaveAttribute('data-status-bar-base', /^1 nearby/, { timeout: 20000 });

    await page.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false }));
    await page2.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false }));
    await page.close();
    await page2.close();
    await context.close();
    await context2.close();
  });
});
