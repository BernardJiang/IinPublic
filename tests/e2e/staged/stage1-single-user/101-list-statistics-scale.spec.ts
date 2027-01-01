import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { clickAppBarAction } from '../../helpers/list-row-actions';
import { webBaseURL } from '../../helpers/ports';

test('desktop dashboard reconciles 300 Talks and 500 synthetic peers through the browser core', async ({ page }) => {
  test.setTimeout(120_000);
  await clearGunForStage1Spec();
  await injectIdbClear(page);
  await gotoWebApp(page, webBaseURL());
  await expect.poll(() => page.evaluate(() => !!(window as any).__iinpublic_app?.getApp?.()?.coreRequest)).toBe(true);

  const storage = await page.evaluate(async () => {
    const app = (window as any).__iinpublic_app.getApp();
    const start = performance.now();
    const before = await navigator.storage.estimate();
    const rows = [];
    for (let talk = 0; talk < 300; talk++) {
      for (let index = 0; index < (talk === 0 ? 500 : 1); index++) {
        const talkId = `test-scale-talk-${talk}`;
        const peerId = `test-scale-peer-${talk ? talk : index}`;
        const responseId = `${talkId}:${peerId}`;
        const at = new Date(Date.now() - (index % 2 ? 10 : 1) * 86_400_000).toISOString();
        const record = { responseId, version: 1, outcome: 'matched', respondedAt: at, receivedAt: at };
        const saved = await app.coreRequest({ name: 'graph.recordOutcome', talkId, responderId: peerId, record });
        if (!saved?.ok) throw new Error('Local graph did not accept the synthetic reply');
        rows.push({
          talkId, peerId, responseId, version: 1, peerName: peerId, title: `Scale Talk ${talk}`,
          type: 'flow', direction: 'sent', outcome: 'match', date: at, respondedAt: at, answers: [],
        });
      }
    }
    // This copy predates the edited reply. The graph must preserve its count while the breakdown
    // leaves out the stale details.
    const revised = await app.coreRequest({
      name: 'graph.recordOutcome', talkId: rows[0]!.talkId, responderId: rows[0]!.peerId,
      record: { responseId: rows[0]!.responseId, version: 2, outcome: 'ignored', respondedAt: rows[0]!.respondedAt, receivedAt: new Date().toISOString() },
    });
    if (!revised?.ok) throw new Error('Local graph did not accept the edit');
    localStorage.setItem('localTalkExchanges', JSON.stringify(rows));
    const after = await navigator.storage.estimate();
    return { seedMs: Math.round(performance.now() - start), storageBytesDuringSeed: (after.usage ?? 0) - (before.usage ?? 0) };
  });

  await page.locator('.nav-btn[data-view="talks"]').click();
  const opened = Date.now();
  await clickAppBarAction(page, 'talks-statistics-btn');
  const dashboard = page.getByTestId('stats-dashboard');
  await expect(dashboard).toBeVisible();
  const firstPaintMs = Date.now() - opened;
  await expect(dashboard.getByRole('status')).toHaveText('Details available for 798 of 799 known respondents', { timeout: 45_000 });
  const verifiedMs = Date.now() - opened;
  await expect(dashboard.getByTestId('stats-talk-row').first()).toContainText('Scale Talk 0');
  await expect(dashboard.getByTestId('stats-talk-row').first().locator('td').nth(1)).toHaveText('499');
  await dashboard.getByTestId('stats-talk-row').first().click();
  await expect(page.locator('#survey-time-filter')).toBeVisible();
  const filtered = Date.now();
  await page.locator('#survey-time-filter').selectOption('7');
  await expect(page.getByTestId('talk-results-dialog').locator('.stats-card').first()).toHaveText('Answers249');
  console.log(JSON.stringify({ ...storage, firstPaintMs, verifiedMs, filterMs: Date.now() - filtered }));
});
