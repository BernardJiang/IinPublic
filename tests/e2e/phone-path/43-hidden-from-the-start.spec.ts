/**
 * Somebody who is hidden ("Quiet now", "Hide me") stays hidden while the app starts (BUG-19). The page chose its
 * room before it had read the quiet settings, so at every start it joined Nearby for some seconds: on the first
 * field walk the phone announced itself to a person there. Seen from the other person's side.
 */
import * as fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { openSettingsSection, SETTINGS_SECTION } from '../helpers/settings-nav';
import { closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/* eslint-disable @typescript-eslint/no-explicit-any */
const nearbyIds = (page: Page): Promise<string[]> => page.evaluate(() =>
  ((window as any).__iinpublic_app.getApp().nearbyV3?.service.entries() ?? []).map((entry: any) => entry.card.userId));

/** From now on Bob's page notes everyone who is in his Nearby list, however briefly. */
const noteEveryoneSeen = (page: Page): Promise<void> => page.evaluate(() => {
  const win = window as any;
  win.__seen = new Set<string>();
  win.__seenTimer = setInterval(() => {
    for (const entry of win.__iinpublic_app.getApp().nearbyV3?.service.entries() ?? []) win.__seen.add(entry.card.userId);
  }, 50);
});
const everyoneSeen = (page: Page): Promise<string[]> => page.evaluate(() => [...(window as any).__seen]);

/** Runs before the app: notes every room and Nearby point this page takes while it starts. */
const noteMyStart = (): void => {
  const win = window as any;
  win.__inNearby = 0;
  setInterval(() => {
    const app = win.__iinpublic_app?.getApp?.();
    if (app?.currentUser && app.nearbyPosition?.()) win.__inNearby += 1;
  }, 5);
};

async function hideMe(page: Page): Promise<void> {
  await page.click('.nav-btn[data-view="settings"]');
  await openSettingsSection(page, SETTINGS_SECTION.quiet);
  await page.locator('#settings-quiet-action').selectOption('hide');
  await page.locator('#settings-quiet-now').check();
}

test.describe('Hidden from the first moment of a start', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dataDir = specDataDir('tunnel', PHONE_PATH_SPEC_PORTS.tunnelPhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  for (const onPhone of [true, false]) {
    test(onPhone ? 'on a phone whose app was stopped' : 'in a browser', async ({ browser }) => {
      test.setTimeout(240_000);
      if (onPhone) phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.tunnelPhone, PHONE_PATH_PORTS.hub, dataDir);
      const open = (context?: JourneyUser['context']) => openUser(browser, 'Alice', onPhone ? 'phoneA' : 'hub', {
        ...(phone ? { baseUrl: phone.url } : {}), ...(context ? { context, initScript: noteMyStart } : {}),
      });
      alice = await open();
      const aliceId = await userId(alice.page);
      await hideMe(alice.page);
      await expect.poll(() => alice!.page.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyPosition()), { timeout: 15_000 }).toBeNull();
      // Bob comes after that: whoever already had her card keeps it for some minutes (design §3.5).
      await alice.page.waitForTimeout(2_000);
      bob = await openUser(browser, 'Bob', 'hub');
      await noteEveryoneSeen(bob.page);

      const { context } = alice;
      for (let start = 0; start < 2; start += 1) {
        await alice.page.close();
        if (phone) {
          await phone.kill();
          phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.tunnelPhone, PHONE_PATH_PORTS.hub, dataDir);
        }
        alice = await open(context);
        expect(await userId(alice.page)).toBe(aliceId);
        await alice.page.waitForTimeout(12_000); // long enough for the other side to be told
        expect(await alice.page.evaluate(() => (window as any).__inNearby), 'the page had a Nearby point while it started').toBe(0);
      }
      expect(await everyoneSeen(bob.page), 'Bob saw me while my app started').not.toContain(aliceId);

      await alice.page.click('.nav-btn[data-view="settings"]');
      await openSettingsSection(alice.page, SETTINGS_SECTION.quiet);
      await alice.page.locator('#settings-quiet-now').uncheck();
      await expect.poll(() => nearbyIds(bob!.page), { timeout: 60_000, message: 'visible again once quiet is off' }).toContain(aliceId);
    });
  }
});
