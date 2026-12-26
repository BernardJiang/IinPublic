/** What I just did is still there after the tab was closed, or the browser killed, right after it (BUG-5). */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { bootstrapOnPage, launchPersistentUser } from '../../helpers/crash-recovery';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { createTagTalkViaEditor } from '../../helpers/talk-demo-ui';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { waitForAppReady } from '../../helpers/timing';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Way = { way: 'tab closed' | 'browser killed'; waitMs: number };
const WAYS: Way[] = [{ way: 'tab closed', waitMs: 0 }, { way: 'browser killed', waitMs: 1_000 }];
const quietNow = (page: Page): Promise<boolean> => page.evaluate(() =>
  JSON.parse((window as any).__iinpublic_collection('settings')?.iinpublic_quiet_settings_v1 ?? '{}').quietNow === true);
const hasTalk = (page: Page, title: string): Promise<boolean> => page.evaluate((wanted) =>
  JSON.stringify((window as any).__iinpublic_collection('myTalks') ?? {}).includes(wanted), title);

test.describe('Closed right after', () => {
  const profiles: string[] = [];
  let context: BrowserContext | undefined;
  test.afterEach(async () => {
    await context?.close().catch(() => undefined);
    for (const profile of profiles.splice(0)) fs.rmSync(profile, { recursive: true, force: true });
  });

  /** Do it, stop the page that way, open the app again on the same profile. */
  async function closedAfter(way: Way, act: (page: Page) => Promise<void>): Promise<Page> {
    await clearGunForStage1Spec();
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpub-closed-'));
    profiles.push(profile);
    const first = await launchPersistentUser(profile, 0);
    context = first.context;
    await bootstrapOnPage(first.page, 'Closer');
    await first.page.waitForTimeout(3_000); // the start's own writes are done
    await act(first.page);
    if (way.waitMs) await first.page.waitForTimeout(way.waitMs);
    let page: Page;
    if (way.way === 'tab closed') {
      page = await context.newPage();
      await first.page.close();
    } else {
      first.kill();
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      ({ context, page } = await launchPersistentUser(profile, 0));
    }
    await page.goto(webAppURLStableChatroom(), { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    expect(await page.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.stageName)).toBe('Closer');
    return page;
  }

  for (const way of WAYS) {
    test(`a new Talk and a changed setting, ${way.way} after ${way.waitMs} ms`, async ({ e2eWorkerSlot: _slot }) => {
      test.setTimeout(120_000);
      const title = `Written last ${Date.now()}`;
      const page = await closedAfter(way, async (before) => {
        await createTagTalkViaEditor(before, { title });
        await before.click('.nav-btn[data-view="settings"]');
        await openSettingsSection(before, SETTINGS_SECTION.quiet);
        await before.locator('#settings-quiet-now').check();
      });
      await expect.poll(async () => ({ talk: await hasTalk(page, title), setting: await quietNow(page) }), { timeout: 10_000 }).toEqual({ talk: true, setting: true });
    });
  }
});
