/**
 * Renaming on a phone (docs/testing/journey-coverage.md, J-PROFILE-01). Alice changes her name in
 * Settings. Her TechSupport welcome then greets her by the new name, and it stays that way: the
 * welcome is rewritten under the same message id, and the message subscription used to compare
 * ids only, so the list preview went back to the old name about five seconds later (found by
 * native-app/08 and 09 on real phones, 2026-10-15). Bob, on the other phone, sees the new name
 * in the room's member list. The steps are `journeys/profile-support-journey.ts` (native-app/44 runs
 * them on real phones), which also checks the signed TechSupport greeting first (J-SUPPORT-01).
 */
import { test } from '@playwright/test';
import { renameJourney, supportGreetingJourney } from '../journeys/profile-support-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

test.describe('Rename on a phone', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('the welcome greets the new name and keeps it; the other phone sees the new name', async ({ browser }) => {
    test.setTimeout(300_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const [aliceActor, bobActor] = [alice, bob].map((user) => ({ id: user.label, runtime: 'browser' as const, page: user.page }));
    // J-SUPPORT-01 on the phone route: the greeting is written on the phone, signed.
    await supportGreetingJourney(aliceActor!);
    await renameJourney(aliceActor!, bobActor!);
  });
});
