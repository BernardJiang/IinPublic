/**
 * J-NEARBY-17: 300 people are around and my ten Talks are public; the page keeps answering while the Talks are offered to
 * all of them and newcomers arrive. On a page slowed to a phone's pace it stood still for half a minute (BUG-63).
 */
import { chromium, type Browser } from '@playwright/test';
import SEA from 'gun/sea';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage1Spec } from '../../helpers/e2e-stage-pipeline';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { headless } from '../../helpers/timing';
import { createNearbyCard } from '../../../../src/shared/nearby-v3-card';

const CROWD = 300;
const NEWCOMERS = 25;
const TALKS = 10;
/** Before BUG-63 was fixed 23 s; now about 1 s, beside other tests 1.5 s. */
const LONGEST_STANDSTILL_MS = 6_000;

test.describe('My page in a crowd', () => {
  let browser: Browser | undefined;
  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => { await clearGunForStage1Spec(); });
  test.afterAll(async () => { await browser?.close().catch(() => undefined); });

  test('J-NEARBY-17: 300 people, ten public Talks, and the page keeps answering', async () => {
    test.setTimeout(120_000);
    browser = await chromium.launch({ headless });
    const url = new URL(webAppURLStableChatroom());
    url.searchParams.set('e2e_capacity', '498');
    const { page, context } = await bootstrapUser(browser, 'Ann', 'Ann in the crowd', 30_000, url.toString());
    const point = await page.evaluate(() => {
      const service = (window as any).__iinpublic_app.getApp().nearbyV3.service;
      return service.ownCard?.point ?? null;
    });
    expect(point, 'my own card is out').toBeTruthy();

    const cards = await Promise.all(Array.from({ length: CROWD + NEWCOMERS }, async (_, index) => createNearbyCard({
      userId: `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      pair: await SEA.pair() as never, stageName: `Somebody ${index}`, point, lifetimeMs: 900_000,
    })));
    // Ten Talks of mine, public, put there directly: writing them is not what this is about.
    await page.evaluate((count) => {
      const now = new Date().toISOString();
      const authorId = (window as any).__iinpublic_app.getApp().currentUser.id;
      const set = Object.fromEntries(Array.from({ length: count }, (_, index) => {
        const id = `talk-crowd-${index}`;
        const title = `Crowd Talk ${index}`;
        const questions = [{ id: 'q1', text: `Question ${index}?`, type: 'single', answers: [{ id: 'a', text: 'Yes', isMatch: true }, { id: 'b', text: 'No', isIgnore: true }] }];
        return [id, {
          talkId: id, title, type: 'flow', role: 'created', disabled: false, createdAt: now, timestamp: now,
          fullTalk: { id, title, type: 'flow', authorId, questions, questionsJson: JSON.stringify(questions), createdAt: now },
        }];
      }));
      (window as any).__iinpublic_collection_edit('myTalks', { set });
    }, TALKS);

    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.evaluate((all) => {
      const service = (window as any).__iinpublic_app.getApp().nearbyV3.service;
      const seen = { longest: 0 };
      (window as any).__standstill = seen;
      let last = performance.now();
      requestAnimationFrame(function draw() {
        const now = performance.now();
        seen.longest = Math.max(seen.longest, now - last);
        last = now;
        requestAnimationFrame(draw);
      });
      void Promise.all(all.crowd.map((card: unknown) => service.offerCard(card)));
      all.newcomers.forEach((card: unknown, index: number) => setTimeout(() => void service.offerCard(card), 2_000 + index * 200));
    }, { crowd: cards.slice(0, CROWD), newcomers: cards.slice(CROWD) });

    await expect(page.locator('[data-testid="nearby-person-row"]'), 'everybody is on my list').toHaveCount(CROWD + NEWCOMERS, { timeout: 45_000 });
    // My Talks went out to all of them: nobody here has a link, so each offer waits for one.
    await expect.poll(() => page.evaluate(() => (window as any).__iinpublic_app.getApp().graphWaiting.peers().length), {
      timeout: 45_000, message: 'my Talks are offered to everybody',
    }).toBeGreaterThanOrEqual(CROWD);
    const longest = await page.evaluate(() => Math.round((window as any).__standstill.longest));
    console.log(`[crowd] the page's longest standstill: ${longest} ms`);
    expect(longest, 'the page stood still').toBeLessThan(LONGEST_STANDSTILL_MS);
    await context.close();
  });
});
