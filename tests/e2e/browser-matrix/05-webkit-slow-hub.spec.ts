import { setTimeout as delay } from 'node:timers/promises';
import { webkit } from '@playwright/test';
import { clearGunForStage2Spec } from '../helpers/e2e-stage-pipeline';
import { openCollapsedFilters } from '../helpers/filter-bar';
import { expect, test } from '../helpers/fixtures';
import { gunBaseURL, webAppURLStableChatroom } from '../helpers/ports';
import { waitForAppReady } from '../helpers/timing';

test('WebKit opens and edits local filters while the hub holds the Places request', async () => {
  test.setTimeout(90_000);
  await clearGunForStage2Spec();
  const browser = await webkit.launch({ headless: process.env.PW_HEADED !== '1' });
  let resume = () => {};
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  try {
    const context = await browser.newContext({ viewport: { width: 640, height: 900 } });
    const page = await context.newPage();
    const hubOrigin = new URL(gunBaseURL()).origin;
    const isPlacesRequest = (url: URL) => url.origin === hubOrigin && url.pathname === '/api/chatrooms';
    let resumed = false;
    await page.route((url) => url.origin === hubOrigin && url.pathname.startsWith('/api/'), async (route) => {
      const request = route.request();
      if (request.method() === 'GET' && isPlacesRequest(new URL(request.url()))) {
        await gate;
        resumed = true;
      } else {
        await delay(400);
      }
      await route.continue().catch(() => {
        // The browser can time out its own fetch before the gate opens.
      });
    });

    await Promise.all([
      page.waitForRequest((request) => request.method() === 'GET' && isPlacesRequest(new URL(request.url()))),
      page.goto(webAppURLStableChatroom()),
    ]);
    await waitForAppReady(page, 30_000);
    await page.getByRole('button', { name: 'Contacts', exact: true }).click();
    await expect(page.locator('#contacts-list')).toBeVisible({ timeout: 3_000 });
    await openCollapsedFilters(page, 'contacts-filter-toggle');
    const filter = page.locator('#contacts-filter-name');
    await filter.fill('example', { timeout: 3_000 });
    await expect(filter).toHaveValue('example', { timeout: 3_000 });
    await page.getByRole('button', { name: 'Me', exact: true }).click();
    await expect(page.getByTestId('me-identity-header')).toBeVisible({ timeout: 3_000 });
    expect(resumed).toBe(false);

    resume();
    // The same hub endpoint is reachable after the stall is lifted.
    expect(await page.evaluate(async (origin) => (await fetch(origin + '/api/chatrooms')).ok, hubOrigin)).toBe(true);
  } finally {
    resume();
    await browser.close();
  }
});
