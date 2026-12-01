#!/usr/bin/env node
'use strict';

// Local evidence preparation only. A record made here is not a release qualification: the
// operator must build from the captured source and supply the exact artifacts independently.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { captureCommittedSource } = require('./lib/qualification-source');
const { captureInputs, validateBuildInputs, completeManifest, verifyManifest, writeManifest } = require('./lib/qualification-manifest');
const { measureQualificationTree } = require('./lib/qualification-tree');
const { measureExecutable } = require('./lib/qualification-toolchain');

function parseArgs(args) {
  const options = { artifacts: {}, dependencies: {} };
  let command = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--') { command = args.slice(i + 1); break; }
    const key = args[i]; const value = args[++i];
    if (!key.startsWith('--') || !value || value.startsWith('--')) throw new Error(`Invalid option ${key}`);
    if (key === '--artifact' || key === '--dependency') {
      const at = value.indexOf('=');
      const name = value.slice(0, at);
      const group = key === '--artifact' ? options.artifacts : options.dependencies;
      if (at < 1 || at === value.length - 1 || Object.hasOwn(group, name)) throw new Error('Invalid or duplicate named path');
      Object.defineProperty(group, name, { value: value.slice(at + 1), enumerable: true });
    } else {
      if (!['--repo', '--revision', '--snapshot', '--capture', '--manifest'].includes(key) || Object.hasOwn(options, key)) throw new Error(`Unknown or duplicate option ${key}`);
      options[key] = value;
    }
  }
  return { options, command };
}

function requireOptions(options, names) {
  for (const name of names) if (!options[name]) throw new Error(`${name} is required`);
}

function main(args) {
  const action = args.shift();
  const { options, command } = parseArgs(args);
  if (action === 'capture') {
    requireOptions(options, ['--repo', '--snapshot', '--capture']);
    if (command.length || Object.keys(options.artifacts).length || Object.keys(options.dependencies).length || options['--manifest']) throw new Error('Unexpected capture arguments');
    const capture = captureCommittedSource(options['--repo'], options['--snapshot'], options['--revision']);
    console.log(`Captured ${capture.commit}; record SHA-256 ${writeManifest(options['--capture'], capture)}`);
  } else if (action === 'complete' || action === 'build') {
    requireOptions(options, ['--capture', '--snapshot', '--manifest']);
    if (options['--repo'] || options['--revision']) throw new Error('Unexpected build arguments');
    const before = JSON.parse(fs.readFileSync(options['--capture'], 'utf8'));
    const metadata = { commit: before.commit, command, execution: action === 'build' ? 'executed' : 'declared' };
    validateBuildInputs(before, metadata);
    let dependencies = {};
    if (action === 'complete' && Object.keys(options.dependencies).length) throw new Error('Dependencies can only be captured by an executed build');
    if (action === 'build') {
      if (fs.existsSync(options['--manifest'])) throw new Error('Manifest already exists');
      if (captureInputs(options['--snapshot']).source.sha256 !== before.source?.sha256) throw new Error('Source differs from capture');
      if (!Object.keys(options.artifacts).length) throw new Error('Artifacts are required');
      const sourceRoot = path.resolve(options['--snapshot']);
      for (const target of [options['--capture'], options['--manifest'], ...Object.values(options.artifacts), ...Object.values(options.dependencies)]) {
        const relative = path.relative(sourceRoot, path.resolve(target));
        if (!relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
          throw new Error('Capture, manifest and artifact paths must be outside the source snapshot');
        }
      }
      dependencies = Object.fromEntries(Object.entries(options.dependencies).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([name, target]) => [name, measureQualificationTree(target, { allowInternalSymlinks: true })]));
      const executable = measureExecutable(command[0], options['--snapshot']);
      const result = spawnSync(executable.path, command.slice(1), { cwd: options['--snapshot'], stdio: 'inherit' });
      if (result.error || result.status !== 0) throw new Error(`Build command failed: ${result.error?.message || result.status}`);
      if (JSON.stringify(measureExecutable(executable.path).measurement) !== JSON.stringify(executable.measurement)) throw new Error('Build executable changed during build');
      metadata.toolchain = { launcher: executable.measurement, platform: process.platform, arch: process.arch, osRelease: os.release(), evidenceNode: process.version };
      for (const [name, target] of Object.entries(options.dependencies)) {
        if (measureQualificationTree(target, { allowInternalSymlinks: true }).sha256 !== dependencies[name].sha256) throw new Error(`Dependency changed during build: ${name}`);
      }
    }
    const manifest = completeManifest(before, options['--snapshot'], options.artifacts, metadata, dependencies);
    console.log(`Manifest SHA-256 ${writeManifest(options['--manifest'], manifest)}`);
  } else if (action === 'verify') {
    requireOptions(options, ['--repo', '--snapshot', '--manifest']);
    if (command.length || options['--capture'] || options['--revision']) throw new Error('Unexpected verify arguments');
    const manifest = JSON.parse(fs.readFileSync(options['--manifest'], 'utf8'));
    verifyManifest(manifest, options['--snapshot'], options.artifacts, options.dependencies);
    if (manifest.build.toolchain) {
      const toolchain = manifest.build.toolchain;
      if (toolchain.platform !== process.platform || toolchain.arch !== process.arch
        || toolchain.osRelease !== os.release() || toolchain.evidenceNode !== process.version
        || JSON.stringify(measureExecutable(manifest.build.command[0], options['--snapshot']).measurement) !== JSON.stringify(toolchain.launcher)) {
        throw new Error('Build launcher or platform differs');
      }
    }
    // Recreate the committed archive independently: an internally consistent capture file alone
    // cannot establish that its source actually corresponds to its declared Git commit.
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-verify-'));
    try {
      const committed = captureCommittedSource(options['--repo'], path.join(temp, 'source'), manifest.build.commit);
      if (committed.source.sha256 !== manifest.source.sha256) throw new Error('Source does not match declared commit archive');
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
    console.log('Measured source and artifact trees match the manifest and committed archive');
  } else {
    throw new Error('Use capture, build, complete or verify');
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(`[qualification-evidence] ${error.message}`); process.exitCode = 1; }
}
module.exports = { main, parseArgs };
