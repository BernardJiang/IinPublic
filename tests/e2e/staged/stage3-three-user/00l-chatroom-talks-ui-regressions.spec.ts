import { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { afterAction, afterNav, afterSync } from '../../helpers/timing';
import { confirmBroadcastTagPreambleIfVisible } from '../../helpers/broadcast-preamble';
import { broadcastFromGlobalChatroom } from '../../helpers/talk-demo-ui';

import { waitForBroadcastBulkAck } from '../../helpers/broadcast-ack';
import {
  bootstrapUser,
  openIncomingTalkModal,
  resetTalksMatchingSession,
  finalCleanupPages,
  syncIncomingFromServer,
  waitForResponseModalClosed,
  waitForTabActive,
} from '../../helpers/talks-matching-flow';
import { createSimpleFlowTalk } from '../../helpers/broadcast-cancellation-helpers';
import {
  launchThreeBrowsers,
  shutdownThreeBrowsers,
  type ThreeBrowsers,
} from '../../helpers/talks-matching-browsers';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { dismissNotificationOverlays } from '../../helpers/durable-ui';
import { openCollapsedFilters } from '../../helpers/filter-bar';

async function getMyTalkIdByTitle(page: Page, title: string): Promise<string> {
  return page.evaluate((needle) => {
    const raw = JSON.stringify(((window as any).__iinpublic_collection?.('myTalks') ?? {}));
    const myTalks = raw ? (JSON.parse(raw) as Record<string, any>) : {};
    return Object.entries(myTalks).find(([, talk]) => talk?.title === needle)?.[0] ?? '';
  }, title);
}

/**
 * The talks list can re-render mid-interaction under real 3-user Gun traffic, replacing
 * the checkbox DOM node right as Playwright is clicking it ("element is not stable" /
 * "detached from the DOM, retrying" — the same class of race documented in
 * openIncomingTalkModal/talks-matching-flow.ts, "observed in 00l-... on the 8-worker light
 * shard"). Playwright's `.check()`/`.uncheck()` waits for the element to be "stable" across
 * consecutive animation frames before acting — under a re-render storm that condition can
 * never be satisfied, so the action times out even though the checkbox is perfectly
 * clickable at any single instant. Same fix as the other helper: drive the interaction
 * through a raw DOM `.click()` (a real native click — correctly toggles `.checked` and
 * fires the `change` event the app's delegated listener expects, see displayTalksList's
 * "A native checkbox's own toggle is exactly the behavior wanted here") via `page.evaluate`,
 * which reads whatever is in the DOM at that instant instead of going through Playwright's
 * stability-polling.
 */
async function toggleCheckboxWithRetry(
  page: Page,
  talkId: string,
  action: 'check' | 'uncheck',
  attempts = 8,
): Promise<void> {
  const selector = `.talk-broadcast-toggle-checkbox[data-talk-id="${talkId}"]`;
  const wantChecked = action === 'check';
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      await page.evaluate(
        ({ selector, wantChecked }) => {
          const el = document.querySelector<HTMLInputElement>(selector);
          if (el && el.checked !== wantChecked) el.click();
        },
        { selector, wantChecked },
      );
      await expect(page.locator(selector).first()).toBeChecked(wantChecked ? undefined : { checked: false });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(500).catch(() => {});
    }
  }
  throw lastError;
}

async function broadcastFromChatroom(page: Page, talksSent: number): Promise<void> {
  await page.click('.nav-btn[data-view="chatrooms"]');
  await afterNav();
  await broadcastFromGlobalChatroom(page);
  await afterAction();
  await waitForTabActive(page, 'chatrooms');
  await waitForBroadcastBulkAck(page, { talksSent, receivers: 1 });
}

test.describe('Chatrooms and Talks UI regressions', () => {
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

  test.beforeAll(async () => {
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

  test('chatroom headcounts keep updating as members come and go, in the list and the open detail view', async () => {
    // Nearby headcounts exclude TechSupport; area-room travel (the old London hop) is retired.
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom Headcount');
    contextTom = tom.context;
    pageTom = tom.page;
    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Headcount');
    contextJerry = jerry.context;
    pageJerry = jerry.page;

    await expect(pageTom.locator('[data-testid="nearby-headcount"]')).toHaveAttribute('data-status-bar-base', /^1 nearby/, {
      timeout: 30_000,
    });

    await openCurrentChatroom(pageTom);
    await expect(pageTom.locator('#current-chatroom-status')).toContainText(/^1 nearby/, { timeout: 45_000 });

    await pageJerry.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.());
    // Nearby has no goodbye (§3.7): Tom drops Jerry when his next swap with Jerry gets no answer,
    // up to one gossip period later. Run that swap now so the test does not wait out the period.
    await pageTom.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service.gossipNow());
    await expect(pageTom.locator('#current-chatroom-status')).toContainText(/^0 nearby/, { timeout: 45_000 });

    await pageTom.click('#back-to-chatrooms');
    await afterSync();
    await expect(pageTom.locator('[data-testid="nearby-headcount"]')).toHaveAttribute('data-status-bar-base', /^0 nearby/, {
      timeout: 30_000,
    });
  });

  test('first Chatrooms screen hydrates existing room headcounts before entering detail', async () => {
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom First Screen');
    contextTom = tom.context;
    pageTom = tom.page;
    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry First Screen');
    contextJerry = jerry.context;
    pageJerry = jerry.page;
    const bob = await bootstrapUser(browserBob, 'Bob', 'Bob First Screen');
    contextBob = bob.context;
    pageBob = bob.page;

    await expect(pageBob.locator('#chatroom-list-container')).toBeVisible();
    await expect(pageBob.locator('#chatroom-detail-container')).toBeHidden();
    await expect(pageBob.locator('[data-testid="nearby-headcount"]')).toHaveAttribute('data-status-bar-base', /^2 nearby/, {
      timeout: 45_000,
    });

    await openCurrentChatroom(pageBob);
    await expect(pageBob.locator('#current-chatroom-status')).toContainText(/^2 nearby/, {
      timeout: 45_000,
    });
  });

  test('Talks rows expose new/answered and broadcasting states without redundant edit controls', async () => {
    const copiedTitle = 'UI Regression Copied Talk';

    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom Talks UI');
    contextTom = tom.context;
    pageTom = tom.page;
    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Talks UI');
    contextJerry = jerry.context;
    pageJerry = jerry.page;

    await createSimpleFlowTalk(pageTom, copiedTitle, 'Yes copy me', 'No thanks', { isPublic: false });
    await broadcastFromChatroom(pageTom, 1);

    await pageJerry.click('.nav-btn[data-view="talks"]');
    await waitForTabActive(pageJerry, 'talks');
    await syncIncomingFromServer(pageJerry);
    const incomingCopied = pageJerry.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: copiedTitle }).first();
    await expect(incomingCopied).toBeVisible({ timeout: 30_000 });
    await expect(incomingCopied).toHaveClass(/talk-incoming-new/);
    // A Flow talk is copied only by choice: the row's 📋 toggle.
    await incomingCopied.locator('[data-testid="talk-copy-toggle"]').click();
    await expect(incomingCopied.locator('[data-testid="talk-copy-toggle"]')).toHaveAttribute('aria-pressed', 'true');

    await openIncomingTalkModal(pageJerry, copiedTitle);
    await pageJerry.locator('input.choice-radio[data-answer-text="Yes copy me"][data-mode="manual"]').first().click();
    await waitForResponseModalClosed(pageJerry);
    await waitForTabActive(pageJerry, 'talks');
    await afterSync();

    const copiedId = await getMyTalkIdByTitle(pageJerry, copiedTitle);
    expect(copiedId).toBeTruthy();
    await openCollapsedFilters(pageJerry, 'talks-filter-toggle');
    await pageJerry.locator('#talks-filter-incoming').uncheck();
    await afterSync();
    const copiedCheckbox = () =>
      pageJerry.locator(`.talk-broadcast-toggle-checkbox[data-talk-id="${copiedId}"]`).first();
    const copiedBadge = () => copiedCheckbox().locator('xpath=ancestor::label[contains(@class,"talk-icon-badge")]');
    const copiedOut = pageJerry.locator('.talk-list-item[data-role="copied"]').filter({ hasText: copiedTitle }).first();
    await expect(copiedOut).toBeVisible({ timeout: 30_000 });
    // A copy stays as received — private — until its copier switches it on (OPEN-112).
    await expect(copiedOut).toHaveClass(/talk-broadcast-disabled/);
    await expect(copiedOut.locator('.talk-badge-broadcast-enabled, .talk-badge-broadcast-disabled')).toHaveCount(0);
    // The broadcast toggle is a real checkbox now (unified with the tag pill's own checkbox) —
    // its label lives in the wrapping badge's title attribute, not visible text.
    await expect(copiedBadge()).toHaveAttribute('title', 'Broadcast Off');
    await expect(copiedCheckbox()).not.toBeChecked();
    await expect(copiedOut.locator('.edit-talk-btn')).toHaveCount(0);

    await toggleCheckboxWithRetry(pageJerry, copiedId, 'check');
    await expect(copiedOut).toHaveClass(/talk-broadcast-enabled/);
    await expect(copiedBadge()).toHaveAttribute('title', 'Broadcast On');
    await toggleCheckboxWithRetry(pageJerry, copiedId, 'uncheck');
    await expect(copiedOut).toHaveClass(/talk-broadcast-disabled/);
    await expect(copiedBadge()).toHaveAttribute('title', 'Broadcast Off');
    await expect(copiedCheckbox()).not.toBeChecked();

    await toggleCheckboxWithRetry(pageJerry, copiedId, 'check');
    await expect(copiedOut).toHaveClass(/talk-broadcast-enabled/);
    await expect(copiedBadge()).toHaveAttribute('title', 'Broadcast On');
    await expect(copiedCheckbox()).toBeChecked();

    await copiedOut.evaluate((row: HTMLElement) => row.click());
    await pageJerry.locator('#talk-page-edit-btn').click();
    await expect(pageJerry.locator('#talk-editor-modal')).toBeVisible({ timeout: 15_000 });
    await pageJerry.locator('#close-talk-editor-btn').click();
    await pageJerry.waitForSelector('#talk-editor-modal', { state: 'detached', timeout: 10_000 });
    await pageJerry.locator('#survey-stats-close-btn').click();
  });

  test('answering a Flow talk never copies it; the row 📋 toggle does, and undoes it', async () => {
    const answeredTitle = 'Delivered Flow Answered Only';
    const copiedTitle = 'Delivered Flow Copied By Choice';

    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom Auto Copy Sender');
    contextTom = tom.context;
    pageTom = tom.page;
    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Auto Copy Receiver');
    contextJerry = jerry.context;
    pageJerry = jerry.page;

    await createSimpleFlowTalk(pageTom, answeredTitle, 'Match without copy', 'Skip without copy', {
      isPublic: false,
    });
    await createSimpleFlowTalk(pageTom, copiedTitle, 'Match with copy', 'Skip with copy', { isPublic: false });
    await broadcastFromChatroom(pageTom, 2);

    const roleOf = (title: string) => pageJerry!.evaluate((t) => {
      const talks = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
      return (Object.values(talks).find((talk: any) => talk?.title === t) as any)?.role || '';
    }, title);

    await openIncomingTalkModal(pageJerry, answeredTitle);
    await pageJerry.locator('input.choice-radio[data-answer-text="Match without copy"][data-mode="manual"]').first().click();
    await waitForResponseModalClosed(pageJerry);
    await afterSync();
    expect(await roleOf(answeredTitle)).toBe('answered');

    await pageJerry.click('.nav-btn[data-view="talks"]');
    await waitForTabActive(pageJerry, 'talks');
    const incomingCopy = pageJerry.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: copiedTitle }).first();
    await expect(incomingCopy).toBeVisible({ timeout: 30_000 });
    const toggle = incomingCopy.locator('[data-testid="talk-copy-toggle"]');
    // The "Match!" toast from the answer above stays until tapped, and since the stats strip left
    // the Talks tab (2026-11-16) it sits over this row's toggle.
    await dismissNotificationOverlays(pageJerry);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(await roleOf(copiedTitle)).toBe('copied');
    // Undo before answering drops the copy; copying again and answering keeps it.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(await roleOf(copiedTitle)).toBe('');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await openIncomingTalkModal(pageJerry, copiedTitle);
    await pageJerry.locator('input.choice-radio[data-answer-text="Match with copy"][data-mode="manual"]').first().click();
    await waitForResponseModalClosed(pageJerry);
    await afterSync();

    await openCollapsedFilters(pageJerry, 'talks-filter-toggle');
    await pageJerry.locator('#talks-filter-incoming').uncheck();
    await afterSync();
    await expect(pageJerry.locator('.talk-list-item[data-role="copied"]').filter({ hasText: answeredTitle })).toHaveCount(0);
    await expect(pageJerry.locator('.talk-list-item[data-role="copied"]').filter({ hasText: copiedTitle })).toBeVisible({
      timeout: 30_000,
    });
    expect(await roleOf(copiedTitle)).toBe('copied');
    const historyTitles = await pageJerry.evaluate(() =>
      (Object.values(((window as any).__iinpublic_answer_history?.() ?? {})) as any[]).map((record) => record?.title || ''));
    expect(historyTitles).toEqual(expect.arrayContaining([answeredTitle, copiedTitle]));
  });

  // Since 8c89d9d4 only the dedicated Ignore gesture (swipe; covered by stage1/83) marks a talk
  // ignored. An author-written answer that merely reads like "ignore" is an ordinary answer: it is
  // never filed as Ignored and stays in Me answer history, which still offers no Edit button.
  test('An author-written "ignore" answer is a normal answer, not the Ignore action; Me rows have no Edit button', async () => {
    const ignoredTitle = 'UI Regression Ignored Talk';

    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom Ignore UI');
    contextTom = tom.context;
    pageTom = tom.page;
    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Ignore UI');
    contextJerry = jerry.context;
    pageJerry = jerry.page;

    await createSimpleFlowTalk(pageTom, ignoredTitle, 'Yes please', 'Ignore this copy', { isPublic: false });
    await broadcastFromChatroom(pageTom, 1);
    await openIncomingTalkModal(pageJerry, ignoredTitle);
    await pageJerry
      .locator('input.choice-radio[data-answer-text="Ignore this copy"][data-mode="manual"]')
      .first()
      .click();
    await waitForResponseModalClosed(pageJerry);
    await waitForTabActive(pageJerry, 'talks');
    await afterSync();

    const jerryRole = await pageJerry.evaluate((title) => {
      const talks = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
      const entry = Object.values(talks).find((t: any) => t?.title === title) as any;
      return entry?.role || '';
    }, ignoredTitle);
    expect(jerryRole).not.toBe('ignored');
    expect(jerryRole).not.toBe('');
    await pageJerry.click('.nav-btn[data-view="me"]');
    await afterSync();
    await expect(pageJerry.locator('#answers-list').getByText(ignoredTitle).first()).toBeVisible({ timeout: 30_000 });
    await expect(pageJerry.locator('#answers-content').locator('.answer-edit-talk-btn')).toHaveCount(0);
  });
});
