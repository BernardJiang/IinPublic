const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const script = path.join(__dirname, '..', 'check-android-outdated-calls.sh');

function check(files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-outdated-calls-'));
  try {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text);
    const app = path.join(folder, 'app.apk');
    assert.equal(spawnSync('zip', ['-q', app, ...Object.keys(files)], { cwd: folder }).status, 0);
    const run = spawnSync('bash', [script, app], { encoding: 'utf8' });
    return { status: run.status, said: run.stdout + run.stderr };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

test('an app without the outdated screen-edge calls passes', () => {
  assert.equal(check({ 'classes.dex': 'dex\0setContentView\0setDecorFitsSystemWindows\0' }).status, 0);
});

test('a call in any code file of the app is found and named', () => {
  const { status, said } = check({ 'classes.dex': 'dex\0setContentView\0', 'classes2.dex': 'dex\0setStatusBarColor\0' });
  assert.equal(status, 1);
  assert.match(said, /setStatusBarColor/);
});

test('a file without app code is no pass', () => {
  assert.equal(check({ 'readme.txt': 'setContentView' }).status, 2);
});
