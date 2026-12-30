/**
 * "Erase my data, keep my ID" with the data in a phone's node (J-ERASE-02, FEAT-14): the node empties its
 * store on the disk and keeps only where its logs with the others stood. The journey is
 * `journeys/erase-keeping-id-journey.ts`, shared with stage2/105 (two browsers).
 */
import { test } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { blockedStaysBlockedJourney, eraseKeepingIdJourney } from '../journeys/erase-keeping-id-journey';
import { closeUsers, JOURNEY_COORDS, openUser, pinLocation, resetPhonePath, type JourneyUser } from './phone-path-helpers';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('Erase my data, keep my ID', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => { await resetPhonePath(request); });
  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('her phone starts empty, and to her friend she is the same person', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    await eraseKeepingIdJourney(actor(alice), actor(bob), { started: (page) => pinLocation(page, JOURNEY_COORDS) });
  });

  test('whom she blocked stays blocked', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    await blockedStaysBlockedJourney(actor(alice), actor(bob), { started: (page) => pinLocation(page, JOURNEY_COORDS) });
  });
});
