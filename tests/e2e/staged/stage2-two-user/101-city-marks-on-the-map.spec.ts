import { Browser, chromium } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { gunBaseURL } from '../../helpers/ports';

/**
 * While few people are online the map marks the cities someone once came to (owner 2026-12-25, UI-22):
 * a newcomer does not find it empty, and nobody who left can be recognized.
 */
const HOME = { latitude: 32.7157, longitude: -117.1611 };

test.describe('City marks on the map', () => {
  const browsers: Browser[] = [];

  test.beforeAll(async () => {
    await clearGunForStage2Spec();
    for (let i = 0; i < 2; i++) browsers.push(await chromium.launch());
  });

  test.afterAll(async () => {
    for (const browser of browsers) await browser.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('Jerry goes offline; Tom, who comes later, finds a mark on the city and nothing about Jerry', async () => {
    test.setTimeout(120_000);
    const { page: jerry } = await bootstrapUser(browsers[0]!, 'Jerry', 'Jerry First', undefined, undefined, { latitude: 33.4, longitude: -117.6 });
    await expect.poll(() => jerry.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service?.card?.()?.point?.precisionMeters ?? 0),
      { timeout: 30_000 }).toBeGreaterThan(0);
    const jerryId = await jerry.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id as string);
    // The window closes without a word, as a phone that loses power does; the hub's lease runs out.
    await browsers[0]!.close();
    await expect.poll(async () => (await fetch(`${gunBaseURL()}/api/test/nearby/v3/shorten-lease`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: jerryId }),
    })).status, { timeout: 10_000 }).toBe(204);
    const visited = async () => await (await fetch(`${gunBaseURL()}/api/nearby/v3/visited`)).text();
    await expect.poll(async () => (JSON.parse(await visited()) as { cities: unknown[] }).cities.length, { timeout: 25_000 }).toBe(1);
    expect(Object.keys(JSON.parse(await visited()).cities[0]).sort()).toEqual(['latitude', 'longitude', 'precisionMeters']);
    expect(JSON.parse(await visited()).cities[0].precisionMeters).toBeGreaterThanOrEqual(10_000);
    expect(await visited()).not.toContain(jerryId);

    const { page: tom } = await bootstrapUser(browsers[1]!, 'Tom', 'Tom Later', undefined, undefined, HOME);
    await tom.locator('[data-testid="chatroom-map-view-btn"]').click();
    const mark = tom.getByTestId('map-visited-city');
    await expect(mark).toHaveCount(1, { timeout: 30_000 });
    await expect(mark).toBeInViewport();
    await expect(tom.locator('[data-testid="map-user-dot-room"]')).toHaveCount(0);
    await mark.click();
    await expect(tom.locator('.chatroom-map-user-legend')).toContainText('Someone has been in this city');
    await expect(tom.locator('#peer-detail-overlay')).toBeHidden();
  });
});
