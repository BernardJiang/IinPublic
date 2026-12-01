'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const cli = path.resolve(__dirname, '../qualification-evidence.js');
function git(repo, ...args) { execFileSync('git', args, { cwd: repo, stdio: 'pipe' }); }
function run(...args) { return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' }); }

test('captures, completes and verifies a local evidence record and detects stale artifacts', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo'); const snapshot = path.join(root, 'source');
  const capture = path.join(root, 'capture.json'); const manifest = path.join(root, 'manifest.json');
  const output = path.join(root, 'web');
  fs.mkdirSync(repo); fs.mkdirSync(output); git(repo, 'init');
  fs.writeFileSync(path.join(repo, 'source'), 'source');
  git(repo, 'add', 'source'); git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'test');
  fs.writeFileSync(path.join(output, 'bundle'), 'bundle');
  assert.equal(run('capture', '--repo', repo, '--snapshot', snapshot, '--capture', capture).status, 0);
  const artifacts = ['--artifact', `web=${output}`];
  assert.equal(run('complete', '--capture', capture, '--snapshot', snapshot, '--manifest', manifest, ...artifacts, '--', 'npm', 'run', 'build').status, 0);
  assert.equal(run('verify', '--repo', repo, '--manifest', manifest, '--snapshot', snapshot, ...artifacts).status, 0);
  fs.writeFileSync(path.join(output, 'bundle'), 'stale');
  assert.notEqual(run('verify', '--repo', repo, '--manifest', manifest, '--snapshot', snapshot, ...artifacts).status, 0);
  assert.notEqual(run('verify', '--repo', repo, '--manifest', manifest, '--snapshot', snapshot, ...artifacts, ...artifacts).status, 0);
  fs.writeFileSync(path.join(output, 'bundle'), 'bundle');
  fs.writeFileSync(path.join(repo, 'source'), 'different commit');
  git(repo, 'add', 'source'); git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'second');
  const forged = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  forged.build.commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const forgedPath = path.join(root, 'forged.json'); fs.writeFileSync(forgedPath, JSON.stringify(forged));
  assert.match(run('verify', '--repo', repo, '--manifest', forgedPath, '--snapshot', snapshot, ...artifacts).stderr, /does not match declared commit/);
});
