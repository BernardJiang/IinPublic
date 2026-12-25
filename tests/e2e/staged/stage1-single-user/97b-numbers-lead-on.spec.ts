import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webBaseURL } from '../../helpers/ports';
import { clickAppBarAction } from '../../helpers/list-row-actions';
import { openRowDetails } from '../../helpers/talk-row-actions';

const PICTURES = process.env['E2E_PICTURES'];
const picture = async (page: Page, name: string): Promise<void> => {
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}.png` });
};

// UI-19: every number is a link to what it counts, and ‹ leads back to the number.
test('every number leads to the answers, people or Talks it counts; a survey names nobody', async ({ browser }) => {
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
      const talk = (id: string, type: string, title: string, answers: string[]) => ({
        id, title, type, authorId: app.currentUser.id, status: 'active',
        questions: [{ id: 'q', text: title, answers: answers.map((text, index) => ({ id: `a${index}`, text, isMatch: index === 0 })) }],
      });
      const talks = {
        coffee: talk('num-coffee', 'flow', 'Coffee tomorrow?', ['Yes', 'No']),
        walk: talk('num-walk', 'flow', 'Evening walk?', ['Yes', 'No']),
        poll: talk('num-poll', 'survey', 'Best lunch?', ['Noodles', 'Soup']),
        tag: talk('num-tag', 'tag', 'Chess club', ['Checked']),
      };
      (window as any).__iinpublic_collection_edit('myTalks', { set: Object.fromEntries(Object.values(talks).map((entry) => [entry.id, { title: entry.title, type: entry.type, role: 'created', timestamp: at, fullTalk: entry }])) });
      const answer = (peer: string, name: string, entry: any, index: number, outcome: string) => app.recordLocalTalkExchange(peer, name, entry.id, entry, outcome, {
        direction: 'sent', respondedAt: at, answers: [{ questionId: 'q', answerId: `a${index}`, answerText: entry.questions[0].answers[index].text }],
      });
      answer('num-ann', 'Ann', talks.coffee, 0, 'match');
      answer('num-bob', 'Bob', talks.coffee, 0, 'match');
      answer('num-cat', 'Cat', talks.coffee, 1, 'mismatch');
      answer('num-ann', 'Ann', talks.walk, 0, 'match');
      answer('num-ann', 'Ann', talks.poll, 0, 'ignore');
      answer('num-dan', 'Dan', talks.poll, 1, 'ignore');
      answer('num-ann', 'Ann', talks.tag, 0, 'match');
    });
    const active = (view: string) => expect(page.locator(`.nav-btn[data-view="${view}"]`)).toHaveClass(/active/);
    const tab = (view: string) => page.locator(`.nav-btn[data-view="${view}"]`).tap();
    const back = () => page.locator('#graph-back-btn').tap();
    const talkRow = (id: string): Locator => page.locator(`#talks-list .talk-list-item[data-talk-id="${id}"]`);
    const replies = page.locator('#creator-replies-panel .creator-reply-row');
    const results = page.getByTestId('talk-results-dialog');

    // Talks: "2 matches" on the row → who matched → ‹ → the list.
    await tab('talks');
    await expect(talkRow('num-coffee').getByTestId('talk-matches-link')).toHaveText('2 matches');
    await picture(page, 'talks');
    await talkRow('num-coffee').getByTestId('talk-matches-link').tap();
    await expect(replies).toHaveCount(2);
    await picture(page, 'matches');
    await back();
    await expect(talkRow('num-coffee')).toBeVisible();

    // 👥 3: the people, each with what they answered to that question (UI-20) → ‹.
    await talkRow('num-coffee').getByTestId('answer-people').tap();
    await active('contacts');
    const said = (peer: string) => page.locator(`.contact-item[data-contact-user-id="${peer}"]`).getByTestId('contact-answer');
    await expect(said('num-ann')).toHaveText('Yes');
    await expect(said('num-cat')).toHaveText('No');
    await picture(page, 'people');
    await back();
    await active('talks');

    // Results: one answer's count → who said so and only they → a person → ‹ ‹ → the same results.
    await talkRow('num-coffee').getByTestId('talk-results-link').tap();
    await picture(page, 'results');
    await results.locator('.survey-answer-bar', { hasText: 'No' }).tap();
    await expect(replies).toHaveCount(1);
    await expect(replies).toContainText('Cat');
    await expect(replies).toContainText('No');
    await replies.tap();
    await expect(page.locator('#peer-detail-overlay')).toContainText('Cat');
    await page.locator('#back-from-peer-detail').tap();
    await expect(replies).toHaveCount(1);
    await back();
    await expect(results).toBeVisible();
    await results.locator('#survey-stats-close-btn').tap();

    // A survey: totals, no names, nowhere to a person.
    await expect(talkRow('num-poll')).toBeVisible();
    await expect(talkRow('num-poll').getByTestId('answer-people')).toHaveCount(0);
    await talkRow('num-poll').getByTestId('talk-results-link').tap();
    await expect(results.locator('[data-graph-open]')).toHaveCount(0);
    await expect(results).not.toContainText('Dan');
    await picture(page, 'survey');
    await results.locator('#survey-stats-close-btn').tap();

    // Statistics: a person by name → their page → ‹ → Statistics; the total names no survey answers.
    await clickAppBarAction(page, 'talks-statistics-btn');
    const statistics = page.getByTestId('statistics-dialog');
    await expect(statistics.getByTestId('stats-person-row')).toHaveCount(3);
    await expect(statistics).not.toContainText('Dan');
    await statistics.getByTestId('stats-person-row').filter({ hasText: 'Bob' }).tap();
    await expect(page.locator('#peer-detail-overlay')).toContainText('Bob');
    await page.locator('#back-from-peer-detail').tap();
    await expect(statistics).toBeVisible();
    await statistics.locator('.stats-card', { hasText: 'Answers received' }).tap();
    await expect(replies).toHaveCount(5);
    await expect(page.getByTestId('creator-reply-survey')).toContainText('2 answers');
    await expect(page.locator('#creator-replies-panel')).not.toContainText('Dan');
    await picture(page, 'answers');
    await back();
    await expect(statistics).toBeVisible();
    await statistics.locator('#statistics-close-btn').tap();

    // A tag's likes → the people who like it.
    const tag = page.locator('#talks-list .talk-tag-chip[data-talk-id="num-tag"]');
    const details = await openRowDetails(page, tag);
    await details.getByTestId('tag-likes-link').tap();
    await active('contacts');
    await expect(page.locator('.contact-item[data-contact-user-id]:visible')).toHaveCount(1);
    await back();
    await active('talks');

    // Contacts: "3 matches" → those Talks → ‹; the person page's cards do the same.
    await tab('contacts');
    const ann = page.locator('.contact-item[data-contact-user-id="num-ann"]');
    await expect(ann.getByTestId('person-matches-link')).toHaveText('3 matches');
    await picture(page, 'contacts');
    await ann.getByTestId('person-matches-link').tap();
    await active('talks');
    await expect(page.locator('#talks-focus-chip')).toContainText('Ann · 3 matches');
    await expect(talkRow('num-coffee')).toBeVisible();
    await expect(talkRow('num-walk')).toBeVisible();
    await expect(talkRow('num-poll')).toHaveCount(0);
    await back();
    await active('contacts');
    await ann.locator('.contact-item-avatar').tap();
    const peer = page.locator('#peer-detail-overlay');
    await expect(peer).toContainText('Ann');
    if (!(await peer.locator('#peer-more').evaluate((element) => (element as HTMLDetailsElement).open))) await peer.locator('#peer-more > summary').tap();
    await picture(page, 'person');
    await peer.locator('.peer-stat-card', { hasText: 'Sent' }).locator('.peer-stat-value').tap();
    await active('talks');
    await expect(talkRow('num-poll')).toBeVisible();
    await back();
    await expect(peer).toBeVisible();
  } finally {
    await context.close();
  }
});
