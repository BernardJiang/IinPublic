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
  assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).build.execution, 'declared');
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

test('runs a build in the snapshot and refuses a failed or source-mutating build', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo'); const snapshot = path.join(root, 'source');
  const capture = path.join(root, 'capture.json'); const manifest = path.join(root, 'manifest.json');
  const output = path.join(root, 'output'); const deps = path.join(root, 'deps');
  fs.mkdirSync(repo); fs.mkdirSync(output); fs.mkdirSync(deps); git(repo, 'init');
  fs.writeFileSync(path.join(deps, 'module'), 'dependency'); fs.symlinkSync('module', path.join(deps, 'link'));
  fs.writeFileSync(path.join(repo, 'input'), 'original');
  git(repo, 'add', 'input'); git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'test');
  assert.equal(run('capture', '--repo', repo, '--snapshot', snapshot, '--capture', capture).status, 0);
  const args = ['build', '--capture', capture, '--snapshot', snapshot, '--manifest', manifest, '--artifact', `web=${output}`, '--dependency', `modules=${deps}`, '--', process.execPath, '-e'];
  const invalid = path.join(root, 'invalid.json'); fs.writeFileSync(invalid, JSON.stringify({ version: 1, source: { sha256: 'x' }, commit: 'x' }));
  const marker = path.join(root, 'must-not-run');
  const invalidArgs = ['build', '--capture', invalid, '--snapshot', snapshot, '--manifest', manifest, '--artifact', `web=${output}`, '--', process.execPath, '-e'];
  assert.notEqual(run(...invalidArgs, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`).status, 0);
  assert.equal(fs.existsSync(marker), false);
  const insideArgs = ['build', '--capture', capture, '--snapshot', snapshot, '--manifest', manifest, '--artifact', `web=${snapshot}`, '--', process.execPath, '-e'];
  assert.notEqual(run(...insideArgs, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`).status, 0);
  assert.equal(fs.existsSync(marker), false);
  assert.notEqual(run(...args, 'process.exit(3)').status, 0);
  assert.equal(fs.existsSync(manifest), false);
  const buildCode = `require('fs').writeFileSync(${JSON.stringify(path.join(output, 'bundle'))}, require('fs').readFileSync('input'))`;
  assert.equal(run(...args, buildCode).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).build.execution, 'executed');
  assert.match(JSON.parse(fs.readFileSync(manifest, 'utf8')).build.toolchain.launcher.sha256, /^[a-f0-9]{64}$/);
  const verify = ['verify', '--repo', repo, '--manifest', manifest, '--snapshot', snapshot, '--artifact', `web=${output}`, '--dependency', `modules=${deps}`];
  assert.equal(run(...verify).status, 0);
  fs.writeFileSync(path.join(deps, 'module'), 'changed');
  assert.match(run(...verify).stderr, /Dependency differs/);
  fs.writeFileSync(path.join(deps, 'module'), 'dependency');
  if (process.platform !== 'win32') {
    const launcher = path.join(root, 'launcher'); const launcherManifest = path.join(root, 'launcher.json');
    fs.writeFileSync(launcher, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const launchArgs = ['build', '--capture', capture, '--snapshot', snapshot, '--manifest', launcherManifest, '--artifact', `web=${output}`, '--', launcher];
    assert.equal(run(...launchArgs).status, 0);
    fs.writeFileSync(launcher, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    assert.match(run('verify', '--repo', repo, '--manifest', launcherManifest, '--snapshot', snapshot, '--artifact', `web=${output}`).stderr, /launcher or platform differs/);
  }
  const depChangedManifest = path.join(root, 'dep-changed.json');
  const depChangedArgs = ['build', '--capture', capture, '--snapshot', snapshot, '--manifest', depChangedManifest, '--artifact', `web=${output}`, '--dependency', `modules=${deps}`, '--', process.execPath, '-e'];
  assert.match(run(...depChangedArgs, `require('fs').writeFileSync(${JSON.stringify(path.join(deps, 'module'))}, 'mutated')`).stderr, /Dependency changed during build/);
  assert.equal(fs.existsSync(depChangedManifest), false);
  const changedManifest = path.join(root, 'changed.json');
  const changedArgs = ['build', '--capture', capture, '--snapshot', snapshot, '--manifest', changedManifest, '--artifact', `web=${output}`, '--', process.execPath, '-e'];
  assert.notEqual(run(...changedArgs, `require('fs').writeFileSync('input', 'changed')`).status, 0);
  assert.equal(fs.existsSync(changedManifest), false);
});
