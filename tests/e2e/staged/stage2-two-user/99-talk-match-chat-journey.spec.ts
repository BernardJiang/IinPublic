/**
 * The two-person Talk journey on the web route, with the DM speed checks (J-TALK-01..03,
 * J-CHAT-01, J-CHAT-04): Alice broadcasts a Talk, Bob answers it as a match, both get the
 * conversation, and every message shows at once for the sender and reaches the other browser
 * within 2 s, also while Alice's local saves are slow. The journey is
 * `journeys/talk-match-chat-journey.ts`, shared with phone-path/02 and native-app/37.
 *
 * Companion doc: tests/e2e/staged/stage2-two-user/99-talk-match-chat-journey.md
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { talkMatchChatJourney } from '../../journeys/talk-match-chat-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('Talk, match and chat journey on the web route', () => {
  test.describe.configure({ retries: 0 });
  const browsers: Browser[] = [];
  const pages: Page[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await Promise.all(pages.map((page) =>
      page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {})));
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await clearGunForStage2Spec();
  });

  test('broadcast → answered → match → messages never wait', async () => {
    test.setTimeout(300_000);
    const open = async (label: string, name: string) => {
      const browser = await chromium.launch({ headless });
      browsers.push(browser);
      const { page } = await bootstrapUser(browser, label, name);
      pages.push(page);
      return page;
    };
    const alice = await open('Alice', 'Alice Chat');
    const bob = await open('Bob', 'Bob Chat');
    const { timings } = await talkMatchChatJourney({ id: 'Alice', runtime: 'browser', page: alice }, { id: 'Bob', runtime: 'browser', page: bob });
    test.info().annotations.push({ type: 'timings', description: JSON.stringify(timings) });
  });
});
