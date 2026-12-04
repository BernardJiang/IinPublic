const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

test('Gun chain warning patch is bounded, idempotent and rejects an unknown source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-gun-warning-'));
  try {
    const gunDir = path.join(root, 'node_modules', 'gun');
    fs.mkdirSync(gunDir, { recursive: true });
    const gunFile = path.join(gunDir, 'gun.js');
    const original = 'if(!soul){ console.log("chain not yet supported for", tmp, \'...\', msg, cat); return; }';
    fs.writeFileSync(gunFile, original);
    const script = path.resolve(__dirname, '..', 'patch-gun-radix.js');
    const run = () => spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    assert.equal(run().status, 0);
    const patched = fs.readFileSync(gunFile, 'utf8');
    assert.match(patched, /IinPublic bounded unsupported-chain warning/);
    assert.match(patched, /return; }/);
    assert.doesNotMatch(patched, /console\.log\("chain not yet supported for", tmp/);
    const warnings = [];
    const gun = {};
    const execute = new Function('Gun', 'console', 'soul', 'tmp', 'msg', 'cat', patched);
    const secret = { privateData: 'do not log' };
    execute(gun, { warn: (...args) => warnings.push(args) }, null, secret, secret, secret);
    execute(gun, { warn: (...args) => warnings.push(args) }, null, secret, secret, secret);
    assert.deepEqual(warnings, [['Gun ignored an unsupported chain update']]);
    assert.equal(run().status, 0);
    assert.equal(fs.readFileSync(gunFile, 'utf8'), patched);
    fs.writeFileSync(gunFile, 'unexpected Gun source');
    assert.notEqual(run().status, 0);
    assert.equal(fs.readFileSync(gunFile, 'utf8'), 'unexpected Gun source');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
