/**
 * The TechSupport greeting and renaming, written once against TestActor: phone-path/06 runs them on
 * phone nodes, native-app/44 on two real phones (OPEN-121).
 *
 *   J-SUPPORT-01  a new user has exactly one TechSupport greeting, written on their own device,
 *                 naming them, and its signature verifies against the compiled template;
 *   J-PROFILE-01  a rename: the welcome greets the new name and keeps it (it is rewritten under the
 *                 same message id, and the list preview once went back to the old name ~5 s later,
 *                 native-app/08 and 09, 2026-10-15); the other person sees the new name.
 */
import { expect, type Page } from '@playwright/test';
import { TECHSUPPORT_ROOT_USER_ID } from '../../../src/shared/techsupport';
import { TECHSUPPORT_GREETING_TEMPLATES, verifyTechSupportGreeting, type GreetingLocale } from '../../../src/shared/techsupport-greeting';
import { readLocalConversationMessages } from '../helpers/p2p-transport-e2e';
import { SETTINGS_SECTION, openSettingsSection } from '../helpers/settings-nav';
import type { TestActor } from '../helpers/test-actor';
import { currentRoomId, memberItem, openCurrentRoom, stageName, userId } from '../phone-path/phone-path-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
type GreetingRecord = {
  id: string;
  senderId: string;
  text: string;
  greetingLocale: GreetingLocale;
  greetingSignature: string;
  greetingAuthorPub: string;
};

/** The support conversation's list preview (what the Contacts row and Me list show). */
export function welcomePreview(page: Page): Promise<string> {
  return page.evaluate(() => {
    const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
    const support = Object.values(conversations).find((c: any) => c?.supportChannel) as any;
    return String(support?.lastMessage || '');
  });
}

/** J-SUPPORT-01: one greeting, stored on the device, naming the user, with a valid signature. */
export async function supportGreetingJourney(person: TestActor): Promise<void> {
  const page = person.page;
  const [id, name] = [await userId(page), await stageName(page)];
  const welcomeId = `support_welcome_${id}`;
  let records: GreetingRecord[] = [];
  await expect.poll(async () => {
    const messages = await readLocalConversationMessages(page, `conv_support_${TECHSUPPORT_ROOT_USER_ID}_${id}`);
    records = messages.filter((message) => message?.id === welcomeId) as GreetingRecord[];
    return records.length;
  }, { timeout: 60_000, message: `${person.id} should have exactly one TechSupport greeting` }).toBe(1);
  const [record] = records;
  expect(record!.senderId).toBe(TECHSUPPORT_ROOT_USER_ID);
  // In the phone's own language: a test phone may be set to Chinese.
  expect(record!.text).toBe(TECHSUPPORT_GREETING_TEMPLATES[record!.greetingLocale].replace('{name}', name));
  // The template comes from the compiled constant, never from the stored record.
  const verified = await verifyTechSupportGreeting({
    locale: record!.greetingLocale,
    template: TECHSUPPORT_GREETING_TEMPLATES[record!.greetingLocale],
    authorPub: record!.greetingAuthorPub,
    signature: record!.greetingSignature,
  });
  expect(verified, `${person.id}'s greeting signature should verify`).not.toBeNull();
  expect(verified?.locale).toBe(record!.greetingLocale);
}

/** J-PROFILE-01: `person` renames in Settings; their welcome and `other`'s member list follow. */
export async function renameJourney(person: TestActor, other: TestActor): Promise<string> {
  const [page, otherPage] = [person.page, other.page];
  const personId = await userId(page);
  const oldName = await stageName(page);
  await expect.poll(() => welcomePreview(page), { timeout: 30_000 }).toContain(oldName);

  const newName = `${person.id.split(' ')[0]} Renamed ${Date.now() % 100000}`;
  await page.locator('.nav-btn[data-view="settings"]').evaluate((element) => (element as HTMLButtonElement).click());
  await openSettingsSection(page, SETTINGS_SECTION.profile);
  await page.locator('#settings-stage-name-input').fill(newName);
  await page.locator('#settings-stage-name-input').dispatchEvent('change');
  await expect.poll(() => stageName(page), { timeout: 20_000 }).toBe(newName);

  // The welcome now uses the new name, and still does after several 5 s message polls.
  await expect.poll(() => welcomePreview(page), { timeout: 20_000 }).toContain(newName);
  await page.waitForTimeout(20_000);
  expect(await welcomePreview(page)).toContain(newName);

  // The other person, in the same room, sees the new name.
  await expect.poll(async () => {
    const [mine, theirs] = [await currentRoomId(page), await currentRoomId(otherPage)];
    return mine !== '' && mine === theirs;
  }, { timeout: 30_000, message: `${person.id} and ${other.id} are not in the same room` }).toBe(true);
  await expect.poll(async () => {
    await openCurrentRoom(otherPage);
    return (await memberItem(otherPage, personId).textContent().catch(() => '')) || '';
  }, { timeout: 60_000, intervals: [3_000], message: `${other.id} should see the new name` }).toContain(newName);
  return newName;
}
