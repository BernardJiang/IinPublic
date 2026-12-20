import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const adb = promisify(execFile);
const adbOptions = { encoding: 'utf8', timeout: 10_000 };
const WIFI_DIRECT_FEATURE = 'feature:android.hardware.wifi.direct';

/** Probe once per phone, retaining SDK evidence even if the Wi-Fi feature query fails. */
export async function androidPhoneCapabilities(devices, runAdb = adb) {
  return Promise.all(devices.map(async (device) => {
    const shell = ['-s', device.serial, 'shell'];
    let sdk = null;
    let wifiDirect = false;
    try {
      const { stdout: sdkOutput } = await runAdb('adb', [...shell, 'getprop', 'ro.build.version.sdk'], adbOptions);
      const parsed = Number(sdkOutput.trim());
      if (Number.isInteger(parsed) && parsed > 0) sdk = parsed;
      // WifiDirectGroupController enables app-selected credentials on Android 10 and later.
      if (sdk !== null && sdk >= 29) {
        const { stdout: features } = await runAdb('adb', [...shell, 'pm', 'list', 'features'], adbOptions);
        wifiDirect = features.split(/\r?\n/).some((line) => line.trim() === WIFI_DIRECT_FEATURE);
      }
    } catch {
      // An unreadable capability excludes this phone from gates which require that capability.
    }
    return { device, sdk, wifiDirect };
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
