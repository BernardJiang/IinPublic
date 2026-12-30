#!/usr/bin/env node
/**
 * Everything a release must pass, in the time of the longer half: the web tests (`test:all`) and the real phones
 * (`test:android:full`) at the same time. Both write into dist/ and android/, so the phones get a copy of this
 * commit of their own, in a fixed folder under the temporary directory that each run empties first. On macOS the
 * copied files share their disk space with the originals.
 *
 *   npm run test:release            both
 *   npm run test:release -- --copy  only make the copy (to look at it)
 *
 * Both halves always run to their end, so one failure does not hide another. Exit code 0 only when both passed.
 * The phones' step times are copied to test-logs/android-sweeps/ here, as after an ordinary run.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runParallel } from './lib/parallel-steps.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copy = path.join(os.tmpdir(), 'iinpublic-release-phones');
// Not in git, and needed to build the Android app without downloading them again.
const UNTRACKED = ['node_modules', 'platforms/mobile/nodejs-project/node_modules', 'android/app/libnode', 'android/.gradle', 'android/app/build', 'android/app/.cxx'];
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const say = (text) => console.log(`[test:release] ${text}`);

const changed = git('status', '--porcelain', '--untracked-files=no');
if (changed) {
  console.error(`[test:release] commit first, both halves must test the same source:\n${changed}`);
  process.exit(1);
}
const commit = git('rev-parse', 'HEAD');
// A port in use stops the web half at once. The phones would run on for half an hour before anyone sees it.
const ports = spawnSync('bash', ['scripts/run-test-all.sh'], { cwd: root, stdio: 'inherit', env: { ...process.env, TEST_ALL_PREFLIGHT_ONLY: '1' } });
if (ports.status !== 0) process.exit(ports.status ?? 1);

const started = Date.now();
fs.rmSync(copy, { recursive: true, force: true });
execFileSync('git', ['clone', '--quiet', '--local', '--no-checkout', root, copy], { stdio: 'inherit' });
execFileSync('git', ['-C', copy, 'checkout', '--quiet', '--detach', commit], { stdio: 'inherit' });
for (const folder of UNTRACKED) {
  const from = path.join(root, folder);
  if (!fs.existsSync(from)) continue;
  fs.mkdirSync(path.dirname(path.join(copy, folder)), { recursive: true });
  execFileSync('cp', [process.platform === 'darwin' ? '-cR' : '-R', from, path.join(copy, folder)], { stdio: 'inherit' });
}
// The keys stay in their one file.
if (fs.existsSync(path.join(root, '.env.local'))) fs.symlinkSync(path.join(root, '.env.local'), path.join(copy, '.env.local'));
say(`${commit.slice(0, 8)} copied to ${copy} in ${Math.round((Date.now() - started) / 1000)} s`);
if (process.argv.includes('--copy')) process.exit(0);

// The phones' app is built first: two builds at once would only slow each other down.
let built;
const phonesBuilt = new Promise((resolve) => { built = resolve; });
const phones = runParallel([{
  tag: 'phones', command: 'npm', args: ['run', 'test:android:full'], cwd: copy,
  onLine: (line) => { if (line.includes('=== install latest APK')) built(); },
}]).then(([result]) => { built(); return result; });
await phonesBuilt;
const [web] = await runParallel([{ tag: 'web', command: 'npm', args: ['run', 'test:all'], cwd: root }]);
say(`web tests ${web.ok ? 'passed' : 'FAILED'} after ${Math.round(web.durationMs / 60_000)} min`);
const phone = await phones;
const reports = path.join('test-logs', 'android-sweeps');
if (fs.existsSync(path.join(copy, reports))) fs.cpSync(path.join(copy, reports), path.join(root, reports), { recursive: true });
say(`phones ${phone.ok ? 'passed' : 'FAILED'} after ${Math.round(phone.durationMs / 60_000)} min`);
if (!phone.ok) say(`screenshots and traces: ${path.join(copy, 'test-results')}`);
say(`both together: ${Math.round((Date.now() - started) / 60_000)} min`);
process.exit(web.ok && phone.ok ? 0 : 1);
