/**
 * J-NEARBY-16: people standing together, so all have the same public point (one square), all see a newcomer within
 * seconds. The newcomer greets the three nearest only; the others hear it from them. News used to go only to people
 * farther from the newcomer than oneself, and in one square nobody is: two of these five waited up to ten minutes (BUG-61).
 */
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunDatabases } from '../../helpers/clear-database';
import { headless } from '../../helpers/timing';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { webAppURLStableChatroom } from '../../helpers/ports';

const HERE = ['Ann', 'Ben', 'Cay', 'Dan', 'Eva'] as const;

const names = async (page: Page): Promise<string[]> =>
  (await page.locator('[data-testid="nearby-person-row"]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-stage-name') || ''))).sort();

test.describe('A newcomer in a crowd (§3.7 "Spreading news")', () => {
  let browser: Browser | undefined;
  const contexts: BrowserContext[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunDatabases();
  });

  test.afterAll(async () => {
    await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    await browser?.close().catch(() => undefined);
    await clearGunDatabases();
  });

  test('J-NEARBY-16: five people in one square all see the sixth', async () => {
    test.setTimeout(240_000);
    browser = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] });
    const arrive = async (name: string): Promise<Page> => {
      const { context, page } = await bootstrapUser(browser!, name, `${name} N`, 30_000, webAppURLStableChatroom());
      contexts.push(context);
      return page;
    };
    const here = await Promise.all(HERE.map((name) => arrive(name)));
    for (const [index, page] of here.entries()) {
      const others = HERE.filter((_, other) => other !== index).map((name) => `${name} N`);
      await expect.poll(() => names(page), { timeout: 90_000, message: `${HERE[index]} does not see everybody` }).toEqual(others);
    }
    await arrive('Fay');
    const since = Date.now();
    await Promise.all(here.map((page, index) => expect.poll(() => names(page), {
      timeout: 15_000, message: `${HERE[index]} does not see the newcomer`,
    }).toContain('Fay N')));
    console.log(`[newcomer] everybody saw the newcomer ${Date.now() - since} ms after the arrival`);
  });
});
