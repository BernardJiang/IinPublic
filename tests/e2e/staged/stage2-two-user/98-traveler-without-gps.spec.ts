/**
 * Who is a normal user and who is a Traveler ✈ (owner rule, 2026-12-28): a normal user has real GPS and stays at it.
 * Somebody at a point they chose, or on a device without GPS, is marked for everybody, also right next to me.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { expectMarkOnAvatar } from '../../helpers/avatar-mark';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser, waitForTabActive } from '../../helpers/talks-matching-flow';
import { openSettingsSection, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';

/* eslint-disable @typescript-eslint/no-explicit-any */
const HOME = { latitude: 37.7694, longitude: -122.48 };
const card = (page: Page) => page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service?.card?.() ?? null);
/** How `page` lists the person: 'traveler', 'normal', or null while not listed. */
const listed = async (page: Page, name: string): Promise<string | null> => {
  const row = page.locator('[data-testid="nearby-person-row"]').filter({ hasText: name });
  if (await row.count() !== 1) return null;
  return await row.locator('.chatroom-member-traveler-badge').count() ? 'traveler' : 'normal';
};
const openLocationSettings = async (page: Page) => {
  await page.click('.nav-btn[data-view="settings"]');
  await waitForTabActive(page, 'settings');
  await openSettingsSection(page, SETTINGS_SECTION.distanceHome);
};
const openNearby = async (page: Page) => {
  await page.click('.nav-btn[data-view="chatrooms"]');
  await waitForTabActive(page, 'chatrooms');
};

test.describe('Traveler mark: real GPS or not', () => {
  let browserAnn: Browser;
  let browserBen: Browser;

  test.beforeAll(async () => {
    browserAnn = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    browserBen = await chromium.launch({ headless, args: WEBRTC_CHROMIUM_ARGS });
    await clearGunForStage2Spec();
  });

  test.afterAll(async () => {
    await browserAnn?.close().catch(() => {});
    await browserBen?.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('a device without GPS is marked where it stands; one with GPS only while it is somewhere else', async () => {
    test.setTimeout(180_000);
    const { page: ann } = await bootstrapUser(browserAnn, 'Ann', 'Ann Gps', undefined, undefined, HOME);
    const { page: ben } = await bootstrapUser(browserBen, 'Ben', 'Ben Tablet', undefined, undefined, { ...HOME, accuracy: 30, gps: false });

    // Ann sees Ben marked, Ben sees Ann unmarked, and Ben's own row says it too.
    await expect.poll(() => listed(ann, 'Ben Tablet'), { timeout: 60_000 }).toBe('traveler');
    await expect.poll(() => listed(ben, 'Ann Gps'), { timeout: 60_000 }).toBe('normal');
    const ownMark = '[data-testid="nearby-self-row"]:visible .chatroom-member-traveler-badge';
    await expect(ben.locator(ownMark)).toHaveCount(1);
    await expect(ann.locator(ownMark)).toHaveCount(0);
    // A tiny airplane on the avatar's top-right corner, partly over it.
    await expectMarkOnAvatar(ann.locator('[data-testid="nearby-person-row"]'), '✈');
    await expectMarkOnAvatar(ben.locator('[data-testid="nearby-self-row"]:visible'), '✈');
    // Only the mark: Ben still stands where his device is, in the same square as Ann.
    expect((await card(ben)).point).toEqual((await card(ann)).point);
    await openLocationSettings(ben);
    await expect(ben.locator('[data-testid="settings-location-source"]')).toContainText('Estimated without GPS');
    await expect(ben.locator('[data-testid="settings-location-source-resident"]')).toBeChecked();

    // Ann picks another point: marked for Ben. Back at her own location: a normal user again.
    await openLocationSettings(ann);
    await expect(ann.locator('[data-testid="settings-location-source"]')).toContainText('Resident: my device location');
    await ann.locator('[data-testid="settings-location-source-traveler"]').check();
    await ann.locator('[data-testid="encounter-location-lat"]').fill('51.50135');
    await ann.locator('[data-testid="encounter-location-lng"]').fill('-0.14189');
    await ann.locator('[data-testid="encounter-location-confirm"]').click();
    await openNearby(ben);
    await expect.poll(() => listed(ben, 'Ann Gps'), { timeout: 60_000 }).toBe('traveler');
    await openLocationSettings(ann);
    await ann.locator('[data-testid="settings-location-source-resident"]').check();
    await expect.poll(() => listed(ben, 'Ann Gps'), { timeout: 60_000 }).toBe('normal');
  });
});
