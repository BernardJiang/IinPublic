/**
 * TODO §N3 (single exchange partner): from a Talks-tab item, trace back to who I exchanged
 * it with, then DM them — clicking the matched-name (OUT) / sender-name (IN) should navigate
 * to the person via navigateToGraphNode's 'person' destination, not just open the talk.
 */
import { chromium, Browser, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless, afterAction, afterNav, afterSync } from '../../helpers/timing';
import { setupFastMatchedDm, teardownFastDmPair, FastDmPair } from '../../helpers/fast-dm-setup';
import { bootstrapUser, waitForTabActive, longPressTalkRow, waitForIncomingTalkClusterOnLocalGun } from '../../helpers/talks-matching-flow';
import { selectTalkEditorType } from '../../helpers/talk-editor-e2e';
import { completeTalkInAppByAnswerIds, submitTalkEditorAndWaitForOut } from '../../helpers/talk-demo-ui';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { openTalkEditor } from '../../helpers/open-talk-editor';

async function createSimpleFlowTalk(page: Page, title: string): Promise<void> {
  await page.click('.nav-btn[data-view="talks"]');
  await waitForTabActive(page, 'talks');
  await afterSync();
  await openTalkEditor(page);
  await page.waitForSelector('#talk-editor-form');
  await page.fill('#talk-title', title);
  await selectTalkEditorType(page, 'flow');
  const q = page.locator('.question-item').first();
  await q.locator('.question-text').fill('Traceback smoke?');
  await q.locator('.answer-item').nth(0).locator('.answer-text').fill('Yes');
  await q.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
  await q.locator('.answer-item').nth(1).locator('.answer-text').fill('No');
  await q.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
  await submitTalkEditorAndWaitForOut(page, title);
}

test.describe('Talk row -> person traceback (N3, single partner)', () => {
  let browserA: Browser;
  let browserB: Browser;
  let pair: FastDmPair | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browserA = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=0,0', '--window-size=640,1100'] });
    browserB = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=640,0', '--window-size=640,1100'] });
  });

  test.beforeEach(async () => {
    await clearGunForStage2Spec();
  });

  test.afterEach(async () => {
    if (pair) await teardownFastDmPair(pair);
    pair = undefined;
  });

  test.afterAll(async () => {
    await browserA?.close().catch(() => {});
    await browserB?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('OUT row: clicking the sole matched name opens that responder and their DM thread', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'TraceTom', 'TraceJerry');
    const { pageA, userIdB } = pair;

    // Tom (author/OUT side) leaves the conversation for the Talks tab.
    await pageA.locator('#back-from-conversation').click();
    await afterNav();
    await pageA.click('.nav-btn[data-view="talks"]');
    await waitForTabActive(pageA, 'talks');
    await afterNav();

    const matchedLine = pageA.locator('.talk-matched-people').first();
    await expect(matchedLine).toBeVisible({ timeout: 15_000 });
    await expect(matchedLine).toContainText('TraceJerry');

    await matchedLine.click();
    await afterAction();

    await expect(pageA.locator('#peer-detail-overlay')).toBeVisible({ timeout: 10_000 });
    await pageA.locator('[data-testid="dm-thread-entry"]').click();
    await expect(pageA.locator('#conversation-detail-overlay')).toBeVisible({ timeout: 10_000 });
    await expect(pageA.locator('#conversation-user-name')).toContainText('TraceJerry');
    const openedConversationId = await pageA.evaluate(
      () => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.currentConversationId || '',
    );
    expect(openedConversationId.length).toBeGreaterThan(0);

    const openedOtherUserId = await pageA.evaluate((cid: string) => {
      const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
      return conversations[cid]?.otherUserId || '';
    }, openedConversationId);
    expect(openedOtherUserId).toBe(userIdB);
  });

  // setupFastMatchedDm's synthetic pair-direct match doesn't populate a real senderId on the
  // responder's incoming-cluster senders map (only the answered-history fallback path, which
  // never carries an id — see ui-manager.ts's answeredIncomingEntries), so this case needs a
  // real broadcast-and-receive flow to exercise the live cluster.senders senderId that N3 traces
  // back through.
  test('IN row: clicking the sender name opens that person, without opening the talk detail', async () => {
    const tom = await bootstrapUser(browserA, 'TraceTomIn2', 'TraceTomIn2');
    const jerry = await bootstrapUser(browserB, 'TraceJerryIn2', 'TraceJerryIn2');
    const pageTom = tom.page;
    const pageJerry = jerry.page;
    try {
      await createSimpleFlowTalk(pageTom, 'IN row traceback talk');
      const delivery = await pageTom.evaluate(async () => {
        const app = (window as any).__iinpublic_app?.getApp?.();
        return app.deliverPendingBroadcastTalksForE2e(1);
      });
      expect(delivery).toMatchObject({ talksSent: 1, receivers: 1 });

      await pageJerry.click('.nav-btn[data-view="talks"]');
      await waitForTabActive(pageJerry, 'talks');
      await afterSync();

      const tomId = await pageTom.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));

      // Name assertion is loose (deliverPendingBroadcastTalksForE2e bypasses the normal
      // announce/full-body handshake that would carry Tom's real stage name to Jerry's mesh
      // cache, so cluster.senders[id].senderName resolves to a generated placeholder here) —
      // the point under test is that the real senderId is threaded through and navigated to
      // correctly, not the display name.
      // The row names who asks, and the name leads to them (UI-20); ‹ comes back to the Talks.
      const incomingRow = pageJerry.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: 'IN row traceback talk' }).first();
      const senderLink = incomingRow.locator('[data-testid="talk-sender-link"]');
      await expect(senderLink).toBeVisible({ timeout: 15_000 });
      expect(await senderLink.getAttribute('data-graph-open')).toContain(tomId);
      await senderLink.click();
      await expect(pageJerry.locator('#peer-detail-overlay')).toBeVisible({ timeout: 10_000 });
      await expect(pageJerry.locator('#talk-response-modal')).toHaveCount(0);
      await pageJerry.locator('#back-from-peer-detail').click();
      await expect(incomingRow).toBeVisible();
      // The row's details (long press) say it too.
      await longPressTalkRow(pageJerry, pageJerry.locator('.talk-list-item[data-role="incoming"]').first());
      const senderLine = pageJerry.locator('#item-details-popup .talk-sender-people').first();
      await expect(senderLine).toBeVisible({ timeout: 15_000 });
      await expect
        .poll(() => senderLine.getAttribute('data-sender-people'), { timeout: 15_000 })
        .toContain(tomId);

      await senderLine.click();
      await afterAction();

      // Clicking the sender opens the person, not the talk detail/response dialog.
      await expect(pageJerry.locator('#peer-detail-overlay')).toBeVisible({ timeout: 10_000 });
      await expect(pageJerry.locator('#talk-response-modal')).toHaveCount(0);
      await pageJerry.locator('[data-testid="dm-thread-entry"]').click();
      await expect(pageJerry.locator('#conversation-detail-overlay')).toBeVisible({ timeout: 10_000 });
      const openedConversationId = await pageJerry.evaluate(
        () => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.currentConversationId || '',
      );
      const openedOtherUserId = await pageJerry.evaluate((cid: string) => {
        const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
        return conversations[cid]?.otherUserId || '';
      }, openedConversationId);
      expect(openedOtherUserId).toBe(tomId);
    } finally {
      await pageTom.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false })).catch(() => {});
      await pageJerry.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false })).catch(() => {});
      await tom.context.close().catch(() => {});
      await jerry.context.close().catch(() => {});
    }
  });

  test('OUT row: two matched responders opens the "choose who to DM" picker (item 8)', async () => {
    const browserC = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=1280,0', '--window-size=640,1100'] });
    const tom = await bootstrapUser(browserA, 'TracePickerTom', 'TracePickerTom');
    const jerry = await bootstrapUser(browserB, 'TracePickerJerry', 'TracePickerJerry');
    const bob = await bootstrapUser(browserC, 'TracePickerBob', 'TracePickerBob');
    const pageTom = tom.page;
    const pageJerry = jerry.page;
    const pageBob = bob.page;
    try {
      await createSimpleFlowTalk(pageTom, 'Multi-partner picker talk');
      const delivery = await pageTom.evaluate(async () => {
        const app = (window as any).__iinpublic_app?.getApp?.();
        return app.deliverPendingBroadcastTalksForE2e(2);
      });
      expect(delivery).toMatchObject({ talksSent: 1, receivers: 2 });

      const talkId = await pageTom.evaluate(() => {
        const talks = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
        return Object.keys(talks)[0] || '';
      });
      expect(talkId).toBeTruthy();

      for (const responder of [pageJerry, pageBob]) {
        // An answer goes only to a Talk that arrived over a graph link (OPEN-106).
        await waitForIncomingTalkClusterOnLocalGun(responder, 'Multi-partner picker talk', { timeout: 60_000, polling: 500 });
        const talkData = await responder.evaluate(async (id: string) => {
          const app = (window as any).__iinpublic_app?.getApp?.();
          return app?.talkService?.getTalkWithRetry?.(id, { attempts: 30, gapMs: 250 });
        }, talkId);
        const matchAnswerId = String(talkData.questions?.[0]?.answers?.[0]?.id || '');
        expect(matchAnswerId).toBeTruthy();
        await completeTalkInAppByAnswerIds(responder, talkId, talkData, [matchAnswerId], 'match');
      }

      const jerryId = await pageJerry.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
      const bobId = await pageBob.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));

      await pageTom.click('.nav-btn[data-view="talks"]');
      await waitForTabActive(pageTom, 'talks');
      await afterSync();

      const matchedLine = pageTom.locator('.talk-matched-people').first();
      await expect
        .poll(() => matchedLine.getAttribute('data-matched-people'), { timeout: 15_000 })
        .toContain(jerryId);
      await expect
        .poll(() => matchedLine.getAttribute('data-matched-people'), { timeout: 15_000 })
        .toContain(bobId);

      await matchedLine.click();
      await afterAction();

      const picker = pageTom.locator('#talk-dm-picker-modal');
      await expect(picker).toBeVisible({ timeout: 10_000 });
      await expect(picker.locator('.talk-dm-picker-row')).toHaveCount(2);

      await picker.locator(`.talk-dm-picker-row[data-user-id="${jerryId}"]`).click();
      await afterAction();

      await expect(pageTom.locator('#talk-dm-picker-modal')).toHaveCount(0);
      await expect(pageTom.locator('#peer-detail-overlay')).toBeVisible({ timeout: 10_000 });
      await pageTom.locator('[data-testid="dm-thread-entry"]').click();
      await expect(pageTom.locator('#conversation-detail-overlay')).toBeVisible({ timeout: 10_000 });
      const openedConversationId = await pageTom.evaluate(
        () => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.currentConversationId || '',
      );
      const openedOtherUserId = await pageTom.evaluate((cid: string) => {
        const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
        return conversations[cid]?.otherUserId || '';
      }, openedConversationId);
      expect(openedOtherUserId).toBe(jerryId);
    } finally {
      await pageTom.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false })).catch(() => {});
      await pageJerry.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false })).catch(() => {});
      await pageBob.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false })).catch(() => {});
      await tom.context.close().catch(() => {});
      await jerry.context.close().catch(() => {});
      await bob.context.close().catch(() => {});
      await browserC.close().catch(() => {});
    }
  });
});
