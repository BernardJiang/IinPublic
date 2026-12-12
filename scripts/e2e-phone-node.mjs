#!/usr/bin/env node
// Starts one phone-like embedded node for the phone-path E2E suite (tests/e2e/phone-path/):
// the same dist/server/node-app/embedded-node.js the Android app boots, in the production
// default hub mode (explicit-http relay, no raw Gun peer link), with no global WebCrypto
// (scripts/e2e-phone-runtime.cjs), a fresh data dir, and the hub pointed at a local test hub.
//
// Usage: node scripts/e2e-phone-node.mjs <localPort> <hubPort>
// PHONE_NODE_DATA_DIR=<dir> keeps the node's data in <dir> and leaves it on exit, so a journey can
// stop the node and start it again on the same data, like an app restart on a phone.
// Otherwise the data lives in $TMPDIR/iinpublic-e2e-phone/<localPort>: wiped at start, removed on
// exit. PHONE_NODE_LOG_PREFIX=1 starts each output line with the node's port and the time, so
// two nodes' logs can be told apart. Playwright stops its web servers with SIGKILL (no exit handler runs), so a fixed per-port
// directory is what keeps killed runs from leaving a new directory behind each time.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [localPort, hubPort] = process.argv.slice(2);
if (!localPort || !hubPort) {
  console.error('usage: node scripts/e2e-phone-node.mjs <localPort> <hubPort>');
  process.exit(2);
}

const keptDataDir = process.env.PHONE_NODE_DATA_DIR || '';
const dataDir = keptDataDir || path.join(os.tmpdir(), 'iinpublic-e2e-phone', String(localPort));
// Only one node can listen on a port, so whatever is in this port's directory is a killed run's.
if (!keptDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
const env = { ...process.env };
// These isolate the worker hub's own Gun; on an embedded node they would also zero its hub link.
delete env.E2E_GUN_MEMORY_ONLY;
delete env.DEV_GUN_FRESH;
delete env.NODE_ENV;
delete env.E2E_HUB_API_DELAY_MS;
delete env.PHONE_NODE_DATA_DIR;
// Release capacity (498), as on a real phone: the production web bundle ignores test overrides.
delete env.CHATROOM_MAX_CAPACITY;
delete env.CHATROOM_ENABLE_FIFO;

const child = spawn(
  process.execPath,
  ['--require', path.join(repoRoot, 'scripts', 'e2e-phone-runtime.cjs'), path.join(repoRoot, 'dist', 'server', 'node-app', 'embedded-node.js')],
  {
    cwd: repoRoot,
    stdio: process.env.PHONE_NODE_LOG_PREFIX === '1' ? ['inherit', 'pipe', 'pipe'] : 'inherit',
    env: {
      ...env,
      TLS_DISABLE: '1',
      IINPUBLIC_EMBEDDED_NODE: '1',
      IINPUBLIC_PLATFORM: 'android',
      IINPUBLIC_LOCAL_PORT: String(localPort),
      PORT: String(localPort),
      IINPUBLIC_HUB_GUN_URL: `http://127.0.0.1:${hubPort}/gun`,
      IINPUBLIC_EMBEDDED_HUB_MODE: 'explicit-http',
      IINPUBLIC_WEB_ROOT: path.join(repoRoot, 'dist', 'web'),
      IINPUBLIC_DATA_DIR: dataDir,
      // The node chdirs into its data dir; point it at the repo's Gun browser assets, as the
      // desktop shell does (platforms/desktop/main.js).
      IINPUBLIC_NODE_MODULES_ROOT: path.join(repoRoot, 'node_modules'),
      IINPUBLIC_LOOPBACK_ONLY: '1',
      // The device core on loopback (OPEN-91 P5): the shell's secret, here a fixed test one the
      // phone-path pages are given (tests/e2e/phone-path/phone-path-helpers.ts PHONE_NODE_CORE_TOKEN).
      IINPUBLIC_CORE_TOKEN: process.env.PHONE_NODE_CORE_TOKEN || 'e2e-phone-path-core-token-0123456789abcdef',
      // No mDNS LAN discovery: otherwise phone A and phone B sync with each other directly (not
      // only through the hub, which is the route under test), and any real phone running the app
      // on this Wi-Fi feeds its Gun data in — a test Place from a release smoke showed up on a
      // fresh node with a dead hub (2026-10-14). PHONE_NODE_LAN_DISCOVERY=1 turns it back on.
      IINPUBLIC_LAN_DISCOVERY_ENABLED: process.env.PHONE_NODE_LAN_DISCOVERY === '1' ? '1' : '0',
    },
  },
);

if (process.env.PHONE_NODE_LOG_PREFIX === '1') {
  for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk.toString('utf8')).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) out.write(`[node:${localPort} ${new Date().toISOString().slice(11, 23)}] ${line}\n`);
    });
  }
}

const cleanup = () => {
  if (keptDataDir) return;
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // best effort
  }
};
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill(signal);
  });
}
// A crash, not a shutdown: the node gets SIGKILL and runs no exit handler (phone-path/26).
process.on('SIGUSR2', () => {
  child.kill('SIGKILL');
});
// Playwright stops its web servers when it exits; if Playwright itself is killed (a timeout, a
// closed terminal) this wrapper is reparented to init and its node ran on for days, holding the
// phone-path ports (two Codex-checkout nodes found 4 days old, 2026-12-06). Leave with the parent.
const parentPid = process.ppid;
setInterval(() => {
  if (process.ppid !== parentPid) child.kill('SIGTERM');
}, 2_000).unref();
child.on('exit', (code, signal) => {
  cleanup();
  process.exit(code ?? (signal ? 1 : 0));
});
