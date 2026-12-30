/**
 * 🤖 on a person's avatar (owner, 2026-12-28/29): in the list of people behind the numbers of a Talk, when that
 * person's chatbot answered that Talk. Everywhere else the person carries no robot.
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
    const ownRow = (title: string) => ann.locator('.talk-list-item[data-role="created"]').filter({ hasText: title });
    await open(ann, 'talks');
    await expect(ownRow('Harbour walk').locator('.talk-matched-people')).toContainText('Ben Bot', { timeout: 60_000 });

    // Ben's own private Talk teaches his chatbot the answer to Ann's next question.
    await createSimpleFlowTalk(ben, 'Ben on jazz', 'Yes, always', 'No, never', { isPublic: false, questionText: 'Jazz on Fridays?' });
    await createSimpleFlowTalk(ann, 'Friday jazz', 'Yes, always', 'No, never', { questionText: 'Jazz on Fridays?' });
    await expect(ownRow('Friday jazz').locator('.talk-matched-people')).toContainText('Ben Bot', { timeout: 120_000 });
    await expect(ownRow('Friday jazz').locator('.talk-matched-people')).not.toContainText('🤖');

    // "👥 1" on a Talk leads to the people who answered it: the robot is on Ben's avatar for the Talk his chatbot
    // answered, and not for the one he answered himself.
    const peopleOf = async (title: string) => {
      await open(ann, 'talks');
      await ownRow(title).locator('[data-testid="answer-people"]').click();
      await waitForTabActive(ann, 'contacts');
      await expect(ann.locator('#contacts-focus-chip')).toContainText(title);
      await expect(contactRow(ann, 'Ben Bot')).toBeVisible({ timeout: 15_000 });
      return contactRow(ann, 'Ben Bot');
    };
    await expectMarkOnAvatar(await peopleOf('Friday jazz'), '🤖');
    await expect((await peopleOf('Harbour walk')).locator('.avatar-badge')).toHaveCount(0);

    // "1 match" leads to the answers: the same there.
    const repliesTo = async (title: string) => {
      await open(ann, 'talks');
      await ownRow(title).locator('[data-testid="talk-matches-link"]').click();
      const reply = ann.locator('#creator-replies-panel .creator-reply-row').filter({ hasText: 'Ben Bot' });
      await expect(reply).toBeVisible({ timeout: 15_000 });
      return reply;
    };
    await expect((await repliesTo('Harbour walk')).locator('.avatar-badge')).toHaveCount(0);
    await expectMarkOnAvatar(await repliesTo('Friday jazz'), '🤖');

    // The robot belongs to that answer, not to Ben: Nearby and the plain contact list show him without it.
    await open(ann, 'chatrooms');
    await expect(nearbyRow(ann, 'Ben Bot').locator('.avatar-badge')).toHaveCount(0);
    await open(ann, 'contacts');
    await expect(ann.locator('#contacts-focus-chip')).toBeHidden(); // the tab itself opens the whole list again
    await expect(contactRow(ann, 'Ben Bot')).toBeVisible();
    await expect(contactRow(ann, 'Ben Bot').locator('.avatar-badge')).toHaveCount(0);
  });
});
