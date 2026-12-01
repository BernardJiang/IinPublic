'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { archiveTestAllReports } = require('../archive-test-all-reports');

test('preserves prior merged reports without moving historical blobs', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-report-archive-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['blob-merged', 'playwright-report', 'blob-report']) {
    fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, name, 'evidence'), name);
  }
  const archive = path.join(root, 'history', 'run');
  assert.deepEqual(archiveTestAllReports(root, archive), ['blob-merged', 'playwright-report']);
  assert.equal(fs.readFileSync(path.join(archive, 'blob-merged', 'evidence'), 'utf8'), 'blob-merged');
  assert.equal(fs.readFileSync(path.join(archive, 'playwright-report', 'evidence'), 'utf8'), 'playwright-report');
  assert.equal(fs.readFileSync(path.join(root, 'blob-report', 'evidence'), 'utf8'), 'blob-report');
  assert.deepEqual(archiveTestAllReports(root, archive), []);
});

test('does not replace an existing archive', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-report-archive-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const archive = path.join(root, 'history');
  fs.mkdirSync(path.join(root, 'blob-merged'));
  fs.mkdirSync(path.join(archive, 'blob-merged'), { recursive: true });
  assert.throws(() => archiveTestAllReports(root, archive), /already exists/);
  assert.ok(fs.existsSync(path.join(root, 'blob-merged')));
  assert.ok(fs.existsSync(path.join(archive, 'blob-merged')));
});
