/**
 * J-DM-02 on the phone route (OPEN-121 follow-on, 2026-11-29): Alice on phone A and Bob on phone B
 * match and open their conversation; Bob goes to another tab. Alice's first message lights Bob's
 * inbox badge and his inbox lists her; her second shows Bob a toast, and tapping it opens the
 * conversation with that message. Checked on Bob's screen. The journey body is shared:
 * `journeys/dm-toast-journey.ts`. The web route is stage2/73-dm-arrival-toast-navigation and
 * stage2/78-dm-inbox-affordance.
 */
import { test } from '@playwright/test';
import { dmToastJourney } from '../journeys/dm-toast-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

test.describe('DM toast and inbox: a message from phone A opens on phone B', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('match → Bob on another tab → badge and inbox list Alice → toast opens the conversation', async ({ browser }) => {
    test.setTimeout(300_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const { toastAfterMs } = await dmToastJourney({ id: 'Alice', runtime: 'browser', page: alice.page }, { id: 'Bob', runtime: 'browser', page: bob.page });
    test.info().annotations.push({ type: 'timing', description: `toast ${toastAfterMs} ms after the send` });
  });
});
