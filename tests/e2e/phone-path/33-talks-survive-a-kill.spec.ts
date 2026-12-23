/**
 * D10: Alice makes ten Talks at once and her phone node is killed (SIGKILL, like Android killing the
 * app) a moment later. After a restart on the same data all ten are still hers, and each reaches Bob
 * once. The simulated route of native-app/45's third test.
 */
import * as fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';

/** PH-1 lost all ten when killed at once and kept them after 2.4 s (1.0.392, 2026-12-22). */
const KILL_AFTER_MS = Number(process.env.PHONE_PATH_KILL_AFTER_MS) || 1_000;

test.describe('New Talks survive a kill', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dataDir = specDataDir('talk-kill', PHONE_PATH_SPEC_PORTS.crashSenderPhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('ten Talks made just before the kill are kept, and each arrives once', async ({ browser }) => {
    test.setTimeout(300_000);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.crashSenderPhone, PHONE_PATH_PORTS.hub, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url });
    bob = await openUser(browser, 'Bob', 'phoneB');
    const stamp = String(Date.now());
    const titles = Array.from({ length: 10 }, (_, i) => `Kill burst ${i + 1}/10 ${stamp}`);
    await alice.page.evaluate((all) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      for (const title of all) {
        app.uiManager.emit('createTalk', {
          title, type: 'flow', language: 'en', isAdult: false, tags: [], selfAnswers: [], isPublic: true, sendToChatroom: true,
          questions: [{ id: 'q_1', text: title, answers: [
            { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
          ] }],
        });
      }
    }, titles);
    await new Promise((resolve) => setTimeout(resolve, KILL_AFTER_MS));
    const context = alice.context;
    // Together, as on a phone: a page that outlived its node could send its writes again.
    await Promise.all([alice.page.close(), phone.kill()]);

    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.crashSenderPhone, PHONE_PATH_PORTS.hub, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url, context });
    const mine = (page: Page) => page.evaluate((all) => {
      const talks = Object.values(((window as any).__iinpublic_collection?.('myTalks') ?? {}) as Record<string, any>);
      return all.filter((title) => talks.some((talk) => talk?.role === 'created' && talk?.title === title)).length;
    }, titles);
    let kept = 0;
    await expect.poll(async () => (kept = await mine(alice!.page)), { timeout: 15_000, message: 'Talks lost by their author' }).toBe(10)
      .finally(() => console.log(`[timing] killed after ${KILL_AFTER_MS} ms: the author kept ${kept} of 10`));

    await expect.poll(() => bob!.page.evaluate(async (mark) => {
      const rows = (await (window as any).__iinpublic_app?.getApp?.()?.getLocalIncomingClustersForE2e?.()) ?? [];
      return rows.map((row: any) => String(row?.title ?? '')).filter((title: string) => title.includes(mark)).sort();
    }, stamp), { timeout: 120_000, message: 'Bob does not list each Talk once' }).toEqual([...titles].sort());
  });
});
