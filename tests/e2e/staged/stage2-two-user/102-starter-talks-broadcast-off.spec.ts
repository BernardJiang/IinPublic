/**
 * Starter Talks (spec §12.4, owner 2026-12-15), from the other person's side: Ann's starter Talks
 * are hers with Broadcast Off, so none reaches Ben until she turns one on; the one she turns on
 * reaches him and the rest still do not.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { starterTalkDrafts } from '../../../../src/web/ui/starter-talk-seeds';
import { publishHeldTalks } from '../../helpers/broadcast-preamble';

/* eslint-disable @typescript-eslint/no-explicit-any */

const TITLES = starterTalkDrafts('en').map((talk) => String(talk.title));

/** The harness turns starter seeds off for ordinary specs; a fresh identity opts back in here. */
async function showStarters(page: Page): Promise<void> {
  await page.evaluate(() => ((window as any).__iinpublic_collection_edit?.('settings', { remove: ['iinpublic_starter_contacts_disabled'] }), localStorage.removeItem('iinpublic_starter_contacts_disabled')));
  await page.locator('.nav-btn[data-view="talks"]').click();
  await page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.displayTalksList?.());
  await expect(page.locator('.talk-list-item.talk-direction-out')).toHaveCount(TITLES.length, { timeout: 20_000 });
}

const incomingTitles = (page: Page) => page.evaluate(() =>
  ((window as any).__iinpublic_app?.getApp?.()?.uiManager?.incomingTalkClusters || []).map((cluster: any) => String(cluster?.title || '')));

test.describe('Starter Talks: Broadcast Off until the user turns one on', () => {
  test.describe.configure({ retries: 0 });
  const browsers: Browser[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await clearGunForStage2Spec();
  });

  test('only the starter Talk Ann turns on reaches Ben', async () => {
    test.setTimeout(240_000);
    const launch = async () => {
      const browser = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] });
      browsers.push(browser);
      return browser;
    };
    const [ann, ben] = await Promise.all([
      launch().then((b) => bootstrapUser(b, 'Ann', 'Ann Starter')),
      launch().then((b) => bootstrapUser(b, 'Ben', 'Ben Starter')),
    ]);
    await showStarters(ann.page);
    const benId = await ben.page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id as string);
    const deliver = () => ann.page.evaluate(async (receiverUsers) =>
      (window as any).__iinpublic_app.getApp().deliverPendingBroadcastTalksForE2e(0, {
        skipAudiencePreview: true, skipDeliveryAcks: true, receiverUsers,
      }), [{ userId: benId, stageName: 'Ben Starter' }]);

    // All off: nothing to send.
    expect(await publishHeldTalks(ann.page), 'legacy held-Talk publication must preserve private starters').toEqual([]);
    expect((await deliver()).talksSent).toBe(0);

    // Ann turns on the first with the normal Broadcast switch: it, and only it, is sent.
    const row = ann.page.locator('.talk-list-item.talk-direction-out').filter({ hasText: TITLES[0]! });
    await row.locator('.talk-broadcast-toggle-checkbox').check();
    await expect(row).toHaveClass(/talk-broadcast-enabled/);
    expect(await publishHeldTalks(ann.page)).toEqual([]);
    expect((await deliver()).talksSent).toBe(1);

    await expect.poll(async () => (await incomingTitles(ben.page)).includes(TITLES[0]!), { timeout: 90_000 }).toBe(true);
    // Mine sits on the right, the same Talk is on the left at Ben's.
    const side = async (page: Page, direction: 'in' | 'out') => {
      const card = page.locator(`#talks-list .talk-direction-${direction}`).filter({ hasText: TITLES[0]! }).first();
      await expect(card).toBeVisible({ timeout: 20_000 });
      return card.evaluate((row) => {
        const [box, list] = [row.getBoundingClientRect(), document.getElementById('talks-list')!.getBoundingClientRect()];
        return box.left - list.left > list.right - box.right ? 'right' : 'left';
      });
    };
    expect(await side(ann.page, 'out')).toBe('right');
    await ben.page.locator('.nav-btn[data-view="talks"]').click();
    expect(await side(ben.page, 'in')).toBe('left');
    // Automatic exchange keeps running meanwhile: the others still never arrive.
    await ben.page.waitForTimeout(5_000);
    const arrived = await incomingTitles(ben.page);
    for (const title of TITLES.slice(1)) expect(arrived).not.toContain(title);
  });
});
