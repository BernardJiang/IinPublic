'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { measureQualificationTree } = require('../lib/qualification-tree');

test('measures paths, file contents, modes and empty directories deterministically', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-tree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'empty'));
  fs.writeFileSync(path.join(root, 'artifact'), 'one');
  fs.chmodSync(path.join(root, 'artifact'), 0o644);
  const before = measureQualificationTree(root);
  assert.deepEqual(measureQualificationTree(root), before);
  fs.writeFileSync(path.join(root, 'artifact'), 'two');
  assert.notEqual(measureQualificationTree(root).sha256, before.sha256);
  fs.writeFileSync(path.join(root, 'artifact'), 'one');
  fs.chmodSync(path.join(root, 'artifact'), 0o755);
  assert.notEqual(measureQualificationTree(root).sha256, before.sha256);
  fs.chmodSync(path.join(root, 'artifact'), 0o644);
  fs.renameSync(path.join(root, 'empty'), path.join(root, 'renamed'));
  assert.notEqual(measureQualificationTree(root).sha256, before.sha256);
});

test('rejects missing trees, non-directory roots and symbolic links', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-tree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'file'), 'data');
  assert.throws(() => measureQualificationTree(path.join(root, 'missing')));
  assert.throws(() => measureQualificationTree(path.join(root, 'file')), /root must be a directory/);
  fs.symlinkSync('file', path.join(root, 'link'));
  assert.throws(() => measureQualificationTree(root), /Symbolic link/);
  const internal = measureQualificationTree(root, { allowInternalSymlinks: true });
  assert.equal(internal.entries.find((entry) => entry.path === 'link').target, 'file');
  fs.symlinkSync(os.tmpdir(), path.join(root, 'external'));
  assert.throws(() => measureQualificationTree(root, { allowInternalSymlinks: true }), /External symbolic link/);
});
