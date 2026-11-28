/**
 * J-ROW-01 on the phone route (OPEN-121): Bob, on a touch-screen phone, swipes Alice's two Talks in
 * his Talks list, one right (Like) and one left (Pass). His list shows each, and Alice's device
 * decides the Like as a match and both get the conversation. The journey is
 * `journeys/row-gesture-journey.ts`, shared with native-app/44 on real phones.
 */
import { test } from '@playwright/test';
import { rowGestureJourney } from '../journeys/row-gesture-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

test.describe('Row gestures with a finger, seen by the author', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('J-ROW-01: swipe right likes, swipe left passes; the author gets the match', async ({ browser }) => {
    test.setTimeout(300_000);
    alice = await openUser(browser, 'Alice', 'phoneA', { touch: true });
    bob = await openUser(browser, 'Bob', 'phoneB', { touch: true });
    await rowGestureJourney({ id: 'Alice', runtime: 'browser', page: alice.page }, { id: 'Bob', runtime: 'browser', page: bob.page });
  });
});
