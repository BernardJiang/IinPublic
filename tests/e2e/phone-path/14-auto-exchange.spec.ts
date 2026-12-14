/**
 * Automatic Talk exchange (OPEN-112) across two phones (docs/testing/journey-coverage.md):
 *   J-AUTO-01  a private Talk switched to Broadcast reaches the other phone with no send step and
 *              is answered with "Auto";
 *   J-AUTO-02  the chatbot answers a later Talk from what it learnt, and the asker records the match;
 *   J-AUTO-03  a starter tag both people like is exchanged within seconds.
 * The journey body is shared with stage2/98 (browsers) and native-app/42 (real phones):
 * tests/e2e/journeys/auto-exchange-journey.ts. Here it runs on the phone route (OPEN-121).
 */
import { expect, test } from '@playwright/test';
import { autoExchangeJourney } from '../journeys/auto-exchange-journey';
import type { TestActor } from '../helpers/test-actor';
import { closeUsers, openUser, resetPhonePath, PHONE_NODE_CORE_TOKEN, type JourneyUser } from './phone-path-helpers';
import { createSimpleFlowTalk } from '../helpers/broadcast-cancellation-helpers';
import { localIncomingClustersIncludeTitle } from '../helpers/talks-matching-flow';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('Automatic Talk exchange across two phones', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('J-AUTO-01..03: a public Talk arrives with no tap, and the chatbot answers the next one', async ({ browser }) => {
    test.setTimeout(420_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const { timings } = await autoExchangeJourney(actor(alice), actor(bob));
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(timings) });
  });

  test('the sender Node offers a public Talk to a newcomer while its window is closed', async ({ browser, request }) => {
    test.setTimeout(240_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    const nodeUrl = alice.nodeUrl!;
    const core = async (command: unknown) => {
      const result = await request.post(`${nodeUrl}/api/core`, {
        headers: { authorization: `Bearer ${PHONE_NODE_CORE_TOKEN}` }, data: { request: command },
      });
      expect(result.ok(), await result.text()).toBe(true);
      return (await result.json()).value;
    };
    expect((await core({ name: 'core.capabilities' })).features).toContain('nodeBroadcastOn');
    const title = `Closed sender ${Date.now()}`;
    const privateTitle = `Private sender ${Date.now()}`;
    await createSimpleFlowTalk(alice.page, title, 'Yes', 'No', { isPublic: true });
    await createSimpleFlowTalk(alice.page, privateTitle, 'Yes', 'No', { isPublic: false });
    await expect.poll(async () => {
      const rows = Object.values(await core({ name: 'collection.snapshot', collection: 'myTalks' })) as Array<{ title: string; disabled?: boolean }>;
      return [rows.find((row) => row.title === title)?.disabled, rows.find((row) => row.title === privateTitle)?.disabled];
    }, { timeout: 30_000 }).toEqual([false, true]);
    await core({ name: 'peer.nativeForeground', foreground: false });
    try {
      await alice.page.close();
      bob = await openUser(browser, 'Bob', 'phoneB');
      await expect.poll(() => localIncomingClustersIncludeTitle(bob!.page, title), { timeout: 120_000 }).toBe(true);
      expect(await localIncomingClustersIncludeTitle(bob.page, privateTitle)).toBe(false);
    } finally {
      // The node keeps this flag across a device erase (a real phone's app stays in front), so
      // left false it held phone A in the background for every later spec on the same node:
      // spec 15's starter tags never reached Bob (phone-path shard 1, test:all 2026-12-14).
      await core({ name: 'peer.nativeForeground', foreground: true });
    }
  });
});
