/**
 * The Place journey on the web route (J-PLACE-01..07): Alice creates a Place, Bob — another
 * browser on the same hub — finds it in his list and enters, both see each other, both leave, and
 * the empty Place is still listed for Bob and for Carol, who opens the app only then. The journey is
 * `journeys/place-journey.ts`, shared with phone-path/01 (two phone nodes and a web user).
 *
 * Companion doc: tests/e2e/staged/stage2-two-user/99-place-journey.md
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { gunBaseURL } from '../../helpers/ports';
import { headless } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { placeJourney } from '../../journeys/place-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('Place journey on the web route', () => {
  test.describe.configure({ retries: 0 });
  const browsers: Browser[] = [];
  const pages: Page[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await Promise.all(pages.map((page) =>
      page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {})));
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await clearGunForStage2Spec();
  });

  test('create → found by another user → enter → see each other → leave → still findable', async ({ request }) => {
    test.setTimeout(300_000);
    const open = async (label: string, name: string) => {
      const browser = await chromium.launch({ headless });
      browsers.push(browser);
      const { page } = await bootstrapUser(browser, label, name);
      pages.push(page);
      return page;
    };
    const alice = await open('Alice', 'Alice Place');
    const bob = await open('Bob', 'Bob Place');
    await placeJourney({ request, hubUrl: gunBaseURL(), creator: alice, finder: bob, openLateViewer: () => open('Carol', 'Carol Place') });
  });
});
