#!/usr/bin/env node
'use strict';

// Opt-in external-output equivalent of build:embedded. Dependencies must already be resolvable
// outside the source tree; this command does not install or attest them.
const path = require('path');
const { spawnSync } = require('child_process');
const { computeSourceFingerprint } = require('./source-fingerprint.cjs');

const output = process.env.IINPUBLIC_BUILD_OUTPUT;
if (!output || !path.isAbsolute(output)) {
  console.error('IINPUBLIC_BUILD_OUTPUT must name an absolute output directory');
  process.exit(1);
}
const root = path.resolve(__dirname, '..');
// The compiled verification modules live outside the source hierarchy and need the same
// dependency installation as the compiler. This is a convenience, not dependency attestation.
const dependencyRoot = path.dirname(path.dirname(require.resolve('gun/package.json')));
const env = { ...process.env, NODE_PATH: [dependencyRoot, process.env.NODE_PATH].filter(Boolean).join(path.delimiter),
  IINPUBLIC_BUILD_SOURCE_HASH: computeSourceFingerprint(root).sourceHash };
const steps = [
  [require.resolve('webpack/bin/webpack.js'), '--mode', 'production', '--config', path.join(root, 'webpack.config.js')],
  [path.join(root, 'scripts/add-sri.js')],
  [require.resolve('typescript/bin/tsc'), '-p', path.join(root, 'src/server/tsconfig.json'), '--outDir', path.join(output, 'server')],
  [path.join(root, 'scripts/copy-server-assets.mjs')],
  [path.join(root, 'scripts/protocol-manifest-tool.js'), 'verify-production'],
  [path.join(root, 'scripts/stamp-build-id.js')],
  [path.join(root, 'scripts/generate-web-checksums.js')],
];
for (const args of steps) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env });
  if (result.error || result.status !== 0) {
    console.error(`Qualification build step failed: ${path.basename(args[0])}`);
    process.exit(1);
  }
}
