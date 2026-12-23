/**
 * OPEN-40 physical proof for the current one-Nearby-room design.
 *
 * Four real Android phones start from fresh IinPublic sandboxes, receive the same confirmed
 * location through the production routing method, and must converge on one opaque Nearby room
 * (never legacy Global). Each phone broadcasts one tag Talk to the next phone in a ring. The
 * newest Android phone is then backgrounded with HOME while another Talk is sent to it, and the
 * Talk must be present after the app returns to the foreground.
 *
 * This test intentionally keeps the local hub reachable. Wi-Fi Direct is an automatic fallback
 * only when that hub is unreachable, so the collected status should normally be `standby` plus
 * LAN-peer evidence—not a manufactured Wi-Fi Direct group. A separate offline run is required
 * to claim Wi-Fi Direct itself was exercised.
 */
import { test, expect } from '@playwright/test';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import { promisify } from 'util';
import { bootstrapNativeWindow, enterNearbyAt } from './helpers/native-app';
import {
  ANDROID_MAIN_ACTIVITY,
  clearAndroidE2ETestProjections,
  closeAndroidUser,
  collectAndroidDiagnostics,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  readAndroidDeviceMetadata,
  resetAndroidAppData,
  sleepAndroidScreen,
  type AndroidUser,
} from './helpers/native-app-android';
import type { TestActor } from '../helpers/test-actor';
import {
  backgroundDeliveryJourney,
  everyoneListsEveryone,
  groupRoundTripJourney,
  othersOnEachList,
  ringTalkJourney,
  type NearbyParticipant,
} from '../journeys/nearby-ring-journey';
import { resolveAndroidMatrixDevices, type ConfiguredAndroidDevice } from './helpers/android-device-config';

const execFileAsync = promisify(execFile);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const ANDROID_DEVICES = resolveAndroidMatrixDevices(process.env.NATIVE_APP_ANDROID_SERIALS || '');
const RUN = process.env.E2E_REAL_ANDROID_FOUR_PHONE_NEARBY === '1';
const BACKGROUND_ONLY = process.env.E2E_FOUR_PHONE_BACKGROUND_ONLY === '1';
const OFFLINE_WIFI_DIRECT = process.env.E2E_NEARBY_OFFLINE_WIFI_DIRECT === '1';
/** Field regression mode: keep the installed identities and on-device graph across the run. */
const PRESERVE_APP_DATA = process.env.E2E_NEARBY_PRESERVE_APP_DATA === '1';
/** Diagnostic: hub path only, LAN NSD off (isolates LAN-peer effects on delivery). */
const LAN_OFF = process.env.E2E_NEARBY_LAN_OFF === '1';
const BLUETOOTH_OFF_SERIALS = new Set((process.env.E2E_NEARBY_BLUETOOTH_OFF_SERIALS || '').split(',').map((value) => value.trim()).filter(Boolean));
const OFFLINE_PHONE_COUNT = Number(process.env.E2E_NEARBY_OFFLINE_PHONE_COUNT || '3');
/**
 * OPEN-86 E5: one area size per phone, in launch order (`close-nearby`, `neighborhood`, `citywide`,
 * `regional`), e.g. `neighborhood,regional`. Different sizes put the phones in different blurred
 * cells; radio is only a route, so they must still find each other and exchange Talks.
 */
const AREA_SIZES = (process.env.E2E_NEARBY_AREA_SIZES || '').split(',').map((value) => value.trim()).filter(Boolean);
const AREA_METERS: Record<string, number> = { 'close-nearby': 400, neighborhood: 1_000, citywide: 10_000, regional: 50_000 };
const FIXED_LOCATION = {
  latitude: 32.7157,
  longitude: -117.1611,
  accuracy: 10,
  timestamp: '2026-10-10T12:00:00.000Z',
};

process.env.E2E_PORT_OFFSET = String(HUB_GUN_PORT - 8080);

type Peer = {
  device: ConfiguredAndroidDevice;
  user: AndroidUser;
  id: string;
  sdk: number;
  roomId: string;
};

type BatterySnapshot = {
  level: number | null;
  scale: number | null;
  status: number | null;
  plugged: number | null;
  percentage: number | null;
};

function resolveLanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  throw new Error('No LAN IPv4 address found; set NATIVE_APP_ANDROID_HOST.');
}

async function adb(serial: string, ...args: string[]): Promise<string> {
  const result = await execFileAsync('adb', ['-s', serial, 'shell', ...args], {
    timeout: 20_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return String(result.stdout);
}

async function wakeAndUnlock(serial: string): Promise<void> {
  await adb(serial, 'input', 'keyevent', 'KEYCODE_WAKEUP').catch(() => '');
  await adb(serial, 'wm', 'dismiss-keyguard').catch(() => '');
  await adb(serial, 'input', 'keyevent', 'KEYCODE_BACK').catch(() => '');
  await adb(serial, 'cmd', 'statusbar', 'collapse').catch(() => '');
}

/**
 * Android keeps a Wi-Fi Direct group after the app that formed it is killed or its data cleared, and
 * a cleared app has no permission left to see or remove it. A leftover group from an earlier offline
 * run splits the radio between the access point and the group channel, so drop it with a Wi-Fi
 * toggle before this run starts.
 */
async function dropLeftoverWifiDirectGroup(serial: string, always = false): Promise<void> {
  const p2p = await adb(serial, 'dumpsys', 'wifip2p').catch(() => '');
  if (!always && !/groupFormed: true/.test(p2p)) return;
  console.log(`[four-phone-nearby] ${serial}: ${always ? 'restarting Wi-Fi for a clean LAN' : 'dropping a leftover Wi-Fi Direct group'}`);
  try {
    await adb(serial, 'svc', 'wifi', 'disable');
  } catch (error) {
    // Honor FRD (EMUI, Android 7) kills `svc wifi` (exit 137) and keeps Wi-Fi on; a plain restart
    // is a nicety there, while a leftover group still has to go.
    if (!always || /groupFormed: true/.test(p2p)) throw error;
    console.log(`[four-phone-nearby] ${serial}: this phone refuses a Wi-Fi restart over adb; continuing`);
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  await adb(serial, 'svc', 'wifi', 'enable');
  await expect.poll(async () => /inet \d/.test(await adb(serial, 'ip', '-4', 'addr', 'show', 'wlan0').catch(() => '')), {
    timeout: 45_000,
    intervals: [1_000, 2_000],
    message: `${serial} should reconnect to Wi-Fi after dropping its Wi-Fi Direct group`,
  }).toBe(true);
}

async function grantOfflineNearbyPermissions(serial: string, sdk: number): Promise<void> {
  const permissions = sdk >= 33
    ? [
      'android.permission.NEARBY_WIFI_DEVICES',
      'android.permission.BLUETOOTH_SCAN',
      'android.permission.BLUETOOTH_ADVERTISE',
      'android.permission.BLUETOOTH_CONNECT',
    ]
    : ['android.permission.ACCESS_FINE_LOCATION'];
  for (const permission of permissions) {
    await execFileAsync('adb', ['-s', serial, 'shell', 'pm', 'grant', 'com.iinpublic.app', permission], {
      timeout: 5_000,
    });
  }
}

async function prepareOfflineBluetooth(serial: string, sdk: number): Promise<void> {
  const state = async (): Promise<string> => (await adb(serial, 'dumpsys', 'bluetooth_manager').catch(() => ''))
    .match(/^\s*state:\s*(\w+)\s*$/m)?.[1] ?? '';
  const toggleQuickSettings = async (): Promise<void> => {
    await adb(serial, 'cmd', 'statusbar', 'expand-settings');
    await adb(serial, 'uiautomator', 'dump', '/sdcard/iinpublic-bt-ui.xml');
    const xml = await adb(serial, 'cat', '/sdcard/iinpublic-bt-ui.xml');
    const tile = xml.match(/<node\b[^>]*content-desc="Bluetooth[.,][^"]*"[^>]*clickable="true"[^>]*>/)?.[0];
    const bounds = tile?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!bounds) throw new Error(`${serial}: Bluetooth quick-settings tile unavailable`);
    const [left, top, right, bottom] = bounds.slice(1).map(Number);
    // EMUI splits the tile into a toggle on the left and a settings link on the right.
    await adb(serial, 'input', 'tap', String(Math.round(left + (right - left) / 4)), String(Math.round((top + bottom) / 2)));
  };
  const setState = async (enabled: boolean): Promise<void> => {
    const expected = enabled ? 'ON' : 'OFF';
    const current = await state();
    if (current === expected) return;
    const action = enabled ? 'enable' : 'disable';
    if (enabled || !['BLE_ON', 'TURNING_OFF', 'BLE_TURNING_OFF'].includes(current)) {
      if (sdk >= 33) await adb(serial, 'cmd', 'bluetooth_manager', action).catch(toggleQuickSettings);
      // Android 10's svc bluetooth can return successfully without changing the adapter.
      else await toggleQuickSettings().catch(() => adb(serial, 'svc', 'bluetooth', action));
    }
    await expect.poll(state, { timeout: 20_000, message: `${serial} Bluetooth should be ${expected}` }).toBe(expected);
  };
  // An enabled adapter can still have a stale scanner: P30 and PH-1 advertised but saw no peers
  // after many days of continuous Bluetooth uptime, leaving C10 waiting for them to host.
  // Restart the reserved trio's radios before any peer starts advertising. Keep explicit
  // Bluetooth-off diagnostics off, exercising their normal Wi-Fi Direct fallback.
  const scanAlways = (await adb(serial, 'settings', 'get', 'global', 'ble_scan_always_enabled')).trim();
  try {
    // Location scanning can keep the radio in BLE_ON even when the Bluetooth switch is off.
    // Temporarily disable it so the scanner really stops, then restore the device's preference.
    await adb(serial, 'settings', 'put', 'global', 'ble_scan_always_enabled', '0');
    await setState(false);
    if (!BLUETOOTH_OFF_SERIALS.has(serial)) await setState(true);
  } finally {
    if (scanAlways === 'null') await adb(serial, 'settings', 'delete', 'global', 'ble_scan_always_enabled');
    else await adb(serial, 'settings', 'put', 'global', 'ble_scan_always_enabled', scanAlways);
    await adb(serial, 'cmd', 'statusbar', 'collapse').catch(() => '');
    await adb(serial, 'rm', '-f', '/sdcard/iinpublic-bt-ui.xml').catch(() => '');
  }
}

async function readBattery(serial: string): Promise<BatterySnapshot> {
  const dump = await adb(serial, 'dumpsys', 'battery').catch(() => '');
  const read = (key: string): number | null => {
    const value = dump.match(new RegExp(`^\\s*${key}:\\s*(\\d+)`, 'm'))?.[1];
    return value == null ? null : Number(value);
  };
  const level = read('level');
  const scale = read('scale');
  return {
    level,
    scale,
    status: read('status'),
    plugged: read('plugged'),
    percentage: level != null && scale ? Math.round(level / scale * 10_000) / 100 : null,
  };
}

/** Nearby v3: every phone at the same public point, each in its own list (no shared room). */
/** Choose this phone's area size the way Settings does, and wait until its card uses it. */
async function setAreaSize(peer: Omit<Peer, 'roomId'>, mode: string): Promise<void> {
  const meters = AREA_METERS[mode];
  if (!meters) throw new Error(`unknown area size ${mode}`);
  await peer.user.window.evaluate((nearbyPrivacyMode) => {
    const key = 'iinpublic_connectivity_settings_v1';
    // A freshly cleared app has saved nothing yet; settings without a valid preset load as the
    // defaults, so start from the default preset the way the Settings form does.
    const settings = { preset: 'automatic', ...JSON.parse(localStorage.getItem(key) || '{}'), nearbyPrivacyMode };
    localStorage.setItem(key, JSON.stringify(settings));
    (window as any).__iinpublic_app?.getApp?.()?.uiManager?.emit('connectivitySettingsChanged', settings);
  }, mode);
  await expect.poll(() => peer.user.window.evaluate(() =>
    (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service?.card?.()?.point?.precisionMeters ?? null), {
    timeout: 60_000,
    message: `${peer.device.name} should publish its ${mode} area`,
  }).toBe(meters);
}

async function routeToFixedNearby(peer: Omit<Peer, 'roomId'>): Promise<string> {
  const roomId = await enterNearbyAt(peer.user.window, FIXED_LOCATION);
  // The shared active scope may carry the scope id, but never the coordinate behind it.
  const publicScope = JSON.stringify(await peer.user.window.evaluate(
    () => (window as any).__iinpublic_app?.getApp?.()?.activeExchangeRoomController?.getScope?.() || {},
  ));
  expect(publicScope).not.toContain('latitude');
  expect(publicScope).not.toContain('longitude');
  return roomId;
}

/** The phone as a journey participant (tests/e2e/journeys/nearby-ring-journey.ts). */
function participant(peer: Peer): NearbyParticipant {
  const actor: TestActor = {
    id: peer.device.name,
    runtime: 'android-webview',
    page: peer.user.window,
    background: async () => {
      await adb(peer.device.serial, 'input', 'keyevent', 'KEYCODE_HOME');
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    },
    foreground: async () => { await adb(peer.device.serial, 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY); },
  };
  return { actor, userId: peer.id, stageName: peer.device.name };
}

test.describe('Native app: four Android phones in one current Nearby room (OPEN-40)', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_FOUR_PHONE_NEARBY=1 to run this destructive physical-device test.');

  const peers: Peer[] = [];
  const launchedUsers: AndroidUser[] = [];
  const runDevices: ConfiguredAndroidDevice[] = [];
  const batteryBefore: Record<string, BatterySnapshot> = {};
  const deliveryMs: number[] = [];
  // WebView console per phone, attached to every run: logcat is chatty-collapsed on Huawei/Honor.
  const consoleLines: Record<string, string[]> = {};

  test.afterAll(async () => {
    await Promise.all(launchedUsers.map(async (user) => {
      await clearAndroidE2ETestProjections(user).catch(() => {});
      await closeAndroidUser(user);
    }));
    if (OFFLINE_WIFI_DIRECT && process.env.E2E_NEARBY_RESTORE_LAN_ON_EXIT === '1') {
      // With only three selected phones there is no subsequent online gate to restore Wi-Fi.
      // Wake the devices before changing radios, just as the online test does.
      const restored = await Promise.allSettled(runDevices.map(async (device) => {
        await wakeAndUnlock(device.serial);
        try {
          await dropLeftoverWifiDirectGroup(device.serial, true);
        } finally {
          await sleepAndroidScreen(device.serial);
        }
      }));
      const failure = restored.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
  });

  test.afterEach(async ({ browserName: _browserName }, testInfo) => {
    const diagnostics: Record<string, unknown> = {};
    for (const peer of peers) {
      const batteryAfter = await readBattery(peer.device.serial);
      const nearby = await peer.user.window.evaluate(() => {
        const service = (window as any).__iinpublicNearbyOffline;
        const scope = (window as any).__iinpublic_app?.getApp?.()?.activeExchangeRoomController?.getScope?.();
        const app = (window as any).__iinpublic_app?.getApp?.();
        return service ? {
          gossip: app?.nearbyV3?.diagnostics?.(),
          mesh: app?.peerMeshService?.getDiagnostics?.(),
          neighbors: [...(app?.peerMeshService?.neighbors?.values?.() ?? [])].map((neighbor: any) => ({
            userId: neighbor.userId,
            connected: neighbor.connected,
            state: neighbor.session.getState?.(),
            handshake: neighbor.session.getHandshakeDiagnostics?.(),
          })),
          status: service.getStatus?.(),
          diagnostics: service.getDiagnostics?.(),
          // Which group this phone considers its own right now (the name is broadcast over the air anyway).
          expectedGroupName: service.currentCredentials?.()?.networkName ?? null,
          scopeRoomId: scope?.roomId ?? null,
          roomTokenPrefix: typeof scope?.roomToken === 'string' ? scope.roomToken.slice(0, 8) : null,
        } : null;
      }).catch(() => null);
      diagnostics[peer.device.name] = {
        serial: peer.device.serial,
        sdk: peer.sdk,
        roomId: peer.roomId,
        batteryBefore: batteryBefore[peer.device.serial],
        batteryAfter,
        nearby,
      };
    }
    const sorted = [...deliveryMs].sort((a, b) => a - b);
    const percentile = (ratio: number): number | null => sorted.length
      ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)]
      : null;
    const evidence = {
      fixedLocation: { accuracy: FIXED_LOCATION.accuracy },
      roomId: peers[0]?.roomId,
      phoneCount: peers.length,
      talkDeliveryMilliseconds: deliveryMs,
      p50Milliseconds: percentile(0.5),
      p95Milliseconds: percentile(0.95),
      phones: diagnostics,
      batteryNote: 'Short USB-connected smoke snapshot only; not a statistically meaningful drain rate.',
    };
    console.log(`[four-phone-nearby] evidence ${JSON.stringify(evidence)}`);
    await testInfo.attach('four-phone-nearby-evidence.json', {
      body: Buffer.from(JSON.stringify(evidence, null, 2)),
      contentType: 'application/json',
    });

    for (const peer of peers) {
      const consolePath = testInfo.outputPath(`${peer.device.name}-webview-console.txt`);
      fs.writeFileSync(consolePath, (consoleLines[peer.device.name] ?? []).join('\n'));
      await testInfo.attach(`${peer.device.name}-webview-console.txt`, { path: consolePath, contentType: 'text/plain' });
    }

    if (testInfo.status !== testInfo.expectedStatus) {
      for (const peer of peers) {
        const failure = await collectAndroidDiagnostics(peer.device.serial);
        await testInfo.attach(`${peer.device.name}-logcat.txt`, { body: Buffer.from(failure.logcat), contentType: 'text/plain' });
        await testInfo.attach(`${peer.device.name}-node-stdio.txt`, { body: Buffer.from(failure.nodeStdio), contentType: 'text/plain' });
      }
    }
  });

  test('four phones converge, exchange Talks in a ring, and recover delivery after backgrounding', async () => {
    test.setTimeout(900_000);
    const readiness = await Promise.all(ANDROID_DEVICES.map(async (device) => ({
      device,
      ready: await isAndroidDeviceReady(device.serial),
    })));
    const available = readiness.filter((entry) => entry.ready).map((entry) => entry.device);
    const expectedPhoneCount = OFFLINE_WIFI_DIRECT
      ? OFFLINE_PHONE_COUNT
      : Number(process.env.E2E_NEARBY_ONLINE_PHONE_COUNT || '4');
    test.skip(
      available.length !== expectedPhoneCount,
      `This scenario requires exactly ${expectedPhoneCount} connected phones; found ${available.length}.`,
    );
    runDevices.push(...available);
    const hubUrl = OFFLINE_WIFI_DIRECT
      ? 'http://127.0.0.1:1/gun'
      : `http://${resolveLanIp()}:${HUB_GUN_PORT}/gun`;

    const radioPreparation = await Promise.allSettled(available.map(async (device) => {
      await wakeAndUnlock(device.serial);
      // The online run follows the offline Wi-Fi Direct run in the sweep. PH-1 (Android 10), a group
      // client there and with no group left, still had a stuck mDNS service: its NSD (even in a newly
      // started app) found none of the three phones that found it, until Wi-Fi was restarted
      // (1.0.300 sweep, 2026-12-03). Restart Wi-Fi on every phone so each starts with a clean LAN.
      await dropLeftoverWifiDirectGroup(device.serial, !OFFLINE_WIFI_DIRECT);
      batteryBefore[device.serial] = await readBattery(device.serial);
    }));
    const radioFailure = radioPreparation.find((result) => result.status === 'rejected');
    if (radioFailure) throw radioFailure.reason;
    if (PRESERVE_APP_DATA) {
      console.log(`[four-phone-nearby] preserving ${available.length} installed identities and app sandboxes`);
    } else {
      console.log(`[four-phone-nearby] clearing only ${available.length} IinPublic app sandboxes`);
      await Promise.all(available.map((device) => resetAndroidAppData(device.serial)));
    }

    const deviceMetadata = await Promise.all(available.map((device) => readAndroidDeviceMetadata(device.serial)));
    if (OFFLINE_WIFI_DIRECT) {
      const prepared = await Promise.allSettled(available.map(async (device, index) => {
        const sdk = Number(deviceMetadata[index]!.sdk || 0);
        await grantOfflineNearbyPermissions(device.serial, sdk);
        await prepareOfflineBluetooth(device.serial, sdk);
      }));
      const failed = prepared.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    }

    const launchPeer = async (device: ConfiguredAndroidDevice, index: number): Promise<Peer> => {
      const metadata = deviceMetadata[index]!;
      console.log(`[four-phone-nearby] launching ${device.name} (${metadata.model}, Android ${metadata.release})`);
      const user = await launchAndroidUserViaAdb({
        hubGunUrl: hubUrl,
        deviceSerial: device.serial,
        disableLanDiscovery: OFFLINE_WIFI_DIRECT || LAN_OFF,
      });
      launchedUsers.push(user);
      const lines: string[] = consoleLines[device.name] = [];
      user.window.on('console', (message) => {
        if (lines.length < 20_000) lines.push(`${new Date().toISOString()} ${message.type()} ${message.text()}`);
      });
      if (process.env.E2E_MESH_TRACE === '1') await user.window.evaluate(() => {
        const install = () => {
          const mesh = (window as any).__iinpublic_app?.getApp?.()?.peerMeshService;
          if (!mesh) return false;
          const create = mesh.createSession.bind(mesh);
          const instrument = (session: any) => {
            if (session.traceInstalled) return session;
            session.traceInstalled = true;
            for (const method of ['sendHandshake', 'handleHandshake', 'sendMeshFrame', 'handleRemoteSignal', 'sendSignedHandshake', 'handleSignedChannelFrame', 'handleEncryptedChannelFrame', 'acceptRemoteHandshake']) {
              const original = session[method].bind(session);
              session[method] = async (...values: any[]) => {
                const start = Date.now();
                const detail = () => JSON.stringify({ generation: session.secureGeneration, state: session.getState(),
                  channel: session.dc?.readyState, type: values[0]?.type, offer: values[0]?.offerId,
                  session: session.secureSessionId, incomingSession: values[0]?.sessionId,
                  localHandshake: !!session.localHandshakePayload, remoteHandshake: !!session.remoteHandshakePayload,
                  confirmed: session.secureSessionConfirmed });
                if (method !== 'sendMeshFrame') console.log('[session-call]', session.getOtherUserId(), method, detail());
                try { return await original(...values); }
                catch (error) { console.log('[session-error]', session.getOtherUserId(), method, String(error)); throw error; }
                finally { if (method !== 'sendMeshFrame') console.log('[session-return]', session.getOtherUserId(), method, Date.now() - start, detail()); else if (Date.now() - start > 1000) console.log('[session-slow]', session.getOtherUserId(), method, Date.now() - start); }
              };
            }
            for (const method of ['resetSecureSession', 'failSecureHandshake', 'dispose', 'reconnect']) {
              const original = session[method].bind(session);
              session[method] = (...values: any[]) => {
                console.log('[session-lifecycle]', session.getOtherUserId(), method, values[0], new Error().stack?.split('\n').slice(1, 5).join(' '));
                return original(...values);
              };
            }
            return session;
          };
          mesh.createSession = (...args: any[]) => instrument(create(...args));
          for (const neighbor of mesh.neighbors.values()) instrument(neighbor.session);
          return true;
        };
        if (!install()) {
          const timer = setInterval(() => { if (install()) clearInterval(timer); }, 50);
          setTimeout(() => clearInterval(timer), 150_000);
        }
      });
      const id = await bootstrapNativeWindow(user.window, `Nearby ${index + 1}`, {
        waitForSupportGreeting: false,
        readinessTimeoutMs: 150_000,
        pinStableLocation: false,
      });
      const partial = { device, user, id, sdk: Number(metadata.sdk || 0) };
      const roomId = await routeToFixedNearby(partial);
      if (AREA_SIZES[index]) await setAreaSize(partial, AREA_SIZES[index]!);
      console.log(`[four-phone-nearby] ready ${device.name}: ${id} -> ${roomId}`);
      return { ...partial, roomId };
    };
    if (OFFLINE_WIFI_DIRECT) {
      // Preserve the proven sequential group-election startup for the offline radio path.
      for (const [index, device] of available.entries()) peers.push(await launchPeer(device, index));
    } else {
      const results = await Promise.allSettled(available.map(launchPeer));
      for (const result of results) if (result.status === 'fulfilled') peers.push(result.value);
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    }

    if (AREA_SIZES.length) {
      // Different area sizes publish different blurred cells (the precondition of this variant).
      const cells = await Promise.all(peers.map((peer) => peer.user.window.evaluate(() => {
        const point = (window as any).__iinpublic_app?.getApp?.()?.nearbyV3?.service?.card?.()?.point;
        return point ? `${point.latitude},${point.longitude},${point.precisionMeters}` : '';
      })));
      console.log(`[four-phone-nearby] published cells: ${cells.join(' | ')}`);
      expect(new Set(cells).size).toBe(peers.length);
    }

    const roomIds = new Set(peers.map((peer) => peer.roomId));
    expect(roomIds.size).toBe(1);
    const [roomId] = roomIds;
    expect(roomId).toBe('nearby-v3');

    if (OFFLINE_WIFI_DIRECT) {
      await expect.poll(async () => Promise.all(peers.map((peer) => peer.user.window.evaluate(() => {
        const service = (window as any).__iinpublicNearbyOffline;
        const diagnostics = service?.getDiagnostics?.();
        return diagnostics?.wifiDirectActive === true
          && (diagnostics?.group?.state === 'owner' || diagnostics?.group?.state === 'client');
      }))), {
        timeout: 180_000,
        intervals: [2_000, 3_000, 5_000],
        message: `all ${expectedPhoneCount} phones should form one offline Wi-Fi Direct group`,
      }).toEqual(peers.map(() => true));

      await expect.poll(() => othersOnEachList(peers.map(participant)), {
        timeout: 180_000,
        intervals: [2_000, 3_000, 5_000],
        message: `every offline phone should have the other ${expectedPhoneCount - 1} on its Nearby list`,
      }).toEqual(peers.map(() => peers.length - 1));
    } else {
      // 120 s. Release attempt 16 (2026-12-17): PH-1 dropped the C10 after two swaps failed and
      // gossip could not bring it back before its next reissue (3 min); a tombstoned person that
      // others still list is now asked directly (nearby-v3-service.ts probeSilent).
      await everyoneListsEveryone(peers.map(participant));
      // Online, the hub counts everyone else whatever their area size: all fit on one page here.
      if (AREA_SIZES.length) {
        await expect.poll(() => Promise.all(peers.map((peer) => peer.user.window.evaluate(() =>
          document.querySelector('[data-testid="nearby-headcount"]')?.textContent?.trim() ?? ''))), {
          timeout: 120_000,
          intervals: [2_000, 5_000],
          message: 'every phone should count the others whatever their area size',
        }).toEqual(peers.map(() => `${peers.length - 1} nearby · ${peers.length} online`));
      }

      // Talks can travel over the hub alone; this proves every phone also found every other over LAN NSD.
      // Only peers bound to a person on this hub count: a phone outside the test that runs IinPublic on
      // the same Wi-Fi is found too, but never bound (release attempt 2026-12-22: four, not three).
      if (!LAN_OFF) await expect.poll(async () => Promise.all(peers.map((peer) => peer.user.window.evaluate(() => {
        const diagnostics = (window as any).__iinpublicNearbyOffline?.getDiagnostics?.();
        const onLan = (diagnostics?.peers || []).filter((entry: { onLan?: boolean; identityBound?: boolean }) => entry.onLan && entry.identityBound).length;
        return diagnostics?.lanNsd === true ? onLan : -1;
      }))), {
        timeout: 120_000,
        intervals: [2_000, 3_000, 5_000],
        message: 'every phone should run LAN NSD and see the other three phones on the LAN',
      }).toEqual(peers.map(() => peers.length - 1));
    }

    const runId = `open40-nearby-${Date.now()}`;
    // One Talk per phone, each received by the next phone (journey shared with staged/stage4/07).
    if (!BACKGROUND_ONLY) deliveryMs.push(...await ringTalkJourney(peers.map(participant), runId));

    // Use the newest OS in the connected set for the most restrictive background-policy case.
    const receiver = [...peers].sort((a, b) => b.sdk - a.sdk)[0];
    const author = peers.find((peer) => peer !== receiver)!;
    console.log(`[four-phone-nearby] backgrounding ${receiver.device.name} (API ${receiver.sdk})`);
    deliveryMs.push(await backgroundDeliveryJourney(participant(author), participant(receiver), runId, roomId));
    console.log(`[four-phone-nearby] post-background delivery to ${receiver.device.name} verified`);

    // J-NEARBY-06/07: groups and online dots on the phones (shared with stage4/08 in browsers).
    if (!OFFLINE_WIFI_DIRECT) {
      const people = peers.map(participant);
      await groupRoundTripJourney(people[0]!, people.slice(1));
      console.log(`[four-phone-nearby] group round trip and online query on ${peers[0]!.device.name} verified`);
    }
  });
});
