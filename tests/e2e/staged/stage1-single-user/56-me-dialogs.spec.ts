/**
 * Me tab: my answers as question and answer pairs, their search, and what the chatbot may repeat
 * (🤖 / ✋ in the top bar). The answer-history seed is applied at the shared boot.
 */
import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { afterNav, afterSync } from '../../helpers/timing';
import { webBaseURL } from '../../helpers/ports';
import { openCollapsedFilters } from '../../helpers/filter-bar';
import { clickAppBarAction, rowToolbarAction } from '../../helpers/list-row-actions';

test.describe('Me tab — question and answer pairs', () => {
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  test.beforeAll(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: 1100, height: 1100 }, deviceScaleFactor: 1 });
    page = await context.newPage();
    await injectIdbClear(page);
    // Seed one answer-history record before the app boots (58-answer-history).
    await page.addInitScript(() => {
      const record = {
        id: 'ah-1',
        talkId: 'talk-ah-1',
        title: 'Coffee Meetup',
        type: 'flow',
        language: 'en',
        outcome: 'match',
        answeredAt: new Date().toISOString(),
        senderIds: ['sender-1'],
        items: [
          {
            questionId: 'q1',
            answerId: 'a1',
            prompt: 'Do you like coffee?',
            choice: 'Yes',
            kind: 'question',
            contextPath: [],
          },
        ],
      };
      try {
        ((w: any, records: Record<string, unknown>) => { if (w.__iinpublic_answer_history_seed) w.__iinpublic_answer_history_seed(records); else w.__iinpublic_pending_answer_history = { ...(w.__iinpublic_pending_answer_history || {}), ...records }; })(window, { 'ah-1': record });
      } catch {
        /* ignore */
      }
    });
    await gotoWebApp(page, webBaseURL());
    await afterSync();
  });

  test.afterAll(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('seeded answer renders and search filters it', async () => {
    await page!.locator('.nav-btn[data-view="me"]').click();
    await afterNav();
    const p = page!;
    await expect(p.locator('#answers-list')).toBeVisible({ timeout: 10000 });
    await expect(p.locator('#answers-list')).toContainText('Do you like coffee?');

    // A search by the Talk's title keeps it.
    await openCollapsedFilters(p, 'me-filter-toggle');
    await p.fill('#answers-search-input', 'Coffee');
    await afterSync();
    await expect(p.locator('#answers-list')).toContainText('Do you like coffee?');

    // Non-matching search empties the visible rows. (textContent keeps hidden
    // rows, so assert on the rendered text via useInnerText.)
    await p.fill('#answers-search-input', 'zzz-no-match');
    await afterSync();
    await expect(p.locator('#answers-list')).not.toContainText('Do you like coffee?', { useInnerText: true });
    await expect(p.locator('#answers-list .answer-talk-item', { hasText: 'Do you like coffee?' }).first()).toBeHidden();

    // Clearing restores it.
    await p.fill('#answers-search-input', '');
    await afterSync();
    await expect(p.locator('#answers-list')).toContainText('Do you like coffee?');
  });

  // Owner, 2026-12-25: Me lists question and answer pairs; each links back to its Talk.
  test('a row is a question and my answer, linked to every Talk it came from', async () => {
    const p = page!;
    await p.evaluate(() => {
      const record = (id: string, title: string, pairs: Array<[string, string]>) => ({
        id, talkId: id, title, type: 'flow', language: 'en', outcome: 'match', answeredAt: new Date().toISOString(), senderIds: ['sender-1'],
        items: pairs.map(([prompt, choice], i) => ({ questionId: `q${i}`, answerId: `a${i}`, prompt, choice, kind: 'question', contextPath: [] })),
      });
      (window as any).__iinpublic_answer_history_seed({
        tennis: record('tennis', 'Tennis partner', [['Do you play tennis?', 'Yes'], ['How often?', 'Weekly'], ['Singles or doubles?', 'Doubles']]),
        club: record('club', 'Club night', [['Do you play tennis?', 'Yes']]),
        running: record('running', 'Running group', [['How often?', 'Every day']]),
      });
    });
    await p.locator('.nav-btn[data-view="talks"]').click();
    await p.locator('.nav-btn[data-view="me"]').click();
    const rows = (question: string) => p.locator('#answers-list .answer-talk-item').filter({ has: p.locator('.qa-question').getByText(question, { exact: true }) });
    // Three questions of one Talk: three rows.
    await expect(rows('Singles or doubles?')).toHaveCount(1);
    await expect(rows('Singles or doubles?').getByTestId('answer-talk')).toHaveText('💬 Tennis partner');
    // The same question and answer in two Talks: one row with two links.
    await expect(rows('Do you play tennis?')).toHaveCount(1);
    await expect(rows('Do you play tennis?').getByTestId('answer-talk')).toHaveCount(2);
    // Two different answers: two rows, each linked to its own Talk.
    await expect(rows('How often?')).toHaveCount(2);
    await expect(rows('How often?').filter({ hasText: '→ Weekly' }).getByTestId('answer-talk')).toHaveText('💬 Tennis partner');
    await expect(rows('How often?').filter({ hasText: '→ Every day' }).getByTestId('answer-talk')).toHaveText('💬 Running group');
  });

  test('✋ on a row makes the chatbot ask me again; ⋯ makes it forget everything, and the answers stay', async () => {
    const p = page!;
    const remembered = () => p.evaluate(async () => ((await (window as any).__iinpublic_graph_remembered?.()) ?? []).map((item: any) => item.reuse as string));
    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.showTalkResponseDialog?.({
      id: 'tea_talk', talkId: 'tea_talk', title: 'Tea time', authorId: 'e2e-tea-author',
      type: 'flow', language: 'en', isAdult: false, tags: [], createdAt: new Date().toISOString(), isTemplate: false, usageCount: 0,
      questions: [{ id: 'q1', text: 'Green tea?', answers: [
        { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true },
        { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
      ] }],
    }));
    await p.locator('#talk-response-modal input.choice-radio[data-answer-id="a_yes"]:not([data-mode="manual"])').click({ noWaitAfter: true });
    await expect(p.locator('#talk-response-modal')).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(async () => (await remembered()).some((reuse) => reuse !== 'once')).toBe(true);
    await p.locator('.nav-btn[data-view="me"]').click();
    const row = p.locator('#answers-list .answer-talk-item').filter({ hasText: 'Green tea?' });
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId('answer-manual')).toHaveCount(0);

    await rowToolbarAction(p, row, 'me-manual-btn');
    await expect(row.getByTestId('answer-manual')).toHaveText('✋');
    await expect.poll(async () => (await remembered()).every((reuse) => reuse === 'once')).toBe(true);

    p.once('dialog', (dialog) => void dialog.accept());
    await clickAppBarAction(p, 'me-ask-again-btn');
    await expect.poll(async () => (await remembered()).length).toBe(0);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId('answer-manual')).toHaveCount(0);
  });
});
