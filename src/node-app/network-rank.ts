import os from 'node:os';
import { isMobileInterface, isWifiInterface } from './active-network';

/**
 * Which of a phone's networks two phones should meet over (FEAT-15, owner 2026-12-31; spec REQ-CONN-02):
 * a free one before one that costs money. WebRTC tries the pairs of addresses in the order of their
 * priorities, which each phone gives its own addresses and sends along with them (RFC 8445 §5.1.2).
 *
 * werift puts the network Android uses for the internet first. That is right among free networks. But
 * where the internet comes over mobile data, it put mobile data before a Wi-Fi Direct group, or a Wi-Fi
 * network without internet, that both phones are on.
 */

/** Below everything werift gives by itself (65535 for the internet's network, 32767, 16383 for a tunnel). */
export const MOBILE_LOCAL_PREFERENCE = 8_191;

/** An address of the phone as werift knows it: `priority` = kind of address, local preference, component. */
export type RankedAddress = { host: string; type: string; priority: number; relatedAddress?: string };

export const localPreferenceOf = (priority: number): number => Math.floor(priority / 256) % 65_536;

/** The name of the interface that has this address, if the phone tells (some Android versions do not). */
function interfaceOf(address: string, interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): string | undefined {
  const wanted = address.toLowerCase();
  return Object.keys(interfaces).find((name) => interfaces[name]?.some((entry) => entry.address.toLowerCase() === wanted));
}

/** Whether this address of the phone belongs to its Wi-Fi network (not to a Wi-Fi Direct group). */
export function onWifi(address: string, interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>): boolean {
  if (!interfaces) {
    try { interfaces = os.networkInterfaces(); } catch { return false; }
  }
  const name = interfaceOf(address, interfaces);
  return !!name && isWifiInterface(name);
}

/** Whether this address of the phone belongs to its mobile data. */
export function onMobileData(address: string, interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>): boolean {
  if (!interfaces) {
    try { interfaces = os.networkInterfaces(); } catch { return false; }
  }
  const name = interfaceOf(address, interfaces);
  return !!name && isMobileInterface(name);
}

/**
 * Gives an address on mobile data the last place among those of its kind; every other one stays as it
 * is. `earlier` keeps two mobile addresses apart (IPv4 and IPv6), as each needs a priority of its own.
 */
export function rankByCost(address: RankedAddress, earlier: number, interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>): boolean {
  if (address.type !== 'host' || !onMobileData(address.host, interfaces)) return false;
  address.priority += (Math.max(1, MOBILE_LOCAL_PREFERENCE - earlier) - localPreferenceOf(address.priority)) * 256;
  return true;
}
