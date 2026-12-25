/**
 * Native app: the shell must stay responsive right after boot. Regression guard for the
 * foreground-recovery storm that could queue work and make the touch UI feel frozen.
 */
import { test, expect, type Locator } from '@playwright/test';
import * as os from 'os';
import {
  attachAndroidFailureDiagnostics,
  closeAndroidUser,
  isAndroidDeviceReady,
  launchAndroidUserViaAdb,
  type AndroidUser,
} from './helpers/native-app-android';
import { configuredAndroidDevices } from './helpers/android-device-config';

const HUB_GUN_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const ANDROID_SERIAL = process.env.NATIVE_APP_ANDROID_SERIAL?.trim() || configuredAndroidDevices()[0]?.serial;

function resolveLanIp(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) return addr.address;
    }
  }
  throw new Error(
    'Could not auto-detect a LAN IPv4 address for this Mac. Set NATIVE_APP_ANDROID_HOST explicitly.',
  );
}

/** What the page shows once the tap has done its work. */
type Shown = { selector: string; as: 'active' | 'pressed' | 'visible' };

/**
 * How long the person waits: from the tap as the phone received it (`event.timeStamp`, so time the
 * page was too busy to take it counts) to the first frame that shows the result. Measured in the page:
 * asked over adb, the answer also waited for whatever ran next. The map starts half a second after the
 * last tap and holds a C10 for 1.4 s, and that was counted as a slow tab (1,800 ms, 2026-12-24).
 */
async function expectResponsiveAction(button: Locator, shown: Shown): Promise<void> {
  await button.evaluate((element, { selector, as }) => {
    const timing = window as Window & { shellActionMs?: number };
    delete timing.shellActionMs;
    const isShown = (): boolean => {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) return false;
      if (as === 'active') return target.classList.contains('active');
      if (as === 'pressed') return target.getAttribute('aria-pressed') === 'true';
      return target.getClientRects().length > 0;
    };
    element.addEventListener('click', (event) => {
      const look = (): void => {
        if (isShown()) timing.shellActionMs = performance.now() - event.timeStamp;
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, { capture: true, once: true });
  }, shown);
  await button.click();
  const read = (): Promise<number> => button.page().evaluate(() => (window as Window & { shellActionMs?: number }).shellActionMs ?? -1);
  await expect.poll(read, { timeout: 10_000, message: `${shown.selector} was never ${shown.as} after the tap` }).toBeGreaterThanOrEqual(0);
  const elapsed = await read();
  console.log(`[responsive] ${shown.selector} ${shown.as} after ${Math.round(elapsed)} ms`);
  expect(elapsed, `${shown.selector} ${shown.as} after the tap (ms)`).toBeLessThan(1_500);
}

test.describe('Native app: shell responsiveness after launch', () => {
  let user: AndroidUser | undefined;

  test.afterEach(async ({ browserName: _browserName }, testInfo) => {
    await attachAndroidFailureDiagnostics([{ deviceSerial: ANDROID_SERIAL! }], testInfo);
    await closeAndroidUser(user);
    user = undefined;
  });

  test('five bottom tabs and the active top app-bar actions switch immediately', async () => {
    const deviceReady = ANDROID_SERIAL ? await isAndroidDeviceReady(ANDROID_SERIAL) : false;
    test.skip(
      !deviceReady,
      `Configured adb device ${ANDROID_SERIAL || '(none)'} is unavailable — connect it with USB debugging enabled.`,
    );

    const hubGunUrl = `http://${resolveLanIp()}:${HUB_GUN_PORT}/gun`;
    user = await launchAndroidUserViaAdb({ deviceSerial: ANDROID_SERIAL!, hubGunUrl, disableLanDiscovery: true });

    await expect(user.window.locator('#app')).toBeVisible({ timeout: 30_000 });
    await expect(user.window.locator('.nav-btn')).toHaveCount(5, { timeout: 20_000 });

    const bottomViews = ['chatrooms', 'contacts', 'talks', 'me', 'settings'];
    for (const view of bottomViews) {
      const button = user.window.locator(`.nav-btn[data-view="${view}"]`);
      await expect(button).toBeVisible();
      await expectResponsiveAction(button, { selector: `.nav-btn[data-view="${view}"]`, as: 'active' });
    }

    // Top app-bar controls must remain responsive immediately after launch. Keep the same
    // priority as the shipped shell: map/list, create talk and DM inbox should all react without
    // waiting for the background recovery storm (no Broadcast button since OPEN-112).
    const chatroomsTab = user.window.locator('.nav-btn[data-view="chatrooms"]');
    await chatroomsTab.click();
    await expect(chatroomsTab).toHaveClass(/\bactive\b/);
    const showAction = async (selector: string) => {
      const page = user!.window;
      const button = page.locator(selector);
      // The app moves the original button into More when the header is narrow.
      if (!(await button.isVisible())) await page.locator('#app-bar-overflow-btn').click();
      await expect(button).toBeVisible();
      return button;
    };

    // Use explicit toggles so both map and list states are checked rather than just a single
    // default render path. The shell keeps the selected state in localStorage and the visual
    // flag on the button's aria-pressed state.
    for (const selector of ['#chatroom-map-view-btn', '#chatroom-list-view-btn']) {
      const button = await showAction(selector);
      await expectResponsiveAction(button, { selector, as: 'pressed' });
    }

    const talksTab = user.window.locator('.nav-btn[data-view="talks"]');
    await talksTab.click();
    await expect(talksTab).toHaveClass(/\bactive\b/);
    const createTalk = await showAction('#create-talk-btn');
    await expectResponsiveAction(createTalk, { selector: '#talk-editor-form', as: 'visible' });
    await user.window.locator('#close-talk-editor-btn').click();
    // The test can reuse a profile. The inbox is actionable when it has unread messages.
    const inbox = user.window.locator('#dm-inbox-btn');
    await expect(inbox).toBeVisible();
    if (await inbox.isEnabled()) {
      await expectResponsiveAction(inbox, { selector: '#dm-inbox-modal', as: 'visible' });
    }
  });
});
