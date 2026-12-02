/**
 * Recovery (OPEN-121 follow-on): the sender's phone dies right after a burst of messages to a phone
 * that is off. Alice and Bob match; Bob's app closes and his node stops. Alice writes five messages
 * back to back and, 3.5 s after the last one shows, her node is killed (SIGKILL: no shutdown work,
 * like a crash or the OS killing the app) before any mailbox copy is queued.
 *
 * Alice's app and node start again on the same data, then Bob's do. Every message Alice still has
 * must reach Bob exactly once: anything left undelivered at the crash is sent after the restart, and
 * a copy that went out both before and after it shows once.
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
const shownTexts = (page: Page) => page.locator('#conversation-messages .message-text').allTextContents();
const drainNow = (page: Page) => page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.drainMailbox?.());
const BURST = 5;
/**
 * After the last message shows: after the saves land (~2.9 s for a burst of five on the phone path:
 * a save waits for storage to confirm, about 1.5 s with the node's disk gathering writes for 1 s,
 * and the next save follows it), before the 5 s ack timeout queues any mailbox copy, so everything
 * Bob gets is sent by the DM outbox after Alice's restart. Killed sooner, Alice keeps only what was
 * stored (PHONE_PATH_KILL_AFTER_MS=1200: 1 of 5); those not stored never showed as delivered.
 * PHONE_PATH_DEBUG_LOG=<file> notes the save times.
 */
const KILL_AFTER_MS = Number(process.env.PHONE_PATH_KILL_AFTER_MS) || 3_500;

test.describe('The sender is killed right after a burst', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let alicePhone: SpecPhoneNode | undefined;
  let bobPhone: SpecPhoneNode | undefined;
  let aliceDir = '';
  let bobDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    aliceDir = specDataDir('crash-sender', PHONE_PATH_SPEC_PORTS.crashSenderPhone);
    bobDir = specDataDir('crash-receiver', PHONE_PATH_SPEC_PORTS.crashReceiverPhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await alicePhone?.stop();
    await bobPhone?.stop();
    alicePhone = bobPhone = undefined;
    fs.rmSync(aliceDir, { recursive: true, force: true });
    fs.rmSync(bobDir, { recursive: true, force: true });
  });

  test('every message the sender still has after the crash reaches the receiver once', async ({ browser }) => {
    // Was opt-in until the DM outbox (core/dm-outbox.ts, 2026-12-01): nothing durable marked a
    // message undelivered before its mailbox journal entry, and each save also waited ~1.5 s for a
    // graph refresh, so a crash lost messages (2 of 5 kept in test:all run 5).
    test.setTimeout(420_000);
    alicePhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.crashSenderPhone, PHONE_PATH_PORTS.hub, aliceDir);
    bobPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.crashReceiverPhone, PHONE_PATH_PORTS.hub, bobDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: alicePhone.url });
    const debugLog = process.env.PHONE_PATH_DEBUG_LOG;
    const note = (line: string) => { if (debugLog) fs.appendFileSync(debugLog, `${new Date().toISOString()} ${line}\n`); };
    alice.page.on('console', (m) => { if (/\[dm-(save|outbox)\]/.test(m.text())) note(`[alice] ${m.text()}`); });
    bob = await openUser(browser, 'Bob', 'phoneB', { baseUrl: bobPhone.url });
    const { aliceId, bobId } = await matchIntoConversation(actor(alice), actor(bob));

    // Bob's phone is off.
    const bobContext = bob.context;
    await bob.page.close();
    await bobPhone.stop();
    bobPhone = undefined;

    // Alice writes a burst; her phone dies a moment after the last one shows.
    await reopenConversationFromContacts(alice.page, bobId);
    const stamp = Date.now();
    const burst = Array.from({ length: BURST }, (_, i) => `crash burst ${i + 1} ${stamp}`);
    const composer = alice.page.locator('#conversation-message-input');
    for (const text of burst) {
      await composer.fill(text);
      await alice.page.locator('#send-conversation-message').click();
      await expect(composer).toHaveValue('');
    }
    await expect.poll(async () => (await shownTexts(alice!.page)).filter((t) => t.includes(String(stamp))).length, {
      timeout: 15_000,
    }).toBe(BURST);
    note(`all ${BURST} shown; killing in ${KILL_AFTER_MS} ms`);
    await new Promise((resolve) => setTimeout(resolve, KILL_AFTER_MS));
    note('killed');
    const aliceContext = alice.context;
    await alicePhone.kill();
    await alice.page.close();

    // Alice's phone starts again on the same data.
    alicePhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.crashSenderPhone, PHONE_PATH_PORTS.hub, aliceDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: alicePhone.url, context: aliceContext });
    await reopenConversationFromContacts(alice.page, bobId);
    // All five were stored before the kill.
    let kept: string[] = [];
    await expect.poll(async () => {
      const shown = await shownTexts(alice!.page);
      kept = burst.filter((text) => shown.includes(text));
      return kept.length;
    }, { timeout: 30_000, message: 'the sender lost messages it had shown before the crash' }).toBe(BURST)
      .finally(() => note(`sender kept ${kept.length} of ${BURST}`));

    // Bob's phone comes back: he gets each kept message once.
    bobPhone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.crashReceiverPhone, PHONE_PATH_PORTS.hub, bobDir);
    bob = await openUser(browser, 'Bob', 'phoneB', { baseUrl: bobPhone.url, context: bobContext });
    await reopenConversationFromContacts(bob.page, aliceId);
    await expect.poll(async () => {
      await drainNow(bob!.page);
      const shown = await shownTexts(bob!.page);
      return kept.filter((text) => shown.filter((s) => s === text).length !== 1);
    }, {
      timeout: 120_000, intervals: [2_000, 3_000, 5_000],
      message: 'kept messages that Bob does not have exactly once',
    }).toEqual([]);
    const aliceShown = await shownTexts(alice.page);
    expect(kept.filter((text) => aliceShown.filter((s) => s === text).length !== 1), 'shown twice on the sender').toEqual([]);
  });
});
