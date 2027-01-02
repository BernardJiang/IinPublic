/**
 * J-AUTO-04 on two real phones (owner direction 2026-12-06, step 3): the phone's node answers a
 * Talk while the app is closed. The journey body is shared with phone-path/27
 * (tests/e2e/journeys/unattended-answer-journey.ts).
 *
 * Alice's app is closed with BACK on the main screen, which destroys the Activity (and its
 * WebView) on Android 11 and older while the node's foreground service keeps running. Name an
 * Android ≤ 11 phone first. The app is opened again without a force-stop, on the same node.
 * While closed, a question Alice's chatbot cannot answer must alert her once (D10): not while
 * notifications are off, but once they are on again; not a second time after the service crashes and
 * Android restarts it; and the alert goes when she opens the app.
 * Clears both phones' app data.
 *
 *   E2E_REAL_ANDROID_JOURNEYS=1 NATIVE_APP_ANDROID_SERIALS=<alice: Android ≤ 11>,<bob> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/48-android-unattended-answer.spec.ts
 */
import { expect, test } from '@playwright/test';
import { execFile, spawn } from 'child_process';
import * as os from 'os';
import { promisify } from 'util';
import { bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_PACKAGE,
  androidFocusedWindow,
  closeAndroidUser, closeAndroidWindow,
  attachAndroidFailureDiagnostics,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  resetAndroidAppData,
  wakeAndroidScreen,
  type AndroidUser,
} from './helpers/native-app-android';
import { answerWithClosedApp, prepareUnattendedAnswer } from '../journeys/unattended-answer-journey';
import { fetchUnattendedAttachment, prepareUnattendedAttachment } from './helpers/unattended-attachment';
import type { TestActor } from '../helpers/test-actor';

const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_JOURNEYS === '1';
const REUSE_ATTACHMENT = process.env.E2E_ANDROID_REUSE_UNATTENDED_ATTACHMENT === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 20_000, maxBuffer: 32 * 1024 * 1024 })).stdout);

/** WAITING_NOTIF_ID (MailboxWatcher.kt): "A question needs your answer" is in the shade. */
async function questionAlertShown(serial: string, id = 5): Promise<boolean> {
  const dump = await adb(serial, 'shell', 'dumpsys', 'notification', '--noredact');
  return new RegExp(`NotificationRecord\\([^\\n]*pkg=${ANDROID_PACKAGE.replace(/\./g, '\\.')}[^\\n]* id=${id} `).test(dump);
}

/**
 * Counts how often the watcher announced a question, from a running logcat: the phone's own log
 * buffer (256 KB on the P30) had dropped these lines by the end of the test.
 */
function watchQuestionAlerts(serial: string): { count(): number; polls(): number; running(): boolean; stop(): void } {
  const child = spawn('adb', ['-s', serial, 'logcat', '-T', '1', '-s', 'IinPublicMailbox:I'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let text = '';
  child.stdout.on('data', (chunk) => { text += String(chunk); });
  return {
    count: () => text.split('\n').filter((line) => /waiting: \d+ question/.test(line)).length,
    polls: () => text.split('\n').filter((line) => /poll: (\d+ envelope|mailbox unreachable)/.test(line)).length,
    running: () => child.exitCode === null && /IinPublicMailbox/.test(text),
    stop: () => { child.kill(); },
  };
}

/** The message of the watcher's own alarm; it starts the app's process when there is none, as the alarm does. */
async function nudgeWatcher(serial: string): Promise<void> {
  await adb(serial, 'shell', 'am', 'broadcast', '-a', `${ANDROID_PACKAGE}.MAILBOX_POLL`, '-n', `${ANDROID_PACKAGE}/.MailboxPollReceiver`).catch(() => undefined);
}

/**
 * The watcher looks once a minute, or every ten minutes while the quiet line to the hub is open (MailboxWatcher.nextPoll),
 * up to 45 s later when Android groups alarms.
 * Its own alarm's message makes it look now: debug builds take it from adb (src/debug/AndroidManifest.xml). A phone
 * that ignores it is waited for.
 */
async function letWatcherLook(serial: string, alerts: { polls(): number }, times: number): Promise<void> {
  const wanted = alerts.polls() + times;
  let nudgedAt = -1;
  await expect.poll(async () => {
    if (alerts.polls() < wanted && nudgedAt !== alerts.polls()) {
      nudgedAt = alerts.polls();
      await nudgeWatcher(serial);
    }
    return alerts.polls();
  }, { timeout: 110_000 * times + 20_000, intervals: [500], message: 'the watcher did not look' }).toBeGreaterThanOrEqual(wanted);
}

/** In how many seconds Android will wake the watcher for its next look, from the phone's own list of alarms. */
async function nextOwnLookInSeconds(serial: string): Promise<number> {
  const planned = (await adb(serial, 'shell', 'dumpsys', 'alarm')).split(/^\s*(?=\S*\s*tag=)/m)
    .find((entry) => entry.startsWith(`tag=*walarm*:${ANDROID_PACKAGE}.MAILBOX_POLL`));
  const when = /[^A-Za-z]whenElapsed=([+-])(?:(\d+)m(?!s))?(?:(\d+)s)?(?:\d+ms)?/.exec(planned ?? '');
  if (!when) return Number.POSITIVE_INFINITY;
  return (when[1] === '-' ? -1 : 1) * (Number(when[2] ?? 0) * 60 + Number(when[3] ?? 0));
}

/**
 * The app's switch on Android's own notification page, as a person turns it. (`cmd appops` does not
 * change what `areNotificationsEnabled` says on Android 10, and `pm revoke` kills the app.)
 */
async function allowNotifications(serial: string, on: boolean): Promise<void> {
  const mainSwitch = async (): Promise<{ on: boolean; x: number; y: number } | null> => {
    const xml = await adb(serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty').catch(() => '');
    if (!xml.includes('package="com.android.settings"')) return null;
    const node = (xml.match(/<node [^>]*>/g) ?? [])
      .filter((n) => n.includes('class="android.widget.Switch"') && n.includes('checkable="true"'))
      // The bar around the switch is a Switch too, but a tap on its middle does nothing (EMUI).
      .sort((a, b) => Number(b.includes('switch_widget')) - Number(a.includes('switch_widget')))[0];
    const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
    return node && bounds ? { on: node.includes('checked="true"'), x: (bounds[0]! + bounds[2]!) >> 1, y: (bounds[1]! + bounds[3]!) >> 1 } : null;
  };
  await wakeAndroidScreen(serial); // with the app closed the screen goes off, and taps do nothing
  await adb(serial, 'shell', 'am', 'start', '-a', 'android.settings.APP_NOTIFICATION_SETTINGS', '--es', 'android.provider.extra.APP_PACKAGE', ANDROID_PACKAGE);
  try {
    await expect.poll(async () => {
      const found = await mainSwitch();
      if (found && found.on !== on) await adb(serial, 'shell', 'input', 'tap', String(found.x), String(found.y));
      return found?.on;
    }, { timeout: 45_000, intervals: [1_500], message: `notifications could not be turned ${on ? 'on' : 'off'}` }).toBe(on);
  } finally {
    await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
  }
}

/** The node process is still alive (its pid), whatever the Activity did. */
async function appPid(serial: string): Promise<string> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', 'pidof', ANDROID_PACKAGE], { timeout: 5_000 }).catch(() => ({ stdout: '' }));
  return String(stdout).trim();
}

test.describe.serial('Two real phones: the node answers with the app closed', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_JOURNEYS=1 to run the physical-device journeys.');
  test.skip(SERIALS.length < 2, 'NATIVE_APP_ANDROID_SERIALS needs two phones.');

  const users: AndroidUser[] = [];
  const cleanups: Array<() => unknown> = [];
  test.afterAll(async () => {
    for (const cleanup of cleanups) await Promise.resolve(cleanup()).catch(() => undefined);
    if (RUN && serialA) await allowNotifications(serialA, true).catch(() => undefined);
    for (const user of users) await closeAndroidUser(user);
  });
  test.afterEach(async ({}, testInfo) => {
    await attachAndroidFailureDiagnostics(users, testInfo);
  });

  const [serialA, serialB] = SERIALS;
  const hubGunUrl = () => `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
  let actors: [TestActor, TestActor];
  let prepared: Awaited<ReturnType<typeof prepareUnattendedAnswer>>;
  let pidBefore = '';
  let closedAt = 0;

  async function preparePair(): Promise<void> {
    for (const serial of [serialA!, serialB!]) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
    await Promise.all([resetAndroidAppData(serialA!), resetAndroidAppData(serialB!)]);
    const setup = await Promise.allSettled(([['Alice', serialA!], ['Bob', serialB!]] as const).map(async ([name, serial], index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serial });
      users[index] = user;
      await bootstrapNativeWindow(user.window, `unattended-${name.toLowerCase()}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      return { id: `${name} (${serial})`, runtime: 'android-webview' as const, page: user.window };
    }));
    const pages = setup.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    actors = [pages[0]!, pages[1]!];
    prepared = await prepareUnattendedAnswer(actors[0], actors[1], { useStarterTalk: true });
  }

  async function expectClosedNode(): Promise<void> {
    expect((await androidFocusedWindow(serialA!)).includes(ANDROID_PACKAGE), 'the app must stay closed').toBe(false);
    expect(await appPid(serialA!), 'the node stopped while the app was closed').toBe(pidBefore);
  }

  async function closeActivity(): Promise<void> {
    closedAt = Date.now();
    pidBefore = await closeAndroidWindow(serialA!);
    await expectClosedNode();
  }

  if (REUSE_ATTACHMENT) {
    // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
    test('Bob fetches Alice\'s published file from her node after she closed the app', async ({}, testInfo) => {
      test.setTimeout(600_000);
      await preparePair();
      const attachment = await prepareUnattendedAttachment(actors[0].page, actors[1].page);
      await closeActivity();
      const timings = await fetchUnattendedAttachment(actors[1].page, attachment);
      await expectClosedNode();
      await testInfo.attach('attachment-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
    });
  }

  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  test('J-AUTO-04: Alice\'s app is closed; her node\'s chatbot answers Bob\'s Talk', async ({}, testInfo) => {
    test.setTimeout(1_200_000);
    if (!REUSE_ATTACHMENT) {
      await preparePair();
      await closeActivity();
    }
    await expectClosedNode();
    // The node's own loopback port, for its count of questions waiting (no content).
    const port = (await adb(serialA!, 'forward', 'tcp:0', 'tcp:8088')).trim();
    const questions = async (): Promise<{ count: number; latestAt: number; matches: number; matchedAt: number } | null> => {
      const response = await fetch(`http://127.0.0.1:${port}/api/peer/waiting`).catch(() => null);
      return response?.ok ? await response.json() as { count: number; latestAt: number; matches: number; matchedAt: number } : null;
    };
    const alerts = watchQuestionAlerts(serialA!);
    cleanups.push(() => alerts.stop(), () => adb(serialA!, 'forward', '--remove', `tcp:${port}`));
    await allowNotifications(serialA!, false);
    // Android 13+ ends an app's process when its notifications are turned off ("PermissionHelper");
    // its service starts again by itself.
    if (Number(await adb(serialA!, 'shell', 'getprop', 'ro.build.version.sdk')) >= 33) {
      const offAt = Date.now();
      await expect.poll(() => appPid(serialA!), { timeout: 15_000 }).not.toBe(pidBefore).catch(() => undefined);
      await expect.poll(questions, { timeout: 420_000, intervals: [1_000], message: 'the node did not start again after notifications were turned off' }).not.toBeNull();
      console.log(`[unattended] node there ${Date.now() - offAt} ms after notifications were turned off`);
      pidBefore = await appPid(serialA!);
    }
    const { timings } = await answerWithClosedApp(actors[0], actors[1], prepared, {
      waiting: async () => (await questions())?.count ?? -1,
      reopen: async () => {
        await expectClosedNode();
        const before = await questions();
        expect(before?.count).toBe(1);
        expect(before?.matches).toBe(1);
        // Notifications are off: nothing is announced, and nothing is marked as announced.
        await letWatcherLook(serialA!, alerts, 1);
        expect(alerts.count()).toBe(0);
        await allowNotifications(serialA!, true);
        const allowedAt = Date.now();
        await letWatcherLook(serialA!, alerts, 1);
        await expect.poll(() => questionAlertShown(serialA!), { timeout: 180_000, message: 'the question was not announced once notifications were on' }).toBe(true);
        // The match her chatbot made with Bob while the app was closed is announced too.
        await expect.poll(() => questionAlertShown(serialA!, 6), { timeout: 90_000, message: 'the match was not announced' }).toBe(true);
        console.log(`[unattended] alert ${Date.now() - allowedAt} ms after notifications were allowed`);
        // The app's process dies and Android starts the service again, with no window. By
        // pid: by package name `am crash` hit the WebView's sandbox process and left the node running.
        const crashedAt = Date.now();
        await adb(serialA!, 'shell', 'am', 'crash', pidBefore);
        await expect.poll(() => questions(), { timeout: 10_000, message: 'the node survived the kill' }).toBeNull();
        // Android starts the service again when it likes: it makes the wait four times longer at the second end of the
        // process in a short time (286 to 450 s here). The watcher's alarm outlives the process and comes within ten
        // minutes; whichever is first brings the service back. The alarm must be planned; its message is sent now.
        await expect.poll(() => nextOwnLookInSeconds(serialA!), { timeout: 10_000, message: 'no alarm is left to bring the node back' }).toBeLessThanOrEqual(600);
        await nudgeWatcher(serialA!);
        await expect.poll(async () => { const pid = await appPid(serialA!); return pid !== '' && pid !== pidBefore; },
          { timeout: 660_000, intervals: [1_000], message: 'neither Android nor the alarm started the service again' }).toBe(true);
        await expect.poll(() => questions(), { timeout: 120_000, message: 'the restarted node lost the waiting question' }).toEqual(before);
        console.log(`[unattended] node back ${Date.now() - crashedAt} ms after the crash`);
        pidBefore = await appPid(serialA!);
        await letWatcherLook(serialA!, alerts, 2);
        // Without the test it looks again by itself: within ten minutes, as mail itself comes over the open line.
        await expect.poll(() => nextOwnLookInSeconds(serialA!), { timeout: 10_000, message: 'no next look is planned' }).toBeLessThanOrEqual(600);
        expect(alerts.running(), 'the log was not being read').toBe(true);
        expect(alerts.count(), 'the same question was announced again after the restart').toBe(1);
        expect(await questions()).toEqual(before);
        await expectClosedNode();
        console.log(`[unattended] alert shown before opening: ${await questionAlertShown(serialA!)}`);
        const user = await launchAndroidUserViaAdb({ hubGunUrl: hubGunUrl(), deviceSerial: serialA!, keepNode: true });
        users.push(user);
        // A force-stop (the launcher's retry) removes alerts by itself and would prove nothing.
        expect(await appPid(serialA!), 'the app was restarted while opening').toBe(pidBefore);
        await bootstrapNativeWindow(user.window, 'unattended-alice', { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
        for (const id of [5, 6]) expect(await questionAlertShown(serialA!, id), 'the alert stays though the app is open').toBe(false);
        return user.window;
      },
    }, closedAt);
    console.log(`[unattended] ${JSON.stringify(timings)}`);
    await testInfo.attach('unattended-timings.json', { body: Buffer.from(JSON.stringify(timings, null, 2)), contentType: 'application/json' });
  });
});
