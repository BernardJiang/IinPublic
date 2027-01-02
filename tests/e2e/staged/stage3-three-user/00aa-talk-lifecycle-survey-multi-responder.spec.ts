/**
 * Phase D4 — survey talk: two responders answer; creator sees aggregate stats not matches;
 * Me/Answers tab shows each responder's answered entry (no match/mismatch outcome labels).
 */
import { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { afterAction, afterSync } from '../../helpers/timing';
import {
  clickBroadcastUntilBulkAck,
  createTalksFromCompanyPage,
  completeTalkInAppByAnswerIds,
  waitForDistinctGunPeersExcludingSelf, findIncomingTalkIdByTitle } from '../../helpers/talk-demo-ui';
import {
  bootstrapUser,
  finalCleanupPages,
  resetTalksMatchingSession,
  waitForTabActive,
  waitForIncomingTalkClusterOnLocalGun,
} from '../../helpers/talks-matching-flow';
import {
  launchThreeBrowsers,
  shutdownThreeBrowsers,
  type ThreeBrowsers,
} from '../../helpers/talks-matching-browsers';
import { makeSurveyTalk } from '../../talks-matching/lib/four-types-talks';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { clickAppBarAction } from '../../helpers/list-row-actions';
import { toggleBlockOnPersonPage } from '../../helpers/peer-more';
import { getCurrentUserId } from '../../helpers/reputation-e2e-helpers';

const RUN_ID = 900401;
const SURVEY_TITLE = `E2E FourTypes Survey ${RUN_ID}`;

/** Build a simple survey payload from the shared factory (no authorId needed here). */
function buildSurveyPayload(): Record<string, unknown> {
  const talk = makeSurveyTalk(RUN_ID);
  return talk as unknown as Record<string, unknown>;
}

test.describe('Talk lifecycle — survey multi-responder matrix (D4)', () => {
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

  test('survey with two responders records aggregate stats and shows answered entry in Me for each', async () => {
    test.setTimeout(420_000);

    // --- Bootstrap all three users ---
    const tom = await bootstrapUser(browserTom, 'Tom', 'Tom Survey Matrix');
    contextTom = tom.context;
    pageTom = tom.page;
    await openCurrentChatroom(pageTom);
    await afterSync();

    const jerry = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Survey Matrix');
    contextJerry = jerry.context;
    pageJerry = jerry.page;
    await openCurrentChatroom(pageJerry);
    await afterSync();

    const bob = await bootstrapUser(browserBob, 'Bob', 'Bob Survey Matrix');
    contextBob = bob.context;
    pageBob = bob.page;
    await openCurrentChatroom(pageBob);
    await afterSync();

    // --- Tom creates and broadcasts the survey talk ---
    const [created] = await createTalksFromCompanyPage(pageTom, [buildSurveyPayload()]);
    await pageTom.click('.nav-btn[data-view="chatrooms"]');
    await afterSync();
    await waitForDistinctGunPeersExcludingSelf(pageTom, 2, 120_000);
    await clickBroadcastUntilBulkAck(pageTom);
    // An answer goes to a Talk that arrived (OPEN-106: over a graph link), by the id it arrived
    // under: a Talk created with its own id (`demo-…`) travels under its graph id.
    const arrivedAt = async (responder: Page) => {
      await waitForIncomingTalkClusterOnLocalGun(responder, created.title, { timeout: 90_000, polling: 500 });
      const talkId = await findIncomingTalkIdByTitle(responder, created.title);
      const talkData = await responder.evaluate(async (id: string) =>
        (window as any).__iinpublic_app?.getApp?.()?.talkService?.getTalkWithRetry?.(id, { attempts: 30, gapMs: 250 }), talkId);
      return { talkId, talkData };
    };
    const forJerry = await arrivedAt(pageJerry!);
    const forBob = await arrivedAt(pageBob!);

    // --- Jerry answers with rating '1' (a_sv_1), Bob answers with rating '2' (a_sv_2) ---
    // Survey talks use 'mismatch' as the outcome label since there is no match concept for surveys.
    await completeTalkInAppByAnswerIds(
      pageJerry!,
      forJerry.talkId,
      forJerry.talkData,
      ['a_sv_1'],
      'mismatch',
    );
    await completeTalkInAppByAnswerIds(
      pageBob!,
      forBob.talkId,
      forBob.talkData,
      ['a_sv_2'],
      'mismatch',
    );

    // --- Creator ledger records both peer-signed responses locally ---
    await expect
      .poll(
        () => pageTom!.evaluate(async (talkId) => {
          const doc = await (window as any).__iinpublic_app?.getApp?.()?.getExchangesForE2e?.([talkId]);
          return Object.keys(doc?.outcomes?.[talkId] || {}).length;
        }, created.talkId),
        { timeout: 30_000, message: 'Expected both survey responses in the creator local ledger' },
      )
      .toBeGreaterThanOrEqual(2);

    // The creator's graph records local observation time separately from each peer's clock.
    await expect.poll(
      () => pageTom!.evaluate(async (talkId) => {
        const doc = await (window as any).__iinpublic_app?.getApp?.()?.getExchangesForE2e?.([talkId]);
        return Object.values(doc?.outcomes?.[talkId] || {}).filter((record: any) =>
          typeof record?.receivedAt === 'string' && Number.isFinite(Date.parse(record.receivedAt))).length;
      }, created.talkId),
      { timeout: 30_000, message: 'Expected both locally observed receipt timestamps' },
    ).toBeGreaterThanOrEqual(2);

    await pageTom!.click('.nav-btn[data-view="talks"]');
    await waitForTabActive(pageTom!, 'talks');
    const activity = pageTom!.locator(`.talk-list-item[data-talk-id="${created.talkId}"] .talk-item-observed-activity`);
    await expect(activity).toContainText('Known responders: 2', { timeout: 30_000 });
    await expect(activity).toContainText('Latest received answer:');

    // --- Creator (Tom) does NOT get a match notification for survey talks ---
    // Confirm status bar shows 0 matches (surveys never produce matches).
    await expect(pageTom!.locator('#status-bar-text')).toHaveAttribute('data-match-count', '0');

    // --- Jerry's Me/Answers tab shows survey as answered ---
    // docs/TODO.md §LL.2 follow-up: the row's visible content is the question prompt
    // ("Rate our service", makeSurveyTalk), not the talk title.
    await pageJerry.click('.nav-btn[data-view="me"]');
    await waitForTabActive(pageJerry, 'me');
    await afterSync();
    await expect(
      pageJerry.locator('#answers-content .answer-talk-item').filter({ hasText: 'Rate our service' }).first(),
    ).toBeVisible({ timeout: 30_000 });
    // The row names no Talk type; its link leads to the Talk the question came from.
    await expect(pageJerry.locator('#answers-content .answer-talk-item').filter({ hasText: 'Rate our service' }).first().getByTestId('answer-talk'))
      .toHaveText(`💬 ${created.title}`);

    // --- Bob's Me/Answers tab shows survey as answered ---
    await pageBob.click('.nav-btn[data-view="me"]');
    await waitForTabActive(pageBob, 'me');
    await afterSync();
    await expect(
      pageBob.locator('#answers-content .answer-talk-item').filter({ hasText: 'Rate our service' }).first(),
    ).toBeVisible({ timeout: 30_000 });

    const resultsLink = pageTom.locator(`.talk-list-item[data-talk-id="${created.talkId}"]`).getByTestId('talk-results-link');
    await resultsLink.click();
    const offered = pageTom.getByTestId('talk-results-offer-coverage');
    await expect(offered).toContainText('2 of 2 recorded offers acknowledged', { timeout: 20_000 });
    await expect(offered).toContainText('2 replied (100%)');
    await pageTom.locator('#survey-stats-close-btn').click();

    const bobId = await getCurrentUserId(pageBob);
    await pageTom.locator('.nav-btn[data-view="contacts"]').click();
    await pageTom.locator(`.contact-item[data-contact-user-id="${bobId}"]`).first().click();
    await toggleBlockOnPersonPage(pageTom, 'block');
    await pageTom.locator('.nav-btn[data-view="talks"]').click();
    await clickAppBarAction(pageTom, 'talks-statistics-btn');
    const stats = pageTom.getByTestId('stats-dashboard');
    const surveyRow = stats.getByTestId('stats-talk-row').filter({ hasText: created.title });
    await expect(surveyRow.locator('td').nth(1)).toHaveText('1');
    await surveyRow.click();
    await expect(offered).toContainText('1 of 1 recorded offers acknowledged');
    await expect(offered).toContainText('1 replied (100%)');
    await pageTom.locator('#survey-stats-close-btn').click();

    await expect(surveyRow.locator('td').nth(1)).toHaveText('1');
    // Retraction leaves the historical exchange details stored. The live dashboard must drop them.
    await pageTom.evaluate(async (talkId) => {
      const app = (window as any).__iinpublic_app.getApp();
      await app.coreRequest({ name: 'graph.retract', talkId });
      app.scheduleStatsViewsRefresh();
    }, created.talkId);
    await expect(surveyRow).toHaveCount(0);

    await afterAction();
  });
});
