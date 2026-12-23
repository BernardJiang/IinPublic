/**
 * The node follows where the phone is with its app closed (owner, 2026-12-23: the app should be
 * aware of location changes, record them and act accordingly).
 *
 * Alice saves a quiet place set to "Hide me" (the daily track is on by default). Settings tells her that
 * quiet places work only while the app is open; she taps that line, reads why, and chooses "Allow all
 * the time" on Android's page. Then she closes her app. Bob's app
 * stays open; everything is checked on his phone. Alice's phone then "arrives" at the quiet place
 * (Android's own test location provider): she leaves Bob's Nearby list. It moves to another town: she
 * is back on his list, in the new town's square. Opening her app shows the way she went.
 * At the end Bob closes his app too: his node goes on following his phone too.
 *
 * Name a phone with Android 12 or newer first (test locations over adb), any phone second. Clears
 * both phones' app data. LOCATION_JOURNEY_TRACK=0 switches the daily track off: the cheap
 * listening, with an answer every two minutes instead of every ten seconds.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/54-android-closed-app-follows-location.spec.ts
 */
import { expect, test } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import { openSettingsSection, SETTINGS_SECTION } from '../helpers/settings-nav';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_PACKAGE, androidFocusedWindow, attachAndroidFailureDiagnostics, closeAndroidUser, isAndroidDeviceReady,
  launchAndroidUserViaAdb, resetAndroidAppData, sleepAndroidScreen, type AndroidUser,
} from './helpers/native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */
const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const TRACK = process.env.LOCATION_JOURNEY_TRACK !== '0';
const MOVE_TIMEOUT_MS = TRACK ? 60_000 : 200_000;
const PROVIDERS = ['gps', 'network', 'fused'];
const START = { latitude: 32.7157, longitude: -117.1611 }; // San Diego
const QUIET = { latitude: 32.7767, longitude: -117.0713 }; // 10 km away
const OTHER_TOWN = { latitude: 33.1192, longitude: -117.0864 }; // Escondido

type Point = { latitude: number; longitude: number };

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}
const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, 'shell', ...args], { timeout: 20_000 })).stdout).trim();
const providers = (serial: string, ...args: string[]) => adb(serial, 'cmd', 'location', 'providers', ...args);

test.describe('A closed app follows the phone', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');
  const users: AndroidUser[] = [];
  let mocked = '';
  let at: Point = START;
  let repeat: ReturnType<typeof setInterval> | undefined;

  /** The phone is here now, and says so every few seconds like a real one. */
  async function move(serial: string, to: Point): Promise<void> {
    at = to;
    for (const provider of PROVIDERS) {
      await providers(serial, 'set-test-provider-location', provider, '--location', `${at.latitude},${at.longitude}`, '--accuracy', '8');
    }
  }
  /** Tap a control of an Android system page by the end of its resource id. */
  async function tapById(serial: string, id: string): Promise<void> {
    let bounds: RegExpMatchArray | null = null;
    await expect.poll(async () => {
      const xml = String((await execFileAsync('adb', ['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], { timeout: 20_000 }).catch(() => ({ stdout: '' }))).stdout);
      bounds = xml.match(new RegExp(`resource-id="[^"]*${id}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`));
      return !!bounds;
    }, { timeout: 30_000, message: `Android did not show ${id}` }).toBe(true);
    const [x1, y1, x2, y2] = bounds!.slice(1).map(Number) as [number, number, number, number];
    await adb(serial, 'input', 'tap', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2)));
  }
  test.afterAll(async () => {
    clearInterval(repeat);
    if (mocked) {
      for (const provider of PROVIDERS) await providers(mocked, 'remove-test-provider', provider).catch(() => undefined);
      await adb(mocked, 'appops', 'set', '2000', 'android:mock_location', 'default').catch(() => undefined);
    }
    for (const user of users) await closeAndroidUser(user);
  });
  test.afterEach(async ({ browserName: _browserName }, testInfo) => { await attachAndroidFailureDiagnostics(users, testInfo); });

  test('hides at her quiet place and shows up in the next town, on the other phone', async ({ browserName: _browserName }, testInfo) => {
    test.setTimeout(900_000);
    const [alice, bob] = SERIALS as [string, string];
    for (const serial of [alice, bob]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    test.skip(Number(await adb(alice, 'getprop', 'ro.build.version.sdk')) < 31, `${alice}: test locations over adb need Android 12`);
    await Promise.all([resetAndroidAppData(alice, { grantLocation: false }), resetAndroidAppData(bob)]);
    for (const kind of ['COARSE', 'FINE']) await adb(alice, 'pm', 'grant', ANDROID_PACKAGE, `android.permission.ACCESS_${kind}_LOCATION`);
    mocked = alice;
    await adb(alice, 'appops', 'set', '2000', 'android:mock_location', 'allow');
    for (const provider of PROVIDERS) {
      await providers(alice, 'add-test-provider', provider);
      await providers(alice, 'set-test-provider-enabled', provider, 'true');
    }
    await move(alice, START);
    repeat = setInterval(() => { void move(alice, at).catch(() => undefined); }, 4_000);

    const open = async (serial: string, name: string, keepNode = false): Promise<AndroidUser> => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial, ...(keepNode ? { keepNode } : {}) });
      users.push(user);
      await bootstrapNativeWindow(user.window, name, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return user;
    };
    const [aliceUser, bobUser] = await Promise.all([open(alice, 'walking-alice'), open(bob, 'watching-bob')]);
    const aliceId = await aliceUser.window.evaluate(() => (window as any).__iinpublic_app.app.currentUser.id as string);
    /** Alice's public square on Bob's Nearby list, or null when she is not on it. */
    const seenByBob = (): Promise<Point | null> => bobUser.window.evaluate((id) => {
      const entries = (window as any).__iinpublic_app.app.nearbyV3?.service.entries() ?? [];
      const card = entries.map((entry: any) => entry.card).find((item: any) => item.userId === id);
      return card ? { latitude: card.point.latitude, longitude: card.point.longitude } : null;
    }, aliceId);
    const near = async (place: Point): Promise<boolean> => {
      const seen = await seenByBob();
      return !!seen && Math.abs(seen.latitude - place.latitude) < 0.1 && Math.abs(seen.longitude - place.longitude) < 0.1;
    };
    await expect.poll(() => near(START), { timeout: 120_000, message: 'Bob must first see Alice in San Diego' }).toBe(true);

    await aliceUser.window.evaluate(({ quiet, track }) => {
      const settings = { version: 1, places: [{ id: 'home', name: 'Home', ...quiet, radiusMeters: 500, action: 'hide' }], quietNow: false, quietNowAction: 'hide', schedule: { enabled: false, start: '22:00', end: '07:00', action: 'hide' } };
      (window as any).__iinpublic_collection_edit('settings', { set: { iinpublic_quiet_settings_v1: JSON.stringify(settings), ...(track ? {} : { iinpublic_whereabouts_tracking_v1: 'false' }) } });
      window.dispatchEvent(new CustomEvent('iinpublic-quiet-settings-changed'));
    }, { quiet: QUIET, track: TRACK });
    await aliceUser.window.click('.nav-btn[data-view="settings"]');
    await openSettingsSection(aliceUser.window, SETTINGS_SECTION.distanceHome);
    await aliceUser.window.locator('[data-testid="settings-quiet-background"]').click();
    await expect(aliceUser.window.locator('#background-location-overlay')).toContainText(/even when the app is closed or not in use|即使应用已关闭或未在使用/);
    await testInfo.attach('why-all-the-time.png', { body: (await execFileAsync('adb', ['-s', alice, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 32e6 })).stdout, contentType: 'image/png' });
    await aliceUser.window.locator('[data-testid="background-location-continue"]').click();
    await tapById(alice, 'allow_always_radio_button');
    await expect.poll(() => adb(alice, 'dumpsys', 'package', ANDROID_PACKAGE), { timeout: 10_000 }).toMatch(/ACCESS_BACKGROUND_LOCATION: granted=true/);
    await adb(alice, 'input', 'keyevent', 'KEYCODE_BACK');
    await expect(aliceUser.window.locator('[data-testid="settings-quiet-places"]')).toBeVisible();
    await aliceUser.window.waitForTimeout(6_000); // the node has the window's last settings (pushed every 5 s)
    await adb(alice, 'input', 'keyevent', 'KEYCODE_HOME');
    await expect.poll(async () => (await androidFocusedWindow(alice)).includes(ANDROID_PACKAGE), { timeout: 15_000 }).toBe(false);
    await sleepAndroidScreen(alice);
    await bobUser.window.waitForTimeout(5_000);
    expect(await near(START), 'closing the app changes nothing by itself').toBe(true);

    let since = Date.now();
    await move(alice, QUIET);
    await expect.poll(seenByBob, { timeout: MOVE_TIMEOUT_MS, message: 'Alice must leave Bob\'s list at her quiet place' }).toBeNull();
    const hiddenMs = Date.now() - since;

    since = Date.now();
    await move(alice, OTHER_TOWN);
    await expect.poll(() => near(OTHER_TOWN), { timeout: MOVE_TIMEOUT_MS + 60_000, message: 'Bob must see Alice in the other town' }).toBe(true);
    const backMs = Date.now() - since;
    expect(await seenByBob(), 'never her exact location').not.toEqual(OTHER_TOWN);
    expect(await androidFocusedWindow(alice), 'Alice\'s app must stay closed').not.toContain(ANDROID_PACKAGE);

    // Bob's phone, often an older Android, with its real location when it has one: Android 11 and older
    // list what each app is listening to. His own node goes on following after he leaves the app.
    const bobHasFix = await bobUser.window.evaluate(() => (window as any).__iinpublic_app.app.locationPlan() !== undefined);
    await adb(bob, 'input', 'keyevent', 'KEYCODE_HOME');
    if (bobHasFix && Number(await adb(bob, 'getprop', 'ro.build.version.sdk')) === 29) {
      await bobUser.window.waitForTimeout(5_000);
      await expect.poll(() => adb(bob, 'dumpsys', 'location'), { timeout: 30_000, message: 'Bob\'s closed app must go on following his location' })
        .toMatch(new RegExp(`${ANDROID_PACKAGE.replace(/\./g, '\\.')}: passive: .*Currently active`));
    }

    const again = await open(alice, 'walking-alice', true);
    const way = await again.window.evaluate(() => (window as any).__iinpublic_app.app.coreRequest({ name: 'deviceGraph.locationTrack', from: Date.now() - 3_600_000, to: Date.now() + 1 }));
    const passed = (place: Point) => way.points.some((point: Point) => Math.abs(point.latitude - place.latitude) < 0.001 && Math.abs(point.longitude - place.longitude) < 0.001);
    // The start was recorded with her window open, before the switch could be turned off.
    expect({ start: passed(START), quiet: passed(QUIET), town: passed(OTHER_TOWN) }, 'her own private track').toEqual({ start: true, quiet: TRACK, town: TRACK });
    console.log(`[follows-location] ${JSON.stringify({ track: TRACK, hiddenMs, backMs, points: way.points.length, bobHasFix })}`);
    await testInfo.attach('follows-location.json', { body: Buffer.from(JSON.stringify({ track: TRACK, hiddenMs, backMs }, null, 2)), contentType: 'application/json' });
  });
});
