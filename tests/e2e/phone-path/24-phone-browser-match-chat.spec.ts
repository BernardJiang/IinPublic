/**
 * Phone ↔ browser Talk, match and DM in both directions (OPEN-121 follow-on, 2026-11-29). The
 * shared talk-match-chat journey runs twice between Alice on phone A (her core in the phone node)
 * and Web, a plain browser on the hub (its core in the web worker): first the phone writes the
 * Talk and the browser answers, then the other way round. Each time the answer matches, both get
 * the conversation, the direct link connects and a DM reaches the other screen.
 * phone-path/13 covers only the Talk's arrival (J-TALK-06); phone↔phone is phone-path/02 and
 * browser↔browser stage2/99-talk-match-chat-journey.
 */
import { test } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath, type JourneyUser } from './phone-path-helpers';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('Phone and browser: Talk, match and chat both ways', () => {
  let phone: JourneyUser | undefined;
  let web: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(phone, web);
    phone = web = undefined;
  });

  test('phone writes, browser answers → match → DM', async ({ browser }) => {
    test.setTimeout(300_000);
    phone = await openUser(browser, 'Alice', 'phoneA');
    web = await openUser(browser, 'Web', 'hub');
    const { timings } = await talkMatchChatJourney(actor(phone), actor(web));
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });

  test('browser writes, phone answers → match → DM', async ({ browser }) => {
    test.setTimeout(300_000);
    web = await openUser(browser, 'Web', 'hub');
    phone = await openUser(browser, 'Alice', 'phoneA');
    const { timings } = await talkMatchChatJourney(actor(web), actor(phone));
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });
});
