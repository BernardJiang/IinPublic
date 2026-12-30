/**
 * One set-up of the app for several tests (owner, 2026-12-29). Wiping the app and starting it as a new person
 * takes 25 to 50 s on two phones, and most journeys only need "two people", or "two people with a chat".
 * Tests that take their phones from the `phones` fixture get the ones the test before them left, also across spec
 * files of one Playwright call. The sweep decides which specs share a call (scripts/run-android-phone-e2e-sweep.mjs);
 * a spec run alone sets its own phones up.
 *
 *  - After a failed test Playwright starts a new worker, and with it a new set-up: a failure cannot spoil the next test.
 *  - A test that needs a person nobody has met asks for `fresh`.
 *  - A test that closed an app or a window need not put it back: `open` does, keeping the person.
 */
import { expect, test as base, type TestInfo } from '@playwright/test';
import * as os from 'os';
import type { TestActor } from '../../helpers/test-actor';
import { waitForAppReady } from '../../helpers/timing';
import { matchIntoConversation } from '../../journeys/talk-match-chat-journey';
import { userId } from '../../phone-path/phone-path-helpers';
import { DEFAULT_E2E_COORDS } from '../../helpers/talks-matching-flow';
import { bootstrapNativeWindow } from './native-app';
import {
  attachAndroidFailureDiagnostics, closeAndroidUser, isAndroidDeviceReady, launchAndroidUserViaAdb, resetAndroidAppData, type AndroidUser,
} from './native-app-android';

/* eslint-disable @typescript-eslint/no-explicit-any */

const NAMES = ['Alice', 'Bob', 'Cy', 'Dee', 'Eli', 'Fay'];

export const phoneSerials = (): string[] =>
  String(process.env.NATIVE_APP_ANDROID_SERIALS || '').split(',').map((serial) => serial.trim()).filter(Boolean);

export function lanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST');
}

export const laneHubGunUrl = (): string => `http://${lanIp()}:${Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078')}/gun`;

/**
 * The test's place, not the phone's own. Without waiting for the round of Nearby that a move starts: with somebody
 * on the list that takes up to 30 s, and a journey waits itself for what it needs.
 */
const standAtTestPlace = (page: TestActor['page']): Promise<void> => page.evaluate(({ latitude, longitude }) => {
  const app = (window as any).__iinpublic_app?.getApp?.();
  const [now, faked] = [app?.currentLocation, (window as any).__test_location];
  if (faked?.latitude === latitude && faked?.longitude === longitude && now?.latitude === latitude && now?.longitude === longitude) return;
  (window as any).__test_location = { latitude, longitude, accuracy: 10, gps: true };
  app?.updateCurrentLocation?.({ latitude, longitude, accuracy: 10, timestamp: new Date() });
}, DEFAULT_E2E_COORDS);

export class PhoneGroup {
  private readonly bySerial = new Map<string, { user: AndroidUser | undefined; id: string }>();
  private chatting = new Set<string>();

  /** These phones with the app open, each as its own person: new ones when there are none yet, or with `fresh`. */
  async open(serials: string[], options: { fresh?: boolean } = {}): Promise<TestActor[]> {
    const known = serials.every((serial) => this.bySerial.has(serial));
    if (!known || options.fresh) {
      await this.close();
      await Promise.all(serials.map((serial) => resetAndroidAppData(serial)));
      const results = await Promise.allSettled(serials.map(async (serial, index) => {
        const user = await launchAndroidUserViaAdb({ hubGunUrl: laneHubGunUrl(), deviceSerial: serial });
        const entry = { user, id: '' };
        this.bySerial.set(serial, entry);
        entry.id = await bootstrapNativeWindow(user.window, `${NAMES[index]} Phone`, { waitForSupportGreeting: false, readinessTimeoutMs: 150_000 });
      }));
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    } else {
      await Promise.all(serials.map((serial) => this.putBack(serial)));
    }
    return serials.map((serial, index) => this.actor(serial, NAMES[index]!));
  }

  /** Two of them with a chat: the one they have, or a new one from a Talk and its matching answer. */
  async openChat(serials: [string, string]): Promise<[TestActor, TestActor]> {
    const [alice, bob] = await this.open(serials) as [TestActor, TestActor];
    if (!this.chatting.has([...serials].sort().join())) {
      if (!(await this.haveChat(alice, bob))) await matchIntoConversation(alice, bob);
      this.chatting.add([...serials].sort().join());
    }
    return [alice, bob];
  }

  user(serial: string): AndroidUser {
    const user = this.bySerial.get(serial)?.user;
    if (!user) throw new Error(`${serial} is not open`);
    return user;
  }

  /** The app was stopped, or its window closed: start it again as the same person. `keepNode` = only the window was closed. */
  async reopen(serial: string, options: { keepNode?: boolean } = {}): Promise<AndroidUser> {
    const entry = this.bySerial.get(serial)!;
    entry.user = await launchAndroidUserViaAdb({ hubGunUrl: laneHubGunUrl(), deviceSerial: serial, ...options });
    await waitForAppReady(entry.user.window, 150_000);
    await standAtTestPlace(entry.user.window);
    expect(await userId(entry.user.window), `${serial} came back as someone else`).toBe(entry.id);
    return entry.user;
  }

  /** A test got hold of the app's new window itself. */
  replaceUser(serial: string, user: AndroidUser): void { this.bySerial.get(serial)!.user = user; }

  async stop(serial: string): Promise<void> {
    const entry = this.bySerial.get(serial);
    await closeAndroidUser(entry?.user);
    if (entry) entry.user = undefined;
  }

  async close(): Promise<void> {
    await Promise.all([...this.bySerial.values()].map((entry) => closeAndroidUser(entry.user)));
    this.bySerial.clear();
    this.chatting = new Set();
  }

  async attachFailure(testInfo: TestInfo): Promise<void> {
    await attachAndroidFailureDiagnostics([...this.bySerial.keys()].map((deviceSerial) => ({ deviceSerial })), testInfo);
  }

  private actor(serial: string, name: string): TestActor {
    return { id: `${name} (${serial})`, runtime: 'android-webview', page: this.user(serial).window };
  }

  private async haveChat(one: TestActor, other: TestActor): Promise<boolean> {
    const ids = [await userId(one.page), await userId(other.page)] as const;
    const has = (page: TestActor['page'], peer: string) => page.evaluate((id) =>
      Object.values((window as any).__iinpublic_collection?.('myConversations') ?? {}).some((row: any) => row?.otherUserId === id), peer);
    return await has(one.page, ids[1]) && await has(other.page, ids[0]);
  }

  /** The first tab with nothing over it, as after a set-up. */
  private async putBack(serial: string): Promise<void> {
    const startedAt = Date.now();
    const entry = this.bySerial.get(serial)!;
    const alive = entry.user && await Promise.race([
      entry.user.window.evaluate(() => document.visibilityState === 'visible' && !!(window as any).__iinpublic_app?.getApp?.()?.currentUser?.id).catch(() => false),
      new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), 5_000); }),
    ]);
    if (!alive) await this.reopen(serial, { keepNode: true });
    const page = this.user(serial).window;
    if (alive) await standAtTestPlace(page);
    // As a person leaves them, one after the other; a page that stays is a fault of the test before.
    await expect.poll(() => page.evaluate(() => {
      const visible = (element: HTMLElement | null) => !!element && element.getClientRects().length > 0;
      for (const id of ['back-from-conversation', 'back-from-peer-detail', 'close-dm-inbox-modal']) {
        const button = document.getElementById(id);
        if (visible(button)) { button!.click(); return id; }
      }
      const modal = [...document.querySelectorAll<HTMLElement>('.modal-overlay')].filter(visible).at(-1);
      if (modal) { modal.querySelector<HTMLElement>('[id^="close-"], .modal-close, .close-btn')?.click(); return modal.id || 'a modal'; }
      return '';
    }), { timeout: 20_000, intervals: [100, 250], message: `${serial}: a page of the test before stays open` }).toBe('');
    await page.evaluate(() => {
      document.querySelectorAll('.notification').forEach((toast) => toast.remove());
      document.querySelector<HTMLElement>('.nav-btn[data-view="chatrooms"]')?.click();
    });
    await expect(page.locator('.nav-btn[data-view="chatrooms"]')).toHaveClass(/active/);
    console.log(`[phone-pair] ${serial}: taken over from the test before in ${Date.now() - startedAt} ms${alive ? '' : ', the app opened again'}`);
  }
}

export const test = base.extend<Record<never, never>, { phones: PhoneGroup }>({
  phones: [async ({ browserName: _browserName }, use) => {
    const phones = new PhoneGroup();
    await use(phones);
    await phones.close();
  }, { scope: 'worker', timeout: 120_000 }],
});

/**
 * The two phones, first Alice's, then Bob's. A sweep job whose specs want one phone in different roles names Bob's
 * phone for those that care (E2E_ANDROID_BOB: the one whose app is closed in 56, whose Wi-Fi goes off in 60).
 */
export function aliceAndBob(): [string, string] {
  const [one, other] = phoneSerials() as [string, string];
  return process.env.E2E_ANDROID_BOB === one ? [other, one] : [one, other];
}

/** Skips the test unless every one of these phones is there. */
export async function needPhones(serials: string[]): Promise<void> {
  for (const serial of serials) test.skip(!(await isAndroidDeviceReady(serial)), `${serial} unavailable`);
}

export { expect } from '@playwright/test';
