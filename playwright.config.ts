import { defineConfig, devices } from '@playwright/test';
import { assertNotFetchForbiddenPort } from './tests/e2e/helpers/ports';
import { E2E_TURN_SECRET, e2eTurnPort } from './tests/e2e/helpers/local-turn-server';

/** Milliseconds between browser actions (CLI has no --slow-mo). Example: `PW_SLOW_MO=1000 npm run test:e2e -- …` */
const pwSlowMo = process.env.PW_SLOW_MO;
const slowMoMs =
  pwSlowMo != null && pwSlowMo !== ''
    ? Number(pwSlowMo)
    : undefined;
const webrtcLaunchArgs = [
  '--disable-features=WebRtcHideLocalIpsWithMdns',
];
const launchOptions = {
  args: webrtcLaunchArgs,
  ...(typeof slowMoMs === 'number' && !Number.isNaN(slowMoMs) && slowMoMs >= 0
    ? { slowMo: slowMoMs }
    : {}),
};
// WebKit/Firefox must not inherit the chromium-only launch args
// (--disable-features=… is a Chromium flag; other engines can refuse to start on
// unknown flags). Non-chromium projects override use.launchOptions with this.
const nonChromiumLaunchOptions = {
  ...(typeof slowMoMs === 'number' && !Number.isNaN(slowMoMs) && slowMoMs >= 0
    ? { slowMo: slowMoMs }
    : {}),
};

/**
 * Parallel-worker configuration.
 *
 *   PW_WORKERS=1 (default) → single worker, same behaviour as before option B.
 *   PW_WORKERS=2+         → N workers, each with its own Gun server on 8080+i and
 *                           webpack dev-server on 3001+i. Tests pick the port from
 *                           TEST_PARALLEL_INDEX via helpers/ports.ts and the baseURL
 *                           fixture in helpers/fixtures.ts.
 *
 * A shared Gun graph would otherwise let one test's chatroom members or talks
 * bleed into another, so per-worker server isolation is the only safe way to go parallel.
 */
/** Accept `PW_WORKER` as a typo-alias for `PW_WORKERS`. */
const parsedWorkers = Number(process.env.PW_WORKERS ?? process.env.PW_WORKER);
const STAGE_PIPELINE = process.env.E2E_STAGE_PIPELINE === '1' || process.env.E2E_STAGE_PIPELINE === 'true';

const NUM_WORKERS = STAGE_PIPELINE
  ? 1
  : Number.isFinite(parsedWorkers) && parsedWorkers >= 1
    ? Math.floor(parsedWorkers)
    : 1;

const explicitAssertTimeout = Number(process.env.E2E_ASSERT_TIMEOUT_MS || '');
const E2E_ASSERT_TIMEOUT_MS =
  Number.isFinite(explicitAssertTimeout) && explicitAssertTimeout > 0
    ? explicitAssertTimeout
    : NUM_WORKERS >= 16
      ? 30_000
      : NUM_WORKERS >= 8
        ? 20_000
        : 10_000;
// Let helpers (e.g. clear-database) know whether multiple workers share disk paths.
process.env.PW_WORKERS = String(NUM_WORKERS);

/**
 * Per-test ceiling. Parallel runs (PW_WORKERS≥4) use 2 min/test;
 * single-worker debug keeps 5 min. Helpers use E2E_ASSERT_TIMEOUT_MS (10s) for polls — fail fast.
 */
const E2E_TEST_TIMEOUT_MS = NUM_WORKERS >= 4 ? 120_000 : 300_000;
const FORCE_HEADLESS = !!process.env.CI || process.env.PW_HEADLESS === '1' || NUM_WORKERS >= 4;
// E2E_VIDEO=off disables failure videos explicitly (e.g. CPU-constrained sandboxes where
// recording overhead pushes specs past their runtime budget).
const VIDEO_MODE: 'off' | 'retain-on-failure' =
  process.env.E2E_VIDEO === 'off' || NUM_WORKERS >= 16 ? 'off' : 'retain-on-failure';
const E2E_P2P_NODE_ENABLED =
  process.env.E2E_P2P_NODE_ENABLED === '1' ||
  process.env.E2E_P2P_NODE_ENABLED === 'true'
    ? '1'
    : '0';

/**
 * Heavy multi-browser specs (4–10 real browser processes each). At high PW_WORKERS they
 * oversubscribe the machine and flake — see docs/testing/retry-dependence-inventory.md.
 * They run in a separate low-worker shard (`test:e2e:parallel` chains light → heavy):
 * E2E_SKIP_HEAVY=1 excludes them from the high-worker light run; the heavy run targets these
 * paths directly at PW_WORKERS=2, where E2E_ASSERT_TIMEOUT_MS is 10s and the machine is not
 * oversubscribed — so they pass within a small budget, no retries / inflated timeouts.
 */
const HEAVY_SPEC_PATTERNS = [
  /mass\//,
  /staged\/stage4-four-user\//,
  /staged\/stage5-multi-user\//,
  /talks-matching\//,
  // Cross-platform harness (item G): two browser clients on the shared hub. Multi-browser,
  // so it rides the low-worker heavy shard and is skipped from the high-worker light run;
  // `npm run test:e2e:cross-platform` targets the path directly.
  /cross-platform\//,
  // Multi-browser staged specs that race only under the high-worker light shard, not at
  // PW_WORKERS=2 (Gun peer-teardown ghost membership inflating headcount, and mesh
  // talk-delivery timing). They pass deterministically at low concurrency, so they ride the
  // same low-worker heavy shard as the rest — keeping the 20-worker light run fast and green.
  // See docs/testing/retry-dependence-inventory.md.
  /staged\/stage2-two-user\/01-login-two-users-headcount\.spec\.ts/,
  /staged\/stage3-three-user\/02-multi-user-headcount\.spec\.ts/,
  /staged\/stage3-three-user\/09-four-types-chatbot\.spec\.ts/,
  // One 6-minute test: in the light run it started ~6 min in (files go in name order) and ran
  // alone at the end. test:all gives it its own lane from the start of wave 1 (OPEN-121).
  /staged\/stage3-three-user\/00-three-user-talk-matrix\.spec\.ts/,
];
const SKIP_HEAVY = process.env.E2E_SKIP_HEAVY === '1';

// E2E_RUN_ID (exported by scripts/run-test-all.sh) namespaces this invocation's blob reports
// under blob-report/<runId>/. A hung playwright process from an EARLIER run writes its blob
// only when it finally exits — without the namespace it would drop a stale zip into a later
// run's blob-report/ mid-merge (observed: a light phase that hung ~10h wrote its blob the
// moment the next day's run started, corrupting that run's merged report). Ad-hoc runs
// without E2E_RUN_ID keep the flat p<pid>-<ts> layout.
const E2E_RUN_ID = (process.env.E2E_RUN_ID || '').replace(/[^A-Za-z0-9._-]/g, '').replace(/^\.+$/, '');
const E2E_INVOCATION_ID = `p${process.pid}-${Date.now()}`;
const BLOB_OUTPUT_DIR = `blob-report/${E2E_RUN_ID ? `${E2E_RUN_ID}/` : ''}${E2E_INVOCATION_ID}`;
const SKIP_FIND_SIMILAR = process.env.E2E_SKIP_FIND_SIMILAR === '1';
const SKIP_MESH_PING = process.env.E2E_SKIP_MESH_PING === '1';
const SKIP_MESH_BROADCAST = process.env.E2E_SKIP_MESH_BROADCAST === '1';
const SKIP_MESH_RESPONSE = process.env.E2E_SKIP_MESH_RESPONSE === '1';
const SKIP_MESH_CONTACTS = process.env.E2E_SKIP_MESH_CONTACTS === '1';
const SKIP_ALL_MESH = process.env.E2E_SKIP_ALL_MESH === '1';

/**
 * Platform × screen-size matrix (GUI redesign / catalog Part 6, TODO item G).
 *
 * The "platform smoke set" is the `@smoke`-tagged specs under tests/e2e/platform-smoke/.
 * By default only the desktop `chromium` project runs them. Opt into the mobile
 * device-profile projects (iPhone WebKit 390×844, Android Chromium 360×800) with
 * `E2E_DEVICE_PROFILES=1` — they run the same tagged smoke set on emulated devices
 * as a stand-in for the per-release real-device manual pass.
 */
const DEVICE_PROFILES = process.env.E2E_DEVICE_PROFILES === '1' || process.env.E2E_DEVICE_PROFILES === 'true';

/**
 * Cross-BROWSER desktop projects (Safari/WebKit + Firefox). Chromium is the everyday
 * engine; "works in Chrome" has repeatedly not meant "works in Safari" (storage,
 * WebRTC, layout). Opt-in via E2E_CROSS_BROWSER=1: runs the @smoke platform smoke
 * set — the designated cross-platform-invariant surface — on desktop WebKit
 * (closest Playwright proxy for Safari) and desktop Firefox.
 * One-time browser download: `npx playwright install webkit firefox`.
 * Run: `npm run test:e2e:cross-browser` (or `test:e2e:webkit` for WebKit only).
 */
const CROSS_BROWSER = process.env.E2E_CROSS_BROWSER === '1' || process.env.E2E_CROSS_BROWSER === 'true';
const MIXED_BROWSER = process.env.E2E_MIXED_BROWSER === '1' || process.env.E2E_MIXED_BROWSER === 'true';
const WINDOWS_EDGE = process.env.E2E_WINDOWS_EDGE === '1' || process.env.E2E_WINDOWS_EDGE === 'true';
const MACOS_FIREFOX = process.env.E2E_MACOS_FIREFOX === '1' || process.env.E2E_MACOS_FIREFOX === 'true';
/**
 * Runs the SAME spec scope as the default `chromium` project (see its `testIgnore` below,
 * factored out as DEFAULT_PROJECT_TEST_IGNORE so the two can't drift), but under WebKit or
 * Firefox — docs/TODO.md Stage 1.1/1.2: "Run the existing E2E suite under WebKit/Firefox."
 * Separate from the `webkit`/`firefox`/`macos-firefox` projects above, which are deliberately
 * restricted to the @smoke platform-smoke set only. Opt-in (unlike the CROSS_BROWSER smoke
 * gate, this runs the full, much larger suite, which is slow and not yet fully known to be
 * clean under either engine).
 * Run: `npm run test:e2e:webkit-suite -- <path>` / `test:e2e:firefox-suite -- <path>` (a path
 * argument is expected — the full default suite is hundreds of specs; start with a subset like
 * tests/e2e/talks-matching, which is the first slice verified clean under WebKit — see TODO.md).
 */
const WEBKIT_SUITE = process.env.E2E_WEBKIT_SUITE === '1' || process.env.E2E_WEBKIT_SUITE === 'true';
const FIREFOX_SUITE = process.env.E2E_FIREFOX_SUITE === '1' || process.env.E2E_FIREFOX_SUITE === 'true';

/**
 * The default-suite exclusion list, shared by the `chromium` project and the opt-in
 * `webkit-suite` project below so the two can never drift apart and quietly diverge on what
 * "the existing E2E suite" even means between engines.
 */
const DEFAULT_PROJECT_TEST_IGNORE = [
  /staged\/stage0-bootstrap\//,
  /staged\/_setup\//,
  /staged\/[^/]+\/(aaa-|zzz-)/,
  // Server-snapshot reply triage scale tests; keep out of default P2P-only parallel runs until
  // creator replies read pair-edge responses instead of imported server talkResponsesMap state.
  /00v-creator-reply-triage-matrix\.spec\.ts/,
  /00ad-reply-triage-group-date\.spec\.ts/,
  // Server-owned aggregate talk analytics were removed with star persistence. These
  // scenarios return when the local ledger/IPFS aggregate index replaces /api/stats.
  /00-statistics-dashboard\.spec\.ts/,
  /06-survey-customer-satisfaction\.spec\.ts/,
  /07-survey-restaurants\.spec\.ts/,
  /08-route-job-seeking\.spec\.ts/,
  /10-stats-four-types\.spec\.ts/,
  // The survey analytics dashboard now derives from localTalkExchanges and has
  // deterministic local-history coverage, so its former server-stats ignore is gone.
  // S3 embedded-node: spawns its own extra dist/server/node-app/embedded-node.js
  // process and needs a prebuilt dist/web, so it runs under its own dedicated
  // Playwright config (tests/e2e/embedded-node/playwright.config.ts) instead of
  // this one's per-worker port-pair webServer array. Excluded here so the default
  // `chromium` project (and testIgnore-based explicit-path runs) never try to pick
  // it up — run it via `npm run test:e2e:embedded-node`.
  /embedded-node\//,
  // Phone-path journeys run the same user journeys through phone-like embedded nodes
  // (tests/e2e/phone-path/playwright.config.ts); run them via `npm run test:e2e:phone-path`.
  /phone-path\//,
  // Native app E2E launches Electron and owns its own app-local ports/profile
  // directories; run it via `npm run test:e2e:native-app`.
  /native-app\//,
  // Mixed-engine specs launch their own Chromium/WebKit/Firefox processes and are
  // intentionally opt-in so an ordinary Chromium-only run does not download or
  // require the other browser engines.
  ...(MIXED_BROWSER ? [] : [/browser-matrix\//]),
  // Quarantined machine-sensitive specs: run ONLY in the dedicated single-worker
  // sequential phase (E2E_RUN_ISOLATED=1, tests/e2e/isolated) — never alongside
  // any other shard. See scripts/run-test-all.sh wave 'isolated'.
  ...(process.env.E2E_RUN_ISOLATED === '1' ? [] : [/isolated\//]),
  // Heavy multi-browser specs run in their own low-worker shard (E2E_SKIP_HEAVY=1).
  ...(SKIP_HEAVY ? HEAVY_SPEC_PATTERNS : []),
  ...(SKIP_FIND_SIMILAR ? [/staged\/stage5-multi-user\/find-similar-people\.spec\.ts/] : []),
  ...(SKIP_MESH_PING ? [/talks-matching\/01-mesh-ping-overlay\.spec\.ts/] : []),
  ...(SKIP_MESH_BROADCAST ? [/talks-matching\/02-mesh-broadcast-announce\.spec\.ts/] : []),
  ...(SKIP_MESH_RESPONSE ? [/talks-matching\/03-mesh-response-match\.spec\.ts/] : []),
  ...(SKIP_MESH_CONTACTS ? [/talks-matching\/04-local-contacts\.spec\.ts/] : []),
  ...(SKIP_ALL_MESH ? [/talks-matching\//] : []),
];

// Optional port-range offset so concurrent `playwright test` runs don't collide. Matches
// E2E_PORT_OFFSET in tests/e2e/helpers/ports.ts (default 0). web = 3001+offset+i, gun =
// 8080+offset+i; the browser derives its gun port from window.location.port so the offset
// carries through automatically (see web-gun-service.deriveGunHubUrl).
const PORT_OFFSET = (() => {
  const n = Number(process.env.E2E_PORT_OFFSET);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
})();

const webServers = Array.from({ length: NUM_WORKERS }).flatMap((_, i) => {
  const gunPort = 8080 + PORT_OFFSET + i;
  const webPort = 3001 + PORT_OFFSET + i;
  // Mixed-browser runs: the hub mints TURN credentials for the local TURN server that
  // browser-matrix/04 starts for its WebKit pair (tests/e2e/helpers/local-turn-server.ts).
  const turnEnv = MIXED_BROWSER
    ? `TURN_SHARED_SECRET=${E2E_TURN_SECRET} TURN_SERVER_HOST=127.0.0.1 TURN_SERVER_PORT=${e2eTurnPort(PORT_OFFSET + i)} `
    : '';
  // Fails fast at config-eval time instead of a silent, expensive 90s-per-test mystery — see
  // ports.ts's assertNotFetchForbiddenPort doc comment for the real incident this guards against
  // (E2E_PORT_OFFSET=2000 landed exactly on port 10080, which every test's own fetch() health
  // check refuses unconditionally even though this webServer itself starts up fine).
  assertNotFetchForbiddenPort(gunPort, 'playwright.config.ts webServer gunPort');
  assertNotFetchForbiddenPort(webPort, 'playwright.config.ts webServer webPort');
  return [
    {
      // Mesh-talk default: server bootstraps discovery/signaling, then browsers exchange talks over WebRTC.
      // In-memory server Gun only: disk radisk + graph clear races leave ghost chatroom members and break IN-list e2e.
      // High capacity + no FIFO: default capacity 3 evicts users when Gun map over-counts; Tom and Jerry must stay in the same room for broadcast/IN sync.
      // P2P_RATE_LIMIT_MAX_EVENTS: the per-peer abuse limiter (default 200/min) is shared across
      // signaling/ack/relay/discovery POSTs; parallel multi-browser WebRTC reconnect cycles can
      // exceed it and 429s stall mesh formation. Raise it for E2E only.
      command: process.platform === 'win32'
        ? `node scripts/e2e-gun-server.mjs ${gunPort} ${E2E_P2P_NODE_ENABLED}`
        : `${turnEnv}CHATROOM_MAX_CAPACITY=50 CHATROOM_ENABLE_FIFO=false PLACE_CREATE_MIN_FRIEND_MARKS=0 E2E_GUN_MEMORY_ONLY=1 E2E_NEARBY_LEASE_CONTROL=1 P2P_NODE_ENABLED=${E2E_P2P_NODE_ENABLED} P2P_RATE_LIMIT_MAX_EVENTS=5000 IINPUBLIC_DOWNLOADS_DIR=__e2e_no_downloads__ NODE_OPTIONS=--max-old-space-size=8192 PORT=${gunPort} node dist/server/server/index.js`,
      port: gunPort,
      timeout: 120 * 1000,
      // E2E_HUB_STDOUT=1 prints the hub's console (Gun warnings, route logs) with the test output.
      stdout: process.env.E2E_HUB_STDOUT === '1' ? 'pipe' : 'ignore',
      // Must spawn with E2E_GUN_MEMORY_ONLY + CHATROOM_* ; reusing a manually started dev:server ignores those env vars and keeps e2e flaky.
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
      // SIGTERM, not Playwright's default SIGKILL, so the hub removes its temp store dirs (durable-store-dir.ts).
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
    {
      // E2E_STATIC_WEB=1: serve the pre-built dist/web/ bundle with a tiny dependency-free
      // static server (no webpack recompile on boot). Used by scripts/run-test-all.sh, which
      // builds dist/web once up front; far faster than re-running `webpack serve` per boot.
      command: process.env.E2E_STATIC_WEB === '1'
        ? `node scripts/e2e-static-web.mjs ${webPort}`
        : `CHATROOM_MAX_CAPACITY=50 CHATROOM_ENABLE_FIFO=false P2P_NODE_ENABLED=${E2E_P2P_NODE_ENABLED} PORT=${webPort} npm run dev:web:e2e -- --port ${webPort}`,
      port: webPort,
      timeout: 120 * 1000,
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
    },
  ];
});

export default defineConfig({
  testDir: './tests/e2e',
  // A full run has several concurrent Playwright processes; their attachments must not share
  // the default output directory, which Playwright clears at startup.
  outputDir: `${process.env.E2E_TEST_RESULTS_ROOT || 'test-results'}/${E2E_RUN_ID || 'standalone'}/${E2E_INVOCATION_ID}`,
  // Light run (E2E_SKIP_HEAVY=1) excludes the heavy multi-browser specs; they run in their
  // own low-worker shard. Without the flag, the full set is collected (back-compat). Applies to
  // projects that don't define their own testIgnore; the chromium project re-applies it below.
  testIgnore: SKIP_HEAVY ? HEAVY_SPEC_PATTERNS : [],
  // Keep tests in a file serial so shared beforeAll/afterAll and multi-step flows stay ordered.
  // Parallelism is across files only (different workers still use isolated ports + artifacts).
  // Playwright schedules files in lexicographic path order; put the slowest specs first (e.g.
  // `00-*.spec.ts`) so PW_WORKERS>1 starts long jobs immediately and avoids a single-worker tail.
  // Heavy suites that used to share one file (serial tests) are split into multiple `*.spec.ts`
  // files so each long flow can occupy its own worker in parallel.
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  /** Global retries: 0 — specs pin their own retries only when documented (see retry-dependence-inventory.md). */
  retries: 0,
  workers: NUM_WORKERS,
  // E2E_BLOB=1 makes every invocation emit a uniquely-named blob report (one process = one
  // file) into blob-report/ instead of overwriting playwright-report/. test:all sets it so the
  // many phase invocations (parallel light run + serial heavy/mesh runs) can be merged into a
  // single combined HTML report via `playwright merge-reports`. Without it, the normal single
  // 'html' report is used.
  // Each invocation writes to its OWN blob-report subdir — the blob reporter wipes its outputDir
  // on start, so a shared dir would let later phase runs clobber earlier ones. test:all then
  // flattens blob-report/*/*.zip into one dir and runs `merge-reports` to produce a single
  // combined HTML report covering every phase.
  reporter:
    process.env.E2E_BLOB === '1' || process.env.E2E_BLOB === 'true'
      // 'list' rides along so redirected phase logs (scripts/run-test-all.sh) carry one line
      // per finished test — the blob reporter alone is silent, which made long phases look hung.
      ? [['blob', {
          outputDir: BLOB_OUTPUT_DIR,
          fileName: `report-${process.pid}-${Date.now()}-${Math.round(Math.random() * 1e6)}.zip`,
        }], ['list']]
      : 'html',
  timeout: E2E_TEST_TIMEOUT_MS,
  expect: {
    timeout: E2E_ASSERT_TIMEOUT_MS,
  },

  use: {
    actionTimeout: E2E_ASSERT_TIMEOUT_MS,
    navigationTimeout: 30_000,
    // Fallback baseURL for any tool that reads `use.baseURL` at config load.
    // Tests override this per-worker via the `test` fixture in tests/e2e/helpers/fixtures.ts
    // (which reads TEST_PARALLEL_INDEX, only set inside worker processes).
    baseURL: 'http://localhost:3001',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: VIDEO_MODE,
    headless: FORCE_HEADLESS,
    launchOptions,
  },

  projects: STAGE_PIPELINE
    ? [
        { name: 'stage0', testMatch: /staged\/stage0-bootstrap\// },
        { name: 'stage1', testMatch: /staged\/stage1-single-user\//, dependencies: ['stage0'] },
        { name: 'stage2', testMatch: /staged\/stage2-two-user\//, dependencies: ['stage1'] },
        {
          name: 'stage3',
          testMatch: [/staged\/_setup\/load-stage2\.setup\.ts/, /staged\/stage3-three-user\//],
          dependencies: ['stage2'],
        },
        {
          name: 'stage4',
          testMatch: [/staged\/_setup\/load-stage3\.setup\.ts/, /staged\/stage4-four-user\//],
          dependencies: ['stage3'],
        },
        {
          name: 'stage5',
          testMatch: [/staged\/_setup\/load-stage4\.setup\.ts/, /staged\/stage5-multi-user\//],
          dependencies: ['stage4'],
        },
      ]
    : [
        {
          name: 'chromium',
          use: { ...devices['Desktop Chrome'] },
          testIgnore: DEFAULT_PROJECT_TEST_IGNORE,
        },
        ...(WEBKIT_SUITE
          ? [{
              name: 'webkit-suite',
              use: { ...devices['Desktop Safari'], launchOptions: nonChromiumLaunchOptions },
              testIgnore: DEFAULT_PROJECT_TEST_IGNORE,
            }]
          : []),
        ...(FIREFOX_SUITE
          ? [{
              name: 'firefox-suite',
              use: { ...devices['Desktop Firefox'], launchOptions: nonChromiumLaunchOptions },
              testIgnore: DEFAULT_PROJECT_TEST_IGNORE,
            }]
          : []),
        ...(WINDOWS_EDGE
          ? [{
              name: 'edge',
              grep: /@smoke/,
              testMatch: /platform-smoke\//,
              use: { ...devices['Desktop Chrome'], channel: 'msedge' },
            }]
          : []),
        // Mobile device-profile projects (item G): iPhone (WebKit) and Android (Chromium)
        // running the @smoke-tagged platform smoke set at their native viewports. Opt-in via
        // E2E_DEVICE_PROFILES=1 so default runs stay desktop-only.
        // Desktop cross-browser projects (opt-in via E2E_CROSS_BROWSER=1): the same
        // @smoke set on WebKit (Safari engine) and Firefox at desktop viewports.
        ...(CROSS_BROWSER
          ? [
              {
                name: 'webkit',
                grep: /@smoke/,
                testMatch: /platform-smoke\//,
                use: { ...devices['Desktop Safari'], launchOptions: nonChromiumLaunchOptions },
              },
              {
                name: 'firefox',
                grep: /@smoke/,
                testMatch: /platform-smoke\//,
                use: { ...devices['Desktop Firefox'], launchOptions: nonChromiumLaunchOptions },
              },
            ]
          : []),
        // Installed macOS Firefox (stable release, automated through Firefox's WebDriver BiDi
        // endpoint). This is intentionally separate from the `firefox` project above, which
        // runs Playwright's bundled/patched Firefox build. The matrix runner performs an
        // executable + BiDi preflight before Playwright starts any web server or test.
        ...(MACOS_FIREFOX
          ? [
              {
                name: 'macos-firefox',
                grep: /@smoke/,
                testMatch: /platform-smoke\//,
                use: {
                  ...devices['Desktop Firefox'],
                  channel: 'moz-firefox',
                  headless: true,
                  launchOptions: nonChromiumLaunchOptions,
                },
              },
              {
                // The spec launches Chromium, installed Firefox, and WebKit itself. Keep
                // the scheduling project Chromium-based so the installed-Firefox channel
                // does not leak into those explicit cross-engine launches.
                name: 'macos-firefox-mixed',
                testMatch: /browser-matrix\/02-macos-installed-firefox-talk\.spec\.ts/,
                use: { ...devices['Desktop Chrome'], headless: true },
              },
            ]
          : []),
        ...(DEVICE_PROFILES
          ? [
              {
                name: 'iphone-webkit',
                grep: /@smoke/,
                testMatch: /platform-smoke\//,
                use: {
                  ...devices['iPhone 13'],
                  viewport: { width: 390, height: 844 },
                  // WebKit: drop the global chromium-only launch args.
                  launchOptions: nonChromiumLaunchOptions,
                },
              },
              {
                name: 'android-chromium',
                grep: /@smoke/,
                testMatch: /platform-smoke\//,
                use: { ...devices['Pixel 5'], viewport: { width: 360, height: 800 } },
              },
            ]
          : []),
      ],

  webServer: webServers,
});
