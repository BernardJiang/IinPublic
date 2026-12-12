/** Host restart and lease recovery against the real embedded-node route, using only synthetic data. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { closeUsers, openUser, resetPhonePath, startPhoneNode, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS } from './phone-path-ports';
import type { CoreRequester } from '../../../src/web/services/node-core-link';
import { capabilityRecoveryJourney, expectLiveNearbyStopRecovery, expectMailboxRecoveryAfterLostReceipt, expectTalkAndNearbyRecoveryAfterLostReceipt } from '../helpers/durable-recovery';

const core = (page: Page, request: object) => page.evaluate((value) => {
  const app = (window as any).__iinpublic_app?.getApp?.();
  if (!app?.coreRequest) throw new Error('embedded device core unavailable');
  return app.coreRequest(value);
}, request);

test('an embedded node recovers leases, capability probes and lost effect receipts', async ({ browser, request }) => {
  test.setTimeout(240_000);
  await resetPhonePath(request);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-domain-recovery-'));
  let phone: SpecPhoneNode | undefined;
  let user: JourneyUser | undefined;
  try {
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.domainRecoveryPhone, PHONE_PATH_PORTS.hub, dataDir);
    user = await openUser(browser, 'Recovery', 'phoneA', { baseUrl: phone.url });
    // The test's adapters own these synthetic intents; the app's periodic replay must not claim
    // them or send their synthetic peers to the hub while a receipt is deliberately withheld.
    await user.page.evaluate(() => (window as any).__iinpublic_app.getApp().deviceGraphRuntime.stop());
    const capabilities = await core(user.page, { name: 'core.capabilities' });
    expect(capabilities.features).toContain('domain-diagnostics-v1');
    // Existing v1 callers can race across aggregates; the host must accept only one input.
    const conflict = await Promise.allSettled(['one', 'two'].map((aggregateId) => core(user!.page, {
      name: 'domain.execute', command: {
        version: 1, commandId: 'phone-recovery-conflict', aggregateId, kind: 'stage-effects',
        intents: [{ kind: 'content.fetch', cid: 'private-test-cid', sourceUserId: 'private-test-peer' }],
      },
    })));
    expect(conflict.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(conflict.filter((result) => result.status === 'rejected')).toHaveLength(1);
    await core(user.page, { name: 'domain.execute', command: {
      version: 1, commandId: 'phone-recovery-test', aggregateId: 'content:test', kind: 'stage-effects',
      intents: [{ kind: 'content.fetch', cid: 'private-test-cid', sourceUserId: 'private-test-peer' }],
    } });
    expect(await core(user.page, { name: 'domain.pending', consumerId: 'old-window', intentId: 'phone-recovery-test:0', leaseMs: 1000 })).toHaveLength(1);
    const snapshot = await core(user.page, { name: 'domain.diagnostics' });
    expect(JSON.stringify(snapshot)).not.toMatch(/private-test|old-window/);
    const capabilityJourney = capabilityRecoveryJourney(((value: any) => core(user!.page, value)) as CoreRequester);
    await capabilityJourney.beforeReplacement();

    const context = user.context;
    await user.page.close();
    await phone.stop();
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.domainRecoveryPhone, PHONE_PATH_PORTS.hub, dataDir);
    user = await openUser(browser, 'Recovery', 'phoneA', { baseUrl: phone.url, context });
    await user.page.evaluate(() => (window as any).__iinpublic_app.getApp().deviceGraphRuntime.stop());
    let claimed: any[] = [];
    await expect.poll(async () => {
      claimed = await core(user!.page, { name: 'domain.pending', consumerId: 'new-window', intentId: 'phone-recovery-test:0', leaseMs: 1000 });
      return claimed.length;
    }, { timeout: 30_000 }).toBe(1);
    expect(claimed[0].attempts).toBe(2);
    await expect(core(user.page, { name: 'domain.ack', receipt: {
      intentId: 'phone-recovery-test:0', consumerId: 'old-window', outcome: 'succeeded',
    } })).rejects.toThrow('not leased');
    await core(user.page, { name: 'domain.ack', receipt: { intentId: 'phone-recovery-test:0', consumerId: 'new-window', outcome: 'succeeded' } });
    expect(await core(user.page, { name: 'domain.pending', consumerId: 'third-window', intentId: 'phone-recovery-test:0' })).toEqual([]);
    await capabilityJourney.afterReplacement(((value: any) => core(user!.page, value)) as CoreRequester);

    // The real node accepts journal writes; simulated endpoint and runtime effects succeed, but
    // their success receipts cannot reach the core until each adapter retries.
    const host = ((value: any) => core(user!.page, value)) as CoreRequester;
    await expectMailboxRecoveryAfterLostReceipt(host);
    await expectTalkAndNearbyRecoveryAfterLostReceipt(host);
  } finally {
    await closeUsers(user);
    await phone?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('an embedded node supports local stop recovery when another page wants Nearby running', async ({ browser, request }) => {
  test.setTimeout(180_000);
  await resetPhonePath(request);
  let user: JourneyUser | undefined;
  try {
    user = await openUser(browser, 'NearbyRecovery', 'phoneA');
    await user.page.evaluate(() => (window as any).__iinpublic_app.getApp().deviceGraphRuntime.stop());
    await expectLiveNearbyStopRecovery(((value: any) => core(user!.page, value)) as CoreRequester);
  } finally { await closeUsers(user); }
});
