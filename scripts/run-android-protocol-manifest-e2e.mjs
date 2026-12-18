#!/usr/bin/env node

import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { listReporterArgs } from './lib/android-sweep-report.mjs';
import { useTestAbisFor } from './lib/android-test-abis.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const preparedDirectory = process.env.E2E_PROTOCOL_FIXTURE_DIR;
const prepareOnly = process.argv.includes('--prepare-only');
const usePrepared = process.argv.includes('--use-prepared');
if ((prepareOnly || usePrepared) && !preparedDirectory) throw new Error('Prepared fixture modes require E2E_PROTOCOL_FIXTURE_DIR');
if (prepareOnly && usePrepared) throw new Error('Choose either --prepare-only or --use-prepared');
const tempRoot = preparedDirectory || fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-protocol-manifest-'));
const artifactDir = path.join(tempRoot, 'artifacts');
const currentApk = path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const release1Artifact = path.join(artifactDir, 'iinpublic-release1.apk');
const release2Artifact = path.join(artifactDir, 'iinpublic-release2.apk');
const spec = 'tests/e2e/native-app/32-android-protocol-manifest-upgrade.spec.ts';
let exitCode = 1;

function run(command, args, cwd = root, env = process.env) {
  console.log(`\n[protocol-manifest-e2e] ${command} ${args.join(' ')}`);
  execFileSync(command, args, { cwd, env, stdio: 'inherit', timeout: 30 * 60_000 });
}

function selectedSerials() {
  const explicit = String(process.env.NATIVE_APP_ANDROID_SERIALS || '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  if (explicit.length) return explicit.slice(0, 2);
  const config = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'matrix', 'devices.json'), 'utf8'));
  return (config.android || []).map((device) => device.serial).slice(0, 2);
}

try {
  const serials = selectedSerials();
  if (serials.length !== 2) throw new Error('Exactly two Android phone serials are required.');
  useTestAbisFor(serials);
  if (!usePrepared) {
    fs.mkdirSync(artifactDir, { recursive: true });
    // Build the fixture first, then the ordinary current build once. The latter also restores
    // dist/, staged Android assets and app-debug.apk before any other job can consume them.
    run('npm', ['run', 'android:build'], root, { ...process.env, IINPUBLIC_E2E_PROTOCOL_RELEASE1: '1' });
    fs.copyFileSync(currentApk, release1Artifact);
    run('npm', ['run', 'android:build'], root, { ...process.env, IINPUBLIC_E2E_PROTOCOL_RELEASE1: '' });
    fs.copyFileSync(currentApk, release2Artifact);
  }
  if (prepareOnly) {
    process.exit(0);
  }
  for (const artifact of [release1Artifact, release2Artifact]) {
    if (!fs.existsSync(artifact)) throw new Error(`Missing prepared APK: ${artifact}`);
  }

  const result = spawnSync('npx', [
    'playwright', 'test',
    '--config', 'tests/e2e/native-app/playwright.config.ts',
    spec,
    '--workers=1',
    ...listReporterArgs(),
  ], {
    cwd: root,
    env: {
      ...process.env,
      E2E_REAL_ANDROID_PROTOCOL_MANIFEST: '1',
      E2E_PROTOCOL_RELEASE1_APK: release1Artifact,
      E2E_PROTOCOL_RELEASE2_APK: release2Artifact,
      NATIVE_APP_ANDROID_SERIALS: serials.join(','),
    },
    stdio: 'inherit',
    timeout: 20 * 60_000,
  });
  exitCode = result.status ?? 1;

  if (process.env.E2E_PROTOCOL_KEEP_MIXED_APKS !== '1') {
    // The current-version peer already has the exact APK. Use the matrix installer's checksum
    // check so both the mixed runner and the final sweep restore avoid redundant installs.
    const restored = spawnSync(process.execPath, ['scripts/install-android-matrix.mjs'], {
      cwd: root, stdio: 'inherit',
      env: { ...process.env, NATIVE_APP_ANDROID_SERIALS: serials.join(','), NATIVE_APP_ANDROID_NAMES: '' },
      timeout: 12 * 60_000,
    });
    if (restored.status !== 0) exitCode = 1;
  }
} catch (error) {
  console.error(`[protocol-manifest-e2e] ${error instanceof Error ? error.stack : String(error)}`);
  exitCode = 1;
} finally {
  if (!preparedDirectory) fs.rmSync(tempRoot, { recursive: true, force: true });
}

process.exit(exitCode);
