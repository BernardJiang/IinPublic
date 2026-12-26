import { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync, afterAction } from '../../helpers/timing';
import {
  bootstrapUser,
  openIncomingTalkModal,
  resetTalksMatchingSession,
  finalCleanupPages,
  waitForResponseModalClosed,
  waitForTabActive,
} from '../../helpers/talks-matching-flow';
import { confirmBroadcastTagPreambleIfVisible } from '../../helpers/broadcast-preamble';
import { broadcastFromGlobalChatroom, submitTalkEditorAndWaitForOut } from '../../helpers/talk-demo-ui';

import { openCollapsedFilters } from '../../helpers/filter-bar';
import {
  launchThreeBrowsers,
  shutdownThreeBrowsers,
  type ThreeBrowsers,
} from '../../helpers/talks-matching-browsers';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { openTalkEditor } from '../../helpers/open-talk-editor';

async function createMatchTalk(page: Page, title: string): Promise<void> {
  await openTalkEditor(page);
  await page.waitForSelector('#talk-editor-form');
  await page.fill('#talk-title', title);
  await page.selectOption('#talk-type', 'flow');
  const q = page.locator('.question-item').first();
  await q.locator('.question-text').fill('Want coffee?');
  await q.locator('.answer-item').nth(0).locator('.answer-text').fill('Yes');
  await q.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
  await q.locator('.answer-item').nth(1).locator('.answer-text').fill('No');
  await q.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
  await submitTalkEditorAndWaitForOut(page, title);
}

test.describe('Contacts relationship dialog', () => {
  let browsers: ThreeBrowsers;
  let browserTom: Browser;
  let browserJerry: Browser;
  let browserBob: Browser;
  let contextTom: BrowserContext | undefined;
  let contextJerry: BrowserContext | undefined;
  let contextBob: BrowserContext | undefined;
  let pageTom: Page | undefined;
  let pageJerry: Page | undefined;
  let pageBob: Page | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage3Spec();
    browsers = await launchThreeBrowsers();
    browserTom = browsers.tom;
    browserJerry = browsers.jerry;
    browserBob = browsers.bob;
  });

  test.beforeEach(async () => {
    await resetTalksMatchingSession(
      { tom: pageTom, jerry: pageJerry, bob: pageBob },
      { tom: contextTom, jerry: contextJerry, bob: contextBob },
      clearGunForStage3Spec,
    );
    pageTom = pageJerry = pageBob = undefined;
    contextTom = contextJerry = contextBob = undefined;
  });

  test.afterAll(async () => {
    await finalCleanupPages(
      { tom: pageTom, jerry: pageJerry, bob: pageBob },
      { tom: contextTom, jerry: contextJerry, bob: contextBob },
    );
    await shutdownThreeBrowsers(browsers);
    await clearGunForStage3Spec();
  });

  test('Contact relationship settings persist nickname, label, rating, and notes', async () => {
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom');
    contextTom = tom.context;
    pageTom = tom.page;
    await openCurrentChatroom(pageTom);
    await afterSync();

    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry');
    contextJerry = jerry.context;
    pageJerry = jerry.page;
    await openCurrentChatroom(pageJerry);
    await afterSync();

    await createMatchTalk(pageTom, 'Relationship Match Talk');
    await broadcastFromGlobalChatroom(pageTom);
    await afterAction();
    await waitForTabActive(pageTom, 'chatrooms');

    await openIncomingTalkModal(pageJerry, 'Relationship Match Talk');
    await pageJerry.locator('input.choice-radio[data-answer-text="Yes"][data-mode="manual"]').first().click();
    await waitForResponseModalClosed(pageJerry);
    await waitForTabActive(pageJerry, 'talks');
    await afterSync();

    await pageTom.click('.nav-btn[data-view="contacts"]');
    await afterSync();
    const jerryContact = pageTom.locator('#contacts-list .contact-item').filter({ hasText: 'Jerry' }).first();
    await expect(jerryContact).toBeVisible({ timeout: 15000 });
    await jerryContact.click();
    // contacts-view.ts tap-target split: the row click lands directly on the shared
    // ⟨User⟩ layout (peer-detail) — no DM conversation step to back out of first.
    await expect(pageTom.locator('#peer-detail-overlay')).toBeVisible({ timeout: 15_000 });
    await expect(pageTom.locator('#peer-detail-name')).toContainText('Jerry', { timeout: 10000 });
    await expect(pageTom.locator('.contact-profile-languages')).toContainText('English (shared)');

    await pageTom.click('#contact-edit-relationship-btn');
    await expect(pageTom.locator('#contact-relationship-modal')).toBeVisible({ timeout: 10000 });
    await pageTom.locator('.contact-relationship-label-checkbox[value="custom"]').check();
    await pageTom.fill('#contact-relationship-custom-label', 'Coffee Circle');
    await pageTom.fill('#contact-relationship-nickname', 'J');
    await pageTom.selectOption('#contact-relationship-rating', '4');
    await pageTom.fill('#contact-relationship-notes', 'coffee buddy');
    await pageTom.click('#contact-relationship-save-btn');
    await expect(pageTom.locator('#contact-relationship-modal')).toHaveCount(0, { timeout: 10000 });
    // The page behind the window follows at once: the nickname is the name, the stage name is below it.
    await expect(pageTom.locator('#peer-detail-name')).toHaveText('J');
    await expect(pageTom.locator('#peer-detail-subtitle')).toContainText('Jerry');
    await expect(pageTom.locator('.contact-context-relationship')).toContainText('Coffee Circle');
    // The chat says J too; the stored conversation keeps Jerry's own name.
    await pageTom.locator('[data-testid="dm-thread-entry"]').click();
    await expect(pageTom.locator('#conversation-user-name')).toHaveText('J', { timeout: 15_000 });
    expect(await pageTom.evaluate(() => Object.values<any>((window as any).__iinpublic_collection?.('myConversations') ?? {})
      .filter((conversation) => !conversation.supportChannel).map((conversation) => conversation.otherUserName))).toEqual(['Jerry']);
    await pageTom.click('#back-from-conversation');

    await pageTom.click('#back-from-peer-detail');
    await afterAction();
    // Nickname display is nickname-alone once set (contacts-view.ts buildDisplayName),
    // not "nickname (stage name)" — it no longer follows the contact's stage name. Match
    // the name element exactly so a stray "J" substring elsewhere in the row (e.g. a date)
    // can't false-match.
    const updatedContact = pageTom.locator('#contacts-list .contact-item').filter({
      has: pageTom.locator('.contact-item-name', { hasText: /^J$/ }),
    }).first();
    await expect(updatedContact).toBeVisible({ timeout: 10000 });
    await expect(updatedContact).toContainText('Coffee Circle');
    await expect(pageTom.locator('#contacts-sort-order option[value="relationship"]')).toHaveText('Relationship');
    await openCollapsedFilters(pageTom, 'contacts-filter-toggle');
    await pageTom.selectOption('#contacts-sort-order', 'relationship');
    await pageTom.fill('#contacts-filter-name', 'Coffee Circle');
    await expect(pageTom.locator('#contacts-list .contact-item:not([data-support-contact="true"])')).toHaveCount(1);
    await pageTom.selectOption('#contacts-filter-relation', 'custom');
    await afterSync();

    // Wait for filter-triggered list refreshes before clicking the newly bound row.
    const finalContact = pageTom.locator('#contacts-list .contact-item').filter({
      has: pageTom.locator('.contact-item-name', { hasText: /^J$/ }),
    }).first();
    await expect(finalContact).toBeVisible({ timeout: 10000 });
    // contacts-view.ts tap-target split: the row click lands directly on the shared
    // ⟨User⟩ layout (peer-detail) — no DM conversation step to back out of first.
    // A filter-triggered redraw can replace the row just as it is clicked, and the click then lands
    // on a detached row (release attempt 15, 2026-12-17: row on screen, overlay never opened), so
    // the tap is repeated on the current row until the overlay opens.
    await expect(async () => {
      await finalContact.evaluate((row) => (row as HTMLElement).click());
      await expect(pageTom.locator('#peer-detail-overlay')).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
    await expect(pageTom.locator('#peer-detail-name')).toHaveText('J');
    await expect(pageTom.locator('.contact-context-relationship')).toContainText('Coffee Circle');
    await expect(pageTom.locator('.contact-context-notes')).toContainText('coffee buddy');
    // Nothing to say about a block or credit here; the window opened below shows both.
    await expect(pageTom.locator('.contact-context-block-status')).toHaveCount(0);
    await expect(pageTom.locator('#contact-edit-relationship-btn')).toBeVisible({ timeout: 15000 });
    await pageTom.click('#contact-edit-relationship-btn');
    await expect(pageTom.locator('#contact-relationship-credit-panel')).toContainText('Public credit');
    // Block is in ⋯ only.
    await expect(pageTom.locator('#contact-relationship-modal')).not.toContainText('Block');
    await expect(pageTom.locator('.contact-relationship-label-checkbox[value="custom"]')).toBeChecked();
    await expect(pageTom.locator('#contact-relationship-custom-label')).toHaveValue('Coffee Circle');
    await expect(pageTom.locator('#contact-relationship-nickname')).toHaveValue('J');
    await expect(pageTom.locator('#contact-relationship-rating')).toHaveValue('4');
    await expect(pageTom.locator('#contact-relationship-notes')).toHaveValue('coffee buddy');
  });
});
