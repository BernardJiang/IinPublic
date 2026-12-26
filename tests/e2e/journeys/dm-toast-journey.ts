/**
 * J-DM-02 — a DM that arrives while I am elsewhere in the app shows a toast that opens it, and
 * the inbox lists the sender (OPEN-121 follow-on, 2026-11-29). Written once against TestActor:
 * phone-path/21 runs it through two phone nodes; the web route keeps stage2/73 and /78.
 *
 * Every step is checked on the receiver's screen. The toast fires only on a new message after the
 * first one it has seen for that conversation (ui-manager.ts seeds silently on first sight), so
 * the first message is waited for before the second is sent.
 */
import { expect } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { translated } from '../helpers/translated-ui';
import { matchIntoConversation } from './talk-match-chat-journey';

async function sendFromOpenConversation(page: TestActor['page'], text: string): Promise<void> {
  const composer = page.locator('#conversation-message-input');
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await composer.fill(text);
  await page.locator('#send-conversation-message').click();
  await expect(composer).toHaveValue('');
}

function lastMessageOf(page: TestActor['page'], conversationId: string): Promise<string> {
  return page.evaluate((cid: string) => {
    const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
    return String(conversations[cid]?.lastMessage || '');
  }, conversationId);
}

export async function dmToastJourney(alice: TestActor, bob: TestActor): Promise<{ toastAfterMs: number }> {
  const { conversationId } = await matchIntoConversation(alice, bob);

  // Bob leaves the conversation for another tab, so the next message is not "already on screen".
  await bob.page.locator('#back-from-conversation').click();
  await bob.page.locator('.nav-btn[data-view="settings"]').evaluate((element) => (element as HTMLElement).click());
  await expect(bob.page.locator('#conversation-detail-overlay')).toBeHidden({ timeout: 10_000 });

  const first = `first from ${alice.id} ${Date.now()}`;
  await sendFromOpenConversation(alice.page, first);
  await expect.poll(() => lastMessageOf(bob.page, conversationId), {
    timeout: 30_000, message: `${bob.id} never received the first message`,
  }).toBe(first);

  // The inbox: its badge shows on this (non-Me) tab and its list names Alice.
  const aliceId = await alice.page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
  await expect(bob.page.locator('#dm-inbox-btn .notification-badge')).toBeVisible({ timeout: 15_000 });
  await bob.page.locator('#dm-inbox-btn').evaluate((element) => (element as HTMLElement).click());
  const inbox = bob.page.locator('#dm-inbox-modal');
  await expect(inbox.locator(`.dm-inbox-row[data-user-id="${aliceId}"]`)).toBeVisible({ timeout: 10_000 });
  await bob.page.locator('#close-dm-inbox-modal').click();
  await expect(inbox).toHaveCount(0);

  // The name comes last in English and in the middle in Chinese: look for the words around it.
  const [before, after] = (await translated(bob.page, 'conversationNewMessage', { name: '@' })).split('@') as [string, string];
  const toast = bob.page.locator('.notification').filter({ hasText: before.trim() }).filter({ hasText: after.trim() });
  const second = `second from ${alice.id} ${Date.now()}`;
  const sentAt = Date.now();
  await sendFromOpenConversation(alice.page, second);
  // The toast lives a few seconds: wait for it and tap it at once.
  await expect(toast.first()).toBeVisible({ timeout: 30_000 });
  const toastAfterMs = Date.now() - sentAt;
  await toast.first().click();

  await expect(bob.page.locator('#conversation-detail-overlay')).toBeVisible({ timeout: 10_000 });
  await expect(bob.page.locator('#conversation-messages .message-text').filter({ hasText: second })).toBeVisible({ timeout: 10_000 });
  expect(await bob.page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.currentConversationId || '')).toBe(conversationId);
  return { toastAfterMs };
}
