/**
 * D10 on the phone route: a withdrawn Talk's file (2026-12-22). The bytes live in each phone's
 * node; Bob's asks Alice's over their DM link. The steps: `journeys/withdrawn-file-journey.ts`.
 */
import { test } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { withdrawnFileJourney } from '../journeys/withdrawn-file-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('The file of a withdrawn Talk', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => { await resetPhonePath(request); });
  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('a Talk turned off stops giving its file, turned on gives it again, deleted removes it', async ({ browser }) => {
    test.setTimeout(100_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    await talkMatchChatJourney(actor(alice), actor(bob));
    await withdrawnFileJourney(actor(alice), actor(bob));
  });
});
