/**
 * The map stays on the device (owner, 2026-12-31: "OpenFreeMap should work online and offline"): an area that was
 * shown once is shown again without asking the map service, also when it cannot be reached; an area never seen is
 * loaded as soon as there is a network again; Erase takes the saved map with it.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webBaseURL } from '../../helpers/ports';

/* eslint-disable @typescript-eslint/no-explicit-any */
const SERVICE = 'https://tiles.openfreemap.org/';
/** One violet dot: every tile of the test's map is violet, the ground under it white. */
const VIOLET = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOosXoLAALZAaQGKdQKAAAAAElFTkSuQmCC', 'base64');

test.describe('The map saved on this device', () => {
  let context: BrowserContext | undefined;
  let page: Page;
  let asked: string[] = [];
  let reachable = true;

  test.beforeAll(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: 420, height: 800 }, deviceScaleFactor: 1 });
    page = await context.newPage();
    await page.route(`${SERVICE}**`, async (route) => {
      const url = route.request().url();
      asked.push(url);
      if (!reachable) return route.abort('internetdisconnected');
      if (url.includes('/styles/')) {
        return route.fulfill({ json: {
          version: 8, sources: { town: { type: 'raster', url: `${SERVICE}town`, tileSize: 256 } },
          layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#ffffff' } }, { id: 'town', type: 'raster', source: 'town', paint: { 'raster-fade-duration': 0 } }],
        } });
      }
      if (url.endsWith('/town')) return route.fulfill({ json: { tilejson: '3.0.0', tiles: [`${SERVICE}town/20261220_001001_pt/{z}/{x}/{y}.png`], minzoom: 0, maxzoom: 14 } });
      return route.fulfill({ contentType: 'image/png', body: VIOLET });
    });
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
  });

  test.afterAll(async () => {
    await context?.close().catch(() => undefined);
    await clearGunForStage1Spec();
  });

  const map = () => page.locator('[data-testid="chatroom-map"]');
  async function openMap(): Promise<void> {
    await page.locator('.nav-btn[data-view="chatrooms"]').click();
    if (!await map().isVisible()) await page.locator('[data-testid="chatroom-map-view-btn"]').click();
    await expect.poll(() => map().evaluate((element) => Boolean((element as any).__iinpublicMap?.loaded())), { timeout: 30_000 }).toBe(true);
  }
  const goTo = (center: [number, number], zoom: number) => map().evaluate((element, to) => { (element as any).__iinpublicMap.jumpTo(to); }, { center, zoom });
  /** The color in the middle of the map. */
  const middle = () => map().evaluate((element) => new Promise<string>((resolve) => {
    const live = (element as any).__iinpublicMap;
    live.once('render', () => {
      const shot = document.createElement('canvas');
      shot.width = shot.height = 1;
      const from = live.getCanvas() as HTMLCanvasElement;
      const pen = shot.getContext('2d')!;
      // Beside the exact middle, where my own dot would be.
      pen.drawImage(from, Math.round(from.width / 4), Math.round(from.height / 4), 1, 1, 0, 0, 1, 1);
      resolve([...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).join(','));
    });
    live.triggerRepaint();
  }));
  const HOME: [number, number] = [-73.9855, 40.758];
  const FAR: [number, number] = [2.35, 48.85];
  const PAINTED = '124,58,237';
  const GROUND = '255,255,255';

  test('an area seen once needs no network again; a new one waits for it; Erase takes all of it', async () => {
    test.setTimeout(120_000);
    await openMap();
    await goTo(HOME, 13);
    await expect.poll(middle, { timeout: 20_000 }).toBe(PAINTED);
    expect(asked.some((url) => /\/town\/2026\d+_001001_pt\/\d+\//.test(url))).toBe(true);

    // The next day at home, the map service out of reach.
    reachable = false;
    await page.reload();
    asked = [];
    await openMap();
    await goTo(HOME, 13);
    await expect.poll(middle, { timeout: 20_000 }).toBe(PAINTED);
    expect(asked).toEqual([]);

    // A town never looked at: empty until there is a network, then drawn without a touch.
    await goTo(FAR, 13);
    await expect.poll(() => asked.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await expect.poll(middle, { timeout: 20_000 }).toBe(GROUND);
    reachable = true;
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
    await expect.poll(middle, { timeout: 20_000 }).toBe(PAINTED);

    // Erased with the rest, also when I keep my ID: where I looked is nobody's business afterwards.
    await page.locator('.nav-btn[data-view="settings"]').click();
    await page.locator('[data-testid="settings-erase-device-btn"]').click();
    await page.locator('[data-testid="erase-choice-keep"]').check();
    await page.locator('[data-testid="erase-confirm-input"]').fill('ERASE');
    await Promise.all([page.waitForEvent('load', { timeout: 30_000 }), page.locator('[data-testid="erase-device-btn"]').click()]);
    asked = [];
    await gotoWebApp(page, webBaseURL());
    await openMap();
    await goTo(HOME, 13);
    await expect.poll(middle, { timeout: 20_000 }).toBe(PAINTED);
    expect(asked.some((url) => url.includes('/styles/')), 'the map service is asked for everything again').toBe(true);
  });
});
