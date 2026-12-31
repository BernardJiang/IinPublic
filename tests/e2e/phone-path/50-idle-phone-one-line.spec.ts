/**
 * FEAT-12: a phone that lies still with its app closed keeps one request open at the hub. In the night of
 * 2026-12-31 two phones sent about 400 requests an hour each; two thirds were waits for contact requests that
 * the hub ended after 20 seconds, and checks whether the hub is there. Both ride on the one open request now.
 *
 * Alice's app is closed; her node goes on searching (a simulated Android service reports a Wi-Fi) and Android's
 * watcher waits for mail. A minute is counted between her node and the hub. Then Bob, who was never there before,
 * comes near her: his contact request must reach her at once, and so must a letter.
 */
import * as fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { androidBridgeInPage, OneWifi } from './fake-android-radio';
import {
  PHONE_NODE_CORE_TOKEN, closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, userId,
  type JourneyUser, type SpecPhoneNode,
} from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS, phonePathURL } from './phone-path-ports';
import { signalForwarder, type SignalForwarder } from './signal-forwarder';

/* eslint-disable @typescript-eslint/no-explicit-any */
const IDLE_MS = 60_000;
const auth = { Authorization: `Bearer ${PHONE_NODE_CORE_TOKEN}` };

test.describe('A phone at rest', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let network: SignalForwarder | undefined;
  let wifi: OneWifi | undefined;
  let dataDir = '';

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dataDir = specDataDir('idle', PHONE_PATH_SPEC_PORTS.idlePhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await wifi?.leave();
    await phone?.stop();
    network?.close();
    phone = network = wifi = undefined;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('keeps one request open at the hub, and is reached over it at once', async ({ browser, request }) => {
    test.setTimeout(300_000);
    network = await signalForwarder(PHONE_PATH_PORTS.hub);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.idlePhone, network.port, dataDir, undefined, { IINPUBLIC_BACKGROUND_AGENT_TOKEN: PHONE_NODE_CORE_TOKEN });
    wifi = new OneWifi('127.0.0.1');
    wifi.join(phone);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url, initScript: androidBridgeInPage });
    const aliceId = await userId(alice.page);
    await expect.poll(() => alice!.page.evaluate(() => !!(window as any).__iinpublic_app.getApp().nearbyPosition()), { timeout: 60_000 }).toBe(true);
    await alice.page.close();

    // Android's watcher waits for mail, as long as it takes.
    const letterCame = request.get(`${phone.url}/api/mailbox/${encodeURIComponent(aliceId)}/wait`, {
      headers: auth, params: { since: new Date().toISOString(), timeoutMs: 3_600_000 }, timeout: 240_000,
    });
    void letterCame.catch(() => undefined);
    const lineIsUp = async () => (await (await request.get(`${phone!.url}/api/local-link/hub-status?line=1`)).json() as { line?: boolean }).line === true;
    await expect.poll(lineIsUp, { timeout: 60_000, message: 'the hub should hold her request' }).toBe(true);
    // What the closed window leaves behind is over after half a minute (the node waits that long for it).
    await new Promise((resolve) => { setTimeout(resolve, 35_000); });

    const from = Date.now();
    await new Promise((resolve) => { setTimeout(resolve, IDLE_MS); });
    const idle = network.asked.filter((entry) => entry.at >= from);
    const kinds: Record<string, number> = {};
    for (const { method, path } of idle) {
      const kind = `${method} ${path.split('?')[0]!.replace(/[0-9a-f]{32,}|[^/]{20,}/g, '<id>')}`;
      kinds[kind] = (kinds[kind] ?? 0) + 1;
    }
    test.info().annotations.push({ type: 'requests in a quiet minute', description: JSON.stringify(kinds) });
    console.log(`[idle phone] requests in ${IDLE_MS / 1000} s: ${JSON.stringify(kinds)}`);
    const asked = (what: RegExp, since = from) => network!.asked.filter((entry) => entry.at >= since && what.test(`${entry.method} ${entry.path}`)).length;
    expect(asked(/^GET \/api\/nearby\/v3\/knocks\//), 'waits for contact requests of their own').toBe(0);
    expect(asked(/^GET \/health/), 'checks whether the hub is there').toBe(0);
    expect(asked(/^GET \/api\/mailbox\/[^/]+\/wait/), 'the open request is not renewed within a quiet minute').toBe(0);
    expect(asked(/^POST \/api\/nearby\/v3\/introductions/), 'searches of a phone with nobody near: one at most, with its card').toBeLessThanOrEqual(1);
    expect(await lineIsUp()).toBe(true);

    // Bob comes near her for the first time. His app asks hers for a direct link through the hub.
    const bobAt = Date.now();
    bob = await openUser(browser, 'Bob', 'hub');
    await expect.poll(() => bob!.page.evaluate(() => (window as any).__iinpublic_app.getApp().peerMeshService?.liveNeighborIds?.() ?? []), {
      timeout: 60_000, message: 'Bob has no direct link to Alice, whose app is closed',
    }).toContain(aliceId);
    test.info().annotations.push({ type: 'timing', description: `Bob's link to her was open ${Date.now() - bobAt} ms after he opened his app` });
    expect(asked(/^GET \/api\/nearby\/v3\/knocks\//)).toBe(0);

    const letterAt = Date.now();
    const stored = await request.post(`${phonePathURL('hub')}/api/mailbox/${encodeURIComponent(aliceId)}`, { data: { id: 'letter-of-today', ciphertext: 'SEA{"ct":"x","iv":"x","s":"x"}' } });
    expect(stored.ok(), await stored.text()).toBe(true);
    expect(await (await letterCame).json()).toMatchObject({ changed: true });
    expect(Date.now() - letterAt, 'told about the letter at once').toBeLessThan(5_000);
  });
});
