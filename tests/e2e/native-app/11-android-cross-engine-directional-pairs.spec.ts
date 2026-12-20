/**
 * Closes the remaining named directional pairs from docs/TODO.md §3.2 that the seven-client
 * ring matrix (06) does not happen to cover on any given run, since that test's ring order only
 * proves whichever adjacent pairs fall out of push order:
 *   - Chromium -> Android
 *   - Android -> WebKit
 *   - Android -> Firefox
 *   - Android -> macOS App ("Android publishes a Talk and desktop receives it")
 *
 * One real Android phone shares a LAN Gun hub with Chromium, WebKit and Firefox. Set
 * IINPUBLIC_ANDROID_SWEEP_DESKTOP=1 to include the packaged macOS app as a fourth destination.
 */
import { chromium, firefox, test, expect, webkit, type Browser, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  bootstrapBrowserUserOnOrigin,
  bootstrapNativeWindow,
  forceJoinRoom,
  launchNativeUser,
  readRoomMembersFromHub,
  type NativeUser,
} from './helpers/native-app';
import {
  closeAndroidUser,
  collectAndroidDiagnostics,
  clearAndroidE2ETestProjections,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  resetAndroidAppData,
  type AndroidUser,
} from './helpers/native-app-android';
import { clickBroadcastUntilBulkAck, completeTalksInAppByAnswerIds, createTagTalkViaEditor } from '../helpers/talk-demo-ui';
import { configuredAndroidDevices } from './helpers/android-device-config';

const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const WEB_PORT = HUB_GUN_PORT - 8080 + 3001;
const APP_PORT = 19162;
const ANDROID_SERIAL = process.env.NATIVE_APP_ANDROID_SERIAL?.trim() || configuredAndroidDevices()[0]?.serial || '';
const RUN = process.env.E2E_REAL_ANDROID_DIRECTIONAL_PAIRS === '1';
const INCLUDE_DESKTOP = process.env.IINPUBLIC_ANDROID_SWEEP_DESKTOP === '1';
const WEBRTC_ARGS = ['--disable-features=WebRtcHideLocalIpsWithMdns'];
const SHARED_ROOM_ID = 'e2e_directional_pairs';

process.env.E2E_PORT_OFFSET = String(HUB_GUN_PORT - 8080);

type Peer = { name: string; runtime: string; page: Page; id: string };

function resolveLanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  throw new Error('No LAN IPv4 address found; set NATIVE_APP_ANDROID_HOST.');
}

function attachDiagnostics(peer: Peer): void {
  peer.page.on('console', (message) => {
    if (!/failed to create talk/i.test(message.text())) return;
    console.log(`[directional-pairs] console ${message.type()} from ${peer.runtime}: ${message.text()}`);
  });
  peer.page.on('pageerror', (error) => {
    console.log(`[directional-pairs] page error from ${peer.runtime}: ${error.message}`);
  });
}

function oneTagTalk(owner: string): string {
  return `directional-${owner}-${Date.now()}`;
}

test.describe('Native app: Android <-> browser-engine directional pairs', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_DIRECTIONAL_PAIRS=1 to run the physical-device pair test.');
  test.skip(!ANDROID_SERIAL, 'Set NATIVE_APP_ANDROID_SERIAL, or configure a device in tests/matrix/devices.json.');

  let electron: NativeUser | undefined;
  let androidUser: AndroidUser | undefined;
  const browsers: Browser[] = [];
  const browserClosers: Array<() => Promise<void>> = [];
  let userDataDir = '';

  test.afterAll(async () => {
    for (const close of browserClosers) await close().catch(() => {});
    for (const browser of browsers) await browser.close().catch(() => {});
    if (androidUser) await clearAndroidE2ETestProjections(androidUser).catch(() => {});
    await closeAndroidUser(androidUser);
    await electron?.app.close().catch(() => {});
    if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus || !ANDROID_SERIAL) return;
    const diagnostics = await collectAndroidDiagnostics(ANDROID_SERIAL);
    await testInfo.attach('android-logcat.txt', { body: Buffer.from(diagnostics.logcat), contentType: 'text/plain' });
    await testInfo.attach('android-node-stdio.txt', { body: Buffer.from(diagnostics.nodeStdio), contentType: 'text/plain' });
  });

  test('each named directional pair exchanges and receives a matching talk', async () => {
    test.setTimeout(600_000);
    const ready = await isAndroidDeviceReady(ANDROID_SERIAL);
    test.skip(!ready, `Android device ${ANDROID_SERIAL} is not connected/authorized via adb.`);

    const lanHubUrl = `http://${resolveLanIp()}:${HUB_GUN_PORT}/gun`;
    const loopbackHubUrl = `http://127.0.0.1:${HUB_GUN_PORT}/gun`;
    const peers: Peer[] = [];

    // Launch host engines first, concurrently. A broken host browser should fail before the
    // phone is reset or spends minutes bootstrapping the rest of the matrix.
    const engines = [
      { name: 'Pairs Chrome', runtime: 'Chromium', launch: () => chromium.launch({ headless: true, timeout: 30_000, args: WEBRTC_ARGS }) },
      { name: 'Pairs Safari', runtime: 'WebKit', launch: () => webkit.launch({ headless: true, timeout: 30_000 }) },
      { name: 'Pairs Firefox', runtime: 'Firefox', launch: () => firefox.launch({ headless: true, timeout: 30_000 }) },
    ];
    const launches = await Promise.allSettled(engines.map(async (engine) => {
      const browser = await engine.launch();
      browsers.push(browser);
      return { engine, browser };
    }));
    const launched = launches.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });

    await resetAndroidAppData(ANDROID_SERIAL);

    let macPeer: Peer | undefined;
    if (INCLUDE_DESKTOP) {
      userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-directional-pairs-e2e-'));
      electron = await launchNativeUser({ localPort: APP_PORT, hubGunUrl: loopbackHubUrl, userDataDir });
      const macId = await bootstrapNativeWindow(electron.window, 'Pairs Mac', {
        waitForSupportGreeting: false,
        readinessTimeoutMs: 110_000,
        pinStableLocation: false,
      });
      macPeer = { name: 'Pairs Mac', runtime: 'macOS Electron', page: electron.window, id: macId };
      peers.push(macPeer);
    }

    androidUser = await launchAndroidUserViaAdb({
      hubGunUrl: lanHubUrl,
      deviceSerial: ANDROID_SERIAL,
      disableLanDiscovery: true,
    });
    const androidId = await bootstrapNativeWindow(androidUser.window, 'Pairs Android', {
      waitForSupportGreeting: false,
      readinessTimeoutMs: 110_000,
      pinStableLocation: false,
    });
    const androidPeer: Peer = { name: 'Pairs Android', runtime: 'Android', page: androidUser.window, id: androidId };
    peers.push(androidPeer);

    const browserPeers = new Map<string, Peer>();
    const browserSetup = await Promise.allSettled(launched.map(async ({ engine, browser }) => {
      const browserUser = await bootstrapBrowserUserOnOrigin(
        browser,
        `http://127.0.0.1:${WEB_PORT}`,
        engine.name,
        engine.name,
        { waitForSupportGreeting: false },
      );
      browserClosers.push(browserUser.close);
      return { name: engine.name, runtime: engine.runtime, page: browserUser.page, id: browserUser.userId };
    }));
    for (const result of browserSetup) {
      if (result.status === 'rejected') throw result.reason;
      peers.push(result.value);
      browserPeers.set(result.value.runtime, result.value);
    }
    const chromiumPeer = browserPeers.get('Chromium')!;
    const webkitPeer = browserPeers.get('WebKit')!;
    const firefoxPeer = browserPeers.get('Firefox')!;

    expect(new Set(peers.map((peer) => peer.id)).size).toBe(peers.length);
    peers.forEach(attachDiagnostics);

    for (const peer of peers) {
      console.log(`[directional-pairs] joining shared room: ${peer.runtime} (${peer.name})`);
      await forceJoinRoom(peer.page, SHARED_ROOM_ID);
    }
    await expect.poll(async () => {
      const memberIds = new Set((await readRoomMembersFromHub(HUB_GUN_PORT, SHARED_ROOM_ID)).map((member) => member.userId));
      return peers.filter((peer) => memberIds.has(peer.id)).length;
    }, { timeout: 90_000, intervals: [1000, 2000, 3000] }).toBe(peers.length);

    // Only Chromium and Android need to author a talk: Chromium's is completed by Android
    // (Chromium -> Android), and Android's is completed by three different receivers
    // (Android -> WebKit, Android -> Firefox, Android -> macOS App / desktop).
    console.log('[directional-pairs] authoring: Chromium');
    const chromiumTalk = await createTagTalkViaEditor(chromiumPeer.page, { title: oneTagTalk('chromium'), timeoutMs: 90_000 });
    console.log('[directional-pairs] authoring: Android');
    const androidTalk = await createTagTalkViaEditor(androidPeer.page, { title: oneTagTalk('android'), timeoutMs: 90_000 });

    console.log('[directional-pairs] broadcasting: Chromium');
    await clickBroadcastUntilBulkAck(chromiumPeer.page, { minGunPeers: 1, minSent: 1, talkIds: [chromiumTalk.talkId] });
    console.log('[directional-pairs] broadcasting: Android');
    await clickBroadcastUntilBulkAck(androidPeer.page, { minGunPeers: 1, minSent: 1, talkIds: [androidTalk.talkId] });

    const complete = async (label: string, receiver: Peer, talk: Awaited<typeof chromiumTalk>) => {
      console.log(`[directional-pairs] completing: ${label}`);
      await completeTalksInAppByAnswerIds(receiver.page, [{
        talkId: talk.talkId,
        talkData: talk.talkData,
        answerIds: ['a_0_match'],
        outcome: 'match',
      }]);
    };

    // Chromium -> Android
    await complete('Chromium -> Android', androidPeer, chromiumTalk);
    // Android -> WebKit
    await complete('Android -> WebKit', webkitPeer, androidTalk);
    // Android -> Firefox
    await complete('Android -> Firefox', firefoxPeer, androidTalk);
    // Android -> macOS App ("Android publishes a Talk and desktop receives it")
    if (macPeer) await complete('Android -> macOS App', macPeer, androidTalk);

    console.log(`[directional-pairs] all ${macPeer ? 'four' : 'three'} directional pairs completed`);
  });
});
