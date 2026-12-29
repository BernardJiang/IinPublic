/**
 * 🤖 on a person's avatar (owner, 2026-12-28): their chatbot gave the latest answer to a Talk of mine.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { expectMarkOnAvatar } from '../../helpers/avatar-mark';
import { createSimpleFlowTalk } from '../../helpers/broadcast-cancellation-helpers';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser, openIncomingTalkModal, waitForResponseModalClosed, waitForTabActive } from '../../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';

const HOME = { latitude: 37.7694, longitude: -122.48 };
const open = async (page: Page, tab: 'chatrooms' | 'talks' | 'contacts') => {
  await page.click(`.nav-btn[data-view="${tab}"]`);
  await waitForTabActive(page, tab);
};
const nearbyRow = (page: Page, name: string) => page.locator('[data-testid="nearby-person-row"]').filter({ hasText: name });
const contactRow = (page: Page, name: string) => page.locator('.contact-item').filter({ hasText: name });

test.describe('Chatbot mark on the avatar', () => {
  let browserAnn: Browser;
  let browserBen: Browser;

  test.beforeAll(async () => {
    browserAnn = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    browserBen = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await browserAnn?.close().catch(() => {});
    await browserBen?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('Ann sees that Ben answered himself, then that his chatbot did', async () => {
    test.setTimeout(240_000);
    const { page: ann } = await bootstrapUser(browserAnn, 'Ann', 'Ann Asks', undefined, undefined, HOME);
    const { page: ben } = await bootstrapUser(browserBen, 'Ben', 'Ben Bot', undefined, undefined, HOME);
    await expect(nearbyRow(ann, 'Ben Bot')).toHaveCount(1, { timeout: 60_000 });
    await expect(nearbyRow(ben, 'Ann Asks')).toHaveCount(1, { timeout: 60_000 });

    // Ben answers by hand: a match, and no robot anywhere.
    await createSimpleFlowTalk(ann, 'Harbour walk', 'Yes, gladly', 'No, thanks', { questionText: 'A walk along the harbour?' });
    await open(ben, 'talks');
    await openIncomingTalkModal(ben, 'Harbour walk');
    await ben.locator('#talk-response-modal input.choice-radio[data-answer-text="Yes, gladly"]').first().click();
    await waitForResponseModalClosed(ben);
    await open(ann, 'contacts');
    await expect(contactRow(ann, 'Ben Bot')).toHaveCount(1, { timeout: 60_000 });
    await expect(contactRow(ann, 'Ben Bot').locator('.avatar-badge')).toHaveCount(0);
    await open(ann, 'chatrooms');
    await expect(nearbyRow(ann, 'Ben Bot').locator('.avatar-badge')).toHaveCount(0);

    // Ben's own private Talk teaches his chatbot the answer to Ann's next question.
    await createSimpleFlowTalk(ben, 'Ben on jazz', 'Yes, always', 'No, never', { isPublic: false, questionText: 'Jazz on Fridays?' });
    await createSimpleFlowTalk(ann, 'Friday jazz', 'Yes, always', 'No, never', { questionText: 'Jazz on Fridays?' });
    const ownRow = ann.locator('.talk-list-item[data-role="created"]').filter({ hasText: 'Friday jazz' });
    await expect(ownRow.locator('.talk-matched-people')).toContainText('Ben Bot', { timeout: 120_000 });

    // Now the robot sits on Ben's avatar, bottom right, on every list Ann has; the name carries no loose robot.
    await expect(ownRow.locator('.talk-matched-people')).not.toContainText('🤖');
    await open(ann, 'chatrooms');
    await expect(nearbyRow(ann, 'Ben Bot').locator('.avatar-chatbot-badge')).toBeVisible({ timeout: 15_000 });
    await expectMarkOnAvatar(nearbyRow(ann, 'Ben Bot'), '🤖');
    await open(ann, 'contacts');
    await expect(contactRow(ann, 'Ben Bot').locator('.avatar-chatbot-badge')).toBeVisible();
    await expectMarkOnAvatar(contactRow(ann, 'Ben Bot'), '🤖');

    // The replies behind "1 match" on her own Talk: each answer says for itself who gave it.
    const repliesTo = async (title: string) => {
      await open(ann, 'talks');
      await ann.locator('.talk-list-item[data-role="created"]').filter({ hasText: title }).locator('[data-testid="talk-matches-link"]').click();
      const reply = ann.locator('#creator-replies-panel .creator-reply-row').filter({ hasText: 'Ben Bot' });
      await expect(reply).toBeVisible({ timeout: 15_000 });
      return reply;
    };
    await expect((await repliesTo('Harbour walk')).locator('.avatar-badge')).toHaveCount(0);
    const byRobot = await repliesTo('Friday jazz');
    await expectMarkOnAvatar(byRobot, '🤖');

    // Ann's chatbot answered nobody: Ben sees her without a robot.
    await open(ben, 'chatrooms');
    await expect(nearbyRow(ben, 'Ann Asks').locator('.avatar-badge')).toHaveCount(0);
  });
});
