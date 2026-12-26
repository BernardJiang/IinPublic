/**
 * Presence indicator parity: the Contacts tab and a chatroom's member list render the same
 * online/away dot (.presence-indicator, ui-manager.ts `setConversationOnlineStatus` /
 * `patchPresenceIndicators`) for an ordinary peer — not just the TechSupport-specific one.
 *
 * Flow:
 *  1. Tom and Jerry both join Global — Jerry is a real chatroom member.
 *  2. Tom's member-list row for Jerry starts with a presence indicator in the "away" state
 *     (no real presence signal has arrived yet).
 *  3. Tom and Jerry match on a talk — Jerry now also appears as a Contacts-tab row.
 *  4. Simulating a presence refresh (setConversationOnlineStatus) with Jerry's id present
 *     flips Jerry's dot to "online" in BOTH the chatroom member list (live DOM patch, no
 *     re-render needed) and the Contacts list (rendered fresh from the same online set).
 *  5. A peer NOT in the online set stays "away" in Contacts.
 */
import { chromium, Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync, afterNav } from '../../helpers/timing';
import {
  bootstrapUser,
  clickIncomingTagDecision,
  waitForIncomingTalkCluster,
  waitForTabActive,
} from '../../helpers/talks-matching-flow';
import { createTagTalkViaEditor, broadcastFromGlobalChatroom } from '../../helpers/talk-demo-ui';
import { waitForStatusBarMatchCountAtLeast } from '../../helpers/durable-ui';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { makeTagTalk } from '../../talks-matching/lib/four-types-talks';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';

test.describe.configure({ timeout: 120_000 });

test.describe('Presence indicator parity: Contacts tab vs chatroom member list', () => {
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
    await contextTom?.close().catch(() => {});
    await contextJerry?.close().catch(() => {});
    await browserTom?.close().catch(() => {});
    await browserJerry?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('same online/away dot renders for an ordinary peer in both lists', async () => {
    const runId = Date.now();
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom');
    contextTom = tom.context;
    pageTom = tom.page;
    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry');
    contextJerry = jerry.context;
    pageJerry = jerry.page;

    const jerryId = await pageJerry.evaluate(() => String((window as any).__iinpublic_app.getApp().currentUser.id));

    await openCurrentChatroom(pageTom);
    await afterSync();
    await openCurrentChatroom(pageJerry);
    await afterSync();

    // --- Chatroom member list: Jerry's row has a presence dot, default "away" ---
    const jerryMember = pageTom.locator(`.chatroom-member-item[data-user-id="${jerryId}"]`);
    await expect(jerryMember).toBeVisible({ timeout: 15_000 });
    const memberIndicator = jerryMember.locator('.presence-indicator');
    await expect(memberIndicator).toHaveCount(1);
    await expect(memberIndicator).toHaveClass(/away/);
    await expect(memberIndicator).not.toHaveClass(/online/);

    // --- Match so Jerry also appears as a Contacts-tab row ---
    const tag = makeTagTalk(runId);
    await createTagTalkViaEditor(pageTom, { title: tag.title });
    await broadcastFromGlobalChatroom(pageTom);
    await afterSync();
    await waitForIncomingTalkCluster(pageJerry, tag.title);
    const incomingTag = pageJerry.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: tag.title });
    await clickIncomingTagDecision(pageJerry, tag.title, 'like');
    await expect(incomingTag).toHaveCount(0);
    await waitForStatusBarMatchCountAtLeast(pageTom, 1);
    await afterSync();

    // --- Simulate a presence refresh with Jerry online ---
    // This spec checks that both lists draw the same dot for one online set, so the set is given
    // by hand. The app's own refresh asks the hub, where Jerry really is online, and it used to put
    // him back between the empty set below and the check (light, 2026-12-14 and 12-16): it is paused.
    await pageTom.evaluate((otherId) => {
      const app = (window as any).__iinpublic_app.getApp();
      app.refreshConversationPresence = async () => {};
      app.uiManager.setConversationOnlineStatus(new Set([otherId]));
    }, jerryId);

    // Chatroom member list: live DOM patch, no re-render/re-navigation needed.
    await expect(memberIndicator).toHaveClass(/online/);
    await expect(memberIndicator).not.toHaveClass(/away/);

    // Contacts list: rendered fresh from the same online set.
    await pageTom.click('.nav-btn[data-view="contacts"]');
    await waitForTabActive(pageTom, 'contacts');
    await afterNav();
    const jerryContact = pageTom.locator(`.contact-item[data-contact-user-id="${jerryId}"]`);
    await expect(jerryContact).toBeVisible({ timeout: 15_000 });
    const contactIndicator = jerryContact.locator('.presence-indicator');
    await expect(contactIndicator).toHaveCount(1);
    await expect(contactIndicator).toHaveClass(/online/);
    await expect(contactIndicator).not.toHaveClass(/away/);
    // Told apart without color: a full dot, and an empty ring once away (below).
    await expect(contactIndicator).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    // A peer not in the online set stays "away" — the default isn't stuck permanently on.
    await pageTom.evaluate(() => {
      (window as any).__iinpublic_app.getApp().uiManager.setConversationOnlineStatus(new Set());
    });
    await pageTom.click('.nav-btn[data-view="chatrooms"]');
    await waitForTabActive(pageTom, 'chatrooms');
    await afterNav();
    await pageTom.click('.nav-btn[data-view="contacts"]');
    await waitForTabActive(pageTom, 'contacts');
    await afterNav();
    const jerryContactAgain = pageTom.locator(`.contact-item[data-contact-user-id="${jerryId}"] .presence-indicator`);
    // A refresh already asking the hub when it was paused above can still land after the empty
    // set (light, 2026-12-17: Jerry back online): the empty set is given again until it holds.
    await expect.poll(async () => {
      await pageTom.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.setConversationOnlineStatus(new Set()));
      return jerryContactAgain.getAttribute('class');
    }, { timeout: 15_000 }).toMatch(/away/);
    await expect(jerryContactAgain).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(jerryContactAgain).not.toHaveClass(/online/);
  });
});
