/**
 * The node follows where the phone is with its app closed (owner, 2026-12-23: the app should be
 * aware of location changes, record them and act accordingly).
 *
 * This is off until someone switches it on (owner, 2026-12-26). Alice adds a quiet place in Settings, set to "Hide me".
 * The app then explains by itself what a closed app would use her location for (owner, 2026-12-27). "Not now" leaves it
 * off, also when she tries the switch. She taps the line under her places, taps "Agree", and chooses "Allow all the
 * time" on Android's page; the line is gone. Then she closes her app. Bob's app
 * stays open; everything is checked on his phone. Alice's phone then "arrives" at the quiet place
 * (Android's own test location provider): she leaves Bob's Nearby list. It moves to another town: she
 * is back on his list, in the new town's square. Opening her app shows the way she went.
 * At the end Bob, who switched nothing on, closes his app too: it asks his phone for no location any more.
 * Nor does it with the screen off and the app still in front (BUG-24).
 *
 * J-PLACE-13 (BUG-6): there Alice creates a Place and closes her app inside it; Bob does not have her on his Nearby
 * list. She walks away: with her app still closed she is back on his list, where she is now. Before, she
 * stayed in the Place until she opened the app. Only the five minutes of walking are shortened (to 15 s).
 *
 * Name a phone with Android 12 or newer first (test locations over adb), any phone second; with Android 10 there, Bob's
 * phone also tells whether his closed app asks for a location. The test of BUG-24 needs one phone, the last one named,
 * with Android 10. Clears the phones' app data. LOCATION_JOURNEY_TRACK=0 switches the daily track off.
 * The sweep runs the three tests as three jobs (`--grep`); run together, the third goes on where the first ended.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/54-android-closed-app-follows-location.spec.ts
 */
import { expect, test } from '@playwright/test';
import { execFile } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import { openSettingsSection, SETTINGS_SECTION } from '../helpers/settings-nav';
import { waitForAppReady } from '../helpers/timing';
import { createPlace, currentRoomId } from '../phone-path/phone-path-helpers';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_PACKAGE, androidFocusedWindow, attachAndroidFailureDiagnostics, closeAndroidUser, closeAndroidWindow, isAndroidDeviceReady,
  launchAndroidUserViaAdb, resetAndroidAppData, sleepAndroidScreen, type AndroidUser,
} from './helpers/native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */
const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const TRACK = process.env.LOCATION_JOURNEY_TRACK !== '0';
const MOVE_TIMEOUT_MS = 200_000; // the closed app hears what other apps ask for, once a minute at most
/** Hiding is told to the hub within about a minute, as every move is; a card stays a minute without the hub's word. */
const HIDE_TIMEOUT_MS = 260_000;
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
  test.describe.configure({ mode: 'serial' });
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(!SERIALS.length, 'NATIVE_APP_ANDROID_SERIALS needs two phones, or one for BUG-24.');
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
  /** Two new installs, and Alice's phone says it is at `from`. */
  async function startWalk(alice: string, bob: string | undefined, from: Point): Promise<void> {
    if (!bob) throw new Error('NATIVE_APP_ANDROID_SERIALS needs two phones.');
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
    await move(alice, from);
    repeat = setInterval(() => { void move(alice, at).catch(() => undefined); }, 4_000);
  }
  const open = async (serial: string, name: string, keepNode = false): Promise<AndroidUser> => {
    const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://${lanIp()}:${HUB_GUN_PORT}/gun`, deviceSerial: serial, ...(keepNode ? { keepNode } : {}) });
    users.push(user);
    await bootstrapNativeWindow(user.window, name, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
    return user;
  };
  /** The question to the hub that the app sends every 5 minutes, now. */
  const askWhoIsThere = (user: AndroidUser): Promise<void> => user.window.evaluate(() => (window as any).__iinpublic_peer_test().aliveCheckNow());
  /** Alice's public square on Bob's Nearby list, or null when she is not on it. */
  const listOf = (bobUser: AndroidUser, aliceId: string) => {
    const seenByBob = (): Promise<Point | null> => bobUser.window.evaluate((id) => {
      const entries = (window as any).__iinpublic_app.app.nearbyV3?.service.entries() ?? [];
      const card = entries.map((entry: any) => entry.card).find((item: any) => item.userId === id);
      return card ? { latitude: card.point.latitude, longitude: card.point.longitude } : null;
    }, aliceId);
    const near = async (place: Point): Promise<boolean> => {
      const seen = await seenByBob();
      return !!seen && Math.abs(seen.latitude - place.latitude) < 0.1 && Math.abs(seen.longitude - place.longitude) < 0.1;
    };
    return { seenByBob, near };
  };

  test.afterAll(async () => {
    clearInterval(repeat);
    if (mocked) {
      for (const provider of PROVIDERS) await providers(mocked, 'remove-test-provider', provider).catch(() => undefined);
      await adb(mocked, 'appops', 'set', '2000', 'android:mock_location', 'default').catch(() => undefined);
    }
    for (const user of users) await closeAndroidUser(user);
    // Her map would go on showing the places she never was as "where I was today".
    if (mocked) await resetAndroidAppData(mocked, { grantLocation: false });
  });
  test.afterEach(async ({ browserName: _browserName }, testInfo) => { await attachAndroidFailureDiagnostics(users, testInfo); });

  test('hides at her quiet place and shows up in the next town, on the other phone', async ({ browserName: _browserName }, testInfo) => {
    test.setTimeout(1_200_000);
    const [alice, bob] = SERIALS as [string, string];
    await startWalk(alice, bob, START);
    const [aliceUser, bobUser] = await Promise.all([open(alice, 'walking-alice'), open(bob, 'watching-bob')]);
    const aliceId = await aliceUser.window.evaluate(() => (window as any).__iinpublic_app.app.currentUser.id as string);
    const { seenByBob, near } = listOf(bobUser, aliceId);
    await expect.poll(() => near(START), { timeout: 120_000, message: 'Bob must first see Alice in San Diego' }).toBe(true);

    if (!TRACK) await aliceUser.window.evaluate(() => (window as any).__iinpublic_collection_edit('settings', { set: { iinpublic_whereabouts_tracking_v1: 'false' } }));
    const page = aliceUser.window;
    const why = page.locator('#background-location-overlay');
    const closedSwitch = page.locator('[data-testid="settings-closed-location"]');
    const onlyWhileOpen = page.locator('[data-testid="settings-quiet-background"]');
    await page.locator('.nav-btn[data-view="settings"]').click();
    expect(await closedSwitch.isChecked(), 'off until she switches it on').toBe(false);
    await openSettingsSection(page, SETTINGS_SECTION.quiet);
    await page.locator('[data-testid="settings-quiet-action"]').selectOption('hide');
    await page.locator('[data-testid="settings-quiet-add"]').click();
    await page.locator('[data-testid="encounter-location-lat"]').fill(String(QUIET.latitude));
    await page.locator('[data-testid="encounter-location-lng"]').fill(String(QUIET.longitude));
    await page.locator('[data-testid="encounter-location-confirm"]').click();
    await expect(why, 'saving a quiet place brings the explanation up').toBeVisible();
    await page.locator('[data-testid="background-location-later"]').click();
    await expect(page.locator('[data-testid="settings-quiet-place"]'), 'the place is saved all the same').toHaveCount(1);
    await closedSwitch.evaluate((box) => (box as HTMLInputElement).click()); // in the section "Location"
    await expect(why).toBeVisible();
    await page.locator('[data-testid="background-location-later"]').click();
    expect(await closedSwitch.isChecked(), '"Not now" leaves it off').toBe(false);
    expect(await adb(alice, 'dumpsys', 'package', ANDROID_PACKAGE), 'and Android was not asked').not.toMatch(/ACCESS_BACKGROUND_LOCATION: granted=true/);
    await onlyWhileOpen.click();
    await expect(aliceUser.window.locator('#background-location-overlay')).toContainText(/even when the app is closed or not in use|即使应用已关闭或未在使用/);
    await testInfo.attach('why-all-the-time.png', { body: (await execFileAsync('adb', ['-s', alice, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 32e6 })).stdout, contentType: 'image/png' });
    await page.locator('[data-testid="background-location-agree"]').click();
    await tapById(alice, 'allow_always_radio_button');
    await expect.poll(() => adb(alice, 'dumpsys', 'package', ANDROID_PACKAGE), { timeout: 10_000 }).toMatch(/ACCESS_BACKGROUND_LOCATION: granted=true/);
    await adb(alice, 'input', 'keyevent', 'KEYCODE_BACK');
    await expect(page.locator('[data-testid="settings-quiet-places"]')).toBeVisible();
    await expect(onlyWhileOpen, 'Settings sees Android\'s yes').toHaveCount(0);
    expect(await closedSwitch.isChecked()).toBe(true);
    await aliceUser.window.waitForTimeout(6_000); // the node has the window's last settings (pushed every 5 s)
    await adb(alice, 'input', 'keyevent', 'KEYCODE_HOME');
    await expect.poll(async () => (await androidFocusedWindow(alice)).includes(ANDROID_PACKAGE), { timeout: 15_000 }).toBe(false);
    // The C10's system stops every closed app a minute after its screen goes dark, the M10's some minutes after.
    if (!/^[CM]10$/i.test(await adb(alice, 'getprop', 'ro.product.model'))) await sleepAndroidScreen(alice);
    await bobUser.window.waitForTimeout(5_000);
    expect(await near(START), 'closing the app changes nothing by itself').toBe(true);

    let since = Date.now();
    await move(alice, QUIET);
    // Bob's phone asks the hub every 5 minutes who is still there (nearby design §3.5; the times are in
    // nearby-v3-service.test.ts). Here it asks every few seconds: waiting for its turn took 4.7 minutes.
    await expect.poll(async () => { await askWhoIsThere(bobUser); return seenByBob(); },
      { timeout: HIDE_TIMEOUT_MS, intervals: [3_000], message: 'Alice must leave Bob\'s list at her quiet place' }).toBeNull();
    const hiddenMs = Date.now() - since;

    since = Date.now();
    await move(alice, OTHER_TOWN);
    await expect.poll(() => near(OTHER_TOWN), { timeout: MOVE_TIMEOUT_MS + 60_000, message: 'Bob must see Alice in the other town' }).toBe(true);
    const backMs = Date.now() - since;
    expect(await seenByBob(), 'never her exact location').not.toEqual(OTHER_TOWN);
    expect(await androidFocusedWindow(alice), 'Alice\'s app must stay closed').not.toContain(ANDROID_PACKAGE);

    // Bob switched nothing on. Android 11 and older list what each app is listening to: his closed app to nothing, not
    // even to GPS for "one fresh fix", which before Android 11 never ended by itself (BUG-22). Swiped away: a page under
    // test counts as visible.
    if (Number(await adb(bob, 'getprop', 'ro.build.version.sdk')) <= 29) {
      await closeAndroidWindow(bob);
      await expect.poll(() => adb(bob, 'dumpsys', 'location'), { timeout: 90_000, intervals: [1_000], message: 'Bob\'s closed app must not ask for his location' })
        .not.toMatch(new RegExp(`UpdateRecord\\[\\w+ ${ANDROID_PACKAGE.replace(/\./g, '\\.')}`));
    }

    const again = await open(alice, 'walking-alice', true);
    const way = await again.window.evaluate(() => (window as any).__iinpublic_app.app.coreRequest({ name: 'deviceGraph.locationTrack', from: Date.now() - 3_600_000, to: Date.now() + 1 }));
    const passed = (place: Point) => way.points.some((point: Point) => Math.abs(point.latitude - place.latitude) < 0.001 && Math.abs(point.longitude - place.longitude) < 0.001);
    // The start was recorded with her window open, before the switch could be turned off.
    expect({ start: passed(START), quiet: passed(QUIET), town: passed(OTHER_TOWN) }, 'her own private track').toEqual({ start: true, quiet: TRACK, town: TRACK });
    console.log(`[follows-location] ${JSON.stringify({ track: TRACK, hiddenMs, backMs, points: way.points.length })}`);
    await testInfo.attach('follows-location.json', { body: Buffer.from(JSON.stringify({ track: TRACK, hiddenMs, backMs }, null, 2)), contentType: 'application/json' });
  });

  test('asks for no location while the screen is off with the app still in front (BUG-24)', async ({ browserName: _browserName }) => {
    test.setTimeout(420_000);
    const bob = SERIALS.at(-1)!;
    test.skip(!(await isAndroidDeviceReady(bob)), `${bob} unavailable`);
    test.skip(Number(await adb(bob, 'getprop', 'ro.build.version.sdk')) > 29, `${bob}: only Android 10 and older list what an app is listening to`);
    await resetAndroidAppData(bob);
    await open(bob, 'pocket-bob');
    const asks = async (): Promise<boolean> =>
      new RegExp(`UpdateRecord\\[\\w+ ${ANDROID_PACKAGE.replace(/\./g, '\\.')}`).test(await adb(bob, 'dumpsys', 'location'));
    // Open and lit, the app follows his position: this proves that the look below can see it.
    await expect.poll(asks, { timeout: 90_000, intervals: [500], message: 'the open app must look for his position' }).toBe(true);
    await sleepAndroidScreen(bob);
    // A question already asked ends after 30 s: from then on there must be none.
    await expect.poll(async () => {
      for (let look = 0; look < 6; look += 1) {
        if (await asks()) return true;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return false;
    }, { timeout: 40_000, intervals: [500], message: 'the last question did not end' }).toBe(false);
    let looks = 0;
    const until = Date.now() + 75_000; // the page's timer comes every 30 s, at most once a minute with the screen off
    while (Date.now() < until) {
      if (await asks()) looks += 1;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    expect(looks, 'nobody sees the app: it must not look for his position').toBe(0);
  });

  test('J-PLACE-13: leaves the Place she walks away from, and is back in Nearby on the other phone', async ({ browserName: _browserName }, testInfo) => {
    test.setTimeout(600_000);
    const AWAY_MS = 15_000;
    const [alice, bob] = SERIALS as [string, string];
    const goesOn = mocked !== ''; // after the test above; on its own it starts here
    if (!goesOn) {
      await startWalk(alice, bob, OTHER_TOWN);
      await adb(alice, 'pm', 'grant', ANDROID_PACKAGE, 'android.permission.ACCESS_BACKGROUND_LOCATION');
    }
    const [aliceUser, bobUser] = await Promise.all([open(alice, 'walking-alice', goesOn), open(bob, 'watching-bob', goesOn)]);
    const { window } = aliceUser;
    const aliceId = await window.evaluate(() => (globalThis as any).__iinpublic_app.app.currentUser.id as string);
    const { seenByBob, near } = listOf(bobUser, aliceId);
    // A new person may not create a Place yet: lift that rule on her page (the test hub already has).
    await Promise.all([
      window.waitForEvent('load', { timeout: 60_000 }),
      window.evaluate(() => {
        const url = new URL(globalThis.location.href);
        url.searchParams.set('e2e_place_min_friends', '0');
        globalThis.location.replace(url.toString());
      }).catch(() => undefined),
    ]);
    await waitForAppReady(window, 150_000);
    await window.evaluate(() => (globalThis as any).__iinpublic_collection_edit('settings', { set: { iinpublic_closed_location_v1: 'true' } })); // as after the test above
    await expect.poll(() => near(OTHER_TOWN), { timeout: 120_000, message: 'Bob must first see Alice in Nearby' }).toBe(true);
    const placeId = await createPlace(window, `Walk away ${Date.now()}`);
    await expect.poll(seenByBob, { timeout: 90_000, message: 'in her Place Alice is not in Nearby' }).toBeNull();
    // The page tells the node about the Place she is really at; an older app has nothing to tell.
    await window.evaluate((awayMs) => {
      const watch = (globalThis as any).__iinpublic_app.app.placeLeaving?.watch;
      const walkAway = watch?.walkAway;
      if (watch) watch.walkAway = () => { const leaving = walkAway(); return leaving && { ...leaving, awayMs }; };
    }, AWAY_MS);
    await window.waitForTimeout(36_000); // the page's own look at where she is (every 30 s), then its push to the node (5 s)
    await adb(alice, 'input', 'keyevent', 'KEYCODE_HOME');
    await expect.poll(async () => (await androidFocusedWindow(alice)).includes(ANDROID_PACKAGE), { timeout: 15_000 }).toBe(false);
    // Her screen stays on: the C10's system stops every closed app a minute after it goes dark.
    await bobUser.window.waitForTimeout(AWAY_MS + 5_000);
    expect(await seenByBob(), 'closing the app inside the Place does not take her out').toBeNull();

    const since = Date.now();
    await move(alice, START);
    await expect.poll(() => near(START), { timeout: MOVE_TIMEOUT_MS + 60_000, message: 'Alice must be back in Nearby, where she is now' }).toBe(true);
    const leftMs = Date.now() - since;
    expect(leftMs, 'not before she was away for a while').toBeGreaterThan(AWAY_MS);
    expect(await androidFocusedWindow(alice), 'Alice\'s app must stay closed').not.toContain(ANDROID_PACKAGE);

    const again = await open(alice, 'walking-alice', true);
    await expect.poll(() => currentRoomId(again.window), { timeout: 60_000, message: `her app must open in Nearby, not in ${placeId}` }).toBe('nearby-v3');
    await expect.poll(() => near(START), { timeout: 60_000, message: 'and Bob must go on seeing her' }).toBe(true);
    console.log(`[leaves-place] ${JSON.stringify({ track: TRACK, awayMs: AWAY_MS, leftMs })}`);
    // Her jumps of 45 km in seconds are no journey: her map shows the places without lines between them.
    await again.window.locator('#chatroom-map-view-btn').evaluate((button) => (button as HTMLElement).click());
    if (TRACK) {
      await expect.poll(() => again.window.evaluate(() => Number(document.querySelector<HTMLElement>('[data-track-point-count]')?.dataset.trackPointCount ?? 0)),
        { timeout: 30_000, message: 'her day must be on the map' }).toBeGreaterThan(1);
    }
    await again.window.waitForTimeout(3_000); // the map draws
    await testInfo.attach('her-day-on-the-map.png', { body: (await execFileAsync('adb', ['-s', alice, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 32e6 })).stdout, contentType: 'image/png' });
    await testInfo.attach('leaves-place.json', { body: Buffer.from(JSON.stringify({ track: TRACK, leftMs }, null, 2)), contentType: 'application/json' });
  });
});
