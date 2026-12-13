/**
 * OPEN-81 walk, 2026-12-13: two GPS-less phones on the same desk as the author (fix ±2 km) published
 * 10 km squares whose centre was 5 km away, and the author's map drew them there, off-screen, while
 * its 1 km box showed only a precise browser user.
 *
 * Tom has a precise fix; Jerry sits 100 m away with a rough one. Tom's map must draw Jerry on Tom's
 * own box, on screen: everyone counted in "N nearby" stands on the box (owner 2026-12-13).
 */
import { chromium, Browser } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';

// The walk's home: its 10 km square is centred about 5 km west, outside a 1 km box around here.
const HOME = { latitude: 32.9183, longitude: -117.1789 };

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
      { latitude: HOME.latitude + 0.0006, longitude: HOME.longitude + 0.0004, accuracy: 2_000 });
    await expect(tom.locator('[data-testid="nearby-headcount"]')).toContainText('1 nearby', { timeout: 60_000 });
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
  });
});
