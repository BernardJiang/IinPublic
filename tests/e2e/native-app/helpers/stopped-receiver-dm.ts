import { expect, type APIRequestContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { bootstrapNativeWindow } from './native-app';
import { closeAndroidUser, launchAndroidUserViaAdb, type AndroidUser } from './native-app-android';
import { reopenConversationFromContacts } from '../../journeys/talk-match-chat-journey';
import { waitForMessageVisible } from '../../helpers/fast-dm-setup';
import { userId } from '../../phone-path/phone-path-helpers';

/** Exercise mailbox recovery using an existing conversation established by the actual Talk journey. */
export async function recoverStoppedReceiverDm(
  receiver: AndroidUser,
  sender: AndroidUser,
  hubGunUrl: string,
  request: APIRequestContext,
): Promise<AndroidUser> {
  const receiverId = await userId(receiver.window);
  const senderId = await userId(sender.window);
  const serial = receiver.deviceSerial;
  await closeAndroidUser(receiver);
  const processes = execFileSync('adb', ['-s', serial, 'shell', 'pidof com.iinpublic.app || true'], { encoding: 'utf8', timeout: 10_000 });
  expect(processes.trim(), 'receiver app process still running after force-stop').toBe('');

  const mailboxIds = async (): Promise<string[]> => {
    const port = new URL(hubGunUrl).port;
    const response = await request.get(`http://127.0.0.1:${port}/api/mailbox/${encodeURIComponent(receiverId)}`);
    expect(response.ok()).toBe(true);
    const data = await response.json();
    return (data.envelopes ?? []).map((entry: { id: string }) => entry.id);
  };
  const before = new Set(await mailboxIds());
  const text = `offline Android ${Date.now()}`;
  await reopenConversationFromContacts(sender.window, receiverId);
  await sender.window.locator('#conversation-message-input').fill(text);
  await sender.window.locator('#send-conversation-message').click();
  await waitForMessageVisible(sender.window, text, 20_000);
  await expect.poll(async () => (await mailboxIds()).some((id) => !before.has(id)), { timeout: 90_000 }).toBe(true);

  const reopened = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serial });
  try {
    await bootstrapNativeWindow(reopened.window, 'Offline Alice', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000, updateStageName: false });
    expect(await userId(reopened.window)).toBe(receiverId);
    await reopenConversationFromContacts(reopened.window, senderId);
    await waitForMessageVisible(reopened.window, text, 120_000);
    await expect(reopened.window.locator('#conversation-messages .message-text').filter({ hasText: text })).toHaveCount(1);
    return reopened;
  } catch (error) {
    await closeAndroidUser(reopened);
    throw error;
  }
}
