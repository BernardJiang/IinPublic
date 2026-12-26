/**
 * Holding 📤 on a person page: my Talks with Broadcast off, the ones that reach nobody by
 * themselves. The other person gets the one picked, and nothing else.
 */
import { chromium, Browser } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless, afterNav, afterSync } from '../../helpers/timing';
import { setupFastMatchedDm, teardownFastDmPair, FastDmPair } from '../../helpers/fast-dm-setup';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { openTalkEditor } from '../../helpers/open-talk-editor';
import { selectTalkEditorType } from '../../helpers/talk-editor-e2e';
import { submitTalkEditorAndWaitForOut } from '../../helpers/talk-demo-ui';
import { waitForIncomingTalkClusterOnLocalGun } from '../../helpers/talks-matching-flow';

test.describe('Send-My-Talks picker', () => {
  let browserA: Browser;
  let browserB: Browser;
  let pair: FastDmPair | undefined;

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browserA = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=0,0', '--window-size=1000,1100'] });
    browserB = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS, '--window-position=1000,0', '--window-size=800,1100'] });
  });

  test.afterAll(async () => {
    if (pair) await teardownFastDmPair(pair);
    await browserA?.close().catch(() => {});
    await browserB?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('one picked Talk with Broadcast off reaches the person; the other stays with me', async () => {
    pair = await setupFastMatchedDm(browserA, browserB, 'SendA', 'SendB');
    const { pageA, pageB, userIdB, nameB } = pair;
    // Toasts of the setup match would cover the AppBar.
    await pageA.evaluate(() => {
      (window as any).__iinpublic_app?.getApp?.()?.uiManager?.setNotificationsSuppressedForE2e?.(true);
    });
    if (await pageA.locator('#conversation-detail-overlay').isVisible().catch(() => false)) {
      await pageA.click('#back-from-conversation');
      await afterNav();
    }

    const privateTalk = async (title: string): Promise<void> => {
      await pageA.click('.nav-btn[data-view="talks"]');
      await openTalkEditor(pageA);
      await pageA.fill('#talk-title', title);
      await selectTalkEditorType(pageA, 'flow');
      const question = pageA.locator('.question-item').first();
      await question.locator('.question-text').fill(`Coming to ${title}?`);
      await question.locator('.answer-item').nth(0).locator('.answer-text').fill('Yes');
      await question.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
      await question.locator('.answer-item').nth(1).locator('.answer-text').fill('No');
      await question.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
      await pageA.uncheck('#talk-send-to-chatroom');
      await submitTalkEditorAndWaitForOut(pageA, title);
    };
    const [wanted, kept] = [`Garden party ${Date.now()}`, `Book swap ${Date.now()}`];
    await privateTalk(wanted);
    await privateTalk(kept);

    await pageA.evaluate(
      ({ id, name }) => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.openPeerDetailForUser?.(id, name),
      { id: userIdB, name: nameB },
    );
    await expect(pageA.locator('#peer-detail-overlay')).toBeVisible({ timeout: 10_000 });
    await pageA.locator('#peer-send-talks-btn').click({ delay: 700 });
    const picker = pageA.locator('#peer-send-picker-modal');
    await expect(picker).toBeVisible();
    await expect(picker.locator('.send-picker-row')).toHaveCount(2);
    await expect(picker.locator('#confirm-send-picker')).toBeDisabled();
    await picker.locator('.send-picker-row').filter({ hasText: wanted }).click();
    await picker.locator('#confirm-send-picker').click();
    await expect(picker).toHaveCount(0);

    await waitForIncomingTalkClusterOnLocalGun(pageB, wanted, { timeout: 60_000, polling: 500 });
    await afterSync();
    const received = await pageB.evaluate(async () => ((await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? []).map((row: any) => row.title));
    expect(received).not.toContain(kept);

    // What they have is marked, and cannot be picked again.
    await pageA.locator('#peer-send-talks-btn').click({ delay: 700 });
    await expect(picker.locator('.send-picker-row').filter({ hasText: wanted }).locator('input')).toBeDisabled();
  });
});
