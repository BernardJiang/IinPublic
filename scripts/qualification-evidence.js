#!/usr/bin/env node
'use strict';

// Local evidence preparation only. A record made here is not a release qualification: the
// operator must build from the captured source and supply the exact artifacts independently.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { captureCommittedSource } = require('./lib/qualification-source');
const { captureInputs, validMeasurement, validateBuildInputs, completeManifest, verifyManifest, writeManifest } = require('./lib/qualification-manifest');
const { measureQualificationTree } = require('./lib/qualification-tree');
const { measureExecutable } = require('./lib/qualification-toolchain');

function parseArgs(args) {
  const options = { artifacts: {}, dependencies: {}, reports: {} };
  let command = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--') { command = args.slice(i + 1); break; }
    const key = args[i]; const value = args[++i];
    if (!key.startsWith('--') || !value || value.startsWith('--')) throw new Error(`Invalid option ${key}`);
    if (key === '--artifact' || key === '--dependency' || key === '--report') {
      const at = value.indexOf('=');
      const name = value.slice(0, at);
      const group = key === '--artifact' ? options.artifacts : key === '--dependency' ? options.dependencies : options.reports;
      if (at < 1 || at === value.length - 1 || Object.hasOwn(group, name)) throw new Error('Invalid or duplicate named path');
      Object.defineProperty(group, name, { value: value.slice(at + 1), enumerable: true });
    } else {
      if (!['--repo', '--revision', '--snapshot', '--capture', '--manifest', '--record', '--playwright-json', '--use-artifact'].includes(key) || Object.hasOwn(options, key)) throw new Error(`Unknown or duplicate option ${key}`);
      options[key] = value;
    }
  }
  return { options, command };
}

function requireOptions(options, names) {
  for (const name of names) if (!options[name]) throw new Error(`${name} is required`);
}

function verifyEvidence(options, manifest) {
  verifyManifest(manifest, options['--snapshot'], options.artifacts, options.dependencies);
  if (manifest.build.toolchain) {
    const toolchain = manifest.build.toolchain;
    if (toolchain.platform !== process.platform || toolchain.arch !== process.arch
      || toolchain.osRelease !== os.release() || toolchain.evidenceNode !== process.version
      || JSON.stringify(measureExecutable(manifest.build.command[0], options['--snapshot']).measurement) !== JSON.stringify(toolchain.launcher)) {
      throw new Error('Build launcher or platform differs');
    }
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-verify-'));
  try {
    const committed = captureCommittedSource(options['--repo'], path.join(temp, 'source'), manifest.build.commit);
    if (committed.source.sha256 !== manifest.source.sha256) throw new Error('Source does not match declared commit archive');
    if (manifest.build.sourceDateEpoch !== undefined && committed.commitTime !== manifest.build.sourceDateEpoch) throw new Error('Source date does not match declared commit');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

function overlaps(a, b) {
  const relative = path.relative(path.resolve(a), path.resolve(b));
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function playwrightSummary(filename, reports) {
  const match = Object.entries(reports).find(([, root]) => overlaps(root, filename) && path.resolve(root) !== path.resolve(filename));
  if (!match) throw new Error('Playwright JSON must be inside a declared report directory');
  const [report, root] = match;
  const doc = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const stats = doc.stats;
  const keys = ['expected', 'skipped', 'unexpected', 'flaky'];
  if (!stats || keys.some((key) => !Number.isSafeInteger(stats[key]) || stats[key] < 0) || !Array.isArray(doc.errors)) throw new Error('Invalid Playwright JSON summary');
  return { format: 'playwright-json', report, path: path.relative(root, filename).split(path.sep).join('/'),
    ...Object.fromEntries(keys.map((key) => [key, stats[key]])), errors: doc.errors.length };
}

function main(args) {
  const action = args.shift();
  const { options, command } = parseArgs(args);
  if (options['--use-artifact'] && action !== 'test') throw new Error('--use-artifact requires the test action');
  if (action === 'capture') {
    requireOptions(options, ['--repo', '--snapshot', '--capture']);
    if (command.length || Object.keys(options.artifacts).length || Object.keys(options.dependencies).length || Object.keys(options.reports).length || options['--manifest'] || options['--record'] || options['--playwright-json']) throw new Error('Unexpected capture arguments');
    const capture = captureCommittedSource(options['--repo'], options['--snapshot'], options['--revision']);
    console.log(`Captured ${capture.commit}; record SHA-256 ${writeManifest(options['--capture'], capture)}`);
  } else if (action === 'complete' || action === 'build') {
    requireOptions(options, ['--capture', '--snapshot', '--manifest']);
    if (options['--repo'] || options['--revision'] || options['--record'] || options['--playwright-json'] || Object.keys(options.reports).length) throw new Error('Unexpected build arguments');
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
      if (!Number.isSafeInteger(before.commitTime) || before.commitTime < 0) throw new Error('Committed source time is required for an executed build');
      metadata.sourceDateEpoch = before.commitTime;
      const env = { ...process.env, IINPUBLIC_QUALIFICATION_COMMIT: before.commit, SOURCE_DATE_EPOCH: String(before.commitTime) };
      const result = spawnSync(executable.path, command.slice(1), { cwd: options['--snapshot'], stdio: 'inherit', env });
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
    if (command.length || options['--capture'] || options['--revision'] || options['--record'] || options['--playwright-json'] || Object.keys(options.reports).length) throw new Error('Unexpected verify arguments');
    const manifest = JSON.parse(fs.readFileSync(options['--manifest'], 'utf8'));
    verifyEvidence(options, manifest);
    console.log('Measured source and artifacts match the manifest and committed archive');
  } else if (action === 'test') {
    requireOptions(options, ['--repo', '--snapshot', '--manifest', '--record']);
    if (!command.length || options['--capture'] || options['--revision'] || !Object.keys(options.reports).length) throw new Error('A test command and report directories are required');
    if (fs.existsSync(options['--record'])) throw new Error('Test record already exists');
    const protectedRoots = [options['--snapshot'], ...Object.values(options.artifacts), ...Object.values(options.dependencies)];
    const writable = [options['--record'], ...Object.values(options.reports)];
    if (writable.some((target) => protectedRoots.some((root) => overlaps(root, target) || overlaps(target, root)))) throw new Error('Test records and reports must be outside measured trees');
    const reportRoots = Object.values(options.reports);
    if (reportRoots.some((root, index) => reportRoots.slice(index + 1).some((other) => overlaps(root, other) || overlaps(other, root)))
      || reportRoots.some((root) => overlaps(root, options['--record']))) throw new Error('Report directories and test record must not overlap');
    for (const target of Object.values(options.reports)) if (!fs.statSync(target).isDirectory()) throw new Error('Report directory is required');
    if (options['--playwright-json']) {
      const filename = options['--playwright-json'];
      if (!reportRoots.some((root) => overlaps(root, filename) && path.resolve(root) !== path.resolve(filename))) throw new Error('Playwright JSON must be inside a declared report directory');
      if (fs.existsSync(filename)) throw new Error('Playwright JSON report already exists');
    }
    const manifestBytes = fs.readFileSync(options['--manifest']);
    const manifest = JSON.parse(manifestBytes);
    verifyEvidence(options, manifest);
    const manifestSha256 = crypto.createHash('sha256').update(manifestBytes).digest('hex');
    const artifactName = options['--use-artifact'];
    if (artifactName && !Object.hasOwn(manifest.outputs, artifactName)) throw new Error('Selected test artifact is absent from the manifest');
    const artifact = artifactName ? { name: artifactName, sha256: manifest.outputs[artifactName].sha256 } : undefined;
    const env = { ...process.env };
    delete env.IINPUBLIC_QUALIFICATION_ARTIFACT;
    if (artifact) env.IINPUBLIC_QUALIFICATION_ARTIFACT = path.resolve(options.artifacts[artifact.name]);
    const launcher = measureExecutable(command[0], options['--snapshot']);
    const startedAt = new Date().toISOString();
    const result = spawnSync(launcher.path, command.slice(1), { cwd: options['--snapshot'], stdio: 'inherit', env });
    const finishedAt = new Date().toISOString();
    let integrity = 'verified';
    let reports = {};
    let summary;
    try {
      if (crypto.createHash('sha256').update(fs.readFileSync(options['--manifest'])).digest('hex') !== manifestSha256) throw new Error('Manifest changed');
      if (JSON.stringify(measureExecutable(launcher.path).measurement) !== JSON.stringify(launcher.measurement)) throw new Error('Test launcher changed');
      verifyEvidence(options, manifest);
      reports = Object.fromEntries(Object.entries(options.reports).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([name, target]) => [name, measureQualificationTree(target)]));
      if (options['--playwright-json']) summary = playwrightSummary(options['--playwright-json'], options.reports);
    } catch { integrity = 'failed'; }
    const passed = !result.error && result.status === 0 && integrity === 'verified'
      && (!summary || (summary.expected > 0 && summary.unexpected === 0 && summary.errors === 0));
    const record = { version: 1, manifestSha256, command, launcher: launcher.measurement,
      platform: process.platform, arch: process.arch, osRelease: os.release(), evidenceNode: process.version,
      startedAt, finishedAt, exitCode: result.status, signal: result.signal, integrity, result: passed ? 'passed' : 'failed', reports,
      ...(artifact ? { artifact } : {}),
      ...(summary ? { summary } : {}) };
    console.log(`Test evidence SHA-256 ${writeManifest(options['--record'], record)} (${record.result})`);
    if (!passed) process.exitCode = 1;
  } else if (action === 'verify-test') {
    requireOptions(options, ['--repo', '--snapshot', '--manifest', '--record']);
    if (command.length || options['--capture'] || options['--revision'] || options['--playwright-json']) throw new Error('Unexpected verify-test arguments');
    const bytes = fs.readFileSync(options['--manifest']);
    const manifest = JSON.parse(bytes);
    const record = JSON.parse(fs.readFileSync(options['--record'], 'utf8'));
    const names = Object.keys(options.reports).sort();
    if (record.version !== 1 || record.result !== 'passed' || record.integrity !== 'verified' || record.exitCode !== 0 || record.signal !== null
      || record.manifestSha256 !== crypto.createHash('sha256').update(bytes).digest('hex')
      || !Array.isArray(record.command) || !record.command.length || typeof record.command[0] !== 'string'
      || record.platform !== process.platform || record.arch !== process.arch || record.osRelease !== os.release() || record.evidenceNode !== process.version
      || !record.reports || !names.length || JSON.stringify(names) !== JSON.stringify(Object.keys(record.reports).sort())) throw new Error('Invalid or failed test record');
    if (JSON.stringify(measureExecutable(record.command[0], options['--snapshot']).measurement) !== JSON.stringify(record.launcher)) throw new Error('Test launcher differs');
    verifyEvidence(options, manifest);
    if (record.artifact !== undefined && (!record.artifact || typeof record.artifact.name !== 'string'
      || !Object.hasOwn(manifest.outputs, record.artifact.name)
      || record.artifact.sha256 !== manifest.outputs[record.artifact.name].sha256)) throw new Error('Test artifact binding differs');
    for (const name of names) {
      if (!validMeasurement(record.reports[name]) || measureQualificationTree(options.reports[name]).sha256 !== record.reports[name].sha256) throw new Error(`Test report differs: ${name}`);
    }
    if (record.summary) {
      const summary = record.summary;
      if (summary.format !== 'playwright-json' || !Object.hasOwn(options.reports, summary.report) || typeof summary.path !== 'string'
        || path.isAbsolute(summary.path) || summary.path.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Invalid test summary');
      const actual = playwrightSummary(path.join(options.reports[summary.report], summary.path), options.reports);
      if (JSON.stringify(actual) !== JSON.stringify(summary) || actual.expected < 1 || actual.unexpected || actual.errors) throw new Error('Test summary differs or has no expected results');
    }
    console.log('Test record, reports and build evidence match');
  } else {
    throw new Error('Use capture, build, complete, verify, test or verify-test');
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(`[qualification-evidence] ${error.message}`); process.exitCode = 1; }
}
module.exports = { main, parseArgs };
