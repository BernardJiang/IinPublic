/**
 * My credit is what other people's phones did: B's rating, vouch, Friend mark and block, read on
 * A's own Credit page. The match is counted on my device and leads to the Talk.
 */
import { chromium, Browser, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { setupFastMatchedDm, teardownFastDmPair, FastDmPair } from '../../helpers/fast-dm-setup';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { toggleBlockOnPersonPage } from '../../helpers/peer-more';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('Credit numbers', () => {
  let browserA: Browser;
  let browserB: Browser;
  let pair: FastDmPair | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browserA = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] });
    browserB = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] });
  });

  test.afterAll(async () => {
    if (pair) await teardownFastDmPair(pair);
    await browserA?.close().catch(() => {});
    await browserB?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  /** What A's Credit page says now, opened again each time. */
  const credit = async (page: Page): Promise<Record<string, string>> => {
    await page.click('.nav-btn[data-view="talks"]');
    await page.click('.nav-btn[data-view="settings"]');
    await openSettingsSection(page, SETTINGS_SECTION.credit);
    return page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('.credit-tile')]
      .map((tile) => [String(tile.dataset.testid).replace('credit-', ''), tile.querySelector('strong')?.textContent ?? ''])));
  };

  test('what another person did shows on my Credit page, and my match leads to its Talk', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'CreditA', 'CreditB');
    const { pageA, pageB, userIdA, nameA } = pair;
    for (const page of [pageA, pageB]) {
      await page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.setNotificationsSuppressedForE2e?.(true));
      if (await page.locator('#conversation-detail-overlay').isVisible()) await page.click('#back-from-conversation');
    }
    expect(await credit(pageA)).toMatchObject({ reviews: '0', friends: '0', blocks: '0', liked: '0', disliked: '0', matches: '1' });

    const relationship = async (change: () => Promise<unknown>): Promise<void> => {
      await pageB.evaluate(({ id, name }) => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.openPeerDetailForUser?.(id, name), { id: userIdA, name: nameA });
      await pageB.click('#contact-edit-relationship-btn');
      await change();
      await expect(pageB.locator('#contact-relationship-modal')).toHaveCount(0);
    };
    await relationship(async () => {
      await pageB.locator('.contact-relationship-label-checkbox[value="friend"]').check();
      await pageB.selectOption('#contact-relationship-rating', '5');
      await pageB.click('#contact-relationship-save-btn');
    });
    await expect.poll(() => credit(pageA), { timeout: 40_000 }).toMatchObject({ reviews: '1', stars: '5.0', liked: '1', disliked: '0', friends: '1' });

    // The same person changes their mind: still one review.
    await relationship(async () => {
      await pageB.locator('.contact-relationship-label-checkbox[value="friend"]').uncheck();
      await pageB.selectOption('#contact-relationship-rating', '1');
      await pageB.click('#contact-relationship-save-btn');
    });
    await expect.poll(() => credit(pageA), { timeout: 40_000 }).toMatchObject({ reviews: '1', stars: '1.0', liked: '0', disliked: '1', friends: '0' });

    // One person may vouch as often as they like: it is one vote of the three it takes.
    for (let i = 0; i < 3; i += 1) await relationship(() => pageB.click('#contact-age-vouch-btn'));
    const votes = () => pageA.evaluate(async (id) => {
      const base = (window as any).__iinpublic_app.getApp().getBackendApiBase();
      return (await (await fetch(`${base}/api/users/${encodeURIComponent(id)}/credit?viewerId=${encodeURIComponent(id)}`)).json()).ageVerificationVotes;
    }, userIdA);
    await expect.poll(votes, { timeout: 20_000 }).toBe(1);
    expect((await credit(pageA)).adult).not.toBe('18+');

    await toggleBlockOnPersonPage(pageB, 'block');
    await expect.poll(() => credit(pageA), { timeout: 40_000 }).toMatchObject({ blocks: '1', matches: '1' });

    await pageA.locator('[data-testid="credit-matches"]').click();
    await expect(pageA.locator('#talks-list .talk-list-item')).toHaveCount(1);
    await expect(pageA.locator('#talks-list')).toContainText('Fast DM Setup Talk');

    // What this device keeps leads on in the same way.
    await pageA.click('.nav-btn[data-view="settings"]');
    await openSettingsSection(pageA, SETTINGS_SECTION.storageInspector);
    await pageA.locator('[data-testid="storage-plain"] [data-graph-open]').filter({ hasText: 'Talks of mine' }).click();
    await expect(pageA.locator('#talks-list')).toContainText('Fast DM Setup Talk');
  });
});
