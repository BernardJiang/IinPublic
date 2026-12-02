/**
 * Nearby v3 (docs/design/nearby-and-place-chatrooms.md §3.7) on phone-like nodes: each device signs
 * a card, the hub introduces the two to each other, and a gossip
 * swap crosses a real WebRTC link that the receiving side opened because of a signed knock.
 * One-sided lists (a knock from someone the receiver does not list) are pinned by
 * src/test/unit/nearby-v3-link.test.ts.
 */
import { expect, test } from '@playwright/test';
import { closeUsers, openUser, resetPhonePath, userId, type JourneyUser } from './phone-path-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Diagnostics = {
  list: Array<{ userId: string; distanceMeters: number }>;
  card: string | null;
  stats: { swaps: number; failedSwaps: number; busy: number; answered: number; size: number };
};

const diagnostics = (user: JourneyUser): Promise<Diagnostics | null> =>
  user.page.evaluate(() => (window as any).__iinpublicNearbyV3?.() ?? null);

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
      await alice.page.evaluate(() => {
        const app = (window as any).__iinpublic_app.getApp();
        const host = app.deviceGraphHost;
        const current = host.current.bind(host);
        const service = app.nearbyV3.service;
        const refresh = service.refresh.bind(service);
        (window as any).__nearbyReceipt = '';
        (window as any).__nearbyRefreshes = 0;
        (window as any).__nearbyReclaims = 0;
        (window as any).__nearbyReplayFailed = false;
        (window as any).__nearbyOriginalAcked = false;
        service.refresh = (...args: any[]) => {
          (window as any).__nearbyRefreshes += 1;
          if ((window as any).__nearbyReclaims > 0 && !(window as any).__nearbyReplayFailed) {
            (window as any).__nearbyReplayFailed = true;
            throw new Error('injected Nearby replay failure');
          }
          return refresh(...args);
        };
        host.current = () => {
          const core = current();
          if (!core) return core;
          return async (value: any) => {
            if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
              && String(value.receipt?.intentId || '').startsWith('nearby:refresh:')
              && !(window as any).__nearbyReceipt) {
              (window as any).__nearbyReceipt = value.receipt.intentId;
              throw new Error('injected lost Nearby refresh receipt');
            }
            const result = await core(value);
            if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
              && value.receipt?.intentId === (window as any).__nearbyReceipt) {
              (window as any).__nearbyOriginalAcked = true;
            }
            if (value.name === 'domain.pending' && Array.isArray(result)
              && result.some((intent: any) => intent.intentId === (window as any).__nearbyReceipt)) {
              (window as any).__nearbyReclaims += 1;
            }
            return result;
          };
        };
        return app.nearbyRuntime.refresh();
      });
      await expect.poll(() => alice!.page.evaluate(() => (window as any).__nearbyReceipt), { timeout: 30_000 }).not.toBe('');
      await expect.poll(async () => {
        await alice!.page.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.drain());
        return alice!.page.evaluate(() => (window as any).__nearbyReplayFailed
          && (window as any).__nearbyOriginalAcked
          && (window as any).__nearbyRefreshes >= 3 && (window as any).__nearbyReclaims >= 2);
      }, { timeout: 60_000 }).toBe(true);
      await expect.poll(async () => (await diagnostics(alice!))?.list.map((entry) => entry.userId) ?? [],
        { timeout: 30_000 }).toContain(bobId);
    }

    const before = (await diagnostics(bob))!.stats.answered;
    await alice.page.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyV3.service.gossipNow());
    const after = await diagnostics(alice);
    expect(after!.stats.failedSwaps, 'the swap should get an answer over the link').toBe(0);
    expect(after!.stats.swaps).toBeGreaterThanOrEqual(1);
    await expect.poll(async () => (await diagnostics(bob!))!.stats.answered,
      { timeout: 20_000, message: 'Bob should have answered Alice\'s swap' }).toBeGreaterThan(before);
    // The swap kept both on each other's list.
    expect((await diagnostics(alice))!.list.map((entry) => entry.userId)).toEqual([bobId]);
  });
});
