/**
 * OPEN-81 walk, 2026-12-13: two GPS-less phones on the same desk as the author (fix ±2 km) published
 * 10 km squares whose centre was 5 km away, and the author's map drew them there, off-screen, while
 * its own box showed only a precise browser user.
 *
 * Tom has a precise fix; Jerry sits 100 m away with a rough one. Tom's map must draw Jerry on Tom's
 * own box, on screen: everyone counted in "N nearby" stands on the box (owner 2026-12-13).
 */
import { chromium, Browser } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser, pinStableE2eLocation } from '../../helpers/talks-matching-flow';
import { publicLocationBounds, snapPublicLocation } from '../../../../src/shared/public-location';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { gunBaseURL } from '../../helpers/ports';

// Golden Gate Park: its 10 km square is centred about 4 km east, outside a 3 km box around here.
const HOME = { latitude: 37.7694, longitude: -122.48 };
const JERRY = { latitude: HOME.latitude + 0.0006, longitude: HOME.longitude + 0.0004 };

test.describe('Map: a rough fix next to me is on my box', () => {
  let browserTom: Browser;
  let browserJerry: Browser;

  test.beforeAll(async () => {
    browserTom = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    browserJerry = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await browserTom?.close().catch(() => {});
    await browserJerry?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('a GPS-less neighbour is drawn on my box, not at the far centre of its coarse square', async () => {
    test.setTimeout(180_000);
    const { page: tom } = await bootstrapUser(browserTom, 'Tom', 'Tom Precise', undefined, undefined, HOME);
    const { page: jerry } = await bootstrapUser(browserJerry, 'Jerry', 'Jerry Rough', undefined, undefined,
      { ...JERRY, accuracy: 2_000, gps: false });
    await expect(tom.locator('[data-testid="nearby-headcount"]')).toHaveAttribute('data-status-bar-base', /^1 nearby/, { timeout: 60_000 });
    // Jerry's rough fix publishes a 10 km square, as the C10 and M10 did on the walk.
    await expect.poll(() => jerry.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service?.card?.()?.point?.precisionMeters),
      { timeout: 30_000 }).toBe(10_000);

    await tom.locator('[data-testid="chatroom-map-view-btn"]').click();
    await expect.poll(() => tom.evaluate(() => Boolean((document.querySelector('#chatroom-map') as any)?.__iinpublicMap)),
      { timeout: 30_000 }).toBe(true);
    // "1 nearby" on the top bar = one green dot standing on my box, on screen (owner 2026-12-13).
    await expect.poll(() => tom.evaluate(() => {
      const map = document.querySelector('#chatroom-map')!.getBoundingClientRect();
      return Array.from(document.querySelectorAll<HTMLElement>('[data-testid="map-user-dot-room"]'))
        .filter((dot) => {
          const box = dot.getBoundingClientRect();
          const x = box.left + box.width / 2;
          const y = box.top + box.height / 2;
          return x >= map.left && x <= map.right && y >= map.top && y <= map.bottom;
        })
        .reduce((sum, dot) => sum + Number(dot.dataset.count || '1'), 0);
    }), { timeout: 90_000, intervals: [1_000, 2_000, 5_000] }).toBe(1);

    // Heat: Jerry's 10 km square is spread thin over its cells, not a hot spot at its far centre;
    // only Tom's own small square carries a whole person on one cell. He picks 1 km for this.
    await tom.evaluate(() => {
      const key = 'iinpublic_connectivity_settings_v1';
      const settings = { preset: 'automatic', ...JSON.parse(localStorage.getItem(key) || '{}'), version: 3, nearbyPrivacyMode: 'neighborhood' };
      localStorage.setItem(key, JSON.stringify(settings));
      (window as any).__iinpublic_app?.getApp?.()?.uiManager?.emit('connectivitySettingsChanged', settings);
    });
    await expect.poll(() => tom.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service?.card?.()?.point?.precisionMeters),
      { timeout: 30_000 }).toBe(1_000);
    const tomSquare = publicLocationBounds(snapPublicLocation(HOME, 1_000));
    const view = await tom.evaluate(() => {
      const b = (document.querySelector('#chatroom-map') as any).__iinpublicMap.getBounds();
      return { west: String(b.getWest()), south: String(b.getSouth()), east: String(b.getEast()), north: String(b.getNorth()) };
    });
    const stats = await (await fetch(`${gunBaseURL()}/api/nearby/v3/stats?${new URLSearchParams(view)}`)).json() as {
      heat: Array<{ latitude: number; longitude: number; count: number }>;
    };
    // Jerry adds only the slice of his spread square that falls in this close view.
    expect(stats.heat.reduce((sum, cell) => sum + cell.count, 0)).toBeGreaterThan(1);
    const hot = stats.heat.filter((cell) => cell.count >= 0.5);
    expect(hot.length).toBeGreaterThanOrEqual(1);
    for (const cell of hot) {
      expect(cell.latitude).toBeGreaterThan(tomSquare.south - 0.01);
      expect(cell.latitude).toBeLessThan(tomSquare.north + 0.01);
      expect(cell.longitude).toBeGreaterThan(tomSquare.west - 0.01);
      expect(cell.longitude).toBeLessThan(tomSquare.east + 0.01);
    }

    // The C10 case: Jerry's rough fix drifts 600 m past the east edge of his 10 km square. The app
    // keeps that square (hysteresis), and Jerry's own marker must still stand inside his box.
    const square = snapPublicLocation(JERRY, 10_000);
    const box = publicLocationBounds(square);
    await pinStableE2eLocation(jerry, { latitude: JERRY.latitude, longitude: box.east + 0.006, accuracy: 2_000, gps: false });
    expect(await jerry.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service?.card?.()?.point))
      .toEqual(square);
    await jerry.locator('[data-testid="chatroom-map-view-btn"]').click();
    await expect.poll(() => jerry.evaluate((b) => {
      const map = (document.querySelector('#chatroom-map') as any)?.__iinpublicMap;
      const self = document.querySelector<HTMLElement>('[data-testid="map-user-dot-self"]');
      if (!map || !self) return null;
      const frame = document.querySelector('#chatroom-map')!.getBoundingClientRect();
      const nw = map.project([b.west, b.north]);
      const se = map.project([b.east, b.south]);
      const dot = self.getBoundingClientRect();
      const x = dot.left + dot.width / 2 - frame.left;
      const y = dot.top + dot.height / 2 - frame.top;
      return x >= nw.x && x <= se.x && y >= nw.y && y <= se.y;
    }, box), { timeout: 30_000 }).toBe(true);
  });
});
