/**
 * The two-person core loop on two real phones: the same journey body phone-path/02 runs with host
 * phone nodes (tests/e2e/journeys/talk-match-chat-journey.ts). Phone A broadcasts a talk in the
 * shared Nearby room, phone B answers with the match, both get the conversation, the direct P2P
 * channel connects, both reopen it from Contacts (name tap to DM), and a composer-sent
 * message from A shows on B's screen. Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/37-android-talk-match-chat-journey.spec.ts
 */
import { expect, test } from '@playwright/test';
import * as os from 'os';
import { bootstrapNativeWindow } from './helpers/native-app';
import { attachAndroidFailureDiagnostics, closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';
import { deviceGraphStatus, expectDeviceGraph, expectGraphEvent } from '../helpers/device-graph';
import { recoverStoppedReceiverDm } from './helpers/stopped-receiver-dm';
import { expectSignedExchange } from '../journeys/signed-exchange-chain-journey';
import { expectAndroidTamperReported } from './helpers/signed-exchange-tamper';
import { userId } from '../phone-path/phone-path-helpers';

const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const REUSE_SIGNED_CHAIN = process.env.E2E_ANDROID_REUSE_SIGNED_CHAIN === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

test.describe.serial('Two real phones: talk → answer → match → P2P chat and recovery', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  test.afterEach(async ({ browserName: _browserName }, testInfo) => {
    await attachAndroidFailureDiagnostics(SERIALS.slice(0, 2).map((deviceSerial) => ({ deviceSerial })), testInfo);
  });
  test.afterAll(async () => {
    await Promise.all(users.map((user) => closeAndroidUser(user)));
  });

  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  test('broadcast → received → answered → match → P2P chat', async ({}, testInfo) => {
    test.setTimeout(600_000);
    const [serialA, serialB] = SERIALS;
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const setup = await Promise.allSettled(([['Alice', serialA!], ['Bob', serialB!]] as const).map(async ([name, serial], index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users[index] = user;
      await bootstrapNativeWindow(user.window, `journey-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return { id: `${name} (${serial})`, runtime: 'android-webview' as const, page: user.window };
    }));
    const actors = setup.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    // OPEN-106: both phones write their Talks and answers into the device graph.
    const { timings } = await talkMatchChatJourney(actors[0]!, actors[1]!, REUSE_SIGNED_CHAIN ? { starterTalk: 'coffee' } : {});
    // The device graph holds every Talk of Alice's, including the starter Talks a new identity
    // gets (Broadcast Off, a4ec5e6d), whose seeding can finish after boot.
    const ownTalks = (): Promise<number> => actors[0]!.page.evaluate(() => {
      const myTalks = ((window as any).__iinpublic_collection?.('myTalks') ?? {}) as Record<string, { role?: string }>;
      return Object.values(myTalks).filter((talk) => talk?.role === 'created').length;
    });
    await expect.poll(async () => {
      const [graph, own] = [Number((await deviceGraphStatus(actors[0]!.page))?.talks ?? -1), await ownTalks()];
      return own >= 1 && graph === own ? 'ok' : `graph ${graph}, own ${own}`;
    }, { timeout: 30_000, message: `${actors[0]!.id}: my Talks in the device graph` }).toBe('ok');
    await expectDeviceGraph(actors[0]!.page, actors[0]!.id, { errors: 0 });
    // The Talk reached the responder over a graph link, and the answer came back over it.
    await expectGraphEvent(actors[1]!.page, actors[1]!.id, 'talk');
    await expectGraphEvent(actors[0]!.page, actors[0]!.id, 'answer');
    // The author's graph keeps how the answer was decided (`ix/outcome`, OPEN-106 step 3).
    await expect.poll(() => actors[0]!.page.evaluate(async () => {
      const doc: any = await (window as any).__iinpublic_app?.getApp?.()?.getExchangesForE2e?.();
      return Object.values(doc?.outcomes ?? {}).flatMap((byResponder: any) => Object.values(byResponder ?? {}))
        .some((record: any) => record?.outcome === 'matched');
    }), { timeout: 60_000, message: `${actors[0]!.id}: no matched outcome in the graph` }).toBe(true);
    if (REUSE_SIGNED_CHAIN) {
      // The acknowledgement is held in memory on the live graph link. Check it before
      // the stopped-receiver gate restarts that node, then tamper with its store last.
      await test.step('J-GRAPH-01: both chains verify and hold the other signed acknowledgement', async () => {
        const [alice, bob] = actors;
        const [aliceId, bobId] = await Promise.all([userId(alice!.page), userId(bob!.page)]);
        await expectSignedExchange(alice!, aliceId, bob!, bobId, 180_000);
      });
    }
    const mirrorMs = await Promise.all(actors.map((actor) => deviceGraphStatus(actor.page).then((s: any) => ({ phone: actor.id, lastMs: s?.lastMs, maxMs: s?.maxMs }))));
    console.log(`[device-graph] ${JSON.stringify(mirrorMs)}`);
    console.log(`[journey] ${JSON.stringify(timings)}`);
    await testInfo.attach('journey-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
  });

  test('a DM reaches the force-stopped receiver once after its node restarts', async ({ request }) => {
    test.setTimeout(300_000);
    users[0] = await recoverStoppedReceiverDm(users[0]!, users[1]!, `http://${lanIp()}:${HUB_GUN_PORT}/gun`, request);
  });

  if (REUSE_SIGNED_CHAIN) {
    test('J-GRAPH-02: the tampered event is reported after restart', async () => {
      test.setTimeout(300_000);
      await expectAndroidTamperReported(users[0]!, `http://${lanIp()}:${HUB_GUN_PORT}/gun`, (relaunched) => { users[0] = relaunched; });
    });
  }
});
