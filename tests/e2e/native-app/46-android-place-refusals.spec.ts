/**
 * Place refusals, expiry and the map on two real Android phones (docs/testing/journey-coverage.md,
 * J-PLACE-08…12). phone-path/03 checks the same cases on phone-like nodes on the Mac; here the New
 * Room dialog runs in a real WebView and talks to the phone's own Node.js, which publishes at the
 * hub first and passes the hub's answer back. Each refusal is checked on screen, in the hub's list
 * and in the phone node's list (fetched from the page's own origin, which is the phone's node).
 *
 * One hub on the Mac's LAN address (release capacity, never www.iinpublic.com: Places there are
 * public and undeletable), both phones reset once, the parts run in order on the same state:
 *   1. J-PLACE-08: phone 2 with a 3-Friend-mark minimum is told why and gets no dialog; phone 1
 *      creates a Place and its second one is refused, by the hub, through the phone.
 *   2. J-PLACE-09 + 12: phone 2 picks phone 1's name (other case and spacing) and is moved into
 *      phone 1's Place; both phones show the Place's block on the map, in the creators' cell. Four
 *      Mac browsers fill the cell to 5 Places; phone 2's sixth is refused and kept nowhere.
 *   3. J-PLACE-11: phone 1's Place is aged 31 days; the hub and phone 2's node stop listing it, and
 *      phone 2's running app drops it from its list and map, and phone 1 (its creator) still finds it under its own key.
 *   4. J-PLACE-10: the hub is stopped; phone 2's new Place fails with a clear error and nothing is
 *      kept on the phone.
 *
 * Opt-in and destructive: clears IinPublic app data on both phones.
 *   E2E_REAL_ANDROID_PLACE_REFUSALS=1 NATIVE_APP_ANDROID_SERIALS=<serial1>,<serial2> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/46-android-place-refusals.spec.ts
 */
import { test, expect, chromium, type Browser, type Page } from '@playwright/test';
import type { ChildProcess } from 'child_process';
import * as os from 'os';
import {
  closeAndroidUser,
  collectAndroidDiagnostics,
  isAndroidDeviceReady,
  type AndroidUser,
} from './helpers/native-app-android';
import { resolveAndroidMatrixDevices } from './helpers/android-device-config';
import { preparePlacePhones, RELEASE_HUB_LOCATION, setPlaceMinFriendMarks, startReleaseCapacityHub } from './helpers/release-hub';
import {
  clickAppBarAction,
  closeUsers,
  createPlace,
  currentRoomId,
  notification,
  openRoomList,
  openUser,
  returnHome,
  roomRow,
  waitForRoomRow,
  type JourneyUser,
} from '../phone-path/phone-path-helpers';
import { parseAnchorCell } from '../../../src/shared/place-rooms';
import { translated } from '../helpers/translated-ui';

const RUN = process.env.E2E_REAL_ANDROID_PLACE_REFUSALS === '1';
const HUB_PORT = Number(process.env.E2E_PLACE_REFUSALS_HUB_PORT || '9179');
const HUB = `http://127.0.0.1:${HUB_PORT}`;
const DEVICES = resolveAndroidMatrixDevices(process.env.NATIVE_APP_ANDROID_SERIALS || '');
const CATALOGUE_MS = 30_000;
const COORDS = { latitude: RELEASE_HUB_LOCATION.latitude, longitude: RELEASE_HUB_LOCATION.longitude };

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  throw new Error('No LAN IPv4 address found; set NATIVE_APP_ANDROID_HOST.');
}

function roomIdsOf(body: unknown): string[] {
  const rooms = Array.isArray(body) ? body : (body as any)?.chatrooms || (body as any)?.rooms || [];
  return rooms.map((room: any) => String(room?.id || '')).filter((id: string) => id.startsWith('place_'));
}

/** Place ids the hub lists (live Places; with `creatorPub`, that creator's own as well). */
async function hubPlaceIds(creatorPub?: string): Promise<string[]> {
  const query = creatorPub ? `?creatorPub=${encodeURIComponent(creatorPub)}` : '';
  const res = await fetch(`${HUB}/api/chatrooms${query}`).catch(() => undefined);
  return res?.ok ? roomIdsOf(await res.json().catch(() => [])) : [];
}

/** Place ids the phone's own node lists: the WebView's origin is the phone's Node.js. */
async function phonePlaceIds(page: Page, creatorPub?: string): Promise<string[]> {
  const body = await page.evaluate(async (pub) => {
    const query = pub ? `?creatorPub=${encodeURIComponent(pub)}` : '';
    const res = await fetch(`/api/chatrooms${query}`);
    return res.ok ? res.json() : [];
  }, creatorPub ?? '');
  return roomIdsOf(body);
}

/** The hub's own row for a Place. */
async function hubPlaceRow(placeId: string): Promise<{ anchorCell?: string } | undefined> {
  const res = await fetch(`${HUB}/api/chatrooms`).catch(() => undefined);
  if (!res?.ok) return undefined;
  const body = await res.json().catch(() => []);
  const rooms = Array.isArray(body) ? body : body?.chatrooms || body?.rooms || [];
  return rooms.find((room: any) => room?.id === placeId);
}

function signingPub(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.gunService?.getStoredPair?.()?.pub || '');
}

/** Who the hub would introduce in a Place (Places have no hub roster, §3.7). */
async function hubPlaceMembers(placeId: string): Promise<string[]> {
  const res = await fetch(`${HUB}/api/nearby/v3/introductions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ point: COORDS, scope: `place:${placeId}` }),
  }).catch(() => undefined);
  if (!res?.ok) return [];
  const body = await res.json().catch(() => ({})) as { cards?: Array<{ userId?: string }> };
  return (body.cards ?? []).map((card) => String(card.userId || '')).filter(Boolean);
}

/** Fill the New Room dialog and submit, without waiting for a result. */
async function submitNewPlace(page: Page, name: string): Promise<void> {
  // The two phones and four browser creators must exercise the same public cell. Catch a
  // late native GPS fix here, before submitting a request and timing out on a different refusal.
  await expect.poll(() => page.evaluate(() => {
    const location = (window as any).__iinpublic_app?.getApp?.()?.currentLocation;
    return { latitude: location?.latitude, longitude: location?.longitude };
  }), { timeout: 10_000, message: 'the phone must still be at its pinned Place test location' }).toEqual(COORDS);
  await openRoomList(page);
  await clickAppBarAction(page, '#create-custom-chatroom-btn');
  await page.locator('[data-testid="custom-room-name-input"]').fill(name);
  await page.locator('[data-testid="custom-room-submit-btn"]').evaluate((element) => {
    (element as HTMLButtonElement).click();
  });
}

async function openMap(page: Page): Promise<void> {
  await openRoomList(page);
  await clickAppBarAction(page, '#chatroom-map-view-btn');
  await expect(page.locator('#chatroom-map')).toHaveClass(/maplibregl-map/, { timeout: 30_000 });
}

/** J-PLACE-12: the Place's block is drawn, inside the map, at a real spot on screen. */
async function expectPlaceBlockOnMap(page: Page, placeId: string, who: string): Promise<void> {
  await openMap(page);
  const marker = page.locator(`.chatroom-map-marker[data-chatroom-id="${placeId}"]`);
  await expect(marker, `${who}: no block for the Place on the map`).toBeVisible({ timeout: 30_000 });
  const [box, mapBox] = [await marker.boundingBox(), await page.locator('#chatroom-map').boundingBox()];
  expect(box && mapBox, `${who}: block or map has no size`).toBeTruthy();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;
  expect(cx >= mapBox!.x && cx <= mapBox!.x + mapBox!.width && cy >= mapBox!.y && cy <= mapBox!.y + mapBox!.height,
    `${who}: the Place's block is outside the map`).toBe(true);
  await openRoomList(page);
}

test.describe('Two real phones: Place refusals, expiry and the map', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_PLACE_REFUSALS=1 (clears app data on two phones).');
  test.describe.configure({ mode: 'serial' });

  let hub: ChildProcess | undefined;
  const users: AndroidUser[] = [];
  let webBrowser: Browser | undefined;
  const webUsers: JourneyUser[] = [];
  let one: AndroidUser;
  let two: AndroidUser;
  let onePub = '';
  let firstName = '';
  let firstId = '';

  test.beforeAll(async () => {
    test.setTimeout(600_000);
    const ready = [];
    for (const device of DEVICES) if (await isAndroidDeviceReady(device.serial)) ready.push(device);
    if (ready.length < 2) return;
    hub = await startReleaseCapacityHub(HUB_PORT);
    const hubGunUrl = `http://${lanIp()}:${HUB_PORT}/gun`;
    await preparePlacePhones(ready.slice(0, 2).map((device, index) => ({ serial: device.serial, label: `Place Rules ${index + 1}` })), hubGunUrl, users);
    [one, two] = users;
    onePub = await signingPub(one.window);
  });

  test.beforeEach(() => {
    test.skip(users.length < 2, 'Needs two connected phones.');
  });

  test.afterAll(async () => {
    await closeUsers(...webUsers).catch(() => {});
    await webBrowser?.close().catch(() => {});
    for (const user of users) await closeAndroidUser(user).catch(() => {});
    hub?.kill('SIGTERM');
  });

  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    for (const user of users) {
      const diagnostics = await collectAndroidDiagnostics(user.deviceSerial);
      await testInfo.attach(`${user.deviceSerial}-logcat.txt`, { body: Buffer.from(diagnostics.logcat), contentType: 'text/plain' });
      await testInfo.attach(`${user.deviceSerial}-node-stdio.txt`, { body: Buffer.from(diagnostics.nodeStdio), contentType: 'text/plain' });
    }
  });

  test('J-PLACE-08: too few Friend marks, and one Place per person', async () => {
    test.setTimeout(600_000);
    // Phone 2 with a 3-Friend-mark minimum: told why, and the dialog never opens.
    await setPlaceMinFriendMarks(two, 3);
    await openRoomList(two.window);
    await clickAppBarAction(two.window, '#create-custom-chatroom-btn');
    const creditRefusal = await translated(two.window, 'chatroomCreateNeedsCredit', {
      requiredFriends: 3, maximumBlocks: 2, friends: 0, blocks: 0,
    });
    await expect(notification(two.window, creditRefusal)).toBeVisible({ timeout: 30_000 });
    await expect(two.window.locator('[data-testid="custom-room-name-input"]')).toHaveCount(0);
    // Back to no minimum, with the running app's Place catalogue refetched every 30 s, not 10 min.
    await setPlaceMinFriendMarks(two, 0, undefined, { e2e_place_catalogue_ms: String(CATALOGUE_MS) });

    // Phone 1's second Place is refused by the hub, through its node, with the first one's name.
    firstName = `Corner Shop ${Date.now()}`;
    firstId = await createPlace(one.window, firstName);
    await returnHome(one.window);
    await submitNewPlace(one.window, `Second Shop ${Date.now()}`);
    await expect(notification(one.window, await translated(one.window, 'chatroomCreateCreatorLimit', { name: firstName }))).toBeVisible({ timeout: 60_000 });
    expect(await currentRoomId(one.window)).not.toMatch(/^place_/);
    expect(await hubPlaceIds(onePub)).toEqual([firstId]);
    expect(await phonePlaceIds(one.window, onePub)).toEqual([firstId]);
  });

  test('J-PLACE-09 + 12: same name joins the Place, its block is on both maps, a full cell refuses', async () => {
    test.setTimeout(900_000);
    // Phone 2 types phone 1's name in other case and spacing: told it exists, moved into it.
    await submitNewPlace(two.window, `  ${firstName.toUpperCase().replace(' ', '   ')} `);
    const nameTaken = await translated(two.window, 'chatroomCreateNameTaken', { name: firstName });
    // Every notification phone 2 shows while waiting: a sweep-only failure saw none of this one.
    const seen = new Set<string>();
    await expect.poll(async () => {
      for (const text of await two.window.locator('.notification').allTextContents().catch(() => [])) seen.add(text.trim());
      return [...seen].some((text) => text.includes(nameTaken));
    }, { timeout: 60_000, intervals: [250] }).toBe(true).catch(async (err: Error) => {
      throw new Error(`${err.message}\nphone 2 notifications: ${JSON.stringify([...seen])}`
        + `\nphone 2 room: ${await currentRoomId(two.window).catch(() => '?')}`
        + `\nhub Places: ${JSON.stringify(await hubPlaceIds().catch((e: Error) => e.message))}`);
    });
    await expect.poll(() => currentRoomId(two.window), { timeout: 90_000, message: 'phone 2 was not moved into the existing Place' })
      .toBe(firstId);
    expect(await hubPlaceIds()).toEqual([firstId]);

    // J-PLACE-12: the Place is anchored in the creators' cell and both phones draw its block.
    // The anchor is the creator's blurred ~1 km cell (`region_<lat>_<lng>`), so allow a cell or two.
    const row = await hubPlaceRow(firstId);
    const anchor = parseAnchorCell(String(row?.anchorCell || ''));
    expect(anchor, `the hub's Place has no anchor cell: ${JSON.stringify(row)}`).toBeTruthy();
    expect(Math.abs(anchor!.latitude - COORDS.latitude), 'the Place is not anchored near its creator').toBeLessThan(0.03);
    expect(Math.abs(anchor!.longitude - COORDS.longitude), 'the Place is not anchored near its creator').toBeLessThan(0.03);
    await expectPlaceBlockOnMap(two.window, firstId, 'phone 2');
    await returnHome(one.window);
    await expectPlaceBlockOnMap(one.window, firstId, 'phone 1');

    // Four people on Mac browsers (same hub, same cell) fill it to five live Places…
    webBrowser = await chromium.launch({ headless: process.env.PW_HEADED !== '1' });
    for (let i = 0; i < 4; i += 1) {
      // 127.0.0.1, not the LAN address: plain http on a LAN IP has no WebCrypto in Chromium.
      const creator = await openUser(webBrowser, `Cell${i}`, 'hub', { baseUrl: HUB, coords: COORDS });
      webUsers.push(creator);
      await createPlace(creator.page, `Cell Place ${i} ${Date.now()}`);
    }
    await expect.poll(async () => (await hubPlaceIds()).length, { timeout: 60_000 }).toBe(5);
    await closeUsers(...webUsers);
    webUsers.length = 0;

    // …and phone 2's sixth is refused with the reason, and is kept nowhere.
    await returnHome(two.window);
    await submitNewPlace(two.window, `Sixth Place ${Date.now()}`);
    await expect(notification(two.window, await translated(two.window, 'chatroomCreateCellFull', { count: 5 }))).toBeVisible({ timeout: 60_000 });
    expect(await currentRoomId(two.window)).not.toMatch(/^place_/);
    const hubFive = await hubPlaceIds();
    expect(hubFive).toHaveLength(5);
    await expect.poll(async () => (await phonePlaceIds(two.window)).sort(), { timeout: 30_000 }).toEqual([...hubFive].sort());
  });

  test('J-PLACE-11: a Place with no visits for 30 days drops off the other phone\'s list and map', async () => {
    test.setTimeout(600_000);
    await returnHome(one.window);
    await returnHome(two.window);
    await waitForRoomRow(two.window, firstId, 60_000);
    // Let the visits end at the hub first: a heartbeat landing after the backdate is a visit.
    await expect.poll(() => hubPlaceMembers(firstId), { timeout: 60_000 }).toEqual([]);

    // 31 days pass with nobody visiting: on the hub and on both phones' nodes.
    const res = await fetch(`${HUB}/api/test/chatrooms/${encodeURIComponent(firstId)}/backdate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ days: 31 }),
    });
    expect(res.status, 'the hub did not know the Place to backdate').toBe(200);
    for (const user of [one, two]) {
      await user.window.evaluate(async (id) => {
        await fetch(`/api/test/chatrooms/${encodeURIComponent(id)}/backdate`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ days: 31 }),
        }).catch(() => undefined);
      }, firstId);
    }

    await expect.poll(() => hubPlaceIds(), { timeout: 30_000, message: 'the hub still lists the expired Place' }).not.toContain(firstId);
    await expect.poll(() => phonePlaceIds(two.window), { timeout: 60_000, message: 'phone 2 still lists the expired Place' })
      .not.toContain(firstId);
    // Phone 2's app keeps running: it refetches the Place catalogue on a timer (10 min, 30 s here),
    // so the expired Place leaves its list without a restart (found on P30 + C10, 2026-12-01: it
    // used to stay until the app reopened).
    await expect.poll(async () => {
      await openRoomList(two.window);
      return roomRow(two.window, firstId).count();
    }, { timeout: CATALOGUE_MS + 60_000, message: 'phone 2 still shows the expired Place in its list' }).toBe(0);
    await openMap(two.window);
    await expect.poll(
      () => two.window.locator(`.chatroom-map-marker[data-chatroom-id="${firstId}"]`).count(),
      { timeout: 60_000, message: 'phone 2 still shows the expired Place on its map' },
    ).toBe(0);
    await openRoomList(two.window);
    // Its creator still finds it under its own key (one Place per person, for life).
    expect(await phonePlaceIds(one.window, onePub)).toContain(firstId);
  });

  test('J-PLACE-10: hub unreachable while creating → clear error, nothing kept on the phone', async () => {
    test.setTimeout(300_000);
    const before = (await phonePlaceIds(two.window, await signingPub(two.window))).sort();
    hub?.kill('SIGTERM');
    await expect.poll(async () => (await fetch(`${HUB}/health`).then(() => true, () => false)), { timeout: 15_000 }).toBe(false);
    hub = undefined;
    await submitNewPlace(two.window, `Offline Place ${Date.now()}`);
    const failure = await translated(two.window, 'chatroomCreateFailedWithReason');
    await expect(notification(two.window, failure.split('{reason}')[0]!).filter({ hasText: /reach|network/i })).toBeVisible({ timeout: 90_000 });
    expect(await currentRoomId(two.window)).not.toMatch(/^place_/);
    // Nothing new is kept: without the hub the node lists only its own Places (none, here).
    const after = await phonePlaceIds(two.window, await signingPub(two.window));
    expect(after.filter((id) => !before.includes(id)), 'phone 2 kept the refused Place').toEqual([]);
  });
});
