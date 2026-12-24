/**
 * A phone started with `--ez stay_out_of_nearby true` is met by nobody. The mobile-data tests run on
 * www.iinpublic.com that way: on 2026-12-24 both test phones kept matching with a real person there.
 * Two phones on a hub of their own, at the same spot; only one is started with the switch. The browser
 * version, with a private room, is stage3/85.
 *
 * Opt-in and destructive (clears IinPublic app data on both phones):
 *   E2E_REAL_ANDROID_STAY_OUT=1 NATIVE_APP_ANDROID_SERIALS=<serial1>,<serial2> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/57-android-stays-out-of-nearby.spec.ts
 */
import { test, expect } from '@playwright/test';
import type { ChildProcess } from 'child_process';
import * as os from 'os';
import { closeAndroidUser, isLocalTestHub, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser } from './helpers/native-app-android';
import { resolveAndroidMatrixDevices } from './helpers/android-device-config';
import { bootstrapNativeWindow, nearbyListIds } from './helpers/native-app';
import { RELEASE_HUB_LOCATION, startReleaseCapacityHub } from './helpers/release-hub';

/* eslint-disable @typescript-eslint/no-explicit-any */
const RUN = process.env.E2E_REAL_ANDROID_STAY_OUT === '1';
const HUB_PORT = Number(process.env.E2E_STAY_OUT_HUB_PORT || '9185');
const DEVICES = resolveAndroidMatrixDevices(process.env.NATIVE_APP_ANDROID_SERIALS || '').slice(0, 2);

function lanIp(): string {
  const address = process.env.NATIVE_APP_ANDROID_HOST
    || Object.values(os.networkInterfaces()).flat().find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address;
  if (!address) throw new Error('No LAN IPv4 address found; set NATIVE_APP_ANDROID_HOST.');
  return address;
}

/** Who the hub would introduce to somebody at the phones' spot. */
async function introducedByHub(): Promise<string[]> {
  const res = await fetch(`http://127.0.0.1:${HUB_PORT}/api/nearby/v3/introductions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ point: { latitude: RELEASE_HUB_LOCATION.latitude, longitude: RELEASE_HUB_LOCATION.longitude } }),
  });
  const body = await res.json() as { cards?: Array<{ userId?: string }> };
  return (body.cards ?? []).map((card) => String(card.userId));
}

test('only the public hub makes a test phone stay out of Nearby by itself', () => {
  for (const hub of ['http://127.0.0.1:9179/gun', 'http://192.168.10.2:9078/gun', 'http://10.0.0.5:8080/gun', 'http://172.20.1.1:8080/gun', 'http://localhost:8080/gun']) {
    expect(isLocalTestHub(hub), hub).toBe(true);
  }
  for (const hub of ['https://www.iinpublic.com/gun', 'http://172.40.1.1/gun', 'https://192.168.example.com/gun', 'https://10.example.com/gun']) {
    expect(isLocalTestHub(hub), hub).toBe(false);
  }
});

test.describe('A phone kept out of Nearby', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_STAY_OUT=1 to run this on two real phones.');
  test.skip(DEVICES.length < 2, 'NATIVE_APP_ANDROID_SERIALS names two phones.');
  let hub: ChildProcess | undefined;
  const users: AndroidUser[] = [];
  test.afterAll(async () => {
    for (const user of users) await closeAndroidUser(user);
    hub?.kill();
  });

  test('the hub introduces the other phone, never this one', async () => {
    test.setTimeout(300_000);
    hub = await startReleaseCapacityHub(HUB_PORT);
    const [hidden, seen] = await Promise.all(DEVICES.map(async (device, index) => {
      await resetAndroidAppData(device.serial);
      const user = await launchAndroidUserViaAdb({
        hubGunUrl: `http://${lanIp()}:${HUB_PORT}/gun`, deviceSerial: device.serial, disableLanDiscovery: true, stayOutOfNearby: index === 0,
      });
      users.push(user);
      const id = await bootstrapNativeWindow(user.window, index ? 'seen-phone' : 'hidden-phone', {
        waitForSupportGreeting: false, readinessTimeoutMs: 150_000, pinStableLocation: false,
      });
      // The same fix a GPS would give, on both.
      await user.window.evaluate((point) => (window as any).__iinpublic_app.getApp().updateLocationAndMaybeSwitch({ ...point, timestamp: new Date() }), RELEASE_HUB_LOCATION);
      return { user, id };
    }));

    await expect.poll(introducedByHub, { timeout: 60_000, message: 'the hub should introduce the phone that is in Nearby' }).toContain(seen!.id);
    // Long enough for several searches (one every few seconds while a list is empty).
    await seen!.user.window.waitForTimeout(20_000);
    expect(await introducedByHub()).toEqual([seen!.id]);
    expect(await nearbyListIds(hidden!.user.window)).toEqual([]);
    expect(await nearbyListIds(seen!.user.window)).toEqual([]);
  });
});
