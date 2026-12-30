/**
 * The simplified location model (docs/design/nearby-and-place-chatrooms.md §2, §3.5):
 * Resident (blurred GPS) or Traveler ✈ (chosen point), one area size, quiet places with
 * Blur me more / Hide me, the Talk audience in Talk Behavior, and one distance unit.
 */
import { recordIn } from '../../helpers/own-word';
import { BrowserContext, Page, Request } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { injectIdbClear, gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { gunBaseURL, webBaseURL } from '../../helpers/ports';
import { openSettingsSection, backToSettingsMenu, SETTINGS_SECTION } from '../../helpers/settings-nav';
import { waitForTabActive } from '../../helpers/talks-matching-flow';

const CONTACTS_SCOPE = 'local_contacts_only_v1';

test.describe('Location model settings', () => {
  let context: BrowserContext | undefined;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: 900, height: 1100 } });
    page = await context.newPage();
    await injectIdbClear(page);
    await gotoWebApp(page, webBaseURL());
    await expect.poll(() => roomOf(), { timeout: 60_000 }).toMatch(/^nearby-v3$/);
  });

  test.afterAll(async () => {
    await page?.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {});
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  const roomOf = () => page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentChatroomId || ''));
  const effectiveMode = () => page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.effectiveNearbyMode?.());
  const traveler = () => page.evaluate(() => !!(window as any).__iinpublic_app?.getApp?.()?.appearsAsTraveler?.());
  /** What the hub tells anyone who asks for me. */
  const regionAtHub = async (): Promise<string | undefined> => {
    const id = await page.evaluate(() => localStorage.getItem('iinpublic_user_id'));
    const answer = await fetch(`${gunBaseURL()}/api/users/${id}`);
    return answer.ok ? ((await answer.json()) as { location?: { region?: string } }).location?.region : undefined;
  };
  const openLocation = async () => {
    await page.click('.nav-btn[data-view="settings"]');
    await waitForTabActive(page, 'settings');
    await openSettingsSection(page, SETTINGS_SECTION.distanceHome);
  };

  const openQuiet = async () => {
    await page.click('.nav-btn[data-view="settings"]');
    await waitForTabActive(page, 'settings');
    await openSettingsSection(page, SETTINGS_SECTION.quiet);
  };

  test('Resident by default: area sizes only, quiet places, no distance filter', async () => {
    await openLocation();
    await expect(page.locator('[data-testid="settings-location-source-resident"]')).toBeChecked();
    const area = page.locator('#settings-nearby-privacy-mode');
    await expect(area.locator('option')).toHaveText([/Close nearby/, /Neighborhood/, /Part of town/, /Citywide/, /Regional/]);
    await expect(area).toHaveValue('district');
    await expect(page.locator('#settings-min-distance')).toHaveCount(0);
    expect(await traveler()).toBe(false);
    await backToSettingsMenu(page);
    await openQuiet();
    await expect(page.locator('[data-testid="settings-quiet-add"]')).toBeVisible();
    await expect(page.locator('[data-testid="settings-quiet-times"]')).toBeVisible();
    await backToSettingsMenu(page);
  });

  // BUG-36: a new account stood at the hub with a fixed square of about 1 km, whatever size was chosen.
  test('the hub never holds a finer square than the one I chose, also while hidden and after a restart', async () => {
    await expect.poll(regionAtHub, { timeout: 30_000 }).toMatch(/^cell_.*_3000$/);
    await openLocation();
    await page.locator('#settings-nearby-privacy-mode').selectOption('citywide');
    await expect.poll(regionAtHub, { timeout: 30_000 }).toMatch(/^cell_.*_10000$/);
    await page.locator('#settings-nearby-privacy-mode').selectOption('district');
    await expect.poll(regionAtHub, { timeout: 30_000 }).toMatch(/^cell_.*_3000$/);
    await backToSettingsMenu(page);

    await openQuiet();
    await page.locator('[data-testid="settings-quiet-action"]').selectOption('hide');
    await page.locator('[data-testid="settings-quiet-now"]').check();
    await expect.poll(regionAtHub, { timeout: 30_000 }).toBe('');
    // Every record the page sends while it starts, not only what the hub shows in the end.
    const sent: string[] = [];
    const onRequest = (request: Request) => {
      if (request.method() !== 'POST' || !request.url().endsWith('/api/users')) return;
      sent.push(String(recordIn<{ location?: { region?: string } }>(request.postDataJSON()).location?.region));
    };
    page.on('request', onRequest);
    await page.reload();
    await expect.poll(roomOf, { timeout: 60_000 }).toBe(CONTACTS_SCOPE);
    await expect.poll(() => sent.length, { timeout: 30_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(3_000);
    page.off('request', onRequest);
    expect([...new Set(sent)]).toEqual(['']);
    expect(await regionAtHub()).toBe('');

    await openQuiet();
    await page.locator('[data-testid="settings-quiet-now"]').uncheck();
    await page.locator('[data-testid="settings-quiet-action"]').selectOption('blur');
    await expect.poll(regionAtHub, { timeout: 30_000 }).toMatch(/^cell_.*_3000$/);
    await backToSettingsMenu(page);
  });

  test('Quiet now blurs to Regional by default, Hide me leaves Nearby, and turning it off returns', async () => {
    await openQuiet();
    await page.locator('[data-testid="settings-quiet-now"]').check();
    await expect.poll(effectiveMode, { timeout: 15_000 }).toBe('regional');
    await expect.poll(roomOf, { timeout: 30_000 }).toMatch(/^nearby-v3$/);

    await page.locator('[data-testid="settings-quiet-action"]').selectOption('hide');
    await expect.poll(effectiveMode, { timeout: 15_000 }).toBe('contacts-only');
    await expect.poll(roomOf, { timeout: 30_000 }).toBe(CONTACTS_SCOPE);

    await page.locator('[data-testid="settings-quiet-now"]').uncheck();
    await expect.poll(effectiveMode, { timeout: 15_000 }).toBe('district');
    await expect.poll(roomOf, { timeout: 30_000 }).toMatch(/^nearby-v3$/);
    await backToSettingsMenu(page);
  });

  test('Traveler ✈: no GPS; a random point (still on the map) until one is chosen, then Nearby there', async () => {
    await openLocation();
    await page.locator('[data-testid="settings-location-source-traveler"]').check();
    await expect(page.locator('[data-testid="settings-encounter-location"]')).toBeVisible({ timeout: 15_000 });
    // A Traveler has quiet times but no quiet places: their GPS is not used.
    await expect(page.locator('[data-testid="settings-quiet-add"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="settings-quiet-times"]')).toHaveCount(1);
    // No point yet: placed at random as a Traveler (never Contacts only), and asked to pick one.
    await expect(page.locator('[data-testid="encounter-location-modal"]')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('iinpublic_encounter_location_v1') || '{}').auto))
      .toBe(true);
    await expect.poll(roomOf, { timeout: 30_000 }).toMatch(/^nearby-v3$/);
    expect(await roomOf()).not.toBe(CONTACTS_SCOPE);
    expect(await traveler()).toBe(true);

    await page.locator('[data-testid="encounter-location-lat"]').fill('51.50135');
    await page.locator('[data-testid="encounter-location-lng"]').fill('-0.14189');
    await page.locator('[data-testid="encounter-location-confirm"]').click();
    await expect.poll(roomOf, { timeout: 30_000 }).toMatch(/^nearby-v3$/);
    expect(await traveler()).toBe(true);

    // Back to Resident: GPS (the test location) again, no longer a Traveler.
    await openLocation();
    await page.locator('[data-testid="settings-location-source-resident"]').check();
    await expect.poll(traveler, { timeout: 15_000 }).toBe(false);
    await backToSettingsMenu(page);
  });

  test('Talk audience lives in Talk Behavior; one distance unit across Settings', async () => {
    await openSettingsSection(page, SETTINGS_SECTION.talkBehavior);
    await expect(page.locator('[data-testid="settings-talk-audience-everyone"]')).toBeChecked();
    await page.locator('[data-testid="settings-talk-audience-residents"]').check();
    await expect.poll(() => page.evaluate(() => JSON.parse((((window as any).__iinpublic_collection?.('appData') ?? {})['iinpublic_talk_intake_filters'] ?? null) || '{}').residentsOnlyTalks))
      .toBe(true);
    await backToSettingsMenu(page);

    await openSettingsSection(page, SETTINGS_SECTION.appearance);
    await page.locator('[data-testid="settings-distance-unit"]').selectOption('mi');
    await openLocation();
    await expect(page.locator('#settings-nearby-privacy-mode option[value="regional"]')).toContainText('mi');
    await expect(page.locator('#settings-nearby-privacy-mode option[value="regional"]')).not.toContainText('km');
  });
});
