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

/** Fail the first real stop and require the original intent to retry before restarting. */
export async function expectNearbyStopRecovery(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const app = (window as any).__iinpublic_app.getApp();
    const host = app.deviceGraphHost;
    const current = host.current.bind(host);
    const runtime = app.nearbyV3;
    const stop = runtime.stop.bind(runtime);
    (window as any).__nearbyStopIntent = '';
    (window as any).__nearbyStopAcked = false;
    (window as any).__nearbyStops = 0;
    runtime.stop = (...args: any[]) => {
      (window as any).__nearbyStops += 1;
      if ((window as any).__nearbyStops === 1) throw new Error('injected Nearby stop failure');
      return stop(...args);
    };
    host.current = () => {
      const core = current();
      if (!core) return core;
      return async (value: any) => {
        const result = await core(value);
        if (value.name === 'domain.execute' && String(value.command?.commandId || '').startsWith('nearby:stop:')
          && !(window as any).__nearbyStopIntent) {
          (window as any).__nearbyStopIntent = result.intentIds?.[0] || '';
        }
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && value.receipt?.intentId === (window as any).__nearbyStopIntent) {
          (window as any).__nearbyStopAcked = true;
        }
        return result;
      };
    };
    try { await app.nearbyRuntime.stop(); } catch { /* the injected failure leaves the intent pending */ }
  });
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.drain());
    return page.evaluate(() => Boolean((window as any).__nearbyStopIntent)
      && (window as any).__nearbyStopAcked && (window as any).__nearbyStops === 2);
  }, { timeout: 60_000 }).toBe(true);
  await page.evaluate(async () => { await (window as any).__iinpublic_app.getApp().nearbyRuntime.start(); });
}

/** Lose the start receipt after the real start and verify that the same intent is replayed. */
export async function expectNearbyStartRecovery(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const app = (window as any).__iinpublic_app.getApp();
    await app.nearbyRuntime.stop();
    const host = app.deviceGraphHost;
    const current = host.current.bind(host);
    const create = app.createNearbyV3Runtime.bind(app);
    (window as any).__nearbyStartIntent = '';
    (window as any).__nearbyStartAcked = false;
    (window as any).__nearbyStarts = 0;
    (window as any).__nearbyStartReclaims = 0;
    app.createNearbyV3Runtime = async (...args: any[]) => {
      const runtime = await create(...args);
      if (runtime) {
        const start = runtime.start.bind(runtime);
        runtime.start = (...startArgs: any[]) => {
          (window as any).__nearbyStarts += 1;
          return start(...startArgs);
        };
      }
      return runtime;
    };
    host.current = () => {
      const core = current();
      if (!core) return core;
      return async (value: any) => {
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && String(value.receipt?.intentId || '').startsWith('nearby:start:')
          && !(window as any).__nearbyStartIntent) {
          (window as any).__nearbyStartIntent = value.receipt.intentId;
          throw new Error('injected lost Nearby start receipt');
        }
        const result = await core(value);
        if (value.name === 'domain.pending' && Array.isArray(result)
          && result.some((intent: any) => intent.intentId === (window as any).__nearbyStartIntent)) {
          (window as any).__nearbyStartReclaims += 1;
        }
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && value.receipt?.intentId === (window as any).__nearbyStartIntent) {
          (window as any).__nearbyStartAcked = true;
        }
        return result;
      };
    };
    await app.nearbyRuntime.start();
  });
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.drain());
    return page.evaluate(() => Boolean((window as any).__nearbyStartIntent)
      && (window as any).__nearbyStartAcked && (window as any).__nearbyStarts >= 2
      && (window as any).__nearbyStartReclaims >= 1);
  }, { timeout: 60_000 }).toBe(true);
}
