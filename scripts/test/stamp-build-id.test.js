'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

test('qualification stamps both outputs with the captured commit and source time', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qualification-stamp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'web'), { recursive: true });
  fs.mkdirSync(path.join(root, 'server', 'server'), { recursive: true });
  const commit = 'ab'.repeat(20);
  const result = spawnSync(process.execPath, [path.resolve(__dirname, '../stamp-build-id.js')], {
    encoding: 'utf8', env: { ...process.env, IINPUBLIC_BUILD_OUTPUT: root, IINPUBLIC_QUALIFICATION_COMMIT: commit, SOURCE_DATE_EPOCH: '1700000000' },
  });
  assert.equal(result.status, 0, result.stderr);
  const web = JSON.parse(fs.readFileSync(path.join(root, 'web', 'build-id.json'), 'utf8'));
  const server = JSON.parse(fs.readFileSync(path.join(root, 'server', 'server', 'build-id.json'), 'utf8'));
  assert.deepEqual(web, server);
  assert.equal(web.buildId, commit.slice(0, 12));
  assert.equal(web.builtAt, new Date(1700000000 * 1000).toISOString());
});
