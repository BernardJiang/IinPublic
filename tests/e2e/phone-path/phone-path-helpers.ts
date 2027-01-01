/**
 * Helpers for the phone-path journeys (see ./playwright.config.ts). Each user is a fresh browser
 * context pointed at a phone node's origin (or the hub's, for a plain web user), so every API
 * call takes the same route it takes on a real phone: WebView → embedded node → hub relay.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { injectIdbClear } from '../helpers/clear-database';
import { waitForAppReady } from '../helpers/timing';
import { PHONE_PATH_PORTS, phonePathURL, type PhonePathOrigin } from './phone-path-ports';
import { openCurrentChatroom } from '../helpers/chatroom-nav';

/** A point in central San Diego; every journey user stands within a few hundred metres of it. */
export const JOURNEY_COORDS = { latitude: 32.7157, longitude: -117.1611 } as const;

export type JourneyUser = {
  label: string;
  origin: PhonePathOrigin;
  context: BrowserContext;
  page: Page;
  /** The phone node this user's app runs on (a phone user's, not the hub's). */
  nodeUrl?: string;
  /** Gives the user's phone back: stops a node started for them, or frees the shared one. */
  releasePhone?: () => Promise<void>;
};

/**
 * One person, one phone (OPEN-91 P5): a phone node is a device's one Gun and core, signed in as one
 * owner, so two people must never share one. The first person on `phoneA`/`phoneB` gets that node;
 * anyone opened while it is taken gets a phone node of their own, stopped when they close.
 */
const phoneInUse = new Set<string>();
/** Each shard (E2E_PHONE_PATH_PORT_OFFSET 0/20/40/…) gets its own 40 ports, so shards running side by side never race for one. */
const OWN_PHONE_PORT_BASE = 18300 + 2 * (Number(process.env.E2E_PHONE_PATH_PORT_OFFSET) || 0);
const OWN_PHONE_PORTS = Array.from({ length: 40 }, (_, i) => OWN_PHONE_PORT_BASE + i);
const freeOwnPhonePorts = [...OWN_PHONE_PORTS];

async function takePhone(origin: PhonePathOrigin): Promise<{ url: string; release: () => Promise<void> }> {
  const shared = phonePathURL(origin);
  if (!phoneInUse.has(shared)) {
    phoneInUse.add(shared);
    return { url: shared, release: async () => { phoneInUse.delete(shared); } };
  }
  const port = freeOwnPhonePorts.shift();
  if (port === undefined) throw new Error('no free port for another phone node');
  const node = await startPhoneNode(port, PHONE_PATH_PORTS.hub);
  return {
    url: node.url,
    release: async () => {
      await node.stop();
      freeOwnPhonePorts.push(port);
    },
  };
}

/** Clear the hub and both phone nodes (in-memory graphs and per-run stores). */
export async function resetPhonePath(request: APIRequestContext): Promise<void> {
  for (const origin of Object.keys(PHONE_PATH_PORTS) as PhonePathOrigin[]) {
    const res = await request.post(`${phonePathURL(origin)}/api/test/clear-database`, { timeout: 30_000 });
    expect(res.ok(), `clear-database on ${origin}: ${res.ok() ? '' : await res.text()}`).toBeTruthy();
  }
}

export type OpenUserOptions = {
  coords?: { latitude: number; longitude: number };
  /** Incoming Friend marks needed to create a Place; journeys default to 0 unless testing the gate. */
  placeMinFriendMarks?: number;
  extraQuery?: Record<string, string>;
  /** Open the app from this origin instead (a phone node the spec started itself). */
  baseUrl?: string;
  /** Reuse a browser context (the same WebView storage), e.g. after the phone node restarted. */
  context?: BrowserContext;
  /** The person refused location: no permission and no pinned fix (J-START-04, OPEN-121). */
  denyLocation?: boolean;
  /** A touch-screen phone (finger gestures through CDP touch events, J-ROW-01). */
  touch?: boolean;
  /** Runs in the page before the app's own code. */
  initScript?: (() => void) | string | Array<(() => void) | string>;
  /** Something the browser needs before its first page, such as a clock that is off (wrong-clock.ts). */
  prepare?: (context: BrowserContext) => Promise<void>;
};

/** The phone nodes' device-core secret (scripts/e2e-phone-node.mjs). */
export const PHONE_NODE_CORE_TOKEN = process.env.PHONE_NODE_CORE_TOKEN || 'e2e-phone-path-core-token-0123456789abcdef';

export async function openUser(
  browser: Browser,
  label: string,
  origin: PhonePathOrigin,
  options: OpenUserOptions = {},
): Promise<JourneyUser> {
  const coords = options.coords ?? JOURNEY_COORDS;
  const context = options.context ?? await browser.newContext({
    viewport: { width: 480, height: 900 },
    ...(options.touch ? { hasTouch: true, isMobile: true } : {}),
    ...(options.denyLocation ? {} : {
      geolocation: { latitude: coords.latitude, longitude: coords.longitude, accuracy: 10 },
      permissions: ['geolocation'],
    }),
  });
  await options.prepare?.(context);
  const page = await context.newPage();
  page.on('console', (msg) => {
    if ((msg.type() === 'error' && process.env.PHONE_PATH_CONSOLE === '1') || process.env.PHONE_PATH_CONSOLE === 'all') {
      // eslint-disable-next-line no-console
      console.log(`[${label}] +${Date.now() % 100000} ${msg.text()}`);
    }
  });
  if (process.env.PHONE_PATH_CONSOLE) {
    page.on('response', async (res) => {
      if (res.status() < 400 && !(process.env.PHONE_PATH_TRACE_API === '1' && /\/api\/(chatrooms|active-rooms)/.test(res.url()))) return;
      const body = await res.text().catch(() => '');
      // eslint-disable-next-line no-console
      console.log(`[${label}] +${Date.now() % 100000} ${res.request().method()} ${res.url()} → ${res.status()} ${body.slice(0, 300)}`);
    });
  }
  if (!options.context) await injectIdbClear(page);
  for (const script of [options.initScript ?? []].flat()) await page.addInitScript(script);
  // A phone's page reaches its node's device core with the shell's secret (OPEN-91 P5); the hub
  // page (a browser) keeps the web worker's core.
  if (origin !== 'hub') {
    await page.addInitScript((token) => { (window as any).__IINPUBLIC_LOCAL_NODE_TOKEN__ = token; }, PHONE_NODE_CORE_TOKEN);
  }
  const query = new URLSearchParams({
    e2e_place_min_friends: String(options.placeMinFriendMarks ?? 0),
    ...options.extraQuery,
  });
  const phone = origin !== 'hub' && !options.baseUrl ? await takePhone(origin) : null;
  const baseUrl = options.baseUrl ?? phone?.url ?? phonePathURL(origin);
  await page.goto(`${baseUrl}/?${query.toString()}`);
  await page.waitForLoadState('load');
  await waitForAppReady(page, 60_000);
  if (!options.denyLocation) await pinLocation(page, coords);
  return { label, origin, context, page, ...(origin !== 'hub' ? { nodeUrl: baseUrl } : {}), ...(phone ? { releasePhone: phone.release } : {}) };
}

/** Put the user's GPS fix in place directly, the same as `pinStableE2eLocation` does. */
export async function pinLocation(page: Page, coords: { latitude: number; longitude: number }): Promise<void> {
  await expect.poll(() => page.evaluate(() => Boolean((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id)), { timeout: 30_000 }).toBe(true);
  await page.evaluate(async ({ lat, lng }) => {
    const app = (window as any).__iinpublic_app?.getApp?.();
    const location = { latitude: lat, longitude: lng, accuracy: 10, timestamp: new Date() };
    app.currentLocation = location;
    app.uiManager?.setCurrentLocation?.(location);
    if (app.userService?.updateUserLocation) await app.userService.updateUserLocation(app.currentUser.id, location);
  }, { lat: coords.latitude, lng: coords.longitude });
}

export async function closeUsers(...users: Array<JourneyUser | undefined>): Promise<void> {
  for (const user of users) {
    if (!user) continue;
    // A page that is closing or frozen may never start its own timer. Keep the deadline in the
    // test process so a stuck evaluation cannot prevent context and phone cleanup indefinitely.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        user.page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.({ settle: false })).catch(() => {}),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, 5_000); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    await user.context.close().catch(() => {});
    await user.releasePhone?.().catch(() => {});
  }
}

export function currentRoomId(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentChatroomId || '');
}

export async function openRoomList(page: Page): Promise<void> {
  // Physical WebViews can keep the bottom bar's bounds moving while Nearby presence updates.
  // This journey helper is selecting a view, not testing pointer hit targets, so invoke the real
  // navigation listener without waiting for Playwright's stable-bounding-box condition.
  await page.locator('.nav-btn[data-view="chatrooms"]').evaluate((element) => {
    (element as HTMLButtonElement).click();
  });
  const back = page.locator('#back-to-chatrooms');
  if (await back.isVisible().catch(() => false)) {
    await back.evaluate((element) => (element as HTMLButtonElement).click());
  }
  const listBtn = page.locator('#chatroom-list-view-btn');
  if ((await listBtn.count()) > 0 && (await listBtn.getAttribute('aria-pressed')) !== 'true') {
    await clickAppBarAction(page, '#chatroom-list-view-btn');
  }
  await expect(page.locator('#chatroom-list')).toBeVisible();
}

/**
 * Room moves on the phone path are slow (OPEN-58: an empty room's member read costs the hub
 * ~2.6 s and a Place entry makes four of them), so journeys wait up to a minute for the move to
 * finish and record how long it took in the test's annotations instead of failing on speed.
 */
export const ROOM_MOVE_TIMEOUT_MS = 60_000;

function recordTiming(what: string, startedAt: number): void {
  const ms = Date.now() - startedAt;
  test.info().annotations.push({ type: 'timing', description: `${what}: ${ms} ms` });
  // eslint-disable-next-line no-console
  console.log(`[timing] ${what}: ${ms} ms`);
}

/** Create a Place through the New Room dialog and wait until the creator stands in it. */
/** Click an app-bar action. On a phone-width screen the bar moves lower-priority actions (New
 *  Room, Return Home) into the "…" overflow panel, so open it first when the button is hidden. */
export async function clickAppBarAction(page: Page, selector: string): Promise<void> {
  const button = page.locator(selector);
  if (!(await button.isVisible().catch(() => false))) {
    await page.locator('#app-bar-overflow-btn').evaluate((element) => {
      (element as HTMLButtonElement).click();
    });
    await expect(page.locator('#app-bar-overflow-panel')).toHaveClass(/\bopen\b/);
  }
  await button.evaluate((element) => (element as HTMLButtonElement).click());
}

export async function createPlace(page: Page, name: string): Promise<string> {
  await page.locator('.nav-btn[data-view="chatrooms"]').evaluate((element) => {
    (element as HTMLButtonElement).click();
  });
  await clickAppBarAction(page, '#create-custom-chatroom-btn');
  await page.locator('[data-testid="custom-room-name-input"]').fill(name);
  // A phone node can still have the creator in an earlier Place (the spec before, or a repeat):
  // that one already looks like a Place, so only a different one is the new Place (J-PLACE-09 got
  // the old id half the time and expected Bob to join it).
  const before = await currentRoomId(page);
  const startedAt = Date.now();
  const submit = page.locator('[data-testid="custom-room-submit-btn"]');
  await submit.click();
  // The valid submit handler removes the dialog synchronously. A physical WebView can
  // acknowledge a pointer click without delivering it; retry the same DOM action only
  // while the original form is still visibly open, so a completed submit is never repeated.
  if (new URL(page.url()).searchParams.get('native_platform') === 'android') {
    const retried = await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="custom-room-submit-btn"]');
      if (!button?.isConnected || button.disabled || !button.getClientRects().length) return false;
      button.click();
      return true;
    });
    if (retried) console.log('[place] physical submit did not close the dialog; invoked its DOM click');
  }
  await expect(submit, 'a valid Place submission should close its dialog').toHaveCount(0, { timeout: 5_000 });
  await expect.poll(async () => {
    const room = await currentRoomId(page);
    return /^place_b[a-z2-7]+$/.test(room) && room !== before;
  }, { timeout: ROOM_MOVE_TIMEOUT_MS, message: `creator never entered Place "${name}"` }).toBe(true);
  recordTiming('create Place → creator inside', startedAt);
  return currentRoomId(page);
}

/** The list row for a room, wherever it is listed ("Rooms near you" or "Places near you"). */
export function roomRow(page: Page, roomId: string) {
  return page.locator(`#chatroom-list [data-testid="room-list-row"][data-chatroom-id="${roomId}"]`);
}

/** Wait (re-opening the list, which refetches) until a room's row shows up. */
export async function waitForRoomRow(page: Page, roomId: string, timeoutMs = 45_000): Promise<void> {
  await expect.poll(async () => {
    await openRoomList(page);
    return roomRow(page, roomId).count();
  }, { timeout: timeoutMs, intervals: [1_000, 2_000, 3_000], message: `room ${roomId} never listed` }).toBeGreaterThan(0);
}

export async function enterRoomFromList(page: Page, roomId: string): Promise<void> {
  await waitForRoomRow(page, roomId);
  const startedAt = Date.now();
  await roomRow(page, roomId).first().evaluate((element) => {
    (element as HTMLElement).click();
  });
  await expect.poll(() => currentRoomId(page), { timeout: ROOM_MOVE_TIMEOUT_MS, message: `never entered ${roomId}` }).toBe(roomId);
  recordTiming(`enter ${roomId.slice(0, 12)}… from the list`, startedAt);
}

/** Leave whatever room the user is in and go back to their home (Nearby) room. */
export async function returnHome(page: Page): Promise<void> {
  await page.locator('.nav-btn[data-view="chatrooms"]').evaluate((element) => {
    (element as HTMLButtonElement).click();
  });
  const back = page.locator('#back-to-chatrooms');
  if (await back.isVisible().catch(() => false)) {
    await back.evaluate((element) => (element as HTMLButtonElement).click());
  }
  const startedAt = Date.now();
  await clickAppBarAction(page, '#return-home-btn');
  await expect.poll(() => currentRoomId(page), { timeout: ROOM_MOVE_TIMEOUT_MS }).not.toMatch(/^place_/);
  recordTiming('return home', startedAt);
}

/** Member public keys of a room as the HUB sees them (not the phone's local view). */
export async function hubRoomMembers(request: APIRequestContext, roomId: string, hubUrl = phonePathURL('hub')): Promise<string[]> {
  if (roomId === 'nearby-v3' || roomId.startsWith('place_')) {
    // Nearby and Places are personal lists with no hub roster (§3.7): who the hub would introduce.
    const scope = roomId === 'nearby-v3' ? 'nearby' : `place:${roomId}`;
    const intro = await request.post(`${hubUrl}/api/nearby/v3/introductions`, { data: { point: JOURNEY_COORDS, scope } });
    if (!intro.ok()) return [];
    const body = await intro.json().catch(() => ({})) as { cards?: Array<{ userId?: string }> };
    return (body.cards ?? []).map((card) => String(card.userId || '')).filter(Boolean);
  }
  const res = await request.get(`${hubUrl}/api/chatrooms/${encodeURIComponent(roomId)}/members`);
  if (!res.ok()) return [];
  const body = await res.json().catch(() => ({}));
  const list = Array.isArray(body) ? body : body.members || [];
  return list.map((m: any) => String(m?.id || m?.userId || m?.pub || m)).filter(Boolean);
}

export async function hubListsPlace(request: APIRequestContext, roomId: string, hubUrl = phonePathURL('hub')): Promise<boolean> {
  const res = await request.get(`${hubUrl}/api/chatrooms`);
  if (!res.ok()) return false;
  const body = await res.json().catch(() => ({}));
  const rooms = Array.isArray(body) ? body : body.chatrooms || body.rooms || [];
  return rooms.some((room: any) => room?.id === roomId);
}

export function userId(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || '');
}

/** A member's row in the current room's member list. */
export function memberItem(page: Page, memberId: string) {
  return page.locator(`#chatroom-members-list .chatroom-member-item[data-user-id="${memberId}"]`);
}

/** Room ids in the hub's own "rooms with people" list (`/api/active-rooms`, what the list shows). */
export async function hubActiveRoomIds(request: APIRequestContext, near = JOURNEY_COORDS, hubUrl = phonePathURL('hub')): Promise<string[]> {
  const res = await request.get(`${hubUrl}/api/active-rooms?lat=${near.latitude}&lng=${near.longitude}&limit=50`);
  if (!res.ok()) return [];
  const body = await res.json().catch(() => ({}));
  return (body.rooms || []).map((room: any) => String(room?.roomId || ''));
}

export function stageName(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.stageName || '');
}

/** Open the room the user is in (its member list) from the room list. */
export async function openCurrentRoom(page: Page): Promise<void> {
  await openRoomList(page);
  await openCurrentChatroom(page);
  await expect(page.locator('#chatroom-members-list')).toBeVisible();
}

/** A notification banner whose text matches. */
export function notification(page: Page, text: string | RegExp) {
  return page.locator('.notification', { hasText: text });
}

/** Room ids a node lists at `GET /api/chatrooms` (Places are listed only while live). */
export async function listedRoomIds(request: APIRequestContext, baseUrl: string, creatorPub?: string): Promise<string[]> {
  const query = creatorPub ? `?creatorPub=${encodeURIComponent(creatorPub)}` : '';
  const res = await request.get(`${baseUrl}/api/chatrooms${query}`, { timeout: 20_000 });
  if (!res.ok()) return [];
  const body = await res.json().catch(() => []);
  const rooms = Array.isArray(body) ? body : body.chatrooms || body.rooms || [];
  return rooms.map((room: any) => String(room?.id || '')).filter(Boolean);
}

/** Age a Place `days` into the past on the hub and on both phone nodes (E2E-only endpoint). */
export async function backdatePlace(request: APIRequestContext, roomId: string, days: number): Promise<void> {
  let found = false;
  for (const origin of Object.keys(PHONE_PATH_PORTS) as PhonePathOrigin[]) {
    const res = await request.post(`${phonePathURL(origin)}/api/test/chatrooms/${encodeURIComponent(roomId)}/backdate`, {
      data: { days },
      timeout: 20_000,
    });
    expect([200, 404], `backdate on ${origin}`).toContain(res.status());
    if (origin === 'hub') found = res.status() === 200;
  }
  expect(found, 'the hub did not know the Place to backdate').toBe(true);
}

/**
 * A spec phone node's data folder: fixed per name and port under $TMPDIR/iinpublic-e2e-phone and
 * wiped here, so a killed run leaves nothing new behind (owner rule 2026-11-27: no mkdtemp).
 */
export function specDataDir(name: string, port: number): string {
  const dir = path.join(os.tmpdir(), 'iinpublic-e2e-phone', `${name}-${port}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export type SpecPhoneNode = {
  url: string;
  stop: () => Promise<void>;
  /** The node dies at once (SIGKILL, no shutdown work), like a crash or the OS killing the app. */
  kill: () => Promise<void>;
};

/**
 * Start a phone node of the spec's own (scripts/e2e-phone-node.mjs) on `port`, relaying to the hub
 * on `hubPort`. With `dataDir`, its data survives `stop()`, so starting it again is an app restart.
 */
/** Whether nothing listens on this port, on loopback or on all addresses. */
async function portIsFree(port: number): Promise<boolean> {
  const tryListen = (host: string) => new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
  return (await tryListen('127.0.0.1')) && (await tryListen('::'));
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Start a phone node the spec owns. `root` runs another checkout's build instead (its own
 * scripts/e2e-phone-node.mjs and dist/), e.g. a released version for a mixed-version journey.
 */
export async function startPhoneNode(requestedPort: number, hubPort: number, dataDir?: string, root?: string, extraEnv: Record<string, string> = {}): Promise<SpecPhoneNode> {
  const repoRoot = root ?? path.resolve(__dirname, '..', '..', '..');
  // A fixed port can be held by something outside the suite (an adb forward to a test phone, a
  // node left by a killed run): the node then died with EADDRINUSE as "exit 7" (2026-11-07).
  // Callers use `url`, so a free port serves as well.
  let port = requestedPort;
  if (!(await portIsFree(port))) {
    port = await freePort();
    console.warn(`[phone-path] port ${requestedPort} is in use; starting the phone node on ${port}`);
  }
  const logs = process.env.PHONE_PATH_SERVER_LOGS === '1';
  const child: ChildProcess = spawn(process.execPath, ['scripts/e2e-phone-node.mjs', String(port), String(hubPort)], {
    cwd: repoRoot,
    env: { ...process.env, ...extraEnv, ...(dataDir ? { PHONE_NODE_DATA_DIR: dataDir } : {}) },
    stdio: logs ? 'inherit' : ['ignore', 'ignore', 'pipe'],
  });
  let stderrTail = '';
  child.stderr?.on('data', (chunk: Buffer) => { stderrTail = (stderrTail + chunk.toString()).slice(-2_000); });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    const up = await fetch(`${url}/health`).then((res) => res.ok).catch(() => false);
    if (up) break;
    if (child.exitCode != null || Date.now() > deadline) {
      child.kill('SIGKILL');
      throw new Error(`phone node on ${port} did not start (exit ${child.exitCode})${stderrTail ? `:\n${stderrTail.trim().split('\n').slice(-8).join('\n')}` : ''}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const end = async (signal: NodeJS.Signals) => {
    if (child.exitCode != null) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill(signal);
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    if (child.exitCode == null) child.kill('SIGKILL');
    // The port must be free before the node is started again.
    for (let i = 0; i < 40 && await fetch(`${url}/health`).then(() => true).catch(() => false); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  };
  // SIGUSR2: scripts/e2e-phone-node.mjs SIGKILLs the node itself, then exits.
  return { url, stop: () => end('SIGTERM'), kill: () => end('SIGUSR2') };
}
