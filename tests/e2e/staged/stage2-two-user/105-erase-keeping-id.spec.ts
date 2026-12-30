/**
 * "Erase my data, keep my ID" on the web route (J-ERASE-02, FEAT-14). The journey is
 * `journeys/erase-keeping-id-journey.ts`, shared with phone-path/47.
 *
 * Companion doc: tests/e2e/staged/stage2-two-user/105-erase-keeping-id.md
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { blockedStaysBlockedJourney, eraseKeepingIdJourney } from '../../journeys/erase-keeping-id-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('Erase my data, keep my ID', () => {
  test.describe.configure({ retries: 0 });
  const browsers: Browser[] = [];
  const pages: Page[] = [];

  test.beforeEach(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
  });

  test.afterEach(async () => {
    await Promise.all(pages.splice(0).map((page) =>
      page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {})));
    await Promise.all(browsers.splice(0).map((browser) => browser.close().catch(() => {})));
    await clearGunForStage2Spec();
  });

  const open = async (label: string, name: string) => {
    const browser = await chromium.launch({ headless });
    browsers.push(browser);
    const { page } = await bootstrapUser(browser, label, name);
    pages.push(page);
    return page;
  };

  test('she starts empty, and to her friend she is the same person', async () => {
    test.setTimeout(300_000);
    const [alice, bob] = await Promise.all([open('Alice', 'Alice Erase'), open('Bob', 'Bob Erase')]);
    await eraseKeepingIdJourney({ id: 'Alice', runtime: 'browser', page: alice }, { id: 'Bob', runtime: 'browser', page: bob });
  });

  test('whom she blocked stays blocked', async () => {
    test.setTimeout(300_000);
    const [alice, bob] = await Promise.all([open('Alice', 'Alice Block'), open('Bob', 'Bob Block')]);
    await blockedStaysBlockedJourney({ id: 'Alice', runtime: 'browser', page: alice }, { id: 'Bob', runtime: 'browser', page: bob });
  });
});
