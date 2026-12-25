/**
 * Real cellular path: one phone on MOBILE DATA (Wi-Fi off, SIM only) exchanges Talks and a DM
 * with a phone on Wi-Fi, both pointed at the PUBLIC hub. Nothing here is reachable over the LAN,
 * so every byte crosses carrier NAT: hub relay, mesh/mailbox fallback, and the WebRTC DataChannel
 * for the post-match DM.
 *
 * Runs against production (`NATIVE_APP_CELLULAR_HUB`, default https://www.iinpublic.com/gun), so
 * both phones join a private, run-unique room instead of Global to avoid showing test Talks to
 * real users.
 *
 *   E2E_REAL_ANDROID_CELLULAR=1 \
 *   NATIVE_APP_ANDROID_CELLULAR=<serial with SIM> NATIVE_APP_ANDROID_WIFI_PEER=<serial> \
 *   npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/29-android-cellular-talk-exchange.spec.ts
 */
import { test, expect } from '@playwright/test';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { writeFile } from 'fs/promises';
import { bootstrapNativeWindow, forceJoinRoom, nearbyListIds } from './helpers/native-app';
import {
  closeAndroidUser,
  collectAndroidDiagnostics,
  isLocalTestHub,
  launchAndroidUserViaAdb,
  resetAndroidAppData,
  type AndroidUser,
} from './helpers/native-app-android';
import { completeTalksInAppByAnswerIds, createTagTalkViaEditor, findIncomingTalkIdByTitle } from '../helpers/talk-demo-ui';
import { openConversationViaServer, waitForServerConversationBetween, getConversationIdBetween } from '../helpers/conversation-e2e';

const execFileAsync = promisify(execFile);

const RUN = process.env.E2E_REAL_ANDROID_CELLULAR === '1';
const HUB = process.env.NATIVE_APP_CELLULAR_HUB?.trim() || 'https://www.iinpublic.com/gun';
const CELLULAR_SERIAL = process.env.NATIVE_APP_ANDROID_CELLULAR?.trim() || '';
const WIFI_SERIAL = process.env.NATIVE_APP_ANDROID_WIFI_PEER?.trim() || '';
/** Diagnostic: keep Wi-Fi on the SIM phone too, to tell a cellular-path failure from a hub one. */
const BOTH_WIFI = process.env.E2E_CELLULAR_BOTH_WIFI === '1';
/** Put the peer on mobile data too (it needs a SIM): both phones behind carrier NAT. */
const PEER_CELLULAR = process.env.E2E_CELLULAR_PEER_TOO === '1';

/** Then the same link again: a locked screen, mobile data → Wi-Fi → mobile data, and a restart (OPEN-126). */
const REPEATS = process.env.E2E_CELLULAR_REPEATS === '1';

/** How often both phones go on to another room together at the end; more than once to measure. */
const ROOM_CHANGES = Number(process.env.E2E_CELLULAR_ROOM_CHANGES ?? '1');

/** Diagnostic: log where a DM spends its time on both phones (E2E_CELLULAR_DM_TRACE=1). */
const DM_TRACE = process.env.E2E_CELLULAR_DM_TRACE === '1';

/* eslint-disable @typescript-eslint/no-explicit-any */
async function installDmTrace({ cid, me, other }: { cid: string; me: string; other: string }): Promise<string> {
  const app = (window as any).__iinpublic_app.getApp();
  const transport = app.conversationService.transport;
  const session = await transport.sessionFor(cid, me, other);
  const t0 = performance.now();
  const log = (what: string): void => console.log(`[dmtrace] +${Math.round(performance.now() - t0)}ms ${what}`);
  const wrap = (obj: any, name: string, label = name): void => {
    const original = obj[name];
    if (typeof original !== 'function') { log(`no ${label}`); return; }
    obj[name] = async function (...args: unknown[]) {
      const start = performance.now();
      const kind = (args[0] as any)?.type ? ` ${(args[0] as any).type}` : '';
      try {
        return await original.apply(this, args);
      } finally {
        log(`${label}${kind} ${Math.round(performance.now() - start)}ms (ledgerReady=${session.ledgerReady})`);
      }
    };
  };
  wrap(session, 'ensureConnected');
  wrap(session, 'waitForLedgerReady');
  wrap(session, 'sendChannelFrame');
  wrap(session, 'handleLedgerState');
  wrap(session, 'ingestWireMessage');
  wrap(transport.gunStore, 'putMessageRecord');
  wrap(transport, 'getUserEpub');
  wrap(transport, 'getUserPub');
  const merge = transport.mergeLiveMessages.bind(transport);
  transport.mergeLiveMessages = (c: string, msgs: unknown[]) => { log(`mergeLiveMessages ${msgs.length}`); return merge(c, msgs); };
  const state = `state=${session._state} dc=${session.dc?.readyState} ledgerReady=${session.ledgerReady} local=${session.ledgerLocalSent} remote=${session.ledgerRemoteReceived} secure=${!!session.secureSessionKey}`;
  log(state);
  return state;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

type Peer = { name: string; serial: string; user: AndroidUser; id: string };

async function adb(serial: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, ...args], { timeout: 15_000 });
  return stdout;
}

async function setWifi(serial: string, enabled: boolean): Promise<void> {
  await adb(serial, 'shell', 'svc', 'wifi', enabled ? 'enable' : 'disable');
}

async function wakeAndUnlock(serial: string): Promise<void> {
  await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP').catch(() => '');
  await adb(serial, 'shell', 'wm', 'dismiss-keyguard').catch(() => '');
  await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK').catch(() => '');
}

/** True when the default network is cellular, i.e. Wi-Fi really is out of the path. */
async function onCellularOnly(serial: string): Promise<boolean> {
  const out = await adb(serial, 'shell', 'dumpsys', 'connectivity').catch(() => '');
  const active = out.split('\n').find((line) => /Active default network/i.test(line)) ?? '';
  const netId = active.match(/(\d+)/)?.[1];
  if (!netId) return false;
  // Android 16 prints `NetworkAgentInfo{network{N} …`; Android 10 `NetworkAgentInfo{ ni{…}  network{N} …`.
  const agent = out.split('\n').find((line) => line.includes('NetworkAgentInfo{') && line.includes(` network{${netId}}`)
    || line.includes(`NetworkAgentInfo{network{${netId}}`)) ?? '';
  return /CELLULAR/.test(agent) && !/WIFI/.test(agent);
}

/**
 * The WebView only talks to its on-device node (127.0.0.1:8088), so the page cannot probe the hub
 * itself; ping from the phone's shell instead. The Talk exchange below proves the app's own path.
 */
async function hubReachableFromPhone(serial: string): Promise<boolean> {
  const host = new URL(HUB).hostname;
  const out = await adb(serial, 'shell', 'ping', '-c', '2', '-W', '5', host).catch(() => '');
  return / 0% packet loss/.test(out) || /\b[12] received/.test(out);
}

async function waitForIncoming(peer: Peer, title: string): Promise<string> {
  let talkId = '';
  await expect.poll(async () => {
    try {
      talkId = await findIncomingTalkIdByTitle(peer.user.window, title);
      return true;
    } catch {
      return false;
    }
  }, { timeout: 120_000, intervals: [250], message: `${peer.name} should receive "${title}"` }).toBe(true);
  return talkId;
}

async function broadcastCellularTalk(peer: Peer, talkId: string): Promise<{ talksSent: number; receivers: number }> {
  return peer.user.window.evaluate(async (wanted) => {
    const app = (window as any).__iinpublic_app.getApp();
    return app.deliverPendingBroadcastTalksForE2e(1, { talkIds: [wanted] });
  }, talkId);
}

/**
 * Send one message and wait until the other phone has it: its node says so to the sender, or it is in
 * the open conversation. (With the screen off Android does not redraw the page, only the node answers.)
 * Says how it went, as the sender's page logs it: over the direct link, or through the mailbox.
 */
async function timedMessage(from: Peer, to: Peer, conversationId: string, text: string): Promise<void> {
  const notices: string[] = [];
  const listen = (message: { text(): string }): void => {
    const line = message.text();
    if (/^\[dm-notify\].*(delivered|queueing)|^Direct P2P WebRTC notify failed/.test(line)) notices.push(line);
  };
  from.user.window.on('console', listen);
  const startedAt = Date.now();
  await from.user.window.evaluate(async ({ cid, sid, body }) => {
    await (window as any).__iinpublic_app?.getApp?.()?.conversationService.sendMessage(cid, sid, body);
  }, { cid: conversationId, sid: from.id, body: text });
  const arrived = inConversation(to, text);
  await expect.poll(async () => notices.some((line) => line.includes('delivered over WebRTC')) || await arrived(), { timeout: 90_000, intervals: [250], message: `${to.name} should get "${text}"` }).toBe(true);
  console.log(`[cellular] ${text}: there after ${Date.now() - startedAt}ms (${notices.at(-1)?.replace(/^\[dm-notify\] \S+ /, '').slice(0, 90) ?? 'not confirmed yet'})`);
  from.user.window.off('console', listen);
}

/** Both go to another room, the second one 3 s after the first; then a Talk from the first to the second (BUG-2). */
async function changeRoomsTogether(first: Peer, second: Peer, roomId: string): Promise<void> {
  const mesh = (peer: Peer) => peer.user.window.evaluate(async () => {
    const d = await (window as any).__iinpublic_peer_test().meshDiagnostics();
    return { room: String(d.roomId ?? ''), ready: Number(d.manifestReadyNeighborCount) };
  }).catch(() => ({ room: '', ready: 0 }));
  await forceJoinRoom(first.user.window, roomId);
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  const followedAt = Date.now();
  await forceJoinRoom(second.user.window, roomId);
  const movedMs = Date.now() - followedAt;
  await expect.poll(async () => (await Promise.all([mesh(first), mesh(second)])).every((side) => side.ready === 1), {
    timeout: 60_000, intervals: [100], message: 'both phones should be linked in the next room',
  }).toBe(true);
  const linkedMs = Date.now() - followedAt;
  const title = `${roomId} hello`;
  const sentAt = Date.now();
  await first.user.window.evaluate((text) => {
    (window as any).__iinpublic_app.getApp().uiManager.emit('createTalk', {
      title: text, type: 'flow', language: 'en', isAdult: false, tags: [], selfAnswers: [], isPublic: true, sendToChatroom: true,
      questions: [{ id: 'q_1', text, answers: [
        { id: 'a_yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'a_no', text: 'No', isIgnore: true, isTerminal: true },
      ] }],
    });
  }, title);
  await waitForIncoming(second, title);
  console.log(`[cellular] room change: moved in ${movedMs}ms, linked ${linkedMs}ms after the second one set off, the Talk took ${Date.now() - sentAt}ms`);
}

/** The message is in this phone's open conversation. */
function inConversation(peer: Peer, text: string): () => Promise<boolean> {
  return async () => (await peer.user.window.locator('#conversation-messages .message-text').filter({ hasText: text }).count().catch(() => 0)) > 0;
}

test.describe('Native app: real cellular phone exchanges Talks and a DM through the public hub', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_CELLULAR=1 to run the physical cellular test.');
  test.skip(!CELLULAR_SERIAL || !WIFI_SERIAL, 'Set NATIVE_APP_ANDROID_CELLULAR and NATIVE_APP_ANDROID_WIFI_PEER.');

  const peers: Peer[] = [];
  const launchedUsers: AndroidUser[] = [];

  test.afterAll(async () => {
    await setWifi(CELLULAR_SERIAL, true).catch(() => {});
    if (PEER_CELLULAR) await setWifi(WIFI_SERIAL, true).catch(() => {});
    await Promise.all(launchedUsers.map((user) => closeAndroidUser(user)));
  });

  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const peer of peers) {
      const diagnostics = await collectAndroidDiagnostics(peer.serial);
      // Files, not in-memory attachments: the list reporter never writes those to disk.
      for (const [suffix, text] of [['logcat', diagnostics.logcat], ['node-stdio', diagnostics.nodeStdio]] as const) {
        const file = testInfo.outputPath(`${peer.name}-${suffix}.txt`);
        await writeFile(file, text);
        await testInfo.attach(`${peer.name}-${suffix}.txt`, { path: file, contentType: 'text/plain' });
      }
    }
  });

  test('cellular ↔ Wi-Fi: both directions of Talk delivery, match, and a DM', async () => {
    test.setTimeout(600_000);

    await Promise.all([CELLULAR_SERIAL, WIFI_SERIAL].map(wakeAndUnlock));
    const mobileSerials = [...(!BOTH_WIFI ? [CELLULAR_SERIAL] : []), ...(PEER_CELLULAR ? [WIFI_SERIAL] : [])];
    const networkSetup = await Promise.allSettled(mobileSerials.map(async (serial) => {
      await setWifi(serial, false);
      await expect.poll(() => onCellularOnly(serial), {
        timeout: 30_000,
        message: `${serial} should be on mobile data only`,
      }).toBe(true);
    }));
    const networkFailure = networkSetup.find((result) => result.status === 'rejected');
    if (networkFailure) throw networkFailure.reason;

    await Promise.all([resetAndroidAppData(CELLULAR_SERIAL), resetAndroidAppData(WIFI_SERIAL)]);
    const setup = await Promise.allSettled(([['cellular', CELLULAR_SERIAL], ['wifi', WIFI_SERIAL]] as const).map(async ([name, serial]) => {
      console.log(`[cellular] launching ${name}: ${serial}`);
      const user = await launchAndroidUserViaAdb({ hubGunUrl: HUB, deviceSerial: serial, disableLanDiscovery: true });
      launchedUsers.push(user);
      const id = await bootstrapNativeWindow(user.window, `cell-${name}`, {
        waitForSupportGreeting: false,
        readinessTimeoutMs: 150_000,
        pinStableLocation: false,
      });
      return { name, serial, user, id };
    }));
    for (const result of setup) if (result.status === 'fulfilled') peers.push(result.value);
    const setupFailure = setup.find((result) => result.status === 'rejected');
    if (setupFailure) throw setupFailure.reason;
    const [cell, wifi] = peers;
    // A carrier hiccup of a few seconds failed this once while the phone reached the hub minutes
    // later (release attempt 12, 2026-12-17): the precondition waits it out, up to 30 s.
    await Promise.all(mobileSerials.map((serial) => expect.poll(() => hubReachableFromPhone(serial), {
      timeout: 30_000, intervals: [2_000], message: `${serial} should reach ${HUB} on mobile data`,
    }).toBe(true)));
    if (!BOTH_WIFI) expect(await onCellularOnly(CELLULAR_SERIAL)).toBe(true);
    if (PEER_CELLULAR) expect(await onCellularOnly(WIFI_SERIAL)).toBe(true);

    // Real people are in Nearby on the public hub: these phones must not meet them (isLocalTestHub).
    if (!isLocalTestHub(HUB)) for (const peer of peers) expect(await nearbyListIds(peer.user.window), `${peer.name} should stay out of Nearby`).toEqual([]);

    const runId = `cellular-${Date.now()}`;
    await Promise.all(peers.map((peer) => forceJoinRoom(peer.user.window, runId)));
    // Joining a room completes before the public hub's roster necessarily converges across
    // carrier NAT. Wait for the actual broadcast audience on both phones instead of failing
    // the first send with receiverIds=0 during that propagation window.
    await Promise.all(peers.map((peer, index) => expect.poll(() => peer.user.window.evaluate(async ({ roomId, otherId }) => {
      const app = (window as any).__iinpublic_app?.getApp?.();
      const receivers = await app?.resolveBroadcastReceivers?.(roomId, app.uiManager.getCurrentChatroomMembers());
      return Array.isArray(receivers) && receivers.some((receiver: { userId: string }) => receiver.userId === otherId);
    }, { roomId: runId, otherId: peers[1 - index].id }), {
      timeout: 60_000,
      intervals: [1_000, 2_000, 3_000],
      message: `${peer.name} should discover the other phone in the private broadcast room`,
    }).toBe(true)));

    // Wi-Fi → cellular.
    const wifiTalk = await createTagTalkViaEditor(wifi.user.window, { title: `${runId}-from-wifi`, timeoutMs: 90_000 });
    const sentToCell = await broadcastCellularTalk(wifi, wifiTalk.talkId);
    console.log(`[cellular] wifi broadcast ${JSON.stringify(sentToCell)}`);
    const t0 = Date.now();
    expect(await waitForIncoming(cell, wifiTalk.talkData.title)).toBe(wifiTalk.talkId);
    console.log(`[cellular] cellular phone received wifi talk after ${Date.now() - t0}ms`);

    // Cellular → Wi-Fi.
    const cellTalk = await createTagTalkViaEditor(cell.user.window, { title: `${runId}-from-cell`, timeoutMs: 90_000 });
    const sentToWifi = await broadcastCellularTalk(cell, cellTalk.talkId);
    console.log(`[cellular] cellular broadcast ${JSON.stringify(sentToWifi)}`);
    const t1 = Date.now();
    expect(await waitForIncoming(wifi, cellTalk.talkData.title)).toBe(cellTalk.talkId);
    console.log(`[cellular] wifi phone received cellular talk after ${Date.now() - t1}ms`);

    // The cellular phone answers with a match; the response has to travel back over carrier NAT.
    await completeTalksInAppByAnswerIds(cell.user.window, [{
      talkId: wifiTalk.talkId, talkData: wifiTalk.talkData, answerIds: ['a_0_match'], outcome: 'match',
    }]);
    const t2 = Date.now();
    await Promise.all([
      waitForServerConversationBetween(cell.user.window, cell.id, wifi.id, 180_000),
      waitForServerConversationBetween(wifi.user.window, wifi.id, cell.id, 180_000),
    ]);
    console.log(`[cellular] match conversation on both phones after ${Date.now() - t2}ms`);

    // Post-match DM over the direct P2P transport (WebRTC across carrier NAT).
    const conversationId = await getConversationIdBetween(wifi.user.window, wifi.id, cell.id);
    await Promise.all([
      openConversationViaServer(cell.user.window, cell.id, 'cell-wifi', wifi.id),
      openConversationViaServer(wifi.user.window, wifi.id, 'cell-cellular', cell.id),
    ]);
    if (DM_TRACE) {
      for (const peer of [cell, wifi]) {
        peer.user.window.on('console', (m) => {
          const line = m.text();
          if (/\[dmtrace\]|P2P|WebRTC|mailbox|📤/i.test(line)) console.log(`[${peer.name} ${Date.now() % 100000}] ${line.slice(0, 300)}`);
        });
        await peer.user.window.evaluate(installDmTrace, { cid: conversationId, me: peer.id, other: peer === cell ? wifi.id : cell.id });
      }
    }
    for (const [from, to, text] of [[cell, wifi, `${runId} hello from mobile data`], [wifi, cell, `${runId} hello from wifi`]] as const) {
      await from.user.window.evaluate(async ({ cid, sid, body }) => {
        await (window as any).__iinpublic_app?.getApp?.()?.conversationService.sendMessage(cid, sid, body);
      }, { cid: conversationId, sid: from.id, body: text });
      const t = Date.now();
      await expect.poll(
        () => to.user.window.locator('#conversation-messages .message-text').filter({ hasText: text }).first().isVisible().catch(() => false),
        { timeout: 90_000, message: `${to.name} should see "${text}"` },
      ).toBe(true);
      console.log(`[cellular] DM ${from.name} → ${to.name} visible after ${Date.now() - t}ms`);
    }

    // They go on to another room together, as two people do who enter a Place.
    for (let i = 1; i <= ROOM_CHANGES; i += 1) await changeRoomsTogether(cell, wifi, `${runId}-next-${i}`);
    if (!REPEATS) return;

    // The other phone's screen is off and locked for a while: its node still takes the message.
    await adb(wifi.serial, 'shell', 'input', 'keyevent', 'KEYCODE_SLEEP');
    await new Promise((resolve) => setTimeout(resolve, 30_000));
    await timedMessage(cell, wifi, conversationId, 'to a locked phone');
    await adb(wifi.serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');
    await adb(wifi.serial, 'shell', 'wm', 'dismiss-keyguard');
    const shown = async (peer: Peer, text: string): Promise<void> => {
      await expect.poll(inConversation(peer, text), { timeout: 30_000, message: `${peer.name} should show "${text}"` }).toBe(true);
    };
    await shown(wifi, 'to a locked phone');

    // The SIM phone comes home and goes out again. Its old addresses are gone each time.
    for (const [network, on] of [['Wi-Fi', true], ['mobile data', false]] as const) {
      await setWifi(cell.serial, on);
      await expect.poll(() => onCellularOnly(cell.serial), { timeout: 60_000, message: `${cell.serial} should be on ${network}` }).toBe(!on);
      for (const [from, to] of [[cell, wifi], [wifi, cell]] as const) {
        const text = `${from.name} to ${to.name} just after the switch to ${network}`;
        await timedMessage(from, to, conversationId, text);
        await shown(to, text);
      }
    }

    // The SIM phone's app is stopped and started; the first message to it, then one back.
    const restartedAt = Date.now();
    cell.user = await launchAndroidUserViaAdb({ hubGunUrl: HUB, deviceSerial: cell.serial, disableLanDiscovery: true });
    launchedUsers.push(cell.user);
    expect(await bootstrapNativeWindow(cell.user.window, 'cell-cellular', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000, pinStableLocation: false })).toBe(cell.id);
    await openConversationViaServer(cell.user.window, cell.id, 'cell-wifi', wifi.id);
    console.log(`[cellular] restarted and in the conversation after ${Date.now() - restartedAt}ms`);
    await timedMessage(wifi, cell, conversationId, 'to the restarted phone');
    await shown(cell, 'to the restarted phone');
    await timedMessage(cell, wifi, conversationId, 'from the restarted phone');
    await shown(wifi, 'from the restarted phone');
  });
});
