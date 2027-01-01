/** J-NEARBY-15 on the phone route: a phone three minutes ahead and a browser ten minutes behind (BUG-57). */
import { expect, test } from '@playwright/test';
import { clockOffEnv, clockOffSeconds, setBrowserClockOff } from '../helpers/wrong-clock';
import type { TestActor } from '../helpers/test-actor';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath, startPhoneNode, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

const AHEAD_MS = 3 * 60_000;
const BEHIND_MS = -10 * 60_000;
const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('A device whose clock is off', () => {
  const users: JourneyUser[] = [];
  let node: SpecPhoneNode | undefined;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => {
    await closeUsers(...users.splice(0));
    await node?.stop();
    node = undefined;
  });

  test('J-NEARBY-15: is found, and Talk, match and chat work as with a right one', async ({ browser }) => {
    test.setTimeout(240_000);
    // The node signs the phone's card, signals and greeting; its page has the same clock.
    node = await startPhoneNode(PHONE_PATH_SPEC_PORTS.wrongClockPhone, PHONE_PATH_PORTS.hub, undefined, undefined, clockOffEnv(AHEAD_MS));
    const phone = await openUser(browser, 'Alice', 'phoneA', { baseUrl: node.url, prepare: (context) => setBrowserClockOff(context, AHEAD_MS) });
    const web = await openUser(browser, 'Web', 'hub', { prepare: (context) => setBrowserClockOff(context, BEHIND_MS) });
    users.push(phone, web);
    expect([await clockOffSeconds(phone.page), await clockOffSeconds(web.page)]).toEqual([AHEAD_MS / 1_000, BEHIND_MS / 1_000]);
    await talkMatchChatJourney(actor(phone), actor(web));
  });
});
