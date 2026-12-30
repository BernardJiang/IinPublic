/**
 * Two phones next to each other find each other whatever point they publish (NEAR-1, owner 2026-12-28). There is
 * no internet. Alice's card says San Francisco. Bob's tablet has no GPS chip and still says Chicago. They
 * are on the same Wi-Fi: each is on the other's Nearby list, and Alice's Talk reaches Bob and his reaches her.
 * Bob is marked as a Traveler for having no GPS, Alice is not (owner rule, 2026-12-28); nothing on the screen says how they were found, and once Bob hides his phone answers no visit any more.
 */
import * as fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { openSettingsSection, SETTINGS_SECTION } from '../helpers/settings-nav';
import { everyoneListsEveryone, ringTalkJourney, type NearbyParticipant } from '../journeys/nearby-ring-journey';
import { androidBridgeInPage, noGpsInPage, OneWifi, privateAddress } from './fake-android-radio';
import { closeUsers, openUser, specDataDir, stageName, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/* eslint-disable @typescript-eslint/no-explicit-any */
const SAN_FRANCISCO = { latitude: 37.7694, longitude: -122.4862 };
const CHICAGO = { latitude: 41.8781, longitude: -87.6298 };

const cardOf = (page: Page, id: string): Promise<any> => page.evaluate((wanted) =>
  (window as any).__iinpublic_app.getApp().nearbyV3?.service.entries().find((entry: any) => entry.card.userId === wanted)?.card ?? null, id);

test.describe('Close by without internet', () => {
  const address = privateAddress();
  test.skip(!address, 'this computer is on no private network');
  let users: JourneyUser[] = [];
  let phones: SpecPhoneNode[] = [];
  let wifi: OneWifi | undefined;
  const dirs = ['offline', 'tunnel'].map((name, index) => ({ name, port: [PHONE_PATH_SPEC_PORTS.offlinePhone, PHONE_PATH_SPEC_PORTS.tunnelPhone][index]! }));

  test.afterEach(async () => {
    await closeUsers(...users);
    await wifi?.leave();
    for (const phone of phones) await phone.stop();
    users = [];
    phones = [];
    for (const { name, port } of dirs) fs.rmSync(specDataDir(name, port), { recursive: true, force: true });
  });

  test('phones on one Wi-Fi list each other although their points are far apart', async ({ browser }) => {
    test.setTimeout(300_000);
    expect(PHONE_PATH_PORTS.hub).not.toBe(PHONE_PATH_SPEC_PORTS.deadHub);
    wifi = new OneWifi(address!);
    for (const { name, port } of dirs) phones.push(await startPhoneNode(port, PHONE_PATH_SPEC_PORTS.deadHub, specDataDir(name, port)));
    const [alicePhone, bobPhone] = phones as [SpecPhoneNode, SpecPhoneNode];
    const alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: alicePhone.url, coords: SAN_FRANCISCO, initScript: androidBridgeInPage });
    users.push(alice);
    const bob = await openUser(browser, 'Bob', 'phoneB', { baseUrl: bobPhone.url, coords: CHICAGO, initScript: [androidBridgeInPage, noGpsInPage] });
    users.push(bob);
    const people: NearbyParticipant[] = [];
    for (const user of users) {
      const actor: TestActor = { id: user.label, runtime: 'browser', page: user.page };
      people.push({ actor, userId: await userId(user.page), stageName: await stageName(user.page) });
    }
    const together = Date.now();
    for (const phone of phones) wifi.join(phone);
    await everyoneListsEveryone(people);
    test.info().annotations.push({ type: 'timing', description: `on each other's list after ${Date.now() - together} ms` });

    const deliveryMs = await ringTalkJourney(people, `close-by-${Date.now()}`);
    test.info().annotations.push({ type: 'timing', description: `delivery ms: ${deliveryMs.join(', ')}` });

    // On the screen Bob is marked for having no GPS and Alice is not, however they were found.
    await alice.page.click('.nav-btn[data-view="chatrooms"]');
    await bob.page.click('.nav-btn[data-view="chatrooms"]');
    const row = (page: Page, person: NearbyParticipant) => page.locator(`[data-testid="nearby-person-row"][data-user-id="${person.userId}"]`);
    await expect(row(alice.page, people[1]!).locator('.chatroom-member-traveler-badge')).toHaveCount(1);
    await expect(row(bob.page, people[0]!)).toHaveCount(1);
    await expect(row(bob.page, people[0]!).locator('.chatroom-member-traveler-badge')).toHaveCount(0);
    expect(await alice.page.locator('body').innerText()).not.toMatch(/close by|next to you|same Wi-?Fi/i);

    // Bob hides: his phone tells the phones around him nothing any more.
    const visit = async (): Promise<number> => (await fetch(`${bobPhone.url.replace('127.0.0.1', address!)}/api/local/card`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ card: aliceCard }),
    })).status;
    const aliceCard = await cardOf(bob.page, people[0]!.userId);
    expect(aliceCard?.userId).toBe(people[0]!.userId);
    expect(await visit()).toBe(200);
    await bob.page.click('.nav-btn[data-view="settings"]');
    await openSettingsSection(bob.page, SETTINGS_SECTION.quiet);
    await bob.page.locator('#settings-quiet-action').selectOption('hide');
    await bob.page.locator('#settings-quiet-now').check();
    await expect.poll(visit, { timeout: 30_000, intervals: [12_000] }).toBe(404);
  });
});
