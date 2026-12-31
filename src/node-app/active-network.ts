import os from 'node:os';

/** The network this device reaches the internet over, as far as its interfaces say. */
export type ActiveNetwork = 'wifi' | 'cellular' | 'other' | null;

const WIFI = /^(wlan|wifi|swlan)\d*$/i;
const CELLULAR = /^(rmnet|ccmni|pdp|seth_lte|v4-rmnet|wwan|rmnet_data|r_rmnet)/i;

export const isMobileInterface = (name: string): boolean => CELLULAR.test(name);
export const isWifiInterface = (name: string): boolean => WIFI.test(name);

/**
 * Wi-Fi first, as Android routes over it when both are up; Wi-Fi Direct (`p2p-…`) is neither. Any
 * other interface (a desktop's `en0`, `eth0`) is 'other', which no switch governs; null = offline.
 */
export function activeNetworkOf(interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>): ActiveNetwork {
  if (!interfaces) {
    // Some Android versions refuse the interface list (EACCES): then no switch can be told apart.
    try { interfaces = os.networkInterfaces(); } catch { return 'other'; }
  }
  let cellular = false;
  let other = false;
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (!addresses?.some((address) => !address.internal)) continue;
    if (/^p2p/i.test(name)) continue;
    if (WIFI.test(name)) return 'wifi';
    if (CELLULAR.test(name)) cellular = true;
    else other = true;
  }
  return cellular ? 'cellular' : other ? 'other' : null;
}
