import { spawnSync } from 'node:child_process';
import { beginSweepReport, finishSweepReport } from './lib/android-sweep-report.mjs';

const args = process.argv.slice(2);
const planOnly = args.includes('--plan');

function run(script, scriptArgs = []) {
  const result = spawnSync('node', [script, ...scriptArgs], { stdio: 'inherit', env: process.env });
  return result.status ?? 1;
}

if (planOnly) {
  process.stdout.write('[android-full] build the mixed-release fixtures and current APK once, schedule current-version phone jobs on available devices, and overlap host parity with physical journeys.\n');
  process.exit(run('scripts/run-android-phone-e2e-sweep.mjs', ['--plan', '--with-core']));
}

// One report for both phases. Host parity uses the current build artifacts while phone jobs
// run, and each phone completes parity after its own current-APK verification.
beginSweepReport('android-full');
const status = run('scripts/run-android-phone-e2e-sweep.mjs', ['--with-core']);
finishSweepReport();
process.exit(status);
