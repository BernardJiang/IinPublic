import { chromium, Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { afterSync, afterLoad, delay, headless } from '../../helpers/timing';
import { clickBroadcastUntilBulkAck } from '../../helpers/talk-demo-ui';
import { openCollapsedFilters } from '../../helpers/filter-bar';
import {
  ALICE_NAME,
  TOM_NAME,
  bootstrapSuperUser,
} from '../../helpers/super-user-techsupport-shared';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { openCurrentChatroom } from '../../helpers/chatroom-nav';
import { openTalkEditor } from '../../helpers/open-talk-editor';

/**
 * owner, 2026-08-02: "outside of all answers to a question provided by asker, the receiver
 * always has an option to ignore the question. for any multiple question talk, if receiver
 * chooses to ignore any question, then he ignore the whole talk, the sender will never get
 * answer." — since UI-16 (2026-12-23) the answer window has no "Ignore" button: its ✕ closes it and
 * the ✕ on the Talk's row passes the Talk. Verifies that passing (distinct from any answer the
 * talk's author provided) withholds the response from the sender entirely,
 * for both flow (single early question) and survey (early question, would otherwise advance).
 *
 * Contrast case ("if receiver chooses any valid answer... designed by sender to terminate
 * early... the sender should still receive the answer") is already covered by
 * 11-mismatch-no-match.spec.ts (clicks a real author-provided "No thanks." answer, confirms the
 * sender DOES receive it) — re-run as part of this change's verification, not duplicated here.
 */
test.describe('Passing a Talk (✕ on its row) withholds the response from the sender', () => {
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

  test('flow and survey: dedicated Ignore ends the response and the sender receives nothing', async () => {
    test.setTimeout(300_000);

    const techSupport = await bootstrapSuperUser(browserTechSupport, 'Alice sender', ALICE_NAME);
    contextTechSupport = techSupport.context;
    pageTechSupport = techSupport.page;
    await openCurrentChatroom(pageTechSupport);
    await afterLoad();

    const tom = await bootstrapSuperUser(browserTom, 'Tom', TOM_NAME);
    contextTom = tom.context;
    pageTom = tom.page;
    await openCurrentChatroom(pageTom);
    await afterLoad();

    // ── Part 1: flow — dedicated Ignore on the only question ──────────────────────────
    const flowTitle = `DedicatedIgnoreFlow ${Date.now()}`;
    await openTalkEditor(pageTechSupport);
    await pageTechSupport.waitForSelector('#talk-editor-form');
    await pageTechSupport.fill('#talk-title', flowTitle);
    await pageTechSupport.selectOption('#talk-type', 'flow');
    const flowQ = pageTechSupport.locator('.question-item').first();
    await flowQ.locator('.question-text').fill('Ready?');
    await flowQ.locator('.answer-item').nth(0).locator('.answer-text').fill('Yes');
    await flowQ.locator('.answer-item').nth(0).locator('.answer-next').selectOption('noticed');
    await flowQ.locator('.answer-item').nth(1).locator('.answer-text').fill('No thanks');
    await flowQ.locator('.answer-item').nth(1).locator('.answer-next').selectOption('ignore');
    await pageTechSupport.click('#talk-submit-btn');
    await afterSync();
    await clickBroadcastUntilBulkAck(pageTechSupport);
    await afterSync();
    await afterSync();

    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterSync();
    const flowIncoming = pageTom.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: flowTitle }).first();
    await expect(flowIncoming).toBeVisible({ timeout: 90000 });
    await flowIncoming.locator('button.view-talk-btn').click();
    await pageTom.waitForSelector('#talk-response-modal .modal-content', { timeout: 25000 });
    // The window's ✕ only closes it (UI-16): the Talk stays, unanswered.
    await pageTom.locator('#talk-response-modal [data-testid="close-response-btn"]').click();
    await expect(pageTom.locator('#talk-response-modal')).toHaveCount(0);
    await expect(flowIncoming).toBeVisible();
    // Passing it is the ✕ on its row — distinct from the talk's own answers.
    await flowIncoming.locator('[data-testid="talk-row-pass"]').click();
    await expect(flowIncoming).toHaveCount(0, { timeout: 15000 });

    // Tom's local content ledger still records the choice, but Ignore is not a normal answer:
    // it appears only in the dedicated Ignored list and never in ordinary Talks/Me history.
    // (This is `myTalks` bookkeeping, a different store from
    // `localTalkExchanges` — the latter is written inside submitTalkResponsePairDirect, which
    // withholding deliberately never reaches, so a withheld exchange correctly leaves no
    // `localTalkExchanges` trace on either side either.)
    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterSync();
    await openCollapsedFilters(pageTom, 'talks-filter-toggle');
    await pageTom.locator('#talks-filter-completion').selectOption('ignored');
    await afterSync();
    await expect(
      pageTom.locator('.talk-list-item[data-role="ignored"]').filter({ hasText: flowTitle }),
    ).toBeVisible();
    // Reset back to the default completion filter — Part 2's survey talk arrives unanswered
    // and would otherwise stay hidden behind the "Answered" filter left set above.
    await pageTom.locator('#talks-filter-completion').selectOption('all');
    await afterSync();

    // Alice (the sender) must receive nothing at all — no local record of any kind,
    // held for a few seconds to make sure a delayed mesh delivery isn't just slow to land.
    await pageTechSupport.waitForTimeout(4000);
    const techSupportFlowReceived = await pageTechSupport.evaluate((title) => {
      const raw = Object.values(((window as any).__iinpublic_exchanges?.() ?? {})) as any[];
      return raw.some((r: any) => r.title === title && r.direction !== 'received');
    }, flowTitle);
    expect(techSupportFlowReceived).toBe(false);
    const techSupportFlowLedger = await pageTechSupport.evaluate(async () => {
      const app = (window as any).__iinpublic_app.getApp();
      const doc = await app.getExchangesForE2e() as any;
      return { outcomes: Object.values(doc.outcomes).reduce((n: number, o: any) => n + Object.keys(o).length, 0), peers: Object.keys(doc.peers).length };
    });
    console.log('TechSupport ledger after flow dedicated-ignore:', techSupportFlowLedger);

    // ── Part 2: survey — dedicated Ignore on the first of three questions ─────────────
    const surveyTitle = `DedicatedIgnoreSurvey ${Date.now()}`;
    await openTalkEditor(pageTechSupport);
    await pageTechSupport.waitForSelector('#talk-editor-form');
    await pageTechSupport.fill('#talk-title', surveyTitle);
    await pageTechSupport.selectOption('#talk-type', 'survey');
    await pageTechSupport.click('#add-question-btn');
    await pageTechSupport.click('#add-question-btn');
    // Every question is validator-required to have an Ignore option — answer 0 is that
    // author-designed option; answer 1 is the real, non-ignore choice Tom will pick.
    const sq0 = pageTechSupport.locator('.question-item').nth(0);
    await sq0.locator('.question-text').fill('S1');
    await sq0.locator('.answer-item').nth(0).locator('.answer-text').fill('S1 Author-Ignore');
    await sq0.locator('.answer-item').nth(0).locator('.answer-next').selectOption('ignore');
    await sq0.locator('.answer-item').nth(1).locator('.answer-text').fill('S1 B');
    await sq0.locator('.answer-item').nth(1).locator('.answer-next').selectOption('q_1');
    const sq1 = pageTechSupport.locator('.question-item').nth(1);
    await sq1.locator('.question-text').fill('S2');
    await sq1.locator('.answer-item').nth(0).locator('.answer-text').fill('S2 Author-Ignore');
    await sq1.locator('.answer-item').nth(0).locator('.answer-next').selectOption('ignore');
    await sq1.locator('.answer-item').nth(1).locator('.answer-text').fill('S2 B');
    await sq1.locator('.answer-item').nth(1).locator('.answer-next').selectOption('q_2');
    const sq2 = pageTechSupport.locator('.question-item').nth(2);
    await sq2.locator('.question-text').fill('S3');
    await sq2.locator('.answer-item').nth(0).locator('.answer-text').fill('S3 A');
    await sq2.locator('.answer-item').nth(0).locator('.answer-next').selectOption('ignore');
    await sq2.locator('.answer-item').nth(1).locator('.answer-text').fill('S3 B');
    await sq2.locator('.answer-item').nth(1).locator('.answer-next').selectOption('noticed');
    await pageTechSupport.click('#talk-submit-btn');
    await afterSync();
    await clickBroadcastUntilBulkAck(pageTechSupport);
    await afterSync();
    await afterSync();

    await pageTom.click('.nav-btn[data-view="talks"]');
    await afterSync();
    const surveyIncoming = pageTom.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: surveyTitle }).first();
    await expect(surveyIncoming).toBeVisible({ timeout: 90000 });
    await surveyIncoming.locator('button.view-talk-btn').click();
    await pageTom.waitForSelector('#talk-response-modal .modal-content', { timeout: 25000 });
    await expect(pageTom.locator('#talk-response-modal')).toContainText('S1');
    // A look at the first question, closed, then passed on its row: the whole Talk is passed, unlike
    // a real answer (covered by 83-survey-ignore-mid-question-
    // not-complete.spec.ts, which proves a real per-question "ignore-flagged" author answer
    // DOES advance).
    await pageTom.locator('#talk-response-modal [data-testid="close-response-btn"]').click();
    await expect(pageTom.locator('#talk-response-modal')).toHaveCount(0);
    await surveyIncoming.locator('[data-testid="talk-row-pass"]').click();
    // The filter is on "All": a passed Talk stays listed there, washed out.
    await expect(surveyIncoming).toHaveClass(/talk-incoming-answered|talk-ignored-row/, { timeout: 15000 });

    // Tom's Ignored entry has exactly one sentinel choice — the Ignore pick on S1 itself —
    // proof it did not advance through S2/S3 the way a real answer would.
    const tomSurveyRecorded = await pageTom.evaluate((title) => {
      const myTalks = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
      const entry = (Object.values(myTalks) as any[]).find((t) => t.title === title);
      return {
        found: !!entry,
        role: entry?.role || '',
        answerCount: Array.isArray(entry?.completedAnswers) ? entry.completedAnswers.length : -1,
      };
    }, surveyTitle);
    expect(tomSurveyRecorded.found).toBe(true);
    expect(tomSurveyRecorded.role).toBe('ignored');
    expect(tomSurveyRecorded.answerCount).toBe(1);

    await pageTechSupport.waitForTimeout(4000);
    const techSupportSurveyReceived = await pageTechSupport.evaluate((title) => {
      const raw = Object.values(((window as any).__iinpublic_exchanges?.() ?? {})) as any[];
      return raw.some((r: any) => r.title === title && r.direction !== 'received');
    }, surveyTitle);
    expect(techSupportSurveyReceived).toBe(false);

    console.log('✅ Dedicated Ignore withheld both flow and survey responses from the sender.');
  });
});
