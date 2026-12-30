/**
 * Two real phones (OPEN-121 real-phone gaps), the same journey bodies the phone route runs:
 *   J-SUPPORT-01  each phone has exactly one signed TechSupport greeting, written on the phone
 *                 (journeys/profile-support-journey.ts, also phone-path/06);
 *   J-PROFILE-01  phone A renames; its welcome keeps the new name and phone B sees it;
 *   J-ANS-01..03  phone B answers phone A's Talk as a match, then deletes the answer from Me;
 *                 phone A forgets it and withdraws the conversation
 *                 (journeys/delete-answer-journey.ts, also phone-path/11);
 *   J-ROW-01      phone A sends two Talks; phone B swipes one right and one left with a finger
 *                 (CDP touch events); phone A gets the match (journeys/row-gesture-journey.ts,
 *                 also phone-path/20).
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/44-android-profile-rows-delete-answer.spec.ts
 */
import { aliceAndBob, needPhones, phoneSerials, test } from './helpers/phone-pair';
import type { TestActor } from '../helpers/test-actor';
import { deleteAnswerJourney } from '../journeys/delete-answer-journey';
import { renameJourney, supportGreetingJourney } from '../journeys/profile-support-journey';
import { rowGestureJourney } from '../journeys/row-gesture-journey';

const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';

test.describe('Two real phones: signed greeting, rename, delete an answer, row gestures', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(phoneSerials().length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  test.afterEach(async ({ phones }, testInfo) => { await phones.attachFailure(testInfo); });

  test('greeting verifies → rename seen by the other phone → delete an answer, the author follows → finger swipes, the author gets the match', async ({ phones }) => {
    test.setTimeout(900_000);
    const serials = aliceAndBob();
    await needPhones(serials);
    const actors = await phones.open(serials, { fresh: true });
    const [alice, bob] = actors as [TestActor, TestActor];
    await supportGreetingJourney(alice);
    await supportGreetingJourney(bob);
    await renameJourney(alice, bob);
    await deleteAnswerJourney(alice, bob);
    await rowGestureJourney(alice, bob);
  });
});
