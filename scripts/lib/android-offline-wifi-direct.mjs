import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const adb = promisify(execFile);
const adbOptions = { encoding: 'utf8', timeout: 10_000 };
const WIFI_DIRECT_FEATURE = 'feature:android.hardware.wifi.direct';

export async function offlineWifiDirectPhones(devices, runAdb = adb) {
  const eligible = await Promise.all(devices.map(async (device) => {
    try {
      const shell = ['-s', device.serial, 'shell'];
      const { stdout: sdkOutput } = await runAdb('adb', [...shell, 'getprop', 'ro.build.version.sdk'], adbOptions);
      const sdk = Number(sdkOutput.trim());
      // WifiDirectGroupController enables app-selected credentials on Android 10 and later.
      if (!Number.isInteger(sdk) || sdk < 29) return null;

      const { stdout: features } = await runAdb('adb', [...shell, 'pm', 'list', 'features'], adbOptions);
      return features.split(/\r?\n/).some((line) => line.trim() === WIFI_DIRECT_FEATURE) ? device : null;
    } catch {
      return null;
    }
  }));
  return eligible.filter(Boolean);
}

/** Keep the first credential-capable trio free for the offline gate when possible. */
export function mixedReleasePair(serials, eligibleSerials) {
  const trio = eligibleSerials.slice(0, 3);
  const spare = serials.filter((serial) => !trio.includes(serial));
  if (trio.length === 3 && spare.length >= 2) return spare.slice(0, 2);
  return serials.slice(0, 2);
}
