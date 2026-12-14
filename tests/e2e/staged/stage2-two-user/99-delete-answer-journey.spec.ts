/**
 * Deleting my answer on the web route (J-ANS-01..03): Alice broadcasts a Talk, Bob answers it as a
 * match, then deletes that answer from his Me tab. It leaves Bob's Me tab at once; Alice's device
 * forgets how it decided it and withdraws the conversation. The journey is
 * `journeys/delete-answer-journey.ts`, shared with phone-path/11 and native-app/44.
 *
 * Companion doc: tests/e2e/staged/stage2-two-user/99-delete-answer-journey.md
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { deleteAnswerJourney } from '../../journeys/delete-answer-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('Delete my answer on the web route', () => {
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

  test('answer → match → delete on B → A forgets it and withdraws the conversation', async () => {
    test.setTimeout(300_000);
    const open = async (label: string, name: string) => {
      const browser = await chromium.launch({ headless });
      browsers.push(browser);
      const { page } = await bootstrapUser(browser, label, name);
      pages.push(page);
      return page;
    };
    const alice = await open('Alice', 'Alice Answer');
    const bob = await open('Bob', 'Bob Answer');
    await deleteAnswerJourney({ id: 'Alice', runtime: 'browser', page: alice }, { id: 'Bob', runtime: 'browser', page: bob });
  });
});
