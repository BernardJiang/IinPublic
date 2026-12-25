import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webBaseURL } from '../../helpers/ports';
import { clickAppBarAction } from '../../helpers/list-row-actions';
import { openRowDetails } from '../../helpers/talk-row-actions';

// UI-18: no page needs several steps to leave, and ‹ always leads to where I came from.
test('statistics, results, replies, a person and a chat are each left in one step', async ({ browser }) => {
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
      const talk = { id: 'way-flow', title: 'Way back coffee', type: 'flow', authorId: app.currentUser.id, status: 'active', questions: [{ id: 'q', text: 'Coffee tomorrow?', answers: [{ id: 'yes', text: 'Yes', isMatch: true }] }] };
      (window as any).__iinpublic_collection_edit('myTalks', { set: { [talk.id]: { title: talk.title, type: talk.type, role: 'created', timestamp: at, fullTalk: talk } } });
      const answers = [{ questionId: 'q', answerId: 'yes', answerText: 'Yes' }];
      app.recordLocalTalkExchange('way-eve', 'Eve', talk.id, talk, 'match', { direction: 'sent', respondedAt: at, answers });
      app.recordLocalTalkExchange('way-bob', 'Bob', talk.id, talk, 'match', { direction: 'sent', respondedAt: at, answers });
    });
    const active = (view: string) => expect(page.locator(`.nav-btn[data-view="${view}"]`)).toHaveClass(/active/);
    const tab = (view: string) => page.locator(`.nav-btn[data-view="${view}"]`).tap();
    const peer = page.locator('#peer-detail-overlay');
    const chat = page.locator('#conversation-detail-overlay');
    const replies = page.locator('#creator-replies-panel');
    const row = page.locator('#talks-list .talk-list-item[data-talk-id="way-flow"]');
    const viewResponses = async () => {
      const details = await openRowDetails(page, row);
      await details.locator('.talk-view-responses-btn').click();
      await expect(details).toHaveCount(0);
    };
    const phoneBack = () => page.evaluate(() => (window as any).__iinpublic_goBack() as boolean);

    // Statistics → a Talk's results → ‹ → Statistics → ‹ → Talks.
    await tab('talks');
    await expect(row).toBeVisible();
    await clickAppBarAction(page, 'talks-statistics-btn');
    const statistics = page.getByTestId('statistics-dialog');
    await statistics.getByTestId('stats-talk-row').first().tap();
    const results = page.getByTestId('talk-results-dialog');
    await expect(results).toBeVisible();
    await expect(statistics).toHaveCount(0);
    // The page fills the room above the tabs and covers none of them.
    const frame = await results.locator('.modal-content').boundingBox();
    const tabs = await page.locator('.bottom-nav').boundingBox();
    expect([frame!.x, frame!.y, frame!.width]).toEqual([0, 0, 390]);
    expect(frame!.y + frame!.height).toBeLessThanOrEqual(tabs!.y);
    await results.locator('#survey-stats-close-btn').tap();
    await expect(statistics).toBeVisible();
    await expect(results).toHaveCount(0);
    await statistics.locator('#statistics-close-btn').tap();
    await expect(statistics).toHaveCount(0);
    await active('talks');

    // Replies take the place of the list, and are gone with the tab.
    await viewResponses();
    await expect(replies.locator('.creator-reply-row')).toHaveCount(2);
    await expect(row).toBeHidden();
    await tab('me');
    await tab('talks');
    await expect(replies).toBeHidden();
    await expect(row).toBeVisible();

    // Replies → a person → ‹ → replies → the phone's Back key → the list.
    await viewResponses();
    await replies.locator('.creator-reply-row', { hasText: 'Eve' }).tap();
    await expect(peer).toBeVisible();
    await page.locator('#back-from-peer-detail').tap();
    await expect(replies.locator('.creator-reply-row')).toHaveCount(2);
    expect(await phoneBack()).toBe(true);
    await expect(replies).toBeHidden();
    await active('talks');
    // Nothing left to leave: the phone's Back key may leave the app now.
    expect(await phoneBack()).toBe(false);

    // A chat: its name leads to the person, its Talk to the Talk, and one tap on a tab leaves it.
    await page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const at = new Date().toISOString();
      (window as any).__iinpublic_collection_edit('myConversations', { set: { 'way-conv': { id: 'way-conv', conversationId: 'way-conv', otherUserId: 'way-eve', otherUserName: 'Eve', talkId: 'way-flow', talkTitle: 'Way back coffee', createdAt: at, lastMessageTime: at, messages: [] } } });
      app.uiManager.showConversationDetail('way-conv', 'way-flow');
    });
    await expect(chat).toBeVisible();
    // Eve was never online here, so the chat does not say she is (BUG-12).
    await expect(chat.locator('#conversation-status')).toHaveText('Away');
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().uiManager.setConversationOnlineStatus(new Set(['way-eve'])));
    await expect(chat.locator('#conversation-status')).toHaveText('Online');
    await chat.locator('#conversation-thread-scope').tap();
    await expect(chat).toBeHidden();
    await active('talks');
    await expect(page.locator('#talks-focus-chip')).toContainText('Way back coffee');
    await page.locator('#graph-back-btn').tap();
    await expect(chat).toBeVisible();
    await chat.locator('#conversation-user-name').tap();
    await expect(peer).toBeVisible();
    await expect(chat).toBeHidden();
    await page.locator('#back-from-peer-detail').tap();
    await expect(chat).toBeVisible();
    await tab('me');
    await expect(chat).toBeHidden();
    await expect(peer).toBeHidden();
    await active('me');

    // A browser's own Back does what ‹ does.
    await tab('talks');
    await viewResponses();
    await expect(replies).toBeVisible();
    await page.goBack({ waitUntil: 'commit' }).catch(() => undefined);
    await expect(replies).toBeHidden();
    await expect(row).toBeVisible();
  } finally {
    await context.close();
  }
});
