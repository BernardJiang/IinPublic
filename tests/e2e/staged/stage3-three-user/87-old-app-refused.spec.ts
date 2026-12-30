/** J-NEARBY-13 in browsers: Olga's app says it is too old; Tom and Ann do not list her nor get her Talks. */
import { chromium, type Browser } from '@playwright/test';
import { test } from '../../helpers/fixtures';
import { clearGunForStage3Spec } from '../../helpers/e2e-stage-pipeline';
import { webAppURLStableChatroom } from '../../helpers/ports';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { headless } from '../../helpers/timing';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import type { NearbyParticipant } from '../../journeys/nearby-ring-journey';
import { oldAppJourney, TOO_OLD_VERSION } from '../../journeys/old-app-journey';

/* eslint-disable @typescript-eslint/no-explicit-any */
const NAMES = ['Tom', 'Ann', 'Olga'] as const;

test.describe('An app too old to talk to (shared with phone-path/46)', () => {
  const browsers: Browser[] = [];

  test.beforeAll(async ({ e2eWorkerSlot: _ws }) => { await clearGunForStage3Spec(); });
  test.afterAll(async () => {
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await clearGunForStage3Spec();
  });

  test('J-NEARBY-13: is neither listed nor heard by the current ones', async () => {
    test.setTimeout(240_000);
    browsers.push(...await Promise.all(NAMES.map(() => chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] }))));
    const people = await Promise.all(NAMES.map(async (name, index): Promise<NearbyParticipant> => {
      const url = `${webAppURLStableChatroom()}${name === 'Olga' ? `&app_version=${TOO_OLD_VERSION}` : ''}`;
      const { page } = await bootstrapUser(browsers[index]!, name, name, 30_000, url);
      const userId = await page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
      return { actor: { id: name, runtime: 'browser', page }, userId, stageName: name };
    })) as [NearbyParticipant, NearbyParticipant, NearbyParticipant];
    await oldAppJourney(people, `old-${Date.now()}`);
  });
});
