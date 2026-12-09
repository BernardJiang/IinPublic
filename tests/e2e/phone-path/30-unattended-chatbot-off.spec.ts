/**
 * D10 (REQ-MOBILE-BG): the node respects the auto-answer setting while no window is open. Journey
 * body: tests/e2e/journeys/unattended-answer-journey.ts (`unattendedChatbotOffJourney`).
 */
import { test } from '@playwright/test';
import { unattendedChatbotOffJourney } from '../journeys/unattended-answer-journey';
import type { TestActor } from '../helpers/test-actor';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('The node keeps Talks for me when my chatbot is off', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('Alice turns her chatbot off and closes her app; her node keeps Bob\'s Talk unanswered', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    await unattendedChatbotOffJourney(actor(alice), actor(bob), {
      close: async () => { await alice!.page.close(); },
      waiting: async () => {
        const response = await fetch(`${alice!.nodeUrl}/api/peer/waiting`).catch(() => null);
        return response?.ok ? Number(((await response.json()) as { count?: number }).count) || 0 : 0;
      },
      reopen: async () => {
        const reopened = await openUser(browser, 'Alice', 'phoneA', { context: alice!.context, ...(alice!.nodeUrl ? { baseUrl: alice!.nodeUrl } : {}) });
        alice = { ...alice!, page: reopened.page };
        return reopened.page;
      },
    });
  });
});
