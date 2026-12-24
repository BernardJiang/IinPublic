/**
 * Every tag I like is public (UI-10), so a tag comes to me from everyone who likes it. It stays one
 * row for each of them, also when its author typed it in lower case (the app sends "Astronomy").
 *
 * Companion doc: tests/e2e/staged/stage3-three-user/84-liked-tag-stays-one-row.md
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { expect, test } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { bootstrapUser } from '../../helpers/talks-matching-flow';

/* eslint-disable @typescript-eslint/no-explicit-any */

const TAGS = ['astronomy', 'rock climbing'];

test.describe('A tag several people like', () => {
  const browsers: Browser[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => { await clearGunForStage3Spec(); });
  test.afterAll(async () => {
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await clearGunForStage3Spec();
  });

  test('is one row for its author and for everyone who likes it', async () => {
    test.setTimeout(240_000);
    const launch = async (label: string): Promise<Page> => {
      const browser = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] });
      browsers.push(browser);
      return (await bootstrapUser(browser, label, `${label} One Row`)).page;
    };
    const [ann, ben, cy] = await Promise.all([launch('Ann'), launch('Ben'), launch('Cy')]);
    for (const title of TAGS) {
      await ann.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.showTalkEditorDialog());
      await ann.locator('#talk-title').fill(title);
      await ann.locator('#talk-submit-btn').click();
      await expect(ann.locator('#talk-editor-modal')).toBeHidden();
    }
    // Every row of these tags on the Talks tab, whoever they came from: "role text".
    const rows = (page: Page) => page.locator('#talks-list .talk-tag-chip').evaluateAll((chips, titles) => chips
      .map((chip) => `${(chip as HTMLElement).dataset.role} ${(chip.querySelector('.talk-tag-text')?.textContent || '').trim().toLowerCase()}`)
      .filter((row) => titles.some((title) => row.endsWith(` ${title}`))).sort(), TAGS);
    for (const page of [ben, cy]) {
      await page.locator('.nav-btn[data-view="talks"]').click();
      for (const title of TAGS) {
        const chip = page.locator('#talks-list .talk-tag-chip[data-role="incoming"]').filter({ hasText: new RegExp(title, 'i') });
        // Cy's chatbot may not know the tag yet, and Ben's like can bring it a second time: still one.
        await expect(chip).toHaveCount(1, { timeout: 60_000 });
        await chip.click();
      }
    }
    await ann.locator('.nav-btn[data-view="talks"]').click();
    // Both likes came back to Ann, and Ben's and Cy's own public copies reached each other.
    for (const title of TAGS) {
      await expect(ann.locator('#talks-list .talk-tag-out').filter({ hasText: new RegExp(title, 'i') }).first().getByTestId('answer-people'))
        .toContainText('2', { timeout: 60_000 });
      await expect(cy.locator('#talks-list .talk-tag-out').filter({ hasText: new RegExp(title, 'i') }).first().getByTestId('answer-people'))
        .toContainText('2', { timeout: 60_000 });
    }
    await ann.waitForTimeout(3_000);
    expect(await rows(ann)).toEqual(TAGS.map((title) => `created ${title}`));
    expect(await rows(ben)).toEqual(TAGS.map((title) => `copied ${title}`));
    expect(await rows(cy)).toEqual(TAGS.map((title) => `copied ${title}`));
  });
});
