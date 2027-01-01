/**
 * 98 — BUG-53: one Talk, and the question for it, are lost on the way (as when a connection is replaced), while the
 * other person goes on sending. The lost one shows on the receiver's screen within seconds, with the others still
 * coming. See the companion 98-lost-talk-while-others-come.md.
 */
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { bootstrapUser, ensureMeshNeighbors } from '../../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';

/* eslint-disable @typescript-eslint/no-explicit-any */
const userId = (page: Page): Promise<string> => page.evaluate(() => String((window as any).__iinpublic_app.getApp().currentUser.id));
const send = (page: Page, to: string, title: string) => page.evaluate(async ({ title, recipient }) => {
  await (window as any).__iinpublic_app.getApp().offerTalkForE2e({
    id: String(await (window as any).__iinpublic_new_talk_id()), type: 'flow', title, language: 'en', authorName: 'Lost', createdAt: new Date().toISOString(),
    questions: [{ id: 'q1', text: `${title}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: 'No', isIgnore: true, isTerminal: true }] }],
  }, [recipient]);
}, { title, recipient: to });
/** The numbers of the walks on this person's Talks list. */
const shown = (page: Page): Promise<number[]> => page.evaluate(() => [...new Set((document.querySelector('#talks-list')?.textContent ?? '').match(/walk-\d+-end/g) ?? [])].map((mark) => Number(mark.split('-')[1])).sort((a, b) => a - b));

test.describe('A Talk lost on the way (BUG-53)', () => {
  let browsers: Browser[] = [];
  let contexts: BrowserContext[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
    browsers = await Promise.all([0, 640].map((x) => chromium.launch({ headless, args: [`--window-position=${x},0`, '--window-size=640,1100', ...WEBRTC_CHROMIUM_ARGS] })));
  });
  test.afterAll(async () => {
    for (const context of contexts) await context.close().catch(() => {});
    for (const browser of browsers) await browser.close().catch(() => {});
    await clearGunForStage2Spec();
  });

  test('comes within seconds, while others keep coming', async () => {
    test.setTimeout(240_000);
    const [alice, bob] = await Promise.all([bootstrapUser(browsers[0]!, 'LostAlice', 'LostAlice'), bootstrapUser(browsers[1]!, 'LostBob', 'LostBob')]);
    contexts = [alice.context, bob.context];
    const [a, b] = [alice.page, bob.page];
    const [aliceId, bobId] = [await userId(a), await userId(b)];
    await ensureMeshNeighbors([{ label: 'Alice', page: a, otherIds: [bobId] }, { label: 'Bob', page: b, otherIds: [aliceId] }]);
    await send(a, bobId, 'walk-0-end');
    await expect.poll(() => shown(b), { timeout: 30_000, message: 'the first Talk should arrive' }).toEqual([0]);

    // On Bob's side: the next Talk does not come in, and his first question for it does not go out.
    await b.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      const lost = (window as any).__lost = { entry: -1, questions: 0 };
      const hear = app.graphLinks.hear.bind(app.graphLinks);
      app.graphLinks.hear = (from: string, raw: string) => {
        const frame = JSON.parse(raw);
        if (frame.t === 'log' && lost.entry < 0) { lost.entry = frame.from; return; }
        hear(from, raw);
      };
      const sendOut = app.peerMeshService.sendGraphGun.bind(app.peerMeshService);
      app.peerMeshService.sendGraphGun = async (to: string, raw: string) => {
        const frame = JSON.parse(raw);
        if (frame.t === 'hi' && frame.next === lost.entry && ++lost.questions === 1) return true;
        return sendOut(to, raw);
      };
    });

    // Less than a second apart: that is how long he waits before asking again.
    let sent = 1;
    let going = true;
    const walking = (async () => {
      const sends: Array<Promise<void>> = [];
      while (going) { sends.push(send(a, bobId, `walk-${sent}-end`)); sent += 1; await a.waitForTimeout(300); }
      await Promise.all(sends);
    })();
    try {
      await expect.poll(() => b.evaluate(() => (window as any).__lost.questions), { timeout: 20_000, message: 'Bob should have asked for the lost Talk' }).toBeGreaterThan(0);
      await expect.poll(() => shown(b), { timeout: 8_000, intervals: [200], message: 'the lost Talk should come while others keep coming' }).toContain(1);
      const then = sent;
      await expect.poll(() => sent, { timeout: 20_000, message: 'Alice should still be sending' }).toBeGreaterThan(then + 2);
    } finally {
      going = false;
      await walking;
    }
    await expect.poll(async () => (await shown(b)).length, { timeout: 30_000, message: 'every Talk should arrive' }).toBe(sent);
  });
});
