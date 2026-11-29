/**
 * J-NEARBY-01/02 on the phone route (docs/testing/journey-coverage.md, OPEN-121): three people on
 * three phone nodes near each other. Everyone has the other two on their own Nearby list, and each
 * person's Talk reaches the next person in a ring. The journey body is shared with staged/stage4/07
 * (four browsers) and native-app/30 (real phones): tests/e2e/journeys/nearby-ring-journey.ts.
 */
import { test } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { everyoneListsEveryone, ringTalkJourney, type NearbyParticipant } from '../journeys/nearby-ring-journey';
import { closeUsers, openUser, resetPhonePath, stageName, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

test.describe('Nearby ring across three phones', () => {
  const users: JourneyUser[] = [];
  let thirdPhone: SpecPhoneNode | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(...users.splice(0));
    await thirdPhone?.stop();
    thirdPhone = undefined;
  });

  test('J-NEARBY-01/02: everyone lists everyone, and each Talk reaches the next person', async ({ browser }) => {
    test.setTimeout(300_000);
    thirdPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.ringPhone, PHONE_PATH_PORTS.hub);
    users.push(await openUser(browser, 'Alice', 'phoneA'));
    users.push(await openUser(browser, 'Bob', 'phoneB'));
    users.push(await openUser(browser, 'Carol', 'phoneA', { baseUrl: thirdPhone.url }));

    const people: NearbyParticipant[] = [];
    for (const user of users) {
      const actor: TestActor = { id: user.label, runtime: 'browser', page: user.page };
      people.push({ actor, userId: await userId(user.page), stageName: await stageName(user.page) });
    }
    await everyoneListsEveryone(people);
    const deliveryMs = await ringTalkJourney(people, `phone-ring-${Date.now()}`);
    test.info().annotations.push({ type: 'timing', description: `ring delivery ms: ${deliveryMs.join(', ')}` });
  });
});
