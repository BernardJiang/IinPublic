/**
 * Step B on the phone route (owner 2026-12-07): someone answers my Talk while my app is closed;
 * my node keeps the match and sends them my Talk's file. Journey body:
 * tests/e2e/journeys/unattended-match-share-journey.ts. Alice's app is a page on her phone node;
 * closing the page leaves the node running.
 */
import { test } from '@playwright/test';
import { unattendedMatchShareJourney } from '../journeys/unattended-match-share-journey';
import type { TestActor } from '../helpers/test-actor';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('The node keeps a match on my Talk with no window open', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('Alice\'s app is closed; Bob matches her Talk and gets its file from her node, once', async ({ browser }) => {
    test.setTimeout(600_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const { timings } = await unattendedMatchShareJourney(actor(alice), actor(bob), {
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
