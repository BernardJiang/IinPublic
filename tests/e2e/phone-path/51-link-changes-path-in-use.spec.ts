/**
 * FEAT-15: a link looks for a better path while Talks go over it, and nothing is lost or built anew: between two
 * phones, and between a phone and a browser (Chromium's own WebRTC on the other side), whichever of them made the
 * link's first offer. All are on one computer here, so the path found is as good as the old one; that a link moves
 * from mobile data to Wi-Fi is checked in p2p-path-move.test.ts and on real phones (native-app/64 and /65).
 */
import { expect, test, type Page } from '@playwright/test';
import { userWithId } from '../helpers/chosen-user-id';
import { closeUsers, openUser, resetPhonePath, userId, type JourneyUser } from './phone-path-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Link = { id: string; confirmed: boolean; initiator: boolean; looked: number };
const linkOf = (page: Page, other: string): Promise<Link | null> => page.evaluate((id) => (window as any).__iinpublic_peer_test?.()?.session(id) ?? null, other);
const send = (page: Page, to: string, title: string) => page.evaluate(async ({ title, recipient }) => {
  await (window as any).__iinpublic_app.getApp().offerTalkForE2e({
    id: String(await (window as any).__iinpublic_new_talk_id()), type: 'flow', title, language: 'en', authorName: 'Path', createdAt: new Date().toISOString(),
    questions: [{ id: 'q1', text: `${title}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: 'No', isIgnore: true, isTerminal: true }] }],
  }, [recipient]);
}, { title, recipient: to });
const seen = (page: Page, mark: string) => page.evaluate((mark) => new Set((document.querySelector('#talks-list')?.textContent ?? '').match(new RegExp(`${mark}-\\d+-end`, 'g')) ?? []).size, mark);

test.describe('A link changes its path while it is in use', () => {
  let one: JourneyUser | undefined;
  let two: JourneyUser | undefined;
  test.beforeEach(async ({ request }) => { await resetPhonePath(request); });
  test.afterEach(async () => { await closeUsers(one, two); one = two = undefined; });

  for (const [name, first, second, offers] of [
    ['between two phones', 'phoneA', 'phoneB', null],
    ['between a phone and a browser that offered', 'phoneA', 'hub', 'browser'],
    ['between a phone that offered and a browser', 'phoneA', 'hub', 'phone'],
  ] as const) {
    test(name, async ({ browser }) => {
      test.setTimeout(240_000);
      one = await openUser(browser, 'Alice', first);
      two = await openUser(browser, 'Bob', second, offers ? { initScript: [userWithId(offers === 'browser' ? 'lowest' : 'highest')] } : {});
      const [a, b] = [one.page, two.page];
      const [aliceId, bobId] = [await userId(a), await userId(b)];
      await a.evaluate((other) => (window as any).__iinpublic_app.getApp().peerMeshService.openPersonalLink?.(other), bobId);
      const links = async () => Promise.all([linkOf(a, bobId), linkOf(b, aliceId)]);
      await expect.poll(async () => { const [x, y] = await links(); return !!x?.confirmed && !!y?.confirmed && x.id === y.id; }, { timeout: 60_000, message: 'the two should be linked' }).toBe(true);
      const before = (await links())[0]!;
      if (offers) expect(before.initiator, 'who made the first offer').toBe(offers === 'phone');

      let going = true;
      const sent = [0, 0];
      const exchange = Promise.all(([[a, bobId, 'from-a'], [b, aliceId, 'from-b']] as const).map(async ([page, to, mark], index) => {
        while (going) { await send(page, to, `${mark}-${sent[index]!}-end`); sent[index]! += 1; await page.waitForTimeout(250); }
      }));
      try {
        // Once from each side; two looks of one link are at least 5 s apart.
        for (const [round, [page, other]] of ([[a, bobId], [b, aliceId]] as const).entries()) {
          await expect.poll(async () => (await seen(a, 'from-b')) > round * 3 && (await seen(b, 'from-a')) > round * 3, { timeout: 60_000, message: 'Talks should go both ways' }).toBe(true);
          await page.evaluate((id) => (window as any).__iinpublic_peer_test().seekPath(id), other);
          await expect.poll(async () => (await links()).map((link) => link?.looked), { timeout: 20_000, message: `look ${round + 1} on both sides` }).toEqual([round + 1, round + 1]);
        }
        await a.waitForTimeout(1_000);
      } finally {
        going = false;
        await exchange;
      }
      await expect.poll(async () => [await seen(b, 'from-a'), await seen(a, 'from-b')], { timeout: 60_000, message: 'every Talk should arrive' }).toEqual(sent);
      expect((await links()).map((link) => link && [link.id, link.confirmed]), 'the same link as before').toEqual([[before.id, true], [before.id, true]]);
    });
  }
});
