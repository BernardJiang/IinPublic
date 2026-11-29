/**
 * Place journey across two phones (docs/testing/journey-coverage.md, J-PLACE-*).
 *
 * Alice on phone A creates a Place. Bob on phone B — a different embedded node, so the only way
 * he can learn about it is through the hub — finds it in his list, enters it, and both see each
 * other. Both leave; the empty Place is still listed for Bob and for Carol, a plain web user on
 * the hub, and Bob can enter it again. The map must show the Place marker for both a phone and a
 * plain web viewer. Each step is checked on the OTHER user's screen or in the hub's own data,
 * never only on the screen of the person who acted.
 *
 * Bugs this would have caught (2026-10-13): Place creation threw on phones (no WebCrypto); phone
 * Places stayed on the phone and never reached the hub; empty Places were hidden so nobody could
 * enter them; the relay gave up on the hub's slow empty-room member read.
 */
import { test } from '@playwright/test';
import { placeJourney } from '../journeys/place-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';
import { phonePathURL } from './phone-path-ports';

test.describe('Place journey: phone A creates, phone B and a web user find and enter it', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let carol: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob, carol);
    alice = bob = carol = undefined;
  });

  test('create → found by others → enter → see each other → leave → still findable', async ({ browser, request }) => {
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    await placeJourney({
      request,
      hubUrl: phonePathURL('hub'),
      creator: alice.page,
      finder: bob.page,
      // Carol is a plain web user on the hub (J-PLACE-06).
      openLateViewer: async () => (carol = await openUser(browser, 'Carol', 'hub')).page,
    });
  });
});
