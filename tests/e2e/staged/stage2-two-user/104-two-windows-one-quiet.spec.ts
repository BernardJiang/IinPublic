/** Two windows of the same person and one "Quiet now": both follow it at once (BUG-7). */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { chromium } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { headless, waitForAppReady } from '../../helpers/timing';

/* eslint-disable @typescript-eslint/no-explicit-any */
const app = '(window.__iinpublic_app.getApp())';
const roster = (page: Page): Promise<string[]> => page.evaluate(`(${app}.nearbyV3?.service.entries() ?? []).map((entry) => entry.card.userId)`) as Promise<string[]>;
const inNearby = (page: Page): Promise<boolean> => page.evaluate(`${app}.nearbyV3 != null && ${app}.nearbyPosition() !== null`) as Promise<boolean>;

test.describe('One person, two windows', () => {
  let browser: Browser;
  const contexts: BrowserContext[] = [];
  test.beforeAll(async () => {
    browser = await chromium.launch({ headless });
    await clearGunForStage2Spec();
  });
  test.afterAll(async () => {
    for (const context of contexts) await context.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await clearGunForStage2Spec();
  });

  test('"Quiet now" in one window takes the other one out of Nearby too, and back', async () => {
    const [alice, bob] = await Promise.all([bootstrapUser(browser, 'TwoWindows', 'Two Windows Alice'), bootstrapUser(browser, 'TwoWindowsBob', 'Two Windows Bob')]);
    contexts.push(alice.context, bob.context);
    const first = alice.page;
    const second = await alice.context.newPage();
    await second.goto(first.url());
    await waitForAppReady(second);
    const aliceId = await first.evaluate(`${app}.currentUser.id`) as string;
    for (const page of [first, second]) await expect.poll(() => inNearby(page), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => roster(bob.page), { timeout: 60_000 }).toContain(aliceId);

    await first.bringToFront();
    await first.click('.nav-btn[data-view="settings"]');
    await openSettingsSection(first, SETTINGS_SECTION.quiet);
    await first.locator('#settings-quiet-action').selectOption('hide');
    await first.locator('#settings-quiet-now').check();
    await expect.poll(() => inNearby(first), { timeout: 5_000 }).toBe(false);
    await expect.poll(() => inNearby(second), { timeout: 5_000, message: 'the other window still shows me in Nearby' }).toBe(false);
    await expect.poll(() => roster(bob.page), { timeout: 60_000 }).not.toContain(aliceId);

    await first.locator('#settings-quiet-now').uncheck();
    for (const page of [first, second]) await expect.poll(() => inNearby(page), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => roster(bob.page), { timeout: 60_000 }).toContain(aliceId);
  });
});
