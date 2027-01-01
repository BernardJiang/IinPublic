/**
 * J-NEARBY-15: two browsers whose clocks are off, one eight seconds ahead, one ten minutes behind (BUG-57). They
 * find each other and go through Talk, match and chat (`journeys/talk-match-chat-journey.ts`, as in spec 99).
 *
 * Companion doc: tests/e2e/staged/stage2-two-user/108-wrong-clock.md
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { clockOffSeconds, setBrowserClockOff } from '../../helpers/wrong-clock';
import { talkMatchChatJourney } from '../../journeys/talk-match-chat-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
test.describe('Devices whose clock is off', () => {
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

  test('J-NEARBY-15: they find each other, and Talk, match and chat work as with right ones', async () => {
    test.setTimeout(240_000);
    const open = async (label: string, offSeconds: number) => {
      const browser = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
      browsers.push(browser);
      const { page } = await bootstrapUser(browser, label, label, undefined, undefined, undefined, undefined, (context) => setBrowserClockOff(context, offSeconds * 1_000));
      pages.push(page);
      expect(await clockOffSeconds(page)).toBe(offSeconds);
      return { id: label, runtime: 'browser', page } as const;
    };
    const ahead = await open('Ahead', 8);
    const behind = await open('Behind', -600);
    await talkMatchChatJourney(ahead, behind);
  });
});
