/** J-TALK-07 on real Android. The spec clears the explicitly selected phone's app data. */
import { expect, test } from '@playwright/test';
import { networkInterfaces } from 'node:os';
import { userWithId } from '../helpers/chosen-user-id';
import { hideBrowserHostAddress, hiddenBrowserAddressEvidence } from '../helpers/hidden-browser-address';
import type { TestActor } from '../helpers/test-actor';
import { WEBRTC_CHROMIUM_ARGS } from '../helpers/webrtc-chromium';
import { matchIntoConversation } from '../journeys/talk-match-chat-journey';
import { closeUsers, JOURNEY_COORDS, openUser, userId, type JourneyUser } from '../phone-path/phone-path-helpers';
import { bootstrapNativeWindow, enterNearbyAt } from './helpers/native-app';
import {
  attachAndroidFailureDiagnostics, closeAndroidUser, isAndroidDeviceReady, isLocalTestHub, launchAndroidUserViaAdb, resetAndroidAppData,
  type AndroidUser,
} from './helpers/native-app-android';

const RUN = process.env.E2E_REAL_ANDROID_BROWSER_TALK === '1';
const SERIAL = process.env.NATIVE_APP_ANDROID_SERIAL?.trim() || '';
const HUB_PORT = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const WEB_PORT = HUB_PORT - 8080 + 3001; // The companion web server in native-app/playwright.config.ts.
process.env.E2E_PORT_OFFSET = String(HUB_PORT - 8080);
test.use({ launchOptions: { args: WEBRTC_CHROMIUM_ARGS } });

function lanHost(): string {
  if (process.env.NATIVE_APP_ANDROID_HOST) return process.env.NATIVE_APP_ANDROID_HOST;
  for (const addresses of Object.values(networkInterfaces())) {
    const address = addresses?.find((entry) => entry.family === 'IPv4' && !entry.internal);
    if (address) return address.address;
  }
  throw new Error('Set NATIVE_APP_ANDROID_HOST to the test host’s LAN address');
}

test.describe('J-TALK-07: real Android and a browser exchange Talks and DMs', () => {
  test.skip(!RUN || !SERIAL, 'Set E2E_REAL_ANDROID_BROWSER_TALK=1 and NATIVE_APP_ANDROID_SERIAL to a phone approved for an app-data reset.');

  let phone: AndroidUser | undefined;
  let web: JourneyUser | undefined;

  test.afterEach(async ({ browserName: _browserName }, testInfo) => {
    try {
      await attachAndroidFailureDiagnostics(phone ? [phone] : [], testInfo);
    } finally {
      await Promise.all([closeUsers(web), closeAndroidUser(phone)]);
      web = phone = undefined;
    }
  });

  for (const scenario of [
    { title: 'Android writes the Talk and Chromium answers', browserWrites: false, hidesAddress: false },
    { title: 'Chromium writes the Talk and Android answers', browserWrites: true, hidesAddress: false },
    { title: 'Chromium offers with a masked local address and Android answers', browserWrites: true, hidesAddress: true },
  ]) {
    test(scenario.title, async ({ browser }, testInfo) => {
      test.setTimeout(600_000);
      const hubGunUrl = `http://${lanHost()}:${HUB_PORT}/gun`;
      expect(isLocalTestHub(hubGunUrl), 'the phone must use a local test hub').toBe(true);
      test.skip(!(await isAndroidDeviceReady(SERIAL)), 'The selected Android device is unavailable.');
      // Get the browser ready before clearing the phone. Loopback gives Chromium a secure origin.
      web = await openUser(browser, 'Web', 'hub', {
        baseUrl: `http://127.0.0.1:${WEB_PORT}`,
        ...(scenario.hidesAddress ? { initScript: [userWithId('lowest'), hideBrowserHostAddress] } : {}),
      });
      await bootstrapNativeWindow(web.page, 'Browser peer', { waitForSupportGreeting: false, pinStableLocation: false });
      await resetAndroidAppData(SERIAL);
      phone = await launchAndroidUserViaAdb({ deviceSerial: SERIAL, hubGunUrl });
      await bootstrapNativeWindow(phone.window, 'Android peer', {
        waitForSupportGreeting: false, readinessTimeoutMs: 150_000, pinStableLocation: false,
      });
      const location = { ...JOURNEY_COORDS, accuracy: 10, timestamp: Date.now() };
      await Promise.all([enterNearbyAt(web.page, location), enterNearbyAt(phone.window, location)]);

      const android: TestActor = { id: 'Android', runtime: 'android-webview', page: phone.window };
      const chromium: TestActor = { id: 'Chromium', runtime: 'browser', page: web.page };
      if (scenario.hidesAddress) {
        expect(await userId(web.page) < await userId(phone.window), 'the browser must offer the connection').toBe(true);
      }
      const [author, responder] = scenario.browserWrites ? [chromium, android] : [android, chromium];
      await matchIntoConversation(author, responder);

      const run = Date.now();
      for (const [sender, receiver] of [[android, chromium], [chromium, android]] as const) {
        const text = `${sender.id} says hello ${run}`;
        await sender.page.locator('#conversation-message-input').fill(text);
        await sender.page.locator('#send-conversation-message').click();
        const received = receiver.page.locator('#conversation-messages .message-text').filter({ hasText: text });
        await expect(received).toBeVisible({ timeout: 30_000 });
        await expect(received).toHaveCount(1);
      }
      if (scenario.hidesAddress) {
        const { maskedHostCandidates, links } = await hiddenBrowserAddressEvidence(web.page);
        testInfo.annotations.push({ type: 'maskedHostCandidates', description: String(maskedHostCandidates) });
        expect(maskedHostCandidates, 'the browser sent masked host candidates').toBeGreaterThan(0);
        // Only this phone: the hub still lists whoever an earlier test closed, and those never answer.
        const phoneId = (await userId(phone.window)).slice(-8);
        const toPhone = links.filter((line) => line.startsWith(`[p2p] ${phoneId} `));
        expect(toPhone.some((line) => line.includes('connected (offering side)')), links.join('\n')).toBe(true);
        expect(toPhone.filter((line) => line.includes('timed out')), 'the phone answered within the connection attempt').toEqual([]);
      }
    });
  }
});
