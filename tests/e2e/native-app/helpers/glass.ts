/** What a finger and an eye have on a real phone: where the page lies on the glass, a touch there, the screen turned. */
import { expect, type Page } from '@playwright/test';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const shell = async (serial: string, ...args: string[]): Promise<string> =>
  String((await execFileAsync('adb', ['-s', serial, 'shell', ...args], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 })).stdout).replace(/\r/g, '');

export const pressBack = (serial: string): Promise<string> => shell(serial, 'input', 'keyevent', 'KEYCODE_BACK');

export type Box = { left: number; top: number; right: number; bottom: number };
const box = (numbers: string[]): Box => {
  const [left, top, right, bottom] = numbers.map(Number) as [number, number, number, number];
  return { left, top, right, bottom };
};

/** The tool that knows fails while anything on the screen moves, the caret in a field included: ask again. */
async function cornerOnGlass(serial: string): Promise<{ left: number; top: number }> {
  let found: RegExpMatchArray | null = null;
  await expect.poll(async () => {
    const xml = await shell(serial, 'uiautomator', 'dump', '/sdcard/iinpublic-ui.xml')
      .then(() => shell(serial, 'cat', '/sdcard/iinpublic-ui.xml')).catch(() => '');
    found = xml.match(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]/);
    return !!found;
  }, { timeout: 45_000, message: `${serial}: no page on the glass` }).toBe(true);
  return { left: Number(found![1]), top: Number(found![2]) };
}

/** Its upper left corner from Android, its size from the page: with a notch, Android 10 reports the far edges too small by its height. */
export async function pageBox(serial: string, page: Page): Promise<Box> {
  const { left, top } = await cornerOnGlass(serial);
  const size = await page.evaluate(() => ({ width: window.innerWidth * window.devicePixelRatio, height: window.innerHeight * window.devicePixelRatio }));
  return { left, top, right: Math.round(left + size.width), bottom: Math.round(top + size.height) };
}

/** The part of the screen that Android keeps free of its own bars, as it stands now. */
export async function freeOfBars(serial: string, way: Way): Promise<Box> {
  const windows = await shell(serial, 'dumpsys', 'window');
  const stable = windows.match(/\bmStable=[[(](\d+),(\d+)[\])]-?[[(](\d+),(\d+)[\])]/);
  if (stable) {
    const free = box(stable.slice(1, 5));
    const [left, top, right, bottom] = (windows.match(/mDisplayCutout=[^\n]*?insets=Rect\((\d+), (\d+) - (\d+), (\d+)\)/)?.slice(1, 5) ?? [0, 0, 0, 0]).map(Number) as [number, number, number, number];
    const full = windows.match(/\bmUnrestricted=\[0,0\]\[(\d+),(\d+)\]/)?.slice(1, 3).map(Number) ?? [free.right, free.bottom];
    return { left: Math.max(free.left, left), top: Math.max(free.top, top), right: Math.min(free.right, full[0]! - right), bottom: Math.min(free.bottom, full[1]! - bottom) };
  }
  const size = await shell(serial, 'wm', 'size');
  const [short, long] = (size.match(/Override size: (\d+)x(\d+)/) ?? size.match(/(\d+)x(\d+)/))!.slice(1, 3).map(Number).sort((a, b) => a - b) as [number, number];
  const [width, height] = way === 'portrait' ? [short, long] : [long, short];
  const free: Box = { left: 0, top: 0, right: width, bottom: height };
  for (const [, , ...frame] of windows.matchAll(/InsetsSource (?:id=|: ?)[^\n]*?type=(?:ITYPE_)?(statusBars|navigationBars|displayCutout|STATUS_BAR|NAVIGATION_BAR) frame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g)) {
    const bar = box(frame);
    // Android also remembers where the bars stood before the turn: only a bar along a whole edge, as it is now, counts.
    if (bar.left === 0 && bar.right === width && bar.top === 0 && bar.bottom < height) free.top = Math.max(free.top, bar.bottom);
    else if (bar.left === 0 && bar.right === width && bar.bottom === height && bar.top > 0) free.bottom = Math.min(free.bottom, bar.top);
    else if (bar.top === 0 && bar.bottom === height && bar.left === 0 && bar.right < width) free.left = Math.max(free.left, bar.right);
    else if (bar.top === 0 && bar.bottom === height && bar.right === width && bar.left > 0) free.right = Math.min(free.right, bar.left);
  }
  return free;
}

/** The page's upper left corner stays where it is until the phone is turned; the keyboard moves only its bottom. */
const corners = new Map<string, { left: number; top: number }>();

/** Touch the glass where the page shows `selector`. A script's click opens no keyboard and hits covered things. */
export async function touch(serial: string, page: Page, selector: string): Promise<void> {
  const key = `${serial} ${await page.evaluate(() => (screen.width > screen.height ? 'landscape' : 'portrait'))}`;
  const corner = corners.get(key) ?? await cornerOnGlass(serial);
  corners.set(key, corner);
  const at = await page.locator(selector).first().evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: (rect.left + rect.width / 2) * window.devicePixelRatio, y: (rect.top + rect.height / 2) * window.devicePixelRatio };
  });
  await shell(serial, 'input', 'tap', String(Math.round(corner.left + at.x)), String(Math.round(corner.top + at.y)));
}

export type Way = 'portrait' | 'landscape';

/** Turn the screen as a hand would; `letGo` gives the phone its own setting back. */
export async function turnPhone(serial: string, page: Page, way: Way): Promise<void> {
  await shell(serial, 'settings', 'put', 'system', 'accelerometer_rotation', '0');
  await shell(serial, 'settings', 'put', 'system', 'user_rotation', way === 'portrait' ? '0' : '1');
  await expect.poll(() => page.evaluate(() => (screen.width > screen.height ? 'landscape' : 'portrait')), { timeout: 20_000, message: `${serial} did not turn to ${way}` }).toBe(way);
  // The page is laid out anew in several steps: wait until its size stays.
  let last = '';
  await expect.poll(async () => {
    const now = await page.evaluate(() => `${window.innerWidth}x${window.innerHeight}`);
    const same = now === last;
    last = now;
    return same;
  }, { timeout: 15_000, intervals: [400] }).toBe(true);
}

/** Remember how the phone turns by itself, for `letGo` afterwards. */
export async function holdPhone(serial: string): Promise<{ letGo: () => Promise<void> }> {
  const read = async (name: string): Promise<string> => (await shell(serial, 'settings', 'get', 'system', name)).trim();
  const before = { user_rotation: await read('user_rotation'), accelerometer_rotation: await read('accelerometer_rotation') };
  return {
    letGo: async () => {
      for (const [name, value] of Object.entries(before)) await shell(serial, 'settings', 'put', 'system', name, /^\d$/.test(value) ? value : '0').catch(() => '');
    },
  };
}

/**
 * Give the app another window, as split screen does. Not on a phone whose owner chose another resolution: `reset` would
 * undo that too. `false`: not done here.
 */
export async function withOtherWindowSize(serial: string, work: () => Promise<void>): Promise<boolean> {
  const size = await shell(serial, 'wm', 'size');
  if (/Override size/.test(size)) return false;
  const [width, height] = size.match(/(\d+)x(\d+)/)!.slice(1, 3).map(Number) as [number, number];
  try {
    await shell(serial, 'wm', 'size', `${Math.round(width * 0.8)}x${height}`);
    await work();
  } finally {
    await shell(serial, 'wm', 'size', 'reset');
  }
  return true;
}

/**
 * Let Android switch between day and night, then give it back its own choice (a bedtime plan included).
 * `false`: this Android does not do it on command (7 has no such command, 10 ignores it).
 */
export async function withDayAndNight(serial: string, work: (turn: (night: boolean) => Promise<void>) => Promise<void>): Promise<boolean> {
  const now = async (): Promise<string> => (await shell(serial, 'cmd', 'uimode', 'night').catch(() => '')).match(/Night mode: (\S+)/)?.[1] ?? '';
  const own = await now();
  if (!own) return false;
  const turn = async (night: boolean): Promise<void> => { await shell(serial, 'cmd', 'uimode', 'night', night ? 'yes' : 'no'); };
  try {
    await turn(true);
    if (await now() !== 'yes') return false;
    await turn(false);
    await work(turn);
  } finally {
    await shell(serial, 'cmd', 'uimode', 'night', own);
  }
  return true;
}
