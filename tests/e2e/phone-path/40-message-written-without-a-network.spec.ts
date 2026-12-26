/**
 * A message written on a phone without a network goes out once there is one (BUG-14, 2026-12-26, found on
 * two real phones by native-app/60). The phone's own node said "stored" before the hub had the message, so it
 * was taken off the list of what is still to deliver: it said "Queued for delivery" and never left.
 * Alice (phone node behind a forwarder) and Bob (browser) match and chat; Bob closes his app; Alice loses her
 * network and writes; her network comes back; the message is at the hub, and in Bob's chat once.
 */
import * as fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import type { TestActor } from '../helpers/test-actor';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS, phonePathURL } from './phone-path-ports';
import { signalForwarder, type SignalForwarder } from './signal-forwarder';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('A message written without a network', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let network: SignalForwarder | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dataDir = specDataDir('tunnel', PHONE_PATH_SPEC_PORTS.tunnelPhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
    network?.close();
    network = undefined;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('it goes out once the network is back, and the other person has it once', async ({ browser, request }) => {
    test.setTimeout(300_000);
    network = await signalForwarder(PHONE_PATH_PORTS.hub);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.tunnelPhone, network.port, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url });
    bob = await openUser(browser, 'Bob', 'hub');
    await talkMatchChatJourney(actor(alice), actor(bob));
    const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];
    const waiting = async (): Promise<number> => {
      const response = await request.get(`${phonePathURL('hub')}/api/mailbox/${encodeURIComponent(bobId)}`);
      expect(response.ok()).toBe(true);
      return ((await response.json()).envelopes ?? []).filter((envelope: { id: string }) => envelope.id.startsWith('mbx_dm_')).length;
    };

    await reopenConversationFromContacts(alice.page, bobId);
    const context = bob.context;
    await bob.page.close();
    network.offline();
    const before = await waiting();
    const text = `written in the tunnel ${Date.now()}`;
    await alice.page.locator('#conversation-message-input').fill(text);
    await alice.page.locator('#send-conversation-message').click();
    await waitForMessageVisible(alice.page, text, 10_000);
    const mine = alice.page.locator('#conversation-messages .message').filter({ hasText: text });
    await expect(mine.getByTestId('message-delivery-state')).toHaveAttribute('data-delivery-state', 'queued', { timeout: 15_000 });
    // Longer than the first tries take: it is not given up.
    await alice.page.waitForTimeout(8_000);
    expect(await waiting()).toBe(before);
    await expect(mine.getByTestId('message-delivery-state')).toHaveAttribute('data-delivery-state', 'queued');

    network.online();
    const backAt = Date.now();
    await expect.poll(waiting, { timeout: 60_000, message: 'the message never left the phone' }).toBe(before + 1);
    test.info().annotations.push({ type: 'timing', description: `at the hub ${Date.now() - backAt} ms after the network came back` });

    bob = await openUser(browser, 'Bob', 'hub', { context });
    expect(await userId(bob.page)).toBe(bobId);
    await reopenConversationFromContacts(bob.page, aliceId);
    await waitForMessageVisible(bob.page, text, 60_000);
    await expect(bob.page.locator('#conversation-messages .message-text').filter({ hasText: text })).toHaveCount(1);
  });
});
