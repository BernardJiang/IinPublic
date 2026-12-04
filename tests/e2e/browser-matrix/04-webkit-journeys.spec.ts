/**
 * The key journeys with a WebKit user doing every step through the UI (OPEN-121 follow-on
 * "Browser and failure matrix", 2026-11-29): a fresh WebKit identity (J-START-01), then the shared
 * talk-match-chat journey — Talk written and broadcast, received and answered as a match, the
 * conversation and the direct link, a message on the other screen and the DM speed checks
 * (J-TALK-01..03, J-CHAT-01, J-CHAT-04) — once with WebKit writing the Talk and once answering it.
 * The peer is Chromium. 00-chromium-webkit-talk pairs the two engines through a shortcut match.
 *
 * WebKit ↔ WebKit (the iPhone ↔ iPhone stand-in) goes through a TURN server: two headless WebKits
 * on one host never connect directly (2026-11-29: "not connected after ~9 s", every attempt), since
 * WebKit offers only mDNS-hidden host candidates and has no switch to turn that off. Since
 * 2026-12-03 the spec runs a local TURN server that checks credentials as production coturn does,
 * the hub mints them (`/api/turn-credentials`), and the pages ask for them (`?e2e_hub_turn=1`), so
 * this also covers the app's TURN relay path, which no other test reached.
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
import { gunBaseURL, webAppURLStableChatroom } from '../helpers/ports';
import { e2eTurnPort, startLocalTurnServer } from '../helpers/local-turn-server';

const headless = process.env.PW_HEADED !== '1';

test.describe('WebKit through the UI: first start, Talk, match and chat', () => {
  test.describe.configure({ retries: 0 });
  const browsers: Browser[] = [];
  const pages: Page[] = [];

  const open = async (engine: BrowserType, label: string, options: { hubTurn?: boolean } = {}) => {
    const browser = await engine.launch({ headless, ...(engine === chromium ? { args: WEBRTC_CHROMIUM_ARGS } : {}) });
    browsers.push(browser);
    const appUrl = options.hubTurn ? `${webAppURLStableChatroom()}&e2e_hub_turn=1` : undefined;
    const { page } = await bootstrapUser(browser, label, label.replace(/([a-z])([A-Z])/g, '$1 $2'), undefined, appUrl);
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

  test('WebKit ↔ WebKit through the hub\'s TURN relay → match → messages never wait', async () => {
    test.setTimeout(300_000);
    const hubPort = Number(new URL(gunBaseURL()).port);
    const turn = await startLocalTurnServer(e2eTurnPort(hubPort - 8080));
    try {
      const alice = await open(webkit, 'WebKitAlice', { hubTurn: true });
      const bob = await open(webkit, 'WebKitBob', { hubTurn: true });
      // The hub mints credentials for this TURN server (mixed-browser runs, playwright.config.ts).
      const minted = await alice.evaluate(async (hub) => (await fetch(`${hub}/api/turn-credentials`)).json(), gunBaseURL());
      expect(minted.urls, 'the hub has no TURN server configured (run with E2E_MIXED_BROWSER=1)').toContain(`turn:127.0.0.1:${turn.port}?transport=udp`);
      const { timings } = await talkMatchChatJourney({ id: 'WebKitAlice', runtime: 'browser', page: alice }, { id: 'WebKitBob', runtime: 'browser', page: bob });
      test.info().annotations.push({ type: 'timings', description: JSON.stringify(timings) });
      expect(turn.relaysSeen(), 'the WebKits connected without the TURN relay').toBeGreaterThan(0);
    } finally {
      turn.stop();
    }
  });
});
