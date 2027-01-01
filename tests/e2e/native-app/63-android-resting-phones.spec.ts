/**
 * Two phones at rest, off the cable (FEAT-12): what do the radios do, how often, and what does it cost? A measurement,
 * not a pass or fail. It clears the app's data on both phones, lets them find each other on a hub of its own, sends the
 * app to the back, turns the screens off, and then waits for somebody to pull the cables. Once both phones are back on
 * the cable it saves what they noted, before anything else runs on them.
 *
 *   E2E_REST_HOURS=14 NATIVE_APP_ANDROID_SERIALS=<one>,<other> npx playwright test \
 *     --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/63-android-resting-phones.spec.ts
 *
 * E2E_REST_STOP_APP_MIN=<n>: the phones stop the app themselves n minutes after the cable came out. What they use after
 * that they use without IinPublic: one evening instead of two nights (90 is enough, docs/testing/field-runs.md).
 *
 * E2E_REST_ON_CABLE_MIN=<n>: a trial of n minutes that only tells Android the cable is out. Android's limits for
 * a phone on battery do not all apply then, so its numbers count for the set-up only.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { test, expect } from '@playwright/test';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_PACKAGE, disposeAndroidTransport, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, sleepAndroidScreen,
  type AndroidUser,
} from './helpers/native-app-android';
import { restartBluetooth } from './helpers/bluetooth';
import { startHubRecorder } from './helpers/hub-recorder';
import { lanIp, phoneSerials } from './helpers/phone-pair';

/* eslint-disable @typescript-eslint/no-explicit-any */
const HOURS = Number(process.env.E2E_REST_HOURS || 0);
const TRIAL_MIN = Number(process.env.E2E_REST_ON_CABLE_MIN || 0);
const STOP_APP_MIN = Number(process.env.E2E_REST_STOP_APP_MIN || 0);
const STOPPED_AT = '/data/local/tmp/iinpublic-app-stopped';
/** Runs on the phone without the cable. `sleep` stands still while the phone sleeps, so it goes by the clock. */
const stopAppLater = `rm -f ${STOPPED_AT}; setsid nohup sh -c 'while dumpsys battery | grep -q "powered: true"; do sleep 5; done; `
  + `from=$(date +%s); while [ $(($(date +%s)-from)) -lt ${STOP_APP_MIN * 60} ]; do sleep 15; done; `
  + `am force-stop ${ANDROID_PACKAGE}; date +%s > ${STOPPED_AT}' </dev/null >/dev/null 2>&1 &`;
const HUB_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const run = promisify(execFile);
const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await run('adb', ['-s', serial, ...args], { timeout: 180_000, maxBuffer: 512 * 1024 * 1024 })).stdout).replace(/\r/g, '');
const tried = (serial: string, ...args: string[]): Promise<string> => adb(serial, ...args).catch((error) => `failed: ${String(error).slice(0, 300)}`);

/** The radios' own counters, and whom this phone lists. */
const counters = (page: AndroidUser['window']) => page.evaluate(async () => {
  const nearby = await (window as any).__iinpublicNearbyOffline?.getDiagnostics?.();
  return {
    stage: nearby?.stage, duty: nearby?.discoveryDuty, native: nearby?.nativeMeasurements,
    listed: ((window as any).__iinpublic_app.getApp().nearbyV3?.service.entries() ?? []).length,
  };
});

test('two phones at rest off the cable', async () => {
  test.skip(!HOURS && !TRIAL_MIN, 'A measurement: set E2E_REST_HOURS, or E2E_REST_ON_CABLE_MIN for a trial.');
  test.setTimeout((HOURS * 60 + TRIAL_MIN + 30) * 60_000);
  const serials = phoneSerials();
  expect(serials.length, 'NATIVE_APP_ANDROID_SERIALS needs two phones').toBe(2);
  for (const serial of serials) expect(await isAndroidDeviceReady(serial), `${serial} is not connected`).toBe(true);
  const folder = path.resolve('test-results', 'resting-phones', new Date().toLocaleString('sv').slice(0, 16).replace(/[: ]/g, '-'));
  fs.mkdirSync(folder, { recursive: true });
  const say = (line: string): void => {
    const text = `${new Date().toLocaleTimeString('en-GB')} ${line}`;
    console.log(`[rest] ${text}`);
    fs.appendFileSync(path.join(folder, 'run.log'), `${text}\n`);
  };
  const recorder = await startHubRecorder({ port: HUB_PORT + 20, hubPort: HUB_PORT, file: path.join(folder, 'hub.jsonl') });
  const hubGunUrl = `http://${lanIp()}:${HUB_PORT + 20}/gun`;
  const users = new Map<string, AndroidUser>();
  try {
    // A phone goes on counting the Bluetooth scan of an app that was killed until Bluetooth was off (BUG-23).
    await Promise.all(serials.map(async (serial) => {
      await adb(serial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE);
      const sdk = Number(await adb(serial, 'shell', 'getprop', 'ro.build.version.sdk'));
      await restartBluetooth(serial, sdk).then(() => say(`${serial.slice(0, 4)}: Bluetooth was off and is on`),
        (error) => say(`${serial.slice(0, 4)}: Bluetooth NOT restarted, old scans may still count: ${String(error).slice(0, 120)}`));
      await resetAndroidAppData(serial);
      await tried(serial, 'logcat', '-G', '64M'); await tried(serial, 'logcat', '-c');
    }));
    await Promise.all(serials.map(async (serial, index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serial });
      users.set(serial, user);
      await bootstrapNativeWindow(user.window, `Rest ${index + 1}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
    }));
    for (const serial of serials) {
      await expect.poll(async () => (await counters(users.get(serial)!.window)).listed, { timeout: 180_000, message: `${serial} does not list the other phone` }).toBeGreaterThan(0);
    }
    say('both phones list each other');
    const ips = Object.fromEntries(await Promise.all(serials.map(async (serial) =>
      [/inet (\d+\.\d+\.\d+\.\d+)/.exec(await tried(serial, 'shell', 'ip', '-4', 'addr', 'show', 'wlan0'))?.[1] ?? serial, serial])));
    const before = Object.fromEntries(await Promise.all(serials.map(async (serial) => [serial, await counters(users.get(serial)!.window)])));
    await Promise.all(serials.map(async (serial) => {
      // The page of a phone that Playwright holds counts as visible, also in the back.
      await disposeAndroidTransport(users.get(serial));
      await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
      await sleep(3_000);
      await sleepAndroidScreen(serial);
      if (TRIAL_MIN) await adb(serial, 'shell', 'dumpsys', 'battery', 'unplug');
      await adb(serial, 'shell', 'dumpsys', 'batterystats', '--reset');
    }));
    const pids = Object.fromEntries(await Promise.all(serials.map(async (serial) => [serial, (await tried(serial, 'shell', 'pidof', ANDROID_PACKAGE)).trim()])));
    const uids = Object.fromEntries(await Promise.all(serials.map(async (serial) =>
      [serial, /uid:(\d+)/.exec(await tried(serial, 'shell', 'pm', 'list', 'packages', '-U', ANDROID_PACKAGE))?.[1]])));
    if (STOP_APP_MIN) await Promise.all(serials.map((serial) => adb(serial, 'shell', stopAppLater)));
    const readyAt = Date.now();
    fs.writeFileSync(path.join(folder, 'start.json'), JSON.stringify({ readyAt, ips, pids, uids, before, trial: TRIAL_MIN || undefined }, null, 1));
    say('READY: the cables can go out');

    const away = new Map<string, { from?: number; to?: number }>(serials.map((serial) => [serial, {}]));
    if (TRIAL_MIN) {
      serials.forEach((serial) => away.set(serial, { from: Date.now() }));
      await sleep(TRIAL_MIN * 60_000);
      serials.forEach((serial) => { away.get(serial)!.to = Date.now(); });
    }
    // A cable that only shook is not the end of the rest: at least five minutes away, then half a minute back.
    const over = (): boolean => [...away.values()].every((each) => each.to && Date.now() - each.to > 30_000);
    const back = new Set<string>();
    const save = async (serial: string): Promise<void> => {
      back.add(serial);
      const into = path.join(folder, serial.slice(0, 4));
      fs.mkdirSync(into, { recursive: true });
      const keep = async (name: string, ...args: string[]) => fs.writeFileSync(path.join(into, name), await tried(serial, ...args));
      await Promise.all([
        keep('checkin.txt', 'shell', 'dumpsys', 'batterystats', '-c'), keep('history.txt', 'shell', 'dumpsys', 'batterystats', '--history'),
        keep('stats.txt', 'shell', 'dumpsys', 'batterystats', ANDROID_PACKAGE), keep('alarms.txt', 'shell', 'dumpsys', 'alarm'),
        keep('exits.txt', 'shell', 'dumpsys', 'activity', 'exit-info', ANDROID_PACKAGE), keep('battery.txt', 'shell', 'dumpsys', 'battery'),
        keep('logcat.txt', 'logcat', '-d', '-b', 'all', '-v', 'time'), keep('bucket.txt', 'shell', 'am', 'get-standby-bucket', ANDROID_PACKAGE),
        keep('node.txt', 'shell', `run-as ${ANDROID_PACKAGE} sh -c 'find . -name "node-stdio.log*" -exec cat {} +'`),
        keep('pid.txt', 'shell', 'pidof', ANDROID_PACKAGE), ...(STOP_APP_MIN ? [keep('stopped.txt', 'shell', 'cat', STOPPED_AT)] : []),
      ]);
      say(`${serial.slice(0, 4)}: saved; ${(fs.readFileSync(path.join(into, 'pid.txt'), 'utf8').trim() === pids[serial]) ? 'the app ran through' : 'the app was STOPPED or started anew'}`);
    };
    while (!over() && Date.now() - readyAt < HOURS * 3_600_000) {
      for (const serial of serials) {
        const here = await isAndroidDeviceReady(serial);
        const each = away.get(serial)!;
        if (!here && !each.from) { each.from = Date.now(); say(`${serial.slice(0, 4)}: the cable is out`); }
        if (!here && each.to) each.to = undefined;
        if (here && each.from && !each.to) {
          if (Date.now() - each.from < 5 * 60_000) { each.from = undefined; say(`${serial.slice(0, 4)}: back within five minutes, not counted`); await tried(serial, 'shell', 'dumpsys', 'batterystats', '--reset'); }
          else { each.to = Date.now(); say(`${serial.slice(0, 4)}: back on the cable`); await save(serial); }
        }
      }
      await sleep(5_000);
    }
    for (const serial of serials) {
      if (!back.has(serial) && await isAndroidDeviceReady(serial)) await save(serial);
      if (away.get(serial)!.from) away.get(serial)!.to ??= Date.now();
    }
    // Last, because it wakes the app: its counters.
    const after: Record<string, unknown> = {};
    for (const serial of serials.filter((each) => back.has(each) && !STOP_APP_MIN)) {
      try {
        const user = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serial, keepNode: true });
        users.set(serial, user);
        after[serial] = await counters(user.window);
        const tail = await user.window.evaluate(async () => (await (await fetch('/api/debug/log-tail', { cache: 'no-store' })).json()).lines as string[]).catch(() => []);
        fs.writeFileSync(path.join(folder, serial.slice(0, 4), 'node-tail.txt'), tail.join('\n'));
      } catch (error) { after[serial] = String(error).slice(0, 300); }
    }
    fs.writeFileSync(path.join(folder, 'end.json'), JSON.stringify({ endedAt: Date.now(), away: Object.fromEntries(away), after }, null, 1));
    say(`done: ${folder}`);
  } finally {
    for (const serial of serials) {
      if (TRIAL_MIN) await tried(serial, 'shell', 'dumpsys', 'battery', 'reset');
      await disposeAndroidTransport(users.get(serial));
      await tried(serial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE);
      if (STOP_APP_MIN) await tried(serial, 'shell', 'pkill', '-f', STOPPED_AT);
      await sleepAndroidScreen(serial);
    }
    recorder.close();
  }
});
