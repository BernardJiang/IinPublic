/**
 * The chat with TechSupport cannot be read on the hub, nor written by a stranger, with the data in a phone's
 * node (J-SUPPORT-01, UI-45). The journey is `journeys/support-chat-journey.ts`, shared with stage1/06b.
 */
import { test } from '@playwright/test';
import { supportChatJourney } from '../journeys/support-chat-journey';
import { closeUsers, JOURNEY_COORDS, openUser, pinLocation, resetPhonePath, type JourneyUser } from './phone-path-helpers';
import { phonePathURL } from './phone-path-ports';

test.describe('The chat with TechSupport', () => {
  let alice: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => { await resetPhonePath(request); });
  test.afterEach(async () => {
    await closeUsers(alice);
    alice = undefined;
  });

  test('is hers: not readable on the hub, not open to a stranger, gone when she erases it', async ({ browser, request }) => {
    test.setTimeout(300_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    await supportChatJourney(alice.page, request, phonePathURL('hub'), { started: (page) => pinLocation(page, JOURNEY_COORDS) });
  });
});
