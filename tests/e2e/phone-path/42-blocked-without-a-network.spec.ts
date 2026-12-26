/**
 * Somebody blocked while there is no network is blocked at the hub as soon as there is one (BUG-15). The
 * phone's own node took the block and dropped the error when it could not pass it on; a browser gave up
 * after half a minute. Both now keep it, also when the app is stopped in between.
 */
import * as fs from 'node:fs';
import { expect, test, type APIRequestContext } from '@playwright/test';
import type { TestActor } from '../helpers/test-actor';
import { blockFromRoom, sameRoomAndVisible } from '../journeys/mismatch-block-leave-journey';
import { closeUsers, openUser, resetPhonePath, specDataDir, startPhoneNode, type JourneyUser, type SpecPhoneNode } from './phone-path-helpers';
import { PHONE_PATH_PORTS, PHONE_PATH_SPEC_PORTS, phonePathURL } from './phone-path-ports';
import { signalForwarder, type SignalForwarder } from './signal-forwarder';

const actor = (user: JourneyUser): TestActor => ({ id: user.label, runtime: 'browser', page: user.page });

test.describe('Blocked without a network', () => {
  let alice: JourneyUser | undefined;
  let bob: JourneyUser | undefined;
  let phone: SpecPhoneNode | undefined;
  let network: SignalForwarder | undefined;
  let dataDir = '';

  const blockedAt = async (request: APIRequestContext, base: string, who: string, whom: string): Promise<boolean> =>
    (await (await request.get(`${base}/api/users/${encodeURIComponent(who)}/block-status/${encodeURIComponent(whom)}`)).json()).blocked;

  test.beforeEach(async ({ request }) => {
    await resetPhonePath(request);
    dataDir = specDataDir('tunnel', PHONE_PATH_SPEC_PORTS.tunnelPhone);
  });

  test.afterEach(async () => {
    await closeUsers(alice, bob);
    alice = bob = undefined;
    await phone?.stop();
    phone = undefined;
    network?.close();
    network = undefined;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('on a phone: the hub hears of it once the network is back, although the app was killed meanwhile', async ({ browser, request }) => {
    test.setTimeout(240_000);
    network = await signalForwarder(PHONE_PATH_PORTS.hub);
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.tunnelPhone, network.port, dataDir);
    alice = await openUser(browser, 'Alice', 'phoneA', { baseUrl: phone.url });
    bob = await openUser(browser, 'Bob', 'hub');
    const { aliceId, bobId } = await sameRoomAndVisible(actor(alice), actor(bob));

    network.offline();
    await blockFromRoom(alice.page, bobId);
    await expect.poll(() => blockedAt(request, phone!.url, aliceId, bobId), { timeout: 15_000 }).toBe(true);
    await alice.page.close();
    await phone.kill();
    phone = await startPhoneNode(PHONE_PATH_SPEC_PORTS.tunnelPhone, network.port, dataDir);
    expect(await blockedAt(request, phonePathURL('hub'), aliceId, bobId)).toBe(false);

    network.online();
    const backAt = Date.now();
    await expect.poll(() => blockedAt(request, phonePathURL('hub'), aliceId, bobId), {
      timeout: 60_000, message: 'the hub never heard of the block',
    }).toBe(true);
    test.info().annotations.push({ type: 'timing', description: `at the hub ${Date.now() - backAt} ms after the network came back` });
  });

  test('in a browser: also when it was closed before the network came back', async ({ browser, request }) => {
    test.setTimeout(240_000);
    alice = await openUser(browser, 'Alice', 'phoneA');
    bob = await openUser(browser, 'Bob', 'hub');
    const { aliceId, bobId } = await sameRoomAndVisible(actor(alice), actor(bob));

    const { context } = bob;
    await context.route('**/api/users/*/blocks**', (route) => route.abort());
    await blockFromRoom(bob.page, aliceId);
    await bob.page.waitForTimeout(3_000);
    await bob.page.close();
    await context.unroute('**/api/users/*/blocks**');
    expect(await blockedAt(request, phonePathURL('hub'), bobId, aliceId)).toBe(false);

    bob = await openUser(browser, 'Bob', 'hub', { context });
    await expect.poll(() => blockedAt(request, phonePathURL('hub'), bobId, aliceId), {
      timeout: 30_000, message: 'the hub never heard of the block',
    }).toBe(true);
  });
});
