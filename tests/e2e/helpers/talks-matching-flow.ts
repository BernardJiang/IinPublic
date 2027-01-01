import { expect, test, type APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test';
import {clearGunDatabases, injectIdbClear, maybeClearGunDatabases, gotoWebApp} from './clear-database';
import { ensureWindowFitsViewport } from './browser-window';
import { attachE2eBrowserTabLabel } from './e2e-tab-title';
import { attachFilteredConsoleLog } from './e2e-console';
import { afterNav, afterSync, E2E_ASSERT_TIMEOUT_MS } from './timing';
import { gunBaseURL, isDirectTalkDeliveryE2e, webAppURLStableChatroom } from './ports';
import {
  TECHSUPPORT_HEADSHOT,
  TECHSUPPORT_NETWORK_ROLE,
  TECHSUPPORT_ROOT_USER_ID,
  TECHSUPPORT_STAGE_NAME,
} from '../../../src/shared/techsupport';
import { TECHSUPPORT_GREETING_TEMPLATES, TECHSUPPORT_ONBOARDING_TIPS_TEMPLATES } from '../../../src/shared/techsupport-greeting';
import { expectCurrentUserIsOrdinaryUser } from './techsupport-contract';
import { openSettingsSection } from './settings-nav';

/** Count distinct talk ids across incoming clusters (one merged cluster may hold many `qa_*` keys). */
export function countIncomingTalkSlots(clusters: unknown): number {
  if (!Array.isArray(clusters)) return 0;
  let n = 0;
  for (const c of clusters) {
    const t = (c as { talkIds?: unknown })?.talkIds;
    if (t && typeof t === 'object' && !Array.isArray(t)) {
      const keys = Object.keys(t as object).filter((k) => !k.startsWith('_'));
      n += keys.length > 0 ? keys.length : 1;
    } else {
      n += 1;
    }
  }
  return n;
}

/** Slack for Gun + UI when the full E2E suite has been running a while (webpack/Gun load). */
const INCOMING_ROW_POLL_MS = E2E_ASSERT_TIMEOUT_MS;
const INCOMING_ROW_FINAL_MS = E2E_ASSERT_TIMEOUT_MS;
const RESPONSE_MODAL_CONTENT_MS = E2E_ASSERT_TIMEOUT_MS;
const RESPONSE_MODAL_DETACHED_MS = E2E_ASSERT_TIMEOUT_MS;

/**
 * Cross-browser delivery budget: the delivery path acks on the SEND side before the
 * receiver has actually recorded the cluster (direct-delivery mode skips peer ACKs and
 * falls back to the mailbox drain, which is seconds-to-tens-of-seconds under load).
 * E2E_ASSERT_TIMEOUT_MS (10s at 4+ workers) races that and intermittently fails — the
 * "clusters=N but not the expected title" class (e.g. stage2/91, stage3/00f). Give the
 * cluster-arrival wait real headroom; single-worker debug budgets only grow slightly
 * because the machine is idle and delivery is fast there anyway.
 */
export const INCOMING_CLUSTER_ARRIVAL_MS =
  E2E_ASSERT_TIMEOUT_MS >= 30_000 ? 45_000 : 60_000;

export type IncomingTalkServerWaitOptions = {
  /** Default 90s; super-user bulk flows can use less once the server already holds clusters. */
  timeout?: number;
  /** Ms between predicate runs after the previous run finishes (Playwright default 50 is chatty for fetch-heavy checks). */
  polling?: number;
};

const noCacheHeaders = { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } as const;

export async function ensureTechSupportStage0Baseline(): Promise<void> {
  const base = gunBaseURL();
  const res = await fetch(`${base}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: TECHSUPPORT_ROOT_USER_ID,
      stageName: TECHSUPPORT_STAGE_NAME,
      headshot: TECHSUPPORT_HEADSHOT,
      profile: [],
      languages: ['en'],
      interests: [],
      networkRole: TECHSUPPORT_NETWORK_ROLE,
      talkFilters: {
        allowedLanguages: ['en'],
        requireGoodGrammar: true,
        blockDirtyWords: true,
        allowedTalkTypes: ['flow', 'survey', 'tag', 'route'],
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    if (!/already|reserved|exists/i.test(text)) {
      throw new Error(`TechSupport seed failed: ${res.status} ${text}`);
    }
  }
  const join = await fetch(`${base}/api/chatrooms/global/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: TECHSUPPORT_ROOT_USER_ID,
      stageName: TECHSUPPORT_STAGE_NAME,
    }),
  });
  if (!join.ok) throw new Error(`TechSupport global join failed: ${join.status} ${await join.text()}`);
}

export async function expectTechSupportGreetingReceived(page: Page, stageName?: string): Promise<void> {
  const onboardingTips = Object.values(TECHSUPPORT_ONBOARDING_TIPS_TEMPLATES).flat();
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ techSupportId, name, tips, welcomes }) => {
            const conversations = ((window as any).__iinpublic_collection?.('myConversations') ?? {});
            return Object.values(conversations).some((conversation: any) => {
              const message = String(conversation?.lastMessage || '');
              // OPEN-32 stopped creating new tab-tip messages, but a restored legacy profile can
              // still have one as its cached preview. Accept that signed-template text as backward
              // compatibility while new profiles are expected to match the greeting branch.
              // The welcome comes in the user's app language (a Chinese phone gets the Chinese one).
              const isGreeting = welcomes.some((welcome: string) => message.includes(welcome))
                && (!name || message.includes(name));
              const isVerifiedTipTemplate = tips.includes(message);
              return (
                conversation?.supportChannel === true &&
                conversation?.otherUserId === techSupportId &&
                (isGreeting || isVerifiedTipTemplate)
              );
            });
          },
          {
            techSupportId: TECHSUPPORT_ROOT_USER_ID,
            name: stageName || '',
            tips: onboardingTips,
            welcomes: Object.values(TECHSUPPORT_GREETING_TEMPLATES).map((template) => template.split('{name}')[0]!.trim()),
          },
        ),
      { timeout: E2E_ASSERT_TIMEOUT_MS, intervals: BOOTSTRAP_POLL_INTERVALS },
    )
    .toBe(true);
}

async function fetchIncomingClustersForUser(
  request: APIRequestContext,
  uid: string,
): Promise<unknown[] | null> {
  const r = await request.get(`${gunBaseURL()}/api/users/${encodeURIComponent(uid)}/incoming-talks`, {
    headers: noCacheHeaders,
  });
  if (!r.ok()) return null;
  const clusters: unknown = await r.json();
  return Array.isArray(clusters) ? clusters : null;
}

function clusterListMatchesTitleSubstring(clusters: unknown[], needleLower: string): boolean {
  if (!needleLower) return false;
  for (const c of clusters as { title?: unknown }[]) {
    if (String(c?.title || '').toLowerCase().includes(needleLower)) return true;
  }
  return false;
}

async function clusterListMatchesTitleViaTalkFetches(
  request: APIRequestContext,
  clusters: unknown[],
  needleLower: string,
): Promise<boolean> {
  if (!needleLower) return false;
  const base = gunBaseURL();
  for (const c of clusters as { talkIds?: Record<string, unknown> }[]) {
    const t = c?.talkIds;
    if (!t || typeof t !== 'object') continue;
    const ids = Object.keys(t).filter((k) => !k.startsWith('_'));
    for (const id of ids) {
      const tr = await request.get(`${base}/api/talks/${encodeURIComponent(id)}`, { headers: noCacheHeaders });
      if (!tr.ok()) continue;
      const td = (await tr.json()) as { title?: unknown };
      if (String(td?.title || '').toLowerCase().includes(needleLower)) return true;
    }
  }
  return false;
}

async function incomingClustersIncludeTitleSubstring(
  request: APIRequestContext,
  uid: string,
  titleSubstring: string,
): Promise<boolean> {
  const clusters = await fetchIncomingClustersForUser(request, uid);
  if (!clusters) return false;
  const needle = titleSubstring.toLowerCase();
  if (clusterListMatchesTitleSubstring(clusters, needle)) return true;
  return clusterListMatchesTitleViaTalkFetches(request, clusters, needle);
}

/**
 * Legacy star-mode wait until the server incoming-talks API lists this title.
 * Pair-direct E2E must use the local Gun wait path below instead.
 *
 * Polls from the Playwright process (not `page.waitForFunction`) so requests hit {@link gunBaseURL}
 * and are not blocked by the web app's Helmet CSP (`connect-src 'self'` only allows the webpack origin).
 *
 * Predicate is optimized for large IN lists (e.g. 20 broadcasts): talk-detail fetches run sequentially
 * with early exit instead of fanning out parallel requests every interval.
 */
/** Pair-direct: wait until the receiver's local Gun IN index contains a cluster matching title. */
export async function waitForIncomingTalkClusterOnLocalGun(
  page: Page,
  titleSubstring: string,
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  // Default to the cross-browser arrival budget (not E2E_ASSERT_TIMEOUT_MS): the
  // sender-side bulk-ack fires before the receiver's mailbox drain has recorded the
  // cluster, so the 10s default intermittently races delivery under worker load.
  const timeout = options?.timeout ?? INCOMING_CLUSTER_ARRIVAL_MS;
  const polling = options?.polling ?? 100;
  await expect
    .poll(
      async () => {
        return page.evaluate(async (n) => {
          const app = (
            window as unknown as {
              __iinpublic_app?: {
                getApp: () => {
                  isDirectTalkDeliveryEnabled?: () => boolean;
                  syncIncomingClustersFromServer?: () => Promise<void>;
                  getLocalIncomingClustersForE2e?: () => Promise<unknown[]>;
                };
              };
            }
          ).__iinpublic_app?.getApp?.();
          if (!app?.isDirectTalkDeliveryEnabled?.()) return 'p0-disabled';
          await app.syncIncomingClustersFromServer?.();
          const list = (await app.getLocalIncomingClustersForE2e?.()) ?? [];
          const hay = JSON.stringify(list);
          return hay.toLowerCase().includes(String(n).toLowerCase()) ? 'ok' : `clusters=${list.length}`;
        }, titleSubstring);
      },
      { timeout, intervals: [polling] },
    )
    .toBe('ok');
}

/** Pair-direct by default, star only when explicitly disabled: wait for an incoming cluster by title. */
export async function waitForIncomingTalkCluster(
  page: Page,
  titleSubstring: string,
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  if (isDirectTalkDeliveryE2e()) {
    await waitForIncomingTalkClusterOnLocalGun(page, titleSubstring, options);
    return;
  }
  await waitForIncomingTalkClusterOnServer(page, titleSubstring, options);
}

export async function localIncomingClustersIncludeTitle(page: Page, titleSubstring: string): Promise<boolean> {
  const needle = titleSubstring.toLowerCase();
  return page.evaluate(async (n) => {
    const app = (
      window as unknown as {
        __iinpublic_app?: { getApp: () => { getLocalIncomingClustersForE2e?: () => Promise<unknown[]> } };
      }
    ).__iinpublic_app?.getApp?.();
    const clusters = ((await app?.getLocalIncomingClustersForE2e?.()) ?? []) as Array<{ title?: string }>;
    return clusters.some((cluster) => String(cluster?.title || '').toLowerCase().includes(n));
  }, needle);
}

/** Poll incoming cluster titles for a user (local Gun in pair-direct, server API in star mode). */
export async function getIncomingClusterTitlesForUser(
  page: Page,
  userId: string,
): Promise<string[]> {
  if (isDirectTalkDeliveryE2e()) {
    return page.evaluate(async () => {
      const app = (
        window as unknown as {
          __iinpublic_app?: { getApp: () => { getLocalIncomingClustersForE2e?: () => Promise<{ title?: string }[]> } };
        }
      ).__iinpublic_app?.getApp?.();
      const clusters = (await app?.getLocalIncomingClustersForE2e?.()) ?? [];
      return clusters.map((c) => String(c?.title || ''));
    });
  }
  const r = await page.context().request.get(
    `${gunBaseURL()}/api/users/${encodeURIComponent(userId)}/incoming-talks`,
    { headers: noCacheHeaders },
  );
  if (!r.ok()) return [];
  const clusters = (await r.json()) as Array<{ title?: string }>;
  return Array.isArray(clusters) ? clusters.map((c) => String(c?.title || '')) : [];
}

export async function incomingClustersIncludeTitleForUser(
  page: Page,
  userId: string,
  titleSubstring: string,
): Promise<boolean> {
  if (isDirectTalkDeliveryE2e()) {
    return localIncomingClustersIncludeTitle(page, titleSubstring);
  }
  return incomingClustersIncludeTitleSubstring(page.context().request, userId, titleSubstring);
}

export async function waitForIncomingTalkClusterOnServer(
  page: Page,
  titleSubstring: string,
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  if (isDirectTalkDeliveryE2e()) {
    await waitForIncomingTalkClusterOnLocalGun(page, titleSubstring, options);
    return;
  }
  const timeout = options?.timeout ?? E2E_ASSERT_TIMEOUT_MS;
  const polling = options?.polling ?? 100;
  const uid = await page.evaluate(() =>
    String(
      (
        window as unknown as {
          __iinpublic_app?: { getApp: () => { currentUser?: { id: string } } };
        }
      ).__iinpublic_app?.getApp?.()?.currentUser?.id || '',
    ),
  );
  if (!uid) throw new Error('waitForIncomingTalkClusterOnServer: no currentUser.id (not logged in?)');
  const request = page.context().request;
  await expect
    .poll(() => incomingClustersIncludeTitleSubstring(request, uid, titleSubstring), {
      timeout,
      intervals: [polling],
    })
    .toBe(true);
}

/** Await server→UI incoming merge (same data as opening Talks tab; avoids racing fire-and-forget emit). */
export async function syncIncomingFromServer(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const app = (
      window as unknown as {
        __iinpublic_app?: {
          getApp: () => { syncIncomingClustersFromServer?: () => Promise<void>; uiManager?: { emit: (ev: string) => void } };
        };
      }
    ).__iinpublic_app?.getApp?.();
    if (app?.syncIncomingClustersFromServer) {
      await app.syncIncomingClustersFromServer();
      return;
    }
    app?.uiManager?.emit?.('needIncomingTalkClusters');
  });
}

/**
 * Decide an incoming Tag/Pair-tag from its compact row controls.
 * Incoming rows can be replaced while peer sync is running, so locate and click the
 * current DOM button instead of retaining a Playwright locator across that refresh.
 */
export async function clickIncomingTagDecision(
  page: Page,
  titleSubstring: string,
  decision: 'like' | 'pass',
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  await page.click('.nav-btn[data-view="talks"]');
  await waitForTabActive(page, 'talks');
  await waitForIncomingTalkCluster(page, titleSubstring, options);
  await syncIncomingFromServer(page);
  await afterSync();

  // Tag rows have no buttons: a tap likes, Delete passes (owner design 2026-10-24).
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const clicked = await page.evaluate(
      ({ title, like }) => {
        const rows = Array.from(document.querySelectorAll<HTMLElement>('.talk-list-item[data-role="incoming"]'));
        const current = rows.find((candidate) => candidate.textContent?.includes(title));
        if (!current) return false;
        if (like) current.click();
        else current.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
        return true;
      },
      { title: titleSubstring, like: decision === 'like' },
    );
    if (clicked) return;

    await syncIncomingFromServer(page);
    await page.waitForTimeout(200);
  }

  throw new Error(`Could not ${decision} incoming tag "${titleSubstring}"`);
}

/** Default pin (San Diego) — kept as the parameterless behavior every existing caller relies on. */
export const DEFAULT_E2E_COORDS = { latitude: 32.7157, longitude: -117.1611 };

export async function pinStableE2eLocation(
  page: Page,
  coords: { latitude: number; longitude: number; accuracy?: number; gps?: boolean } = DEFAULT_E2E_COORDS,
): Promise<void> {
  await page.evaluate(async ({ lat, lng, accuracy, gps }) => {
    (window as Window & { __test_location?: { latitude: number; longitude: number; accuracy: number; gps: boolean } }).__test_location = {
      latitude: lat,
      longitude: lng,
      accuracy,
      gps,
    };
    const app = (window as unknown as { __iinpublic_app?: { getApp: () => any } }).__iinpublic_app?.getApp?.();
    if (!app?.currentUser?.id) return;
    const location = {
      latitude: lat,
      longitude: lng,
      accuracy,
      timestamp: new Date(),
    };
    // Use the app's real location transition so the signed Nearby card is reissued at the new
    // point. Merely assigning currentLocation left the boot-time San Diego card alive for an LA
    // test user until its normal reissue interval elapsed.
    app.updateCurrentLocation?.(location);
    await app.nearbyV3?.service?.refresh?.();
  }, { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy ?? 10, gps: coords.gps !== false });
}

/** Polls in `bootstrapUser`: each runs once per user (~450 users per test:all), so the default
 * 100/250/500/1000 ms steps cost up to a second each time the awaited state lands late. */
const BOOTSTRAP_POLL_INTERVALS = [50, 100, 150, 200];

/** A named step when inside a test (it shows in reports and timings); a plain call otherwise. */
async function timedStep(title: string, body: () => Promise<void>): Promise<void> {
  try {
    test.info();
  } catch {
    return body();
  }
  return test.step(title, body, { box: true });
}

export async function bootstrapUser(
  browser: Browser,
  label: string,
  stageName: string,
  // Heavy specs that bring up many simultaneous browser contexts in one worker (mass/,
  // staged/stage5 capacity, find-similar) starve later cold bootstraps past the 10s default
  // (see timing.ts waitForAppReady doc) — those callers pass a larger budget here.
  appReadyTimeoutMs?: number,
  /** Another app URL (e.g. a small `e2e_capacity`); default the stable-chatroom URL. */
  appUrl: string = webAppURLStableChatroom(),
  /** Set before the app loads, so its first signed Nearby card is born at this point. `accuracy`
   *  (metres, default 10) models a rough fix; `gps: false` a device that only estimates its location (a Traveler). */
  location: { latitude: number; longitude: number; accuracy?: number; gps?: boolean } = DEFAULT_E2E_COORDS,
  /** A phone-like context (touch input, phone viewport) for finger-swipe journeys. */
  touch = false,
  /** Something the browser needs before its first page, such as a clock that is off (wrong-clock.ts). */
  prepare?: (context: BrowserContext) => Promise<void>,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: touch ? { width: 390, height: 844 } : { width: 640, height: 1000 },
    ...(touch ? { hasTouch: true, isMobile: true } : {}),
    deviceScaleFactor: 1,
    // Give every browser context a real browser-level GPS fix as well as the app's deterministic
    // test injection below. This keeps the identity a Resident on every code path; no fallback
    // encounter point or Traveler mode is needed.
    geolocation: { latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy ?? 10 },
  });
  // Firefox WebDriver BiDi rejects the wildcard origin used by newContext({ permissions }).
  await context.grantPermissions(['geolocation'], { origin: new URL(appUrl).origin });
  await prepare?.(context);
  if (process.env.E2E_FORCE_DEDICATED_WORKER === '1') {
    await context.addInitScript(() => {
      Object.defineProperty(window, 'SharedWorker', { value: undefined, configurable: true });
    });
  }
  await context.addInitScript(({ latitude, longitude, accuracy, gps }) => {
    (window as Window & { __test_location?: { latitude: number; longitude: number; accuracy: number; gps: boolean } }).__test_location = {
      latitude,
      longitude,
      accuracy,
      gps,
    };
  }, { latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy ?? 10, gps: location.gps !== false });
  const page = await context.newPage();
  // OPEN-121: timed steps; scripts/test-timing-report.mjs adds up every '⏱ …' step.
  await timedStep('⏱ bootstrap: open app', async () => {
    attachFilteredConsoleLog(page, label);
    // Clear the Web Worker's IndexedDB so each user starts with a fresh local Gun graph.
    await injectIdbClear(page);
    await gotoWebApp(page, appUrl, appReadyTimeoutMs);
    await ensureWindowFitsViewport(page, 640, 1000);
  });
  await timedStep('⏱ bootstrap: name + hub barrier', async () => {
    await page.click('.nav-btn[data-view="settings"]');
    await afterNav();
    await openSettingsSection(page, 'settings-section-profile');
    await page.waitForSelector('#settings-stage-name-input', { timeout: appReadyTimeoutMs ?? E2E_ASSERT_TIMEOUT_MS });
    await page.fill('#settings-stage-name-input', stageName);
    await page.locator('#settings-stage-name-input').blur();
    await expect
      .poll(
        () => page.evaluate(() => (window as any).__iinpublic_app?.getApp?.()?.currentUser?.stageName ?? ''),
        { timeout: appReadyTimeoutMs ?? E2E_ASSERT_TIMEOUT_MS, intervals: BOOTSTRAP_POLL_INTERVALS },
      )
      .toBe(stageName);
    // Rename barrier: peers resolve this user's name through the hub's public user record
    // (getPublicUser prefers the HTTP fast path). Anything captured downstream — broadcast
    // exchange ledgers, match conversations, contact rows/detail — inherits whatever the
    // server serves at capture time, so don't proceed until the rename has landed there.
    // Without this, specs raced the propagation and intermittently froze the generated
    // User<random> name into records that never re-resolve.
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const app = (window as any).__iinpublic_app?.getApp?.();
            const base = app?.getBackendApiBase?.();
            const id = app?.currentUser?.id;
            if (!base || !id) return '';
            try {
              const res = await fetch(`${base}/api/users/${encodeURIComponent(id)}`, { cache: 'no-store' });
              return res.ok ? String(((await res.json()) as { stageName?: string }).stageName || '') : '';
            } catch {
              return '';
            }
          }),
        { timeout: appReadyTimeoutMs ?? E2E_ASSERT_TIMEOUT_MS, intervals: BOOTSTRAP_POLL_INTERVALS },
      )
      .toBe(stageName);
    await expectCurrentUserIsOrdinaryUser(page, stageName);
  });
  await timedStep('⏱ bootstrap: place + support greeting', async () => {
    await page.click('.nav-btn[data-view="chatrooms"]');
    await afterNav();
    await pinStableE2eLocation(page, location);
    await expectTechSupportGreetingReceived(page);
  });
  attachE2eBrowserTabLabel(page, label);
  return { context, page };
}

export async function waitForTabActive(
  page: Page,
  view: 'chatrooms' | 'talks' | 'contacts' | 'answers' | 'me' | 'settings',
): Promise<void> {
  const active = page.locator(`.nav-btn[data-view="${view}"].active`);
  if (!(await active.isVisible().catch(() => false))) {
    await page.locator(`.nav-btn[data-view="${view}"]`).click();
    await afterNav();
  }
  await expect(active).toBeVisible({ timeout: E2E_ASSERT_TIMEOUT_MS });
}

export async function waitForResponseModalClosed(page: Page): Promise<void> {
  await page.waitForSelector('#talk-response-modal', { state: 'detached', timeout: RESPONSE_MODAL_DETACHED_MS });
}

/** POST /received + IN list: wait until incoming index includes this talk id for the page user. */
export async function waitForIncomingTalkId(
  page: Page,
  talkId: string,
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  if (isDirectTalkDeliveryE2e()) {
    await waitForIncomingTalkIdOnLocalGun(page, talkId, options);
    return;
  }
  await waitForIncomingTalkIdOnServer(page, talkId, options);
}

async function waitForIncomingTalkIdOnLocalGun(
  page: Page,
  talkId: string,
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  const tid = String(talkId || '').trim();
  if (!tid) throw new Error('waitForIncomingTalkIdOnLocalGun: empty talkId');
  const timeout = options?.timeout ?? E2E_ASSERT_TIMEOUT_MS;
  const polling = options?.polling ?? 100;
  const clusterHasTalk = (c: { latestTalkId?: unknown; talkIds?: unknown }): boolean => {
    const latest = String(c?.latestTalkId || '');
    if (latest === tid || latest.startsWith(`${tid}__`)) return true;
    const t = c?.talkIds;
    if (t && typeof t === 'object' && !Array.isArray(t)) {
      const keys = Object.keys(t as Record<string, unknown>);
      if (keys.some((k) => k === tid || k.startsWith(`${tid}__`))) return true;
    }
    return false;
  };
  await expect
    .poll(async () => {
      const clusters = await page.evaluate(async () => {
        const app = (
          window as unknown as {
            __iinpublic_app?: { getApp: () => { getLocalIncomingClustersForE2e?: () => Promise<unknown[]> } };
          }
        ).__iinpublic_app?.getApp?.();
        return (await app?.getLocalIncomingClustersForE2e?.()) ?? [];
      });
      return Array.isArray(clusters) && clusters.some((c) => clusterHasTalk(c as { latestTalkId?: unknown; talkIds?: unknown }));
    }, { timeout, intervals: [polling] })
    .toBe(true);
}

/** @deprecated Prefer {@link waitForIncomingTalkId} — star mode only. */
export async function waitForIncomingTalkIdOnServer(
  page: Page,
  talkId: string,
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  const tid = String(talkId || '').trim();
  if (!tid) throw new Error('waitForIncomingTalkIdOnServer: empty talkId');
  const timeout = options?.timeout ?? E2E_ASSERT_TIMEOUT_MS;
  const polling = options?.polling ?? 100;
  const uid = await page.evaluate(() =>
    String(
      (
        window as unknown as {
          __iinpublic_app?: { getApp: () => { currentUser?: { id: string } } };
        }
      ).__iinpublic_app?.getApp?.()?.currentUser?.id || '',
    ),
  );
  if (!uid) throw new Error('waitForIncomingTalkIdOnServer: no currentUser.id (not logged in?)');
  const request = page.context().request;
  const clusterHasTalk = (c: { latestTalkId?: unknown; talkIds?: unknown }): boolean => {
    const latest = String(c?.latestTalkId || '');
    if (latest === tid || latest.startsWith(`${tid}__`)) return true;
    const t = c?.talkIds;
    if (t && typeof t === 'object' && !Array.isArray(t)) {
      const keys = Object.keys(t as Record<string, unknown>);
      if (keys.some((k) => k === tid || k.startsWith(`${tid}__`))) return true;
    }
    return false;
  };
  await expect
    .poll(async () => {
      const clusters = await fetchIncomingClustersForUser(request, uid);
      if (!clusters) return false;
      return clusters.some((c) => clusterHasTalk(c as { latestTalkId?: unknown; talkIds?: unknown }));
    }, { timeout, intervals: [polling] })
    .toBe(true);
}

/**
 * Open IN row by stable talk id (content-hash `qa_*` or UUID).
 * Optional `titleSubstring` matches the IN row title when `data-talk-id` / `data-identity-key` are empty in DOM.
 */
export async function openIncomingTalkModalByTalkId(
  page: Page,
  talkId: string,
  titleSubstring?: string,
): Promise<void> {
  const tid = String(talkId || '').trim();
  if (!tid) throw new Error('openIncomingTalkModalByTalkId: empty talkId');
  await page.click('.nav-btn[data-view="talks"]');
  await waitForTabActive(page, 'talks');
  await waitForIncomingTalkId(page, tid);
  await syncIncomingFromServer(page);
  await afterSync();
  const rowByAttrs = page.locator(
    `.talk-list-item[data-role="incoming"][data-talk-id="${tid}"], .talk-list-item[data-role="incoming"][data-identity-key="${tid}"]`,
  );
  const rowByTitle =
    titleSubstring && titleSubstring.trim().length > 0
      ? page.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: titleSubstring })
      : null;
  const row = rowByTitle ? rowByAttrs.or(rowByTitle) : rowByAttrs;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      await expect(row.first()).toBeVisible({ timeout: INCOMING_ROW_POLL_MS });
      break;
    } catch {
      await syncIncomingFromServer(page);
      await page.click('.nav-btn[data-view="chatrooms"]');
      await waitForTabActive(page, 'chatrooms');
      await afterSync();
      await page.click('.nav-btn[data-view="talks"]');
      await waitForTabActive(page, 'talks');
      await afterSync();
    }
  }
  await expect(row.first()).toBeVisible({ timeout: INCOMING_ROW_FINAL_MS });
  const modal = page.locator('#talk-response-modal .modal-content');
  const openDeadline = Date.now() + RESPONSE_MODAL_CONTENT_MS;
  while (Date.now() < openDeadline) {
    const clicked = await page.evaluate((title) => {
      const rows = Array.from(document.querySelectorAll<HTMLElement>('.talk-list-item[data-role="incoming"]'));
      const current = rows.find((candidate) => candidate.textContent?.includes(title));
      const button = current?.querySelector<HTMLButtonElement>('button.view-talk-btn');
      if (!button) return false;
      // view-talk-btn is handled by the talks-list body CLICK delegation (talks-list-view.ts),
      // not the mousedown one — a synthetic mousedown alone is a no-op since v1.0.64.
      button.click();
      return true;
    }, titleSubstring);
    if (clicked) {
      try {
        await modal.waitFor({ state: 'visible', timeout: RESPONSE_MODAL_CONTENT_MS });
        return;
      } catch {
        // The incoming list refreshed between lookup and handler completion.
      }
    }
    await syncIncomingFromServer(page);
    await page.waitForTimeout(200);
  }
  await expect(modal).toBeVisible({ timeout: 1_000 });
}

/** Open an incoming talk via the View button (more reliable than row click for Gun-synced rows). */
export async function openIncomingTalkModal(
  page: Page,
  titleSubstring: string,
  options?: IncomingTalkServerWaitOptions,
): Promise<void> {
  await page.click('.nav-btn[data-view="talks"]');
  await waitForTabActive(page, 'talks');
  await waitForIncomingTalkCluster(page, titleSubstring, options);
  await syncIncomingFromServer(page);
  await afterSync();
  const row = page.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: titleSubstring });
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      await expect(row.first()).toBeVisible({ timeout: INCOMING_ROW_POLL_MS });
      break;
    } catch {
      await syncIncomingFromServer(page);
      await page.click('.nav-btn[data-view="chatrooms"]');
      await waitForTabActive(page, 'chatrooms');
      await afterSync();
      await page.click('.nav-btn[data-view="talks"]');
      await waitForTabActive(page, 'talks');
      await afterSync();
    }
  }
  await expect(row.first()).toBeVisible({ timeout: INCOMING_ROW_FINAL_MS });
  // The incoming list re-renders on every Gun sync tick, so a Playwright click can spend
  // its whole actionTimeout in "element is not stable / detached" retries under load
  // (observed in 00l-chatroom-talks-ui-regressions on the 8-worker light shard). Trigger
  // the CURRENT button via the DOM instead. view-talk-btn is handled by the talks-list body
  // CLICK delegation (talks-list-view.ts; moved off mousedown in v1.0.64), so a synchronous
  // `button.click()` on the current node is enough. Then wait the FULL modal budget: opening
  // the dialog fetches the talk from the server and can take many seconds under load, so
  // re-triggering on a short poll would keep restarting that load.
  const viewModal = page.locator('#talk-response-modal .modal-content');
  for (let attempt = 0; attempt < 3; attempt++) {
    const clicked = await page.evaluate((title) => {
      const rows = Array.from(document.querySelectorAll<HTMLElement>('.talk-list-item[data-role="incoming"]'));
      const current = rows.find((candidate) => candidate.textContent?.includes(title));
      const button = current?.querySelector<HTMLButtonElement>('button.view-talk-btn');
      if (!button) return false;
      button.click();
      return true;
    }, titleSubstring);
    if (!clicked) {
      // Row list mid-render — let it settle and look again.
      await page.waitForTimeout(200);
      continue;
    }
    try {
      await viewModal.waitFor({ state: 'visible', timeout: RESPONSE_MODAL_CONTENT_MS });
      return;
    } catch {
      // Click was swallowed by a re-render or the load stalled — one more attempt.
    }
  }
  await expect(viewModal).toBeVisible({ timeout: 1_000 });
}

/**
 * Open the response dialog with saved auto-answers applied (flattened prefs / chatbot path).
 * Normal {@link openIncomingTalkModal} skips auto so browsing IN rows does not instantly complete a match.
 */
export async function openIncomingTalkModalWithAutoAnswers(
  page: Page,
  titleSubstring: string,
): Promise<void> {
  await page.click('.nav-btn[data-view="talks"]');
  await waitForTabActive(page, 'talks');
  await waitForIncomingTalkCluster(page, titleSubstring);
  await syncIncomingFromServer(page);
  await afterSync();
  const row = page.locator('.talk-list-item[data-role="incoming"]').filter({ hasText: titleSubstring });
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      await expect(row.first()).toBeVisible({ timeout: INCOMING_ROW_POLL_MS });
      break;
    } catch {
      await syncIncomingFromServer(page);
      await page.click('.nav-btn[data-view="chatrooms"]');
      await waitForTabActive(page, 'chatrooms');
      await afterSync();
      await page.click('.nav-btn[data-view="talks"]');
      await waitForTabActive(page, 'talks');
      await afterSync();
    }
  }
  await expect(row.first()).toBeVisible({ timeout: INCOMING_ROW_FINAL_MS });
  const talkId = await row.first().getAttribute('data-talk-id');
  if (!talkId) {
    throw new Error(`openIncomingTalkModalWithAutoAnswers: missing data-talk-id for "${titleSubstring}"`);
  }
  await page.evaluate(async (id: string) => {
    const app = (window as unknown as { __iinpublic_app?: { getApp: () => any } }).__iinpublic_app?.getApp?.();
    if (typeof app?.openTalkResponseDialogWithAuto === 'function') {
      await app.openTalkResponseDialogWithAuto(id);
      return;
    }
    if (!app?.talkService?.getTalkWithRetry || !app?.uiManager?.showTalkResponseDialog) {
      throw new Error('App not ready (openTalkResponseDialogWithAuto or talkService/uiManager)');
    }
    const talk = await app.talkService.getTalkWithRetry(id);
    if (!talk) throw new Error(`Could not load talk: ${id}`);
    app.uiManager.showTalkResponseDialog(talk, { skipAutoAnswer: false });
  }, talkId);
  await page.waitForSelector('#talk-response-modal .modal-content', { timeout: RESPONSE_MODAL_CONTENT_MS });
}

/**
 * Third-party mesh forwarding (relaying frames between two other peers) is an explicit opt-in
 * since Nearby became the active model (DEFAULT_FORWARDING_SETTINGS in
 * src/shared/mesh-forwarding-policy.ts). Specs that assert multi-hop relay turn it on per page.
 */
export async function enableMeshForwarding(pages: Page[]): Promise<void> {
  await Promise.all(pages.map((page) => page.evaluate(() => {
    (window as any).__iinpublic_app?.getApp?.()?.peerMeshService?.updateForwardingSettings?.({
      enabled: true,
      wifiForwarding: true,
    });
  })));
}

/**
 * Actively establish ≥1 connected mesh neighbor on every page, re-warming while waiting.
 *
 * A single warm pass followed by a passive `expect.poll` flakes under parallel load
 * (PW_WORKERS≥4): a 10s WebRTC connect timeout plus a transport reset/re-offer cycle
 * can exceed a 15–30s passive window when many Chromium instances contend for CPU.
 * Re-issuing `warmMeshConnectionToPeer` keeps posting fresh offers (each warm call
 * internally retries joinRoom up to 4×) until the link lands or the deadline expires.
 */
export async function ensureMeshNeighbors(
  peers: ReadonlyArray<{ label: string; page: Page; otherIds: string[] }>,
  timeoutMs = 90_000,
): Promise<void> {
  const connectedCount = (page: Page) =>
    page.evaluate(() => {
      const app = (window as any).__iinpublic_app?.getApp?.() as any;
      return app?.peerMeshService?.getDiagnostics?.()?.connectedNeighborCount ?? 0;
    });
  const warm = (page: Page, otherIds: string[]) =>
    page.evaluate(async (ids: string[]) => {
      const app = (window as any).__iinpublic_app?.getApp?.() as any;
      if (!app?.warmMeshConnectionToPeer) return;
      for (const id of ids) {
        await app.warmMeshConnectionToPeer(id).catch(() => { /* best-effort */ });
      }
    }, otherIds);

  const deadline = Date.now() + timeoutMs;
  // First pass in parallel — the common case connects here.
  await Promise.all(peers.map(({ page, otherIds }) => warm(page, otherIds).catch(() => {})));
  for (;;) {
    const counts = await Promise.all(
      peers.map(({ page }) => connectedCount(page).catch(() => 0)),
    );
    const pending = peers.filter((_, i) => counts[i] <= 0);
    if (pending.length === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(
        `ensureMeshNeighbors: no connected mesh neighbors after ${timeoutMs}ms: ` +
        pending.map((p) => p.label).join(', '),
      );
    }
    await Promise.all(pending.map(({ page, otherIds }) => warm(page, otherIds).catch(() => {})));
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/**
 * Close pages/contexts, manualCleanup, clear Gun — use in beforeEach for multi-user talks suites.
 * docs/TODO.md §K4: callers should pass their own stage's `clearGunForStageNSpec` (this helper
 * is shared across stage2/stage3/isolated specs with different user counts, so there's no single
 * correct stage to default to here) — `maybeClearGunDatabases` stays as the fallback only for a
 * caller that genuinely doesn't care about loading a stage snapshot.
 */
export async function resetTalksMatchingSession(
  pages: { tom?: Page; jerry?: Page; bob?: Page },
  contexts: { tom?: BrowserContext; jerry?: BrowserContext; bob?: BrowserContext },
  clearFn: () => Promise<void> = maybeClearGunDatabases,
): Promise<void> {
  const closePage = async (p?: Page) => {
    if (!p) return;
    try {
      await p.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false })).catch(() => {});
    } catch {}
    await p.close().catch(() => {});
  };
  await closePage(pages.tom);
  await closePage(pages.jerry);
  await closePage(pages.bob);
  await contexts.tom?.close().catch(() => {});
  await contexts.jerry?.close().catch(() => {});
  await contexts.bob?.close().catch(() => {});
  await clearFn();
}

export async function finalCleanupPages(
  pages: { tom?: Page; jerry?: Page; bob?: Page },
  contexts: { tom?: BrowserContext; jerry?: BrowserContext; bob?: BrowserContext },
): Promise<void> {
  const cleanup = async (p?: Page) => {
    if (!p) return;
    try {
      await p.evaluate(() => (window as any).__iinpublic_app?.getApp()?.manualCleanup({ settle: false }));
    } catch {}
  };
  await cleanup(pages.tom);
  await cleanup(pages.jerry);
  await cleanup(pages.bob);
  await pages.tom?.close();
  await pages.jerry?.close();
  await pages.bob?.close();
  await contexts.tom?.close();
  await contexts.jerry?.close();
  await contexts.bob?.close();
}

/**
 * Talks-tab row gestures (ui-manager.ts `bindTalksRowGestures`): press-hold-release without
 * moving opens the same details popup the old ℹ️ button opened (500ms threshold in product
 * code; held here for 650ms for margin). Dispatches real mouse events so the product's
 * `pointerdown`/`pointerup` listeners fire exactly as they would for a user.
 */
/**
 * Makes sure a gesture at (x, y) lands on `row` itself. A toast (`.notification`) can pop up over a
 * row at any moment (since the stats strip left the Talks tab, 2026-11-16, rows start higher), and
 * the next one can appear between a check and the press. So while the gesture runs, toasts let
 * pointer events through (a person would wait or swipe it away); anything else covering the point
 * fails here instead of being gestured on. Call the returned function when the gesture is done.
 */
export async function ensurePointOnRow(page: Page, row: import('@playwright/test').Locator, x: number, y: number): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    if (document.getElementById('e2e-toasts-pass-through')) return;
    const style = document.createElement('style');
    style.id = 'e2e-toasts-pass-through';
    style.textContent = '.notification { pointer-events: none !important; }';
    document.head.appendChild(style);
  });
  const release = async () => { await page.evaluate(() => document.getElementById('e2e-toasts-pass-through')?.remove()).catch(() => undefined); };
  const onRow = () => row.evaluate((element, [px, py]) => {
    const hit = document.elementFromPoint(px!, py!);
    return !!hit && (hit === element || element.contains(hit));
  }, [x, y]).catch(() => false);
  for (const deadline = Date.now() + 3_000; Date.now() < deadline; ) {
    if (await onRow()) return release;
    await page.waitForTimeout(100);
  }
  await release();
  throw new Error(`a gesture at (${Math.round(x)}, ${Math.round(y)}) would not land on its row`);
}

export async function longPressTalkRow(page: Page, row: import('@playwright/test').Locator): Promise<void> {
  // The Talks list re-renders when a row's stats or broadcast state arrive, so the row can be
  // detached for a frame between scrolling and measuring: measure again rather than fail.
  let box: Awaited<ReturnType<typeof row.boundingBox>> = null;
  for (const deadline = Date.now() + 5_000; !box && Date.now() < deadline; ) {
    await row.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => undefined);
    box = await row.boundingBox().catch(() => null);
    if (!box) await page.waitForTimeout(100);
  }
  if (!box) throw new Error('longPressTalkRow: row has no bounding box (not visible?)');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const release = await ensurePointOnRow(page, row, x, y);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await release();
}

/**
 * Talks-tab row gestures: incoming down = retain, left = Ignore/Pass, Tag/Pair-tag right = Like;
 * outgoing left = delete.
 * 100px comfortably clears the product's 64px commit threshold.
 */
export async function dragTalkRow(
  page: Page,
  row: import('@playwright/test').Locator,
  direction: 'up' | 'down' | 'left' | 'right',
): Promise<void> {
  // The Talks list redraws when arrivals land; a row caught mid-redraw has no box for a moment
  // (release test:all 2026-11-19, stage2/82), so measure again until it is drawn.
  let box: { x: number; y: number; width: number; height: number } | null = null;
  for (let attempt = 0; attempt < 20 && !box; attempt++) {
    if (attempt > 0) await page.waitForTimeout(250);
    await row.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'center' })).catch(() => undefined);
    box = await row.boundingBox().catch(() => null);
  }
  if (!box) throw new Error('dragTalkRow: row has no bounding box after 5 s (not visible?)');
  // Start at the far edge from the direction of travel so a short chip near the screen edge can
  // still be dragged its full distance without leaving the window.
  const startX = direction === 'left' ? box.x + box.width - 6 : direction === 'right' ? box.x + 6 : box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const [dx, dy] = direction === 'up'
    ? [0, -100]
    : direction === 'down'
      ? [0, 100]
      : direction === 'right'
        ? [100, 0]
        : [-100, 0];
  const release = await ensurePointOnRow(page, row, startX, startY);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx * 0.3, startY + dy * 0.3, { steps: 3 });
  await page.mouse.move(startX + dx, startY + dy, { steps: 5 });
  await page.mouse.up();
  await release();
}

/**
 * A finger swipe on a row through real touch input (CDP touch events), the way a phone sends it:
 * the browser decides between scrolling and the row's swipe from the row's `touch-action`.
 */
export async function touchSwipeTalkRow(
  page: Page,
  row: import('@playwright/test').Locator,
  direction: 'left' | 'right',
): Promise<void> {
  await row.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'center' }));
  const box = await row.boundingBox();
  if (!box) throw new Error('touchSwipeTalkRow: row has no bounding box');
  const cdp = await page.context().newCDPSession(page);
  const x0 = box.x + box.width / 2;
  const y0 = box.y + box.height / 2;
  const step = direction === 'left' ? -10 : 10;
  // The welcome toast lands just after start-up (2026-12-03) and can sit over the row: a finger
  // swipe went to the toast and was cancelled (stage1/83). Toasts let the gesture through, as for
  // the mouse gestures.
  const release = await ensurePointOnRow(page, row, x0, y0);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + i * step, y: y0 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await release();
    await cdp.detach().catch(() => undefined);
  }
}
