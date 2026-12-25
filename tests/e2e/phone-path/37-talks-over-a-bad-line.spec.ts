/**
 * Many Talks over a line that is slow and breaks every few seconds (2026-12-25). None ever arrived:
 * what was on the way at a break was sent again from its start, each new connection was made slower
 * by the messages of all the ones before it, and after a break the other side did not answer.
 * Chrome slows Ann's line, WebRTC included.
 */
import { expect, test } from '@playwright/test';
import { closeUsers, openUser, resetPhonePath, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/* eslint-disable @typescript-eslint/no-explicit-any */
const TALKS = 100;
const BYTES_PER_SECOND = Number(process.env.PHONE_PATH_BAD_LINE_BPS || '20000');
const PACKET_LOSS_PERCENT = Number(process.env.PHONE_PATH_BAD_LINE_LOSS || '0');
const BREAK_EVERY_MS = 3_000;

test.describe('Talks over a bad line', () => {
  let ann: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let breaking = false;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => {
    breaking = false;
    await closeUsers(ann, bob);
    await phone?.stop();
    ann = bob = phone = undefined;
  });

  test('all arrive though the connection breaks every few seconds', async ({ browser }) => {
    test.setTimeout(300_000);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.lateLinkPhone, PHONE_PATH_PORTS.hub);
    [ann, bob] = await Promise.all([openUser(browser, 'Ann', 'hub'), openUser(browser, 'Bob', 'phoneB', { baseUrl: phone.url })]);
    const [a, b] = [ann, bob];
    const [annId, bobId] = await Promise.all([userId(a.page), userId(b.page)]);
    // From someone he knows: a stranger's Talks are limited per minute.
    await b.page.evaluate((id) => {
      const me = (window as any).__iinpublic_app.getApp().currentUser;
      me.knownPeople = [...(me.knownPeople ?? []), { userId: id, labels: ['friend'], addedAt: new Date() }];
    }, annId);
    const linked = (page: typeof a.page, other: string) => page.evaluate(async (id) => (await (window as any).__iinpublic_peer_test?.()?.session?.(id))?.confirmed === true, other).catch(() => false);
    await expect.poll(async () => (await Promise.all([linked(a.page, bobId), linked(b.page, annId)])).every(Boolean), { timeout: 60_000, message: 'Ann and Bob should be linked' }).toBe(true);

    const network = await a.page.context().newCDPSession(a.page);
    await network.send('Network.enable');
    await network.send('Network.emulateNetworkConditions', { offline: false, latency: 100, uploadThroughput: BYTES_PER_SECOND, downloadThroughput: BYTES_PER_SECOND, packetLoss: PACKET_LOSS_PERCENT } as any);

    const [initiator, other] = annId.localeCompare(bobId) < 0 ? [a.page, bobId] : [b.page, annId];
    const reconnectMs: number[] = [];
    breaking = true;
    const breaker = (async () => {
      while (breaking) {
        await new Promise((resolve) => setTimeout(resolve, BREAK_EVERY_MS));
        if (!breaking) return;
        const again = await initiator.evaluate((id) => (window as any).__iinpublic_peer_test().reconnect(id, 20_000), other).catch(() => undefined);
        if (again?.ok) reconnectMs.push(Number(again.ms));
      }
    })();

    const startedAt = Date.now();
    await a.page.evaluate(async ({ count, to }) => {
      const app = (window as any).__iinpublic_app.getApp();
      await Promise.all(Array.from({ length: count }, async (_, n) => {
        await app.offerTalkForE2e({ id: String(await (window as any).__iinpublic_new_talk_id()), type: 'flow', title: `Walk ${n}`, language: 'en', authorName: 'Ann', createdAt: new Date().toISOString(),
          questions: [{ id: 'q1', text: `Would you join walk number ${n}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: 'No', isIgnore: true, isTerminal: true }] }] }, [to]);
      }));
    }, { count: TALKS, to: bobId });
    const listed = (): Promise<number> => b.page.evaluate(async () => {
      const rows = (await (window as any).__iinpublic_app.getApp().getLocalIncomingClustersForE2e()) ?? [];
      return new Set(rows.map((row: any) => String(row?.title)).filter((title: string) => /^Walk \d+$/.test(title))).size;
    });
    try {
      await expect.poll(listed, { timeout: 180_000, intervals: [1_000], message: 'every Talk should be on the list' }).toBe(TALKS);
    } finally {
      breaking = false;
      console.log(`[bad-line] ${await listed().catch(() => -1)} of ${TALKS} Talks after ${Date.now() - startedAt} ms, ${reconnectMs.length} new connections (ms: ${reconnectMs.join(' ')}), ${initiator === a.page ? 'the phone answers' : 'the phone offers'}`);
      await breaker;
    }
    expect(reconnectMs.length, 'the connection should have been replaced on the way').toBeGreaterThan(2);
    // Usually 3-4 s. It was 8-10 s while the phone took a new offer only when it had noticed for itself
    // that the old connection was dead.
    expect([...reconnectMs].sort((x, y) => x - y)[Math.floor(reconnectMs.length / 2)], 'a new connection should be up soon after a break').toBeLessThan(6_000);
  });
});
