#!/usr/bin/env node
'use strict';

// Capture the common web/server source identity before either build starts.
const path = require('path');
const { spawnSync } = require('child_process');
const { computeSourceFingerprint } = require('./source-fingerprint.cjs');

const root = path.resolve(__dirname, '..');
const env = { ...process.env, IINPUBLIC_BUILD_SOURCE_HASH: computeSourceFingerprint(root).sourceHash };
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run this build with npm run build:embedded');
const steps = [
  [npm, 'run', 'build:web'],
  [path.join(root, 'scripts/add-sri.js')],
  [npm, 'run', 'build:server'],
  [path.join(root, 'scripts/stamp-build-id.js')],
  [path.join(root, 'scripts/generate-web-checksums.js')],
];
for (const args of steps) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
