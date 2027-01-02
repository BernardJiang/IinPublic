/**
 * J-DM-FULL-01 (BUG-66, BUG-67): a phone whose storage is full. The steps are in 53-full-phone.md.
 * The disk is full while a marker file exists (scripts/e2e-phone-runtime.cjs).
 */
import * as fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { matchIntoConversation, reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import {
  closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, type JourneyUser, type SpecPhoneNode,
} from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });
const shown = (page: Page) => page.locator('#conversation-messages .message-text').allTextContents();

test.describe('A phone with no storage space left', () => {
  const users: Array<JourneyUser | undefined> = [];
  let phone: SpecPhoneNode | undefined;
  let dir = '';
  let full = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dir = specDataDir('full-phone', PHONE_PATH_SPEC_PORTS.fullPhone);
    full = `${dir}-is-full`;
    fs.rmSync(full, { force: true });
  });

  test.afterEach(async () => {
    fs.rmSync(full, { force: true });
    await closeUsers(...users.splice(0));
    await phone?.stop();
    phone = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('says so, and keeps what was written once there is space again', async ({ browser }) => {
    test.setTimeout(300_000);
    const start = () => startPhoneNode(PHONE_PATH_SPEC_PORTS.fullPhone, PHONE_PATH_PORTS.hub, dir, undefined, { E2E_FULL_DISK_WHILE: full });
    phone = await start();
    let alice = users[0] = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url });
    const bob = users[1] = await openUser(browser, 'Bob', 'phoneB');
    const { aliceId, bobId } = await matchIntoConversation(actor(alice), actor(bob));
    await reopenConversationFromContacts(alice.page, bobId);
    await reopenConversationFromContacts(bob.page, aliceId);
    const send = async (from: Page, to: Page, text: string) => {
      await from.locator('#conversation-message-input').fill(text);
      await from.locator('#send-conversation-message').click();
      await expect.poll(() => shown(to), { timeout: 30_000 }).toContain(text);
    };
    await send(alice.page, bob.page, 'with space');

    fs.writeFileSync(full, '');
    const notice = alice.page.locator('.notification', { hasText: 'No storage space left' });
    await Promise.all([
      expect(notice).toBeVisible({ timeout: 20_000 }),
      send(alice.page, bob.page, 'on the full phone'),
    ]);
    await send(bob.page, alice.page, 'an answer');

    // Space again: saved without a restart, so the app may be killed afterwards.
    fs.rmSync(full);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    const { context } = alice;
    await phone.kill();
    await alice.page.close();
    phone = await start();
    alice = users[0] = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url, context });
    await reopenConversationFromContacts(alice.page, bobId);
    await expect.poll(() => shown(alice.page), { timeout: 30_000, message: 'what Alice sees after the restart' })
      .toEqual(['with space', 'on the full phone', 'an answer']);
  });
});
