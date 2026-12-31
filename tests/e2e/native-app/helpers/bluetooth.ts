import { execFile } from 'child_process';
import { promisify } from 'util';
import { expect } from '@playwright/test';
import { wakeAndroidScreen } from './native-app-android';

const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await promisify(execFile)('adb', ['-s', serial, 'shell', ...args], { timeout: 20_000 })).stdout).replace(/\r/g, '');

/**
 * Bluetooth off and on again. An adapter that was on for days can hold scans of apps that were killed: Android goes on
 * counting them, and the phone may advertise and see nobody. `leaveOff`: only off.
 */
export async function restartBluetooth(serial: string, sdk: number, options: { leaveOff?: boolean } = {}): Promise<void> {
  const state = async (): Promise<string> => (await adb(serial, 'dumpsys', 'bluetooth_manager').catch(() => ''))
    .match(/^\s*state:\s*(\w+)\s*$/m)?.[1] ?? '';
  const toggleQuickSettings = async (): Promise<void> => {
    await wakeAndroidScreen(serial);
    await adb(serial, 'cmd', 'statusbar', 'expand-settings');
    await adb(serial, 'uiautomator', 'dump', '/sdcard/iinpublic-bt-ui.xml');
    const xml = await adb(serial, 'cat', '/sdcard/iinpublic-bt-ui.xml');
    const tile = xml.match(/<node\b[^>]*content-desc="Bluetooth[.,][^"]*"[^>]*clickable="true"[^>]*>/)?.[0];
    const bounds = tile?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!bounds) throw new Error(`${serial}: Bluetooth quick-settings tile unavailable`);
    const [left, top, right, bottom] = bounds.slice(1).map(Number);
    // EMUI splits the tile into a toggle on the left and a settings link on the right.
    await adb(serial, 'input', 'tap', String(Math.round(left + (right - left) / 4)), String(Math.round((top + bottom) / 2)));
  };
  const setState = async (enabled: boolean): Promise<void> => {
    const expected = enabled ? 'ON' : 'OFF';
    const current = await state();
    if (current === expected) return;
    const action = enabled ? 'enable' : 'disable';
    if (enabled || !['BLE_ON', 'TURNING_OFF', 'BLE_TURNING_OFF'].includes(current)) {
      if (sdk >= 33) await adb(serial, 'cmd', 'bluetooth_manager', action).catch(toggleQuickSettings);
      // Android 10's svc bluetooth can return successfully without changing the adapter.
      else await toggleQuickSettings().catch(() => adb(serial, 'svc', 'bluetooth', action));
    }
    await expect.poll(state, { timeout: 20_000, message: `${serial} Bluetooth should be ${expected}` }).toBe(expected);
  };
  const scanAlways = (await adb(serial, 'settings', 'get', 'global', 'ble_scan_always_enabled')).trim();
  try {
    // Location scanning can keep the radio in BLE_ON even when the Bluetooth switch is off.
    // Temporarily disable it so the scanner really stops, then restore the device's preference.
    await adb(serial, 'settings', 'put', 'global', 'ble_scan_always_enabled', '0');
    await setState(false);
    if (!options.leaveOff) await setState(true);
  } finally {
    if (scanAlways === 'null') await adb(serial, 'settings', 'delete', 'global', 'ble_scan_always_enabled');
    else await adb(serial, 'settings', 'put', 'global', 'ble_scan_always_enabled', scanAlways);
    await adb(serial, 'cmd', 'statusbar', 'collapse').catch(() => '');
    await adb(serial, 'rm', '-f', '/sdcard/iinpublic-bt-ui.xml').catch(() => '');
  }
}
