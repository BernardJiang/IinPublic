/**
 * Nearby v3 (docs/design/nearby-and-place-chatrooms.md §3.7) on phone-like nodes: each device signs
 * a card, the hub introduces the two to each other, and a gossip
 * swap crosses a real WebRTC link that the receiving side opened because of a signed knock.
 * One-sided lists (a knock from someone the receiver does not list) are pinned by
 * src/test/unit/nearby-v3-link.test.ts.
 */
import { expect, test } from '@playwright/test';
import { closeUsers, openUser, resetPhonePath, userId, type JourneyUser } from './phone-path-helpers';
import { expectNearbyRefreshRecovery, expectNearbyStartRecovery, expectNearbyStopRecovery } from '../helpers/nearby-receipt-recovery';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Diagnostics = {
  list: Array<{ userId: string; distanceMeters: number }>;
  card: string | null;
  stats: { swaps: number; failedSwaps: number; busy: number; answered: number; size: number };
};

const diagnostics = (user: JourneyUser): Promise<Diagnostics | null> =>
  user.page.evaluate(() => (window as any).__iinpublic_peer_test?.()?.nearbyDiagnostics() ?? null);

test.describe('Nearby v3: personal lists and a gossip swap between two phones', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
  });

  test('cards → hub introductions → each lists the other → a swap over a knocked link', async ({ browser }) => {
    test.setTimeout(180_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'phoneB');
    const [aliceId, bobId] = [await userId(alice.page), await userId(bob.page)];

    // Bob may have asked the hub before Alice's card reached it; an empty list asks again.
    await expect.poll(async () => (await diagnostics(alice!))?.list.map((entry) => entry.userId) ?? [],
      { timeout: 60_000, message: 'Alice should list Bob' }).toEqual([bobId]);
    await expect.poll(async () => (await diagnostics(bob!))?.list.map((entry) => entry.userId) ?? [],
      { timeout: 90_000, message: 'Bob should list Alice' }).toEqual([aliceId]);
    expect((await diagnostics(alice))!.list[0]!.distanceMeters).toBe(0);

    if (process.env.E2E_INJECT_NEARBY_RECEIPT_LOSS === '1') {
      expect(await alice.page.evaluate(() => (window as any).__iinpublic_app.getApp().gunService.isNativeNode())).toBe(true);
      await expectNearbyRefreshRecovery(alice.page);
      await expect.poll(async () => (await diagnostics(alice!))?.list.map((entry) => entry.userId) ?? [],
        { timeout: 30_000 }).toContain(bobId);
    }

    if (process.env.E2E_INJECT_NEARBY_STOP_FAILURE === '1') {
      expect(await alice.page.evaluate(() => (window as any).__iinpublic_app.getApp().gunService.isNativeNode())).toBe(true);
      await expectNearbyStopRecovery(alice.page);
      await expect.poll(async () => (await diagnostics(alice!))?.list.map((entry) => entry.userId) ?? [],
        { timeout: 60_000 }).toContain(bobId);
    }
    if (process.env.E2E_INJECT_NEARBY_START_RECEIPT_LOSS === '1') {
      expect(await alice.page.evaluate(() => (window as any).__iinpublic_app.getApp().gunService.isNativeNode())).toBe(true);
      await expectNearbyStartRecovery(alice.page);
      await expect.poll(async () => (await diagnostics(alice!))?.list.map((entry) => entry.userId) ?? [],
        { timeout: 60_000 }).toContain(bobId);
    }

    const before = (await diagnostics(bob))!.stats.answered;
    // Count from this swap: a routine swap before it may have timed out while the link opened
    // under load (test:all 2026-12-18 saw one), and a silent swap is asked once more by design.
    const aliceBefore = (await diagnostics(alice))!.stats;
    await alice.page.evaluate(() => (window as any).__iinpublic_peer_test().gossipNow());
    const after = await diagnostics(alice);
    const swaps = after!.stats.swaps - aliceBefore.swaps;
    const failed = after!.stats.failedSwaps - aliceBefore.failedSwaps;
    expect(swaps, 'Alice should have swapped with Bob').toBeGreaterThanOrEqual(1);
    expect(failed, 'the swap should get an answer over the link (at most its one retry)').toBeLessThan(swaps);
    await expect.poll(async () => (await diagnostics(bob!))!.stats.answered,
      { timeout: 20_000, message: 'Bob should have answered Alice\'s swap' }).toBeGreaterThan(before);
    // The swap kept both on each other's list.
    expect((await diagnostics(alice))!.list.map((entry) => entry.userId)).toEqual([bobId]);
  });
});
