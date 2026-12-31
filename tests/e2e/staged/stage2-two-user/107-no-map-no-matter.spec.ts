/**
 * The map is an extra (owner, 2026-12-31: "map feature should not block talk exchange. if map is not available,
 * chatroom list view should be working all the time, it can switch to that view automatically"). Ben opens the map
 * while its service stays silent: Ann's Talk arrives meanwhile, and Ben is shown the list with Ann on it.
 */
import { chromium, type Browser, type Page, type Route } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { createSimpleFlowTalk } from '../../helpers/broadcast-cancellation-helpers';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser, localIncomingClustersIncludeTitle, waitForTabActive } from '../../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';

/* eslint-disable @typescript-eslint/no-explicit-any */
const HOME = { latitude: 37.7694, longitude: -122.48 };
const MAP_SERVICE = 'https://tiles.openfreemap.org/**';
const annOn = (page: Page) => page.locator('[data-testid="nearby-person-row"]').filter({ hasText: 'Ann Map' });
const map = (page: Page) => page.locator('[data-testid="chatroom-map"]');
const openMap = async (page: Page) => {
  await page.click('.nav-btn[data-view="chatrooms"]');
  await waitForTabActive(page, 'chatrooms');
  await page.locator('[data-testid="chatroom-map-view-btn"]').click();
  await expect(map(page)).toBeVisible();
};

test.describe('Without a map', () => {
  let browserAnn: Browser;
  let browserBen: Browser;
  test.beforeAll(async () => {
    browserAnn = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    browserBen = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    await clearGunForStage2Spec();
  });
  test.afterAll(async () => {
    await browserAnn?.close().catch(() => undefined);
    await browserBen?.close().catch(() => undefined);
    await clearGunForStage2Spec();
  });

  test('Talks arrive while the map is waited for, and the list takes its place', async () => {
    test.setTimeout(180_000);
    const [{ page: ann }, { page: ben }] = await Promise.all([
      bootstrapUser(browserAnn, 'Ann', 'Ann Map', undefined, undefined, HOME),
      bootstrapUser(browserBen, 'Ben', 'Ben Map', undefined, undefined, HOME),
    ]);
    await expect(annOn(ben)).toHaveCount(1, { timeout: 60_000 });

    const waiting: Route[] = [];
    await ben.route(MAP_SERVICE, (route) => { waiting.push(route); });
    const title = 'Does anybody need a map';
    await Promise.all([openMap(ben), createSimpleFlowTalk(ann, title)]);
    await expect.poll(() => localIncomingClustersIncludeTitle(ben, title), { timeout: 30_000, intervals: [100] }).toBe(true);
    await expect.poll(() => waiting.length, { timeout: 10_000 }).toBeGreaterThan(0);

    // Nobody touches Ben's screen.
    await expect(map(ben)).toBeHidden({ timeout: 20_000 });
    await expect(annOn(ben)).toBeVisible();
    await expect(ben.getByText('The map is not available right now. Here is the list.')).toBeVisible();

    // The map is offered again, and stays once it can be had.
    await ben.unroute(MAP_SERVICE);
    await Promise.all(waiting.map((route) => route.abort().catch(() => undefined)));
    await ben.route(MAP_SERVICE, (route) => route.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#eef2f7' } }] } }));
    await openMap(ben);
    await expect.poll(() => map(ben).evaluate((element) => Boolean((element as any).__iinpublicMap?.loaded())), { timeout: 20_000 }).toBe(true);
    await ben.waitForTimeout(9_000); // longer than a silent map is given
    await expect(map(ben)).toBeVisible();
  });
});
