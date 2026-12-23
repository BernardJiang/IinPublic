/**
 * Measurement on real phones (D10): browser users (1,000 Talks a day each at most) send many Talks
 * to every named phone over graph links. Then each phone's app is opened after a force stop and with
 * its node still running, and the times until it can be used are read. Every Talk must be on every
 * phone, before and after. `-g reopens` measures only the second part, on what the phones hold.
 *
 * Destructive: the first part clears the IinPublic app data on every named phone. Results go to
 * test-results/android-measurements/large-profile-<part>-<time>.json.
 *
 *   E2E_REAL_ANDROID_MEASURE=1 E2E_LARGE_PROFILE_TALKS=1300 NATIVE_APP_ANDROID_SERIALS=<s1>,<s2> \
 *     npx playwright test --config tests/e2e/native-app/playwright.config.ts tests/e2e/native-app/51-android-large-profile.spec.ts
 */
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { bootstrapBrowserUserOnOrigin, bootstrapNativeWindow } from './helpers/native-app';
import {
  ANDROID_MAIN_ACTIVITY, ANDROID_PACKAGE, androidFocusedWindow, closeAndroidUser, isAndroidDeviceReady,
  launchAndroidUserViaAdb, readAndroidDeviceMetadata, resetAndroidAppData, wakeAndroidScreen, type AndroidUser,
} from './helpers/native-app-android';

const execFileAsync = promisify(execFile);
const RUN = process.env.E2E_REAL_ANDROID_MEASURE === '1';
const SERIALS = String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);
const TALKS = Number(process.env.E2E_LARGE_PROFILE_TALKS || '1300');
const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const WEB_PORT = HUB_GUN_PORT - 8080 + 3001;
const ROUNDS = Number(process.env.E2E_LARGE_PROFILE_ROUNDS || '3');
const BATCH = 50;
const PER_SENDER = 700;
process.env.E2E_PORT_OFFSET = String(HUB_GUN_PORT - 8080);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 30_000, maxBuffer: 32 * 1024 * 1024 })).stdout).trim();

function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

/** Evaluates in the app's page over plain DevTools: Playwright's attach adds up to 15 s on old WebViews. */
async function evaluateRaw(serial: string, port: number, expression: string, timeoutMs = 30_000): Promise<any> {
  const pid = (await adb(serial, 'shell', 'pidof', ANDROID_PACKAGE).catch(() => '')).split(/\s+/)[0];
  if (!pid) return null;
  await adb(serial, 'forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3_000) })).json() as any[];
  const target = pages.find((page) => page.type === 'page' && String(page.url).startsWith('http://127.0.0.1:8088/'));
  if (!target) return null;
  const socket = new (globalThis as any).WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('DevTools refused')); });
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DevTools did not answer')), timeoutMs);
      socket.onmessage = (event: any) => {
        const message = JSON.parse(event.data);
        if (message.id === 1) { clearTimeout(timer); resolve(message.result?.result?.value ?? null); }
      };
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  } finally {
    socket.close();
  }
}

/** The page's own milestones, on the phone's clock, then a tap on Talks until its first row is drawn. */
const MILESTONES = `(async () => {
  const app = window.__iinpublic_app?.getApp?.();
  const phases = window.__iinpublicStartupMetrics?.phases ?? {};
  if (!app?.initialized || phases.initialSyncComplete === undefined) return null;
  const at = (name) => Math.round(performance.timeOrigin + phases[name]);
  const tapped = performance.now();
  document.querySelector('.nav-btn[data-view="talks"]').click();
  while (!document.querySelector('.talk-list-item') && performance.now() - tapped < 25000) await new Promise((r) => setTimeout(r, 50));
  return { pageStart: Math.round(performance.timeOrigin), usable: at('firstUsableNavigation'), synced: at('initialSyncComplete'),
    talksTabMs: Math.round(performance.now() - tapped), rows: document.querySelectorAll('.talk-list-item').length };
})()`;

async function measureOpen(serial: string, port: number, hubGunUrl: string): Promise<Record<string, number>> {
  await wakeAndroidScreen(serial);
  const [phoneBefore, hostBefore] = [Number(await adb(serial, 'shell', 'date', '+%s')) * 1000, Date.now()];
  await adb(serial, 'shell', 'am', 'start', '-n', ANDROID_MAIN_ACTIVITY, '--es', 'hub_gun_url', hubGunUrl,
    '--ez', 'skip_first_launch_location', 'true', '--ez', 'skip_first_run_tour', 'true');
  let seen: any = null;
  const deadline = Date.now() + 180_000;
  while (!seen && Date.now() < deadline) {
    seen = await evaluateRaw(serial, port, MILESTONES).catch(() => null);
    if (!seen) await sleep(500);
  }
  if (!seen) throw new Error(`${serial}: the app was not ready 180 s after opening`);
  // `date` gives whole seconds on old phones, so these are good to about a second.
  return {
    pageStartMs: seen.pageStart - phoneBefore, usableMs: seen.usable - phoneBefore, syncedMs: seen.synced - phoneBefore,
    talksTabMs: seen.talksTabMs, rows: seen.rows, hostSeenMs: Date.now() - hostBefore,
  };
}

/** What the node's log says about its storage (debug builds print `[core-timing]` every 30 s). */
async function storageDelays(serial: string): Promise<Record<string, unknown>> {
  const log = await adb(serial, 'exec-out', 'run-as', ANDROID_PACKAGE, 'sh', '-c', 'cat files/node-data/node-stdio.log.1 files/node-data/node-stdio.log 2>/dev/null').catch(() => '');
  const worst = new Map<string, { count: number; totalMs: number; maxMs: number }>();
  for (const line of log.split('\n').filter((text) => text.includes('[core-timing]'))) {
    for (const [, name, count, avg, max] of line.matchAll(/(\S+) (\d+)× avg (\d+) max (\d+) ms/g)) {
      const row = worst.get(name!) ?? { count: 0, totalMs: 0, maxMs: 0 };
      row.count += Number(count); row.totalMs += Number(count) * Number(avg); row.maxMs = Math.max(row.maxMs, Number(max));
      worst.set(name!, row);
    }
  }
  return {
    noAnswer: (log.match(/storage did not answer/g) ?? []).length,
    slowest: Object.fromEntries([...worst].sort((a, b) => b[1].totalMs - a[1].totalMs).slice(0, 10)
      .map(([name, row]) => [name, { count: row.count, avgMs: Math.round(row.totalMs / row.count), maxMs: row.maxMs }])),
    dataMb: Math.round(Number((await adb(serial, 'shell', 'run-as', ANDROID_PACKAGE, 'du', '-sk', 'files/node-data').catch(() => '0')).split(/\s/)[0]) / 1024),
  };
}

const missingTalks = (page: Page, ids: string[]) => page.evaluate(async (wanted) => {
  const app = (window as any).__iinpublic_app.getApp();
  const missing: string[] = [];
  for (let i = 0; i < wanted.length; i += 25) {
    const part = wanted.slice(i, i + 25);
    const bodies = await Promise.all(part.map((talkId) => app.coreRequest({ name: 'graph.talkBody', talkId }).catch(() => null)));
    part.forEach((id, index) => { if (!bodies[index]) missing.push(id); });
  }
  return missing;
}, ids);

function writeResults(part: string, results: Record<string, unknown>): void {
  const dir = path.resolve(__dirname, '..', '..', '..', 'test-results', 'android-measurements');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `large-profile-${part}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), JSON.stringify(results, null, 2));
}

/** How many Talks the phone's own incoming list holds. */

/** How many Talks the phone lists. "No answer yet" is asked again (the app does too); a count is final. */
const storedTalks = async (serial: string, port: number): Promise<number> => {
  let last: any;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    last = await evaluateRaw(serial, port,
      `window.__iinpublic_app.getApp().coreRequest({ name: 'graph.incoming' }).then((rows) => rows.length, (error) => String(error))`, 120_000);
    if (typeof last === 'number') return last;
    await sleep(5_000);
  }
  throw new Error(`the incoming list did not answer: ${last}`);
};

test.describe('Real phones with many Talks', () => {
  test.skip(!RUN, 'Set E2E_REAL_ANDROID_MEASURE=1 to run the physical-device measurements.');
  test.skip(SERIALS.length < 1, 'NATIVE_APP_ANDROID_SERIALS names the phones.');

  const users: AndroidUser[] = [];
  let browser: Browser | undefined;
  test.afterAll(async () => {
    for (const user of users) await closeAndroidUser(user);
    await browser?.close().catch(() => undefined);
  });

  test('receives them all', async () => {
    test.setTimeout(5_400_000);
    for (const serial of SERIALS) expect(await isAndroidDeviceReady(serial), `${serial} is not connected`).toBe(true);
    const hubGunUrl = `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
    await Promise.all(SERIALS.map((serial) => resetAndroidAppData(serial)));
    browser = await chromium.launch({ headless: true, args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
    const senders: Array<{ page: Page; userId: string }> = [];
    for (let i = 0; i < Math.ceil(TALKS / PER_SENDER); i += 1) {
      senders.push(await bootstrapBrowserUserOnOrigin(browser, `http://localhost:${WEB_PORT}`, `Sender ${i}`, `sender-${i}-${Date.now()}`, { waitForSupportGreeting: false }));
    }
    const phones = await Promise.all(SERIALS.map(async (serial, index) => {
      const user = await launchAndroidUserViaAdb({ hubGunUrl, deviceSerial: serial });
      users.push(user);
      await bootstrapNativeWindow(user.window, `large-${index}`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      const id = await user.window.evaluate(() => String((window as any).__iinpublic_app.getApp().currentUser.id));
      const model = (await readAndroidDeviceMetadata(serial)).model ?? serial;
      return { serial, user, id, model, port: 9600 + index, results: {} as Record<string, unknown> };
    }));

    // From someone I know: a stranger's Talks are limited per minute, and the rest are declined.
    // Set in the running page only, which is where the limit looks (app.ts `handleGraphEvent`).
    await Promise.all(phones.map((phone) => phone.user.window.evaluate((senderIds) => {
      const me = (window as any).__iinpublic_app.getApp().currentUser;
      me.knownPeople = [...(me.knownPeople ?? []), ...senderIds.map((id) => ({ userId: id, labels: ['friend'], addedAt: new Date() }))];
    }, senders.map((sender) => sender.userId))));
    const offer = (sender: { page: Page }, first: number, count: number): Promise<string[]> => sender.page.evaluate(async ({ first, count, recipients }) => {
      const app = (window as any).__iinpublic_app.getApp();
      return Promise.all(Array.from({ length: count }, async (_, index) => {
        const id = String(await (window as any).__iinpublic_new_talk_id());
        const n = first + index;
        await app.offerTalkForE2e({
          id, type: 'flow', title: `Question ${n}`, language: 'en', authorName: 'Sender', createdAt: new Date().toISOString(),
          questions: [{ id: 'q1', text: `Would you join walk number ${n}?`, answers: [
            { id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: 'No', isIgnore: true, isTerminal: true }] }],
        }, recipients);
        return id;
      }));
    }, { first, count, recipients: phones.map((phone) => phone.id) });
    const ids = (await Promise.all(senders.map((sender, i) => offer(sender, i, 1)))).flat();
    await Promise.all(phones.map((phone) => expect.poll(async () => (await missingTalks(phone.user.window, ids)).length,
      { timeout: 120_000, message: `${phone.model} has no link to every sender` }).toBe(0)));
    const startedAt = Date.now();
    let next = senders.length;
    await Promise.all(senders.map(async (sender) => {
      while (next < TALKS) {
        const [from, count] = [next, Math.min(BATCH, TALKS - next)];
        next += count;
        ids.push(...await offer(sender, from, count));
      }
    }));
    const sentMs = Date.now() - startedAt;
    expect(new Set(ids).size, 'every Talk has an id of its own').toBe(TALKS);
    await Promise.all(phones.map(async (phone) => {
      // Asked 40 at a time, oldest first: asking for all of them each time slowed the phone itself.
      let left = ids;
      await expect.poll(async () => {
        for (;;) {
          const missing = await missingTalks(phone.user.window, left.slice(0, 40));
          left = [...missing, ...left.slice(40)];
          if (missing.length || !left.length) return left.length;
        }
      }, { timeout: 60_000 + TALKS * 1_800, intervals: [5_000], message: `${phone.model} did not get every Talk` }).toBe(0);
      phone.results.allReceivedMs = Date.now() - startedAt;
      console.log(`[large-profile] ${phone.model}: ${ids.length} Talks after ${Math.round((Date.now() - startedAt) / 1000)} s`);
    }));
    await sleep(20_000); // the last 30 s summary and flush
    for (const phone of phones) phone.results.storageWhileReceiving = await storageDelays(phone.serial);
    writeResults('receive', { talks: ids.length, sentMs, phones: phones.map(({ serial, model, results }) => ({ serial, model, ...results })) });
    for (const user of users.splice(0)) await closeAndroidUser(user);
  });

  test('reopens with them', async () => {
    test.setTimeout(3_600_000);
    const hubGunUrl = `http://${lanIp()}:${HUB_GUN_PORT}/gun`;
    const phones = await Promise.all(SERIALS.map(async (serial, index) => {
      const port = 9600 + index;
      const model = (await readAndroidDeviceMetadata(serial)).model ?? serial;
      const results: Record<string, unknown> = {};
      try {
        await measureOpen(serial, port, hubGunUrl);
        const before = await storedTalks(serial, port);
        const reopen: Record<string, number>[] = [];
        const cold: Record<string, number>[] = [];
        Object.assign(results, { before, coldStart: cold, reopen });
        for (let round = 0; round < ROUNDS; round += 1) {
          await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
          await expect.poll(async () => (await androidFocusedWindow(serial)).includes(ANDROID_PACKAGE), { timeout: 15_000 }).toBe(false);
          await adb(serial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE);
          await sleep(3_000);
          cold.push(await measureOpen(serial, port, hubGunUrl));
          await sleep(10_000);
          // Back closes the page on Android 11 and older; the node keeps running.
          await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK');
          await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_BACK');
          await adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
          await sleep(3_000);
          reopen.push(await measureOpen(serial, port, hubGunUrl));
          await sleep(5_000);
        }
        // Talks that arrived while the phone was too busy to list them come back by themselves.
        const until = Date.now() + 240_000;
        results.after = await storedTalks(serial, port);
        while (Number(results.after) < TALKS && Date.now() < until) { await sleep(10_000); results.after = await storedTalks(serial, port); }
        // The phone's own events, walked from its day index: each is there and follows the one before.
        results.chain = await evaluateRaw(serial, port,
          `window.__iinpublic_app.getApp().coreRequest({ name: 'graph.status' }).then((status) => status.chain ?? null, (error) => ({ ok: false, reason: String(error) }))`, 180_000);
        results.storage = await storageDelays(serial);
      } catch (error) {
        results.failed = String(error); // the other phones' numbers are kept
      }
      await adb(serial, 'shell', 'am', 'force-stop', ANDROID_PACKAGE).catch(() => undefined);
      await adb(serial, 'forward', '--remove', `tcp:${port}`).catch(() => undefined);
      console.log(`[large-profile] ${model} ${JSON.stringify(results)}`);
      return { serial, model, ...results } as Record<string, any>;
    }));
    writeResults('reopen', { phones });
    for (const phone of phones) {
      expect(phone.failed, phone.model).toBeUndefined();
      expect(phone.before, `${phone.model} holds no Talks: run the first part`).toBeGreaterThan(0);
      expect(phone.after, `${phone.model} does not list every Talk it received`).toBe(TALKS);
      expect(phone.chain?.ok, `${phone.model}: ${JSON.stringify(phone.chain)}`).toBe(true);
    }
  });
});
