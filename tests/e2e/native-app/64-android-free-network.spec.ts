/**
 * Two phones that can reach each other over Wi-Fi use Wi-Fi, also when Android sends the internet over
 * mobile data (FEAT-15; owner, 2026-12-31: "If two phones can connect through cellular and wifi, it should
 * automatically use wifi for talk exchange"). Here both are on one Wi-Fi network which, for the first phone, has
 * no internet: Android then sends everything over mobile data, also what is meant for the other phone beside it.
 *
 * The first phone needs a SIM and an Android that uses Google's check for internet (the Essential PH-1 does,
 * Huawei does not). Its answer is faked by a setting for the time of the test. The hub is reached over USB.
 * Clears the IinPublic data on both phones.
 *
 *   E2E_REAL_ANDROID_FREE_NETWORK=1 NATIVE_APP_ANDROID_CELLULAR=<serial with SIM> NATIVE_APP_ANDROID_WIFI_PEER=<serial> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/64-android-free-network.spec.ts
 */
import { expect, test } from '@playwright/test';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { bootstrapNativeWindow, enterNearbyAt } from './helpers/native-app';
import { ANDROID_PACKAGE, attachAndroidFailureDiagnostics, closeAndroidUser, collectAndroidDiagnostics, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */
const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_FREE_NETWORK === '1';
const SIM = String(process.env.NATIVE_APP_ANDROID_CELLULAR || '').trim();
const PEER = String(process.env.NATIVE_APP_ANDROID_WIFI_PEER || '').trim();
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
/** Per direction. */
const TALKS = 10;
const HERE = { latitude: 40.758, longitude: -73.9855, accuracy: 10, timestamp: '2026-12-31T12:00:00.000Z' };
/** Where Android asks whether a network has internet. Port 9 of the phone itself never answers. */
const CHECKS = ['captive_portal_https_url', 'captive_portal_http_url', 'captive_portal_fallback_url', 'captive_portal_other_fallback_urls'];
const NO_ANSWER = 'http://127.0.0.1:9/generate_204';

const adb = async (serial: string, ...args: string[]): Promise<string> => String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 40_000, maxBuffer: 64 * 1024 * 1024 })).stdout);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const onWifi = async (serial: string) => /inet \d/.test(await adb(serial, 'shell', 'ip', '-o', '-4', 'addr', 'show', 'wlan0').catch(() => ''));
/** The interface Android sends the internet over. */
const internetOver = async (serial: string) => (await adb(serial, 'shell', 'ip', 'route', 'get', '1.1.1.1').catch(() => '')).match(/dev (\S+)/)?.[1] ?? 'none';

/** Bytes the app has sent and received so far, by Android's own count: other apps wake up when the internet moves. */
async function bytes(serial: string): Promise<{ wifi: number; mobile: number }> {
  const uid = (await adb(serial, 'shell', 'dumpsys', 'package', ANDROID_PACKAGE)).match(/userId=(\d+)/)![1]!;
  await adb(serial, 'shell', 'dumpsys', 'netstats', '--poll');
  const out = { wifi: 0, mobile: 0 };
  let counts: keyof typeof out | null = null;
  // One block for the sums by app, one for tagged traffic, which is part of the first.
  const report = (await adb(serial, 'shell', 'dumpsys', 'netstats', 'detail')).split(/^UID stats:/m)[1]!.split(/^UID tag stats:/m)[0]!;
  for (const line of report.split('\n')) {
    if (line.includes('ident=')) counts = !line.includes(`uid=${uid} `) ? null : line.includes('type=WIFI') ? 'wifi' : 'mobile';
    const read = /\brb=(\d+).*\btb=(\d+)/.exec(line);
    if (read && counts) out[counts] += Number(read[1]) + Number(read[2]);
  }
  return out;
}

/** Android pauses a network it found without internet; a tap on it in Settings brings it back, as for a user. */
async function backOnWifi(serial: string, ssid: string): Promise<void> {
  for (const key of CHECKS) await adb(serial, 'shell', 'settings', 'delete', 'global', key);
  await adb(serial, 'shell', 'svc', 'wifi', 'disable');
  await sleep(3_000);
  await adb(serial, 'shell', 'svc', 'wifi', 'enable');
  const until = Date.now() + 20_000;
  while (Date.now() < until && !await onWifi(serial)) await sleep(1_000);
  if (!await onWifi(serial)) {
    await adb(serial, 'shell', 'am', 'start', '-a', 'android.settings.WIFI_SETTINGS');
    await sleep(4_000);
    await adb(serial, 'shell', 'uiautomator', 'dump', '/sdcard/iinpublic-wifi.xml');
    const screen = await adb(serial, 'shell', 'cat', '/sdcard/iinpublic-wifi.xml');
    await adb(serial, 'shell', 'rm', '/sdcard/iinpublic-wifi.xml');
    const row = screen.split('>').find((node) => node.includes(`text="${ssid}"`))?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (row) await adb(serial, 'shell', 'input', 'tap', String((Number(row[1]) + Number(row[3])) / 2), String((Number(row[2]) + Number(row[4])) / 2));
    await sleep(6_000);
    await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
  }
  await expect.poll(async () => await onWifi(serial) && await internetOver(serial), { timeout: 30_000, message: `${serial} should be back on its Wi-Fi network` }).toBe('wlan0');
}

process.env.E2E_PORT_OFFSET = String(HUB_GUN_PORT - 8080);

test.describe('Two real phones: the free network', () => {
  test.skip(!RUN || !SIM || !PEER, 'Set E2E_REAL_ANDROID_FREE_NETWORK=1, NATIVE_APP_ANDROID_CELLULAR (with a SIM) and NATIVE_APP_ANDROID_WIFI_PEER.');
  const users: AndroidUser[] = [];
  let ssid = '';

  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => { await attachAndroidFailureDiagnostics(users, testInfo); });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    for (const user of users) await closeAndroidUser(user);
    for (const serial of [SIM, PEER]) await adb(serial, 'reverse', '--remove', `tcp:${HUB_GUN_PORT}`).catch(() => '');
    if (ssid) await backOnWifi(SIM, ssid);
  });

  test('on a Wi-Fi network without internet, Talks go over it and not over mobile data', async () => {
    test.setTimeout(420_000);
    await expect.poll(() => internetOver(SIM), { timeout: 20_000, message: 'the first phone should start on Wi-Fi' }).toBe('wlan0');
    ssid = (await adb(SIM, 'shell', 'dumpsys', 'wifi')).match(/mWifiInfo SSID: "?([^",]+)"?,/)?.[1] ?? '';
    expect(ssid, 'the name of its Wi-Fi network, to bring it back').toBeTruthy();

    for (const key of CHECKS) await adb(SIM, 'shell', 'settings', 'put', 'global', key, NO_ANSWER);
    await adb(SIM, 'shell', 'svc', 'wifi', 'disable');
    await sleep(3_000);
    await adb(SIM, 'shell', 'svc', 'wifi', 'enable');
    await expect.poll(async () => await onWifi(SIM) && /^(rmnet|ccmni)/.test(await internetOver(SIM)), { timeout: 60_000, message: 'the first phone should be on Wi-Fi, with its internet over mobile data' }).toBe(true);

    for (const serial of [SIM, PEER]) {
      await resetAndroidAppData(serial);
      await adb(serial, 'reverse', `tcp:${HUB_GUN_PORT}`, `tcp:${HUB_GUN_PORT}`);
    }
    const people = [];
    for (const [index, serial] of [SIM, PEER].entries()) {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: `http://127.0.0.1:${HUB_GUN_PORT}/gun`, deviceSerial: serial });
      users.push(user);
      people.push({ page: user.window, id: await bootstrapNativeWindow(user.window, `Free ${index + 1}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000, pinStableLocation: false }) });
    }
    const [a, b] = people as [typeof people[number], typeof people[number]];
    const metAt = Date.now();
    await Promise.all(people.map(({ page }) => enterNearbyAt(page, HERE)));
    const linked = (from: typeof a, to: typeof a) => from.page.evaluate(async (id) => (await (window as any).__iinpublic_peer_test?.()?.session?.(id))?.confirmed === true, to.id).catch(() => false);
    await expect.poll(async () => (await Promise.all([linked(a, b), linked(b, a)])).every(Boolean), { timeout: 120_000, intervals: [500], message: 'the phones should be linked' }).toBe(true);
    const linkedMs = Date.now() - metAt;

    // The map behind the Nearby list comes from the internet, once: up to 0.9 MB in the first minute.
    let before = await bytes(SIM);
    await expect.poll(async () => {
      const last = before;
      before = await bytes(SIM);
      return before.mobile - last.mobile;
    }, { timeout: 90_000, intervals: [5_000], message: 'the map should be loaded' }).toBeLessThan(3_000);
    const send = (from: typeof a, to: typeof a, title: string) => from.page.evaluate(async ({ title, recipient }) => {
      const app = (window as any).__iinpublic_app.getApp();
      await app.offerTalkForE2e({
        id: String(await (window as any).__iinpublic_new_talk_id()), type: 'flow', title, language: 'en', authorName: 'Free', createdAt: new Date().toISOString(),
        questions: [{ id: 'q1', text: `${title}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: `No. ${'x'.repeat(2_000)}`, isIgnore: true, isTerminal: true }] }],
      }, [recipient]);
    }, { title, recipient: to.id });
    for (let i = 0; i < TALKS; i += 1) await Promise.all([send(a, b, `free-a-${i}-end`), send(b, a, `free-b-${i}-end`)]);
    for (const [who, from] of [[a, 'b'], [b, 'a']] as const) {
      await expect.poll(() => who.page.evaluate((mark) => new Set((document.querySelector('#talks-list')?.textContent ?? '').match(new RegExp(`free-${mark}-\\d+-end`, 'g')) ?? []).size, from), { timeout: 60_000, message: `every Talk of ${from} should arrive` }).toBe(TALKS);
    }
    const after = await bytes(SIM);
    const used = { wifi: after.wifi - before.wifi, mobile: after.mobile - before.mobile };
    const log = (await collectAndroidDiagnostics(SIM)).nodeStdio;
    const paths = [...log.matchAll(/path: my (\w+), their (\w+)/g)].map((match) => `${match[1]}/${match[2]}`);
    console.log(`[free-network] linked after ${linkedMs} ms; ${2 * TALKS} Talks: ${used.wifi} bytes over Wi-Fi, ${used.mobile} over mobile data; paths ${paths.join(', ')}; still on Wi-Fi ${await onWifi(SIM)}, internet over ${await internetOver(SIM)}`);
    expect(used.wifi, 'the Talks should go over the Wi-Fi both phones are on').toBeGreaterThan(2 * TALKS * 1_000);
    expect(used.mobile, 'and mobile data should hardly be used').toBeLessThan(used.wifi / 4);
  });
});
