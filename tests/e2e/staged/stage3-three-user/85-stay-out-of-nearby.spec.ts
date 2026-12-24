/**
 * A page opened with `?nearby=off` stays out of Nearby, yet still exchanges Talks in a private room.
 * The mobile-data tests (native-app/29 and /39) run on www.iinpublic.com with it: on 2026-12-24 both
 * test phones kept matching with a real person there.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { createTagTalkViaEditor, findIncomingTalkIdByTitle } from '../../helpers/talk-demo-ui';
import { forceJoinRoom, nearbyListIds } from '../../native-app/helpers/native-app';

/* eslint-disable @typescript-eslint/no-explicit-any */
function audienceIds(page: Page, roomId: string): Promise<string[]> {
  return page.evaluate(async (room) => {
    const app = (window as any).__iinpublic_app.getApp();
    const receivers = await app.resolveBroadcastReceivers(room, app.uiManager.getCurrentChatroomMembers());
    return (receivers ?? []).map((receiver: { userId: string }) => receiver.userId);
  }, roomId);
}

test.describe('Staying out of Nearby', () => {
  const browsers: Browser[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => { await clearGunForStage3Spec(); });
  test.afterAll(async () => {
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await clearGunForStage3Spec();
  });

  test('Tom and Eve meet; Jerry, opened with nearby=off, is met by nobody but still trades Talks with Tom in a private room', async () => {
    test.setTimeout(240_000);
    browsers.push(...await Promise.all([0, 1, 2].map(() => chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] }))));
    // Jerry is there first: whoever finds Eve would have found Jerry before.
    const { page: jerry } = await bootstrapUser(browsers[0], 'Jerry', 'Jerry Hidden', 30_000, `${webAppURLStableChatroom()}&nearby=off`);
    const { page: tom } = await bootstrapUser(browsers[1], 'Tom', 'Tom Seen', 30_000);
    const { page: eve } = await bootstrapUser(browsers[2], 'Eve', 'Eve Seen', 30_000);
    const [jerryId, tomId, eveId] = await Promise.all([jerry, tom, eve].map((page) =>
      page.evaluate(() => String((window as any).__iinpublic_app.getApp().currentUser.id))));

    await expect.poll(() => nearbyListIds(tom), { timeout: 60_000 }).toEqual([eveId]);
    await expect.poll(() => nearbyListIds(eve), { timeout: 60_000 }).toEqual([tomId]);
    expect(await nearbyListIds(jerry)).toEqual([]);

    const room = `private-${Date.now()}`;
    await Promise.all([jerry, tom].map((page) => forceJoinRoom(page, room)));
    await expect.poll(() => audienceIds(jerry, room), { timeout: 60_000 }).toEqual([tomId]);
    await expect.poll(() => audienceIds(tom, room), { timeout: 60_000 }).toContain(jerryId);
    for (const [from, to, title] of [[tom, jerry, `${room}-from-tom`], [jerry, tom, `${room}-from-jerry`]] as const) {
      const { talkId } = await createTagTalkViaEditor(from, { title });
      await from.evaluate((id) => (window as any).__iinpublic_app.getApp().deliverPendingBroadcastTalksForE2e(1, { talkIds: [id] }), talkId);
      await expect.poll(() => findIncomingTalkIdByTitle(to, title).catch(() => ''), { timeout: 60_000 }).toBe(talkId);
    }
    expect(await nearbyListIds(jerry)).toEqual([]);
    expect(await nearbyListIds(eve)).not.toContain(jerryId);
  });
});
