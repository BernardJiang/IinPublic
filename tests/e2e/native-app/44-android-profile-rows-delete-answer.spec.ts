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
import { test } from '@playwright/test';
import * as os from 'os';
import { bootstrapNativeWindow } from './helpers/native-app';
import { closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import type { TestActor } from '../helpers/test-actor';
import { deleteAnswerJourney } from '../journeys/delete-answer-journey';
import { renameJourney, supportGreetingJourney } from '../journeys/profile-support-journey';
import { rowGestureJourney } from '../journeys/row-gesture-journey';

const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

test.describe('Two real phones: signed greeting, rename, delete an answer, row gestures', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  test.afterAll(async () => {
    for (const user of users) await closeAndroidUser(user);
  });

  test('greeting verifies → rename seen by the other phone → delete an answer, the author follows → finger swipes, the author gets the match', async () => {
    test.setTimeout(900_000);
    const [serialA, serialB] = SERIALS;
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const actors: TestActor[] = [];
    for (const [name, serial] of [['Alice', serialA!], ['Bob', serialB!]] as const) {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users.push(user);
      await bootstrapNativeWindow(user.window, `${name} Phone`, { readinessTimeoutMs: 150_000 });
      actors.push({ id: `${name} (${serial})`, runtime: 'android-webview', page: user.window });
    }
    const [alice, bob] = actors as [TestActor, TestActor];
    await supportGreetingJourney(alice);
    await supportGreetingJourney(bob);
    await renameJourney(alice, bob);
    await deleteAnswerJourney(alice, bob);
    await rowGestureJourney(alice, bob);
  });
});
