'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { captureCommittedSource } = require('../lib/qualification-source');
const { measureQualificationTree } = require('../lib/qualification-tree');
const { completeManifest } = require('../lib/qualification-manifest');

function git(repo, ...args) { return execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString().trim(); }

test('captures the committed source, excluding dirty and untracked files without replacing a snapshot', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-source-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo'); const snapshot = path.join(root, 'snapshot');
  fs.mkdirSync(repo); git(repo, 'init');
  fs.writeFileSync(path.join(repo, 'tracked'), 'committed');
  git(repo, 'add', 'tracked');
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'test');
  const commit = git(repo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'tracked'), 'dirty');
  fs.writeFileSync(path.join(repo, 'untracked'), 'untracked');
  const captured = captureCommittedSource(repo, snapshot);
  assert.equal(captured.commit, commit);
  assert.equal(fs.readFileSync(path.join(snapshot, 'tracked'), 'utf8'), 'committed');
  assert.equal(fs.existsSync(path.join(snapshot, 'untracked')), false);
  assert.deepEqual(captured.source, measureQualificationTree(snapshot));
  assert.throws(() => completeManifest(captured, snapshot, { source: snapshot }, {
    commit: 'a'.repeat(40), command: ['build'],
  }), /Commit differs/);
  assert.throws(() => captureCommittedSource(repo, snapshot), /EEXIST/);
  fs.symlinkSync('tracked', path.join(repo, 'link'));
  git(repo, 'add', 'link');
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'link');
  const rejected = path.join(root, 'rejected');
  assert.throws(() => captureCommittedSource(repo, rejected), /Unsupported committed source entry/);
  assert.equal(fs.existsSync(rejected), false);
});
