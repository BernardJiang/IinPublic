/** People whose device's clock is off (BUG-57): in a browser with its worker, or in a phone node. */
import * as fs from 'fs';
import * as path from 'path';
import type { BrowserContext, Page } from '@playwright/test';

const SHIM = path.join(__dirname, 'wrong-clock.cjs');

/** Before the page is opened: this browser's pages see this clock, and so does the app's worker. */
export async function setBrowserClockOff(context: BrowserContext, offMs: number): Promise<void> {
  const shim = `globalThis.__E2E_CLOCK_OFF_MS__=${offMs};${fs.readFileSync(SHIM, 'utf8')}\n`;
  await context.addInitScript({ content: shim });
  // An init script does not reach a worker. The page's own scripts must stay as they are: it checks their hashes.
  await context.route(/\/core-worker\.js(\?|$)/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: shim + await response.text() });
  });
}

/** What a phone node (`startPhoneNode`) needs in its environment to run with this clock. */
export const clockOffEnv = (offMs: number): Record<string, string> => ({
  E2E_CLOCK_OFF_MS: String(offMs),
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(SHIM)}`.trim(),
});

/** How far this page's clock is off, in seconds. */
export async function clockOffSeconds(page: Page): Promise<number> {
  return Math.round((await page.evaluate(() => Date.now()) - Date.now()) / 1_000);
}
