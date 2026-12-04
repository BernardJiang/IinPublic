#!/usr/bin/env node
/**
 * S3 embedded-node CI smoke test.
 *
 * "CI: add a headless smoke job that boots embedded-node.js and asserts
 * /health + / serve" (docs/TODO.md). This is the manual check that change
 * originally ran by hand; this script automates it so CI catches a broken
 * embedded-node boot (bad config resolution, missing dist/web, a server
 * route throwing on startup, etc.) before it reaches a native shell build.
 *
 * Boots dist/server/node-app/embedded-node.js exactly like a desktop/mobile
 * shell would (IINPUBLIC_EMBEDDED_NODE=1 + host-specific env), then asserts:
 *   1. GET /health returns 2xx.
 *   2. GET /  returns 2xx and serves the SPA's index.html (not a 404/500).
 *   3. The build-id stamp check ran without crashing the boot (a missing
 *      stamp is a warning, not fatal — see warnIfBuildIdsDrifted).
 *
 * Usage: node scripts/smoke-embedded-node.js
 * Exit code 0 = pass, non-zero = fail (prints the failing assertion + the
 * tail of the server's own stdout/stderr for debugging).
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const repoRoot = path.resolve(__dirname, '..');
const portableCore = process.env.SMOKE_PORTABLE_CORE === '1';
const embeddedMobile = process.env.SMOKE_EMBEDDED_MOBILE === '1';
const nodeEntry = embeddedMobile
  ? path.join(repoRoot, 'dist', 'embedded-mobile', 'server', 'node-app', 'embedded-node.js')
  : path.join(repoRoot, 'dist', 'server', 'node-app', 'embedded-node.js');
const webRoot = path.join(repoRoot, 'dist', 'web');
const publicRoot = path.join(repoRoot, 'public');
const PORT = parseInt(process.env.SMOKE_PORT || '18099', 10);

function fail(message) {
  console.error(`[smoke] FAIL: ${message}`);
  process.exitCode = 1;
}

function httpGet(p, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: p, timeout }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ statusCode: res.statusCode, body }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`GET ${p} timed out`)); });
  });
}

async function waitForServer(deadlineMs = 20000) {
  const start = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const res = await httpGet('/health');
      if (res.statusCode && res.statusCode < 500) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > deadlineMs) {
      throw new Error(`server did not become healthy within ${deadlineMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function main() {
  if (!fs.existsSync(nodeEntry)) {
    fail(`missing build artifact: ${nodeEntry} — run "npm run build:embedded" first`);
    return;
  }
  if (!fs.existsSync(webRoot)) {
    fail(`missing build artifact: ${webRoot} — run "npm run build:web" first`);
    return;
  }
  // The device core's web host (OPEN-91): webpack output, served from the web root.
  if (!fs.existsSync(path.join(webRoot, 'core-worker.js'))) {
    fail(`missing build artifact: ${path.join(webRoot, 'core-worker.js')} — run "npm run build:web" first`);
    return;
  }

  // One fixed directory per port (wiped at start, removed on exit), not a new temp dir per run.
  const dataDir = path.join(os.tmpdir(), 'iinpublic-e2e-phone', `embedded-smoke-${PORT}`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  process.on('exit', () => {
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* best effort */ }
  });

  const child = spawn(process.execPath, [nodeEntry], {
    env: {
      ...process.env,
      IINPUBLIC_EMBEDDED_NODE: '1',
      IINPUBLIC_PLATFORM: 'ubuntu',
      IINPUBLIC_LOCAL_PORT: String(PORT),
      PORT: String(PORT),
      IINPUBLIC_WEB_ROOT: webRoot,
      IINPUBLIC_PUBLIC_ROOT: publicRoot,
      IINPUBLIC_DATA_DIR: dataDir,
      // embedded-node chdirs into dataDir before configuring HTTP. Mirror the native shells so
      // the core worker's Gun imports are served from the application rather than the data dir.
      IINPUBLIC_NODE_MODULES_ROOT: path.join(repoRoot, 'node_modules'),
      IINPUBLIC_LOOPBACK_ONLY: '1',
      IINPUBLIC_E2E_PORTABLE_CORE: portableCore ? '1' : '0',
      // No hub peer configured: this smoke test only needs the local node to
      // boot and serve; discovery connectivity is out of scope here.
      NODE_ENV: process.env.NODE_ENV || 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let combinedOutput = '';
  child.stdout.on('data', (d) => { combinedOutput += d.toString(); });
  child.stderr.on('data', (d) => { combinedOutput += d.toString(); });

  let crashed = false;
  child.on('exit', (code, sig) => {
    if (code !== null && code !== 0) {
      crashed = true;
      fail(`embedded-node process exited early (code=${code} sig=${sig})\n${combinedOutput.slice(-4000)}`);
    }
  });

  try {
    await waitForServer();
  } catch (err) {
    fail(`${err.message}\n--- server output ---\n${combinedOutput.slice(-4000)}`);
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    return;
  }

  if (crashed) return;

  try {
    const health = await httpGet('/health');
    if (!health.statusCode || health.statusCode >= 300) {
      fail(`GET /health returned ${health.statusCode}`);
    } else {
      console.log(`[smoke] GET /health -> ${health.statusCode} OK`);
    }

    const root = await httpGet('/');
    if (!root.statusCode || root.statusCode >= 300) {
      fail(`GET / returned ${root.statusCode}`);
    } else if (!/<html/i.test(root.body)) {
      fail('GET / did not return HTML (SPA index.html not served)');
    } else {
      console.log(`[smoke] GET / -> ${root.statusCode} OK (serves SPA)`);
    }

    const worker = await httpGet('/core-worker.js');
    if (!worker.statusCode || worker.statusCode >= 300) {
      fail(`GET /core-worker.js returned ${worker.statusCode}`);
    } else if (!/node_modules\/gun\/gun\.js/.test(worker.body)) {
      fail('GET /core-worker.js did not return the device core worker');
    } else {
      console.log(`[smoke] GET /core-worker.js -> ${worker.statusCode} OK`);
    }

    const gun = await httpGet('/node_modules/gun/gun.js');
    if (!gun.statusCode || gun.statusCode >= 300) {
      fail(`GET /node_modules/gun/gun.js returned ${gun.statusCode}`);
    } else if (!/function Gun/.test(gun.body)) {
      fail('GET /node_modules/gun/gun.js did not return Gun.js');
    } else {
      console.log(`[smoke] GET /node_modules/gun/gun.js -> ${gun.statusCode} OK`);
    }

    if (portableCore) {
      // Runs every portable unit file (~1,600 tests) in a worker thread.
      const core = await httpGet('/api/test/portable-core', 120000);
      if (core.statusCode !== 200) {
        fail(`GET /api/test/portable-core returned ${core.statusCode}: ${core.body}`);
      } else {
        const body = JSON.parse(core.body);
        if (body.runtime !== 'embedded-node' || body.report?.failed !== 0 || body.report?.total !== 5) { // src/shared/portable-core-contracts.ts (6 until Nearby v2 left, 2026-10-19)
          fail(`portable core report is invalid: ${core.body}`);
        } else {
          console.log(`[smoke] embedded Node portable core -> ${body.report.passed}/${body.report.total} PASS`);
        }
        if (body.jest && body.jest.failed !== 0) {
          fail(`embedded Node portable unit files: ${body.jest.failed} failed`);
        } else if (body.jest) {
          console.log(`[smoke] embedded Node portable unit files -> ${body.jest.passed} passed, ${body.jest.skipped} skipped in ${body.jest.files} files`);
        }
      }
    }
  } catch (err) {
    fail(`request error: ${err.message}`);
  }

  try { child.kill('SIGTERM'); } catch { /* ignore */ }

  if (process.exitCode) {
    console.error('[smoke] one or more assertions failed');
  } else {
    console.log(
      `[smoke] PASS: ${embeddedMobile ? 'mobile bundle ' : ''}embedded-node boots and serves correctly` +
        `${portableCore ? ' with portable core parity' : ''}`,
    );
  }
}

main().catch((err) => {
  console.error('[smoke] fatal error:', err);
  process.exitCode = 1;
});
