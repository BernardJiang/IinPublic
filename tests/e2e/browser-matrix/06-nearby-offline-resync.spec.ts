import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { gotoWebApp } from '../helpers/clear-database';
import { attachFilteredConsoleLog } from '../helpers/e2e-console';
import { clearGunForStage2Spec } from '../helpers/e2e-stage-pipeline';
import { expect, test } from '../helpers/fixtures';
import { webAppURLStableChatroom } from '../helpers/ports';
import { openSettingsSection, SETTINGS_SECTION } from '../helpers/settings-nav';
import { bootstrapUser, pinStableE2eLocation } from '../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../helpers/webrtc-chromium';
import { everyoneListsEveryone, offlineResyncJourney, type NearbyParticipant } from '../journeys/nearby-ring-journey';

const identity = (page: Page) => page.evaluate(() =>
  (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || '');

test('J-NEARBY-05: a Talk sent to a disconnected browser arrives after it returns', async () => {
  test.setTimeout(420_000);
  await clearGunForStage2Spec();
  const profile = await mkdtemp(join(tmpdir(), 'iinpublic-offline-browser-'));
  const browsers: Browser[] = [];
  const options = { headless: process.env.PW_HEADED !== '1', args: WEBRTC_CHROMIUM_ARGS };
  const appUrl = webAppURLStableChatroom();
  const location = { latitude: 32.7157, longitude: -117.1611, accuracy: 10 };
  let bobContext: BrowserContext | undefined;

  const openBob = async (label: string) => {
    bobContext = await chromium.launchPersistentContext(profile, {
      ...options,
      viewport: { width: 640, height: 1000 },
      geolocation: location,
      permissions: ['geolocation'],
    });
    await bobContext.addInitScript((fix) => { (window as any).__test_location = fix; }, location);
    const page = bobContext.pages()[0] ?? await bobContext.newPage();
    attachFilteredConsoleLog(page, label);
    await gotoWebApp(page, appUrl, 30_000);
    return page;
  };

  try {
    const people: NearbyParticipant[] = [];
    for (const name of ['Adam', 'Eve']) {
      const browser = await chromium.launch(options);
      browsers.push(browser);
      const { page } = await bootstrapUser(browser, name, name, 30_000);
      people.push({ actor: { id: name, runtime: 'browser', page }, userId: await identity(page), stageName: name });
    }
    const [author] = people;
    let page = await openBob('Bob');
    await page.locator('.nav-btn[data-view="settings"]').click();
    await openSettingsSection(page, SETTINGS_SECTION.profile);
    const stageName = page.locator('#settings-stage-name-input');
    await stageName.fill('Bob');
    await stageName.blur();
    await expect(page.getByTestId('user-stage-name')).toHaveText('Bob');
    await pinStableE2eLocation(page, location);
    const bobId = await identity(page);
    const authorOwesBob = () => author.actor.page.evaluate((id) =>
      (window as any).__iinpublic_app?.getApp?.()?.graphOwedPeers?.includes(id), bobId);

    const bob: NearbyParticipant = {
      actor: {
        id: 'Bob',
        runtime: 'browser',
        get page() { return page; },
        async setOffline(offline) {
          if (offline) {
            // Closing this persistent context exits Bob's browser, including all WebRTC links.
            await test.step('Disconnect Bob’s browser', async () => {
              await expect.poll(authorOwesBob, { timeout: 30_000 }).toBe(false);
              await bobContext!.close();
              bobContext = undefined;
              expect(page.isClosed()).toBe(true);
            });
          } else {
            await test.step('Reopen Bob’s browser and verify the same identity', async () => {
              await expect.poll(authorOwesBob, { timeout: 30_000 }).toBe(true);
              page = await openBob('Bob returning');
              expect(await identity(page)).toBe(bobId);
              await pinStableE2eLocation(page, location);
            });
          }
        },
      },
      userId: bobId,
      stageName: 'Bob',
    };
    people.push(bob);
    await everyoneListsEveryone(people);
    await offlineResyncJourney(people, bob, 'browser-resync-' + Date.now());
    await expect.poll(authorOwesBob, { timeout: 30_000 }).toBe(false);
  } finally {
    await Promise.allSettled([bobContext?.close(), ...browsers.map((browser) => browser.close())]);
    await rm(profile, { recursive: true, force: true });
  }
});
