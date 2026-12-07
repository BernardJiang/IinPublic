/**
 * Mixed versions: DMs between a current app and one from before DM acknowledgements (OPEN-121
 * follow-on "Cross-platform and compatibility", 2026-11-29). The old build is v1.0.286 (the
 * Play/website release of 2026-11-23; `dm-ack` came with OPEN-122 on 2026-11-27). Bob runs as that
 * build through the protocol stand-in (his own phone node started with IINPUBLIC_TEST_LEGACY_DM_V1=1,
 * and `window.__test_legacy_dm_v1` in his page): he sends no ack, ignores one,
 * and counts a DM as delivered once the channel takes it.
 *
 *   current → old: Alice gets no ack, so after 5 s her app also queues the DM to the mailbox. Bob
 *     has it live AND from the mailbox, and must show it exactly once — also after his app restarts.
 *   old → current: Bob's DM reaches Alice once; her ack is ignored without harm.
 *
 * With PHONE_PATH_LEGACY_ROOT=<checkout of v1.0.286 with `npm run build:embedded` done>, Bob runs the
 * real released build instead of the stand-in: his phone node and web bundle come from that
 * checkout (its dist/), against the current hub, and his "restart" stops and starts that node on
 * the same data.
 */
import { expect, test, type Page } from '@playwright/test';
import { waitForMessageVisible } from '../helpers/fast-dm-setup';
import type { TestActor } from '../helpers/test-actor';
import { matchIntoConversation, reopenConversationFromContacts } from '../journeys/talk-match-chat-journey';
import {
  closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, userId, type JourneyUser, type OpenUserOptions,
} from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/** A checkout of the old release with its dist/ built; unset → the protocol stand-in. */
const LEGACY_ROOT = process.env.PHONE_PATH_LEGACY_ROOT || '';
const BOB_LABEL = LEGACY_ROOT ? 'Bob (real v1.0.286)' : 'Bob (v1.0.286 DMs)';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

function dmNotices(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (text.startsWith('[dm-notify]') && !text.includes('still at')) lines.push(text);
  });
  return lines;
}

/** "[Mailbox] Draining N envelope(s)" lines: a mailbox copy reached this app. */
function mailboxDrains(page: Page): number[] {
  const counts: number[] = [];
  page.on('console', (msg) => {
    const match = /^\[Mailbox\] Draining (\d+) envelope/.exec(msg.text());
    if (match) counts.push(Number(match[1]));
  });
  return counts;
}

/** Drain this app's mailbox now (the app also does it on its own timer and at start). */
const drainNow = (page: Page) => page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.drainMailbox?.());

const shown = (page: Page, text: string) => page.locator('#conversation-messages .message-text').filter({ hasText: text }).count();

async function send(page: Page, text: string): Promise<void> {
  const composer = page.locator('#conversation-message-input');
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await composer.fill(text);
  await page.locator('#send-conversation-message').click();
  await expect(composer).toHaveValue('');
}

test.describe('Mixed versions: a current phone and one without DM acks', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let legacyNode: { url: string; stop: () => Promise<void> } | undefined;
  let legacyDataDir = '';

  /** Bob's phone: the real old build's node, or phone B with the stand-in flag. */
  async function openBob(browser: Parameters<typeof openUser>[0], extra: OpenUserOptions = {}): Promise<JourneyUser> {
    // The stand-in: a phone node of this build whose DM links behave as v1.0.286's (the node
    // carries DMs now, so the page's flag alone would leave its node sending acks).
    legacyNode ??= await startPhoneNode(PHONE_PATH_SPEC_PORTS.legacyPhone, PHONE_PATH_PORTS.hub, legacyDataDir, LEGACY_ROOT || undefined,
      LEGACY_ROOT ? {} : { IINPUBLIC_TEST_LEGACY_DM_V1: '1' });
    if (!LEGACY_ROOT) {
      const user = await openUser(browser, BOB_LABEL, 'phoneB', { ...extra, baseUrl: legacyNode.url, legacyDmV1: true });
      return { ...user, releasePhone: async () => { await legacyNode?.stop(); legacyNode = undefined; } };
    }
    const user = await openUser(browser, BOB_LABEL, 'phoneB', { ...extra, baseUrl: legacyNode.url });
    return { ...user, releasePhone: async () => { await legacyNode?.stop(); legacyNode = undefined; } };
  }

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    legacyDataDir = specDataDir('legacy', PHONE_PATH_SPEC_PORTS.legacyPhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await legacyNode?.stop();
    legacyNode = undefined;
  });

  test('current → old goes live and by mailbox and shows once; old → current shows once', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openBob(browser);
    const aliceNotices = dmNotices(alice.page);
    const bobDrains = mailboxDrains(bob.page);
    await matchIntoConversation(actor(alice), actor(bob));
    const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];

    // current → old: no ack comes back, so the mailbox carries it too.
    const toOld = `current to old ${Date.now()}`;
    await reopenConversationFromContacts(alice.page, bobId);
    await reopenConversationFromContacts(bob.page, aliceId);
    const seen = aliceNotices.length;
    await send(alice.page, toOld);
    await waitForMessageVisible(bob.page, toOld, 30_000);
    await expect.poll(() => aliceNotices.slice(seen).join('\n'), {
      timeout: 30_000, message: 'Alice never fell back to the mailbox for an unacknowledged DM',
    }).toContain('queueing to mailbox');
    // The mailbox copy arrives as well (Bob drains it); it must not add a second message.
    const drainsBefore = bobDrains.length;
    await expect.poll(async () => {
      await drainNow(bob!.page);
      return bobDrains.slice(drainsBefore).some((count) => count > 0);
    }, { timeout: 60_000, intervals: [1_000, 2_000], message: 'the mailbox copy never reached Bob' }).toBe(true);
    expect(await shown(bob.page, toOld), 'the old app shows the DM twice (live + mailbox)').toBe(1);
    expect(await shown(alice.page, toOld)).toBe(1);

    // After the old app restarts (it drains its mailbox at start) it is still there once.
    const context = bob.context;
    await bob.page.close();
    await bob.releasePhone?.();
    bob = await openBob(browser, { context });
    expect(await userId(bob.page)).toBe(bobId);
    await reopenConversationFromContacts(bob.page, aliceId);
    await waitForMessageVisible(bob.page, toOld, 60_000);
    await drainNow(bob.page);
    expect(await shown(bob.page, toOld), 'shown twice after the old app restarted').toBe(1);

    // old → current.
    const toCurrent = `old to current ${Date.now()}`;
    await send(bob.page, toCurrent);
    await reopenConversationFromContacts(alice.page, bobId);
    await waitForMessageVisible(alice.page, toCurrent, 60_000);
    await drainNow(alice.page);
    expect(await shown(alice.page, toCurrent), 'the current app shows the old app\'s DM twice').toBe(1);
    expect(await shown(bob.page, toCurrent)).toBe(1);
  });
});
