/**
 * The chat with TechSupport cannot be read on the hub, nor written by a stranger (J-SUPPORT-01, UI-45). The
 * journey is `journeys/support-chat-journey.ts`, shared with phone-path/48.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test } from '../../helpers/fixtures';
import { gunBaseURL } from '../../helpers/ports';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { supportChatJourney } from '../../journeys/support-chat-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('The chat with TechSupport', () => {
  let browser: Browser | undefined;
  let page: Page | undefined;

  test.beforeEach(async ({ e2eWorkerSlot: _ws }) => { await clearGunForStage1Spec(); });
  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await browser?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('is hers: not readable on the hub, not open to a stranger, gone when she erases it', async ({ request }) => {
    test.setTimeout(240_000);
    browser = await chromium.launch({ headless });
    ({ page } = await bootstrapUser(browser, 'Alice', 'Alice Asks'));
    await supportChatJourney(page, request, gunBaseURL());
  });
});
