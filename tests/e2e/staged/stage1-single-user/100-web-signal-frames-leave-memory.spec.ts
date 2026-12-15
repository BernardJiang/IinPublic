/**
 * The browser's core worker forgets expired WebRTC signaling frames, as phone nodes and the hub do
 * (`src/shared/gun-signal-sweep.ts`). Before 2026-12-14 only the Node side swept them: an
 * iinpublic.com tab left open beside failing or repeated peer connections kept every frame (+8-9
 * records per peer per retry) and crashed after hours idle.
 *
 * An expired frame (signed long ago) and a fresh one are written into the worker's Gun; within the
 * sweep's minute the expired one is gone and the fresh one stays.
 */
import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { waitForAppReady } from '../../helpers/timing';
import { webBaseURL } from '../../helpers/ports';

type GunMemory = { souls: number; prefixes: Record<string, number> };

test.describe('Web core worker: signaling frames leave memory', () => {
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext();
    page = await context.newPage();
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
    await waitForAppReady(page, 30_000);
  });

  test.afterEach(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('an expired frame is forgotten within the sweep minute; a fresh one stays', async () => {
    test.setTimeout(180_000);
    const p = page!;
    const pair = `e2e-sweep-${Date.now()}`;
    await p.evaluate(async (key) => {
      const bridge = (window as any).__iinpublic_app?.getApp?.()?.gunService?.bridge;
      const frame = (at: number) => JSON.stringify({ type: 'offer', timestamp: new Date(at).toISOString() });
      await bridge.put(`p2p-signal/${key}/old`, { frame: frame(Date.now() - 60 * 60_000) });
      await bridge.put(`p2p-signal/${key}/new`, { frame: frame(Date.now() + 60 * 60_000) });
    }, pair);
    const count = (suffix: string) => p.evaluate(async (soulPrefix) => {
      const memory: GunMemory = await (window as any).__iinpublic_app?.getApp?.()?.gunService?.bridge?.gunMemory();
      return memory.prefixes[soulPrefix] ?? 0;
    }, `p2p-signal/${pair}/`).then((n) => ({ suffix, n }));
    expect((await count('both')).n).toBe(2);
    await expect.poll(async () => (await count('after sweep')).n, {
      timeout: 120_000, intervals: [5_000], message: 'the expired frame should leave the worker\'s Gun',
    }).toBe(1);
  });
});
