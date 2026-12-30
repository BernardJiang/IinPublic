/**
 * Closes docs/TODO.md §3.2's remaining Android hardware-lifecycle bullets on one real phone:
 *   - Android disconnect/reconnect.
 *   - Network interruption and recovery.
 *   - Android app background/foreground.
 *   - Identity persistence after app restart.
 *
 * Disconnect/reconnect and network interruption/recovery share one mechanism (`adb shell svc
 * wifi disable`/`enable` toggles the phone's real network interface — confirmed working without
 * root on this hardware) and are exercised together: a matched conversation is established via
 * the real pair-direct mesh match path (`peerMeshService.cacheTalkBody` +
 * `submitTalkResponsePairDirect` — the same lower-level real-match shortcut
 * `fast-dm-setup.ts`'s `setupFastMatchedDm` uses for browser pairs, adapted here to one Android
 * WebView + one browser peer), then the phone's Wi-Fi is disabled, a Chromium peer sends a
 * message into the open conversation, Wi-Fi is re-enabled, and the message's arrival proves both
 * the disconnect survived (no crash/corruption) and the reconnect converged through the same
 * offline-mailbox/Gun-sync path CLAUDE.md documents for Direct P2P ("Gun-on-device is the source
 * of truth; WebRTC is notify/sync only").
 *
 * A first version of this file seeded the conversation directly via
 * `WebConversationService.createConversation` (spec 10's `seedPairThread` shortcut) instead of a
 * real match, and every scenario below failed identically — including background/foreground,
 * which never touches the network at all. Root-caused with a minimal standalone repro before
 * writing any lifecycle logic against it: the direct-create shortcut never exchanges the peers'
 * SEA `epub`, and even the SENDER never saw its own just-sent message with that shortcut in
 * place — proving the gap was in the conversation setup, not in Android, Wi-Fi, or backgrounding.
 * Swapping in the real match flow (which does carry `authorEpub`, exactly as
 * `fast-dm-setup.ts` already does for its own passing browser-only reconnect test) fixed the
 * repro outright. Recorded here so the same shortcut mistake doesn't get reintroduced.
 *
 * Background/foreground uses the real Home key (not force-stop) to move the app off-screen
 * without killing its process — `NodeForegroundService` is a foreground service specifically so
 * the embedded node keeps running while the Activity is backgrounded; a message sent by the
 * Chromium peer during that window should already be delivered by the time the app returns to
 * the foreground, proving the foreground-service model actually holds on real hardware rather
 * than just in the manifest.
 *
 * Identity persistence after app restart force-stops the process outright (a harder reset than
 * backgrounding) and relaunches without clearing app data, then confirms the same user id and
 * stage name come back — `launchAndroidUserViaAdb` already force-stops before every launch, so
 * calling it again with `resetAppData` left false is exactly this scenario.
 */
import { hubMailbox } from '../helpers/hub-mailbox';
import { chromium, test, expect, type Browser } from '@playwright/test';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import { promisify } from 'util';
import {
  bootstrapBrowserUserOnOrigin,
  bootstrapNativeWindow,
  enterNearbyAt,
  nearbyListIds,
} from './helpers/native-app';
import {
  ANDROID_MAIN_ACTIVITY,
  clearAndroidE2ETestProjections,
  closeAndroidUser,
  collectAndroidDiagnostics,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  resetAndroidAppData,
  type AndroidUser,
} from './helpers/native-app-android';
import { configuredAndroidDevices } from './helpers/android-device-config';
import { getConversationIdBetween, openConversationViaServer, waitForServerConversationBetween } from '../helpers/conversation-e2e';

const execFileAsync = promisify(execFile);

const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const WEB_PORT = HUB_GUN_PORT - 8080 + 3001;
const ANDROID_SERIAL = process.env.NATIVE_APP_ANDROID_SERIAL?.trim() || configuredAndroidDevices()[0]?.serial || '';
const RUN = process.env.E2E_REAL_ANDROID_LIFECYCLE === '1';
/** Phone and Chrome stand at the same spot, so each is in the other's Nearby (design §3.7). */
const FIXED_LOCATION = { latitude: 32.7157, longitude: -117.1611, accuracy: 10 };

process.env.E2E_PORT_OFFSET = String(HUB_GUN_PORT - 8080);

function resolveLanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  throw new Error('No LAN IPv4 address found; set NATIVE_APP_ANDROID_HOST.');
}

async function setAndroidWifiEnabled(serial: string, enabled: boolean): Promise<void> {
  await execFileAsync('adb', ['-s', serial, 'shell', 'svc', 'wifi', enabled ? 'enable' : 'disable'], { timeout: 10_000 });
}

/**
 * Some OEM builds deny `svc wifi` to the adb shell user outright (Huawei EMUI on the FRD-L04:
 * "Neither user 2000 nor current process has android.permission.CHANGE_WIFI_STATE"). Probe with a
 * no-op enable so the Wi-Fi test skips with the reason instead of failing on a device restriction.
 */
async function supportsWifiToggle(serial: string): Promise<boolean> {
  try {
    await execFileAsync('adb', ['-s', serial, 'shell', 'svc', 'wifi', 'enable'], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function sendHomeKey(serial: string): Promise<void> {
  await execFileAsync('adb', ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME'], { timeout: 5_000 });
}

async function bringAndroidAppToForeground(serial: string): Promise<void> {
  await execFileAsync('adb', ['-s', serial, 'shell', 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY], { timeout: 5_000 });
}

/**
 * Establishes a REAL match between `authorPage` (the Talk author) and `responderPage` (who
 * submits a match answer via the pair-direct mesh response path — the same code the incoming-talk
 * response modal calls on radio click, without the modal), then opens the resulting conversation
 * overlay on both sides. Mirrors `fast-dm-setup.ts`'s `setupFastMatchedDm`, generalized to work
 * across an Android WebView `Page` and a browser `Page` interchangeably (both are just Playwright
 * `Page` objects here — `page.evaluate` doesn't care which runtime is behind it). See this file's
 * header comment for why this replaced an earlier direct-`createConversation` shortcut: that
 * shortcut skips the SEA `epub` exchange a real match carries, and messages silently never
 * rendered — not even for the sender — without it.
 */
/** Graph-link and mesh console lines per page, printed when a Talk does not arrive. */
const graphLog = new WeakMap<import('@playwright/test').Page, string[]>();
const GRAPH_LINE = /graph-link|graph-sync|\[mesh\]|Mesh Talk/;
function recordGraphLog(page: import('@playwright/test').Page): void {
  if (graphLog.has(page)) return;
  const lines: string[] = [];
  graphLog.set(page, lines);
  page.on('console', (message) => {
    const text = message.text();
    if (!GRAPH_LINE.test(text)) return;
    lines.push(`${new Date().toISOString().slice(11, 23)} ${text.slice(0, 300)}`);
    if (lines.length > 200) lines.shift();
  });
}

async function establishRealMatchAndOpenConversation(
  authorPage: import('@playwright/test').Page,
  authorId: string,
  authorName: string,
  responderPage: import('@playwright/test').Page,
  responderId: string,
  responderName: string,
  talkId: string,
): Promise<string> {
  const talkTitle = `Resilience match ${talkId}`;
  recordGraphLog(authorPage);
  recordGraphLog(responderPage);
  const baseQuestions = [{ id: 'q1', text: 'Want to chat?', answers: [
    { id: 'a-match', text: 'Yes, lets chat.', isMatch: true },
    { id: 'a-ignore', text: 'No thanks.', isMatch: false, isIgnore: true },
  ] }];

  await authorPage.evaluate(({ tid, authorId, title, questions }) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const talkDef = { id: tid, authorId, title, type: 'flow', questions };
    app?.peerMeshService?.cacheTalkBody?.(tid, talkDef);
    const myTalks = ((window as any).__iinpublic_collection?.('myTalks') ?? {});
    myTalks[tid] = { role: 'created', fullTalk: talkDef };
    localStorage.setItem('myTalks', JSON.stringify(myTalks));
  }, { tid: talkId, authorId, title: talkTitle, questions: baseQuestions });

  const authorEpub = await authorPage.evaluate(() => {
    const pair = (window as any).__iinpublic_app?.getApp?.()?.gunService?.getStoredPair?.();
    return pair?.epub ?? '';
  });

  // OPEN-106: an answer goes only to a Talk that arrived over a graph link. The author sends it to
  // the responder, who answers it under the id it arrived with (as fast-dm-setup.ts does).
  // Their keys are known once the two are linked as Nearby neighbours: offer until then.
  await expect.poll(() => authorPage.evaluate(async ({ tid, to }) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const entry = ((window as any).__iinpublic_collection?.('myTalks') ?? {})[tid];
    try {
      await app.offerTalkForE2e(entry.fullTalk, [to]);
      return 'offered';
    } catch (error) {
      return String((error as Error)?.message || error);
    }
  }, { tid: talkId, to: responderId }), { timeout: 90_000, intervals: [2_000] }).toBe('offered');
  const arrivedTalkId = await (async () => {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const id = await responderPage.evaluate(async (title: string) => {
        const app = (window as any).__iinpublic_app?.getApp?.();
        return (((await app.getLocalIncomingClustersForE2e?.()) ?? []) as any[]).find((r) => r.title === title)?.latestTalkId ?? '';
      }, talkTitle);
      if (id) return String(id);
      if (Date.now() > deadline) {
        // Where it stopped: the responder's graph arrivals and intake steps (intake-diagnostics.ts).
        const responder = await responderPage.evaluate(() => {
          const w = window as any;
          return { trace: w.__iinpublic_intake_trace ?? [], rejections: w.__iinpublic_intake_rejections ?? [], events: (w.__iinpublic_graph_events ?? []).slice(-20).map((e: any) => ({ type: e.type, talkId: e.talkId, from: e.from?.slice?.(0, 8), at: e.at })) };
        }).catch((error) => ({ error: String(error) }));
        const author = await authorPage.evaluate(() => (window as any).__iinpublic_graph_status?.()).catch((error) => ({ error: String(error) }));
        // Chrome's end of the link: open or not, the author's keys known, the mesh neighbour live.
        const responderLink = await responderPage.evaluate(async (peer: string) => {
          const app = (window as any).__iinpublic_app?.getApp?.();
          const host = app?.peerHost;
          return {
            linkOpen: host?.graph?.isOpen?.(peer) ?? null,
            pub: Boolean(host?.mesh?.neighborPub?.(peer)), epub: Boolean(host?.mesh?.neighborEpub?.(peer)),
            members: (host?.mesh?.roomMemberIds?.() ?? []).map((id: string) => id.slice(0, 8)),
            graph: await (window as any).__iinpublic_graph_status?.().catch?.((error: unknown) => String(error)),
            sessions: (window as any).__iinpublic_p2p_sessions?.() ?? null,
          };
        }, authorId).catch((error) => ({ error: String(error) }));
        console.log(`[lifecycle] arrival dump responder=${JSON.stringify(responder)} responderLink=${JSON.stringify(responderLink)} authorGraph=${JSON.stringify(author)}`);
        console.log(`[lifecycle] responder graph log:\n${(graphLog.get(responderPage) ?? []).slice(-40).join('\n')}`);
        console.log(`[lifecycle] author graph log:\n${(graphLog.get(authorPage) ?? []).slice(-40).join('\n')}`);
        throw new Error(`${talkTitle} did not reach ${responderName}`);
      }
      await responderPage.waitForTimeout(500);
    }
  })();

  await responderPage.evaluate(async ({ tid, authorId, authorName, epub }) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const received = await app?.talkService?.getTalkWithRetry?.(tid, { attempts: 30, gapMs: 250 });
    const talkDef = { ...received, id: tid, authorId, authorName, authorEpub: epub };
    const matchAnswers = [{ questionId: 'q1', answerId: 'a-match', answerText: 'Yes, lets chat.', mode: 'manual', isMatch: true }];
    await app.submitTalkResponsePairDirect({
      talkId: tid, talkData: talkDef, answers: matchAnswers, isChatbotResponse: false, authorId, authorName, isAutoResponse: false,
    });
  }, { tid: arrivedTalkId, authorId, authorName, epub: authorEpub });

  await Promise.all([
    waitForServerConversationBetween(authorPage, authorId, responderId),
    waitForServerConversationBetween(responderPage, responderId, authorId),
  ]);
  const conversationId = await getConversationIdBetween(authorPage, authorId, responderId);

  await Promise.all([
    openConversationViaServer(authorPage, authorId, responderName, responderId),
    openConversationViaServer(responderPage, responderId, authorName, authorId),
  ]);

  return conversationId;
}

/**
 * Puts the phone and Chrome in Nearby at the same spot and waits until each lists the other.
 * Nearby is each device's own list (no `global` room since node-owns-mesh, 1.0.324): a room id
 * that is not `nearby-v3` withdraws the user's card, and the two never link.
 */
async function enterNearbyTogether(
  a: import('@playwright/test').Page, aId: string,
  b: import('@playwright/test').Page, bId: string,
): Promise<void> {
  const at = { ...FIXED_LOCATION, timestamp: Date.now() };
  await Promise.all([enterNearbyAt(a, at), enterNearbyAt(b, at)]);
  await expect.poll(async () => (await nearbyListIds(a)).includes(bId) && (await nearbyListIds(b)).includes(aId), {
    timeout: 90_000, intervals: [1_000], message: 'phone and Chrome should list each other in Nearby',
  }).toBe(true);
}

async function sendMessage(page: import('@playwright/test').Page, conversationId: string, senderId: string, text: string): Promise<void> {
  await page.evaluate(
    async ({ cid, sid, body }) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      await app.conversationService.sendMessage(cid, sid, body);
    },
    { cid: conversationId, sid: senderId, body: text },
  );
}

async function waitForMessageVisible(page: import('@playwright/test').Page, text: string, timeoutMs = 30_000): Promise<void> {
  await expect
    .poll(
      () => page.locator('#conversation-messages .message-text').filter({ hasText: text }).first().isVisible().catch(() => false),
      { timeout: timeoutMs, message: `message "${text}" should become visible` },
    )
    .toBe(true);
}

test.describe('Native app: Android real-hardware lifecycle and network resilience', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_LIFECYCLE=1 to run the physical-device lifecycle test.');
  test.skip(!ANDROID_SERIAL, 'Set NATIVE_APP_ANDROID_SERIAL, or configure a device in tests/matrix/devices.json.');

  let android: AndroidUser | undefined;
  let browser: Browser | undefined;
  let browserClose: (() => Promise<void>) | undefined;

  test.beforeEach(async () => {
    const ready = await isAndroidDeviceReady(ANDROID_SERIAL);
    test.skip(!ready, `Android device ${ANDROID_SERIAL} is not connected/authorized via adb.`);
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      const diagnostics = await collectAndroidDiagnostics(ANDROID_SERIAL);
      // Kept as files in the test's output folder too: the sweep's lanes share one HTML report
      // folder, and a later lane's report replaced this one's attachments (release attempt 11).
      for (const [name, text] of [['android-logcat.txt', diagnostics.logcat], ['android-node-stdio.txt', diagnostics.nodeStdio]] as const) {
        const file = testInfo.outputPath(name);
        await fs.promises.writeFile(file, text);
        await testInfo.attach(name, { path: file, contentType: 'text/plain' });
      }
    }
    // Make sure Wi-Fi is back on regardless of test outcome — a failed assertion mid-test must
    // not leave the phone off the network for whatever runs next.
    await setAndroidWifiEnabled(ANDROID_SERIAL, true).catch(() => {});
    await browserClose?.().catch(() => {});
    browserClose = undefined;
    await browser?.close().catch(() => {});
    browser = undefined;
    if (android) await clearAndroidE2ETestProjections(android).catch(() => {});
    await closeAndroidUser(android);
    android = undefined;
  });

  test('Wi-Fi disconnect/reconnect: a message sent while offline converges once the phone reconnects', async () => {
    test.skip(!(await supportsWifiToggle(ANDROID_SERIAL!)), `${ANDROID_SERIAL} denies adb Wi-Fi toggling (OEM restriction).`);
    test.setTimeout(270_000);
    await resetAndroidAppData(ANDROID_SERIAL);
    const lanHubUrl = `http://${resolveLanIp()}:${HUB_GUN_PORT}/gun`;

    android = await launchAndroidUserViaAdb({ deviceSerial: ANDROID_SERIAL, hubGunUrl: lanHubUrl, disableLanDiscovery: true });
    const androidId = await bootstrapNativeWindow(android.window, 'Resilience Android', {
      waitForSupportGreeting: false,
      readinessTimeoutMs: 110_000,
    });

    browser = await chromium.launch({ headless: true });
    const chromiumUser = await bootstrapBrowserUserOnOrigin(browser, `http://127.0.0.1:${WEB_PORT}`, 'Resilience Chrome', 'Resilience Chrome', { waitForSupportGreeting: false });
    browserClose = chromiumUser.close;
    await enterNearbyTogether(android.window, androidId, chromiumUser.page, chromiumUser.userId);
    // Where the offline message went (direct link, mailbox, drain): the failure log needs it.
    const DELIVERY_LINE = /dm-notify|Mailbox|mailbox|Direct P2P|Message sent/;
    chromiumUser.page.on('console', (message) => {
      if (DELIVERY_LINE.test(message.text())) console.log(`[lifecycle][chrome] ${message.text().slice(0, 300)}`);
    });
    android.window.on('console', (message) => {
      if (DELIVERY_LINE.test(message.text())) console.log(`[lifecycle][android] ${message.text().slice(0, 300)}`);
    });

    const talkId = `resilience-wifi-${Date.now()}`;
    const conversationId = await establishRealMatchAndOpenConversation(
      android.window, androidId, 'Resilience Android',
      chromiumUser.page, chromiumUser.userId, 'Resilience Chrome',
      talkId,
    );

    console.log(`[lifecycle] ids android=${androidId} chrome=${chromiumUser.userId}`);
    console.log(`[lifecycle] disabling Wi-Fi on ${ANDROID_SERIAL}`);
    await setAndroidWifiEnabled(ANDROID_SERIAL, false);

    const offlineMessage = `wifi-offline-${Date.now()}`;
    await sendMessage(chromiumUser.page, conversationId, chromiumUser.userId, offlineMessage);

    // No assertion of absence while offline (browser-matrix/03-reconnect-and-restart.spec.ts's
    // established convention) — proving a message HASN'T arrived yet is racy against however
    // fast Gun's own local write fires and isn't the behavior this bullet cares about.
    console.log(`[lifecycle] re-enabling Wi-Fi on ${ANDROID_SERIAL}`);
    await setAndroidWifiEnabled(ANDROID_SERIAL, true);
    // "Once the phone reconnects": the clock starts when the phone is back on the network. The
    // PH-1 itself takes 4–24 s to rejoin (its scheduled scans; measured with the app stopped and
    // idle, 2026-12-17) and once took over a minute, which failed the convergence wait below.
    const rejoinStart = Date.now();
    const lanIp = resolveLanIp();
    await expect.poll(() => execFileAsync('adb', ['-s', ANDROID_SERIAL!, 'shell', 'ping', '-c', '1', '-W', '1', lanIp], { timeout: 5_000 })
      .then(() => true, () => false), { timeout: 90_000, intervals: [1_000], message: `${ANDROID_SERIAL} should rejoin Wi-Fi and reach ${lanIp}` }).toBe(true);
    console.log(`[lifecycle] ${ANDROID_SERIAL} back on Wi-Fi after ${Math.round((Date.now() - rejoinStart) / 1000)} s`);

    // Diagnostic until the ENETUNREACH-after-reconnect bug is fixed (2026-11-09): what the phone's
    // own node answers for its mailbox each 5 s after reconnecting, next to what the hub holds.
    const probeWindow = android.window;
    let probing = true;
    const probe = (async () => {
      const start = Date.now();
      while (probing && Date.now() - start < 70_000) {
        const r = await probeWindow.evaluate(async (id) => {
          const t = performance.now();
          try {
            const w = window as any;
            const token = w.__IINPUBLIC_LOCAL_NODE_TOKEN__ || w.IinPublicBackground?.localNodeToken?.() || '';
            const res = await fetch(`/api/mailbox/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${token}` } });
            const body = await res.json();
            // How the node itself reaches the hub right now: fresh TCP, fresh-socket HTTP, and the
            // pooled fetch its hub calls use (shell token, like the page's own core calls).
            const reach = await fetch('/api/debug/hub-reach', { headers: { authorization: `Bearer ${token}` } })
              .then((r) => (r.ok ? r.json() : r.status)).catch((e) => String(e));
            return { status: res.status, count: body.count, ms: Math.round(performance.now() - t), reach };
          } catch (e) { return { error: String(e), ms: Math.round(performance.now() - t) }; }
        }, androidId).catch((e) => ({ evalError: String(e).slice(0, 80) }));
        const hubCount = await hubMailbox(`http://127.0.0.1:${HUB_GUN_PORT}`, androidId).then((all) => all.length, (e) => String(e).slice(0, 60));
        console.log(`[lifecycle][probe] +${Math.round((Date.now() - start) / 1000)}s phone=${JSON.stringify(r)} hub=${hubCount}`);
        await new Promise((resolve) => setTimeout(resolve, 5_000));
      }
    })();
    try {
      await waitForMessageVisible(android.window, offlineMessage, 60_000);
    } finally {
      probing = false;
      await probe;
    }
  });

  test('background/foreground: a message sent while the app is backgrounded is already there on return', async () => {
    test.setTimeout(180_000);
    await resetAndroidAppData(ANDROID_SERIAL);
    const lanHubUrl = `http://${resolveLanIp()}:${HUB_GUN_PORT}/gun`;

    android = await launchAndroidUserViaAdb({ deviceSerial: ANDROID_SERIAL, hubGunUrl: lanHubUrl, disableLanDiscovery: true });
    const androidId = await bootstrapNativeWindow(android.window, 'Background Android', {
      waitForSupportGreeting: false,
      readinessTimeoutMs: 110_000,
    });

    browser = await chromium.launch({ headless: true });
    const chromiumUser = await bootstrapBrowserUserOnOrigin(browser, `http://127.0.0.1:${WEB_PORT}`, 'Background Chrome', 'Background Chrome', { waitForSupportGreeting: false });
    browserClose = chromiumUser.close;
    await enterNearbyTogether(android.window, androidId, chromiumUser.page, chromiumUser.userId);

    const talkId = `resilience-bg-${Date.now()}`;
    const conversationId = await establishRealMatchAndOpenConversation(
      android.window, androidId, 'Background Android',
      chromiumUser.page, chromiumUser.userId, 'Background Chrome',
      talkId,
    );

    console.log(`[lifecycle] sending HOME on ${ANDROID_SERIAL}`);
    await sendHomeKey(ANDROID_SERIAL);
    await android.window.waitForTimeout(2_000);

    const backgroundMessage = `background-${Date.now()}`;
    await sendMessage(chromiumUser.page, conversationId, chromiumUser.userId, backgroundMessage);
    // Give the still-running NodeForegroundService a moment to actually receive/persist it
    // while the phone is genuinely backgrounded, before bringing the UI back.
    await new Promise((resolve) => setTimeout(resolve, 3_000));

    console.log(`[lifecycle] bringing ${ANDROID_SERIAL} back to the foreground`);
    await bringAndroidAppToForeground(ANDROID_SERIAL);

    await expect
      .poll(() => android!.window.evaluate(() => Boolean((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id)), { timeout: 30_000 })
      .toBe(true);
    const idAfterForeground = await android.window.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
    expect(idAfterForeground).toBe(androidId);

    await waitForMessageVisible(android.window, backgroundMessage, 30_000);
  });

  test('identity persists across a force-stop and relaunch (harder reset than backgrounding)', async () => {
    test.setTimeout(180_000);
    await resetAndroidAppData(ANDROID_SERIAL);
    const lanHubUrl = `http://${resolveLanIp()}:${HUB_GUN_PORT}/gun`;

    android = await launchAndroidUserViaAdb({ deviceSerial: ANDROID_SERIAL, hubGunUrl: lanHubUrl, disableLanDiscovery: true });
    const stageName = 'Restart Android';
    const idBefore = await bootstrapNativeWindow(android.window, stageName, {
      waitForSupportGreeting: false,
      readinessTimeoutMs: 110_000,
    });
    expect(idBefore).toBeTruthy();

    console.log(`[lifecycle] force-stopping and relaunching ${ANDROID_SERIAL} (identity preserved, app data not reset)`);
    android = await launchAndroidUserViaAdb({ deviceSerial: ANDROID_SERIAL, hubGunUrl: lanHubUrl, disableLanDiscovery: true });

    await expect
      .poll(() => android!.window.evaluate(() => Boolean((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id)), { timeout: 60_000 })
      .toBe(true);
    const idAfter = await android.window.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
    const stageNameAfter = await android.window.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.stageName || ''));

    expect(idAfter).toBe(idBefore);
    expect(stageNameAfter).toBe(stageName);
  });
});
