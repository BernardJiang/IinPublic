import { chromium, Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync, afterAction, afterNav, afterLoad, delay, headless } from '../../helpers/timing';
import { clickBroadcastUntilBulkAck, deliverBroadcastViaAppPath } from '../../helpers/talk-demo-ui';
import { dragTalkRow } from '../../helpers/talks-matching-flow';
import {
  MATCH_ANSWER,
  IGNORE_ANSWER,
  ALICE_NAME,
  TOM_NAME,
  bootstrapSuperUser,
  waitForTabActive,
} from '../../helpers/super-user-techsupport-shared';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { ensureChatroomList, openCurrentChatroom } from '../../helpers/chatroom-nav';
import { openTalkEditor } from '../../helpers/open-talk-editor';
import { dismissNotificationOverlays } from '../../helpers/durable-ui';

test.describe('Super user: copy talk broadcast toggle + delete', () => {
  let browserTechSupport: Browser;
  let browserTom: Browser;
  let contextTechSupport: BrowserContext;
  let contextTom: BrowserContext;
  let pageTechSupport: Page;
  let pageTom: Page;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browserTechSupport = await chromium.launch({
      headless,
      slowMo: headless ? 0 : delay(50, 120),
      args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=0,0', '--window-size=640,1200', '--force-device-scale-factor=1'],
    });
    browserTom = await chromium.launch({
      headless,
      slowMo: headless ? 0 : delay(50, 120),
      args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=640,0', '--window-size=640,1200', '--force-device-scale-factor=1'],
    });
  });

  test.afterEach(async () => {
    await contextTechSupport?.close().catch(() => {});
    await contextTom?.close().catch(() => {});
    contextTechSupport = undefined as unknown as BrowserContext;
    contextTom = undefined as unknown as BrowserContext;
    pageTechSupport = undefined as unknown as Page;
    pageTom = undefined as unknown as Page;
  });

  test.afterAll(async () => {
    const manualCleanup = async (page?: Page) => {
      if (!page) return;
      try {
        await page.evaluate(() => {
          const webApp = (window as any).__iinpublic_app;
          if (webApp?.getApp) webApp.getApp().manualCleanup({ settle: false });
        });
      } catch {
        // ignore
      }
    };
    await manualCleanup(pageTechSupport);
    await manualCleanup(pageTom);
    await pageTechSupport?.close().catch(() => {});
    await pageTom?.close().catch(() => {});
    await contextTechSupport?.close().catch(() => {});
    await contextTom?.close().catch(() => {});
    await browserTechSupport?.close().catch(() => {});
    await browserTom?.close().catch(() => {});
    await new Promise((r) => setTimeout(r, 2000));
    await clearGunForStage2Spec();
  });

  test('Answer first, recover from Answered, add to My Talks, toggle broadcast, and delete', async () => {
    test.setTimeout(300_000);

    console.log('\n📍 Add-to-My-Talks test: answer first, recover from Answered, add, toggle broadcast, delete');
    // clearGunForStage2Spec() is already called in beforeAll; no need to repeat here.
    const techSupport = await bootstrapSuperUser(browserTechSupport, 'Alice sender', ALICE_NAME);
    contextTechSupport = techSupport.context;
    pageTechSupport = techSupport.page;
    await openCurrentChatroom(pageTechSupport);
    await afterLoad();

    const tom = await bootstrapSuperUser(browserTom, 'Tom', TOM_NAME);
    contextTom = tom.context;
    pageTom = tom.page;
    // Prove that adding is optional before answering: keep this received talk out of OUT until
    // Tom explicitly retrieves it from the Answered filter afterward.
    await pageTom.evaluate(() => localStorage.setItem('copyTalkAutoSave', 'false'));
    await openCurrentChatroom(pageTom);
    await afterLoad();

    const copyTalkTitle = 'CopyTestTalk';
    await openTalkEditor(pageTechSupport);
    await pageTechSupport.waitForSelector('#talk-editor-form');
    await pageTechSupport.click('input[name="talk-type-radio"][value="flow"]');
    await afterAction();
    await pageTechSupport.fill('#talk-title', copyTalkTitle);
    const q = pageTechSupport.locator('.question-item').first();
    await q.locator('.question-text').fill('Want to connect for CopyTestTalk?');
    await q.locator('.answer-item').nth(0).locator('.answer-text').fill(MATCH_ANSWER);
    await q.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
    await q.locator('.answer-item').nth(1).locator('.answer-text').fill(IGNORE_ANSWER);
    await q.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
    await pageTechSupport.click('#talk-submit-btn');
    await afterSync();

    await clickBroadcastUntilBulkAck(pageTechSupport);

    await afterSync();
    await afterSync();

    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterSync();
    const incomingRow = pageTom
      .locator('.talk-list-item[data-role="incoming"]')
      .filter({ hasText: copyTalkTitle })
      .first();
    await expect(incomingRow).toBeVisible({ timeout: 90000 });
    await expect(incomingRow.locator('.talk-add-to-my-talks-btn')).toHaveCount(0);
    await incomingRow.locator('button.view-talk-btn').click();
    await pageTom.waitForSelector('#talk-response-modal .modal-content', { timeout: 25000 });
    await pageTom.locator(`input.choice-radio[data-answer-text="${MATCH_ANSWER}"][data-mode="manual"]`).first().click();
    await pageTom.waitForSelector('#talk-response-modal', { state: 'detached', timeout: 15000 });
    await afterAction();

    await pageTom.click('.nav-btn[data-view="me"]');
    await afterNav();
    await expect(pageTom.locator('#answers-list').getByText(copyTalkTitle).first()).toBeVisible({ timeout: 15000 });
    await expect(pageTom.locator('.answer-copy-talk-jump')).toHaveCount(0);

    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterNav();
    // Answered is the read-email state: hidden from the default Unanswered inbox, but retained.
    await expect(
      pageTom.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: copyTalkTitle }),
    ).toHaveCount(0);
    // The match toasts sit over the filter bar for a few seconds; a person would wait them out.
    await dismissNotificationOverlays(pageTom);
    await pageTom.locator('[data-testid="talks-filter-toggle"]').click();
    await pageTom.locator('#talks-filter-completion').selectOption('answered');
    await afterNav();
    const answeredRow = pageTom
      .locator('.talk-list-item[data-role="incoming"].talk-incoming-answered')
      .filter({ hasText: copyTalkTitle })
      .first();
    await expect(answeredRow).toBeVisible({ timeout: 15000 });
    // 📋 keeps the Talk in My Talks (a swipe down now likes, like a swipe right).
    await answeredRow.locator('[data-testid="talk-copy-toggle"]').click();
    await pageTom.locator('#talks-filter-completion').selectOption('unanswered');
    await afterNav();
    const copyTalkRow = pageTom
      .locator('.talk-list-item[data-role="copied"]')
      .filter({ hasText: copyTalkTitle })
      .first();
    await expect(copyTalkRow).toBeVisible({ timeout: 15000 });
    await copyTalkRow.locator('.talk-broadcast-toggle-checkbox').uncheck();
    await expect(copyTalkRow.locator('.talk-broadcast-toggle-checkbox')).not.toBeChecked({ timeout: 10000 });

    await ensureChatroomList(pageTom);
    await openCurrentChatroom(pageTom);
    await afterNav();
    const disabledSend = await deliverBroadcastViaAppPath(pageTom, { minReceivers: 0 });
    expect(disabledSend.talksSent).toBe(0);
    await waitForTabActive(pageTom, 'chatrooms');
    const talkEditorModal = pageTom.locator('#talk-editor-modal');
    if (await talkEditorModal.isVisible()) {
      await pageTom.locator('#cancel-talk-btn').click();
      await pageTom.waitForSelector('#talk-editor-modal', { state: 'detached', timeout: 5000 });
    }

    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterNav();
    const copyRowAgain = pageTom
      .locator('.talk-list-item[data-role="copied"]')
      .filter({ hasText: copyTalkTitle })
      .first();
    await copyRowAgain.locator('.talk-broadcast-toggle-checkbox').check();
    await expect(copyRowAgain.locator('.talk-broadcast-toggle-checkbox')).toBeChecked({ timeout: 10000 });
    await afterNav();

    await ensureChatroomList(pageTom);
    await openCurrentChatroom(pageTom);
    await afterAction();
    await clickBroadcastUntilBulkAck(pageTom, { minGunPeers: 0 });
    await afterAction();
    await waitForTabActive(pageTom, 'chatrooms');

    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterNav();
    await dragTalkRow(pageTom, pageTom.locator('.talk-list-item').filter({ hasText: copyTalkTitle }).first(), 'left');
    await afterNav();
    await expect
      .poll(
        async () => pageTom.locator('.talk-list-item').filter({ hasText: copyTalkTitle }).count(),
        { message: 'history row removed without relying on toast', timeout: 10_000 },
      )
      .toBe(0);
    await expect(pageTom.locator('.talk-list-item').filter({ hasText: copyTalkTitle })).toHaveCount(0);

    console.log('✅ Copy-talk test complete: receive saved, disabled filtered from broadcast, enable included, delete removed.');
  });
});
