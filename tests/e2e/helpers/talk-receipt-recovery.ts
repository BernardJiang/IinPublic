import { expect, type Page } from '@playwright/test';

/** Inject one lost success receipt after an actual Talk offer; count retries of that intent. */
export async function loseNextTalkReceipt(page: Page, holdForReplacement = false): Promise<void> {
  await page.evaluate((holdReceipt) => {
    const app = (window as any).__iinpublic_app.getApp();
    const host = app.deviceGraphHost;
    const current = host.current.bind(host);
    const deliver = app.talkTransport.deliverWithOutcome.bind(app.talkTransport);
    (window as any).__lostTalkReceipt = '';
    (window as any).__talkDeliveryAttempts = 0;
    (window as any).__talkReceiptReclaims = 0;
    app.talkTransport.deliverWithOutcome = (...args: any[]) => {
      (window as any).__talkDeliveryAttempts += 1;
      return deliver(...args);
    };
    host.current = () => {
      const core = current();
      if (!core) return core;
      return async (value: any) => {
        if (holdReceipt && value.name === 'domain.execute' && value.initialLease) {
          value = { ...value, initialLease: { ...value.initialLease, leaseMs: 1000 } };
        }
        if (holdReceipt && value.name === 'domain.pending' && value.kinds?.includes('mesh.deliver')) {
          value = { ...value, leaseMs: 1000 };
        }
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && String(value.receipt?.intentId || '').startsWith('talk-delivery-v3:')
          && !(window as any).__lostTalkReceipt) {
          (window as any).__lostTalkReceipt = value.receipt.intentId;
          if (holdReceipt) return new Promise(() => {});
          throw new Error('injected lost Talk success receipt');
        }
        const result = await core(value);
        if (value.name === 'domain.pending' && Array.isArray(result)
          && result.some((intent: any) => intent.intentId === (window as any).__lostTalkReceipt)) {
          (window as any).__talkReceiptReclaims += 1;
        }
        return result;
      };
    };
  }, holdForReplacement);
}

/** Observe recovery of a specific intent on the surviving tab. */
export async function observeTalkOwnerRecovery(page: Page, intentId: string): Promise<void> {
  await page.evaluate((id) => {
    const app = (window as any).__iinpublic_app.getApp();
    const host = app.deviceGraphHost;
    const current = host.current.bind(host);
    const bridge = app.gunService.bridge;
    const recover = bridge.recover.bind(bridge);
    (window as any).__talkOwnerResets = 0;
    (window as any).__talkOwnerClaimed = false;
    (window as any).__talkOwnerAcked = false;
    bridge.recover = (...args: any[]) => { (window as any).__talkOwnerResets += 1; return recover(...args); };
    host.current = () => {
      const core = current();
      if (!core) return core;
      return async (value: any) => {
        const result = await core(value);
        if (value.name === 'domain.pending' && Array.isArray(result)
          && result.some((intent: any) => intent.intentId === id)) (window as any).__talkOwnerClaimed = true;
        if (value.name === 'domain.ack' && value.receipt?.outcome === 'succeeded'
          && value.receipt?.intentId === id) (window as any).__talkOwnerAcked = true;
        return result;
      };
    };
  }, intentId);
}

export async function expectTalkOwnerRecovery(page: Page, dedicated: boolean): Promise<void> {
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).__iinpublic_app.getApp().durableDelivery.talks.drain()).catch(() => {});
    return page.evaluate((needReset) => ({
      claimed: (window as any).__talkOwnerClaimed,
      acked: (window as any).__talkOwnerAcked,
      reset: !needReset || (window as any).__talkOwnerResets > 0,
    }), dedicated);
  }, { timeout: 60_000 }).toEqual({ claimed: true, acked: true, reset: true });
}

export async function expectTalkReceiptRecovery(sender: Page, receiver: Page, title: string): Promise<void> {
  await expect.poll(() => sender.evaluate(() => (window as any).__lostTalkReceipt), { timeout: 30_000 }).not.toBe('');
  await expect.poll(async () => {
    await sender.evaluate(() => (window as any).__iinpublic_app.getApp().durableDelivery.talks.drain());
    return sender.evaluate(() => (window as any).__talkDeliveryAttempts >= 2
      && (window as any).__talkReceiptReclaims >= 1);
  }, { timeout: 60_000 }).toBe(true);
  await expect.poll(() => receiver.evaluate(async (expected) => {
    const rows = await (window as any).__iinpublic_app.getApp().getLocalIncomingClustersForE2e();
    return rows.filter((row: any) => String(row.title || '') === expected).length;
  }, title), { timeout: 60_000 }).toBe(1);
}
