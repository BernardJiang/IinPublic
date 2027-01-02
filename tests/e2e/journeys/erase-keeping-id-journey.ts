/**
 * J-ERASE-02 — Alice erases her data and keeps her ID (FEAT-14). Her Talks, chats and contacts are gone
 * from her device, and to Bob, whom nobody told, she is the same person: what they write and ask each
 * other afterwards arrives, once, and nothing of before comes back to her.
 *
 * Written once against TestActor: stage2/105 runs it in two browsers, phone-path/47 with her data in a
 * phone's node.
 */
import { expect, type Page } from '@playwright/test';
import { toggleBlockOnPersonPage } from '../helpers/peer-more';
import { backToSettingsMenu } from '../helpers/settings-nav';
import { waitForAppReady } from '../helpers/timing';
import type { TestActor } from '../helpers/test-actor';
import { stageName, userId } from '../phone-path/phone-path-helpers';
import { matchIntoConversation, reopenConversationFromContacts } from './talk-match-chat-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const makeTalk = (page: Page, title: string) => page.evaluate((text) => {
  (window as any).__iinpublic_app.getApp().uiManager.emit('createTalk', {
    title: text, type: 'flow', language: 'en', isAdult: false, tags: [], selfAnswers: [], isPublic: true, sendToChatroom: true,
    questions: [{ id: 'q_1', text, answers: [
      { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
    ] }],
  });
}, title);
export const incomingTitles = (page: Page): Promise<string[]> => page.evaluate(async () =>
  ((await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? []).map((row: any) => String(row?.title ?? '')));
export const lists = (page: Page, title: string) => expect.poll(async () => (await incomingTitles(page)).filter((text) => text === title).length,
  { timeout: 90_000, message: `"${title}" listed once` }).toBe(1);
const say = async (page: Page, text: string) => {
  await page.locator('#conversation-message-input').fill(text);
  await page.locator('#send-conversation-message').click();
};
const shows = (page: Page, text: string) => expect(page.locator('#conversation-messages').getByText(text, { exact: true })).toHaveCount(1, { timeout: 90_000 });
const collection = (page: Page, name: string): Promise<Record<string, any>> => page.evaluate((key) => (window as any).__iinpublic_collection?.(key) ?? {}, name);
const pub = (page: Page) => page.evaluate(() => String((window as any).__iinpublic_app.getApp().gunService.getStoredPair()?.pub ?? ''));

/** A chat and the person's page under it lie over the tabs. */
async function closePages(page: Page): Promise<void> {
  if (await page.locator('#conversation-detail-overlay').isVisible().catch(() => false)) await page.locator('#back-from-conversation').click();
  for (let i = 0; i < 3 && await page.locator('#peer-detail-overlay').isVisible().catch(() => false); i++) await page.locator('#back-from-peer-detail').click();
}

/** Settings → Erase this device → "Erase my data, keep my ID", as a person does it. */
export async function eraseKeepingId(page: Page): Promise<void> {
  await closePages(page);
  await page.locator('.nav-btn[data-view="settings"]').evaluate((element) => (element as HTMLElement).click());
  await backToSettingsMenu(page);
  await page.getByTestId('settings-erase-device-btn').click();
  await page.getByTestId('erase-confirm-input').fill('ERASE');
  await expect(page.getByTestId('erase-device-btn'), 'nothing is chosen for the person').toBeDisabled();
  await page.getByTestId('erase-choice-keep').check();
  const asked = Date.now();
  await Promise.all([
    page.waitForEvent('framenavigated', { predicate: (frame) => frame === page.mainFrame(), timeout: 60_000 }),
    page.getByTestId('erase-device-btn').click(),
  ]);
  // It waited out a whole `graph.pull` (20 s) each time (BUG-64).
  expect(Date.now() - asked, 'ms until the app starts again').toBeLessThan(15_000);
  await page.waitForLoadState('load');
  await waitForAppReady(page, 60_000);
}

/** On a direct link the two apps compare what they hold, and each sends what the other lacks (BUG-45). */
async function noOldChat(page: Page, otherId: string): Promise<void> {
  await expect.poll(() => page.evaluate((id) => {
    const app = (window as any).__iinpublic_app.getApp();
    const rows = Object.values((window as any).__iinpublic_collection?.('myConversations') ?? {}) as any[];
    const chat = rows.find((row) => row?.otherUserId === id)?.conversationId;
    const [service, me] = [app.conversationService, app.currentUser.id];
    const state = service.getDirectP2PConnectionState(chat, me);
    // A first attempt can fail, and the next one waits for the next message: ask for it, as opening the chat does.
    // Stopped only later: a subscription ended at once never gets to dial.
    if (state !== 'connected') setTimeout(service.subscribeToMessages(chat, () => undefined, me, id), 5_000);
    return state;
  }, otherId), { timeout: 90_000, intervals: [1_000], message: 'a direct link between the two' }).toBe('connected');
  await page.waitForTimeout(4_000); // time in which it would have come
  const chat = page.locator('#conversation-messages');
  await expect(chat).toContainText('are you still there?');
  await expect(chat).not.toContainText('an old answer');
  await expect(chat).not.toContainText('before the erase');
}

export async function eraseKeepingIdJourney(alice: TestActor, bob: TestActor, hooks: { started?: (page: Page) => Promise<void> } = {}): Promise<void> {
  const { aliceId, bobId } = await matchIntoConversation(alice, bob);
  await say(alice.page, 'before the erase');
  await shows(bob.page, 'before the erase');
  await say(bob.page, 'an old answer');
  await shows(alice.page, 'an old answer');
  await makeTalk(bob.page, 'Bob asked before');
  await lists(alice.page, 'Bob asked before');
  await makeTalk(alice.page, 'Alice asked before');
  await lists(bob.page, 'Alice asked before');
  await alice.page.evaluate(() => (window as any).__iinpublic_collection_edit('settings', { set: { iinpublic_distance_unit: 'km' } }));
  const [name, key] = [await stageName(alice.page), await pub(alice.page)];

  await eraseKeepingId(alice.page);
  await hooks.started?.(alice.page);
  expect(await userId(alice.page)).toBe(aliceId);
  expect(await stageName(alice.page)).toBe(name);
  expect(await pub(alice.page)).toBe(key);
  expect((await collection(alice.page, 'settings')).iinpublic_distance_unit).toBe('km');
  const gone = async () => {
    expect(Object.values(await collection(alice.page, 'myTalks')).map((talk) => talk?.title)).not.toContain('Alice asked before');
    expect(await incomingTitles(alice.page)).not.toContain('Bob asked before');
  };
  await gone();
  expect(Object.values(await collection(alice.page, 'myConversations')).filter((row) => row?.otherUserId === bobId)).toEqual([]);
  await alice.page.locator('.nav-btn[data-view="contacts"]').evaluate((element) => (element as HTMLElement).click());
  await expect(alice.page.locator(`#contacts-list .contact-item[data-contact-user-id="${bobId}"]`)).toHaveCount(0);

  // Bob does not know. What he still has of her works.
  await reopenConversationFromContacts(bob.page, aliceId);
  await shows(bob.page, 'before the erase');
  await say(bob.page, 'are you still there?');
  await reopenConversationFromContacts(alice.page, bobId);
  await shows(alice.page, 'are you still there?');
  await expect(alice.page.locator('#conversation-messages')).not.toContainText('before the erase');
  await expect(alice.page.locator('#conversation-messages')).not.toContainText('an old answer');
  await expect(alice.page.locator('#conversation-detail-overlay')).toContainText(await stageName(bob.page));
  await say(alice.page, 'the same person as before');
  await shows(bob.page, 'the same person as before');
  await noOldChat(alice.page, bobId);

  await Promise.all([makeTalk(alice.page, 'Alice asks after'), makeTalk(bob.page, 'Bob asks after')]);
  await Promise.all([lists(bob.page, 'Alice asks after'), lists(alice.page, 'Bob asks after')]);
  await gone();

  // Still so after an ordinary start: nothing was only in the page's memory.
  await alice.page.reload();
  await waitForAppReady(alice.page, 60_000);
  await hooks.started?.(alice.page);
  expect(await userId(alice.page)).toBe(aliceId);
  await lists(alice.page, 'Bob asks after');
  await gone();
  await reopenConversationFromContacts(alice.page, bobId);
  await noOldChat(alice.page, bobId);
}

/** Whom she blocked stays blocked, and is still there under the name she knows, to be unblocked. */
export async function blockedStaysBlockedJourney(alice: TestActor, bob: TestActor, hooks: { started?: (page: Page) => Promise<void> } = {}): Promise<void> {
  const { bobId } = await matchIntoConversation(alice, bob);
  const bobName = await stageName(bob.page);
  await openPersonPage(alice.page, bobId);
  await toggleBlockOnPersonPage(alice.page, 'block');
  await expect.poll(() => alice.page.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.blockedUserIds ?? [])).toContain(bobId);

  await eraseKeepingId(alice.page);
  await hooks.started?.(alice.page);
  await makeTalk(bob.page, 'Bob asks while blocked');
  const row = alice.page.locator(`#contacts-list .contact-item[data-contact-user-id="${bobId}"]`);
  await alice.page.locator('.nav-btn[data-view="contacts"]').evaluate((element) => (element as HTMLElement).click());
  await expect(row).toContainText(bobName);
  await alice.page.waitForTimeout(8_000); // time in which it would have come
  expect(await incomingTitles(alice.page)).not.toContain('Bob asks while blocked');

  await openPersonPage(alice.page, bobId);
  await toggleBlockOnPersonPage(alice.page, 'unblock');
  await makeTalk(bob.page, 'Bob asks again');
  await lists(alice.page, 'Bob asks again');
}

async function openPersonPage(page: Page, userId: string): Promise<void> {
  await closePages(page);
  await page.locator('.nav-btn[data-view="contacts"]').evaluate((element) => (element as HTMLElement).click());
  await page.locator(`#contacts-list .contact-item[data-contact-user-id="${userId}"] .contact-item-name`).first().click();
  await expect(page.locator('#peer-detail-overlay')).toBeVisible({ timeout: 20_000 });
}
