import { chromium, type Browser } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { clearGunForStage2Spec } from '../../helpers/e2e-stage-pipeline';
import { headless } from '../../helpers/timing';
import { setupFastMatchedDm, teardownFastDmPair, type FastDmPair, waitForMessageVisible } from '../../helpers/fast-dm-setup';
import { WEBRTC_CHROMIUM_ARGS } from '../../helpers/webrtc-chromium';
import { readDeviceGraphConversationMessages } from '../../helpers/p2p-transport-e2e';

test('shares a single reviewed location only with the selected conversation', async ({ e2eWorkerSlot: _ws }) => {
  test.setTimeout(180_000);
  await clearGunForStage2Spec();
  const a: Browser = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] });
  const b: Browser = await chromium.launch({ headless, args: [...WEBRTC_CHROMIUM_ARGS] });
  let pair: FastDmPair | undefined;
  try {
    pair = await setupFastMatchedDm(a, b, 'LocationA', 'LocationB');
    const { pageA, pageB, conversationId } = pair;
    const shutdownErrors: string[] = [];
    for (const page of [pageA, pageB]) {
      page.on('console', (entry) => {
        const failure = entry.text().match(/worker still busy at shutdown|journal (?:write|receipt) failed|Device core bridge (?:is )?closed/);
        if (failure) shutdownErrors.push(failure[0]);
      });
    }
    await pageA.evaluate(() => {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        getCurrentPosition: (success: PositionCallback) => success({
          coords: { latitude: 37.1234567, longitude: -122.9876543, accuracy: 8.1 }, timestamp: Date.now(),
        } as GeolocationPosition),
      } });
    });
    const location = 'Shared location: 37.123457, -122.987654 (estimated accuracy: 9 m)';
    pageA.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('LocationB');
      expect(dialog.message()).toContain(location);
      await dialog.dismiss();
    });
    await pageA.locator('#conversation-location-btn').click();
    await expect(pageA.locator('#conversation-location-btn')).toBeEnabled();
    await expect(pageB.locator('#conversation-messages')).not.toContainText(location);
    pageA.once('dialog', (dialog) => dialog.accept());
    await pageA.locator('#conversation-location-btn').click();
    await waitForMessageVisible(pageB, location, 30_000);
    await waitForMessageVisible(pageA, location, 30_000);
    // A live echo can precede both commits. Closing straight away must let the writes finish.
    await Promise.all([pageA, pageB].map((page) => page.evaluate(() => (window as any).__iinpublic_app.cleanup())));
    const [sent, received] = await Promise.all([pageA, pageB].map(async (page) =>
      (await readDeviceGraphConversationMessages(page, conversationId)).filter((row) => row.text === location)));
    expect(sent).toHaveLength(1);
    expect(received).toHaveLength(1);
    expect(sent[0].sourceMessageId).toBeTruthy();
    expect(received[0].sourceMessageId).toBe(sent[0].sourceMessageId);
    const queued = await pageA.evaluate(async (id) => {
      const core = (window as any).__iinpublic_app.getApp().coreRequest;
      return (await core({ name: 'graph.dmOutbox' })).some((entry: { messageId: string }) => entry.messageId === id);
    }, sent[0].sourceMessageId);
    expect(queued).toBe(false);
    await Promise.all([pageA.close(), pageB.close()]);
    expect(shutdownErrors).toEqual([]);
  } finally {
    if (pair) await teardownFastDmPair(pair);
    await a.close();
    await b.close();
    await clearGunForStage2Spec();
  }
});
