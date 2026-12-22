/**
 * A hub with the release chatroom capacity on the Mac's LAN address, and phones prepared to create
 * Places against it, configured like the release hub. A fresh install has no contacts, so the contact minimum
 * for creating a Place is lifted through the E2E query parameter. Used by native-app/33 and /38.
 */
import { expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'child_process';
import * as path from 'path';
import { bootstrapNativeWindow, enterNearbyAt } from './native-app';
import { launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './native-app-android';
import { waitForAppReady } from '../../helpers/timing';
import { currentRoomId } from '../../phone-path/phone-path-helpers';

const repoRoot = path.resolve(__dirname, '..', '..', '..', '..');
export const RELEASE_HUB_LOCATION = { latitude: 32.7157, longitude: -117.1611, accuracy: 10 };

export async function startReleaseCapacityHub(port: number, options: { nearbyLeaseControl?: boolean } = {}): Promise<ChildProcess> {
  // Fresh identities have no Friend marks. The hub enforces the Place rule (a phone's node publishes
  // there first), so lower it here; `preparePlacePhone` lowers the page's copy to match.
  const env = {
    ...process.env,
    E2E_GUN_MEMORY_ONLY: '1',
    E2E_NEARBY_LEASE_CONTROL: options.nearbyLeaseControl ? '1' : '0',
    PORT: String(port),
    PLACE_CREATE_MIN_FRIEND_MARKS: '0',
  };
  delete env.CHATROOM_MAX_CAPACITY;
  delete env.CHATROOM_ENABLE_FIFO;
  const hub = spawn(process.execPath, [path.join(repoRoot, 'dist', 'server', 'server', 'index.js')], { cwd: repoRoot, env, stdio: 'ignore' });
  await expect.poll(async () => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/health`)).ok;
    } catch {
      return false;
    }
  }, { timeout: 60_000, message: 'release-capacity hub did not start' }).toBe(true);
  return hub;
}

/** Reload the WebView with the page's Friend-mark minimum for a new Place set to `marks`, and put
 *  the GPS fix back. The hub keeps its own rule (lowered to 0 in `startReleaseCapacityHub`). */
export async function setPlaceMinFriendMarks(
  user: AndroidUser, marks: number, location = RELEASE_HUB_LOCATION, extraQuery: Record<string, string> = {},
): Promise<void> {
  // Wait for the reload itself before probing the page: a probe during the navigation throws
  // "Execution context was destroyed", which ends the poll instead of retrying it.
  await Promise.all([
    // The reload's own load event: the URL may already carry this value (a second call).
    user.window.waitForEvent('load', { timeout: 60_000 }),
    user.window.evaluate(({ value, extra }) => {
      const url = new URL(window.location.href);
      url.searchParams.set('e2e_place_min_friends', String(value));
      for (const [key, v] of Object.entries(extra)) url.searchParams.set(key, v);
      window.location.replace(url.toString());
    }, { value: marks, extra: extraQuery }).catch(() => undefined),
  ]);
  await user.window.waitForLoadState('domcontentloaded');
  await waitForAppReady(user.window, 150_000);
  await user.window.evaluate(async (location) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    await app.updateLocationAndMaybeSwitch({ ...location, timestamp: new Date() });
  }, location);
  await expect.poll(() => currentRoomId(user.window), { timeout: 60_000 }).toMatch(/^nearby-v3$/);
}

/** Confirm the phone's location the way a GPS fix does, then let the WebView reload with the
 *  Friend-mark minimum lifted (a fresh install has no reputation; the gate has its own spec). */
export async function preparePlacePhone(user: AndroidUser, label: string, location = RELEASE_HUB_LOCATION, needsPlaceCredit = true): Promise<void> {
  await bootstrapNativeWindow(user.window, label, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000, pinStableLocation: false });
  if (needsPlaceCredit) await setPlaceMinFriendMarks(user, 0, location);
  else await enterNearbyAt(user.window, { ...location, timestamp: new Date() });
}

/** Prepare independent phones concurrently, preserving their order and retaining successful
 * launches for the caller's diagnostics and teardown even if another phone fails. */
export async function preparePlacePhones(
  devices: readonly { serial: string; label: string }[], hubGunUrl: string, users: Array<AndroidUser | undefined>,
  { needsPlaceCredit = true } = {},
): Promise<void> {
  const launched: AndroidUser[] = [];
  const results = await Promise.allSettled(devices.map(async ({ serial, label }, index) => {
    await resetAndroidAppData(serial);
    const user = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serial, disableLanDiscovery: true });
    launched[index] = user;
    await preparePlacePhone(user, label, RELEASE_HUB_LOCATION, needsPlaceCredit);
  }));
  users.push(...launched.filter(Boolean));
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}
