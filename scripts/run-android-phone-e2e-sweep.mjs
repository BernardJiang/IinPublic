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
import { scheduleAndroidJobs } from './lib/android-job-scheduler.mjs';
import { reserveAndroidPhones } from './lib/android-phone-reservation.mjs';
import { androidSweepPortAvailable, freeAndroidLanePorts } from './lib/android-sweep-ports.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configPath = path.join(root, 'tests', 'matrix', 'devices.json');
const apkPath = path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const playwright = path.join(root, 'node_modules', '.bin', 'playwright');
const nativeConfig = 'tests/e2e/native-app/playwright.config.ts';
const planOnly = process.argv.includes('--plan');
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
const ready = planOnly ? new Set() : readyAdbSerials();

function selectedDevices() {
  const bySerial = new Map(configured.map((device) => [device.serial, device]));
  if (planOnly) {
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
    : configured.filter((device) => ready.has(device.serial));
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
function simPhones(devices) {
  const explicit = process.env.NATIVE_APP_ANDROID_CELLULAR?.trim();
  // A phone whose SIM is in but whose mobile data is unusable (e.g. the P30 losing most packets,
  // 2026-12-18): NATIVE_APP_ANDROID_NO_SIM=<serial>[,…] keeps it out of the cellular gates.
  const noSim = new Set((process.env.NATIVE_APP_ANDROID_NO_SIM || '').split(',').map((serial) => serial.trim()).filter(Boolean));
  const found = [];
  for (const device of devices) {
    if (noSim.has(device.serial)) continue;
    if (planOnly) {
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
const coreDevices = withCore && !explicit.length && !planOnly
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
const capabilities = planOnly ? [] : await androidPhoneCapabilities(devices);
const modern = planOnly ? devices.filter((device) => device.model !== 'FRD_L04') : capabilities.filter((entry) => entry.wifiDirect).map((entry) => entry.device);
const modernSerials = modern.map((device) => device.serial);
// The unattended-node tests swipe the app's window away from recents (closeAndroidWindow). Newer
// phones go first, as most people have them.
const closedActivitySerials = planOnly ? serials : capabilities.filter(({ sdk }) => sdk !== null)
  .sort((a, b) => b.sdk - a.sdk).map(({ device }) => device.serial);
// A phone whose own clean-up stops the app while its screen is off (`testWebView`) cannot show what
// the app does then.
const screenOffSerials = closedActivitySerials.filter((serial) => !capabilities.some(({ device, testWebView }) => device.serial === serial && testWebView));
// Test locations over adb (`cmd location providers`) need Android 12.
const mockLocationSerials = planOnly ? serials : capabilities.filter(({ sdk }) => sdk !== null && sdk >= 31).map(({ device }) => device.serial);
const uiLanguages = new Map(planOnly ? [] : serials.map((serial) => [serial, androidUiLanguage(serial)]));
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
const only = (process.env.ANDROID_SWEEP_ONLY || '').split(',').map((id) => id.trim()).filter(Boolean);
const includesJob = (id) => !only.length || only.some((selection) => selection === id || (selection.endsWith('-') && id.startsWith(selection)));
const isolatedPairOverlap = process.env.ANDROID_SWEEP_ISOLATED_PAIRS !== '0';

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
      const reuseUnattendedAttachment = only.length === 0 || (only.includes('unattended-answer') && only.includes('unattended-attachment'));
      if (fixturePrepared) {
        // Exclusive: the release-1 phone must still be at sequence 1 when the gate starts; a
        // current-version phone of a parallel job on the same Wi-Fi gave it sequence 4 (2026-12-18).
        jobs.push({ id: 'mixed-release', choices: [upgradePair], restore: true, exclusive: true, step: (_phones, slot) => ({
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
      const isolatedPairEnv = { NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY: '1', NATIVE_APP_E2E_OWN_HUB: '1',
        NATIVE_APP_E2E_DISABLE_BLE_PRESENCE: isolatedPairOverlap ? '1' : '0' };
      const placeOptions = { resources: ['place-cell'], isolatedPair: isolatedPairOverlap };
      const wifiDirectReady = wifiDirectChoices.length > 0;
      if (wifiDirectReady) {
        nativeJob('offline-nearby', 'three-phone offline Wi-Fi Direct nearby exchange', ['30-android-four-phone-nearby'], wifiDirectChoices, {
          E2E_REAL_ANDROID_FOUR_PHONE_NEARBY: '1', E2E_NEARBY_OFFLINE_WIFI_DIRECT: '1', E2E_NEARBY_OFFLINE_PHONE_COUNT: '3',
          NATIVE_APP_E2E_OWN_HUB: '1', // The offline gate dials an intentionally unreachable hub.
          E2E_NEARBY_RESTORE_LAN_ON_EXIT: devices.length < 4 ? '1' : '0',
        }, { nearbyGroup: true, lan: true, ...(devices.length >= 4 ? { holdFor: 'online-nearby' } : {}) });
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
      const wifiPeers = serials.filter((serial) => serial !== cellular && !sims.includes(serial));
      const cellularEnv = (phones) => ({ E2E_REAL_ANDROID_CELLULAR: '1', NATIVE_APP_E2E_OWN_HUB: '1', NATIVE_APP_ANDROID_CELLULAR: phones[0], NATIVE_APP_ANDROID_WIFI_PEER: phones[1] });
      if (sims.length >= 2) {
        nativeJob('cellular-both', 'two phones on mobile data exchange Talks and a DM', ['29-android-cellular-talk-exchange'],
          [sims.slice(0, 2)], (phones) => ({ ...cellularEnv(phones), E2E_CELLULAR_PEER_TOO: '1' }), { overlapIsolatedPair: isolatedPairOverlap });
      } else if (cellular) omissions.push('cellular gate 29 with both phones on mobile data (needs two phones with a ready SIM)');
      // The receiver stays on the designated sleeper, but any available compatible phone
      // can send the Talk. Prefer the original sender when it is free.
      const sleepPairs = [firstTwo, ...serials.filter((serial) => !firstTwo.includes(serial)).map((serial) => [serial, firstTwo[1]])];
      nativeJob('sleep', 'sleeping receiver notification', ['28-android-sleeping-receiver-notification'], sleepPairs, (phones) => ({
        NATIVE_APP_ANDROID_SENDER: phones[0], NATIVE_APP_ANDROID_SLEEPER: phones[1], E2E_REAL_ANDROID_SLEEP_NOTIFY: '1',
      }));
      if (cellular) {
        const choices = sims.flatMap((sim) => (wifiPeers.length ? wifiPeers : serials.filter((serial) => serial !== sim)).map((peer) => [sim, peer]));
        // Keep the mixed carrier/Wi-Fi gate serial: the overlapping pilot selected M10
        // and timed out on cellular-to-Wi-Fi delivery. The two-cellular gate passed overlap.
        nativeJob('cellular-wifi', 'cellular phone and Wi-Fi phone exchange Talks and a DM', ['29-android-cellular-talk-exchange'],
          choices, cellularEnv);
      } else omissions.push('cellular gate 29 (no selected phone has a ready SIM)');

      if (devices.length >= 3) {
        nativeJob('resync', 'three-phone offline and resynchronization', ['13-android-three-phone-offline-resync'], trios(serials), {
          E2E_REAL_ANDROID_THREE_PHONE_RESYNC: '1',
        });
      } else omissions.push('three-phone resync gate (needs 3 phones)');

      // Mismatch and block can share the two identities. Keep the lease case's hub fresh so
      // its headcount assertions start without leftover presences.
      nativeJob('mismatch', reuseMismatchBlock ? 'two-person mismatch and blocking' : 'two-person mismatch', ['38-android-mismatch-block-leave'], pairs,
        { ...journey, ...isolatedPairEnv, E2E_JOURNEY_HUB_PORT: String(releaseBasePort + 100),
          ...(reuseMismatchBlock ? { E2E_ANDROID_REUSE_MISMATCH_BLOCK: '1' } : {}) },
        { isolatedPair: isolatedPairOverlap, flags: ['--grep', reuseMismatchBlock ? 'J-TALK-04|J-TALK-05' : 'J-TALK-04'] });
      nativeJob('room-leave', 'two-person room leave', ['38-android-mismatch-block-leave'], pairs,
        { ...journey, ...isolatedPairEnv, E2E_JOURNEY_HUB_PORT: String(releaseBasePort + 200) }, { ...placeOptions, flags: ['--grep', 'J-ROOM-03'] });
      nativeJob('directional', 'Android browser-engine directional pairs', ['11-android-cross-engine-directional-pairs'], singleCompatible, {
        E2E_REAL_ANDROID_DIRECTIONAL_PAIRS: '1', IINPUBLIC_ANDROID_SWEEP_DESKTOP: desktopBuildReady ? '1' : '0',
      }, { resources: desktopBuildReady ? ['desktop'] : [] });
      // These lifecycle scenarios each reset app data and have their own teardown. Give the
      // Wi-Fi recovery case its own job so a slow reconnect cannot delay the other two cases.
      nativeJob('wifi-reconnect', 'one-phone Wi-Fi disconnect and reconnect', ['12-android-lifecycle-and-network-resilience'], singleCompatible, {
        E2E_REAL_ANDROID_LIFECYCLE: '1',
      }, { flags: ['--grep', 'Wi-Fi disconnect/reconnect'] });
      nativeJob('lifecycle', 'one-phone background and restart gates', ['12-android-lifecycle-and-network-resilience'], singleCompatible, {
        E2E_REAL_ANDROID_LIFECYCLE: '1',
      }, { flags: ['--grep-invert', 'Wi-Fi disconnect/reconnect'] });
      // These device-local assertions don't exchange data with LAN peers. Isolate discovery
      // during the sweep so they can use otherwise idle phones during the Nearby group gates.
      const isolated = { NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY: '1' };
      nativeJob('custody', 'one-phone Keystore custody', ['18-android-keystore-custody'], singles, isolated);
      nativeJob('camera', 'one-phone camera and file permissions', ['26-android-camera-and-file-permissions'], singleCompatible, {
        ...isolated, E2E_REAL_ANDROID_CAMERA: '1',
      });
      nativeJob('location', 'one-phone location re-ask', ['35-android-location-reask'], singleCompatible, {
        ...isolated, E2E_REAL_ANDROID_LOCATION: '1',
      });
      nativeJob('boot-talk', 'one-phone app and Talk gates', ['05-android-device-boots', '07-android-authoritative-talk-commit'], singles, {
        ...isolated, E2E_REAL_ANDROID_TALK_COMMIT: '1',
      });
      nativeJob('shell', 'one-phone shell responsiveness', ['41-android-shell-switch-responsiveness'], singleCompatible, isolated);
      jobs.push({ id: 'x3', choices: singles, step: ([serial]) => ({
        label: `website-to-phone identity-link gates (X3) on ${serial}`,
        command: playwright,
        args: ['test', 'tests/e2e/cross-platform/x3-identity-linking.spec.ts', '--project=chromium', '--workers=1', ...listReporterArgs()],
        env: { ...commonEnv, NATIVE_APP_ANDROID_SERIAL: serial, NATIVE_APP_ANDROID_SERIALS: serial,
          E2E_REAL_ANDROID_X3_LINKING: '1', E2E_GUN_MEMORY_ONLY: '1', E2E_STATIC_WEB: '1', E2E_PORT_OFFSET: String(x3Offset) },
      }) });
      if (!reuseMismatchBlock) {
        nativeJob('blocking', 'two-person blocking', ['38-android-mismatch-block-leave'], pairs,
          { ...journey, ...isolatedPairEnv, E2E_JOURNEY_HUB_PORT: String(releaseBasePort + 300) }, { isolatedPair: isolatedPairOverlap, flags: ['--grep', 'J-TALK-05'] });
      }
      // Run alone: parallel pairs prevented the answer graph event from converging in release checks.
      nativeJob('match-chat', reuseSignedChain
        ? 'two-person Talk match, chat, stopped receiver recovery and signed exchange chain'
        : 'two-person Talk match, chat and stopped receiver recovery', ['37-android-talk-match-chat-journey'], journeyPairs,
      reuseSignedChain ? { ...journey, E2E_ANDROID_REUSE_SIGNED_CHAIN: '1' } : journey, { lan: true, exclusive: true });
      if (!reuseSignedChain) {
        nativeJob('signed-chain', 'two-person signed exchange chain', ['39-android-signed-exchange-chain'], journeyPairs, journey, { lan: true });
      }
      const mockLocationPairs = mockLocationSerials.flatMap((walker) => serials.filter((peer) => peer !== walker).map((peer) => [walker, peer]));
      if (mockLocationPairs.length) {
        nativeJob('follows-location', 'a closed app follows the phone to a quiet place and on', ['54-android-closed-app-follows-location'], mockLocationPairs, journey, { lan: true });
      } else {
        omissions.push('closed app follows the phone, 54 (needs an Android 12 or newer phone)');
      }
      const closedActivityPairs = closedActivitySerials.flatMap((author) =>
        serials.filter((peer) => peer !== author).map((peer) => [author, peer]));
      // J-AUTO-03 likes the exact same seeded interest tag on each device. English and Chinese
      // catalogs have distinct Talk IDs; prefer a pair with a shared catalog without changing
      // either phone's UI language. Keep the available pairs for an explicitly limited matrix.
      const autoPairs = closedActivityPairs.length ? closedActivityPairs : journeyPairs;
      const sharedCatalogPairs = autoPairs.filter(([first, second]) => uiLanguages.get(first) && uiLanguages.get(first) === uiLanguages.get(second));
      const autoChoices = sharedCatalogPairs.length ? sharedCatalogPairs : autoPairs;
      if (closedActivityPairs.length) {
        nativeJob('auto-exchange', 'two-person automatic exchange and closed sender', ['42-android-auto-exchange-journey'], autoChoices, journey, { lan: true, overlapIsolatedPair: isolatedPairOverlap });
        nativeJob('unattended-answer', reuseUnattendedAttachment ? 'two-person unattended attachment serving and chatbot answer' : 'two-person unattended chatbot answer',
          // Same language only: her chatbot rightly keeps a question asked in another one.
          ['48-android-unattended-answer'], autoChoices,
          reuseUnattendedAttachment ? { ...journey, E2E_ANDROID_REUSE_UNATTENDED_ATTACHMENT: '1' } : journey, { lan: true, overlapIsolatedPair: isolatedPairOverlap });
        if (!reuseUnattendedAttachment) {
          nativeJob('unattended-attachment', 'two-person unattended attachment serving', ['49-android-unattended-attachment'], closedActivityPairs, journey, { lan: true, overlapIsolatedPair: isolatedPairOverlap });
        }
        const bothClosedPairs = closedActivityPairs.filter((pair) => pair.every((serial) => screenOffSerials.includes(serial)));
        if (bothClosedPairs.length) {
          nativeJob('closed-phones', 'two closed phones find each other after quiet hours', ['53-android-closed-phones-find-each-other'], bothClosedPairs, journey, { lan: true, exclusive: true });
        } else {
          omissions.push('closed phones find each other, 53 (needs two phones whose Android version is known, without a test version of WebView)');
        }
        nativeJob('unattended-match-share', 'two-person unattended match and share', ['50-android-unattended-match-share'], closedActivityPairs, journey, { lan: true, overlapIsolatedPair: isolatedPairOverlap });
        nativeJob('interrupted-file', 'a shared file cut off by a crash still arrives', ['56-android-interrupted-file'], closedActivityPairs, journey, { lan: true, exclusive: true });
        nativeJob('match-alert', 'a tap on the match alert opens the match', ['55-android-match-alert-opens-the-match'], closedActivityPairs, journey, { lan: true });
      } else {
        nativeJob('auto-exchange', 'two-person automatic exchange and chatbot', ['42-android-auto-exchange-journey'], autoChoices, journey, { lan: true, flags: ['--grep', 'publish → received'] });
        omissions.push('closed-Activity sender and unattended-node gates 42/48/49/50/55/56 (needs a phone whose Android version is known)');
      }
      // On its own hub and without LAN or Bluetooth discovery: it wipes one of its phones halfway.
      nativeJob('backup-file', 'moving to a new install with a backup file', ['59-android-backup-file'], journeyPairs,
        { ...journey, NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY: '1', NATIVE_APP_E2E_DISABLE_BLE_PRESENCE: '1' });
      // The same for the next ones: they stay on their own hub and meet no other pair.
      const alone = { ...journey, NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY: '1', NATIVE_APP_E2E_DISABLE_BLE_PRESENCE: '1' };
      nativeJob('back-key', 'notices, keyboard, Back key, late message, withdrawn file and map', ['60-android-back-key-keyboard-and-notices'], journeyPairs, alone);
      // Same language only, like the other chatbot jobs.
      nativeJob('deal', 'a deal between two chatbots', ['61-android-deal-match'], sharedCatalogPairs.length ? sharedCatalogPairs : journeyPairs, alone);
      nativeJob('profile-rows', 'signed greeting, rename, deleted answer and row gestures', ['44-android-profile-rows-delete-answer'], journeyPairs, alone);
      nativeJob('dm-recovery', 'messages and Talks across stopped apps and lost Wi-Fi', ['45-android-dm-recovery'], journeyPairs, alone);
      // The starter tags are another list in each language (a plan does not ask the phones for it).
      const sameLanguage = (phones) => planOnly || phones.every((serial) => uiLanguages.get(serial) && uiLanguages.get(serial) === uiLanguages.get(phones[0]));
      const starterChoices = [trios(serials).filter(sameLanguage), pairs.filter(sameLanguage)].find((choices) => choices.length);
      if (starterChoices) {
        nativeJob('starter-tags', 'starter tags find the most similar person', ['43-android-starter-tags-phones'], starterChoices, { ...alone, E2E_REAL_ANDROID_STARTER_TAGS: '1' });
      } else omissions.push('starter-tag gate 43 (needs two phones in the same language)');
      // The Place gates use only their own hub: LAN discovery off. With it on, J-PLACE-09 never got
      // "already exists" while another pair ran on the same Wi-Fi (2026-12-18; passes 4/4 with it off).
      // Disable BLE presence as well when permitting overlap with cellular and automatic/unattended
      // exchange. Both create Places in the same test cell, as does room-leave.
      nativeJob('place', 'two-phone Place lifecycle', ['33-android-place-smoke'], journeyPairs, { ...isolatedPairEnv, E2E_REAL_ANDROID_PLACE_SMOKE: '1', E2E_PLACE_SMOKE_HUB_PORT: String(releaseBasePort) }, placeOptions);
      nativeJob('place-refusals', 'two-phone Place refusals', ['46-android-place-refusals'], journeyPairs, { ...isolatedPairEnv, E2E_REAL_ANDROID_PLACE_REFUSALS: '1', E2E_PLACE_REFUSALS_HUB_PORT: String(releaseBasePort + 1) }, placeOptions);
      // The cellular gates run on the public hub: this proves their phones are met by nobody there.
      nativeJob('stay-out', 'a test phone that stays out of Nearby', ['57-android-stays-out-of-nearby'], journeyPairs, { ...isolatedPairEnv, E2E_REAL_ANDROID_STAY_OUT: '1', E2E_STAY_OUT_HUB_PORT: String(releaseBasePort + 2) }, placeOptions);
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

      // Keep group and radio-constrained jobs first, then prefer jobs which need more phones.
      // A single-phone job can fill a free lane even while a pair or trio is running; assigning
      // that single first can keep a larger job waiting and create an avoidable serial tail.
      const constrainedJobs = new Set(['mixed-release', 'offline-nearby', 'online-nearby', 'cellular-both', 'sleep', 'cellular-wifi']);
      // Complete exclusive gates while there is no active work. Otherwise a flexible lane can
      // continually refill before the exclusive gate can acquire the whole test environment.
      const priority = (job) => job.exclusive ? devices.length + 2 : constrainedJobs.has(job.id) ? devices.length + 1 : job.choices[0].length;
      jobs.sort((a, b) => priority(b) - priority(a));

      // Permission tests intentionally run last on each phone. Once no remaining journey
      // can use that phone, finish its permission check and portable parity independently of
      // other lanes. Each parity job verifies the current APK before it runs.
      const journeyJobs = [...jobs];
      for (const serial of serials) {
        nativeJob(`finish-${serial}`, 'runtime permissions asked once at first launch', ['36-android-permission-batch'], [[serial]], {
          E2E_REAL_ANDROID_PERMISSIONS: '1',
        }, {
          lan: true,
          terminal: true,
          afterScheduled: journeyJobs.filter((job) => job.choices.some((choice) => choice.includes(serial))).map((job) => job.id),
          finalCore: withCore,
        });
      }

      // ANDROID_SWEEP_ONLY=id[,id…]: run only these jobs (ids as the plan prints them; a prefix such as
      // `finish-` matches every phone's). Dependencies on jobs left out are dropped. For reproducing a
      // sweep-only failure in minutes; never set by the release.
      if (only.length) {
        const keep = jobs.filter((job) => includesJob(job.id));
        const kept = new Set(keep.map((job) => job.id));
        for (const job of keep) {
          if (job.after) job.after = job.after.filter((id) => kept.has(id));
          if (job.afterScheduled) job.afterScheduled = job.afterScheduled.filter((id) => kept.has(id));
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

      if (planOnly) {
        // Print all possible assignments: a real sweep chooses among free phones at runtime.
        for (const job of jobs) {
          console.log(`[android-sweep] ${job.id} eligible device sets: ${job.choices.map((choice) => choice.join(',')).join(' | ')}`);
          const step = job.step(job.choices[0], 0);
          console.log(`[android-sweep] ${step.label}: ${commandLine(step.command, step.args)}`);
          if (job.restore) console.log('[android-sweep]   restore the mixed-release pair before releasing either phone');
          if (job.holdFor) console.log(`[android-sweep]   hold these phones for ${job.holdFor} radio restoration`);
          if (job.isolatedPair) console.log('[android-sweep]   isolated pair: own hub, LAN and BLE discovery disabled');
          if (job.overlapIsolatedPair) console.log('[android-sweep]   may run beside an isolated pair');
          if (job.finalCore) console.log('[android-sweep]   verify the current APK and run portable core after this phone’s last journey');
        }
      } else {
        const nearbyGroupsRemaining = new Set(jobs.filter((job) => job.nearbyGroup).map((job) => job.id));
        await scheduleAndroidJobs(jobs, async (job, phones, slot) => {
          const step = job.step(phones, slot);
          // Independent jobs may advertise through BLE even with separate hubs and LAN off.
          // Keep their beacons out of the group election until both group gates finish.
          if (nearbyGroupsRemaining.size && !job.lan && !job.nearbyGroup) {
            step.env = { ...step.env, NATIVE_APP_E2E_DISABLE_BLE_PRESENCE: '1' };
          }
          await runConcurrentStep(step, job.id);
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
          if (job.finalCore && await coreHostResult) {
            const [serial] = phones;
            const phoneEnv = { ...commonEnv, NATIVE_APP_ANDROID_SERIAL: serial, NATIVE_APP_ANDROID_SERIALS: serial,
              NATIVE_APP_E2E_GUN_PORT: String(lanePorts[slot]), NATIVE_APP_E2E_DISABLE_LAN_DISCOVERY: '1' };
            const restored = await runConcurrentStep({
              label: `verify latest APK for portable core on ${serial}`,
              command: process.execPath, args: ['scripts/install-android-matrix.mjs'],
              env: { ...phoneEnv, ANDROID_INSTALL_FORCE: '0' },
            }, `core-install-${slot}`);
            if (restored) {
              await runConcurrentStep({ label: `latest-version portable core parity on ${serial}`, phase: 'core',
                command: process.execPath, args: ['scripts/run-android-core-sweep.mjs', '--devices-only'], env: phoneEnv }, `core-${slot}`);
              coreAttempted.add(serial);
            }
          }
        }, { slots: Math.min(serials.length, lanePorts.length, 5), pairsOneAtATime: process.env.ANDROID_SWEEP_PARALLEL_PAIRS !== '1' });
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
