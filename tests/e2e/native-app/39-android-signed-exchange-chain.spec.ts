/**
 * OPEN-108 on two real phones (J-GRAPH-01/02, tests/e2e/journeys/signed-exchange-chain-journey.ts):
 * phone A and phone B exchange a Talk and its matching answer through the app; each phone's own
 * event chain verifies and each holds the other's signed acknowledgement. Then phone A's app is
 * force-stopped, one of A's own chained events is rewritten in the node's radata (pulled and
 * pushed back with `run-as`, so a debuggable build), and the relaunched app's core reports the
 * break at that event's seq. Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/39-android-signed-exchange-chain.spec.ts
 */
import { test } from '@playwright/test';
import * as os from 'os';
import { bootstrapNativeWindow } from './helpers/native-app';
import { closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { expectSignedExchange } from '../journeys/signed-exchange-chain-journey';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { userId } from '../phone-path/phone-path-helpers';
import { expectAndroidTamperReported } from './helpers/signed-exchange-tamper';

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


test.describe('Two real phones: signed exchange chain and tamper report (OPEN-108)', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  test.afterAll(async () => {
    await Promise.all(users.map((user) => closeAndroidUser(user)));
  });

  test('each phone proves the other\'s signed entry and ack; a tampered event is reported after restart', async () => {
    test.setTimeout(900_000);
    const [serialA, serialB] = SERIALS;
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const hubGunUrl = `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
    const setup = await Promise.allSettled(([['Alice', serialA!], ['Bob', serialB!]] as const).map(async ([name, serial], index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl, deviceSerial: serial });
      users[index] = user;
      await bootstrapNativeWindow(user.window, `chain-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return { id: `${name} (${serial})`, runtime: 'android-webview' as const, page: user.window };
    }));
    const actors = setup.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    const [alice, bob] = actors as [typeof actors[0], typeof actors[0]];
    const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];

    await talkMatchChatJourney(alice, bob);
    await expectSignedExchange(alice, aliceId, bob, bobId, 180_000);

    await expectAndroidTamperReported(users[0]!, hubGunUrl, (relaunched) => { users[0] = relaunched; });
  });
});
