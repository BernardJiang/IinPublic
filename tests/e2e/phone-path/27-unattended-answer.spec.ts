/**
 * J-AUTO-04 on the phone route (owner direction 2026-12-06, step 3): the app's node answers a Talk
 * while no window is open. The journey body is shared with native-app/48 (real phones):
 * tests/e2e/journeys/unattended-answer-journey.ts. Here Alice's app is a page on her phone node;
 * closing the page leaves the node running.
 */
import { test } from '@playwright/test';
import { unattendedAnswerJourney } from '../journeys/unattended-answer-journey';
import type { TestActor } from '../helpers/test-actor';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('The node answers with no window open', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('J-AUTO-04: Alice\'s app is closed; her node\'s chatbot answers Bob\'s Talk', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const { timings } = await unattendedAnswerJourney(actor(alice), actor(bob), {
      close: async () => { await alice!.page.close(); },
      reopen: async () => {
        const reopened = await openUser(browser, 'Alice', 'phoneA', { context: alice!.context, ...(alice!.nodeUrl ? { baseUrl: alice!.nodeUrl } : {}) });
        alice = { ...alice!, page: reopened.page };
        return reopened.page;
      },
    });
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });
});
