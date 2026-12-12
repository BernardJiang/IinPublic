/**
 * Start-up time budget: a new user's first start and a returning user's start must stay fast.
 * Read from the app's own start-up marks (`src/web/performance/startup-metrics.ts`,
 * `initialSyncComplete`, ms from navigation start), median of a few starts.
 *
 * 2026-12-03: a new user's start had grown from ~1.0 s to ~2.5 s without any test noticing (the
 * device core's empty-store shortcut was ended by its first request, and boot awaited the support
 * greeting's encrypted save). Budgets are about twice the healthy time under test:all load;
 * override with E2E_STARTUP_BUDGET_FRESH_MS / E2E_STARTUP_BUDGET_RETURNING_MS.
 */
import { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { injectIdbClear } from '../helpers/clear-database';
import { clearGunForStage1Spec } from '../helpers/e2e-stage-pipeline';
import { waitForAppReady } from '../helpers/timing';
import { webAppURLStableChatroom } from '../helpers/ports';

const budget = (name: string, fallback: number): number => {
  const value = Number(process.env[name] || '');
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const FRESH_BUDGET_MS = budget('E2E_STARTUP_BUDGET_FRESH_MS', 2_000);
const RETURNING_BUDGET_MS = budget('E2E_STARTUP_BUDGET_RETURNING_MS', 2_500);
const STARTS = 3;

async function startupMs(page: Page): Promise<number> {
  await waitForAppReady(page);
  const handle = await page.waitForFunction(
    () => (window as any).__iinpublicStartupMetrics?.phases?.initialSyncComplete as number | undefined,
    null,
    { timeout: 30_000 },
  );
  return Math.round(Number(await handle.jsonValue()));
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

test.describe('Start-up time budget', () => {
  test.beforeEach(async () => {
    await clearGunForStage1Spec();
  });

  test.afterEach(async () => {
    await clearGunForStage1Spec();
  });

  test('a new user and a returning user start within budget', async ({ browser }) => {
    test.setTimeout(120_000);
    const fresh: number[] = [];
    const returning: number[] = [];
    for (let i = 0; i < STARTS; i++) {
      const context = await browser.newContext({
        viewport: { width: 640, height: 1000 },
        geolocation: { latitude: 32.7157, longitude: -117.1611, accuracy: 10 },
        permissions: ['geolocation'],
      });
      try {
        await context.addInitScript(() => {
          (window as any).__test_location = { latitude: 32.7157, longitude: -117.1611, accuracy: 10 };
        });
        const page = await context.newPage();
        await injectIdbClear(page);
        await page.goto(webAppURLStableChatroom());
        fresh.push(await startupMs(page));
        // The same device again, after a few seconds of use. Reopened at once, a start waits ~1.5 s
        // on records the first start had not yet written to disk (a separate, rarer case).
        await page.waitForTimeout(3_000);
        await page.reload();
        returning.push(await startupMs(page));
      } finally {
        await context.close().catch(() => undefined);
      }
    }
    console.log(`[startup-budget] new user ms ${fresh.join(', ')} (median ${median(fresh)}, budget ${FRESH_BUDGET_MS}); `
      + `returning ms ${returning.join(', ')} (median ${median(returning)}, budget ${RETURNING_BUDGET_MS})`);
    expect(median(fresh), 'a new user\'s start (initialSyncComplete, median)').toBeLessThanOrEqual(FRESH_BUDGET_MS);
    expect(median(returning), 'a returning user\'s start (initialSyncComplete, median)').toBeLessThanOrEqual(RETURNING_BUDGET_MS);
  });
});
