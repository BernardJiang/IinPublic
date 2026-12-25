import { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync } from '../../helpers/timing';
import {
  bootstrapUser,
  resetTalksMatchingSession,
  finalCleanupPages,
  longPressTalkRow,
  waitForTabActive,
} from '../../helpers/talks-matching-flow';
import {
  launchThreeBrowsers,
  shutdownThreeBrowsers,
  type ThreeBrowsers,
} from '../../helpers/talks-matching-browsers';
import { answerSurveyByAnswerIds, emitCreateTalkFromCompanyPage, waitForOutgoingTalkRow } from '../../helpers/talk-demo-ui';
import { makeRestaurantSurvey } from '../../talks-matching/lib/survey-restaurants';
import { gunBaseURL } from '../../helpers/ports';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { clickAppBarAction } from '../../helpers/list-row-actions';

test.describe('Survey analytics dashboard', () => {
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

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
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

  test('creator sees dashboard sections, can export CSVs, and can create a follow-up survey', async () => {
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom');
    contextTom = tom.context;
    pageTom = tom.page;
    await openCurrentChatroom(pageTom);
    await waitForTabActive(pageTom, 'chatrooms');
    await afterSync();

    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry');
    contextJerry = jerry.context;
    pageJerry = jerry.page;
    await openCurrentChatroom(pageJerry);
    await waitForTabActive(pageJerry, 'chatrooms');
    await afterSync();

    const bob = await bootstrapUser(browserBob, 'Bob', 'Bob');
    contextBob = bob.context;
    pageBob = bob.page;
    await openCurrentChatroom(pageBob);
    await waitForTabActive(pageBob, 'chatrooms');
    await afterSync();

    const runId = Date.now();
    const { id: _ignoredId, ...survey } = makeRestaurantSurvey();
    const title = `E2E Survey Dashboard ${runId}`;
    await emitCreateTalkFromCompanyPage(pageTom, { ...survey, title }, { minGunPeersExcludingSelf: 2 });
    const talkId = await waitForOutgoingTalkRow(pageTom, title);

    await answerSurveyByAnswerIds(pageJerry, title, ['bg_mc', 'fr_md', 'pz_ph'], talkId);
    await afterSync();
    await answerSurveyByAnswerIds(pageBob, title, ['bg_kfc', 'fr_kfc', 'pz_dom'], talkId);
    await afterSync();

    // Since P0 Step 7 stats are local-only. Wait until Tom's localTalkExchanges
    // has received both responders' answers (direction='sent', authored by Tom).
    await expect
      .poll(
        async () => {
          return pageTom.evaluate((tid) => {
            try {
              const raw = JSON.stringify(((window as any).__iinpublic_exchanges?.() ?? {}));
              if (!raw) return 0;
              const store = JSON.parse(raw) as Record<string, unknown>;
              return Object.values(store).filter(
                (e: any) => e?.talkId === tid && e?.direction !== 'received',
              ).length;
            } catch {
              return 0;
            }
          }, talkId);
        },
        { timeout: 60_000, message: 'Expected localTalkExchanges to include both responder answers' },
      )
      .toBeGreaterThanOrEqual(2);

    await pageTom.click('.nav-btn[data-view="talks"]');
    await waitForTabActive(pageTom, 'talks');
    const talkRow = pageTom.locator('.talk-list-item[data-role="created"]').filter({ hasText: title }).first();
    await expect(talkRow).toBeVisible({ timeout: 20_000 });

    // One tap on the row's 📊 stats line opens its results (not the editor).
    await talkRow.locator('[data-testid="talk-results-link"]').click();
    await expect(pageTom.locator('#survey-stats-body')).toContainText('Answers', { timeout: 20_000 });
    await expect(pageTom.locator('#talk-editor-form')).toHaveCount(0);
    await pageTom.click('#survey-stats-close-btn');

    // Talks ⋯ → 📊 Statistics: the Talk by its title, the responders by name; its row opens it.
    await clickAppBarAction(pageTom, 'talks-statistics-btn');
    const stats = pageTom.locator('[data-testid="stats-dashboard"]');
    await expect(stats).toContainText('Answers received', { timeout: 20_000 });
    await expect(stats.locator('[data-testid="stats-talk-row"]').filter({ hasText: title })).toBeVisible();
    await expect(stats).toContainText('Who answered my Talks');
    await expect(stats).not.toContainText(talkId);
    await stats.locator('[data-testid="stats-talk-row"]').filter({ hasText: title }).click();
    await expect(pageTom.locator('[data-testid="statistics-dialog"]')).toHaveCount(0);
    await expect(pageTom.locator('#survey-stats-body')).toContainText('Answers', { timeout: 20_000 });
    // ‹ leads back to where the results were opened from: the statistics, then Talks (UI-18).
    await pageTom.click('#survey-stats-close-btn');
    await expect(stats).toBeVisible();
    await pageTom.click('#statistics-close-btn');
    await expect(stats).toHaveCount(0);

    await longPressTalkRow(pageTom, talkRow);
    const detailsPopup = pageTom.locator('#item-details-popup');
    await expect(detailsPopup).toBeVisible({ timeout: 10_000 });
    await detailsPopup.locator('[data-testid="survey-stats-button"]').click();

    await expect(pageTom.locator('.modal-title', { hasText: title })).toBeVisible({
      timeout: 20_000,
    });
    await expect(pageTom.locator('#survey-stats-body')).toContainText('Answers');
    await expect(pageTom.locator('#survey-stats-body')).toContainText('Answers by day');
    await expect(pageTom.locator('#survey-stats-body')).toContainText('Answers by place');
    await expect(pageTom.locator('#survey-anon-toggle')).toBeChecked();
    await expect(pageTom.locator('#survey-stats-body')).toContainText('Hide counts below 3');

    await pageTom.locator('#survey-anon-toggle').uncheck();
    await expect(pageTom.locator('#survey-stats-body')).toContainText('McDonald');

    const summaryDownload = pageTom.waitForEvent('download');
    await pageTom.click('#survey-export-summary-btn');
    await expect(await summaryDownload).toBeTruthy();
    const dayDownload = pageTom.waitForEvent('download');
    await pageTom.click('#survey-export-day-btn');
    await expect(await dayDownload).toBeTruthy();
    const regionDownload = pageTom.waitForEvent('download');
    await pageTom.click('#survey-export-region-btn');
    await expect(await regionDownload).toBeTruthy();

    await pageTom.click('#survey-stats-followup-btn');
    await expect(pageTom.locator('#talk-editor-form')).toBeVisible({ timeout: 15_000 });
    await expect(pageTom.locator('#talk-title')).toHaveValue(new RegExp(`^Follow-up: ${title}`));
    await expect(pageTom.locator('#talk-type')).toHaveValue('survey');

    await pageTom.click('#close-talk-editor-btn');
    await expect(detailsPopup).toHaveCount(0);
    await pageTom.click('.nav-btn[data-view="settings"]');
    await waitForTabActive(pageTom, 'settings');
    await openSettingsSection(pageTom, SETTINGS_SECTION.languages);
    await pageTom.locator('#settings-ui-language').selectOption('zh');
    await expect(pageTom.locator('.nav-btn[data-view="talks"] .nav-label')).toHaveText('话题');
    await pageTom.click('.nav-btn[data-view="talks"]');
    await waitForTabActive(pageTom, 'talks');
    const localizedTalkRow = pageTom.locator('.talk-list-item[data-role="created"]').filter({ hasText: title }).first();
    await longPressTalkRow(pageTom, localizedTalkRow);
    await pageTom.locator('#item-details-popup [data-testid="survey-stats-button"]').click();

    // The Talk's page (UI-21): its title, and what it is in the reader's language.
    await expect(pageTom.locator('.graph-page .modal-title')).toHaveText(title, { timeout: 20_000 });
    await expect(pageTom.locator('.graph-page-title p')).toContainText('问卷 · 广播开启');
    await expect(pageTom.locator('#survey-stats-body')).toContainText('最近回答');
    await expect(pageTom.locator('#survey-stats-body')).toContainText('每日回答');
    await expect(pageTom.locator('#survey-stats-body')).toContainText('各地点的回答');
    await expect(pageTom.locator('#survey-stats-body')).toContainText('隐藏少于 3 的数字');
    await expect(pageTom.locator('#survey-export-summary-btn')).toHaveText('回答');

    const localizedDownload = pageTom.waitForEvent('download');
    await pageTom.click('#survey-export-summary-btn');
    await expect(await localizedDownload).toBeTruthy();
    await expect(pageTom.locator('.notification').filter({ hasText: '已导出 survey-summary-' })).toBeVisible();

    await pageTom.click('#survey-stats-followup-btn');
    await expect(pageTom.locator('#talk-editor-form')).toBeVisible({ timeout: 15_000 });
    await expect(pageTom.locator('#talk-title')).toHaveValue(new RegExp(`^后续问卷：${title}`));
    await expect(pageTom.locator('#talk-type')).toHaveValue('survey');
  });
});
