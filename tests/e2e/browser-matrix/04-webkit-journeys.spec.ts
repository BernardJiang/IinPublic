/**
 * The key journeys with a WebKit user doing every step through the UI (OPEN-121 follow-on
 * "Browser and failure matrix", 2026-11-29): a fresh WebKit identity (J-START-01), then the shared
 * talk-match-chat journey — Talk written and broadcast, received and answered as a match, the
 * conversation and the direct link, a message on the other screen and the DM speed checks
 * (J-TALK-01..03, J-CHAT-01, J-CHAT-04) — once with WebKit writing the Talk and once answering it.
 * The peer is Chromium. 00-chromium-webkit-talk pairs the two engines through a shortcut match.
 *
 * WebKit ↔ WebKit is opt-in (`E2E_WEBKIT_PAIR=1`): two headless WebKit instances on one host never
 * connect their WebRTC link here (2026-11-29: "not connected after ~9 s", every attempt). WebKit
 * offers only mDNS-hidden host candidates and has no switch to turn that off (Chromium's
 * `WebRtcHideLocalIpsWithMdns`), and the test hub has no TURN server. Not run is not passed.
 *
 * Desktop WebKit stands in for an iPhone only; it is not native iPhone qualification (OPEN-21).
 *
 *   npm run test:e2e:mixed-browsers -- tests/e2e/browser-matrix/04-webkit-journeys.spec.ts
 */
import { chromium, webkit, type Browser, type BrowserType, type Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { clearGunForStage2Spec } from '../helpers/e2e-stage-pipeline';
import { bootstrapUser } from '../helpers/talks-matching-flow';
import { WEBRTC_CHROMIUM_ARGS } from '../helpers/webrtc-chromium';
import { talkMatchChatJourney } from '../journeys/talk-match-chat-journey';

const headless = process.env.PW_HEADED !== '1';

test.describe('WebKit through the UI: first start, Talk, match and chat', () => {
  test.describe.configure({ retries: 0 });
  const browsers: Browser[] = [];
  const pages: Page[] = [];

  const open = async (engine: BrowserType, label: string) => {
    const browser = await engine.launch({ headless, ...(engine === chromium ? { args: WEBRTC_CHROMIUM_ARGS } : {}) });
    browsers.push(browser);
    const { page } = await bootstrapUser(browser, label, label.replace(/([a-z])([A-Z])/g, '$1 $2'));
    pages.push(page);
    const id = await page.evaluate(() => String((window as any).__iinpublic_app?.getApp?.()?.currentUser?.id || ''));
    expect(id, `${label} has no identity after first start`).not.toBe('');
    return page;
  };

  test.beforeEach(async ({ e2eWorkerSlot: _ws }) => {
    await clearGunForStage2Spec();
  });

  test.afterEach(async () => {
    await Promise.all(pages.splice(0).map((page) =>
      page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.manualCleanup?.()).catch(() => {})));
    await Promise.all(browsers.splice(0).map((browser) => browser.close().catch(() => {})));
    await clearGunForStage2Spec();
  });

  test('WebKit writes the Talk, Chromium answers → match → messages never wait', async () => {
    test.setTimeout(300_000);
    const alice = await open(webkit, 'WebKitAlice');
    const bob = await open(chromium, 'ChromiumBob');
    const { timings } = await talkMatchChatJourney({ id: 'WebKitAlice', runtime: 'browser', page: alice }, { id: 'ChromiumBob', runtime: 'browser', page: bob });
    test.info().annotations.push({ type: 'timings', description: JSON.stringify(timings) });
  });

  test('Chromium writes the Talk, WebKit answers → match → messages never wait', async () => {
    test.setTimeout(300_000);
    const alice = await open(chromium, 'ChromiumAlice');
    const bob = await open(webkit, 'WebKitBob');
    const { timings } = await talkMatchChatJourney({ id: 'ChromiumAlice', runtime: 'browser', page: alice }, { id: 'WebKitBob', runtime: 'browser', page: bob });
    test.info().annotations.push({ type: 'timings', description: JSON.stringify(timings) });
  });

  test('WebKit ↔ WebKit (opt-in: needs a TURN server or WebKits on two hosts)', async () => {
    test.skip(process.env.E2E_WEBKIT_PAIR !== '1', 'Two headless WebKits on one host never connect WebRTC (mDNS-only host candidates, no TURN in the test hub).');
    test.setTimeout(300_000);
    const alice = await open(webkit, 'WebKitAlice');
    const bob = await open(webkit, 'WebKitBob');
    await talkMatchChatJourney({ id: 'WebKitAlice', runtime: 'browser', page: alice }, { id: 'WebKitBob', runtime: 'browser', page: bob });
  });
});
