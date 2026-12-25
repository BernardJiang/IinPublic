import type { Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webBaseURL } from '../../helpers/ports';

const PICTURES = process.env['E2E_PICTURES'];
const picture = async (page: Page, name: string): Promise<void> => {
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}.png` });
};

// UI-21: a tap on my own Talk opens its page: what I wrote, what came back, and Edit in the top bar.
test('my Talk has one page: its questions and answers, the figures, and Edit at the top', async ({ browser }) => {
  await clearGunForStage1Spec();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  try {
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
    await expect(page.locator('.nav-btn[data-view="chatrooms"]')).toBeVisible();
    await page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      app.uiManager.setNotificationsSuppressedForE2e(true);
      const at = new Date().toISOString();
      const talk = {
        id: 'page-walk', title: 'Evening walk', type: 'flow', authorId: app.currentUser.id, status: 'active', language: 'en',
        questions: [{ id: 'q', text: 'Walk along the river?', answers: [{ id: 'a0', text: 'Yes', isMatch: true }, { id: 'a1', text: 'Not today', isIgnore: true }] }],
      };
      (window as any).__iinpublic_collection_edit('myTalks', { set: { [talk.id]: { title: talk.title, type: talk.type, role: 'created', disabled: true, timestamp: at, fullTalk: talk } } });
    });
    await page.locator('.nav-btn[data-view="talks"]').tap();
    const row = page.locator('#talks-list .talk-list-item[data-talk-id="page-walk"]');
    const talkPage = page.getByTestId('talk-results-dialog');
    const editor = page.locator('#talk-editor-form');

    // Nobody answered yet: the page is the Talk as I wrote it.
    await row.locator('.talk-item-title').tap();
    await expect(talkPage.locator('h2')).toHaveText('Evening walk');
    await expect(talkPage.locator('.graph-page-title p')).toContainText('Broadcast Off');
    await expect(talkPage).toContainText('Walk along the river?');
    await expect(talkPage.locator('.survey-answer-bar')).toHaveCount(2);
    await expect(talkPage.getByTestId('talk-page-no-answers')).toBeVisible();
    await expect(talkPage.locator('.stats-cards')).toHaveCount(0);
    await picture(page, 'talk-page-new');

    // Edit opens above the page; leaving it leads back to the page.
    await talkPage.getByTestId('talk-page-edit-btn').tap();
    await expect(editor).toBeVisible();
    await picture(page, 'talk-page-editor');
    await page.locator('#close-talk-editor-btn').tap();
    await expect(editor).toHaveCount(0);
    await expect(talkPage).toBeVisible();

    // A saved edit shows on the page at once.
    await talkPage.getByTestId('talk-page-edit-btn').tap();
    await page.locator('.question-item .question-text').first().fill('Walk around the lake?');
    await page.locator('#talk-submit-btn').tap();
    await expect(editor).toHaveCount(0);
    await expect(talkPage).toContainText('Walk around the lake?');
    await expect(talkPage).not.toContainText('along the river');
    await talkPage.locator('#survey-stats-close-btn').tap();
    await expect(talkPage).toHaveCount(0);

    // Someone answered: the same page now counts, and a count leads to who.
    await page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const talk = (window as any).__iinpublic_collection('myTalks')['page-walk'].fullTalk;
      const question = talk.questions[0];
      app.recordLocalTalkExchange('page-ann', 'Ann', talk.id, talk, 'match', {
        direction: 'sent', respondedAt: new Date().toISOString(), answers: [{ questionId: question.id, answerId: question.answers[0].id, answerText: 'Yes' }],
      });
    });
    await row.locator('.talk-item-title').tap();
    await expect(talkPage.locator('.survey-answer-bar', { hasText: 'Yes' })).toContainText('1');
    await expect(talkPage.locator('.survey-answer-bar', { hasText: 'Not today' })).toContainText('0');
    await picture(page, 'talk-page-answered');
    await talkPage.locator('.survey-answer-bar', { hasText: 'Yes' }).tap();
    await expect(page.locator('#creator-replies-panel .creator-reply-row')).toContainText('Ann');
    await page.locator('#graph-back-btn').tap();
    await expect(talkPage).toBeVisible();
    // The browser's Back key leaves the page, one step.
    await page.goBack();
    await expect(talkPage).toHaveCount(0);
    await expect(row).toBeVisible();
  } finally {
    await context.close().catch(() => undefined);
  }
});
