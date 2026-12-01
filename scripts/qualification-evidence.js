#!/usr/bin/env node
'use strict';

// Local evidence preparation only. A record made here is not a release qualification: the
// operator must build from the captured source and supply the exact artifacts independently.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { captureCommittedSource } = require('./lib/qualification-source');
const { completeManifest, verifyManifest, writeManifest } = require('./lib/qualification-manifest');

function parseArgs(args) {
  const options = { artifacts: {} };
  let command = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--') { command = args.slice(i + 1); break; }
    const key = args[i]; const value = args[++i];
    if (!key.startsWith('--') || !value || value.startsWith('--')) throw new Error(`Invalid option ${key}`);
    if (key === '--artifact') {
      const at = value.indexOf('=');
      const name = value.slice(0, at);
      if (at < 1 || at === value.length - 1 || Object.hasOwn(options.artifacts, name)) throw new Error('Invalid or duplicate artifact');
      Object.defineProperty(options.artifacts, name, { value: value.slice(at + 1), enumerable: true });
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
    if (command.length || Object.keys(options.artifacts).length || options['--manifest']) throw new Error('Unexpected capture arguments');
    const capture = captureCommittedSource(options['--repo'], options['--snapshot'], options['--revision']);
    console.log(`Captured ${capture.commit}; record SHA-256 ${writeManifest(options['--capture'], capture)}`);
  } else if (action === 'complete') {
    requireOptions(options, ['--capture', '--snapshot', '--manifest']);
    if (options['--repo'] || options['--revision']) throw new Error('Unexpected complete arguments');
    const before = JSON.parse(fs.readFileSync(options['--capture'], 'utf8'));
    const manifest = completeManifest(before, options['--snapshot'], options.artifacts, { commit: before.commit, command });
    console.log(`Manifest SHA-256 ${writeManifest(options['--manifest'], manifest)}`);
  } else if (action === 'verify') {
    requireOptions(options, ['--repo', '--snapshot', '--manifest']);
    if (command.length || options['--capture'] || options['--revision']) throw new Error('Unexpected verify arguments');
    const manifest = JSON.parse(fs.readFileSync(options['--manifest'], 'utf8'));
    verifyManifest(manifest, options['--snapshot'], options.artifacts);
    // Recreate the committed archive independently: an internally consistent capture file alone
    // cannot establish that its source actually corresponds to its declared Git commit.
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-verify-'));
    try {
      const committed = captureCommittedSource(options['--repo'], path.join(temp, 'source'), manifest.build.commit);
      if (committed.source.sha256 !== manifest.source.sha256) throw new Error('Source does not match declared commit archive');
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
    console.log('Measured source and artifact trees match the manifest and committed archive');
  } else {
    throw new Error('Use capture, complete or verify');
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(`[qualification-evidence] ${error.message}`); process.exitCode = 1; }
}
module.exports = { main, parseArgs };
