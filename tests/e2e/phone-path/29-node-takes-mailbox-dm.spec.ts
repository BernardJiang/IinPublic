/**
 * D10 on the phone route: a DM that waited in the mailbox is taken by the phone's node with no
 * window open (2026-12-08). Alice (spec-started phone node) and Bob (browser) match and chat; Alice's
 * app closes and her node stops; Bob writes, so the DM goes to her mailbox. Her node starts again
 * with no window and resumes from the stored pair (what Android does from Keystore custody), and
 * the background drain Android's watcher calls takes the DM: the envelope is acknowledged before any
 * window opens, and Alice's app then shows the message once.
 *
 * Before that her phone changes networks, which breaks the request that waits for mail at the hub
 * (BUG-2, 2026-12-24): Bob's next DM must still be announced to Android's watcher within seconds.
 */
import * as fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import type { TestActor } from '../helpers/test-actor';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import {
  PHONE_NODE_CORE_TOKEN, closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, userId,
  type JourneyUser, type SpecPhoneNode,
} from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS, phonePathURL } from './phone-path-ports';
import { signalForwarder, type SignalForwarder } from './signal-forwarder';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });
/** The phone's background-agent routes are on only with a token (Android passes its own). */
const NODE_ENV = { IINPUBLIC_BACKGROUND_AGENT_TOKEN: PHONE_NODE_CORE_TOKEN };
const auth = { Authorization: `Bearer ${PHONE_NODE_CORE_TOKEN}` };

test.describe('The phone node takes a waiting DM with no window', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let network: SignalForwarder | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dataDir = specDataDir('mailbox-receive', PHONE_PATH_SPEC_PORTS.mailboxReceivePhone);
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

  test('Bob writes while Alice\'s node is off; her node takes it before her app opens', async ({ browser, request }) => {
    test.setTimeout(420_000);
    network = await signalForwarder(PHONE_PATH_PORTS.hub);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.mailboxReceivePhone, network.port, dataDir, undefined, NODE_ENV);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url });
    bob = await openUser(browser, 'Bob', 'hub');
    await talkMatchChatJourney(actor(alice), actor(bob));
    const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];
    const pair = await alice.page.evaluate(() => (window as any).__iinpublic_app.getApp().gunService.getStoredPair());
    expect(pair?.epriv, 'Alice\'s key pair').toBeTruthy();

    // Alice's phone is off: the app closes and its node stops.
    const context = alice.context;
    await alice.page.close();
    await phone.stop();

    const mailboxUrl = `${phonePathURL('hub')}/api/mailbox/${encodeURIComponent(aliceId)}`;
    const dmEnvelopes = async (): Promise<string[]> => {
      const response = await request.get(mailboxUrl);
      expect(response.ok()).toBe(true);
      return ((await response.json()).envelopes ?? []).map((envelope: { id: string }) => envelope.id).filter((id: string) => id.startsWith('mbx_dm_'));
    };
    const before = new Set(await dmEnvelopes());
    const text = `waiting in the mailbox ${Date.now()}`;
    await reopenConversationFromContacts(bob.page, aliceId);
    await bob.page.locator('#conversation-message-input').fill(text);
    await bob.page.locator('#send-conversation-message').click();
    await waitForMessageVisible(bob.page, text, 10_000);
    let envelopeId = '';
    await expect.poll(async () => {
      envelopeId = (await dmEnvelopes()).find((id) => !before.has(id)) ?? '';
      return envelopeId;
    }, { timeout: 90_000, message: 'the hub never stored the offline DM envelope' }).not.toBe('');

    // The node starts again with no window and resumes from the stored pair (Android: Keystore).
    // No direct link can open from here on, so Bob's messages come by way of the mailbox.
    network.hold();
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.mailboxReceivePhone, network.port, dataDir, undefined, NODE_ENV);
    const resumed = await request.post(`${phone.url}/api/core`, { headers: auth, data: { request: { name: 'peer.resume', pair } } });
    expect(resumed.ok(), await resumed.text()).toBe(true);

    // Android's watcher asks the background drain; the node takes the DM and acknowledges it.
    const startedAt = Date.now();
    let mailbox: { taken?: number; left?: number } | undefined;
    await expect.poll(async () => {
      const drained = await request.post(`${phone!.url}/api/native/background-agent/drain`, { headers: auth, data: {} });
      if (drained.ok()) mailbox = (await drained.json()).mailbox ?? mailbox;
      return (await dmEnvelopes()).includes(envelopeId);
    }, { timeout: 90_000, intervals: [2_000], message: `the node never took the DM (last drain: ${JSON.stringify(mailbox)})` }).toBe(false);
    test.info().annotations.push({ type: 'timing', description: `node took the DM ${Math.round((Date.now() - startedAt) / 1000)} s after resuming (${JSON.stringify(mailbox)})` });

    // Android's watcher waits for mail; the phone changes networks, and Bob writes again.
    const waitUrl = `${phone.url}/api/mailbox/${encodeURIComponent(aliceId)}/wait`;
    const since = new Date().toISOString();
    const waiting = request.get(waitUrl, { params: { since, timeoutMs: 60_000 }, timeout: 90_000 });
    await bob.page.waitForTimeout(1_000); // the request has reached the hub
    network.cut();
    const cutAt = Date.now();
    await bob.page.locator('#conversation-message-input').fill('after the switch');
    await bob.page.locator('#send-conversation-message').click();
    const told = await (await waiting).json() as { changed?: boolean };
    const toldAfterMs = Date.now() - cutAt;
    test.info().annotations.push({ type: 'timing', description: `the watcher was told ${toldAfterMs} ms after the switch` });
    expect(told.changed, `no word of the new DM within ${toldAfterMs} ms`).toBe(true);
    expect(toldAfterMs).toBeLessThan(30_000);

    network.release();

    // Alice opens her app: the message is already in her conversation, once.
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url, context });
    expect(await userId(alice.page)).toBe(aliceId);
    await reopenConversationFromContacts(alice.page, bobId);
    await waitForMessageVisible(alice.page, text, 60_000);
    await expect(alice.page.locator('#conversation-messages .message-text').filter({ hasText: text })).toHaveCount(1);
  });
});
