/**
 * My own groups on Talks (owner, 2026-12-24): tags and Talks under one name, like app icons on
 * Android. With a finger: long-press a tag and carry it onto another → a named group; a Talk onto
 * the group → in it; out of it → out. Without dragging: ⋯ → Group. Survives a reload, and a liked
 * tag keeps its place.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { gotoWebApp, injectIdbClear } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webBaseURL } from '../../helpers/ports';
import { talkToolbarAction, touchCarryTalkRow } from '../../helpers/talk-row-actions';
import { waitForTabActive } from '../../helpers/talks-matching-flow';
import { dismissNotificationOverlays } from '../../helpers/durable-ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('groups of tags and Talks', () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page = await context.newPage();
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
  });

  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  const openTalks = async (): Promise<void> => {
    // The harness turns the starter tags off on every load.
    await page.evaluate(() => { (window as any).__iinpublic_collection_edit?.('settings', { remove: ['iinpublic_starter_contacts_disabled'] }); localStorage.removeItem('iinpublic_starter_contacts_disabled'); });
    await page.locator('.nav-btn[data-view="talks"]').click();
    await waitForTabActive(page, 'talks');
    await page.evaluate(() => {
      const ui = (window as any).__iinpublic_app.getApp().uiManager;
      ui.setNotificationsSuppressedForE2e(true);
      ui.displayTalksList();
    });
    await dismissNotificationOverlays(page);
  };
  const heading = () => page.getByTestId('talk-group-heading');
  const inGroup = () => page.locator('#talks-list .in-talk-group');
  const chip = (index: number) => page.locator('#talks-list .talk-tag-chip[data-starter-tag="true"]:not(.in-talk-group)').nth(index);
  const byId = (id: string | null) => page.locator(`#talks-list .talk-list-item[data-identity-key="${id}"]`);

  test('carry one row onto another, a Talk too; like, take out, rename, ungroup', async () => {
    test.setTimeout(120_000);
    // Someone with a Talk already gets the starter tags too (owner, 2026-12-24).
    await page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const at = new Date().toISOString();
      const flow = { id: 'group-flow', title: 'Picnic on Sunday', type: 'flow', authorId: app.currentUser.id, status: 'active', language: 'en', questions: [{ id: 'q', text: 'Coming?', answers: [{ id: 'y', text: 'Yes', isMatch: true }] }] };
      (window as any).__iinpublic_collection_edit('myTalks', { set: { [flow.id]: { title: flow.title, type: flow.type, role: 'created', timestamp: at, lastInteraction: at, fullTalk: flow } } });
    });
    await openTalks();
    await expect(chip(3)).toBeVisible();
    const [first, second] = [await chip(0).getAttribute('data-identity-key'), await chip(2).getAttribute('data-identity-key')];

    // Two tags become a group, and it asks for a name first.
    await touchCarryTalkRow(page, byId(second), byId(first));
    await page.getByTestId('talk-group-name').fill('Weekend');
    await page.getByTestId('talk-group-save').click();
    await expect(heading()).toHaveCount(1);
    await expect(heading()).toContainText('Weekend');
    await expect(heading().locator('.starter-tag-group-count')).toHaveText('2');
    await expect(byId(first)).toHaveCount(0);

    // A Talk joins them, without dragging this time.
    await talkToolbarAction(page, page.locator('[data-talk-id="group-flow"].talk-list-item'), 'group');
    await page.locator('.talk-group-choice', { hasText: 'Weekend' }).click();
    await page.getByTestId('talk-group-save').click();
    await expect(heading().locator('.starter-tag-group-count')).toHaveText('3');

    // Open: both tags, then the Talk. A liked tag stays in the group, and passes nothing above it.
    await heading().tap();
    await expect(inGroup()).toHaveCount(3);
    await expect(inGroup().nth(2)).toContainText('Picnic on Sunday');
    await page.screenshot({ path: 'test-results/talk-groups-open.png' });
    await byId(second).tap();
    await expect(page.locator('#talks-list .in-talk-group.talk-tag-out')).toHaveCount(1);
    await expect(byId(first)).toBeVisible();
    await expect(heading().locator('.starter-tag-group-count')).toHaveText('3');

    // Carried out of the group.
    await touchCarryTalkRow(page, byId(first), page.locator('#talks-list .starter-tag-group-heading').first());
    await expect(heading().locator('.starter-tag-group-count')).toHaveText('2');
    await expect(byId(first)).not.toHaveClass(/in-talk-group/);

    // Kept over a reload, closed again; and it is a setting, not part of any Talk.
    await page.reload();
    await openTalks();
    await expect(heading()).toHaveAttribute('aria-expanded', 'false');
    await expect(heading().locator('.starter-tag-group-count')).toHaveText('2');
    expect(await page.evaluate(() => JSON.stringify((window as any).__iinpublic_collection('myTalks')).includes('Weekend'))).toBe(false);

    // A long press on its line: rename, then ungroup.
    const menu = async (): Promise<void> => { await heading().dispatchEvent('contextmenu'); };
    await menu();
    await page.getByTestId('talk-group-name').fill('Sunday');
    await page.getByTestId('talk-group-save').click();
    await expect(heading()).toContainText('Sunday');
    await menu();
    await page.getByTestId('talk-group-extra').click();
    await expect(heading()).toHaveCount(0);
    await expect(page.locator('[data-talk-id="group-flow"].talk-list-item')).toBeVisible();
  });

  // Two phones, 2026-12-24: "60 to answer · 16 mine", and none of the 16 on the page. The hidden
  // chips of a used-up section came back as the place for my own tags.
  test('my own tag stays on the page when a section of starter tags is used up', async () => {
    test.setTimeout(120_000);
    await page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const at = new Date().toISOString();
      const tag = { id: 'my-own-tag', title: 'Night kayaking', type: 'tag', authorId: app.currentUser.id, status: 'active', language: 'en', questions: [{ id: 'q', text: 'Night kayaking', answers: [{ id: 'y', text: 'Night kayaking', isMatch: true }] }] };
      (window as any).__iinpublic_collection_edit('myTalks', { set: { [tag.id]: { title: tag.title, type: tag.type, role: 'created', timestamp: at, lastInteraction: at, fullTalk: tag } } });
    });
    await openTalks();
    const mine = page.locator('#talks-list .talk-list-item[data-talk-id="my-own-tag"]');
    const headings = page.locator('#talks-list .starter-tag-group-heading');
    await expect(mine).toBeVisible();
    const sections = await headings.count();
    const inFirst = page.locator('#talks-list .starter-tag-group-heading:first-child + .talk-tag-chip-flow .talk-tag-chip');
    for (let left = await inFirst.count(); left > 0; left--) {
      const id = await inFirst.first().getAttribute('data-identity-key');
      await inFirst.first().getByTestId('talk-row-pass').click();
      await expect(byId(id).and(page.locator('.talk-incoming-new'))).toHaveCount(0);
    }
    await expect(headings).toHaveCount(sections - 1);
    await expect(headings.first()).toHaveAttribute('aria-expanded', 'true');
    await expect(mine).toBeVisible();
  });
});
