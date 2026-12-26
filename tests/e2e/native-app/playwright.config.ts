import { defineConfig } from '@playwright/test';
import * as path from 'path';
import { assertNotFetchForbiddenPort } from '../helpers/ports';

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const gunPort = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
const webPort = gunPort - 8080 + 3001;
// See helpers/ports.ts's assertNotFetchForbiddenPort doc comment for why this exists — a real
// test:all regression where a chosen offset landed exactly on 10080, a port every fetch()-based
// health check refuses unconditionally regardless of server health.
assertNotFetchForbiddenPort(gunPort, 'native-app playwright.config.ts gunPort');
assertNotFetchForbiddenPort(webPort, 'native-app playwright.config.ts webPort');
// The web app maps only pages on 3001-4000 to their hub (web-gun-service deriveGunHubUrlFromLocation);
// above that a browser peer looks for Gun on the static server and never meets the phones.
if (webPort < 3001 || webPort > 4000) {
  throw new Error(`NATIVE_APP_E2E_GUN_PORT=${gunPort} puts the web page on ${webPort}, outside 3001-4000; use a hub port of 8080-9079`);
}
const runId = (process.env.E2E_RUN_ID || '').replace(/[^A-Za-z0-9._-]/g, '').replace(/^\.+$/, '');
const invocationId = `p${process.pid}-${Date.now()}`;
const blobOutputDir = path.join(
  repoRoot,
  'blob-report',
  ...(runId ? [runId] : []),
  invocationId,
);

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  outputDir: path.join(repoRoot, 'test-results', 'native-app', runId || 'standalone', invocationId),
  reporter:
    process.env.E2E_BLOB === '1' || process.env.E2E_BLOB === 'true'
      ? [['blob', {
          outputDir: blobOutputDir,
          fileName: `report-${process.pid}-${Date.now()}-${Math.round(Math.random() * 1e6)}.zip`,
        }], ['list']]
      : 'html',
  timeout: 180_000,
  expect: { timeout: 15_000 },

  use: {
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  // Specs with a disposable release hub (or a real public hub) start their own backend.
  // The sweep can omit these unused generic servers to reduce host load during parallel jobs.
  webServer: process.env.NATIVE_APP_E2E_OWN_HUB === '1' ? [] : [
    {
      command: process.platform === 'win32'
        ? `node scripts/e2e-gun-server.mjs ${gunPort} 0`
        : `CHATROOM_MAX_CAPACITY=50 CHATROOM_ENABLE_FIFO=false PLACE_CREATE_MIN_FRIEND_MARKS=0 E2E_GUN_MEMORY_ONLY=1 P2P_RATE_LIMIT_MAX_EVENTS=5000 PORT=${gunPort} node dist/server/server/index.js`,
      cwd: repoRoot,
      port: gunPort,
      timeout: 120_000,
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
      // SIGTERM, not Playwright's default SIGKILL, so the hub removes its temp store dirs (durable-store-dir.ts).
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
    {
      command: `node scripts/e2e-static-web.mjs ${webPort}`,
      cwd: repoRoot,
      port: webPort,
      timeout: 30_000,
      reuseExistingServer: process.env.E2E_REUSE_SERVERS === '1',
    },
  ],
});
