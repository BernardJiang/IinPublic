/** OPEN-91 P6: real worker/storage ownership and per-tab sessions, in one browser origin. */
import { buildSync } from 'esbuild';
import SEA from 'gun/sea';
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../../helpers/fixtures';
import { bootstrapUser } from '../../helpers/talks-matching-flow';
import { waitForAppReady } from '../../helpers/timing';
import { capabilityRecoveryJourney, expectMailboxRecoveryAfterLostReceipt, expectTalkAndNearbyRecoveryAfterLostReceipt } from '../../helpers/durable-recovery';
import type { CoreRequester } from '../../../../src/web/services/node-core-link';

const bridgeBundle = buildSync({
  entryPoints: ['src/web/services/gun-bridge.ts'], bundle: true, write: false,
  format: 'iife', globalName: 'CoreTest', platform: 'browser',
}).outputFiles[0].text;
const nearbyRuntimeBundle = buildSync({
  entryPoints: ['src/web/services/nearby-connectivity-runtime.ts'], bundle: true, write: false,
  format: 'iife', globalName: 'NearbyTest', platform: 'browser',
}).outputFiles[0].text;

async function client(context: BrowserContext, baseURL: string, dedicated: boolean): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${baseURL}/core-test.html`);
  if (dedicated) await page.evaluate(() => Object.defineProperty(window, 'SharedWorker', { value: undefined }));
  await page.addScriptTag({ content: bridgeBundle });
  await page.evaluate(async () => {
    const w = window as any;
    w.bridge = new w.CoreTest.GunBridge();
    w.events = [];
    await w.bridge.init();
  });
  return page;
}
const core = (page: Page, request: any) => page.evaluate((request) => (window as any).bridge.core(request), request);
const snapshot = (page: Page) => core(page, { name: 'collection.snapshot', collection: 'myTalks' });

for (const dedicated of [false, true]) test(`${dedicated ? 'dedicated' : 'shared'} worker keeps a failed local stop retryable across conflicting pages`, async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  await context.route('**/core-test.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Nearby recovery test</title>' }));
  try {
    const first = await client(context, baseURL!, dedicated);
    const second = await client(context, baseURL!, dedicated);
    for (const [page, failFirst] of [[first, true], [second, false]] as const) {
      await page.addScriptTag({ content: nearbyRuntimeBundle });
      await page.evaluate(async (failStop) => {
        const w = window as any;
        w.stopAttempts = 0;
        const requester = (request: unknown) => w.bridge.core(request);
        w.nearby = new w.NearbyTest.NearbyConnectivityRuntime({
          core: () => requester, identityKey: () => 'test-user', createRuntime: async () => ({}),
          startRuntime: () => undefined,
          stopRuntime: () => { w.stopAttempts += 1; if (failStop && w.stopAttempts === 1) throw new Error('radio busy'); },
          refreshRuntime: () => undefined,
        });
        await w.nearby.start();
      }, failFirst);
    }
    await expect.poll(async () => (await core(first, { name: 'domain.diagnostics' })).states.succeeded).toBe(2);
    expect(await first.evaluate(() => (window as any).nearby.stop().then(() => 'ok', (error: Error) => error.message))).toBe('radio busy');
    await expect.poll(async () => (await core(first, { name: 'domain.diagnostics' })).states.pending).toBe(1);
    await second.evaluate(() => (window as any).nearby.drain());
    expect((await core(first, { name: 'domain.diagnostics' })).states.abandoned).toBe(1);
    await first.evaluate(() => (window as any).nearby.drain());
    expect(await first.evaluate(() => (window as any).stopAttempts)).toBe(2);
    expect(await second.evaluate(() => ({ state: (window as any).nearby.state(), stops: (window as any).stopAttempts })))
      .toEqual({ state: 'running', stops: 0 });
  } finally { await context.close(); }
});

for (const dedicated of [false, true]) {
  test(`${dedicated ? 'elected dedicated worker' : 'shared worker'} preserves simultaneous writes and survives a tab closing`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext();
    await context.route('**/core-test.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Core ownership test</title>' }));
    try {
      const a = await client(context, baseURL!, dedicated);
      const b = await client(context, baseURL!, dedicated);
      const c = await client(context, baseURL!, dedicated);
      const expected = Object.fromEntries(Array.from({ length: 36 }, (_, i) => [`talk-${i}`, { title: `Talk ${i}` }]));
      await Promise.all([a, b, c].map((page, n) => core(page, {
        name: 'collection.upsert', collection: 'myTalks',
        entries: Object.fromEntries(Object.entries(expected).filter((_, i) => i % 3 === n)),
      })));
      for (const page of [a, b, c]) await expect.poll(() => snapshot(page)).toEqual(expected);

      // Answer records written from every tab at once all land in the one shared host's graph.
      const outcomes = (page: Page) => core(page, { name: 'graph.outcomes', talkIds: ['quota-talk'] }).then((r: any) => Object.keys(r['quota-talk'] ?? {}).length);
      await Promise.all(Array.from({ length: 18 }, (_, i) => core([a, b, c][i % 3], {
        name: 'graph.recordOutcome', talkId: 'quota-talk', responderId: `peer-${i}`,
        record: { outcome: 'matched', version: 1, responseId: `r-${i}`, respondedAt: new Date().toISOString() },
      })));
      for (const page of [a, b, c]) await expect.poll(() => outcomes(page)).toBe(18);

      // Every bridge allocates sub_1: sessions must not replace/unsubscribe another tab's listener.
      for (const page of [a, b, c]) await page.evaluate(() => {
        const w = window as any;
        w.unsubscribe = w.bridge.subscribe('local/tab-subscription', (data: any) => w.events.push(data?.value));
      });
      await a.evaluate(() => (window as any).bridge.put('local/tab-subscription', { value: 'before' }));
      for (const page of [a, b, c]) await expect.poll(() => page.evaluate(() => (window as any).events)).toContain('before');
      await a.evaluate(() => (window as any).unsubscribe());
      await b.evaluate(() => (window as any).bridge.put('local/tab-subscription', { value: 'after-unsubscribe' }));
      for (const page of [b, c]) await expect.poll(() => page.evaluate(() => (window as any).events)).toContain('after-unsubscribe');

      // Login/logout is per tab even though storage is shared. A different identity must not
      // replace the owner's signer while another tab is using it.
      const pair = await SEA.pair();
      for (const page of [a, b, c]) await page.evaluate(async (pair) => {
        const w = window as any;
        await w.bridge.login(pair);
        const auth = await w.bridge.gunTransport().call({ op: 'auth', pair });
        if (!auth.ok) throw new Error(auth.err);
      }, pair);
      await b.evaluate(() => (window as any).bridge.putPrivate('shared-test', { secret: 'same-owner' }));
      expect(await c.evaluate(() => (window as any).bridge.getPrivate('shared-test'))).toEqual({ secret: 'same-owner' });
      await a.evaluate(() => (window as any).bridge.logout());
      expect(await a.evaluate(() => (window as any).bridge.getPrivate('shared-test').catch((e: Error) => e.message))).toBe('Not logged in');
      expect(await c.evaluate(() => (window as any).bridge.getPrivate('shared-test'))).toEqual({ secret: 'same-owner' });
      const otherPair = await SEA.pair();
      expect(await a.evaluate((pair) => (window as any).bridge.login(pair).catch((e: Error) => e.message), otherPair)).toContain('Another identity');

      // The real worker journals and retries after simulated effects' success receipts are lost.
      const host = ((request: any) => core(a, request)) as CoreRequester;
      await expectMailboxRecoveryAfterLostReceipt(host);
      await expectTalkAndNearbyRecoveryAfterLostReceipt(host);
      const capabilityJourney = capabilityRecoveryJourney(host);
      await capabilityJourney.beforeReplacement();

      // A leased external effect cannot be claimed by another tab; after the owner closes and
      // its lease expires, a surviving tab recovers it without exposing the envelope in diagnostics.
      const conflict = await Promise.allSettled(['one', 'two'].map((aggregateId, index) => core(index ? b : a, {
        name: 'domain.execute', command: {
          version: 1, commandId: 'cross-tab-conflict', aggregateId, kind: 'stage-effects',
          intents: [{ kind: 'content.fetch', cid: 'private-cid', sourceUserId: 'private-peer' }],
        },
      })));
      expect(conflict.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(conflict.filter((result) => result.status === 'rejected')).toHaveLength(1);
      await core(a, { name: 'domain.execute', command: {
        version: 1, commandId: 'cross-tab-recovery', aggregateId: 'mailbox:recovery', kind: 'stage-effects',
        intents: [{ kind: 'mailbox.deliver', recipientId: 'peer-private', envelope: { ciphertext: 'private-envelope' } }],
      } });
      expect(await core(a, { name: 'domain.pending', consumerId: 'window-a', intentId: 'cross-tab-recovery:0', leaseMs: 5000 })).toHaveLength(1);
      expect(await core(b, { name: 'domain.pending', consumerId: 'window-b', intentId: 'cross-tab-recovery:0' })).toHaveLength(0);
      const diagnostics = await core(b, { name: 'domain.diagnostics' });
      expect(diagnostics.activeLeases).toBe(1);
      expect(JSON.stringify(diagnostics)).not.toMatch(/private-envelope|peer-private|window-a/);

      // Closing the first page kills the dedicated owner; followers must recover from disk.
      await a.close();
      let recovered: any[] = [];
      await expect.poll(async () => {
        recovered = await core(b, { name: 'domain.pending', consumerId: 'window-b', intentId: 'cross-tab-recovery:0' }).catch(() => []);
        return recovered.length;
      }, { timeout: 30_000, intervals: [500, 1000] }).toBe(1);
      await capabilityJourney.afterReplacement(((request: any) => core(b, request)) as CoreRequester);
      await core(b, { name: 'domain.ack', receipt: { intentId: 'cross-tab-recovery:0', consumerId: 'window-b', outcome: 'succeeded' } });
      await expect.poll(() => snapshot(b).catch(() => null), { timeout: 30_000 }).toEqual(expected);
      await expect.poll(() => c.evaluate(() => (window as any).bridge.getPrivate('shared-test').catch(() => null)), { timeout: 20_000 }).toEqual({ secret: 'same-owner' });
      await b.evaluate(() => (window as any).bridge.put('local/tab-subscription', { value: 'after-close' }));
      await expect.poll(() => c.evaluate(() => (window as any).events), { timeout: 20_000 }).toContain('after-close');
      await core(c, { name: 'collection.remove', collection: 'myTalks', keys: ['talk-0'] });
      delete expected['talk-0'];
      await expect.poll(() => snapshot(b)).toEqual(expected);

      // End every worker, then reload persisted data into a fresh owner on the same origin.
      await Promise.all([b, c].map((page) => page.evaluate(() => (window as any).bridge.terminate())));
      await Promise.all([b.close(), c.close()]);
      const reloaded = await client(context, baseURL!, dedicated);
      await expect.poll(() => snapshot(reloaded)).toEqual(expected);
      await expect.poll(() => outcomes(reloaded)).toBe(18);
    } finally { await context.close(); }
  });
}

for (const dedicated of [false, true]) for (const orphan of [false, true]) test(`${dedicated ? 'a dedicated' : 'a shared'} worker ${orphan ? 'ignores an extra uncommitted intent' : 'repairs a partial journal write'} after restart`, async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  await context.route('**/core-test.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Core recovery test</title>' }));
  let injected = false;
  // Intercept only this test's first worker script; production worker code has no fault hook.
  await context.route('**/core-worker.js*', async (route) => {
    const response = await route.fetch();
    if (injected) { await route.fulfill({ response }); return; }
    injected = true;
    const prefix = `
      self.addEventListener('connect', (event) => {
        event.ports[0].addEventListener('message', (message) => {
          if (message.data?.type === 'test-stop-partial-worker') self.close();
        });
      });
      const realImportScripts = self.importScripts.bind(self);
      self.importScripts = (...urls) => {
        realImportScripts(...urls);
        if (!urls.some((url) => url.endsWith('/gun/gun.js'))) return;
        self.Gun.on('create', function(root) {
          this.to.next(root);
          const gun = root.$, get = gun.get.bind(gun), index = 'local/domainIntents';
          let firstWritten;
          const firstDone = new Promise((resolve) => { firstWritten = resolve; });
          gun.get = (soul) => {
            const chain = get(soul);
            if (${orphan} && soul === 'local/domainCommands/worker-partial') return new Proxy(chain, {get(target, key) {
              if (key !== 'put') return Reflect.get(target, key);
              return (_value, cb) => { cb({err: 'injected write failure'}); return chain; };
            }});
            if (!${orphan} && soul === index + '/worker-partial%3A1') return {
              put: (_value, cb) => { firstDone.then(() => cb({err: 'injected write failure'})); return chain; },
            };
            if (soul !== index) return chain;
            return new Proxy(chain, {get(target, key) {
              if (key !== 'put') return Reflect.get(target, key);
              return (value, cb) => target.put(value, (ack) => {
                if (!ack?.err && value['worker-partial%3A0']) firstWritten();
                cb(ack);
              });
            }});
          };
        });
      };
    `;
    await route.fulfill({ response, body: prefix + await response.text() });
  });
  try {
    const first = await client(context, baseURL!, dedicated);
    expect(injected).toBe(true);
    const command = {
      version: 1, commandId: 'worker-partial', aggregateId: 'worker-partial', kind: 'stage-effects',
      intents: [
        { kind: 'mailbox.deliver', recipientId: 'synthetic-peer', envelope: { ciphertext: 'synthetic' } },
        { kind: 'nearby.apply', action: 'refresh' },
      ],
    };
    await expect(core(first, { name: 'domain.execute', command })).rejects.toThrow('injected write failure');
    // Confirm the relevant record actually reached IndexedDB before terminating the worker.
    await expect.poll(() => first.evaluate(async (index) => new Promise<boolean>((resolve) => {
      const opened = indexedDB.open('gun-idb');
      opened.onerror = () => resolve(false);
      opened.onsuccess = () => {
        const db = opened.result;
        const read = db.transaction('nodes', 'readonly').objectStore('nodes').getAll();
        read.onerror = () => { db.close(); resolve(false); };
        read.onsuccess = () => { const found = JSON.stringify(read.result).includes('local/domainIntents/worker-partial%3A' + index); db.close(); resolve(found); };
      };
    }), orphan ? 1 : 0), { timeout: 15_000 }).toBe(true);
    await first.evaluate(async (isDedicated) => {
      const bridge = (window as any).bridge;
      if (!isDedicated) {
        bridge.worker.postMessage({ type: 'test-stop-partial-worker' });
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      bridge.terminate();
    }, dedicated);
    await first.close();
    const restarted = await client(context, baseURL!, dedicated);
    expect(await core(restarted, { name: 'domain.pending', consumerId: 'reader' })).toEqual([]);
    const committed = orphan ? { ...command, intents: command.intents.slice(0, 1) } : command;
    expect((await core(restarted, { name: 'domain.execute', command: committed })).replayed).toBe(false);
    const recovered = await core(restarted, { name: 'domain.pending', consumerId: 'reader' });
    expect(recovered.map((item: any) => item.kind).sort()).toEqual(orphan ? ['mailbox.deliver'] : ['mailbox.deliver', 'nearby.apply']);
    if (orphan) {
      expect(await core(restarted, { name: 'domain.pending', consumerId: 'other', intentId: 'worker-partial:1' })).toEqual([]);
      const diagnostics = await core(restarted, { name: 'domain.diagnostics' });
      expect(diagnostics.invalidRecords).toEqual({ uncommitted: 0, mismatched: 1 });
      expect(JSON.stringify(diagnostics)).not.toContain('worker-partial');
    }
  } finally { await context.close(); }
});

// The raw worker cases above isolate storage races. This case uses normal custody/auth startup.
test('two app tabs keep the same identity and both confirmed edits after the first tab closes', async ({ browser }) => {
  const { context, page: a } = await bootstrapUser(browser, 'CoreTabs', 'Core Tabs Owner');
  try {
    const b = await context.newPage();
    await b.goto(a.url());
    await waitForAppReady(b);
    const identity = (page: Page) => page.evaluate(() => (window as any).__iinpublic_app.getApp().currentUser.id);
    expect(await identity(b)).toBe(await identity(a));
    for (const page of [a, b]) await page.evaluate(() => { (window as any).bridge = (window as any).__iinpublic_app.getApp().gunService.getBridge(); });
    await Promise.all([a, b].map((page, n) => core(page, { name: 'collection.upsert', collection: 'appData', entries: { [`core-tab-${n}`]: `saved-${n}` } })));
    const read = () => core(b, { name: 'collection.snapshot', collection: 'appData' });
    await expect.poll(read).toMatchObject({ 'core-tab-0': 'saved-0', 'core-tab-1': 'saved-1' });
    await expect.poll(() => b.evaluate(() => (window as any).__iinpublic_collection('appData')))
      .toMatchObject({ 'core-tab-0': 'saved-0', 'core-tab-1': 'saved-1' });
    // The other tab reads what this tab's commits wrote, from the one device core.
    const outcome = (talkId: string) => b.evaluate(async (id) => {
      const doc = await (window as any).__iinpublic_app.getApp().getExchangesForE2e([id]);
      return doc?.outcomes?.[id]?.['peer-live'] ?? null;
    }, talkId);
    const record = { outcome: 'matched', version: 1, responseId: 'r-live', respondedAt: '2026-10-29T12:00:00.000Z' };
    await core(a, { name: 'graph.recordOutcome', talkId: 'talk-live', responderId: 'peer-live', record });
    await expect.poll(() => outcome('talk-live')).toMatchObject({ responseId: 'r-live' });
    await a.close();
    await expect.poll(() => read().catch(() => null)).toMatchObject({ 'core-tab-0': 'saved-0', 'core-tab-1': 'saved-1' });
    await core(b, { name: 'graph.recordOutcome', talkId: 'talk-after-close', responderId: 'peer-live', record: { ...record, responseId: 'r-after-close' } });
    await expect.poll(() => outcome('talk-after-close')).toMatchObject({ responseId: 'r-after-close' });
    await expect.poll(() => b.evaluate(() => (window as any).bridge.putPrivate('core-tab-probe', { saved: true }).then(() => (window as any).bridge.getPrivate('core-tab-probe')).catch(() => null)), { timeout: 20_000 }).toEqual({ saved: true });
  } finally { await context.close(); }
});

test('simultaneous first app tabs create one device identity', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ geolocation: { latitude: 32.7157, longitude: -117.1611 }, permissions: ['geolocation'] });
  await context.addInitScript(() => { (window as any).__test_location = { latitude: 32.7157, longitude: -117.1611, accuracy: 10 }; });
  try {
    const pages = await Promise.all([context.newPage(), context.newPage()]);
    await Promise.all(pages.map(async (page) => { await page.goto(baseURL!); await waitForAppReady(page); }));
    const identities = await Promise.all(pages.map((page) => page.evaluate(() => {
      const app = (window as any).__iinpublic_app.getApp();
      return { userId: app.currentUser.id, pub: app.gunService.getStoredPair().pub };
    })));
    expect(identities[0]).toEqual(identities[1]);
  } finally { await context.close(); }
});
