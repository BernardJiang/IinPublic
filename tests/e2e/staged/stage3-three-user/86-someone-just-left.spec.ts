/** J-NEARBY-10 in browsers: Carol's browser is killed; Alice's next Talks still reach Bob at once. */
import { chromium, type Browser } from '@playwright/test';
import { test } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { headless } from '../../helpers/timing';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import type { NearbyParticipant } from '../../journeys/nearby-ring-journey';
import { someoneJustLeftJourney } from '../../journeys/someone-just-left-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
const NAMES = ['Alice', 'Bob', 'Carol'] as const;

test.describe('Someone nearby is suddenly gone (shared with phone-path/45)', () => {
  const browsers: Browser[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => { await clearGunForStage3Spec(); });
  test.afterAll(async () => {
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await clearGunForStage3Spec();
  });

  test('J-NEARBY-10: my next Talk reaches the other one at once', async () => {
    test.setTimeout(240_000);
    browsers.push(...await Promise.all(NAMES.map(() => chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] }))));
    const people = await Promise.all(NAMES.map(async (name, index): Promise<NearbyParticipant> => {
      const { page } = await bootstrapUser(browsers[index]!, name, name, 30_000);
      const userId = await page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
      return { actor: { id: name, runtime: 'browser', page }, userId, stageName: name };
    })) as [NearbyParticipant, NearbyParticipant, NearbyParticipant];
    // Crashed, not closed: a closing page says goodbye to its neighbors.
    const crash = async () => {
      const session = await browsers[2]!.newBrowserCDPSession();
      await session.send('Browser.crash').catch(() => undefined);
    };
    await someoneJustLeftJourney(people, crash, `left-${Date.now()}`);
  });
});
