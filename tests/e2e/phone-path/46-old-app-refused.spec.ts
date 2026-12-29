/** J-NEARBY-13 on the phone route: Olga's phone runs a too old app; Tom and Ann neither list nor hear her. */
import { test } from '@playwright/test';
import { oldAppJourney, TOO_OLD_VERSION } from '../journeys/old-app-journey';
import type { NearbyParticipant } from '../journeys/nearby-ring-journey';
import { closeUsers, openUser, resetPhonePath, stageName, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

test.describe('An app too old to talk to', () => {
  const users: JourneyUser[] = [];
  let oldPhone: SpecPhoneNode | undefined;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => {
    await closeUsers(...users.splice(0));
    await oldPhone?.stop();
    oldPhone = undefined;
  });

  test('J-NEARBY-13: is neither listed nor heard by the current ones', async ({ browser }) => {
    test.setTimeout(240_000);
    // The node says the version, as it owns the links and the Nearby card.
    oldPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.oldAppPhone, PHONE_PATH_PORTS.hub, undefined, undefined, { IINPUBLIC_APP_VERSION: TOO_OLD_VERSION });
    users.push(...await Promise.all([
      openUser(browser, 'Tom', 'phoneA'),
      openUser(browser, 'Ann', 'phoneB'),
      openUser(browser, 'Olga', 'phoneA', { baseUrl: oldPhone.url, extraQuery: { app_version: TOO_OLD_VERSION } }),
    ]));
    const people = await Promise.all(users.map(async (user): Promise<NearbyParticipant> => ({
      actor: { id: user.label, runtime: 'browser', page: user.page }, userId: await userId(user.page), stageName: await stageName(user.page),
    }))) as [NearbyParticipant, NearbyParticipant, NearbyParticipant];
    await oldAppJourney(people, `old-${Date.now()}`);
  });
});
