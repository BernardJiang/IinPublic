/**
 * Erase this device (GUI redesign §11, TODO item J / T11).
 *
 * Single device: the Erase confirm dialog gates the wipe behind a type-`ERASE`
 * input; Cancel leaves everything intact; confirming wipes all storage and
 * reloads to a fresh boot with a new identity and none of the prior data.
 */
import { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { gotoWebApp } from '../../helpers/clear-database';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { afterNav, afterSync, waitForAppReady } from '../../helpers/timing';
import { gunBaseURL, webBaseURL } from '../../helpers/ports';
import { backToSettingsMenu } from '../../helpers/settings-nav';
import { stallHub } from '../../helpers/ui-responsiveness';
import { eraseKeepingId } from '../../journeys/erase-keeping-id-journey';

test.describe('Erase this device', () => {
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  test.beforeEach(async ({ browser }) => {
    await clearGunForStage1Spec();
    context = await browser.newContext({ viewport: { width: 1000, height: 1100 }, deviceScaleFactor: 1 });

    // The new context is empty. A helper that deletes IndexedDB again after
    // localStorage.clear() could mask a production erase failure.
    await context.addInitScript(() => {
      localStorage.setItem('iinpublic_walkthrough_seen', 'true');
      localStorage.setItem('iinpublic_starter_contacts_disabled', 'true');
    });
    page = await context.newPage();
    await gotoWebApp(page, webBaseURL());
  });

  test.afterEach(async () => {
    await context?.close().catch(() => {});
    await clearGunForStage1Spec();
  });

  test('a second open tab prevents erasing under a running identity, then retry succeeds', async () => {
    const p = page!;
    const other = await context!.newPage();
    await gotoWebApp(other, webBaseURL());
    const user = (tab: Page) => tab.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id);
    const before = await user(other);
    expect(await user(p)).toBe(before);
    await p.locator('.nav-btn[data-view="settings"]').click();
    await backToSettingsMenu(p);
    await p.getByTestId('settings-erase-device-btn').click();
    await p.getByTestId('erase-choice-all').check();
    await p.getByTestId('erase-confirm-input').fill('ERASE');
    await p.getByTestId('erase-device-btn').click();
    await expect(p.getByRole('alert').filter({ hasText: 'other IinPublic tabs' })).toBeVisible({ timeout: 5000 });
    expect(await user(other)).toBe(before);
    expect(await user(p)).toBe(before);
    await other.close();
    await p.getByTestId('erase-choice-all').check();
    await p.getByTestId('erase-confirm-input').fill('ERASE');
    await Promise.all([
      p.waitForEvent('framenavigated', { predicate: (frame) => frame === p.mainFrame(), timeout: 30_000 }),
      p.getByTestId('erase-device-btn').click(),
    ]);
    await waitForAppReady(p, 30_000);
    expect(await user(p)).not.toBe(before);
  });

  test('"Erase everything" takes my answers, tags and my place in Nearby off the server', async () => {
    const p = page!;
    const me = await p.evaluate(async () => {
      const app = (window as any).__iinpublic_app.getApp();
      await app.userService.updateProfileFoundation(app.currentUser.id, {
        languages: ['en'], interests: [{ tag: 'bird-watching', weight: 5 }],
        profile: [{ id: 'p1', question: 'Hobby', answer: 'Watching herons', isPublic: true }],
      }, app.currentUser);
      return { id: app.currentUser.id as string, name: app.currentUser.stageName as string };
    });
    const onServer = async () => JSON.stringify(await (await fetch(`${gunBaseURL()}/api/users/${me.id}`)).json());
    await expect.poll(onServer, { timeout: 20_000 }).toContain('Watching herons');
    expect(await onServer()).toContain('bird-watching');
    const online = async () => Number((await (await fetch(`${gunBaseURL()}/api/nearby/v3/stats`)).json()).online);
    await expect.poll(online, { timeout: 20_000, message: 'I am in Nearby' }).toBeGreaterThan(0);
    const before = await online();

    await p.locator('.nav-btn[data-view="settings"]').click();
    await backToSettingsMenu(p);
    await p.getByTestId('settings-erase-device-btn').click();
    await p.getByTestId('erase-choice-all').check();
    await p.getByTestId('erase-confirm-input').fill('ERASE');
    await Promise.all([
      p.waitForEvent('framenavigated', { predicate: (frame) => frame === p.mainFrame(), timeout: 30_000 }),
      p.getByTestId('erase-device-btn').click(),
    ]);
    await waitForAppReady(p, 30_000);
    const now = await onServer();
    expect(now).not.toContain('Watching herons');
    expect(now).not.toContain('bird-watching');

    // The next person here is there alone: my old self is not introduced to them.
    await expect.poll(() => p.evaluate(() => !!(window as any).__iinpublic_app.getApp().nearbyV3?.service?.ownCard), { timeout: 20_000 }).toBe(true);
    await afterSync();
    expect(await online()).toBe(before);
    expect(await p.evaluate((id) => (window as any).__iinpublic_app.getApp().nearbyV3.service.list?.entries().some((entry: any) => entry.card.userId === id) ?? false, me.id)).toBe(false);
  });

  test('"keep my ID" works while the server does not answer, which drops my answers once it is back', async () => {
    const p = page!;
    const id = await p.evaluate(async () => {
      const app = (window as any).__iinpublic_app.getApp();
      await app.userService.updateProfileFoundation(app.currentUser.id, {
        languages: ['en'], interests: [], profile: [{ id: 'p1', question: 'Hobby', answer: 'Watching herons', isPublic: true }],
      }, app.currentUser);
      return app.currentUser.id as string;
    });
    const onServer = async () => (await fetch(`${gunBaseURL()}/api/users/${id}`)).text();
    await expect.poll(onServer, { timeout: 20_000 }).toContain('Watching herons');
    const silent = await stallHub(p);
    await eraseKeepingId(p);
    expect(silent.intercepted()).toBeGreaterThan(0);
    expect(await p.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id)).toBe(id);
    await silent.clear();
    await expect.poll(onServer, { timeout: 60_000 }).not.toContain('Watching herons');
  });

  test('typed-confirm gate, cancel intact, wipe verified, fresh identity', async () => {
    const p = page!;

    // Establish an identity + a marker we can check for after the wipe.
    const idBefore = await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || '');
    expect(idBefore).not.toEqual('');
    await p.evaluate(async () => {
      localStorage.setItem('iinpublic_test_marker', 'present');
      const bridge = (window as any).__iinpublic_app.getApp().gunService.getBridge();
      await bridge.core({ name: 'private.put', key: 'erase-test-marker', value: 'present' });
    });
    const marker = () => p.evaluate(() => (window as any).__iinpublic_app.getApp().gunService.getBridge()
      .core({ name: 'private.get', key: 'erase-test-marker' }));
    expect(await marker()).toBe('present');

    await p.locator('.nav-btn[data-view="settings"]').click();
    await afterNav();
    await backToSettingsMenu(p);
    await p.waitForSelector('[data-testid="settings-erase-device-btn"]');

    // Open the dialog; the erase button is disabled until the confirm word matches.
    await p.locator('[data-testid="settings-erase-device-btn"]').click();
    await afterNav();
    await expect(p.locator('[data-testid="erase-device-modal"]')).toBeVisible();
    await expect(p.locator('[data-testid="erase-device-btn"]')).toBeDisabled();
    await p.getByTestId('erase-choice-all').check();
    await p.fill('[data-testid="erase-confirm-input"]', 'WRONG');
    await expect(p.locator('[data-testid="erase-device-btn"]')).toBeDisabled();
    await p.getByTestId('erase-choice-all').check();
    await p.fill('[data-testid="erase-confirm-input"]', 'ERASE');
    await expect(p.locator('[data-testid="erase-device-btn"]')).toBeEnabled();

    // Cancel leaves everything intact.
    await p.locator('#erase-cancel-btn').click();
    await afterSync();
    await expect(p.locator('[data-testid="erase-device-modal"]')).toHaveCount(0);
    expect(await p.evaluate(() => localStorage.getItem('iinpublic_test_marker'))).toBe('present');
    expect(await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || '')).toBe(idBefore);

    expect(await marker()).toBe('present');

    // Confirm the wipe → storage cleared + reload to fresh boot.
    await p.locator('[data-testid="settings-erase-device-btn"]').click();
    await afterNav();
    await p.getByTestId('erase-choice-all').check();
    await p.fill('[data-testid="erase-confirm-input"]', 'ERASE');
    // Wait for the navigation triggered by the asynchronous erase. The old
    // document is already loaded and still has a valid user until navigation.
    await Promise.all([
      p.waitForEvent('framenavigated', { predicate: (frame) => frame === p.mainFrame(), timeout: 30_000 }),
      p.locator('[data-testid="erase-device-btn"]').click(),
    ]);
    await p.waitForLoadState('load');
    await waitForAppReady(p, 30_000);

    // The prior marker is gone and a new identity exists.
    expect(await p.evaluate(() => localStorage.getItem('iinpublic_test_marker'))).toBeNull();
    const idAfter = await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || '');
    expect(idAfter).not.toEqual(idBefore);
    expect(await marker()).toBeNull();

    await p.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.()).catch(() => {});
  });
});
