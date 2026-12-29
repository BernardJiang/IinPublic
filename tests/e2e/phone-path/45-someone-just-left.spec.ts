/** J-NEARBY-10 on the phone route: Carol's phone dies; Alice's next Talks still reach Bob at once. */
import { test } from '@playwright/test';
import { someoneJustLeftJourney } from '../journeys/someone-just-left-journey';
import type { NearbyParticipant } from '../journeys/nearby-ring-journey';
import { closeUsers, openUser, resetPhonePath, stageName, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

test.describe('Someone nearby is suddenly gone', () => {
  const users: JourneyUser[] = [];
  let thirdPhone: SpecPhoneNode | undefined;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => {
    await closeUsers(...users.splice(0));
    await thirdPhone?.stop();
    thirdPhone = undefined;
  });

  test('J-NEARBY-10: my next Talk reaches the other one at once', async ({ browser }) => {
    test.setTimeout(240_000);
    thirdPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.leavingPhone, PHONE_PATH_PORTS.hub);
    users.push(...await Promise.all([
      openUser(browser, 'Alice', 'phoneA'),
      openUser(browser, 'Bob', 'phoneB'),
      openUser(browser, 'Carol', 'phoneA', { baseUrl: thirdPhone.url }),
    ]));
    const people = await Promise.all(users.map(async (user): Promise<NearbyParticipant> => ({
      actor: { id: user.label, runtime: 'browser', page: user.page }, userId: await userId(user.page), stageName: await stageName(user.page),
    }))) as [NearbyParticipant, NearbyParticipant, NearbyParticipant];
    const carol = thirdPhone;
    await someoneJustLeftJourney(people, () => carol.kill(), `left-${Date.now()}`);
  });
});
