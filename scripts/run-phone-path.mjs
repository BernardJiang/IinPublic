#!/usr/bin/env node
/**
 * `npm run test:e2e:phone-path`: build dist/ once, then run the phone-path specs in shards side by
 * side, each shard with its own hub and two phone nodes 20 ports apart (the same split
 * scripts/run-test-all.sh uses), and print how long every test took.
 *
 * Run one after another on one worker, the suite took 52.8 min on 2026-11-29 (32 tests); the specs
 * mostly wait on phone nodes and the hub, so three shards fit side by side on one machine.
 *
 *   node scripts/run-phone-path.mjs [--no-build] [--shards N] [spec files…]
 *   PHONE_PATH_SHARDS=1 npm run test:e2e:phone-path      # one at a time, as before
 *
 * Extra env passes through (E2E_HUB_API_DELAY_MS for the slow hub, PHONE_PATH_CONSOLE, …).
 * E2E_PHONE_PATH_PORT_OFFSET moves the whole run (two checkouts side by side). Each shard keeps its
 * failure traces and screenshots in test-results/phone-path/shard-<i>.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { phonePathShards } from './phone-path-shards.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const build = !args.includes('--no-build');
const shardsArg = args.indexOf('--shards');
const requested = Number(shardsArg >= 0 ? args[shardsArg + 1] : process.env.PHONE_PATH_SHARDS || 3);
const specArgs = args.filter((arg, i) => arg.endsWith('.spec.ts') && args[i - 1] !== '--shards');
const baseOffset = Number(process.env.E2E_PHONE_PATH_PORT_OFFSET) || 0;

const dir = 'tests/e2e/phone-path';
const files = specArgs.length
  ? specArgs
  : fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.spec.ts')).sort().map((f) => `${dir}/${f}`);
const shardCount = Math.max(1, Math.min(requested || 1, files.length));

if (build) {
  console.log('[phone-path] npm run build:embedded');
  const built = spawnSync('npm', ['run', '-s', 'build:embedded'], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

const resultsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-phone-path-results-'));
const startedAt = Date.now();
const shards = phonePathShards(files, shardCount).filter((list) => list.length);
console.log(`[phone-path] ${files.length} spec files in ${shards.length} shard(s)`);

function runShard(list, index) {
  const shard = index + 1;
  const jsonFile = path.join(resultsDir, `shard-${shard}.json`);
  const env = {
    ...process.env,
    E2E_PHONE_PATH_PORT_OFFSET: String(baseOffset + index * 20),
    ...(shards.length > 1 ? { PHONE_PATH_SHARD: String(shard) } : {}),
    PLAYWRIGHT_JSON_OUTPUT_NAME: jsonFile,
  };
  delete env.E2E_BLOB;
  delete env.E2E_STATIC_WEB_ROOT;
  const shardStart = Date.now();
  return new Promise((resolve) => {
    const child = spawn('npx', ['playwright', 'test', '--config', `${dir}/playwright.config.ts`, '--reporter=list,json', ...list], {
      cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const prefix = shards.length > 1 ? `[shard ${shard}] ` : '';
    const forward = (stream, out) => {
      let pending = '';
      stream.on('data', (chunk) => {
        pending += chunk.toString();
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) if (/✓|✘|-\s+\d+ \[|passed|failed|flaky|skipped|Error:|Received:|\[timing\]/.test(line)) out.write(`${prefix}${line}\n`);
      });
    };
    forward(child.stdout, process.stdout);
    forward(child.stderr, process.stderr);
    child.on('close', (code) => resolve({ shard, code: code ?? 1, seconds: Math.round((Date.now() - shardStart) / 1000), jsonFile }));
  });
}

const results = await Promise.all(shards.map(runShard));

// Every test's duration, longest first, from each shard's JSON report.
const rows = [];
for (const result of results) {
  let report;
  try { report = JSON.parse(fs.readFileSync(result.jsonFile, 'utf8')); } catch { continue; }
  const walk = (suite, file) => {
    const here = suite.file || file;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.[t.results.length - 1];
        rows.push({ seconds: Math.round((last?.duration ?? 0) / 1000), status: last?.status ?? 'skipped', file: path.basename(here || spec.file || ''), title: spec.title, shard: result.shard });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report.suites ?? []) walk(suite, suite.file);
}
rows.sort((a, b) => b.seconds - a.seconds);
const testSeconds = rows.reduce((sum, row) => sum + row.seconds, 0);
console.log('\n[phone-path] tests by duration (s, status, shard, file › test)');
for (const row of rows) {
  const status = row.status === 'passed' ? 'ok  ' : row.status === 'skipped' ? 'skip' : 'FAIL';
  console.log(`  ${String(row.seconds).padStart(5)}  ${status}  ${row.shard}  ${row.file} › ${row.title}`);
}
console.log(`\n[phone-path] shards: ${results.map((r) => `${r.shard}: ${r.seconds}s rc=${r.code}`).join(' · ')}`);
console.log(`[phone-path] ${rows.length} tests, ${Math.round(testSeconds / 60)} test-min, wall ${Math.round((Date.now() - startedAt) / 1000)}s`);
fs.rmSync(resultsDir, { recursive: true, force: true });
process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
