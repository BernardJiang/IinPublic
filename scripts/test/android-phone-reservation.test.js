const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const utility = process.platform === 'darwin' ? 'lockf' : process.platform === 'linux' ? 'flock' : null;
const supported = utility && spawnSync(utility, [], { stdio: 'ignore' }).error?.code !== 'ENOENT';
const moduleUrl = pathToFileURL(path.join(__dirname, '../lib/android-phone-reservation.mjs')).href;

test('Android reservations exclude conflicting processes but permit disjoint and inherited reservations', { skip: !supported }, async () => {
  const { reserveAndroidPhones } = await import(moduleUrl);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'android-reservation-test-'));
  const independent = { ...process.env };
  delete independent.IINPUBLIC_ANDROID_RESERVED_SERIALS;
  delete independent.IINPUBLIC_ANDROID_RESERVATION_PID;
  const reserveInChild = (serials, env = independent) => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { reserveAndroidPhones } from ${JSON.stringify(moduleUrl)};
    reserveAndroidPhones(${JSON.stringify(serials)}, { directory: ${JSON.stringify(directory)} });
  `], { env, encoding: 'utf8', timeout: 10_000 });
  const release = reserveAndroidPhones(['a', 'b'], { directory });
  try {
    assert.equal(reserveInChild(['c']).status, 0);
    const conflicting = reserveInChild(['0', 'a']);
    assert.notEqual(conflicting.status, 0);
    assert.match(conflicting.stderr, /phone a is reserved/);
    assert.equal(reserveInChild(['0']).status, 0);
    // The full sweep retains ownership when its per-phone core process inherits the reservation.
    assert.equal(reserveInChild(['b'], process.env).status, 0);
  } finally {
    release();
  }
  try {
    assert.equal(reserveInChild(['a', 'b']).status, 0);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
