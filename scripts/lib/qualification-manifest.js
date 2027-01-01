'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { measureQualificationArtifact, measureQualificationTree } = require('./qualification-tree');

function validMeasurement(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.entries) || !value.entries.length
    || !/^[a-f0-9]{64}$/.test(value.sha256)) return false;
  const actual = crypto.createHash('sha256').update(JSON.stringify({ version: 1, entries: value.entries })).digest('hex');
  return actual === value.sha256;
}

function validBuild(metadata) {
  return metadata && typeof metadata.commit === 'string' && /^[a-f0-9]{40,64}$/.test(metadata.commit)
    && Array.isArray(metadata.command) && metadata.command.length > 0
    && metadata.command.every((v) => typeof v === 'string' && v.length > 0)
    && (metadata.sourceDateEpoch === undefined || (Number.isSafeInteger(metadata.sourceDateEpoch) && metadata.sourceDateEpoch >= 0))
    && (metadata.execution === undefined || metadata.execution === 'declared' || metadata.execution === 'executed');
}

// Call before and after building from an independently isolated source tree. This records what
// was measured; it cannot prove which tools read it or freeze inputs during a build.
function captureInputs(sourceRoot) {
  return { version: 1, source: measureQualificationTree(sourceRoot) };
}

function validateBuildInputs(before, metadata) {
  if (!before || before.version !== 1 || !validMeasurement(before.source)) throw new Error('Invalid input capture');
  if (!validBuild(metadata)) {
    throw new Error('A full commit and build command are required');
  }
  if (before.commit && before.commit !== metadata.commit) throw new Error('Commit differs from source capture');
}

function completeManifest(before, sourceRoot, artifacts, metadata, inputs = {}) {
  validateBuildInputs(before, metadata);
  if (Object.values(inputs).some((measurement) => !validMeasurement(measurement))) throw new Error('Invalid input measurement');
  const source = measureQualificationTree(sourceRoot);
  if (source.sha256 !== before.source.sha256) throw new Error('Source changed during build');
  const names = Object.keys(artifacts).sort();
  if (!names.length || names.some((name) => !name || typeof artifacts[name] !== 'string')) throw new Error('Artifacts are required');
  const outputs = Object.fromEntries(names.map((name) => [name, measureQualificationArtifact(artifacts[name])]));
  if (measureQualificationTree(sourceRoot).sha256 !== source.sha256) throw new Error('Source changed during measurement');
  return { version: 1, source, inputs, outputs, build: {
    commit: metadata.commit, command: [...metadata.command], execution: metadata.execution || 'declared',
    ...(metadata.sourceDateEpoch !== undefined ? { sourceDateEpoch: metadata.sourceDateEpoch } : {}),
    ...(metadata.toolchain ? { toolchain: metadata.toolchain } : {}),
  } };
}

function verifyManifest(manifest, sourceRoot, artifacts, dependencies = {}) {
  if (!manifest || manifest.version !== 1 || !validMeasurement(manifest.source) || !validBuild(manifest.build) || !manifest.outputs
    || typeof manifest.outputs !== 'object' || Array.isArray(manifest.outputs)) throw new Error('Invalid manifest');
  const expectedNames = Object.keys(manifest.outputs).sort();
  if (!expectedNames.length || JSON.stringify(expectedNames) !== JSON.stringify(Object.keys(artifacts).sort())) throw new Error('Artifact set differs');
  const inputs = manifest.inputs || {};
  if (typeof inputs !== 'object' || Array.isArray(inputs)
    || JSON.stringify(Object.keys(inputs).sort()) !== JSON.stringify(Object.keys(dependencies).sort())) throw new Error('Dependency set differs');
  if (measureQualificationTree(sourceRoot).sha256 !== manifest.source.sha256) throw new Error('Source differs');
  for (const name of Object.keys(inputs)) {
    if (!validMeasurement(inputs[name]) || measureQualificationTree(dependencies[name], { allowInternalSymlinks: true }).sha256 !== inputs[name].sha256) {
      throw new Error(`Dependency differs: ${name}`);
    }
  }
  for (const name of expectedNames) {
    if (!validMeasurement(manifest.outputs[name]) || measureQualificationArtifact(artifacts[name]).sha256 !== manifest.outputs[name].sha256) {
      throw new Error(`Artifact differs: ${name}`);
    }
  }
  return true;
}

// Publish a complete file without replacing evidence from a failed or repeated run.
function writeManifest(filename, manifest) {
  const body = `${JSON.stringify(manifest, null, 2)}\n`;
  const target = path.resolve(filename);
  const temporary = `${target}.${crypto.randomBytes(12).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, body, { flag: 'wx', mode: 0o600 });
  try { fs.linkSync(temporary, target); } finally { fs.unlinkSync(temporary); }
  return crypto.createHash('sha256').update(body).digest('hex');
}

module.exports = { captureInputs, validMeasurement, validateBuildInputs, completeManifest, verifyManifest, writeManifest };
