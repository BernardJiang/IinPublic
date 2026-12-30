/**
 * J-CHAT-02 on the phone route (docs/testing/journey-coverage.md): a message sent to someone whose
 * phone is off arrives when the phone is back. Alice and Bob match and chat (the shared
 * talk-match-chat journey; Bob on a browser); then Alice's app closes and her phone node stops, Bob sends a message,
 * and Alice's node and app start again on the same data. The message must be in Alice's
 * conversation with Bob (OPEN-121). After that, the direct link between them must come back: a
 * message each way is acknowledged over WebRTC, not left to the mailbox (OPEN-122 cause 3).
 */
import * as fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import type { TestActor } from '../helpers/test-actor';
import { reopenConversationFromContacts, talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { closeUsers, openUser, resetPhonePath, startPhoneNode, userId, specDataDir, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS, phonePathURL } from './phone-path-ports';

/** src/web/services/p2p-webrtc-session.ts P2P_WEBRTC_RETRY_COOLDOWN_MS. */
const RETRY_COOLDOWN_MS = 15_000;

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

/**
 * How each sent DM ended, as the page logs it: "[dm-notify] … delivered over WebRTC", "[dm-notify]
 * … queueing to mailbox" (the link took it, no ack), or "Direct P2P WebRTC notify failed" (no link).
 */
function dmNotices(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (text.startsWith('[dm-notify]') && !text.includes('still at')) lines.push(text);
    else if (text.startsWith('Direct P2P WebRTC notify failed')) lines.push(text);
  });
  return lines;
}

/**
 * Send messages from `from` until one is acknowledged over the direct link (a restarted phone's
 * link takes ~15 s to come back), each checked on `to`'s screen.
 */
async function sendUntilLive(from: Page, fromNotices: string[], to: Page, toOtherId: string, fromOtherId: string): Promise<number> {
  const startedAt = Date.now();
  for (let attempt = 1; ; attempt += 1) {
    const text = `after the restart ${attempt} ${Date.now()}`;
    const seen = fromNotices.length;
    await reopenConversationFromContacts(from, fromOtherId);
    await from.locator('#conversation-message-input').fill(text);
    await from.locator('#send-conversation-message').click();
    await reopenConversationFromContacts(to, toOtherId);
    await waitForMessageVisible(to, text, 60_000);
    await expect.poll(() => fromNotices.length, { timeout: 20_000, message: 'the send never ended' }).toBeGreaterThan(seen);
    if (fromNotices.slice(seen).some((line) => line.includes('delivered over WebRTC'))) return Date.now() - startedAt;
    expect(attempt, `the direct link never came back:\n${fromNotices.slice(-4).join('\n')}`).toBeLessThan(6);
    // Past the session's retry cooldown (P2P_WEBRTC_RETRY_COOLDOWN_MS, 15 s): with 10 s every other
    // send failed fast without trying, so six sends were three attempts (test:all, 2026-12-02).
    await to.waitForTimeout(RETRY_COOLDOWN_MS + 1_000);
  }
}

test.describe('A message to a phone that is off', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dataDir = specDataDir('offline-chat', PHONE_PATH_SPEC_PORTS.offlineChatPhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  // OPEN-122 (fixed 2026-11-27): the sender's messages are now stored together, and a DM the
  // channel took but the other app never acknowledged ('dm-ack', on arrival) goes to the mailbox.
  test('J-CHAT-02: Bob writes while Alice\'s phone is off; she has it once it is back', async ({ browser, request }) => {
    test.setTimeout(600_000); // two links of up to six 16 s-apart sends each
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.offlineChatPhone, PHONE_PATH_PORTS.hub, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url });
    // Bob writes from a browser: the lost-receipt step below wraps his page's mailbox journal, and
    // only a browser posts from its page now (a phone's node posts its own, the same journal class,
    // unit-tested in durable-mailbox-transport: "retries safely if … the success receipt is lost").
    bob = await openUser(browser, 'Bob', 'hub');
    const bobNotices = dmNotices(bob.page);
    await talkMatchChatJourney(actor(alice), actor(bob));
    const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];

    // Alice's phone is off: the app closes and its node stops.
    const context = alice.context;
    await alice.page.close();
    await phone.stop();

    const mailboxUrl = `${phonePathURL('hub')}/api/mailbox/${encodeURIComponent(aliceId)}`;
    const mailbox = async (): Promise<Array<{ id: string; ciphertext: string }>> => {
      const response = await request.get(`${mailboxUrl}?proves=1`);
      expect(response.ok()).toBe(true);
      return (await response.json()).envelopes ?? [];
    };
    const before = new Set((await mailbox()).map((envelope) => envelope.id));
    const mailboxPosts: string[] = [];
    bob.page.on('request', (outbound) => {
      if (outbound.method() !== 'POST' || new URL(outbound.url()).pathname !== new URL(mailboxUrl).pathname) return;
      try { mailboxPosts.push(String(outbound.postDataJSON()?.id || '')); } catch { /* not an envelope */ }
    });
    // Drop one success receipt after the real mailbox has accepted the envelope. The journal
    // must retry the same ciphertext, and the recipient must still see only one message.
    await bob.page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const host = app.deviceGraphHost;
      const current = host.current.bind(host);
      (window as any).__lostMailboxReceipt = '';
      host.current = () => {
        const core = current();
        if (!core) return core;
        return async (value: any) => {
          if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
            && String(value.receipt?.intentId || '').startsWith('mailbox-v2:')
            && !(window as any).__lostMailboxReceipt) {
            (window as any).__lostMailboxReceipt = value.receipt.intentId;
            throw new Error('injected lost mailbox success receipt');
          }
          return core(value);
        };
      };
    });
    // Bob writes to her; his own screen shows it at once.
    const text = `written while you were away ${Date.now()}`;
    await reopenConversationFromContacts(bob.page, aliceId);
    const composer = bob.page.locator('#conversation-message-input');
    await composer.fill(text);
    await bob.page.locator('#send-conversation-message').click();
    await expect(composer).toHaveValue('');
    await waitForMessageVisible(bob.page, text, 10_000);
    let offlineEnvelope: { id: string; ciphertext: string } | undefined;
    await expect.poll(async () => {
      offlineEnvelope = (await mailbox()).find((envelope) => !before.has(envelope.id) && envelope.id.startsWith('mbx_dm_'));
      return Boolean(offlineEnvelope?.ciphertext);
    }, { timeout: 90_000, message: 'the hub never stored the offline DM envelope' }).toBe(true);
    await expect.poll(() => bob!.page.evaluate(() => (window as any).__lostMailboxReceipt), {
      timeout: 30_000, message: 'the injected mailbox success receipt was not reached',
    }).not.toBe('');
    await expect.poll(async () => {
      await bob!.page.evaluate(() => (window as any).__iinpublic_app.getApp().durableDelivery.mailbox.drain());
      return mailboxPosts.filter((id) => id === offlineEnvelope!.id).length;
    }, { timeout: 60_000, message: 'the accepted envelope was not retried after the lost receipt' }).toBeGreaterThanOrEqual(2);

    // Somebody else who knows her id tries to delete it: only she (or Bob) can.
    await request.delete(`${mailboxUrl}/${encodeURIComponent(offlineEnvelope!.id)}`);
    await request.delete(`${mailboxUrl}/${encodeURIComponent(offlineEnvelope!.id)}`, { data: { proof: '0'.repeat(64) } });
    expect((await mailbox()).some((envelope) => envelope.id === offlineEnvelope!.id), 'a stranger deleted the message').toBe(true);

    // Alice's phone comes back on the same data, and the message is in her conversation with Bob.
    const offlineFor = Date.now();
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.offlineChatPhone, PHONE_PATH_PORTS.hub, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url, context });
    const aliceNotices = dmNotices(alice.page);
    expect(await userId(alice.page)).toBe(aliceId);
    await reopenConversationFromContacts(alice.page, bobId);
    await waitForMessageVisible(alice.page, text, 120_000);
    await expect.poll(async () => (await mailbox()).some((envelope) => envelope.id === offlineEnvelope!.id), {
      timeout: 60_000, message: 'the original mailbox envelope was not acknowledged',
    }).toBe(false);
    // Simulate a retry after remote acceptance: redeliver the same encrypted envelope and wait
    // until the receiver acknowledges it, then verify the visible message is still unique.
    const replay = await request.post(mailboxUrl, { data: offlineEnvelope });
    expect(replay.status()).toBe(201);
    await expect.poll(async () => (await mailbox()).some((envelope) => envelope.id === offlineEnvelope!.id), {
      timeout: 90_000, message: 'the replayed mailbox envelope was not acknowledged',
    }).toBe(false);
    await expect(alice.page.locator('#conversation-messages .message-text').filter({ hasText: text })).toHaveCount(1);
    test.info().annotations.push({ type: 'timing', description: `arrived ${Math.round((Date.now() - offlineFor) / 1000)} s after Alice's phone started again` });

    // The direct link comes back: a message each way is acknowledged over WebRTC.
    const bobLive = await sendUntilLive(bob.page, bobNotices, alice.page, bobId, aliceId);
    const aliceLive = await sendUntilLive(alice.page, aliceNotices, bob.page, aliceId, bobId);
    test.info().annotations.push({ type: 'timing', description: `link live again: Bob→Alice after ${bobLive} ms, Alice→Bob after ${aliceLive} ms more` });
  });
});
