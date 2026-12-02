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
          && String(value.receipt?.intentId || '').startsWith('nearby-v3:refresh:')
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
        if (value.name === 'domain.execute' && String(value.command?.commandId || '').startsWith('nearby-v3:stop:')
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

/** Lose the start receipt and verify the original intent is reconciled with the running runtime. */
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
          && String(value.receipt?.intentId || '').startsWith('nearby-v3:start:')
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
      && (window as any).__nearbyStartAcked && (window as any).__nearbyStarts >= 1
      && (window as any).__iinpublic_app.getApp().nearbyRuntime.state() === 'running'
      && (window as any).__nearbyStartReclaims >= 1);
  }, { timeout: 60_000 }).toBe(true);
}

/** Hold a real receipt so another tab must reclaim it after this owner closes. */
export async function holdNearbyReceipt(page: Page, action: 'start' | 'stop' | 'refresh'): Promise<void> {
  await page.evaluate(async (action) => {
    const app = (window as any).__iinpublic_app.getApp();
    if (action === 'start') await app.nearbyRuntime.stop();
    const host = app.deviceGraphHost;
    const current = host.current.bind(host);
    (window as any).__nearbyOwnerIntent = '';
    host.current = () => {
      const core = current();
      if (!core) return core;
      return async (value: any) => {
        if (value.name === 'domain.execute' && value.initialLease) value = { ...value, initialLease: { ...value.initialLease, leaseMs: 1000 } };
        if (value.name === 'domain.pending' && value.kinds?.includes('nearby.apply')) value = { ...value, leaseMs: 1000 };
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && String(value.receipt?.intentId || '').startsWith(`nearby-v3:${action}:`)
          && !(window as any).__nearbyOwnerIntent) {
          (window as any).__nearbyOwnerIntent = value.receipt.intentId;
          return new Promise(() => {});
        }
        return core(value);
      };
    };
    void app.nearbyRuntime[action]();
  }, action);
}

/** Track the same intent and host reset on the surviving tab. */
export async function observeNearbyOwnerRecovery(page: Page, intentId: string, action: 'start' | 'stop' | 'refresh'): Promise<void> {
  await page.evaluate(({ id, action }) => {
    const app = (window as any).__iinpublic_app.getApp();
    const host = app.deviceGraphHost;
    const current = host.current.bind(host);
    const bridge = app.gunService.bridge;
    const recover = bridge.recover.bind(bridge);
    const target = action === 'refresh' ? app.nearbyV3.service : app.nearbyRuntime.lifecycle;
    const effect = target[action].bind(target);
    (window as any).__nearbyOwnerClaimed = false;
    (window as any).__nearbyOwnerAcked = false;
    (window as any).__nearbyOwnerEffects = 0;
    (window as any).__nearbyOwnerResets = 0;
    target[action] = (...args: any[]) => { (window as any).__nearbyOwnerEffects += 1; return effect(...args); };
    bridge.recover = (...args: any[]) => { (window as any).__nearbyOwnerResets += 1; return recover(...args); };
    host.current = () => {
      const core = current();
      if (!core) return core;
      return async (value: any) => {
        const result = await core(value);
        if (value.name === 'domain.pending' && Array.isArray(result)
          && result.some((intent: any) => intent.intentId === id)) (window as any).__nearbyOwnerClaimed = true;
        if (value.name === 'domain.ack' && value.receipt?.outcome === (action === 'stop' ? 'abandoned' : 'succeeded')
          && value.receipt?.intentId === id) (window as any).__nearbyOwnerAcked = true;
        return result;
      };
    };
  }, { id: intentId, action });
}

export async function expectNearbyOwnerRecovery(page: Page, dedicated: boolean, action: 'start' | 'stop' | 'refresh'): Promise<void> {
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().nearbyRuntime.drain()).catch(() => {});
    return page.evaluate((needReset) => ({
      claimed: (window as any).__nearbyOwnerClaimed,
      acked: (window as any).__nearbyOwnerAcked,
      applied: (window as any).__nearbyOwnerEffects > 0,
      reset: !needReset || (window as any).__nearbyOwnerResets > 0,
    }), dedicated);
  }, { timeout: 60_000 }).toEqual({ claimed: true, acked: true, applied: action !== 'stop', reset: true });
}
