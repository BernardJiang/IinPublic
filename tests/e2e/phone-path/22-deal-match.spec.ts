/**
 * J-DEAL-01 on the phone route (OPEN-121 follow-on, 2026-11-29): Adam on phone A buys an iPhone
 * ($500–600) and sells a notebook ($300–400); Eve on phone B is the mirror image with overlapping,
 * not equal, ranges. Both turn the chatbot on; only Adam broadcasts. Each phone's node core
 * answers the built-in price questions and matches, and both end with exactly one conversation,
 * with each other. The journey body is shared: `journeys/deal-journey.ts` (its Talk-building
 * steps are also the web spec stage2/87-price-overlap-buy-sell-match's).
 */
import { test } from '@playwright/test';
import { dealJourney } from '../journeys/deal-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

test.describe('Deal: overlapping buy/sell prices match across two phones', () => {
  let adam: JourneyUser | undefined;
  let eve: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(adam, eve);
    adam = eve = undefined;
  });

  test('buy and sell Talks with overlapping prices open one conversation on both phones', async ({ browser }) => {
    test.setTimeout(300_000);
    adam = await openUser(browser, 'Adam', 'phoneA');
    eve = await openUser(browser, 'Eve', 'phoneB');
    await dealJourney({ id: 'Adam', runtime: 'browser', page: adam.page }, { id: 'Eve', runtime: 'browser', page: eve.page }, { timeoutMs: 90_000 });
  });
});
