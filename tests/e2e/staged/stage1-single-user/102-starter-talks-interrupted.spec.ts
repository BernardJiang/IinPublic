/**
 * Starter Talks (spec §12.4) when the app is closed while they are being made: the next start makes
 * the rest, each once. On the M10 the page went away after 5 of the 10 and the others never came
 * (native-app/48, 2026-12-24).
 */
import type { Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { gotoWebApp, injectIdbClear } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webBaseURL } from '../../helpers/ports';
import { starterTalkDrafts } from '../../../../src/web/ui/starter-talk-seeds';

/* eslint-disable @typescript-eslint/no-explicit-any */
const TITLES = starterTalkDrafts('en').map((talk) => String(talk.title));

test.describe('Starter Talks after an interrupted first start', () => {
  test.beforeEach(async () => { await clearGunForStage1Spec(); });
  test.afterEach(async () => { await clearGunForStage1Spec(); });

  /** The harness turns starter seeds off on every load; a person has them on. */
  const openTalks = async (page: Page): Promise<void> => {
    await page.evaluate(() => {
      (window as any).__iinpublic_collection_edit?.('settings', { remove: ['iinpublic_starter_contacts_disabled'] });
      localStorage.removeItem('iinpublic_starter_contacts_disabled');
    });
    await page.locator('.nav-btn[data-view="talks"]').click();
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.displayTalksList());
  };
  const mine = (page: Page) => page.locator('.talk-list-item.talk-direction-out');

  test('closed after three of them: the next start makes the rest, each once', async ({ page }) => {
    test.setTimeout(120_000);
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
    // The page gets no further than the third.
    await page.evaluate(() => {
      const talks = (window as any).__iinpublic_app.getApp().talkService;
      const create = talks.createTalk.bind(talks);
      let made = 0;
      talks.createTalk = (draft: unknown) => (++made > 3 ? new Promise(() => undefined) : create(draft));
    });
    await openTalks(page);
    await expect(mine(page)).toHaveCount(3, { timeout: 20_000 });

    await page.reload();
    await openTalks(page);
    await expect(mine(page)).toHaveCount(TITLES.length, { timeout: 20_000 });
    for (const title of TITLES) await expect(mine(page).filter({ hasText: title })).toHaveCount(1);
    // And none of them is on: nothing is sent before the person says so.
    await expect(mine(page).locator('.talk-broadcast-toggle-checkbox:checked')).toHaveCount(0);

    // A later start makes none again.
    await page.reload();
    await openTalks(page);
    await expect(mine(page)).toHaveCount(TITLES.length, { timeout: 20_000 });
  });
});
