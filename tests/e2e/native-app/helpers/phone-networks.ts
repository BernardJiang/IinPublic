/**
 * Two real phones and their networks (FEAT-15): which one Android uses, what our app sends over each, and a link
 * that is in use while the network changes. Used by native-app/64 and /65.
 */
import { expect } from '@playwright/test';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ANDROID_PACKAGE, collectAndroidDiagnostics, type AndroidUser } from './native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */
const execFileAsync = promisify(execFile);

export const adb = async (serial: string, ...args: string[]): Promise<string> => String((await execFileAsync('adb', ['-s', serial, ...args], { timeout: 40_000, maxBuffer: 64 * 1024 * 1024 })).stdout);
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const onWifi = async (serial: string) => /inet \d/.test(await adb(serial, 'shell', 'ip', '-o', '-4', 'addr', 'show', 'wlan0').catch(() => ''));
/** The interface Android sends the internet over. */
export const internetOver = async (serial: string) => (await adb(serial, 'shell', 'ip', 'route', 'get', '1.1.1.1').catch(() => '')).match(/dev (\S+)/)?.[1] ?? 'none';

/** Bytes the app has sent and received so far, by Android's own count: other apps wake up when the internet moves. */
export async function bytes(serial: string): Promise<{ wifi: number; mobile: number }> {
  const uid = (await adb(serial, 'shell', 'dumpsys', 'package', ANDROID_PACKAGE)).match(/userId=(\d+)/)![1]!;
  await adb(serial, 'shell', 'dumpsys', 'netstats', '--poll');
  const out = { wifi: 0, mobile: 0 };
  let counts: keyof typeof out | null = null;
  // One block for the sums by app, one for tagged traffic, which is part of the first.
  const report = (await adb(serial, 'shell', 'dumpsys', 'netstats', 'detail')).split(/^UID stats:/m)[1]!.split(/^UID tag stats:/m)[0]!;
  for (const line of report.split('\n')) {
    if (line.includes('ident=')) counts = !line.includes(`uid=${uid} `) ? null : line.includes('type=WIFI') ? 'wifi' : 'mobile';
    const read = /\brb=(\d+).*\btb=(\d+)/.exec(line);
    if (read && counts) out[counts] += Number(read[1]) + Number(read[2]);
  }
  return out;
}

export type Person = { page: AndroidUser['window']; id: string };

export const linkOf = (from: Person, to: Person): Promise<{ id: string; confirmed: boolean; path?: string; free?: boolean } | null> =>
  from.page.evaluate((id) => (window as any).__iinpublic_peer_test?.()?.session?.(id) ?? null, to.id).catch(() => null);
export const send = (from: Person, to: Person, title: string) => from.page.evaluate(async ({ title, recipient }) => {
  const app = (window as any).__iinpublic_app.getApp();
  await app.offerTalkForE2e({
    id: String(await (window as any).__iinpublic_new_talk_id()), type: 'flow', title, language: 'en', authorName: 'Free', createdAt: new Date().toISOString(),
    questions: [{ id: 'q1', text: `${title}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: `No. ${'x'.repeat(2_000)}`, isIgnore: true, isTerminal: true }] }],
  }, [recipient]);
}, { title, recipient: to.id });
/** How many different Talks titled `<mark>-<number>-end` this person sees. */
export const seen = (who: Person, mark: string) => who.page.evaluate((mark) => new Set((document.querySelector('#talks-list')?.textContent ?? '').match(new RegExp(`${mark}-\\d+-end`, 'g')) ?? []).size, mark);

/** Notes on this person's page when a Talk titled `<mark>-…` comes in; read with `longestPause`. */
const watchArrivals = (who: Person, mark: string) => who.page.evaluate((mark) => {
  const state = (window as any).__arrivals = { count: 0, last: performance.now(), longest: 0 };
  setInterval(() => {
    const now = performance.now();
    const count = new Set((document.querySelector('#talks-list')?.textContent ?? '').match(new RegExp(`${mark}-\\d+-end`, 'g')) ?? []).size;
    if (count > state.count) { if (state.count) state.longest = Math.max(state.longest, now - state.last); state.count = count; state.last = now; }
  }, 50);
}, mark);
const longestPause = (who: Person): Promise<number> => who.page.evaluate(() => Math.round((window as any).__arrivals.longest));

/**
 * Both send Talks all the time, over mobile data. Then the first phone's Wi-Fi goes on: the link must come to run over
 * it, and every Talk arrive. `sameLink`: mobile data stays on, so it must be the same link as before. `baseline`: only
 * measure, for a version that cannot do it.
 */
export async function linkMovesToWifi(sim: string, [a, b]: [Person, Person], { sameLink = false, baseline = false } = {}): Promise<void> {
  await adb(sim, 'shell', 'svc', 'wifi', 'disable');
  await expect.poll(async () => !await onWifi(sim) && /^(rmnet|ccmni)/.test(await internetOver(sim)), { timeout: 60_000, message: 'the first phone should have mobile data only' }).toBe(true);
  let going = true;
  const sentBy = [0, 0];
  const exchange = Promise.all(([[a, b, 'move-a'], [b, a, 'move-b']] as const).map(async ([from, to, mark], index) => {
    while (going) {
      await send(from, to, `${mark}-${sentBy[index]!}-end`);
      sentBy[index]! += 1;
      await sleep(700);
    }
  }));
  try {
    await expect.poll(async () => {
      const links = await Promise.all([linkOf(a, b), linkOf(b, a)]);
      return links.every((link) => link?.confirmed) && !links[0]!.free && await seen(b, 'move-a') > 0 && await seen(a, 'move-b') > 0;
    }, { timeout: 90_000, intervals: [500], message: 'Talks should go over mobile data' }).toBe(true);
    await Promise.all([watchArrivals(a, 'move-b'), watchArrivals(b, 'move-a')]);
    await sleep(3_000);
    const [before, start, early] = [(await linkOf(a, b))!, await bytes(sim), [...sentBy]];

    await adb(sim, 'shell', 'svc', 'wifi', 'enable');
    await expect.poll(() => onWifi(sim), { timeout: 60_000, intervals: [100], message: 'the first phone should join the Wi-Fi network' }).toBe(true);
    const joinedAt = Date.now();
    if (!baseline) await expect.poll(async () => (await linkOf(a, b))?.free, { timeout: 30_000, intervals: [200], message: 'the link should move to the Wi-Fi network' }).toBe(true);
    const movedMs = Date.now() - joinedAt;
    const there = await bytes(sim);
    // Android ends mobile data about 30 s after a phone has joined a Wi-Fi network with internet.
    await sleep(baseline ? 45_000 : 40_000);
    going = false;
    await exchange;
    await expect.poll(async () => [await seen(a, 'move-b'), await seen(b, 'move-a')], { timeout: 60_000, message: 'every Talk should arrive' }).toEqual([sentBy[1], sentBy[0]]);
    const [after, end, pauses] = [(await linkOf(a, b))!, await bytes(sim), await Promise.all([longestPause(a), longestPause(b)])];
    const log = (await collectAndroidDiagnostics(sim)).nodeStdio;
    const told = [...log.matchAll(/\[p2p\] (\S+ (?:moved to|stays on|lost|rebuilt|path:).*)/g)].map((match) => match[1]).slice(-8).join(' | ');
    console.log(`[link-moves] ${baseline ? 'BASELINE' : `moved ${movedMs} ms after the phone was on Wi-Fi`}: ${before.path} to ${after.path}, ${after.id === before.id ? 'the same link' : 'a NEW link'}; Talks sent ${sentBy.join('+')} (${early.join('+')} before), longest pause ${pauses.join(' and ')} ms; mobile data ${there.mobile - start.mobile} bytes until the move, ${end.mobile - there.mobile} afterwards; Wi-Fi ${end.wifi - there.wifi}; internet over ${await internetOver(sim)}; ${told}`);
    if (baseline) return;
    if (sameLink) expect(after.id, 'it should be the same link, not a new one').toBe(before.id);
    expect(after.free, 'the link should still be on Wi-Fi').toBe(true);
    expect(end.wifi - there.wifi, 'the Talks sent afterwards should go over Wi-Fi').toBeGreaterThan(4 * (end.mobile - there.mobile));
  } finally {
    going = false;
    await exchange.catch(() => undefined);
  }
}
