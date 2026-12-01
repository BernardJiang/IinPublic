'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { TextDecoder } = require('util');
const { measureQualificationTree } = require('./qualification-tree');

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { ...options, maxBuffer: 256 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`${program} failed: ${result.error?.message || String(result.stderr || '').trim()}`);
  return result.stdout;
}

/** Materialize a commit archive into a new directory. No working-tree or untracked files are used. */
function captureCommittedSource(repo, destination, revision = 'HEAD') {
  const cwd = path.resolve(repo);
  const commit = String(run('git', ['rev-parse', '--verify', `${revision}^{commit}`], { cwd, encoding: 'utf8' })).trim();
  if (!/^[a-f0-9]{40,64}$/.test(commit)) throw new Error('Invalid commit identity');
  const commitTime = Number(String(run('git', ['show', '-s', '--format=%ct', commit], { cwd, encoding: 'utf8' })).trim());
  if (!Number.isSafeInteger(commitTime) || commitTime < 0) throw new Error('Invalid commit time');
  // Refuse types that could cause extraction to escape the tree or omit submodule contents.
  const tree = run('git', ['ls-tree', '-r', '-z', '--full-tree', commit], { cwd });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const raw of tree.toString('binary').split('\0').filter(Boolean)) {
    const entry = decoder.decode(Buffer.from(raw, 'binary'));
    const tab = entry.indexOf('\t');
    const metadata = entry.slice(0, tab).split(' ');
    const filename = entry.slice(tab + 1);
    if (tab < 0 || !['100644', '100755'].includes(metadata[0]) || metadata[1] !== 'blob'
      || !filename || filename.startsWith('/') || filename.split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error(`Unsupported committed source entry: ${filename}`);
    }
  }
  const archive = run('git', ['archive', '--format=tar', commit], { cwd });
  const target = path.resolve(destination);
  fs.mkdirSync(target); // Refuse to reuse or overwrite any existing directory.
  run('tar', ['-xf', '-', '-C', target], { input: archive });
  return { version: 1, commit, commitTime, source: measureQualificationTree(target) };
}

module.exports = { captureCommittedSource };
