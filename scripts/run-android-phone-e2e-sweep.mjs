#!/usr/bin/env node

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'node:os';
import path from 'path';
import { fileURLToPath } from 'url';
import { beginSweepReport, finishSweepReport, listReporterArgs, recordStep } from './lib/android-sweep-report.mjs';
import { runParallel } from './lib/parallel-steps.mjs';
import { useTestAbisFor } from './lib/android-test-abis.mjs';
import { mixedReleasePair, androidPhoneCapabilities, clearStaleWifiDirectGroup, ensureAndroidWifiLan } from './lib/android-offline-wifi-direct.mjs';
import { improveAndroidOrder, orderAndroidJobs, planAndroidJobs, scheduleAndroidJobs } from './lib/android-job-scheduler.mjs';
import { reserveAndroidPhones } from './lib/android-phone-reservation.mjs';
import { androidSweepPortAvailable, freeAndroidLanePorts } from './lib/android-sweep-ports.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configPath = path.join(root, 'tests', 'matrix', 'devices.json');
const apkPath = path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const playwright = path.join(root, 'node_modules', '.bin', 'playwright');
const nativeConfig = 'tests/e2e/native-app/playwright.config.ts';
// --plan: what would run, without looking at any phone. --timeline: the same for the connected phones, with
// the expected times; it reads their Android version and language and changes nothing.
const timelineOnly = process.argv.includes('--timeline');
const planOnly = process.argv.includes('--plan') || timelineOnly;
const lookAtPhones = !planOnly || timelineOnly;
const withCore = process.argv.includes('--with-core');
const includeDesktop = process.env.IINPUBLIC_ANDROID_SWEEP_DESKTOP === '1';
const configured = JSON.parse(fs.readFileSync(configPath, 'utf8')).android || [];
const failures = [];
const omissions = [];
let latestBuildReady = false;
let coreHostResult;
let latestRestored = false;
const coreAttempted = new Set();

// Same as test:all: .env.local supplies the TechSupport keys the 08/09/27 gates need. Values
// already in the environment win.
const envLocal = path.join(root, '.env.local');
if (fs.existsSync(envLocal)) {
  for (const line of fs.readFileSync(envLocal, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

function fail(message) {
  console.error(`[android-sweep] ${message}`);
  process.exit(1);
}

function readyAdbSerials() {
  let output = '';
  try {
    output = execFileSync('adb', ['devices'], { encoding: 'utf8', timeout: 10_000 });
  } catch (error) {
    fail(`ADB preflight failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return new Set(
    output.split(/\r?\n/).slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter((row) => row[1] === 'device')
      .map((row) => row[0]),
  );
}

const explicit = [...new Set(String(process.env.NATIVE_APP_ANDROID_SERIALS || '')
  .split(',').map((value) => value.trim()).filter(Boolean))];
const ready = lookAtPhones ? readyAdbSerials() : new Set();
// Phones that are not in devices.json take part only when named: the journeys clear the app's data on them.
const extraSerials = String(process.env.ANDROID_SWEEP_EXTRA_PHONES || '').split(',').map((value) => value.trim()).filter(Boolean);

function selectedDevices() {
  const bySerial = new Map(configured.map((device) => [device.serial, device]));
  if (!lookAtPhones) {
    const planned = explicit.length
      ? explicit.map((serial, index) => bySerial.get(serial) || { name: `android-${index + 1}`, serial })
      : configured;
    if (planned.length < 2) {
      fail(`At least two configured phones are required to construct the sweep plan; found ${planned.length}.`);
    }
    return planned;
  }
  const selected = explicit.length
    ? explicit.map((serial, index) => bySerial.get(serial) || { name: `android-${index + 1}`, serial })
    : [...configured.filter((device) => ready.has(device.serial)), ...extraSerials.filter((serial) => ready.has(serial) && !bySerial.has(serial))
      .map((serial, index) => ({ name: `android-extra-${index + 1}`, serial }))];
  if (selected.length < 2) {
    fail(`At least two connected phones are required; selected ${selected.length}. `
      + 'Set NATIVE_APP_ANDROID_SERIALS to reserve the phones for this destructive sweep.');
  }
  const unavailable = selected.filter((device) => !ready.has(device.serial));
  if (unavailable.length) {
    fail(`Selected phones are unavailable: ${unavailable.map((device) => `${device.name} (${device.serial})`).join(', ')}`);
  }
  return selected;
}

function commandLine(command, args) {
  return [command, ...args].join(' ');
}

function runStep(label, command, args, env = process.env, timeoutMs = 2 * 60 * 60_000) {
  console.log(`\n[android-sweep] === ${label} ===`);
  console.log(`[android-sweep] ${commandLine(command, args)}`);
  if (planOnly) return true;
  const stepStartedAt = performance.now();
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    stdio: 'inherit',
    timeout: timeoutMs,
  });
  const durationMs = performance.now() - stepStartedAt;
  if (result.error) {
    console.error(`[android-sweep] ${label} failed to start: ${result.error.message}`);
    failures.push(label);
    recordStep('phones', label, false, durationMs, 'did not start');
    return false;
  }
  if (result.status !== 0) {
    console.error(`[android-sweep] ${label} failed with exit code ${result.status ?? 'unknown'}`);
    failures.push(label);
    recordStep('phones', label, false, durationMs, `exit ${result.status ?? 'unknown'}`);
    return false;
  }
  recordStep('phones', label, true, durationMs);
  return true;
}

/** Selected phones with a ready SIM, in sweep order (NATIVE_APP_ANDROID_CELLULAR goes first). */
function usesHuaweiCheck(serial) {
  try {
    return /huawei|honor/i.test(execFileSync('adb', ['-s', serial, 'shell', 'getprop', 'ro.product.manufacturer'], { encoding: 'utf8', timeout: 10_000 }));
  } catch { return true; }
}

function simPhones(devices) {
  const explicit = process.env.NATIVE_APP_ANDROID_CELLULAR?.trim();
  // A phone whose SIM is in but whose mobile data is unusable (e.g. the P30 losing most packets,
  // 2026-12-18): NATIVE_APP_ANDROID_NO_SIM=<serial>[,…] keeps it out of the cellular gates.
  const noSim = new Set((process.env.NATIVE_APP_ANDROID_NO_SIM || '').split(',').map((serial) => serial.trim()).filter(Boolean));
  const found = [];
  for (const device of devices) {
    if (noSim.has(device.serial)) continue;
    if (!lookAtPhones) {
      if (device.sim) found.push(device.serial);
      continue;
    }
    try {
      const state = execFileSync('adb', ['-s', device.serial, 'shell', 'getprop', 'gsm.sim.state'], { encoding: 'utf8', timeout: 10_000 });
      if (/READY|LOADED/.test(state)) found.push(device.serial);
    } catch {
      // not reachable: not a candidate
    }
  }
  return explicit ? [explicit, ...found.filter((serial) => serial !== explicit)] : found;
}

/** A fresh identity uses its Android system language for its starter interest catalog. */
function androidUiLanguage(serial) {
  for (const property of ['persist.sys.locale', 'persist.sys.language', 'ro.product.locale']) {
    try {
      const locale = execFileSync('adb', ['-s', serial, 'shell', 'getprop', property], { encoding: 'utf8', timeout: 5_000 }).trim();
      if (locale) return locale.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    } catch {
      return null;
    }
  }
  return null;
}

function nativeStep(label, specs, env, flags = []) {
  // Own output folder: Playwright empties its output folder when it starts, which would delete a
  // lane running beside it's screenshots and traces.
  const output = path.join('test-results', 'android-sweep', label.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 80));
  return { label, command: playwright, args: ['test', '--config', nativeConfig, ...specs, '--workers=1', '--output', output, ...flags, ...listReporterArgs()], env };
}

async function runConcurrentStep(step, tag) {
  const { label } = step;
  console.log(`\n[android-sweep] === ${label} (in parallel) ===`);
  console.log(`[android-sweep] ${commandLine(step.command, step.args)}`);
  if (planOnly) return true;
  const [result] = await runParallel([{
    tag,
    command: step.command,
    args: step.args,
    env: step.env,
    cwd: root,
    timeoutMs: step.timeoutMs ?? 2 * 60 * 60_000,
  }]);
  const detail = result.ok ? 'parallel' : (result.error || `exit ${result.status ?? 'unknown'}`);
  if (!result.ok) {
    console.error(`[android-sweep] ${label} failed (${detail})`);
    failures.push(label);
  }
  // A test that skips itself (no Wi-Fi switch over adb, say) passes in silence: the summary names it.
  if (result.skipped) omissions.push(`${result.skipped} test(s) skipped themselves: ${label}`);
  recordStep(step.phase || 'phones', label, result.ok, result.durationMs, detail, result.startedAt);
  return result.ok;
}

/** Run steps at once (one step runs as before, unprefixed). */
async function runSteps(steps) {
  if (steps.length === 1) {
    const [step] = steps;
    return [runStep(step.label, step.command, step.args, step.env, step.timeoutMs)];
  }
  return Promise.all(steps.map((step, index) => runConcurrentStep(step, `lane ${String.fromCharCode(65 + index)}`)));
}

async function clearStaleGroups(phones) {
  if (planOnly) return true;
  const started = performance.now();
  const outcomes = await Promise.allSettled(phones.map(async (serial) => {
    if (await clearStaleWifiDirectGroup(serial)) console.log(`[android-sweep] cleared stale Wi-Fi Direct group on ${serial}`);
  }));
  const errors = outcomes.filter((result) => result.status === 'rejected');
  const label = 'clear stale Wi-Fi Direct groups on reserved phones';
  for (const error of errors) console.error(`[android-sweep] ${error.reason}`);
  if (errors.length) failures.push(label);
  recordStep('phones', label, !errors.length, performance.now() - started);
  return !errors.length;
}

async function restoreLanReadiness(phones) {
  if (planOnly) return true;
  const started = performance.now();
  const outcomes = await Promise.allSettled(phones.map(async (serial) => {
    if (await ensureAndroidWifiLan(serial)) console.log(`[android-sweep] restored Wi-Fi LAN on ${serial}`);
  }));
  const errors = outcomes.filter((result) => result.status === 'rejected');
  const label = 'verify Wi-Fi LAN readiness on reserved journey phones';
  for (const error of errors) console.error(`[android-sweep] ${error.reason}`);
  if (errors.length) failures.push(label);
  recordStep('phones', label, !errors.length, performance.now() - started);
  return !errors.length;
}

function bestEffortLatestInstall(devices, label) {
  console.log(`\n[android-sweep] === ${label} ===`);
  if (planOnly) {
    if (!latestBuildReady) console.log(`[android-sweep] npm run android:build`);
    console.log(`[android-sweep] node scripts/install-android-matrix.mjs (${devices.map((d) => d.serial).join(',')})`);
    return true;
  }
  if (!latestBuildReady || !fs.existsSync(apkPath)) {
    const built = runStep(`${label}: build latest APK`, 'npm', ['run', 'android:build'], { ...process.env, IINPUBLIC_E2E_PROTOCOL_RELEASE1: '' });
    latestBuildReady = built && fs.existsSync(apkPath);
  }
  if (!latestBuildReady) {
    failures.push(`${label}: latest APK unavailable`);
    return false;
  }
  const installEnv = {
    ...process.env,
    NATIVE_APP_ANDROID_SERIALS: devices.map((device) => device.serial).join(','),
    NATIVE_APP_ANDROID_NAMES: '',
    ANDROID_INSTALL_TIMEOUT_MS: process.env.ANDROID_INSTALL_TIMEOUT_MS || '300000',
    ANDROID_INSTALL_ALLOW_DOWNGRADE: process.env.ANDROID_INSTALL_ALLOW_DOWNGRADE ?? '1',
  };
  return runStep(`${label}: install latest APK`, process.execPath, [
    path.join(root, 'scripts', 'install-android-matrix.mjs'),
  ], installEnv, Math.max(10 * 60_000, devices.length * 6 * 60_000));
}

const devices = selectedDevices();
// The default full gate also covers every ready unconfigured phone's portable core. An explicit
// reservation limits both phases to the named phones. Build support for the entire core matrix
// up front so the final restore can reuse R2 without a third APK build.
const coreDevices = withCore && !explicit.length && lookAtPhones
  ? [...devices, ...[...ready].filter((serial) => !devices.some((device) => device.serial === serial))
      .map((serial) => ({ name: `core-only (${serial})`, serial }))]
  : devices;
if (!planOnly) {
  try {
    reserveAndroidPhones(coreDevices.map((device) => device.serial));
  } catch (error) {
    fail(error.message);
  }
  beginSweepReport('android-phones');
  useTestAbisFor(coreDevices.map((device) => device.serial));
}
const serials = devices.map((device) => device.serial);
const first = serials[0];
const firstTwo = serials.slice(0, 2);
const capabilities = lookAtPhones ? await androidPhoneCapabilities(devices) : [];
const modern = !lookAtPhones ? devices.filter((device) => device.model !== 'FRD_L04') : capabilities.filter((entry) => entry.wifiDirect).map((entry) => entry.device);
const modernSerials = modern.map((device) => device.serial);
// The unattended-node tests swipe the app's window away from recents (closeAndroidWindow). Newer
// phones go first, as most people have them.
const closedActivitySerials = !lookAtPhones ? serials : capabilities.filter(({ sdk }) => sdk !== null)
  .sort((a, b) => b.sdk - a.sdk).map(({ device }) => device.serial);
// A phone whose own clean-up stops the app while its screen is off (`testWebView`) cannot show what
// the app does then.
const testWebViewSerials = capabilities.filter(({ testWebView }) => testWebView).map(({ device }) => device.serial);
const screenOffSerials = closedActivitySerials.filter((serial) => !testWebViewSerials.includes(serial));
// Test locations over adb (`cmd location providers`) need Android 12.
const mockLocationSerials = !lookAtPhones ? serials : capabilities.filter(({ sdk }) => sdk !== null && sdk >= 31).map(({ device }) => device.serial);
// Android 10 tells what each app is listening to, so only there a test can see that an app asks for no location.
const listenerListSerials = !lookAtPhones ? serials : capabilities.filter(({ sdk }) => sdk === 29).map(({ device }) => device.serial);
const uiLanguages = new Map(!lookAtPhones ? [] : serials.map((serial) => [serial, androidUiLanguage(serial)]));
const upgradePair = mixedReleasePair(serials, modernSerials);
const firstFour = serials.slice(0, 4);
const requestedX3Offset = Number(process.env.E2E_PORT_OFFSET || '700');
// Release-capacity hubs have their own fixed ports; choose an independent X3 hub.
const x3Offset = Number.isInteger(requestedX3Offset) && requestedX3Offset >= 0 && requestedX3Offset <= 999 ? requestedX3Offset : 700;
const nativeBasePort = Number(process.env.NATIVE_APP_E2E_GUN_PORT || '9078');
if (!Number.isInteger(nativeBasePort) || nativeBasePort < 8080 || nativeBasePort > 9079) {
  fail('NATIVE_APP_E2E_GUN_PORT must be an integer in 8080-9079.');
}
const candidateLanePorts = Array.from({ length: 10 }, (_, index) => nativeBasePort - 100 * index)
  .filter((port) => port >= 8080 && port !== 8080 + x3Offset);
const lanePorts = planOnly ? candidateLanePorts : await freeAndroidLanePorts(candidateLanePorts);
if (!lanePorts.length) fail('No available native lane ports after reserving the X3 hub.');
const releaseBasePort = Number(process.env.ANDROID_SWEEP_RELEASE_HUB_PORT_BASE || '9178');
if (!Number.isInteger(releaseBasePort) || releaseBasePort < 9080 || releaseBasePort + 300 > 65535) {
  fail('ANDROID_SWEEP_RELEASE_HUB_PORT_BASE must allow four separate release-capacity hub ports above 9079.');
}
if (!planOnly) {
  const fixedPorts = [8080 + x3Offset, 3001 + x3Offset, releaseBasePort, releaseBasePort + 1,
    releaseBasePort + 100, releaseBasePort + 200, releaseBasePort + 300,
    ...(withCore ? [Number(process.env.SMOKE_PORT || '18099')] : [])];
  const checks = await Promise.all(fixedPorts.map(androidSweepPortAvailable));
  const occupied = fixedPorts.filter((_port, index) => !checks[index]);
  if (occupied.length) fail(`Required Android test server ports are occupied: ${occupied.join(', ')}. Select unused E2E_PORT_OFFSET, ANDROID_SWEEP_RELEASE_HUB_PORT_BASE or SMOKE_PORT values before starting the sweep.`);
  const occupiedLanes = candidateLanePorts.filter((port) => !lanePorts.includes(port));
  if (occupiedLanes.length) console.log(`[android-sweep] skipping native lanes with an occupied hub or web port: ${occupiedLanes.join(', ')}`);
}
const commonEnv = {
  ...process.env,
  NATIVE_APP_ANDROID_SERIAL: first,
  NATIVE_APP_ANDROID_SERIALS: serials.join(','),
  NATIVE_APP_ANDROID_NAMES: '',
  ANDROID_INSTALL_ALLOW_DOWNGRADE: process.env.ANDROID_INSTALL_ALLOW_DOWNGRADE ?? '1',
  PW_WORKERS: '1',
  DISABLE_HMR: 'true',
  E2E_REUSE_SERVERS: '0',
  NATIVE_APP_E2E_OWN_HUB: '0',
  NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY: '0',
  NATIVE_APP_E2E_DISABLE_BLE_PRESENCE: '0',
};
// Minutes per job as measured in the sweep of 2026-12-29. They only decide the order and the expected time.
const JOB_MINUTES = {
  'mixed-release': 2.3, 'match-chat': 1.7, 'closed-phones': 2.8, 'cellular-wifi': 0.9, 'offline-nearby': 1.7, 'online-nearby': 1.6,
  'cellular-both': 1.4, 'free-network': 2.6, 'link-moves': 2, 'unattended-answer': 4.8, 'auto-exchange': 2.8, 'follows-location': 2.4, 'leaves-place': 3.1,
  'screen-off-location': 2.1, 'dm-recovery': 4, 'back-key': 3.1, 'interrupted-file': 2.8, 'room-leave': 2, 'place-refusals': 2.1,
  'starter-tags': 2.6, mismatch: 1.5, 'backup-file': 3.3, 'profile-rows': 1.5, 'unattended-match-share': 1.5, 'match-alert': 1.4,
  sleep: 1.2, resync: 0.8, place: 1, deal: 1.1, 'stay-out': 0.7, x3: 1.9, custody: 1.4, lifecycle: 1.4, directional: 0.9, 'boot-talk': 0.4,
  'wifi-reconnect': 0.7, camera: 0.8, location: 0.7, shell: 0.6, 'turned-old': 2.2, 'turned-new': 2.6, finish: 0.7, core: 1.4,
};
const only = (process.env.ANDROID_SWEEP_ONLY || '').split(',').map((id) => id.trim()).filter(Boolean);
const includesJob = (id) => !only.length || only.some((selection) => selection === id || (selection.endsWith('-') && id.startsWith(selection)));

console.log(`[android-sweep] selected ${devices.length} phone(s): ${devices.map((d) => `${d.name} (${d.serial})`).join(', ')}`);
if (withCore) {
  console.log(`[android-sweep] portable core phones: ${coreDevices.map((device) => device.name).join(', ')}`);
  if (planOnly && !explicit.length) console.log('[android-sweep] the default full run also checks ready unconfigured phones in the core phase');
}
console.log(`[android-sweep] hub ports: ${lanePorts.slice(0, Math.min(serials.length, 5)).join(', ')}; release hubs ${releaseBasePort}, ${releaseBasePort + 1}, ${releaseBasePort + 100}, ${releaseBasePort + 200}, ${releaseBasePort + 300}; X3 ${8080 + x3Offset}`);
console.log('[android-sweep] WARNING: this sweep clears IinPublic app data and changes Wi-Fi/sleep state on test phones.');

// A screen that turns itself off puts the app out of sight in the middle of a journey: on the P30, set to
// 2 minutes after a battery test, a kept question and a match alert were missing (2026-12-27).
const STAY_ON_USB = 2;
const stayOnBefore = new Map();
function adbSetting(serial, ...args) {
  return String(spawnSync('adb', ['-s', serial, 'shell', 'settings', ...args], { encoding: 'utf8', timeout: 15_000 }).stdout || '').trim();
}
if (!planOnly) {
  for (const { serial } of coreDevices) {
    const before = adbSetting(serial, 'get', 'global', 'stay_on_while_plugged_in');
    if (Number(before) & STAY_ON_USB) continue;
    stayOnBefore.set(serial, /^\d+$/.test(before) ? before : '0');
    adbSetting(serial, 'put', 'global', 'stay_on_while_plugged_in', '7');
    console.log(`[android-sweep] the screen of ${serial} stays on while plugged in, until the end of this sweep`);
  }
}

// An earlier sweep may have left a debug app advertising even if its APK is already current.
// Stop those processes before the independent discovery lanes start.
await runSteps(coreDevices.map((device) => ({
  label: `stop existing IinPublic process on ${device.name}`, command: 'adb',
  args: ['-s', device.serial, 'shell', 'am', 'force-stop', 'com.iinpublic.app'], env: commonEnv, timeoutMs: 30_000,
})));

// Preserve the upstream storage recovery for old ADB test artifacts, but restrict it to the
// reserved matrix and run the independent cleanups in parallel before installing any APKs.
if (withCore) {
  await runSteps(coreDevices.map((device) => ({
    label: `clear stale ADB test files on ${device.name}`, command: 'adb',
    args: ['-s', device.serial, 'shell', 'rm -rf /data/local/tmp/iinpublic-*'], env: commonEnv, timeoutMs: 30_000,
  })));
}

// The fixture runner builds R1 and then R2 (the current APK). Reuse that R2 build throughout
// the sweep instead of building the same ordinary APK again. A failed preparation falls back
// to a fresh ordinary build so the remaining gates can still run safely.
const fixtureDir = planOnly ? '<temporary fixture directory>' : fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-android-sweep-fixtures-'));
try {
  if (!await clearStaleGroups(coreDevices.map((device) => device.serial))) throw new Error('Stale Wi-Fi Direct group cleanup failed');
  if (!process.env.ANDROID_SWEEP_ONLY?.trim() && !await restoreLanReadiness(serials)) throw new Error('Wi-Fi LAN readiness failed');
  const fixtureEnv = { ...commonEnv, E2E_PROTOCOL_FIXTURE_DIR: fixtureDir, NATIVE_APP_ANDROID_SERIALS: upgradePair.join(',') };
  const fixturePrepared = includesJob('mixed-release') && runStep('build mixed-release fixtures and latest current-version APK', process.execPath,
    ['scripts/run-android-protocol-manifest-e2e.mjs', '--prepare-only'], fixtureEnv);
  latestBuildReady = fixturePrepared && (planOnly || fs.existsSync(apkPath));
  if (!latestBuildReady) {
    latestBuildReady = runStep('build latest current-version APK', 'npm', ['run', 'android:build'], { ...process.env, IINPUBLIC_E2E_PROTOCOL_RELEASE1: '' })
      && fs.existsSync(apkPath);
  }
  if (latestBuildReady && withCore && !includeDesktop) {
    coreHostResult = runConcurrentStep({ label: 'host portable core parity using current APK build artifacts', phase: 'core', command: process.execPath,
      args: ['scripts/run-android-core-sweep.mjs', '--host-only', '--use-built-artifacts'], env: commonEnv }, 'core-host');
  }
  if (includesJob('mixed-release') && !fixturePrepared) omissions.push('mixed-release gate (fixture preparation failed)');
  if (!latestBuildReady && !planOnly) {
    omissions.push('all current-version gates (latest APK build failed)');
  } else {
    // The mixed pair will install its own fixture APKs and restore R2 before releasing its
    // reservation. Preinstall only the other phones; they can begin tests during the upgrade.
    const preinstall = fixturePrepared ? serials.filter((serial) => !upgradePair.includes(serial)) : serials;
    const latestInstalled = !preinstall.length || runStep(fixturePrepared ? 'install latest APK on phones outside the mixed-release pair' : 'install latest APK on reserved phones', process.execPath, [
      path.join(root, 'scripts', 'install-android-matrix.mjs'),
    ], { ...commonEnv, NATIVE_APP_ANDROID_SERIALS: preinstall.join(',') }, Math.max(10 * 60_000, preinstall.length * 6 * 60_000));
    if (!latestInstalled) {
      omissions.push('mixed-release and current-version gates (latest APK was not installed on every selected phone)');
    } else {
      // Native specs 06/10 and the optional desktop leg of 11 use the packaged macOS app. Build it from the same current web
      // tree as the just-installed APK; otherwise a months-old app bundle can make a phone gate
      // look like a protocol regression. The launcher also verifies build-id + content checksums.
      const desktopBuildReady = includeDesktop && runStep('build current macOS test bundle', 'npm', [
        'run', 'desktop:dist:dir',
      ]);
      if (!desktopBuildReady) {
        omissions.push(includeDesktop
          ? 'desktop/phone gates 06/10 and the desktop leg of 11 (current macOS test bundle build failed)'
          : 'desktop/phone gates 06/10, the desktop leg of 11 and TechSupport delegate gate 09 (desktop deferred)');
      }

      if (withCore && !coreHostResult) {
        coreHostResult = runConcurrentStep({ label: 'host portable core parity using current APK build artifacts', phase: 'core', command: process.execPath,
          args: ['scripts/run-android-core-sweep.mjs', '--host-only', '--use-built-artifacts'], env: commonEnv }, 'core-host');
      }

      // Jobs acquire phones and host resources until their process (including teardown) exits.
      // Prefer the qualified devices, but allow equivalent spare phones to absorb independent jobs.
      const jobs = [];
      // ANDROID_SWEEP_ONLY=id[,id…] can reproduce either of the original independent gates.
      // A full sweep reuses the initial phone session in each compatible pair of journeys.
      const reuseSignedChain = only.length === 0 || (only.includes('match-chat') && only.includes('signed-chain'));
      const reuseMismatchBlock = only.length === 0 || (only.includes('mismatch') && only.includes('blocking'));
      // Specs that take their phones from the `phones` fixture (helpers/phone-pair.ts) share one set-up inside one
      // Playwright call. Named alone in ANDROID_SWEEP_ONLY, each still runs in a job of its own.
      const together = (...ids) => only.length === 0 || ids.every((id) => only.includes(id));
      const minutesTogether = (...ids) => ids.reduce((sum, id) => sum + JOB_MINUTES[id], 0) - 0.6 * (ids.length - 1);
      const reuseUnattendedAttachment = only.length === 0 || (only.includes('unattended-answer') && only.includes('unattended-attachment'));
      if (fixturePrepared) {
        // The release-1 phone must still be at sequence 1 when the gate starts; a current-version
        // phone of a parallel job on the same Wi-Fi gave it sequence 4 (2026-12-18).
        jobs.push({ id: 'mixed-release', choices: [upgradePair], restore: true, beside: 'quiet singles', step: (_phones, slot) => ({
          label: `mixed release: R1 trusts and upgrades through signed M2 from R2 on ${upgradePair.join(' and ')}`, command: process.execPath,
          args: ['scripts/run-android-protocol-manifest-e2e.mjs', '--use-prepared'],
          env: { ...fixtureEnv, NATIVE_APP_E2E_GUN_PORT: String(lanePorts[slot]), E2E_PROTOCOL_KEEP_MIXED_APKS: '1' },
        }) });
      }
      const singles = serials.map((serial) => [serial]);
      const trios = (candidates) => candidates.flatMap((first, index) =>
        candidates.slice(index + 1).flatMap((second, offset) =>
          candidates.slice(index + offset + 2).map((third) => [first, second, third])));
      const wifiDirectChoices = trios(modernSerials);
      const singleCompatible = modernSerials.length ? modernSerials.map((serial) => [serial]) : [[serials[2] || serials[1]]];
      const pairs = serials.flatMap((serial, index) => serials.slice(index + 1).map((peer) => [serial, peer]));
      const modernPairs = pairs.filter((pair) => pair.every((serial) => modernSerials.includes(serial)));
      // Prefer modern WebViews, while leaving legacy phones eligible for the ordinary
      // hub/LAN two-person journeys. Otherwise a four-phone matrix can never use two pairs.
      const journeyPairs = [...modernPairs, ...pairs.filter((pair) => !modernPairs.includes(pair))];
      const nativeJob = (id, label, specs, choices, extra = {}, options = {}) => {
        jobs.push({ id, choices, ...options, step: (phones, slot) => nativeStep(
          `${label} on ${phones.join(' and ')}`, specs.map((spec) => `tests/e2e/native-app/${spec}.spec.ts`), {
            ...commonEnv,
            NATIVE_APP_ANDROID_SERIAL: phones[0],
            NATIVE_APP_ANDROID_SERIALS: phones.join(','),
            NATIVE_APP_E2E_GUN_PORT: String(lanePorts[slot]),
            ...(typeof extra === 'function' ? extra(phones) : extra),
          }, options.flags || [],
        ) });
      };
      const journey = { E2E_REAL_ANDROID_JOURNEYS: '1', E2E_ANDROID_REUSE_SIGNED_CHAIN: '0', E2E_ANDROID_REUSE_MISMATCH_BLOCK: '0', E2E_ANDROID_REUSE_UNATTENDED_ATTACHMENT: '0' };
      // A quiet job: its own hub, and no LAN or Bluetooth discovery (kept when Android starts the node
      // again). No phone of another job can meet its phones, so quiet jobs run side by side.
      const silent = { NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY: '1', NATIVE_APP_E2E_DISABLE_BLE_PRESENCE: '1' };
      const quiet = { quiet: true };
      const quietJourney = { ...journey, ...silent };
      // These start a hub of their own instead of the lane's.
      const releaseHubEnv = { ...silent, NATIVE_APP_E2E_OWN_HUB: '1' };
      // All of them create Places in the same test cell.
      const placeOptions = { ...quiet, resources: ['place-cell'] };
      const withPeer = (firsts, seconds = serials) => firsts.flatMap((one) => seconds.filter((other) => other !== one).map((other) => [one, other]));
      // Who closes the app: with two phones on Android 12 or newer only those, most people have such a phone.
      const closers = mockLocationSerials.length > 1 ? mockLocationSerials : closedActivitySerials;
      const wifiDirectReady = wifiDirectChoices.length > 0;
      if (wifiDirectReady) {
        nativeJob('offline-nearby', 'three-phone offline Wi-Fi Direct nearby exchange', ['30-android-four-phone-nearby'], wifiDirectChoices, {
          E2E_REAL_ANDROID_FOUR_PHONE_NEARBY: '1', E2E_NEARBY_OFFLINE_WIFI_DIRECT: '1', E2E_NEARBY_OFFLINE_PHONE_COUNT: '3',
          NATIVE_APP_E2E_OWN_HUB: '1', // The offline gate dials an intentionally unreachable hub.
          E2E_NEARBY_RESTORE_LAN_ON_EXIT: devices.length < 4 ? '1' : '0',
        }, { nearbyGroup: true, lan: true, ...(devices.length >= 4 ? { holdFor: 'online-nearby' } : {}),
          // Else its three phones wait for a fourth, which the mixed-release job holds and may not take from them.
          ...(jobs.some((job) => job.id === 'mixed-release') ? { after: ['mixed-release'] } : {}) });
      } else {
        omissions.push(`three-phone offline Wi-Fi Direct gate (needs 3 Android 10+ Wi-Fi Direct phones; found ${modernSerials.length})`);
      }
      if (devices.length >= 4) {
        const onlinePeers = [...modernSerials, ...serials.filter((serial) => !modernSerials.includes(serial))];
        const onlineChoices = wifiDirectReady
          ? wifiDirectChoices.flatMap((trio) => onlinePeers.filter((serial) => !trio.includes(serial)).map((serial) => [...trio, serial]))
          : [firstFour];
        nativeJob('online-nearby', 'four-phone online nearby convergence', ['30-android-four-phone-nearby'], onlineChoices, {
          E2E_REAL_ANDROID_FOUR_PHONE_NEARBY: '1', E2E_NEARBY_OFFLINE_WIFI_DIRECT: '0',
        }, { after: wifiDirectReady ? ['offline-nearby'] : [], nearbyGroup: true, lan: true });
      } else omissions.push('four-phone online nearby gate (needs 4 phones)');

      // Start the constrained radio roles early, so flexible pairs and single-phone jobs
      // can fill the other lanes instead of leaving a fixed cellular/sleep tail at the end.
      const sims = simPhones(devices).filter((serial) => serials.includes(serial));
      const cellular = sims[0];
      const wifiPeers = serials.filter((serial) => serial !== cellular && !sims.includes(serial) && !testWebViewSerials.includes(serial));
      const cellularEnv = (phones) => ({ E2E_REAL_ANDROID_CELLULAR: '1', NATIVE_APP_E2E_OWN_HUB: '1', NATIVE_APP_ANDROID_CELLULAR: phones[0], NATIVE_APP_ANDROID_WIFI_PEER: phones[1] });
      if (sims.length >= 2) {
        nativeJob('cellular-both', 'two phones on mobile data exchange Talks and a DM', ['29-android-cellular-talk-exchange'],
          [sims.slice(0, 2)], (phones) => ({ ...cellularEnv(phones), E2E_CELLULAR_PEER_TOO: '1' }));
      } else if (cellular) omissions.push('cellular gate 29 with both phones on mobile data (needs two phones with a ready SIM)');
      // The receiver stays on the designated sleeper, but any available compatible phone
      // can send the Talk. Prefer the original sender when it is free.
      const sleepPairs = [firstTwo, ...serials.filter((serial) => !firstTwo.includes(serial)).map((serial) => [serial, firstTwo[1]])];
      nativeJob('sleep', 'sleeping receiver notification', ['28-android-sleeping-receiver-notification'], sleepPairs, (phones) => ({
        ...silent, NATIVE_APP_ANDROID_SENDER: phones[0], NATIVE_APP_ANDROID_SLEEPER: phones[1], E2E_REAL_ANDROID_SLEEP_NOTIFY: '1',
      }), quiet);
      if (cellular) {
        const choices = sims.flatMap((sim) => (wifiPeers.length ? wifiPeers : serials.filter((serial) => serial !== sim)).map((peer) => [sim, peer]));
        // No second pair beside it: an overlapping pilot timed out on cellular-to-Wi-Fi delivery.
        nativeJob('cellular-wifi', 'cellular phone and Wi-Fi phone exchange Talks and a DM', ['29-android-cellular-talk-exchange'],
          choices, cellularEnv, { beside: 'quiet singles' });
      } else omissions.push('cellular gate 29 (no selected phone has a ready SIM)');
      // It fakes the answer of Google's check for internet; Huawei phones ask their own server.
      const freeChoices = sims.filter((sim) => !usesHuaweiCheck(sim)).flatMap((sim) => serials.filter((serial) => serial !== sim).map((peer) => [sim, peer]));
      if (freeChoices.length) {
        nativeJob('free-network', 'Talks between phones on a Wi-Fi without internet stay off mobile data', ['64-android-free-network'], freeChoices, (phones) => ({
          E2E_REAL_ANDROID_FREE_NETWORK: '1', NATIVE_APP_ANDROID_CELLULAR: phones[0], NATIVE_APP_ANDROID_WIFI_PEER: phones[1],
        }), { beside: 'quiet singles' });
      } else omissions.push('free network gate 64 (no selected phone has a ready SIM and Google\'s check for internet)');
      if (cellular) {
        // Huawei phones first: they end mobile data within a second of joining a Wi-Fi network, the hardest case.
        const simsByCare = [...sims.filter(usesHuaweiCheck), ...sims.filter((sim) => !usesHuaweiCheck(sim))];
        nativeJob('link-moves', 'an exchange over mobile data goes on over the Wi-Fi the phone joins', ['65-android-link-moves-to-wifi'],
          simsByCare.flatMap((sim) => (wifiPeers.length ? wifiPeers : serials.filter((serial) => serial !== sim)).map((peer) => [sim, peer])), (phones) => ({
            E2E_REAL_ANDROID_LINK_MOVES: '1', NATIVE_APP_ANDROID_CELLULAR: phones[0], NATIVE_APP_ANDROID_WIFI_PEER: phones[1],
          }), { beside: 'quiet singles' });
      } else omissions.push('link move gate 65 (no selected phone has a ready SIM)');

      // Mismatch and block can share the two identities. Keep the lease case's hub fresh so
      // its headcount assertions start without leftover presences.
      nativeJob('mismatch', reuseMismatchBlock ? 'two-person mismatch and blocking' : 'two-person mismatch', ['38-android-mismatch-block-leave'], pairs,
        { ...journey, ...releaseHubEnv, E2E_JOURNEY_HUB_PORT: String(releaseBasePort + 100),
          ...(reuseMismatchBlock ? { E2E_ANDROID_REUSE_MISMATCH_BLOCK: '1' } : {}) },
        { ...quiet, flags: ['--grep', reuseMismatchBlock ? 'J-TALK-04|J-TALK-05' : 'J-TALK-04'] });
      nativeJob('room-leave', 'two-person room leave', ['38-android-mismatch-block-leave'], pairs,
        { ...journey, ...releaseHubEnv, E2E_JOURNEY_HUB_PORT: String(releaseBasePort + 200) }, { ...placeOptions, flags: ['--grep', 'J-ROOM-03'] });
      nativeJob('directional', 'Android browser-engine directional pairs', ['11-android-cross-engine-directional-pairs'], singleCompatible, {
        E2E_REAL_ANDROID_DIRECTIONAL_PAIRS: '1', IINPUBLIC_ANDROID_SWEEP_DESKTOP: desktopBuildReady ? '1' : '0',
      }, { resources: desktopBuildReady ? ['desktop'] : [] });
      // These lifecycle scenarios each reset app data and have their own teardown. Give the
      // Wi-Fi recovery case its own job so a slow reconnect cannot delay the other two cases.
      nativeJob('wifi-reconnect', 'one-phone Wi-Fi disconnect and reconnect', ['12-android-lifecycle-and-network-resilience'], singleCompatible, {
        ...silent, E2E_REAL_ANDROID_LIFECYCLE: '1',
      }, { ...quiet, flags: ['--grep', 'Wi-Fi disconnect/reconnect'] });
      nativeJob('lifecycle', 'one-phone background and restart gates', ['12-android-lifecycle-and-network-resilience'], singleCompatible, {
        ...silent, E2E_REAL_ANDROID_LIFECYCLE: '1',
      }, { ...quiet, flags: ['--grep-invert', 'Wi-Fi disconnect/reconnect'] });
      // These look at one phone alone: they fill the gaps between the others.
      nativeJob('custody', 'one-phone Keystore custody', ['18-android-keystore-custody'], singles, silent, quiet);
      nativeJob('camera', 'one-phone camera and file permissions', ['26-android-camera-and-file-permissions'], singleCompatible, {
        ...silent, E2E_REAL_ANDROID_CAMERA: '1',
      }, quiet);
      nativeJob('location', 'one-phone location re-ask', ['35-android-location-reask'], singleCompatible, {
        ...silent, E2E_REAL_ANDROID_LOCATION: '1',
      }, quiet);
      nativeJob('boot-talk', 'one-phone app and Talk gates', ['05-android-device-boots', '07-android-authoritative-talk-commit'], singles, {
        ...silent, E2E_REAL_ANDROID_TALK_COMMIT: '1',
      }, quiet);
      nativeJob('shell', 'one-phone shell responsiveness', ['41-android-shell-switch-responsiveness'], singleCompatible, silent, quiet);
      // A small phone with an old engine leaves the least room, a new Android draws the app under its bars: one of each.
      const oldEngines = serials.filter((serial) => !modernSerials.includes(serial));
      const drawnUnderBars = mockLocationSerials.filter((serial) => !oldEngines.includes(serial));
      if (oldEngines.length || !drawnUnderBars.length) {
        nativeJob('turned-old', 'an older phone turned on its side, with its keyboard and another window size', ['62-android-turned-phone'],
          (oldEngines.length ? oldEngines : serials).map((serial) => [serial]), quietJourney, quiet);
      }
      if (drawnUnderBars.length) {
        nativeJob('turned-new', 'a newer device turned on its side, with its keyboard and another window size', ['62-android-turned-phone'],
          drawnUnderBars.map((serial) => [serial]), quietJourney, quiet);
      }
      jobs.push({ id: 'x3', ...quiet, choices: singles, step: ([serial]) => ({
        label: `website-to-phone identity-link gates (X3) on ${serial}`,
        command: playwright,
        args: ['test', 'tests/e2e/cross-platform/x3-identity-linking.spec.ts', '--project=chromium', '--workers=1', ...listReporterArgs()],
        env: { ...commonEnv, ...silent, NATIVE_APP_ANDROID_SERIAL: serial, NATIVE_APP_ANDROID_SERIALS: serial,
          E2E_REAL_ANDROID_X3_LINKING: '1', E2E_GUN_MEMORY_ONLY: '1', E2E_STATIC_WEB: '1', E2E_PORT_OFFSET: String(x3Offset) },
      }) });
      if (!reuseMismatchBlock) {
        nativeJob('blocking', 'two-person blocking', ['38-android-mismatch-block-leave'], pairs,
          { ...journey, ...releaseHubEnv, E2E_JOURNEY_HUB_PORT: String(releaseBasePort + 300) }, { ...quiet, flags: ['--grep', 'J-TALK-05'] });
      }
      // No other pair beside it: parallel pairs prevented the answer graph event from converging in release checks.
      nativeJob('match-chat', reuseSignedChain
        ? 'two-person Talk match, chat, stopped receiver recovery and signed exchange chain'
        : 'two-person Talk match, chat and stopped receiver recovery', ['37-android-talk-match-chat-journey'], journeyPairs,
      reuseSignedChain ? { ...journey, E2E_ANDROID_REUSE_SIGNED_CHAIN: '1' } : journey, { lan: true, beside: 'quiet singles' });
      if (!reuseSignedChain) {
        nativeJob('signed-chain', 'two-person signed exchange chain', ['39-android-signed-exchange-chain'], journeyPairs, journey, { lan: true });
      }
      if (mockLocationSerials.length) {
        const follows = ['54-android-closed-app-follows-location'];
        const oneWalk = together('follows-location', 'leaves-place');
        nativeJob('follows-location', oneWalk ? 'a closed app follows the phone to a quiet place, and out of its Place' : 'a closed app follows the phone to a quiet place and on', follows,
          withPeer(mockLocationSerials, listenerListSerials.length ? listenerListSerials : serials), quietJourney,
          { ...quiet, flags: ['--grep', oneWalk ? 'hides at her quiet place|J-PLACE-13' : 'hides at her quiet place'],
            ...(oneWalk ? { minutes: minutesTogether('follows-location', 'leaves-place') } : {}) });
        if (!oneWalk) {
          nativeJob('leaves-place', 'a closed app leaves the Place its phone walks away from', follows,
            withPeer(mockLocationSerials), quietJourney, { ...quiet, flags: ['--grep', 'J-PLACE-13'] });
        }
      } else {
        omissions.push('closed app follows the phone, 54 (needs an Android 12 or newer phone)');
      }
      if (listenerListSerials.length) {
        nativeJob('screen-off-location', 'no location is asked for while the screen is off', ['54-android-closed-app-follows-location'],
          listenerListSerials.map((serial) => [serial]), quietJourney, { ...quiet, flags: ['--grep', 'BUG-24'] });
      } else {
        omissions.push('no location while the screen is off, 54 (needs a phone with Android 10)');
      }
      const closedActivityPairs = withPeer(closers);
      // 60: Bob's phone loses its Wi-Fi and must not get the message over mobile data instead.
      const wifiOnly = modernSerials.filter((serial) => !sims.includes(serial));
      // 50 closes the first phone's app; the same phone, without a SIM, is Bob's in 60.
      const shareThenBackPairs = closedActivityPairs.filter(([closer]) => wifiOnly.includes(closer));
      const shareThenBack = together('unattended-match-share', 'back-key') && shareThenBackPairs.length > 0;
      // J-AUTO-03 likes the exact same seeded interest tag on each device. English and Chinese
      // catalogs have distinct Talk IDs; prefer a pair with a shared catalog without changing
      // either phone's UI language. Keep the available pairs for an explicitly limited matrix.
      const autoPairs = closedActivityPairs.length ? closedActivityPairs : journeyPairs;
      const sharedCatalogPairs = autoPairs.filter(([first, second]) => uiLanguages.get(first) && uiLanguages.get(first) === uiLanguages.get(second));
      const autoChoices = sharedCatalogPairs.length ? sharedCatalogPairs : autoPairs;
      if (closedActivityPairs.length) {
        nativeJob('auto-exchange', 'two-person automatic exchange and closed sender', ['42-android-auto-exchange-journey'], autoChoices, journey, { lan: true });
        nativeJob('unattended-answer', reuseUnattendedAttachment ? 'two-person unattended attachment serving and chatbot answer' : 'two-person unattended chatbot answer',
          // Same language only: her chatbot rightly keeps a question asked in another one.
          ['48-android-unattended-answer'], autoChoices,
          reuseUnattendedAttachment ? { ...journey, E2E_ANDROID_REUSE_UNATTENDED_ATTACHMENT: '1' } : journey, { lan: true });
        if (!reuseUnattendedAttachment) {
          nativeJob('unattended-attachment', 'two-person unattended attachment serving', ['49-android-unattended-attachment'], closedActivityPairs, journey, { lan: true });
        }
        const bothClosedPairs = withPeer(screenOffSerials, screenOffSerials);
        if (bothClosedPairs.length) {
          nativeJob('closed-phones', 'two closed phones find each other after quiet hours', ['53-android-closed-phones-find-each-other'], bothClosedPairs, journey, { lan: true, beside: 'quiet' });
        } else {
          omissions.push('closed phones find each other, 53 (needs two phones whose Android version is known, without a test version of WebView)');
        }
        // In 50 and 55 the first phone's app is closed, in 56 the same phone plays the second person.
        const closerIsBob = (phones) => ({ ...quietJourney, E2E_ANDROID_BOB: phones[0] });
        if (!shareThenBack) {
          nativeJob('unattended-match-share', 'two-person unattended match and share', ['50-android-unattended-match-share'], closedActivityPairs, quietJourney, quiet);
        }
        if (together('match-alert', 'interrupted-file')) {
          nativeJob('match-alert', 'a tap on the match alert opens the match; a shared file cut off by a crash still arrives',
            ['55-android-match-alert-opens-the-match', '56-android-interrupted-file'], closedActivityPairs, closerIsBob,
            { ...quiet, minutes: minutesTogether('match-alert', 'interrupted-file') });
        } else {
          nativeJob('interrupted-file', 'a shared file cut off by a crash still arrives', ['56-android-interrupted-file'], closedActivityPairs, closerIsBob, quiet);
          nativeJob('match-alert', 'a tap on the match alert opens the match', ['55-android-match-alert-opens-the-match'], closedActivityPairs, quietJourney, quiet);
        }
      } else {
        nativeJob('auto-exchange', 'two-person automatic exchange and chatbot', ['42-android-auto-exchange-journey'], autoChoices, journey, { lan: true, flags: ['--grep', 'publish → received'] });
        omissions.push('closed-Activity sender and unattended-node gates 42/48/49/50/55/56 (needs a phone whose Android version is known)');
      }
      nativeJob('backup-file', 'moving to a new install with a backup file', ['59-android-backup-file'], journeyPairs, quietJourney, quiet);
      if (shareThenBack) {
        nativeJob('back-key', 'unattended match and share; notices, keyboard, Back key, late message, withdrawn file and map',
          ['50-android-unattended-match-share', '60-android-back-key-keyboard-and-notices'], shareThenBackPairs, (phones) => ({ ...quietJourney, E2E_ANDROID_BOB: phones[0] }),
          { ...quiet, minutes: minutesTogether('unattended-match-share', 'back-key') });
      } else {
        nativeJob('back-key', 'notices, keyboard, Back key, late message, withdrawn file and map', ['60-android-back-key-keyboard-and-notices'],
          wifiOnly.length ? withPeer(serials, wifiOnly) : journeyPairs, quietJourney, quiet);
      }
      // Same language only, like the other chatbot jobs.
      nativeJob('deal', 'a deal between two chatbots', ['61-android-deal-match'], sharedCatalogPairs.length ? sharedCatalogPairs : journeyPairs, quietJourney, quiet);
      const profileThenDm = together('profile-rows', 'dm-recovery');
      if (!profileThenDm) {
        nativeJob('profile-rows', 'signed greeting, rename, deleted answer and row gestures', ['44-android-profile-rows-delete-answer'], journeyPairs, quietJourney, quiet);
      }
      // The first phone's Wi-Fi is switched off and on, which the FRD allows nobody.
      nativeJob('dm-recovery', `${profileThenDm ? 'signed greeting, rename, deleted answer and row gestures; ' : ''}messages and Talks across stopped apps and lost Wi-Fi`,
        [...(profileThenDm ? ['44-android-profile-rows-delete-answer'] : []), '45-android-dm-recovery'],
        modernSerials.length ? withPeer(modernSerials) : journeyPairs, quietJourney,
        { ...quiet, ...(profileThenDm ? { minutes: minutesTogether('profile-rows', 'dm-recovery') } : {}) });
      // The starter tags are another list in each language (a plan does not ask the phones for it).
      const sameLanguage = (phones) => !lookAtPhones || phones.every((serial) => uiLanguages.get(serial) && uiLanguages.get(serial) === uiLanguages.get(phones[0]));
      const starterChoices = [trios(serials).filter(sameLanguage), pairs.filter(sameLanguage)].find((choices) => choices.length);
      if (devices.length < 3) omissions.push('three-phone resync gate (needs 3 phones)');
      else nativeJob('resync', 'three-phone offline and resynchronization', ['13-android-three-phone-offline-resync'], trios(serials), { ...silent, E2E_REAL_ANDROID_THREE_PHONE_RESYNC: '1' }, quiet);
      if (starterChoices) {
        // Not together with resync: it counts what two people have in common, so nobody may have met before.
        nativeJob('starter-tags', 'starter tags find the most similar person', ['43-android-starter-tags-phones'], starterChoices, { ...quietJourney, E2E_REAL_ANDROID_STARTER_TAGS: '1' }, quiet);
      } else omissions.push('starter-tag gate 43 (needs two phones in the same language)');
      // The Place gates use only their own hub: LAN discovery off. With it on, J-PLACE-09 never got
      // "already exists" while another pair ran on the same Wi-Fi (2026-12-18; passes 4/4 with it off).
      nativeJob('place', 'two-phone Place lifecycle', ['33-android-place-smoke'], journeyPairs, { ...releaseHubEnv, E2E_REAL_ANDROID_PLACE_SMOKE: '1', E2E_PLACE_SMOKE_HUB_PORT: String(releaseBasePort) }, placeOptions);
      nativeJob('place-refusals', 'two-phone Place refusals', ['46-android-place-refusals'], journeyPairs, { ...releaseHubEnv, E2E_REAL_ANDROID_PLACE_REFUSALS: '1', E2E_PLACE_REFUSALS_HUB_PORT: String(releaseBasePort + 1) }, placeOptions);
      // The cellular gates run on the public hub: this proves their phones are met by nobody there.
      nativeJob('stay-out', 'a test phone that stays out of Nearby', ['57-android-stays-out-of-nearby'], journeyPairs, { ...releaseHubEnv, E2E_REAL_ANDROID_STAY_OUT: '1', E2E_STAY_OUT_HUB_PORT: String(releaseBasePort + 2) }, placeOptions);
      if (desktopBuildReady) {
        nativeJob('device-sync', 'Android and macOS device sync', ['10-android-macmini-device-sync-conversation-merge'], singles,
          { E2E_REAL_ANDROID_DESKTOP_DEVICE_SYNC: '1' }, { resources: ['desktop'], lan: true });
        nativeJob('matrix', 'current-version browser, desktop, and phone matrix', ['06-seven-client-real-device-matrix'], [serials],
          { E2E_REAL_DEVICE_MATRIX: '1' }, { resources: ['desktop'], lan: true });
        if (process.env.TECHSUPPORT_KEY_FILE?.trim() || process.env.TECHSUPPORT_SEA_PAIR_JSON?.trim()) {
          omissions.push('TechSupport root-operator gate 08 (root browser mode is disabled in production bundles; 09 covers delegates)');
          nativeJob('delegate', 'TechSupport delegate answers an asker', ['09-android-techsupport-delegate-answers'], pairs, (phones) => ({
            E2E_REAL_ANDROID_TECHSUPPORT_DELEGATE: '1', NATIVE_APP_ANDROID_SERIAL_DELEGATE: phones[0], NATIVE_APP_ANDROID_SERIAL_ASKER: phones[1],
          }), { resources: ['desktop'], lan: true });
        } else omissions.push('TechSupport answer and delegate gates 08/09 (TECHSUPPORT_KEY_FILE not set in .env.local)');
      }
      if (process.env.TECHSUPPORT_RECOVERY_KEY_FILE?.trim() || process.env.TECHSUPPORT_RECOVERY_SEA_PAIR_JSON?.trim()) {
        nativeJob('recovery', 'TechSupport recovery anchor catch-up', ['27-android-techsupport-recovery-anchor-catch-up'], singles, {}, { lan: true });
      } else omissions.push('TechSupport recovery-anchor gate 27 (no TECHSUPPORT_RECOVERY_KEY_FILE / _SEA_PAIR_JSON)');

      for (const job of jobs) job.minutes ??= JOB_MINUTES[job.id] ?? 1.5;
      // Jobs that must run one after another decide how long the sweep takes. First of them the ones that
      // want no second pair beside them, before other pairs are under way; then the closed phones and the groups.
      const inTurn = ['mixed-release', 'match-chat', 'cellular-wifi', 'free-network', 'link-moves', 'closed-phones', 'offline-nearby', 'online-nearby', 'cellular-both'];
      const turn = (job) => (inTurn.includes(job.id) ? inTurn.indexOf(job.id) : inTurn.length);
      jobs.sort((one, other) => turn(one) - turn(other));

      // The permission test takes the app's permissions away: it is each phone's last job.
      for (const serial of serials) {
        nativeJob(`finish-${serial}`, 'runtime permissions asked once at first launch', ['36-android-permission-batch'], [[serial]], {
          E2E_REAL_ANDROID_PERMISSIONS: '1',
        }, { lan: true, terminal: true, minutes: JOB_MINUTES.finish });
      }
      // The portable core needs a phone for itself and nothing else, so it fills a gap once the same
      // checks have passed on this computer. It verifies the current APK first.
      if (withCore) {
        for (const { serial } of coreDevices) {
          jobs.push({ id: `core-${serial}`, choices: [[serial]], ...quiet, minutes: JOB_MINUTES.core, ready: coreHostResult, core: true, step: () => ({
            label: `verify latest APK for portable core on ${serial}`, command: process.execPath, args: ['scripts/install-android-matrix.mjs'],
            env: { ...commonEnv, ANDROID_INSTALL_FORCE: '0', NATIVE_APP_ANDROID_SERIAL: serial, NATIVE_APP_ANDROID_SERIALS: serial },
          }) });
        }
      }
      jobs.splice(0, jobs.length, ...orderAndroidJobs(jobs));

      // ANDROID_SWEEP_ONLY=id[,id…]: run only these jobs (ids as the plan prints them; a prefix such as
      // `finish-` matches every phone's). Dependencies on jobs left out are dropped. For reproducing a
      // sweep-only failure in minutes; never set by the release.
      if (only.length) {
        // `core` for `core-` was skipped without a word, and the run said that everything had passed (2027-01-01).
        const unknown = only.filter((id) => !jobs.some((job) => job.id === id || (id.endsWith('-') && job.id.startsWith(id))));
        if (unknown.length) throw new Error(`ANDROID_SWEEP_ONLY: no such job: ${unknown.join(', ')} (one per phone: with a dash at the end, finish-; core- needs --with-core). Jobs: ${jobs.map((job) => job.id).join(', ')}`);
        const keep = jobs.filter((job) => includesJob(job.id));
        const kept = new Set(keep.map((job) => job.id));
        for (const job of keep) {
          if (job.after) job.after = job.after.filter((id) => kept.has(id));
          if (job.holdFor && !kept.has(job.holdFor)) {
            delete job.holdFor;
            // When reproducing the offline group alone, it owns its own LAN restoration.
            const step = job.step;
            job.step = (phones, slot) => {
              const offlineStep = step(phones, slot);
              return { ...offlineStep, env: { ...offlineStep.env, E2E_NEARBY_RESTORE_LAN_ON_EXIT: '1' } };
            };
          }
        }
        jobs.splice(0, jobs.length, ...keep);
        console.log(`[android-sweep] ANDROID_SWEEP_ONLY: ${keep.map((job) => job.id).join(', ') || '(none matched)'}`);
      }

      const schedulerOptions = {
        slots: Math.min(coreDevices.length, lanePorts.length, 5),
        pairsOneAtATime: process.env.ANDROID_SWEEP_PARALLEL_PAIRS !== '1',
        // These two still wait for the current APK, which the mixed-release job puts back.
        held: new Map(jobs.some((job) => job.id === 'mixed-release') ? upgradePair.map((serial) => [serial, 'mixed-release']) : []),
      };
      jobs.splice(0, jobs.length, ...await improveAndroidOrder(jobs, schedulerOptions));
      if (planOnly) {
        // Print all possible assignments: a real sweep chooses among free phones at runtime.
        for (const job of jobs) {
          console.log(`[android-sweep] ${job.id} eligible device sets: ${job.choices.map((choice) => choice.join(',')).join(' | ')}`);
          const step = job.step(job.choices[0], 0);
          console.log(`[android-sweep] ${step.label}: ${commandLine(step.command, step.args)}`);
          if (job.restore) console.log('[android-sweep]   restore the mixed-release pair before releasing either phone');
          if (job.holdFor) console.log(`[android-sweep]   hold these phones for ${job.holdFor} radio restoration`);
          if (job.quiet) console.log('[android-sweep]   quiet: own hub, no LAN or Bluetooth discovery; runs beside any other job');
          if (job.beside) console.log(`[android-sweep]   beside it only ${job.beside === 'quiet' ? 'quiet jobs' : 'quiet jobs on one phone'}`);
          if (job.core) console.log('[android-sweep]   then run the portable core checks there');
        }
        const plan = await planAndroidJobs(jobs, schedulerOptions);
        const nameOf = new Map(coreDevices.map((device) => [device.serial, device.name]));
        console.log(`\n[android-sweep] expected: ${plan.minutes.toFixed(0)} min for the phone jobs${timelineOnly ? '' : ' (--timeline plans for the connected phones)'}`);
        for (const { id, phones, start, end } of plan.timeline) {
          console.log(`[android-sweep] ${start.toFixed(1).padStart(5)} - ${end.toFixed(1).padStart(4)}  ${phones.map((serial) => nameOf.get(serial)).join(' + ')}: ${id.replace(/-(?=[^-]*$)(.+)$/, (all, serial) => (nameOf.has(serial) ? '' : all))}`);
        }
      } else {
        const nearbyGroupsRemaining = new Set(jobs.filter((job) => job.nearbyGroup).map((job) => job.id));
        await scheduleAndroidJobs(jobs, async (job, phones, slot) => {
          if (job.core && !await coreHostResult) return;
          const step = job.step(phones, slot);
          // Independent jobs may advertise through BLE even with separate hubs and LAN off.
          // Keep their beacons out of the group election until both group gates finish.
          if (nearbyGroupsRemaining.size && !job.lan && !job.nearbyGroup) {
            step.env = { ...step.env, NATIVE_APP_E2E_DISABLE_BLE_PRESENCE: '1' };
          }
          const passed = await runConcurrentStep(step, job.id);
          nearbyGroupsRemaining.delete(job.id);
          if (job.restore) {
            const restored = await runConcurrentStep({
              label: `restore latest APK on mixed-release phones ${phones.join(' and ')}`,
              command: process.execPath, args: ['scripts/install-android-matrix.mjs'],
              env: { ...commonEnv, NATIVE_APP_ANDROID_SERIALS: phones.join(',') },
            }, 'mixed-restore');
            // Do not release phones carrying fixture APKs to current-version jobs.
            if (!restored) throw new Error('Mixed-release phone restoration failed.');
            if (!await clearStaleGroups(phones)) throw new Error('Mixed-release Wi-Fi Direct cleanup failed.');
          }
          if (job.core && passed) {
            const [serial] = phones;
            await runConcurrentStep({ label: `latest-version portable core parity on ${serial}`, phase: 'core',
              command: process.execPath, args: ['scripts/run-android-core-sweep.mjs', '--devices-only'], env: { ...step.env, ...silent, NATIVE_APP_E2E_GUN_PORT: String(lanePorts[slot]) } }, `core-${slot}`);
            coreAttempted.add(serial);
          }
        }, schedulerOptions);
      }


    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  failures.push(message);
  omissions.push('remaining phone jobs (sweep interrupted by a setup or restoration failure)');
  console.error(`[android-sweep] ${message}`);
} finally {
  // Always finish on an ordinary current build. This runs even after test/build failures and
  // covers every selected phone, not just the two used by the mixed-release gate.
  latestRestored = bestEffortLatestInstall(coreDevices, 'final latest-version restore');
  if (!planOnly) fs.rmSync(fixtureDir, { recursive: true, force: true });
}

if (withCore) {
  const remainingCore = coreDevices.filter((device) => !coreAttempted.has(device.serial));
  const coreEnv = { ...commonEnv, NATIVE_APP_ANDROID_SERIALS: remainingCore.map((device) => device.serial).join(',') };
  if (planOnly) console.log('[android-sweep] any core-only phones receive the current APK and run after the phone jobs');
  if (coreHostResult) {
    if (await coreHostResult && latestRestored) {
      if (remainingCore.length && !planOnly) runStep('latest-version portable core parity on remaining phones', process.execPath,
        ['scripts/run-android-core-sweep.mjs', '--devices-only'], coreEnv);
    } else if (remainingCore.length) omissions.push('physical portable core parity (host parity or latest APK restoration failed)');
  } else {
    runStep('latest-version portable core parity', process.execPath, ['scripts/run-android-core-sweep.mjs', ...(!latestRestored ? ['--host-only'] : [])], coreEnv);
    if (!latestRestored) omissions.push('physical portable core parity (latest APK restoration failed)');
  }
}

for (const [serial, before] of stayOnBefore) adbSetting(serial, 'put', 'global', 'stay_on_while_plugged_in', before);

console.log('\n[android-sweep] === summary ===');
console.log(`[android-sweep] failures: ${failures.length ? failures.join('; ') : 'none'}`);
console.log(`[android-sweep] not scheduled: ${omissions.length ? omissions.join('; ') : 'none'}`);
if (planOnly) console.log('[android-sweep] plan only; no builds, installs, app-data clears, or tests were performed.');
else finishSweepReport();
process.exit(failures.length ? 1 : 0);
