/**
 * Many Talks at once to a phone that needs a while for them (BUG-3, 2026-12-24). The sender got no
 * acknowledgement while the phone was working through them, and sent all that was not acknowledged
 * again after 3, 6, 12 … seconds: the phone spent half of its time taking in what it already had.
 * Bob's node is stopped for a moment again and again, as a slow phone's is by other work.
 */
import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { closeUsers, openUser, resetPhonePath, startPhoneNode, userId, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/* eslint-disable @typescript-eslint/no-explicit-any */
const TALKS = 300;
/** What one Talk of this test takes on the link, both ways together, with room to spare. */
const BYTES_PER_TALK = 7_000;

test.describe('Many Talks at once', () => {
  let ann: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let pid = 0;
  let slowing: ReturnType<typeof setInterval> | undefined;

  test.beforeEach(async ({ request }) => resetPhonePath(request));
  test.afterEach(async () => {
    if (slowing) clearInterval(slowing);
    if (pid) try { process.kill(pid, 'SIGCONT'); } catch { /* gone */ }
    await closeUsers(ann, bob);
    await phone?.stop();
    ann = bob = phone = undefined;
  });

  test('all arrive, each sent once, and all are on the list', async ({ browser }) => {
    test.setTimeout(240_000);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.lateLinkPhone, PHONE_PATH_PORTS.hub);
    pid = Number(execFileSync('lsof', ['-ti', `tcp:${new URL(phone.url).port}`, '-sTCP:LISTEN']).toString().trim().split('\n')[0]);
    [ann, bob] = await Promise.all([openUser(browser, 'Ann', 'hub'), openUser(browser, 'Bob', 'phoneB', { baseUrl: phone.url })]);
    const [a, b] = [ann, bob];
    const [annId, bobId] = await Promise.all([userId(a.page), userId(b.page)]);
    // From someone he knows: a stranger's Talks are limited per minute.
    await b.page.evaluate((id) => {
      const me = (window as any).__iinpublic_app.getApp().currentUser;
      me.knownPeople = [...(me.knownPeople ?? []), { userId: id, labels: ['friend'], addedAt: new Date() }];
    }, annId);
    const offer = (first: number, count: number): Promise<void> => a.page.evaluate(async ({ first, count, to }) => {
      const app = (window as any).__iinpublic_app.getApp();
      await Promise.all(Array.from({ length: count }, async (_, index) => {
        const n = first + index;
        await app.offerTalkForE2e({ id: String(await (window as any).__iinpublic_new_talk_id()), type: 'flow', title: `Walk ${n}`, language: 'en', authorName: 'Ann', createdAt: new Date().toISOString(),
          questions: [{ id: 'q1', text: `Would you join walk number ${n}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: 'No', isIgnore: true, isTerminal: true }] }] }, [to]);
      }));
    }, { first, count, to: bobId });
    const listed = (): Promise<number> => b.page.evaluate(async () => {
      const rows = (await (window as any).__iinpublic_app.getApp().getLocalIncomingClustersForE2e()) ?? [];
      return new Set(rows.map((row: any) => String(row?.title)).filter((title: string) => /^Walk \d+$/.test(title))).size;
    });
    const received = (): Promise<number> => b.page.evaluate(async () => Number((await (window as any).__iinpublic_peer_test().meshDiagnostics()).transport.receivedBytes));
    await offer(0, 1);
    await expect.poll(listed, { timeout: 60_000, message: 'the first Talk should arrive' }).toBe(1);

    const [before, startedAt] = [await received(), Date.now()];
    const signal = (name: NodeJS.Signals): void => { try { process.kill(pid, name); } catch { /* gone */ } };
    slowing = setInterval(() => { signal('SIGSTOP'); setTimeout(() => signal('SIGCONT'), 700); }, 1_000);
    await offer(1, TALKS - 1);
    await expect.poll(listed, { timeout: 150_000, intervals: [1_000], message: 'every Talk should be on the list' }).toBe(TALKS);
    clearInterval(slowing);
    slowing = undefined;
    const bytes = (await received()) - before;
    console.log(`[many-talks] ${TALKS} Talks in ${Date.now() - startedAt} ms, ${Math.round(bytes / (TALKS - 1))} bytes received per Talk`);
    expect(bytes / (TALKS - 1), 'bytes received per Talk').toBeLessThan(BYTES_PER_TALK);
  });
});
