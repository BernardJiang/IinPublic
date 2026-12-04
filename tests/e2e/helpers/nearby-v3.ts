import { expect, type Page } from '@playwright/test';

/**
 * Nearby is each user's own list (docs/design/nearby-and-place-chatrooms.md §3.7) and has no
 * goodbye: someone who left (or who left while I was away, still on my saved list) drops off when
 * my next swap with them gets no answer. A swap goes to one random person on my list per gossip
 * period, so instead of waiting out periods this runs swaps now until the local roster has the
 * expected size. The hub's audience count can retain a departed card until its expiry.
 */
export async function expectNearbyRoster(page: Page, expected: number, message?: string): Promise<void> {
  const people = page.locator('[data-testid="nearby-person-row"]');
  await expect
    .poll(async () => {
      // Observe the headcount while a swap is in flight; awaiting two slow connection attempts
      // here can hide an already-updated count until after the assertion's timeout.
      await page.evaluate(() => {
        const w = window as any;
        if (w.__e2eNearbySwapRunning) return;
        const service = w.__iinpublic_app?.getApp?.()?.nearbyV3?.service;
        if (!service) return;
        w.__e2eNearbySwapRunning = true;
        void Promise.resolve(service.gossipNow()).catch(() => undefined)
          .finally(() => { w.__e2eNearbySwapRunning = false; });
      }).catch(() => undefined);
      return people.count();
    // A failed swap retries after connection attempts and can exceed 60 seconds under load.
    }, { timeout: 120_000, intervals: [500, 1_000], ...(message ? { message } : {}) })
    .toBe(expected);
}

/**
 * Put everyone in one new Place: the first page creates it, the others enter it. Places are still
 * shared rooms with a hub roster and the classic mesh overlay; Nearby is not (each user's own list,
 * links only for a reason), so specs about room-wide mesh topology run in a Place.
 */
export async function enterNewPlaceTogether(pages: Page[], name: string): Promise<string> {
  const [creator, ...others] = pages;
  if (!creator) throw new Error('enterNewPlaceTogether needs at least one page');
  const roomOf = (page: Page) => page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentChatroomId || ''));
  await creator.click('.nav-btn[data-view="chatrooms"]');
  await creator.click('#create-custom-chatroom-btn');
  await creator.locator('[data-testid="custom-room-name-input"]').fill(name);
  await creator.locator('[data-testid="custom-room-submit-btn"]').click();
  await expect.poll(() => roomOf(creator), { timeout: 15_000 }).toMatch(/^place_/);
  const placeId = await roomOf(creator);
  for (const page of others) {
    await page.evaluate((id) => (window as any).__iinpublic_app?.getApp?.()?.uiManager?.emit('chatroomChanged', id), placeId);
    await expect.poll(() => roomOf(page), { timeout: 15_000 }).toBe(placeId);
  }
  return placeId;
}
