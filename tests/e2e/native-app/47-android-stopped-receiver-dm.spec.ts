/** Real Android stopped-app and stopped-node mailbox recovery; clears both selected app sandboxes. */
import { test } from '@playwright/test';
import * as os from 'os';
import { bootstrapNativeWindow } from './helpers/native-app';
import { closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { recoverStoppedReceiverDm } from './helpers/stopped-receiver-dm';

const serials = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((s) => s.trim()).filter(Boolean);
const port = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const host = (): string => {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) if (address.family === 'IPv4' && !address.internal) return address.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
};

test('a DM reaches a force-stopped Android app once after its node restarts', async ({ request }) => {
  test.skip(process.env.E2E_REAL_ANDROID_JOURNEYS !== '1' || serials.length < 2, 'Requires two explicitly selected Android phones');
  test.setTimeout(900_000);
  const [serialA, serialB] = serials as [string, string];
  for (const serial of [serialA, serialB]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
  const hub = `http://${host()}:${port}`;
  let alice: AndroidUser | undefined;
  let bob: AndroidUser | undefined;
  try {
    await Promise.all([resetAndroidAppData(serialA), resetAndroidAppData(serialB)]);
    alice = await launchAndroidUserViaAdb({ hubGunUrl: `${hub}/gun`, deviceSerial: serialA });
    await bootstrapNativeWindow(alice.window, 'Offline Alice', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
    bob = await launchAndroidUserViaAdb({ hubGunUrl: `${hub}/gun`, deviceSerial: serialB });
    await bootstrapNativeWindow(bob.window, 'Offline Bob', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
    await talkMatchChatJourney({ id: 'Alice', runtime: 'android-webview', page: alice.window }, { id: 'Bob', runtime: 'android-webview', page: bob.window });
    alice = await recoverStoppedReceiverDm(alice, bob, `${hub}/gun`, request);
  } finally {
    await closeAndroidUser(alice);
    await closeAndroidUser(bob);
  }
});
