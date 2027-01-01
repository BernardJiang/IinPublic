import {
  _android as android,
  chromium,
  type AndroidDevice,
  type AndroidWebView,
  type Browser,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { execFile } from 'child_process';
import { writeFile } from 'fs/promises';
import * as http from 'http';
import { isIPv4 } from 'net';
import { promisify } from 'util';
import { expect } from '@playwright/test';

const execFileAsync = promisify(execFile);

export const ANDROID_PACKAGE = 'com.iinpublic.app';
export const ANDROID_MAIN_ACTIVITY = `${ANDROID_PACKAGE}/.MainActivity`;

export type AndroidUser = {
  device?: AndroidDevice;
  deviceSerial: string;
  window: Page;
  cdpBrowser?: Browser;
  cdpForwardPort?: number;
};

export async function isAndroidDeviceReady(serial: string): Promise<boolean> {
  const result = await execFileAsync('adb', ['-s', serial, 'get-state'], { timeout: 3_000 })
    .catch(() => ({ stdout: '' }));
  return String(result.stdout).trim() === 'device';
}

export async function readAndroidDeviceMetadata(serial: string): Promise<Record<string, string>> {
  const getprop = async (key: string): Promise<string> => {
    const result = await execFileAsync('adb', ['-s', serial, 'shell', 'getprop', key], { timeout: 3_000 });
    return String(result.stdout).trim();
  };
  const [manufacturer, model, release, sdk, fingerprint] = await Promise.all([
    getprop('ro.product.manufacturer'),
    getprop('ro.product.model'),
    getprop('ro.build.version.release'),
    getprop('ro.build.version.sdk'),
    getprop('ro.build.fingerprint'),
  ]);
  return { serial, manufacturer, model, release, sdk, fingerprint };
}

export async function collectAndroidDiagnostics(serial: string): Promise<{
  logcat: string;
  nodeStdio: string;
}> {
  const pidResult = await execFileAsync(
    'adb',
    ['-s', serial, 'shell', 'pidof', ANDROID_PACKAGE],
    { timeout: 3_000 },
  ).catch(() => ({ stdout: '' }));
  const pid = String(pidResult.stdout).trim().split(/\s+/)[0] || '';
  const readText = async (args: string[]): Promise<string> => {
    try {
      const result = await execFileAsync('adb', ['-s', serial, ...args], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 10_000,
      });
      return String(result.stdout);
    } catch (error) {
      return `[diagnostic collection failed: ${String(error)}]`;
    }
  };
  const [logcat, nodeStdio] = await Promise.all([
    readText(['logcat', '-d', '-t', '2000', ...(pid ? ['--pid', pid] : [])]),
    readText(['shell', 'run-as', ANDROID_PACKAGE, 'cat', 'files/node-data/node-stdio.log']),
  ]);
  return { logcat, nodeStdio };
}

export async function attachAndroidFailureDiagnostics(users: readonly Pick<AndroidUser, 'deviceSerial'>[], testInfo: TestInfo): Promise<void> {
  if (testInfo.status === testInfo.expectedStatus) return;
  for (const serial of new Set(users.map((user) => user.deviceSerial))) {
    const diagnostics = await collectAndroidDiagnostics(serial);
    // As files in the job's own folder: the next job of a sweep overwrites the HTML report (2026-12-24).
    const permissions = await execFileAsync('adb', ['-s', serial, 'shell', `dumpsys package ${ANDROID_PACKAGE} | grep -E 'permission.*granted='; logcat -d -b events | grep -E 'GrantPermissions|InstalledAppDetails' | tail -40`], { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 })
      .then((result) => String(result.stdout), (error: unknown) => String(error));
    // A window of the phone over the app stops its page: a flood warning did, for two minutes (2027-01-01).
    const inFront = await execFileAsync('adb', ['-s', serial, 'shell', 'dumpsys activity activities | grep -m1 -E "mResumedActivity|topResumedActivity"'])
      .then((result) => String(result.stdout).trim(), () => '');
    if (inFront && !inFront.includes(ANDROID_PACKAGE)) console.log(`[android] not our app is in front on ${serial}: ${inFront}`);
    for (const [name, text] of [[`${serial}-logcat.txt`, diagnostics.logcat], [`${serial}-node-stdio.txt`, diagnostics.nodeStdio],
      [`${serial}-permissions.txt`, permissions]] as const) {
      const file = testInfo.outputPath(name);
      await writeFile(file, text);
      await testInfo.attach(name, { path: file, contentType: 'text/plain' });
    }
  }
}

/**
 * A hub on this Mac or its own network. On any other hub (www.iinpublic.com) real people are in
 * Nearby, so a test phone stays out of it: on 2026-12-24 both phones kept matching with one there.
 */
export function isLocalTestHub(hubGunUrl: string): boolean {
  const { hostname } = new URL(hubGunUrl);
  return hostname === 'localhost' || (isIPv4(hostname) && /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(hostname));
}

/**
 * Clear the installed app's sandbox before a destructive, isolated physical-device run.
 * This prevents identities, rate-limit ledgers, and Radisk state from earlier manual/test
 * sessions from changing the result of the matrix. The APK remains installed.
 */
/**
 * Wipe the app's data. Location is then granted again by default: test launches skip the one-time
 * permission dialogs (`skip_first_launch_location`), so a wiped phone used to keep no location and
 * sit at a random point on the map long after the run (2026-10-20). A spec that tests the
 * permission dialogs themselves passes `grantLocation: false`.
 */
export async function resetAndroidAppData(serial: string, options: { grantLocation?: boolean } = {}): Promise<void> {
  const result = await execFileAsync(
    'adb',
    ['-s', serial, 'shell', 'pm', 'clear', ANDROID_PACKAGE],
    // It waits while Android recompiles another app in the background: 52 s on PH-1 (2026-12-27).
    { timeout: 120_000 },
  );
  if (String(result.stdout).trim() !== 'Success') {
    throw new Error(
      `Failed to clear ${ANDROID_PACKAGE} data on ${serial}: ${String(result.stdout || result.stderr).trim()}`,
    );
  }
  if (options.grantLocation === false) {
    await restartPermissionProcess(serial);
    return;
  }
  const sdk = Number(String((await execFileAsync('adb', ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], { timeout: 5_000 })).stdout).trim());
  // Coarse is enough for a journey; fine only where Android has no approximate choice (up to 12L).
  const permissions = ['android.permission.ACCESS_COARSE_LOCATION', ...(sdk <= 32 ? ['android.permission.ACCESS_FINE_LOCATION'] : []),
    // Allowed already, so a second start does not explain and ask for it over the journey.
    ...(sdk >= 29 ? ['android.permission.ACCESS_BACKGROUND_LOCATION'] : [])];
  for (const permission of permissions) {
    await execFileAsync('adb', ['-s', serial, 'shell', 'pm', 'grant', ANDROID_PACKAGE, permission], { timeout: 5_000 }).catch(() => undefined);
  }
}

/**
 * Android's own permission process lives for hours and can hold an old picture of the app: on the C10
 * it asked to change "approximate to precise" right after a reset, and closed the background-location
 * question by itself after 20 ms (specs 36 and 54, 2026-12-25; how it gets there is not known). A spec
 * that reads those questions starts with a new one. `am kill` only ends it while nothing uses it.
 */
async function restartPermissionProcess(serial: string): Promise<void> {
  for (const name of ['com.google.android.permissioncontroller', 'com.android.permissioncontroller']) {
    await execFileAsync('adb', ['-s', serial, 'shell', 'am', 'kill', name], { timeout: 5_000 }).catch(() => undefined);
  }
}

async function settleWithin(work: Promise<unknown>, timeoutMs: number): Promise<void> {
  await resolveWithin(work.catch(() => undefined), timeoutMs).catch(() => undefined);
}

async function resolveWithin<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`operation timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function waitForAppProcessViaAdb(serial: string, timeoutMs = 30_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let pid = '';
  while (Date.now() < deadline) {
    const result = await execFileAsync(
      'adb',
      ['-s', serial, 'shell', 'pidof', ANDROID_PACKAGE],
      { timeout: 3_000 },
    ).catch(() => ({ stdout: '' }));
    pid = String(result.stdout).trim();
    if (/^\d+$/.test(pid)) return pid;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`IinPublic process did not start on ${serial}`);
}

function cdpForwardPortForSerial(serial: string): number {
  return 19_300 + [...serial].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 1_000;
}

function fetchCdpJson(port: number, requestPath: string): Promise<unknown | undefined> {
  return new Promise((resolve) => {
    const request = http.get(
      { host: '127.0.0.1', port, path: requestPath, timeout: 1_000 },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => {
          if (response.statusCode !== 200) {
            resolve(undefined);
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(undefined);
          }
        });
      },
    );
    request.once('error', () => resolve(undefined));
    request.once('timeout', () => {
      request.destroy();
      resolve(undefined);
    });
  });
}

async function waitForCdpEndpoint(serial: string, pid: string, timeoutMs = 30_000): Promise<number> {
  const port = cdpForwardPortForSerial(serial);
  await execFileAsync(
    'adb',
    ['-s', serial, 'forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`],
    { timeout: 5_000 },
  );
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [version, targets] = await Promise.all([
      fetchCdpJson(port, '/json/version'),
      fetchCdpJson(port, '/json/list'),
    ]);
    const pageReady = Array.isArray(targets) && targets.some((target) => {
      const row = target as { type?: unknown; url?: unknown };
      return row.type === 'page' && String(row.url || '').startsWith('http://127.0.0.1:8088/');
    });
    if (pageReady) {
      const browser = String((version as { Browser?: unknown } | undefined)?.Browser || '');
      const major = Number(browser.match(/Chrome\/(\d+)/)?.[1] || 0);
      // Chrome 101 on Android 7 advertises the page target before its default browser
      // context is attachable. Let that target settle before page() caches its connection.
      await new Promise((resolve) => setTimeout(resolve, major > 0 && major < 110 ? 15_000 : 1_000));
      return port;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`WebView CDP endpoint did not become ready on ${serial} (PID ${pid})`);
}

async function connectToAppWebView(
  device: AndroidDevice,
  pid: string,
  timeoutMs = 30_000,
): Promise<Page> {
  const deadline = Date.now() + timeoutMs;
  let views: AndroidWebView[] = [];
  let lastConnectionError: unknown;
  while (Date.now() < deadline) {
    views = device.webViews();
    // Android 7 WebView can report an empty package identifier even though its PID and
    // devtools socket are valid. PID is authoritative because it came from `pidof` after
    // this launch's force-stop/start cycle.
    const exactProcess = views.find((view) => String(view.pid()) === pid);
    if (exactProcess) {
      try {
        return await resolveWithin(
          exactProcess.page(),
          Math.min(15_000, Math.max(500, deadline - Date.now())),
        );
      } catch (error) {
        lastConnectionError = error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `Playwright Android bridge did not expose WebView PID ${pid}; ` +
      `observed=${JSON.stringify(views.map((view) => ({ pid: view.pid(), pkg: view.pkg() })))}` +
      `${lastConnectionError ? `; connection=${String(lastConnectionError)}` : ''}`,
  );
}

async function waitForAndroidApp(
  user: Omit<AndroidUser, 'window'> & { window: Page },
  timeoutMs = 55_000,
): Promise<AndroidUser> {
  const { window, deviceSerial } = user;
  const diagnostics: string[] = [];
  window.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') diagnostics.push(`console:${message.type()}:${message.text()}`);
  });
  window.on('pageerror', (error) => diagnostics.push(`pageerror:${error.message}`));
  const deadline = Date.now() + timeoutMs;
  const fallbackNavigationAt = Date.now() + 15_000;
  let fallbackNavigationUsed = false;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (window.isClosed()) {
      throw new Error(`Android WebView target closed on ${deviceSerial}; the app process may have restarted`);
    }
    try {
      await window.waitForFunction(
        () => {
          const app = (window as any).__iinpublic_app?.getApp?.();
          return app?.initialized === true && Boolean(app?.currentUser?.id);
        },
        undefined,
        { timeout: Math.min(5_000, Math.max(1_000, deadline - Date.now())) },
      );
      return user;
    } catch (error) {
      lastError = error;
    }
    // MainActivity owns the initial navigation. Only intervene once if an unusual WebView never
    // receives that load (for example, CDP attached to a newly-created about:blank page).
    if (!fallbackNavigationUsed && Date.now() >= fallbackNavigationAt) {
      fallbackNavigationUsed = true;
      await window.goto('http://127.0.0.1:8088/?native_platform=android', {
        waitUntil: 'domcontentloaded',
        timeout: 5_000,
      }).catch((error) => { lastError = error; });
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(
    `Android embedded SPA did not become reachable on ${deviceSerial}: ${String(lastError || 'timeout')}` +
      `${diagnostics.length ? `; diagnostics=${diagnostics.slice(-10).join(' | ')}` : ''}`,
  );
}

export async function attachAndroidProcess(serial: string): Promise<AndroidUser> {
  const pid = await waitForAppProcessViaAdb(serial);
  const candidatePort = cdpForwardPortForSerial(serial);
  await execFileAsync('adb', ['-s', serial, 'forward', '--remove', `tcp:${candidatePort}`], { timeout: 5_000 })
    .catch(() => undefined);
  const cdpForwardPort = await waitForCdpEndpoint(serial, pid);
  // Prefer Playwright's Android WebView transport. It identifies the browser as mobile
  // Chromium ("clank") and therefore avoids browser-context commands unsupported by old
  // WebViews such as Chrome 101 on Android 7.
  // The experimental Android enumerator can remain pending forever after an
  // older phone's adb transport reconnects. Direct CDP below is a complete
  // fallback, so bound enumeration instead of stalling the entire matrix.
  const devices = await resolveWithin(
    android.devices({ omitDriverInstall: true }),
    10_000,
  ).catch((): AndroidDevice[] => []);
  const device = devices.find((candidate) => candidate.serial() === serial);
  let androidBridgeError: unknown;
  let window: Page | undefined;
  if (device) {
    try {
      window = await connectToAppWebView(device, pid);
    } catch (error) {
      androidBridgeError = error;
      // Retain the explicit adb/CDP path for devices whose Android WebView enumeration is
      // unavailable. Modern WebViews support the browser-level CDP commands used below.
    }
  }
  if (window) {
    const attached: AndroidUser = {
      ...(device ? { device } : {}),
      deviceSerial: serial,
      window,
      cdpForwardPort,
    };
    try {
      return await waitForAndroidApp(attached);
    } catch (error) {
      await disposeAndroidTransport(attached);
      throw error;
    }
  }

  let cdpBrowser: Browser | undefined;
  let cdpError: unknown;
  for (let attempt = 0; attempt < 30 && !cdpBrowser; attempt += 1) {
    try {
      cdpBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpForwardPort}`);
    } catch (error) {
      cdpError = error;
    }
    if (!cdpBrowser) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!cdpBrowser) {
    throw new Error(
      `WebView attach failed on ${serial}; ` +
        `bridge=${String(androidBridgeError || 'device not enumerated')}; directCDP=${String(cdpError || 'timeout')}`,
    );
  }
  const context = cdpBrowser.contexts()[0];
  const cdpWindow = context.pages()[0] || await context.newPage();
  const attached: AndroidUser = {
    ...(device ? { device } : {}),
    deviceSerial: serial,
    window: cdpWindow,
    cdpBrowser,
    cdpForwardPort,
  };
  try {
    return await waitForAndroidApp(attached);
  } catch (error) {
    await disposeAndroidTransport(attached);
    throw error;
  }
}

export async function disposeAndroidTransport(user: AndroidUser | undefined): Promise<void> {
  if (!user) return;
  if (user.cdpBrowser) await settleWithin(user.cdpBrowser.close(), 3_000);
  if (user.device) await settleWithin(user.device.close(), 3_000);
  if (user.cdpForwardPort) {
    await settleWithin(
      execFileAsync('adb', ['-s', user.deviceSerial, 'forward', '--remove', `tcp:${user.cdpForwardPort}`], { timeout: 5_000 }),
      6_000,
    );
  }
}

/**
 * Deterministic multi-phone launch with bounded process-restart recovery. Some Android
 * vendors restart the foreground-service process during cold boot; that closes the first
 * DevTools target even though a replacement process and WebView appear moments later.
 */
export async function launchAndroidUserViaAdb(options: LaunchAndroidUserOptions & { deviceSerial: string }): Promise<AndroidUser> {
  const serial = options.deviceSerial;
  if (options.resetAppData) await resetAndroidAppData(serial);
  // Physical-device automation has no human available to answer Android 13's notification
  // permission sheet. Grant it before launch so OEM test/cleanup agents cannot close the task
  // while that system-owned sheet is open. This is test-harness setup only; production still asks
  // in MainActivity and continues safely if the user declines.
  await execFileAsync(
    'adb',
    ['-s', serial, 'shell', 'pm', 'grant', ANDROID_PACKAGE, 'android.permission.POST_NOTIFICATIONS'],
    { timeout: 5_000 },
  ).catch(() => undefined);
  if (!options.keepNode) {
    await execFileAsync(
      'adb',
      ['-s', serial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE],
      { timeout: 5_000 },
    );
  }
  await wakeAndroidScreen(serial);
  await closeLeftoverSystemScreen(serial);
  await execFileAsync('adb', [
    '-s', serial, 'shell', 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY,
    '--es', 'hub_gun_url', options.hubGunUrl,
    '--ez', 'skip_first_launch_location', 'true',
    '--ez', 'skip_first_run_tour', 'true',
    ...(options.disableLanDiscovery || process.env.NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY === '1' ? ['--ez', 'disable_lan_discovery', 'true'] : []),
    ...(options.wifiDirectOnly ? ['--ez', 'wifi_direct_only', 'true'] : []),
    ...(process.env.NATIVE_APP_E2E_DISABLE_BLE_PRESENCE === '1' ? ['--ez', 'disable_ble_presence', 'true'] : []),
    ...(options.stayOutOfNearby ?? !isLocalTestHub(options.hubGunUrl) ? ['--ez', 'stay_out_of_nearby', 'true'] : []),
    ...(options.enablePortableCoreTests ? ['--ez', 'portable_core_tests', 'true'] : []),
  ], { timeout: 5_000 });

  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const user = await attachAndroidProcess(serial);
      await waitForAndroidPageDrawing(serial, user.window);
      return user;
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        // A self-healing embedded-node restart (for example after quarantining a corrupt
        // Radisk root) restarts the foreground service, but Android does not recreate the
        // Activity/WebView that disappeared with the old process. Relaunch the Activity so
        // it creates a fresh debuggable target against the recovered local node. Re-send the
        // hub override as well; this also protects devices still handling intent redelivery.
        await new Promise((resolve) => setTimeout(resolve, 1_000 * attempt));
        await execFileAsync(
          'adb',
          ['-s', serial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE],
          { timeout: 5_000 },
        ).catch(() => undefined);
        // The screen may have gone off since the first launch: a locked phone does not start the
        // Activity, so every retry failed the same way (M10, Android 16, release check 2026-12-18).
        await wakeAndroidScreen(serial);
        await execFileAsync('adb', [
          '-s', serial, 'shell', 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY,
          '--es', 'hub_gun_url', options.hubGunUrl,
          '--ez', 'skip_first_launch_location', 'true',
          '--ez', 'skip_first_run_tour', 'true',
          ...(options.disableLanDiscovery || process.env.NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY === '1' ? ['--ez', 'disable_lan_discovery', 'true'] : []),
          ...(options.wifiDirectOnly ? ['--ez', 'wifi_direct_only', 'true'] : []),
          ...(process.env.NATIVE_APP_E2E_DISABLE_BLE_PRESENCE === '1' ? ['--ez', 'disable_ble_presence', 'true'] : []),
          ...(options.stayOutOfNearby ?? !isLocalTestHub(options.hubGunUrl) ? ['--ez', 'stay_out_of_nearby', 'true'] : []),
          ...(options.enablePortableCoreTests ? ['--ez', 'portable_core_tests', 'true'] : []),
        ], { timeout: 5_000 }).catch(() => undefined);
      }
    }
  }
  throw new Error(`Android WebView attach/readiness failed on ${serial} after 3 process attempts: ${String(lastError)}`);
}

/** Remove high-volume test projections at teardown without navigating/restarting the SPA. */
export async function clearAndroidE2ETestProjections(user: AndroidUser): Promise<void> {
  await settleWithin(user.window.evaluate(() => {
    const volatileKeys = [
      'peerNameCache',
      'myAuthoredTalks',
      'myReceivedTalks',
    ];
    for (const key of volatileKeys) localStorage.removeItem(key);
    // These live in the device core now (OPEN-91): cleared through the app, as it would.
    const page = window as any;
    for (const collection of ['myTalks', 'myConversations']) page.__iinpublic_collection_edit?.(collection, { clear: true });
    page.__iinpublic_answer_history_clear?.();
    page.__iinpublic_exchanges_clear?.();
  }), 3_000);
}

export type LaunchAndroidUserOptions = {
  hubGunUrl: string;
  /** Clear the package sandbox before launch. Use for isolated E2E devices only. */
  resetAppData?: boolean;
  /** Open the app on the running node (no force-stop first): the node keeps what it did with no window. */
  keepNode?: boolean;
  /** Keep a controlled matrix isolated from unrelated mDNS-advertised IinPublic nodes. */
  disableLanDiscovery?: boolean;
  /** Debug builds: the phones reach each other over their Wi-Fi Direct group and nothing else. */
  wifiDirectOnly?: boolean;
  /** Publish no Nearby card and look for nobody. Always so on a hub outside this network (`isLocalTestHub`). */
  stayOutOfNearby?: boolean;
  /** Enable the fixed, loopback-only embedded-Node parity endpoint in a debug APK. */
  enablePortableCoreTests?: boolean;
  /** adb device serial (from `adb devices`) — required when more than one device/emulator
   *  is attached; the first detected device is used otherwise. */
  deviceSerial?: string;
};

/**
 * Attaches to a real device (or emulator) over adb and launches IinPublic pointed at a
 * specific hub. Requires, on this machine:
 *   - `adb devices` lists the target as `device` (not `unauthorized`/`offline`) — the phone
 *     must have USB debugging enabled and this Mac authorized on it
 *   - the debug APK is already installed (`npm run android:install`, or `adb install -r
 *     android/app/build/outputs/apk/debug/app-debug.apk`)
 *
 * And, in the app itself (already wired — see MainActivity.kt / NodeForegroundService.kt):
 *   - the debug build's `WebView.setWebContentsDebuggingEnabled(true)` call, which is what
 *     lets Playwright attach to the WebView over CDP/adb at all
 *   - `NodeForegroundService.HUB_GUN_URL_EXTRA` ("hub_gun_url"), an Intent extra MainActivity
 *     forwards from its own launch Intent to override the hardcoded production hub URL
 *
 * `am force-stop` before every launch matters: both `NodeForegroundService.nodeStarted` and
 * `NodeBridge`'s own `started` flag latch for the life of the app process, so relaunching an
 * already-running process with a *different* hub_gun_url extra would silently keep dialing
 * whichever hub the first launch used. Force-stopping guarantees a fresh process picks up
 * this call's override.
 */
export async function launchAndroidUser(options: LaunchAndroidUserOptions): Promise<AndroidUser> {
  const devices = await android.devices();
  const device = options.deviceSerial
    ? devices.find((d) => d.serial() === options.deviceSerial)
    : devices[0];
  if (!device) {
    throw new Error(
      options.deviceSerial
        ? `No adb device with serial "${options.deviceSerial}" found (adb devices: ${devices.map((d) => d.serial()).join(', ') || 'none'})`
        : 'No adb devices found — run `adb devices` and confirm the phone shows as "device", not "unauthorized"',
    );
  }

  const serial = device.serial();
  await execFileAsync(
    'adb',
    ['-s', serial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE],
    { timeout: 5_000 },
  );
  await wakeAndroidScreen(serial);
  await execFileAsync(
    'adb',
    [
      '-s', serial, 'shell', 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY,
      '--es', 'hub_gun_url', options.hubGunUrl,
      '--ez', 'skip_first_launch_location', 'true',
      '--ez', 'skip_first_run_tour', 'true',
      ...(options.disableLanDiscovery || process.env.NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY === '1' ? ['--ez', 'disable_lan_discovery', 'true'] : []),
      ...(options.wifiDirectOnly ? ['--ez', 'wifi_direct_only', 'true'] : []),
      ...(process.env.NATIVE_APP_E2E_DISABLE_BLE_PRESENCE === '1' ? ['--ez', 'disable_ble_presence', 'true'] : []),
      ...(options.stayOutOfNearby ?? !isLocalTestHub(options.hubGunUrl) ? ['--ez', 'stay_out_of_nearby', 'true'] : []),
      ...(options.enablePortableCoreTests ? ['--ez', 'portable_core_tests', 'true'] : []),
    ],
    { timeout: 5_000 },
  );

  let window: Page;
  let cdpBrowser: Browser | undefined;
  let cdpForwardPort: number | undefined;
  try {
    const pid = await waitForAppProcessViaAdb(serial);
    cdpForwardPort = await waitForCdpEndpoint(serial, pid);
    window = await connectToAppWebView(device, pid);
  } catch (discoveryError) {
    // Playwright's experimental Android enumerator misses the WebView on some models even
    // though the standard @webview_devtools_remote_<pid> socket exists. Attach to that same
    // socket explicitly through an adb forward and ordinary CDP.
    const pid = await waitForAppProcessViaAdb(serial);
    if (!/^\d+$/.test(pid)) throw discoveryError;
    cdpForwardPort = cdpForwardPort || await waitForCdpEndpoint(serial, pid);
    try {
      cdpBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpForwardPort}`);
    } catch (cdpError) {
      throw new Error(
        `Android WebView attach failed on ${device.serial()}; ` +
          `bridge=${String(discoveryError)}; directCDP=${String(cdpError)}`,
      );
    }
    const context = cdpBrowser.contexts()[0];
    window = context.pages()[0] || await context.newPage();
  }
  return waitForAndroidApp({ device, deviceSerial: device.serial(), window, cdpBrowser, cdpForwardPort });
}

export async function closeAndroidUser(user: AndroidUser | undefined): Promise<void> {
  if (!user) return;
  // Playwright's experimental Android backend can hang while closing a WebView on older
  // Huawei devices. Keep teardown deterministic by using bounded adb subprocesses and by
  // never awaiting an Android bridge close indefinitely.
  await settleWithin(
    execFileAsync(
      'adb',
      ['-s', user.deviceSerial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE],
      { timeout: 5_000 },
    ),
    6_000,
  );
  await disposeAndroidTransport(user);
  // The phones sit on USB with "stay awake while charging" on, so a screen left on stays on
  // between runs and wears the battery (user request 2026-10-18). The next launch wakes it.
  await sleepAndroidScreen(user.deviceSerial);
}

/**
 * Playwright's clicks wait until the target is "stable" over two animation frames, so on a page
 * that is not drawing every click stalls for its whole timeout. After a screen-off, the Honor
 * FCP-AN10 (Android 17) kept its WebView hidden and frameless for 10 s to over a minute after
 * KEYCODE_WAKEUP (2026-11-09: native-app/07, 06 and 33 failed on it, never on the other phones).
 * Wait until the page is visible and drawing, waking the screen again while it is not.
 */
export async function waitForAndroidPageDrawing(serial: string, page: Page, timeoutMs = 60_000): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    const state = await page.evaluate(() => new Promise<{ frames: number; visible: boolean }>((resolve) => {
      let frames = 0;
      const done = () => resolve({ frames, visible: document.visibilityState === 'visible' });
      const timer = setTimeout(done, 600);
      const tick = () => { frames += 1; if (frames >= 3) { clearTimeout(timer); done(); } else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    })).catch(() => ({ frames: 0, visible: false }));
    // The debug build's 16 KB warning sits over a drawing page and holds focus (Android 16+).
    if (await dismissAndroidCompatWarning(serial).catch(() => false)) continue;
    if (state.visible && state.frames >= 3) {
      const waited = Date.now() - startedAt;
      if (waited > 2_000) console.log(`[android] ${serial}: page started drawing ${waited} ms after launch`);
      return;
    }
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`${serial}: the app page was not drawing ${timeoutMs} ms after launch (screen off or locked?)`);
    }
    await wakeAndroidScreen(serial);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

/** Turn the screen off now (it stays off until something wakes it). */
export async function sleepAndroidScreen(serial: string): Promise<void> {
  await settleWithin(
    execFileAsync('adb', ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_SLEEP'], { timeout: 5_000 }),
    6_000,
  );
}

/**
 * Turn the screen on and dismiss a swipe-only lock screen. A phone with a PIN or password stays
 * locked: native specs need the lock set to None or Swipe on every test phone.
 *
 * Huawei and Honor phones put a touch lock ("do not cover the top of the screen", window
 * `Emui:ProximityWnd`) over a screen that wakes with something lying on the phone: it takes the focus
 * and every tap, so no permission dialog could be answered (FRD, specs 36 and 34, 2026-12-24). It
 * only comes up as the screen wakes, so its setting is off for that moment and then as it was.
 */
export async function wakeAndroidScreen(serial: string): Promise<void> {
  const script = [
    'emui=$(getprop ro.build.version.emui)',
    'if [ -n "$emui" ]; then',
    '  was=$(settings get system touch_disable_mode); settings put system touch_disable_mode 0',
    '  if dumpsys window windows | grep -q "mCurrentFocus=.*Emui:ProximityWnd"; then input keyevent KEYCODE_SLEEP; sleep 1; fi',
    'fi',
    'input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard',
    'if [ -n "$emui" ]; then',
    '  sleep 1; if [ "$was" = null ]; then settings delete system touch_disable_mode; else settings put system touch_disable_mode "$was"; fi',
    'fi',
  ].join('\n');
  await settleWithin(execFileAsync('adb', ['-s', serial, 'shell', script], { timeout: 10_000 }), 11_000);
}

/** Android's own permission question (its package differs by version and maker). */
export const PERMISSION_DIALOG = /GrantPermissionsActivity|permissioncontroller|packageinstaller/i;

/** Android's own settings pages; the app opens its page there inside its own task. */
const SYSTEM_SETTINGS = /com\.android\.settings|InstalledAppDetails|AppInfo|AppDetails/i;

/**
 * A permission question or a settings page a failed test left open stays in the app's task, even
 * after the app's data is cleared; `am start -n` then only brings that screen to the front, and the
 * app never starts (FRD, 2026-12-24, and C10, 2026-12-29: one failed spec failed the next one too).
 */
async function closeLeftoverSystemScreen(serial: string): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    const focus = await androidFocusedWindow(serial).catch(() => '');
    if (!PERMISSION_DIALOG.test(focus) && !SYSTEM_SETTINGS.test(focus)) return;
    await settleWithin(execFileAsync('adb', ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], { timeout: 5_000 }), 6_000);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The process a "not responding" window is about, or '' when `focus` is any other window. */
const notRespondingProcess = (focus: string): string => focus.match(/Application Not Responding: ([\w.:]+)/)?.[1] ?? '';

/**
 * Closes Android's "… isn't responding" window about ANOTHER app; it covers whatever our app shows
 * (C10, 2026-12-29: the tablet's home screen hung in its own drawing code after the screen went off
 * and on, while our app was not running). A window about our own app is a finding and stays: the
 * test must fail on it. `own` exists so that this can be tried out on a frozen copy of our own app.
 */
export async function closeOtherAppNotResponding(serial: string, focus: string, own: string = ANDROID_PACKAGE): Promise<boolean> {
  const process = notRespondingProcess(focus);
  if (!process || process.split(':')[0] === own) return false;
  const { stdout: xml } = await execFileAsync('adb', ['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], { timeout: 15_000 });
  const bounds = xml.match(/resource-id="android:id\/aerr_close"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number);
  console.log(`[android] ${serial}: closing the "not responding" window of another app (${process})${bounds ? '' : ' failed: no button found'}`);
  if (!bounds) return false;
  const [x1, y1, x2, y2] = bounds as [number, number, number, number];
  await execFileAsync('adb', ['-s', serial, 'shell', 'input', 'tap', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2))], { timeout: 5_000 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  return true;
}

/**
 * Android 16+ shows debuggable builds an "Android app compatibility" warning at launch (our
 * libnode/libnative-lib/libc++_shared are not 16 KB aligned). It is a system overlay (window
 * "android", owner uid 1000) that takes focus, and on the Honor FCP (Android 17) the first-launch
 * permission sheet behind it times out after ~1.5 s and reports every permission denied (spec 36,
 * 2026-11-10). "Don't show again" does not survive `pm clear`. BACK closes it at once and leaves
 * the sheet up; a UI dump to find its button was too slow (1 of 3 runs). Returns whether it was up.
 */
export async function dismissAndroidCompatWarning(serial: string): Promise<boolean> {
  if (!/ u0 android\}/.test(await androidFocusedWindow(serial).catch(() => ''))) return false;
  await execFileAsync('adb', ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK'], { timeout: 15_000 });
  return true;
}

/** The app's task in Android's recents list, if it has one, and the stack it is in. */
async function androidTask(serial: string): Promise<{ task: string; stack: string } | undefined> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', 'am', 'stack', 'list'], { timeout: 15_000 });
  let stack = '';
  for (const line of stdout.split('\n')) {
    stack = /^(?:Root)?(?:Stack|Task) id=(\d+)/.exec(line)?.[1] ?? stack;
    const task = new RegExp(`taskId=(\\d+): ${ANDROID_PACKAGE.replace(/\./g, '\\.')}/`).exec(line)?.[1];
    if (task) return { task, stack };
  }
  return undefined;
}

/** What Android says the app's window is doing: RESUMED, PAUSED, STOPPED …; empty when it has none. */
async function androidWindowState(serial: string): Promise<string> {
  const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', `dumpsys activity activities | grep -A25 'ActivityRecord{[^}]*${ANDROID_PACKAGE}/'`], { timeout: 15_000 }).catch(() => ({ stdout: '' }));
  return /\bstate=([A-Z_]+)/.exec(stdout)?.[1] ?? '';
}

/** Android 7 keeps all apps in one stack: the ✕ on the app's card in recents, as a person taps it. */
async function dismissRecentsCard(serial: string): Promise<void> {
  const shell = (...args: string[]) => execFileAsync('adb', ['-s', serial, 'shell', ...args], { timeout: 15_000 });
  await shell('input', 'keyevent', 'KEYCODE_APP_SWITCH');
  await expect.poll(async () => {
    const { stdout } = await execFileAsync('adb', ['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], { timeout: 15_000 }).catch(() => ({ stdout: '' }));
    const button = (stdout.match(/<node [^>]*>/g) ?? []).find((node) => /:id\/dismiss_task"/.test(node) && /content-desc="[^"]*IinPublic/.test(node));
    const at = button && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(button)?.slice(1).map(Number);
    if (!at) return false;
    await shell('input', 'tap', String(Math.round((at[0]! + at[2]!) / 2)), String(Math.round((at[1]! + at[3]!) / 2)));
    return true;
  }, { timeout: 20_000, message: `${serial}: the app has no card in recents` }).toBe(true);
  await shell('input', 'keyevent', 'KEYCODE_HOME');
}

/**
 * Close the app's window as a person does, by swiping it away from recents; the node must go on in the
 * same process, whose pid is returned. Not with BACK: since 1.0.454 it leaves the open page first, and
 * on a first page only puts the app in the back. `am stack remove` is the call the recents screen makes;
 * it takes the task's id since Android 12, before that the id of its stack. Only once Android has stopped
 * the window: in the 0.5 s it takes to change to the home screen Android puts the removal off, and once
 * forgot it although the window was gone (C10, 2026-12-27); nobody swipes a card away that fast.
 */
export async function closeAndroidWindow(serial: string): Promise<string> {
  const run = async (...args: string[]): Promise<string> =>
    String((await execFileAsync('adb', ['-s', serial, 'shell', ...args], { timeout: 15_000 })).stdout).trim();
  const pid = await run('pidof', ANDROID_PACKAGE);
  expect(pid, `${serial}: the app is not running`).not.toBe('');
  const sdk = Number(await run('getprop', 'ro.build.version.sdk'));
  await run('input', 'keyevent', 'KEYCODE_HOME');
  const open = await androidTask(serial);
  expect(open, `${serial}: the app has no task to swipe away`).toBeTruthy();
  if (sdk < 26) await dismissRecentsCard(serial);
  else {
    await expect.poll(() => androidWindowState(serial), { timeout: 15_000, message: `${serial}: the home screen never took over` }).toBe('STOPPED');
    await run('am', 'stack', 'remove', sdk > 30 ? open!.task : open!.stack);
  }
  await expect.poll(() => androidTask(serial), { timeout: 15_000, message: `${serial}: the app is still in recents` }).toBeUndefined();
  await expect.poll(async () => (await androidFocusedWindow(serial)).includes(ANDROID_PACKAGE), { timeout: 15_000, message: `${serial}: the app is still on screen` }).toBe(false);
  expect(await run('pidof', ANDROID_PACKAGE), `${serial}: the node must go on running`).toBe(pid);
  return pid;
}

/**
 * The focused window line (`mCurrentFocus=Window{… <package>/<activity>}`) of the display that has
 * one. Asks for the current displays (`dumpsys window displays`; Android 7 lists the focus under
 * `windows` instead), never the whole `dumpsys window`: after any app froze, that dump starts with
 * a "LAST ANR" section holding the focus from the moment of the freeze (C10, 2026-11-08: a launcher
 * ANR made a showing permission dialog read as the launcher). Some phones (Huawei P30) list a
 * virtual display first whose focus is always null, so the first non-null line wins. Another app's
 * "not responding" window is closed first (`closeOtherAppNotResponding`).
 */
export async function androidFocusedWindow(serial: string): Promise<string> {
  const focus = await readFocusedWindow(serial);
  if (!notRespondingProcess(focus)) return focus;
  return await closeOtherAppNotResponding(serial, focus).catch(() => false) ? readFocusedWindow(serial) : focus;
}

async function readFocusedWindow(serial: string): Promise<string> {
  for (const section of ['displays', 'windows']) {
    const { stdout } = await execFileAsync('adb', ['-s', serial, 'shell', 'dumpsys', 'window', section], { timeout: 15_000 });
    const lines = stdout.split('\n').filter((l) => /mCurrentFocus=/.test(l));
    if (lines.length) return (lines.find((l) => !/mCurrentFocus=null/.test(l)) ?? lines[0]!).trim();
  }
  return '';
}
