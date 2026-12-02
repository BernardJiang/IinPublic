import { expect, type Page } from '@playwright/test';

/** Verify a lost receipt and failed replay do not acknowledge the original refresh. */
export async function expectNearbyRefreshRecovery(page: Page): Promise<void> {
  await page.evaluate(() => {
    const app = (window as any).__iinpublic_app.getApp();
    const host = app.deviceGraphHost;
    const current = host.current.bind(host);
    const service = app.nearbyV3.service;
    const refresh = service.refresh.bind(service);
    (window as any).__nearbyReceipt = '';
    (window as any).__nearbyRefreshes = 0;
    (window as any).__nearbyReclaims = 0;
    (window as any).__nearbyReplayFailed = false;
    (window as any).__nearbyOriginalAcked = false;
    service.refresh = (...args: any[]) => {
      (window as any).__nearbyRefreshes += 1;
      if ((window as any).__nearbyReclaims > 0 && !(window as any).__nearbyReplayFailed) {
        (window as any).__nearbyReplayFailed = true;
        throw new Error('injected Nearby replay failure');
      }
      return refresh(...args);
    };
    host.current = () => {
      const core = current();
      if (!core) return core;
      return async (value: any) => {
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && String(value.receipt?.intentId || '').startsWith('nearby:refresh:')
          && !(window as any).__nearbyReceipt) {
          (window as any).__nearbyReceipt = value.receipt.intentId;
          throw new Error('injected lost Nearby refresh receipt');
        }
        const result = await core(value);
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && value.receipt?.intentId === (window as any).__nearbyReceipt) {
          (window as any).__nearbyOriginalAcked = true;
        }
        if (value.name === 'domain.pending' && Array.isArray(result)
          && result.some((intent: any) => intent.intentId === (window as any).__nearbyReceipt)) {
          (window as any).__nearbyReclaims += 1;
        }
        return result;
      };
    };
    return app.nearbyRuntime.refresh();
  });
  await expect.poll(() => page.evaluate(() => (window as any).__nearbyReceipt), { timeout: 30_000 }).not.toBe('');
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.drain());
    return page.evaluate(() => (window as any).__nearbyReplayFailed
      && (window as any).__nearbyOriginalAcked
      && (window as any).__nearbyRefreshes >= 3 && (window as any).__nearbyReclaims >= 2);
  }, { timeout: 60_000 }).toBe(true);
}
