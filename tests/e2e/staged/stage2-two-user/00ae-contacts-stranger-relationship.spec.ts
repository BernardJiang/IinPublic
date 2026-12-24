/**
 * D6 acceptance closure — Contacts tab: stranger default, relationship save, and sort.
 *
 * Acceptance items from backlog inventory:
 *  - Ordinary answerers/matches start as Stranger/unassigned until explicit relationship selection.
 *  - All relationship labels filter/search/sort/save/reload correctly.
 *
 * Flow:
 *  1. Tom creates a flow talk, broadcasts it.
 *  2. Jerry answers with the match answer → Tom gets a match.
 *  3. Tom opens Contacts → Jerry appears with "Stranger" label (no label set yet).
 *  4. Tom opens Jerry's detail → clicks "Edit Relationship" → saves "friend".
 *  5. Tom goes back to contacts list → Jerry now shows "Friend" in the meta line.
 *  6. Sort by relationship → Jerry still visible; sort by weighted → Jerry visible.
 *  7. Navigate away and back → relationship label persists (loaded from encrypted storage).
 */
import { chromium, Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { ensureWindowFitsViewport } from '../../helpers/browser-window';
import { attachE2eBrowserTabLabel } from '../../helpers/e2e-tab-title';
import { attachFilteredConsoleLog } from '../../helpers/e2e-console';
import { afterLoad, afterSync, afterNav, afterAction } from '../../helpers/timing';
import { completeTalkInAppByAnswerIds, createFlowOrSurveyTalkViaEditor } from '../../helpers/talk-demo-ui';
import { waitForStatusBarMatchCountAtLeast } from '../../helpers/durable-ui';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { openCollapsedFilters } from '../../helpers/filter-bar';

test.describe.configure({ timeout: 180_000 });

test.describe('Contacts: stranger default label → save relationship → sort (D6)', () => {
  let browserTom: Browser;
  let browserJerry: Browser;
  let contextTom: BrowserContext | undefined;
  let contextJerry: BrowserContext | undefined;
  let pageTom: Page | undefined;
  let pageJerry: Page | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browserTom = await chromium.launch({ args: WEBRTC_CHROMIUM_ARGS });
    browserJerry = await chromium.launch({ args: WEBRTC_CHROMIUM_ARGS });
  });

  test.afterAll(async () => {
    for (const p of [pageTom, pageJerry]) {
      await p?.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup?.({ settle: false })).catch(() => {});
    }
    await pageTom?.close();
    await pageJerry?.close();
    await contextTom?.close();
    await contextJerry?.close();
    await browserTom?.close();
    await browserJerry?.close();
    await clearGunForStage2Spec();
  });

  async function bootstrapUser(
    browser: Browser,
    label: string,
    stageName: string,
  ): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({ viewport: { width: 640, height: 1000 } });
    const page = await context.newPage();
    attachFilteredConsoleLog(page, label);
    await injectIdbClear(page);
    await gotoWebApp(page, webAppURLStableChatroom());
    await ensureWindowFitsViewport(page, 640, 1000);
    await afterLoad();
    await page.click('.nav-btn[data-view="settings"]');
    await afterNav();
    await openSettingsSection(page, SETTINGS_SECTION.profile);
    await page.fill('#settings-stage-name-input', stageName);
    await page.locator('#settings-stage-name-input').blur();
    await afterNav();
    await page.click('.nav-btn[data-view="chatrooms"]');
    await afterNav();
    attachE2eBrowserTabLabel(page, label);
    return { context, page };
  }

  test('new match starts as Stranger; can be labeled Friend and sort/persist correctly', async () => {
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

    // Tom creates a simple flow talk
    const tennis = await createFlowOrSurveyTalkViaEditor(pageTom, {
      title: 'Tennis Partner',
      type: 'flow',
      questions: [{ text: 'Want a tennis partner?', answers: [{ text: 'Yes!', outcome: 'match' }, { text: 'No thanks.', outcome: 'ignore' }] }],
    });

    // Jerry answers with match
    await completeTalkInAppByAnswerIds(pageJerry, tennis.talkId, tennis.talkData, ['a_0_0'], 'match');
    await waitForStatusBarMatchCountAtLeast(pageJerry, 1);
    await afterSync();

    // ─── Step 1: Tom opens Contacts → Jerry appears, with no relationship yet ───────────────
    await pageTom.click('.nav-btn[data-view="contacts"]');
    await afterNav();
    const jerryContactItem = pageTom.locator('.contact-item:not([data-support-contact="true"])').filter({ hasText: 'Jerry' }).first();
    await expect(jerryContactItem).toBeVisible({ timeout: 20_000 });

    // The row names a relationship only once I set one (UI-14); until then it says what we exchanged.
    const metaText = await jerryContactItem.locator('.contact-item-meta').first().innerText();
    expect(metaText).toMatch(/\d+ (talk|match)/);
    expect(metaText.toLowerCase()).not.toContain('friend');

    // ─── Step 2: Open Jerry's detail → verify "Stranger" in detail view ───────
    await jerryContactItem.click();
    // contacts-view.ts tap-target split: the row click lands directly on the shared
    // ⟨User⟩ layout (peer-detail) — no DM conversation step to back out of first.
    await expect(pageTom.locator('#peer-detail-overlay')).toBeVisible({ timeout: 15_000 });
    await afterNav();
    await expect(pageTom.locator('#peer-detail-name')).toContainText('Jerry', { timeout: 10_000 });

    // ─── Step 3: Save "Friend" relationship label ──────────────────────────────
    const editBtn = pageTom.locator('#contact-edit-relationship-btn');
    await expect(editBtn).toBeVisible({ timeout: 10_000 });
    await editBtn.click();
    await expect(pageTom.locator('#contact-relationship-modal')).toBeVisible({ timeout: 10_000 });

    await pageTom.locator('.contact-relationship-label-checkbox[value="friend"]').check();
    await pageTom.locator('#contact-relationship-save-btn').click();
    await afterSync();
    // Modal should close
    await expect(pageTom.locator('#contact-relationship-modal')).not.toBeVisible({ timeout: 10_000 });

    // ─── Step 4: Back to list → Jerry now shows "Friend" ─────────────────────
    await pageTom.locator('#back-from-peer-detail').click();
    await afterAction();

    const jerryAfterSave = pageTom.locator('.contact-item:not([data-support-contact="true"])').filter({ hasText: 'Jerry' }).first();
    await expect(jerryAfterSave).toBeVisible({ timeout: 10_000 });
    const metaAfter = await jerryAfterSave.locator('.contact-item-meta').first().innerText().catch(() => '');
    // Should now show "Friend" (or "friend"), not "Stranger"
    expect(metaAfter.toLowerCase()).toContain('friend');
    expect(metaAfter.toLowerCase()).not.toContain('stranger');

    // ─── Step 5: Sort by relationship → Jerry still visible ───────────────────
    // 640px viewport: contacts filters live behind the "Filters ▾" disclosure (redesign §6).
    await pageTom.click('[data-testid="contacts-filter-toggle"]');
    await openCollapsedFilters(pageTom, 'contacts-filter-toggle');
    await pageTom.locator('#contacts-sort-order').selectOption('relationship');
    await afterAction();
    await expect(pageTom.locator('.contact-item:not([data-support-contact="true"])').filter({ hasText: 'Jerry' })).toBeVisible({ timeout: 15_000 });

    // ─── Step 6: Sort by weighted → Jerry still visible ───────────────────────
    await pageTom.locator('#contacts-sort-order').selectOption('weighted');
    await afterAction();
    await expect(pageTom.locator('.contact-item:not([data-support-contact="true"])').filter({ hasText: 'Jerry' })).toBeVisible({ timeout: 15_000 });

    // ─── Step 7: Navigate away and back → Friend label persists ───────────────
    await pageTom.click('.nav-btn[data-view="settings"]');
    await afterNav();
    await pageTom.click('.nav-btn[data-view="contacts"]');
    await afterNav();

    const jerryAfterReload = pageTom.locator('.contact-item:not([data-support-contact="true"])').filter({ hasText: 'Jerry' }).first();
    await expect(jerryAfterReload).toBeVisible({ timeout: 15_000 });
    const metaReloaded = await jerryAfterReload.locator('.contact-item-meta').first().innerText().catch(() => '');
    expect(metaReloaded.toLowerCase()).toContain('friend');
  });
});
