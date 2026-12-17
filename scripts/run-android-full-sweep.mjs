import { spawnSync } from 'node:child_process';
import { beginSweepReport, finishSweepReport } from './lib/android-sweep-report.mjs';

const args = process.argv.slice(2);
const planOnly = args.includes('--plan');

// Test files a session pushed with adb (APKs, bundles, staged radata) stay in /data/local/tmp for
// good: the app cannot reach that folder, so nothing else removes them. The Honor FRD filled up
// with ~1.2 GB of them from Aug–Oct and Android's "Storage almost full" dialog then kept the app
// from starting (release attempt 12, 2026-12-17). Each sweep starts by removing them.
function clearStaleAdbTestFiles() {
  const list = spawnSync('adb', ['devices'], { encoding: 'utf8' });
  const serials = String(list.stdout || '').split('\n').slice(1)
    .map((line) => line.trim().split(/\s+/)).filter((cols) => cols[1] === 'device').map((cols) => cols[0]);
  for (const serial of serials) {
    spawnSync('adb', ['-s', serial, 'shell', 'rm -rf /data/local/tmp/iinpublic-*'], { stdio: 'ignore', timeout: 30_000 });
  }
}

function run(script, scriptArgs = []) {
  const result = spawnSync('node', [script, ...scriptArgs], { stdio: 'inherit', env: process.env });
  return result.status ?? 1;
}

if (planOnly) {
  process.stdout.write('[android-full] mixed-release and existing phone journeys run first; they restore the latest build.\n');
  const phonePlanStatus = run('scripts/run-android-phone-e2e-sweep.mjs', ['--plan']);
  if (phonePlanStatus !== 0) process.exit(phonePlanStatus);
  process.stdout.write('\n[android-full] portable core parity runs last against that latest build.\n');
  process.exit(run('scripts/run-android-core-sweep.mjs', ['--plan']));
}

// One report for both phases: each step of each phase is listed at the end and every Playwright
// step lands in playwright-report-android/ (scripts/lib/android-sweep-report.mjs).
beginSweepReport('android-full');
clearStaleAdbTestFiles();
const phoneStatus = run('scripts/run-android-phone-e2e-sweep.mjs');
// A phone journey failure must not suppress the latest-version core parity gate. The phone sweep
// always restores the current APK in its finally path, so this second phase remains meaningful and
// is deliberately last in the combined command.
// --install: the core gate runs on every connected phone, also one the phone sweep does not use
// (M10 ran a stale 1.0.378 from 12-14 on 2026-12-17 and missed a new unit test); a phone that
// already has the current APK is skipped.
const coreStatus = run('scripts/run-android-core-sweep.mjs', ['--install']);
finishSweepReport();
process.exit(phoneStatus !== 0 ? phoneStatus : coreStatus);
