import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const adb = promisify(execFile);
const adbOptions = { encoding: 'utf8', timeout: 10_000 };
const WIFI_DIRECT_FEATURE = 'feature:android.hardware.wifi.direct';

/** Probe once per phone, retaining SDK evidence even if the Wi-Fi feature query fails. */
export async function androidPhoneCapabilities(devices, runAdb = adb) {
  return Promise.all(devices.map(async (device) => {
    const shell = ['-s', device.serial, 'shell'];
    let sdk = null;
    let wifiDirect = false;
    let testWebView = false;
    try {
      const { stdout: sdkOutput } = await runAdb('adb', [...shell, 'getprop', 'ro.build.version.sdk'], adbOptions);
      const parsed = Number(sdkOutput.trim());
      if (Number.isInteger(parsed) && parsed > 0) sdk = parsed;
      // WifiDirectGroupController enables app-selected credentials on Android 10 and later.
      if (sdk !== null && sdk >= 29) {
        const { stdout: features } = await runAdb('adb', [...shell, 'pm', 'list', 'features'], adbOptions);
        wifiDirect = features.split(/\r?\n/).some((line) => line.trim() === WIFI_DIRECT_FEATURE);
        // The PRITOM M10 runs our page in WebView Dev. Some minutes after its screen goes off, its
        // clean-up stops that package, and Android kills every app using it: ours came back after
        // 8 minutes ("stop com.google.android.webview.dev due to lock screen", 2026-12-24).
        const { stdout: webView } = await runAdb('adb', [...shell, 'dumpsys', 'webviewupdate'], adbOptions);
        testWebView = /Current WebView package[^\n]*\(com\.google\.android\.webview\.(?:dev|beta|canary),/.test(webView);
      }
    } catch {
      // An unreadable capability excludes this phone from gates which require that capability.
    }
    return { device, sdk, wifiDirect, testWebView };
  }));
}

export async function offlineWifiDirectPhones(devices, runAdb = adb) {
  return (await androidPhoneCapabilities(devices, runAdb)).filter((entry) => entry.wifiDirect).map((entry) => entry.device);
}

/** Keep the first credential-capable trio free for the offline gate when possible. */
export function mixedReleasePair(serials, eligibleSerials) {
  const trio = eligibleSerials.slice(0, 3);
  const spare = serials.filter((serial) => !trio.includes(serial));
  if (trio.length === 3 && spare.length >= 2) return spare.slice(0, 2);
  return serials.slice(0, 2);
}

/** A group can outlive its app process, including on a phone outside the next Nearby trio. */
export async function clearStaleWifiDirectGroup(serial, runAdb = adb) {
  const shell = async (...args) => (await runAdb('adb', ['-s', serial, 'shell', ...args], adbOptions)).stdout;
  const hasGroup = async () => /groupFormed: true/.test(await shell('dumpsys', 'wifip2p'));
  if (!await hasGroup()) return false;
  try {
    // With its screen off the PRITOM M10 has no background scan ("PNO is not available") and
    // looked for its saved network only after 3 min 20 s (2026-12-21).
    await shell('input', 'keyevent', 'KEYCODE_WAKEUP').catch(() => '');
    await shell('svc', 'wifi', 'disable');
    const deadline = Date.now() + 15_000;
    while (await hasGroup()) {
      if (Date.now() >= deadline) throw new Error(`${serial}: stale Wi-Fi Direct group did not close`);
      await delay(500);
    }
  } finally {
    await shell('svc', 'wifi', 'enable');
  }
  const deadline = Date.now() + 45_000;
  while (!/inet \d/.test(await shell('ip', '-4', 'addr', 'show', 'wlan0'))) {
    if (Date.now() >= deadline) throw new Error(`${serial}: Wi-Fi did not reconnect after clearing the group`);
    await delay(1_000);
  }
  return true;
}

/** The LAN journeys reach an IPv4 test host. Restore Wi-Fi left off by an interrupted run. */
export async function ensureAndroidWifiLan(serial, runAdb = adb) {
  const shell = async (...args) => (await runAdb('adb', ['-s', serial, 'shell', ...args], adbOptions)).stdout;
  const hasAddress = async () => /inet \d/.test(await shell('ip', '-4', 'addr', 'show', 'wlan0').catch(() => ''));
  if (await hasAddress()) return false;
  await shell('input', 'keyevent', 'KEYCODE_WAKEUP').catch(() => ''); // a sleeping phone may not scan
  const enabled = (await shell('settings', 'get', 'global', 'wifi_on').catch(() => '')).trim() === '1';
  if (enabled) {
    // A stopped offline group may have left Wi-Fi enabled but without an associated LAN.
    // Restart it once so Android can reconnect to its existing saved network.
    try {
      await shell('svc', 'wifi', 'disable');
    } finally {
      await shell('svc', 'wifi', 'enable');
    }
  } else {
    await shell('svc', 'wifi', 'enable');
  }
  const deadline = Date.now() + 45_000;
  while (!await hasAddress()) {
    if (Date.now() >= deadline) throw new Error(`${serial}: Wi-Fi has no IPv4 address after recovery; reconnect its saved test LAN network`);
    await delay(1_000);
  }
  return true;
}
