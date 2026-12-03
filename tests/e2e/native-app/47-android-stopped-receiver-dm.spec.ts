/** Real Android stopped-app and stopped-node mailbox recovery; clears both selected app sandboxes. */
import { expect, test } from '@playwright/test';
import * as os from 'os';
import { execFileSync } from 'node:child_process';
import { bootstrapNativeWindow } from './helpers/native-app';
import { closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { talkMatchChatJourney, reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import { userId } from '../phone-path/phone-path-helpers';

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
    const aliceId = await userId(alice.window);
    const bobId = await userId(bob.window);
    await closeAndroidUser(alice);
    alice = undefined;
    const processes = execFileSync('adb', ['-s', serialA, 'shell', 'pidof com.iinpublic.app || true'], { encoding: 'utf8', timeout: 10_000 });
    expect(processes.trim(), 'receiver app process still running after force-stop').toBe('');

    const mailboxIds = async (): Promise<string[]> => {
      const response = await request.get(`http://127.0.0.1:${port}/api/mailbox/${encodeURIComponent(aliceId)}`);
      expect(response.ok()).toBe(true);
      const data = await response.json();
      return (data.envelopes ?? []).map((entry: { id: string }) => entry.id);
    };
    const before = new Set(await mailboxIds());
    const text = `offline Android ${Date.now()}`;
    await reopenConversationFromContacts(bob.window, aliceId);
    await bob.window.locator('#conversation-message-input').fill(text);
    await bob.window.locator('#send-conversation-message').click();
    await waitForMessageVisible(bob.window, text, 20_000);
    await expect.poll(async () => (await mailboxIds()).some((id) => !before.has(id)), { timeout: 90_000 }).toBe(true);

    alice = await launchAndroidUserViaAdb({ hubGunUrl: `${hub}/gun`, deviceSerial: serialA });
    await bootstrapNativeWindow(alice.window, 'Offline Alice', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
    expect(await userId(alice.window)).toBe(aliceId);
    await reopenConversationFromContacts(alice.window, bobId);
    await waitForMessageVisible(alice.window, text, 120_000);
    await expect(alice.window.locator('#conversation-messages .message-text').filter({ hasText: text })).toHaveCount(1);
  } finally {
    await closeAndroidUser(alice);
    await closeAndroidUser(bob);
  }
});
