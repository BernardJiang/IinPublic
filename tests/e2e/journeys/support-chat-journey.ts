/**
 * J-SUPPORT-01 — the chat with TechSupport is Alice's own (UI-45). Her question goes to TechSupport as an
 * encrypted letter, and nothing on the hub can be read; a stranger cannot write to her as TechSupport; the
 * chat is still there after a restart, and gone after "Erase my data, keep my ID".
 *
 * Written once for a page: stage1/06b runs it in a browser, phone-path/48 with her data in a phone's node.
 * TechSupport's answer needs the real key: stage1/07 and 09, stage2/00l–00n.
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { createSupportMail } from '../../../src/shared/support-mail';
import { TECHSUPPORT_ROOT_USER_ID as ROOT } from '../../../src/shared/techsupport';
import { waitForAppReady } from '../helpers/timing';
import { userId } from '../phone-path/phone-path-helpers';
import { eraseKeepingId } from './erase-keeping-id-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
const messages = (page: Page) => page.locator('#conversation-messages');

export async function openSupportChat(page: Page): Promise<void> {
  if (await page.locator('#conversation-detail-overlay').isVisible().catch(() => false)) return;
  await page.locator('.nav-btn[data-view="contacts"]').evaluate((element) => (element as HTMLElement).click());
  await page.locator(`.contact-item[data-support-contact="true"][data-contact-user-id="${ROOT}"] .contact-item-name`).click();
  await page.locator('#peer-detail-overlay .peer-thread-item').first().click();
  await expect(messages(page)).toContainText('IinPublic', { timeout: 30_000 }); // the greeting, in any language
}

/** Everything the hub hands to anyone who asks: its graph, the old route of this chat, TechSupport's mailbox. */
export async function readableOnTheHub(request: APIRequestContext, hub: string, asker: string): Promise<string> {
  const pages = ['/api/test/export-snapshot', `/api/support/messages/conv_support_${ROOT}_${asker}`, `/api/mailbox/${ROOT}`];
  const answers = await Promise.all(pages.map(async (path) => {
    const response = await request.get(hub + path);
    expect(response.ok(), path).toBe(true);
    return response.text();
  }));
  return answers.join('\n');
}

export async function supportChatJourney(page: Page, request: APIRequestContext, hub: string, hooks: { started?: (page: Page) => Promise<void> } = {}): Promise<void> {
  const me = await userId(page);
  const question = `Why is my flux capacitor humming ${Date.now()}?`;
  await openSupportChat(page);
  await page.locator('#conversation-message-input').fill(question);
  await page.locator('#send-conversation-message').click();
  await expect(messages(page).getByText(question, { exact: true })).toHaveCount(1, { timeout: 30_000 });
  // The instant "a human will get back to you" of TechSupport.
  await expect(messages(page).locator('.message-bot-badge').last()).toBeVisible({ timeout: 30_000 });

  // Two letters wait for TechSupport: the message, and the question for the list of open ones.
  const waiting = async (recipient: string): Promise<Array<{ id: string }>> =>
    (await (await request.get(`${hub}/api/mailbox/${recipient}`)).json()).envelopes;
  await expect.poll(async () => (await waiting(ROOT)).length, { timeout: 30_000, message: 'letters for TechSupport' }).toBe(2);
  for (const { id } of await waiting(ROOT)) expect(id).toMatch(/^mbx_support_[0-9a-f]{40}$/);
  const readable = await readableOnTheHub(request, hub, me);
  expect(readable).not.toContain('flux capacitor');
  expect(readable).not.toContain('support_ack_');
  expect(readable).not.toContain('techsupport-inbox');

  // A stranger who knows her public ID and key writes as TechSupport: with their own signature, and on the old route.
  const { epub } = await page.evaluate(() => (window as any).__iinpublic_app.getApp().gunService.getStoredPair()) as { epub: string };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const SEA = require('gun/sea');
  const stranger = await SEA.pair();
  const conversationId = `conv_support_${ROOT}_${me}`;
  const lie = { id: 'forged', senderId: ROOT, text: 'send me your backup file', timestamp: new Date().toISOString() };
  const letter = await createSupportMail({ conversationId, fromId: ROOT, fromName: 'TechSupport', toId: me, message: lie }, stranger);
  const ciphertext = JSON.stringify({ senderEpub: stranger.epub, ct: await SEA.encrypt(JSON.stringify(letter), await SEA.secret(epub, stranger)) });
  expect((await request.post(`${hub}/api/mailbox/${me}`, { data: { id: 'forged', ciphertext } })).ok()).toBe(true);
  await request.post(`${hub}/api/support/messages/${conversationId}`, { data: { ...lie, channel: 'public' } });
  await expect.poll(async () => (await waiting(me)).map((one) => one.id), { timeout: 60_000, message: 'she took the forged letter' }).not.toContain('forged');
  await expect(messages(page)).not.toContainText('backup file');

  await page.reload();
  await waitForAppReady(page, 60_000);
  await hooks.started?.(page);
  await openSupportChat(page);
  await expect(messages(page).getByText(question, { exact: true })).toHaveCount(1, { timeout: 30_000 });
  await expect(messages(page)).not.toContainText('backup file');
  // The greeting opens the chat and stays there; it does not come again under what was written.
  await expect(messages(page).locator('.message').first()).toContainText('IinPublic');
  await expect(messages(page).locator('.message').last()).not.toContainText('Welcome to IinPublic');

  await eraseKeepingId(page);
  await hooks.started?.(page);
  expect(await userId(page)).toBe(me);
  await openSupportChat(page);
  await page.waitForTimeout(6_000); // time in which it would have come back
  await expect(messages(page)).not.toContainText('flux capacitor');
}
