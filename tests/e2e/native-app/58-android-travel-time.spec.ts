/**
 * How long a message and a Talk travel between two real phones, from the tap on Send on one screen
 * to the text on the other, over one network per run (E2E_TRAVEL_MODE):
 *
 *   wifi         both on one Wi-Fi network, local hub
 *   wifi-direct  no hub: the phones make a Wi-Fi Direct group
 *   cellular     both on mobile data (both need a SIM), public hub, a private run-unique room;
 *                they stay out of Nearby, where real people are
 *   mixed        as cellular, but only the first phone named is on mobile data, the other on Wi-Fi
 *
 * Each phone notes the times itself; the difference between their clocks is read over USB (the
 * fastest of many readings, so it is off by at most half of that reading). Messages go both ways in
 * equal numbers, so what is left of that error cancels in the figure for both directions together.
 *
 * Clears the IinPublic data on both phones. Results: test-results/android-measurements/travel-*.json,
 * summarised in docs/testing/android-transport-measurements.md.
 *
 *   E2E_REAL_ANDROID_MEASURE=1 E2E_TRAVEL_MODE=cellular NATIVE_APP_ANDROID_SERIALS=<a>,<b> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/58-android-travel-time.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { completeTalksInAppByAnswerIds, createTagTalkViaEditor, findIncomingTalkIdByTitle } from '../helpers/talk-demo-ui';
import { openConversationViaServer, waitForServerConversationBetween } from '../helpers/conversation-e2e';
import { bootstrapNativeWindow, enterNearbyAt, forceJoinRoom, nearbyListIds } from './helpers/native-app';
import { ANDROID_PACKAGE, closeAndroidUser, collectAndroidDiagnostics, launchAndroidUserViaAdb, readAndroidDeviceMetadata, resetAndroidAppData, wakeAndroidScreen, type AndroidUser } from './helpers/native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Mode = 'wifi' | 'wifi-direct' | 'cellular' | 'mixed';
const RUN = process.env.E2E_REAL_ANDROID_MEASURE === '1';
const MODE = (process.env.E2E_TRAVEL_MODE || 'wifi') as Mode;
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const PUBLIC_HUB = process.env.NATIVE_APP_CELLULAR_HUB?.trim() || 'https://www.iinpublic.com/gun';
/** Per direction. */
const MESSAGES = Number(process.env.E2E_TRAVEL_MESSAGES || '20');
const TALKS = Number(process.env.E2E_TRAVEL_TALKS || '10');
/** Per direction: messages after a pause, when a phone's radio may have gone to sleep. */
const AFTER_PAUSE = Number(process.env.E2E_TRAVEL_AFTER_PAUSE || '2');
const PAUSE_MS = 15_000;
const ARRIVE_TIMEOUT_MS = 30_000;
const HERE = { latitude: 32.7157, longitude: -117.1611, accuracy: 10, timestamp: '2026-12-24T12:00:00.000Z' };

/** Through the public hub, which a phone on mobile data can reach. */
const PUBLIC = MODE === 'cellular' || MODE === 'mixed';
const ON_MOBILE_DATA = MODE === 'cellular' ? SERIALS : MODE === 'mixed' ? SERIALS.slice(0, 1) : [];
/** The radio this phone's messages must go over. */
const radioFor = (serial: string): string => (ON_MOBILE_DATA.includes(serial) ? 'cellular' : MODE === 'mixed' ? 'wifi' : MODE);

process.env.E2E_PORT_OFFSET = String(HUB_GUN_PORT - 8080);

const execFileAsync = promisify(execFile);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Phone = { name: string; serial: string; user: AndroidUser; id: string; page: Page };
/** `reachedMs`: a Talk has reached the other phone's app (its row is drawn a little later). */
type Trip = { from: string; to: string; ms: number | null; reachedMs?: number };

async function adb(serial: string, ...args: string[]): Promise<string> {
  return String((await execFileAsync('adb', ['-s', serial, 'shell', ...args], { timeout: 40_000 })).stdout);
}
const setWifi = (serial: string, on: boolean) => adb(serial, 'svc', 'wifi', on ? 'enable' : 'disable');

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) if (address.family === 'IPv4' && !address.internal) return address.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

/** The phone's addresses by interface: wlan0 (Wi-Fi), p2p… (Wi-Fi Direct), rmnet… (mobile data). */
async function addresses(serial: string): Promise<Record<string, string>> {
  const out = await adb(serial, 'ip', '-o', '-4', 'addr');
  return Object.fromEntries([...out.matchAll(/^\d+:\s+(\S+)\s+inet (\d+\.\d+\.\d+\.\d+)/gm)].map((match) => [match[1]!, match[2]!]).filter(([name]) => name !== 'lo'));
}

const radioOf = (iface: string): string | undefined => (/^p2p/.test(iface) ? 'wifi-direct' : /^wlan/.test(iface) ? 'wifi' : /^(rmnet|ccmni)/.test(iface) ? 'cellular' : undefined);

/** Packets sent and received so far, by radio. */
async function packets(serial: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const line of (await adb(serial, 'cat', '/proc/net/dev').catch(() => '')).split('\n')) {
    const [iface, rest] = line.trim().split(/:\s*/);
    const radio = rest ? radioOf(iface!) : undefined;
    const cols = rest?.split(/\s+/).map(Number);
    if (radio && cols) out[radio] = (out[radio] ?? 0) + cols[1]! + cols[9]!;
  }
  return out;
}

async function ping(serial: string, host: string): Promise<string | null> {
  const out = await adb(serial, 'ping', '-c', '20', '-i', '0.2', '-W', '3', host).catch((error) => String(error?.stdout ?? ''));
  const times = [...out.matchAll(/time=([\d.]+) ms/g)].map((match) => Number(match[1]));
  return times.length ? `${median(times)} ms (${Math.min(...times)}–${Math.max(...times)}, ${times.length} of 20)` : null;
}

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
const quantile = (values: number[], q: number) => sorted(values)[Math.min(values.length - 1, Math.ceil(values.length * q) - 1)]!;
const median = (values: number[]) => { const s = sorted(values); return s.length % 2 ? s[(s.length - 1) / 2]! : Math.round((s[s.length / 2 - 1]! + s[s.length / 2]!) * 5) / 10; };

/** Phone clock minus this computer's, from the fastest of 40 readings; off by at most `errorMs`. */
async function clock(phone: Phone): Promise<{ offsetMs: number; errorMs: number }> {
  let best = { offsetMs: 0, errorMs: Infinity };
  for (let i = 0; i < 40; i += 1) {
    const before = performance.timeOrigin + performance.now();
    const there = await phone.page.evaluate(() => Date.now());
    const after = performance.timeOrigin + performance.now();
    if ((after - before) / 2 < best.errorMs) best = { offsetMs: there - (before + after) / 2, errorMs: (after - before) / 2 };
  }
  return best;
}

/** The page notes when each marked text first shows in the conversation or on the Talks list. */
async function watchArrivals(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: Record<string, number> = (window as any).__travelSeen = {};
    const reached: Record<string, number> = (window as any).__travelReached = {};
    const app = (window as any).__iinpublic_app.getApp();
    const handle = app.handleGraphEvent.bind(app);
    app.handleGraphEvent = (event: any) => { if (event.type === 'talk') reached[String(event.talk?.title)] ??= Date.now(); handle(event); };
    const look = () => {
      for (const element of document.querySelectorAll('#conversation-messages .message-text, #talks-list')) {
        for (const [mark] of (element.textContent ?? '').matchAll(/travel-[a-z]+-\d+-end/g)) seen[mark] ??= Date.now();
      }
    };
    new MutationObserver(look).observe(document.body, { childList: true, characterData: true, subtree: true });
  });
}

/** Sends one, waits until the other phone shows it: its time there minus the time of the tap here. */
async function trip(from: Phone, to: Phone, mark: string, send: (mark: string) => Promise<number>, clocks: Map<string, number>): Promise<Trip> {
  const sentAt = await send(mark);
  const arrivedAt = await to.page.waitForFunction((wanted) => (window as any).__travelSeen[wanted] as number | undefined, mark, { timeout: ARRIVE_TIMEOUT_MS, polling: 100 })
    .then((handle) => handle.jsonValue() as Promise<number>, () => null);
  const since = (at: number) => Math.round((at - clocks.get(to.serial)!) - (sentAt - clocks.get(from.serial)!));
  const reachedAt = await to.page.evaluate((wanted) => (window as any).__travelReached[wanted] as number | undefined, mark);
  return { from: from.name, to: to.name, ms: arrivedAt === null ? null : since(arrivedAt), ...(reachedAt ? { reachedMs: since(reachedAt) } : {}) };
}

const sendMessage = (phone: Phone) => (mark: string): Promise<number> => phone.page.evaluate((text) => {
  const composer = document.querySelector('#conversation-message-input') as HTMLTextAreaElement;
  composer.value = text;
  composer.dispatchEvent(new Event('input', { bubbles: true }));
  const at = Date.now();
  (document.querySelector('#send-conversation-message') as HTMLButtonElement).click();
  return at;
}, mark);

const sendTalk = (phone: Phone, to: Phone) => (mark: string): Promise<number> => phone.page.evaluate(async ({ title, recipient }) => {
  const app = (window as any).__iinpublic_app.getApp();
  const id = String(await (window as any).__iinpublic_new_talk_id());
  const at = Date.now();
  await app.offerTalkForE2e({
    id, type: 'flow', title, language: 'en', authorName: 'Traveler', createdAt: new Date().toISOString(),
    questions: [{ id: 'q1', text: `${title}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: 'No', isIgnore: true, isTerminal: true }] }],
  }, [recipient]);
  return at;
}, { title: mark, recipient: to.id });

function summary(trips: Trip[]) {
  const one = (list: Trip[]) => {
    const times = list.flatMap((entry) => (entry.ms === null ? [] : [entry.ms]));
    return times.length ? { sent: list.length, lost: list.length - times.length, medianMs: median(times), p95Ms: quantile(times, 0.95), minMs: Math.min(...times), maxMs: Math.max(...times) } : { sent: list.length, lost: list.length };
  };
  const ways = [...new Set(trips.map((entry) => `${entry.from} → ${entry.to}`))];
  return { both: one(trips), ...Object.fromEntries(ways.map((way) => [way, one(trips.filter((entry) => `${entry.from} → ${entry.to}` === way))])) };
}

test.describe('Two real phones: travel time', () => {
  test.skip(!RUN || SERIALS.length !== 2, 'Set E2E_REAL_ANDROID_MEASURE=1 and name two phones in NATIVE_APP_ANDROID_SERIALS.');
  const phones: Phone[] = [];
  /** Settings of the phones this run changed: serial, namespace, key, value before. */
  const settingsBefore: Array<[string, string, string, string]> = [];
  const changeSetting = async (serial: string, namespace: 'system' | 'global', key: string, value: string): Promise<void> => {
    const before = (await adb(serial, 'settings', 'get', namespace, key)).trim();
    if (!/^\d+$/.test(before) || before === value) return;
    settingsBefore.push([serial, namespace, key, before]);
    await adb(serial, 'settings', 'put', namespace, key, value);
  };

  test.afterAll(async () => {
    for (const phone of phones) await closeAndroidUser(phone.user);
    for (const serial of SERIALS) {
      await adb(serial, 'am', 'force-stop', ANDROID_PACKAGE).catch(() => '');
      if (ON_MOBILE_DATA.includes(serial)) await setWifi(serial, true).catch(() => '');
    }
    for (const [serial, ...setting] of settingsBefore) await adb(serial, 'settings', 'put', ...setting).catch(() => '');
  });

  test(`a message and a Talk over ${MODE}`, async () => {
    test.setTimeout(1_200_000);
    const hub = PUBLIC ? PUBLIC_HUB : MODE === 'wifi-direct' ? 'http://127.0.0.1:1/gun' : `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
    const runId = `travel-${MODE}-${Date.now()}`;

    // The networks, and nothing left from an earlier run.
    await Promise.all(SERIALS.map(async (serial) => {
      await changeSetting(serial, 'system', 'screen_off_timeout', '1800000');
      if (ON_MOBILE_DATA.includes(serial)) {
        // Huawei turns Wi-Fi on again near a known network when the screen goes on, unless this option is off
        // and the screen was on when Wi-Fi went off (P30, 2026-12-25).
        await changeSetting(serial, 'global', 'wifipro_auto_open_state', '0');
        await wakeAndroidScreen(serial);
        await sleep(2_000);
        await setWifi(serial, false);
        await sleep(12_000);
        await expect.poll(async () => Object.keys(await addresses(serial)).map(radioOf).filter(Boolean).every((radio) => radio === 'cellular')
          && /0% packet loss/.test(await adb(serial, 'ping', '-c', '2', '-W', '5', new URL(hub).hostname).catch(() => '')),
        { timeout: 30_000, intervals: [2_000], message: `${serial} should reach the hub on mobile data, with its Wi-Fi off` }).toBe(true);
      }
      await resetAndroidAppData(serial);
      if (MODE === 'wifi-direct') for (const permission of ['NEARBY_WIFI_DEVICES', 'BLUETOOTH_SCAN', 'BLUETOOTH_ADVERTISE', 'BLUETOOTH_CONNECT']) await adb(serial, 'pm', 'grant', ANDROID_PACKAGE, `android.permission.${permission}`).catch(() => '');
    }));
    const models = await Promise.all(SERIALS.map(async (serial) => ({ ...(await readAndroidDeviceMetadata(serial)), app: (await adb(serial, 'dumpsys', 'package', ANDROID_PACKAGE)).match(/versionName=(\S+)/)?.[1] })));
    phones.push(...await Promise.all(SERIALS.map(async (serial, index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl: hub, deviceSerial: serial, disableLanDiscovery: MODE !== 'wifi', wifiDirectOnly: MODE === 'wifi-direct' });
      const id = await bootstrapNativeWindow(user.window, `Traveler ${index + 1}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000, pinStableLocation: false });
      return { name: String((models[index] as any).model), serial, user, id, page: user.window };
    })));
    const [a, b] = phones as [Phone, Phone];

    // They meet.
    const togetherAt = Date.now();
    if (PUBLIC) {
      for (const phone of phones) expect(await nearbyListIds(phone.page), `${phone.name} should stay out of Nearby`).toEqual([]);
      await Promise.all(phones.map((phone) => forceJoinRoom(phone.page, runId)));
    } else {
      await Promise.all(phones.map((phone) => enterNearbyAt(phone.page, HERE)));
    }
    const linked = (phone: Phone, other: Phone) => phone.page.evaluate(async (id) => (await (window as any).__iinpublic_peer_test?.()?.session?.(id))?.confirmed === true, other.id).catch(() => false);
    await expect.poll(async () => (await Promise.all([linked(a, b), linked(b, a)])).every(Boolean), { timeout: 240_000, intervals: [500], message: 'the phones should be linked' }).toBe(true);
    const linkedMs = Date.now() - togetherAt;
    for (const phone of phones.filter(({ serial }) => ON_MOBILE_DATA.includes(serial))) expect(Object.keys(await addresses(phone.serial)).map(radioOf), `${phone.name} should still be on mobile data only`).not.toContain('wifi');

    // A match, so that they can write to each other.
    const { talkId, talkData } = await createTagTalkViaEditor(a.page, { title: `${runId}-match`, timeoutMs: 90_000 });
    await expect.poll(() => a.page.evaluate((wanted) => (window as any).__iinpublic_app.getApp().deliverPendingBroadcastTalksForE2e(1, { talkIds: [wanted] }).then(() => true, () => false), talkId), { timeout: 60_000 }).toBe(true);
    await expect.poll(() => findIncomingTalkIdByTitle(b.page, talkData.title).catch(() => ''), { timeout: 60_000 }).toBe(talkId);
    await completeTalksInAppByAnswerIds(b.page, [{ talkId, talkData, answerIds: ['a_0_match'], outcome: 'match' }]);
    await Promise.all([waitForServerConversationBetween(a.page, a.id, b.id, 120_000), waitForServerConversationBetween(b.page, b.id, a.id, 120_000)]);
    await Promise.all([openConversationViaServer(a.page, a.id, b.name, b.id), openConversationViaServer(b.page, b.id, a.name, a.id)]);
    await Promise.all(phones.map((phone) => watchArrivals(phone.page)));
    await sleep(10_000); // what they exchange on meeting is done

    const clocks = new Map<string, number>();
    const clockErrors: Record<string, number> = {};
    const setClocks = async (): Promise<number> => {
      let moved = 0;
      for (const phone of phones) {
        const { offsetMs, errorMs } = await clock(phone);
        if (clocks.has(phone.serial)) moved = Math.max(moved, Math.abs(offsetMs - clocks.get(phone.serial)!));
        clocks.set(phone.serial, offsetMs);
        clockErrors[phone.name] = Math.round(errorMs * 10) / 10;
      }
      return Math.round(moved * 10) / 10;
    };
    await setClocks();
    const ways = [[a, b], [b, a]] as const;
    for (const [from, to] of ways) for (let i = 0; i < 2; i += 1) await trip(from, to, `travel-warm-${ways.findIndex((way) => way[0] === from) * 10 + i}-end`, sendMessage(from), clocks);

    const before = await Promise.all(phones.map((phone) => packets(phone.serial)));
    const messages: Trip[] = [];
    for (let i = 0; i < MESSAGES * 2; i += 1) {
      const [from, to] = ways[i % 2]!;
      messages.push(await trip(from, to, `travel-dm-${i}-end`, sendMessage(from), clocks));
      await sleep(400 + Math.random() * 400);
    }
    const after = await Promise.all(phones.map((phone) => packets(phone.serial)));
    const afterPause: Trip[] = [];
    for (let i = 0; i < AFTER_PAUSE * 2; i += 1) {
      const [from, to] = ways[i % 2]!;
      await sleep(PAUSE_MS);
      afterPause.push(await trip(from, to, `travel-pause-${i}-end`, sendMessage(from), clocks));
    }

    // Talks, with the Talks list open on both.
    for (const phone of phones) {
      await phone.page.evaluate(() => (document.querySelector('#back-from-conversation') as HTMLElement).click());
      await expect(phone.page.locator('#back-from-conversation')).toBeHidden({ timeout: 15_000 });
      await phone.page.evaluate(() => (document.querySelector('.nav-btn[data-view="talks"]') as HTMLElement).click());
      await expect(phone.page.locator('#talks-view')).toHaveClass(/active/, { timeout: 15_000 });
    }
    await sleep(1_500);
    const talks: Trip[] = [];
    for (let i = 0; i < TALKS * 2; i += 1) {
      const [from, to] = ways[i % 2]!;
      talks.push(await trip(from, to, `travel-talk-${i}-end`, sendTalk(from, to), clocks));
      await sleep(600 + Math.random() * 400);
    }
    const clockMovedMs = await setClocks();
    const talkReached = summary(talks.map((entry) => ({ ...entry, ms: entry.reachedMs ?? null }))).both;

    // The plain network under it: between the phones, or to the hub where carriers let no phone reach another.
    const address = Object.fromEntries(await Promise.all(phones.map(async (phone) => [phone.name, await addresses(phone.serial)] as const)));
    const direct = PUBLIC ? undefined : Object.entries(address[b.name]!).find(([iface]) => radioOf(iface) === MODE)?.[1];
    const pings = PUBLIC
      ? { [`${a.name} → hub`]: await ping(a.serial, new URL(hub).hostname), [`${b.name} → hub`]: await ping(b.serial, new URL(hub).hostname) }
      : { [`${a.name} → ${b.name}`]: direct ? await ping(a.serial, direct) : null };
    // How the phones reached each other: directly (host, srflx, prflx) or through the relay server; no addresses.
    const links = Object.fromEntries(await Promise.all(phones.map(async (phone) => [phone.name, [...(await collectAndroidDiagnostics(phone.serial)).nodeStdio.matchAll(/\[p2p\] \S+ ((?:connected|path)[^\n]*)/g)].map((match) => match[1]!.trim())] as const)));

    const packetsBy = Object.fromEntries(phones.map((phone, index) => [phone.name, Object.fromEntries(Object.entries(after[index]!).map(([radio, count]) => [radio, count - (before[index]![radio] ?? 0)]))]));
    const result = {
      mode: MODE, at: new Date().toISOString(), phones: models.map(({ model, release, app }: any, index) => ({ model, android: release, app, radio: radioFor(SERIALS[index]!) })), linkedMs,
      message: summary(messages), messageAfterPause: summary(afterPause), talk: summary(talks), talkReached,
      ping: pings, packetsDuringMessages: packetsBy, links, clockErrorMs: clockErrors, clockMovedMs, clocksApartMs: Math.round(clocks.get(a.serial)! - clocks.get(b.serial)!), trips: { messages, afterPause, talks },
    };
    const dir = path.resolve('test-results', 'android-measurements');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `travel-${MODE}-${result.at.replace(/[:.]/g, '-')}.json`), JSON.stringify(result, null, 2));
    const { trips: _trips, ...shown } = result;
    console.log(`[travel] ${JSON.stringify(shown, null, 1)}`);

    expect([...messages, ...afterPause, ...talks].filter((entry) => entry.ms === null), 'everything arrived').toEqual([]);
    for (const phone of phones) {
      const counts = Object.entries(packetsBy[phone.name]!).sort((x, y) => y[1] - x[1]);
      expect(counts[0]?.[0], `${phone.name} used ${JSON.stringify(counts)}`).toBe(radioFor(phone.serial));
    }
  });
});
