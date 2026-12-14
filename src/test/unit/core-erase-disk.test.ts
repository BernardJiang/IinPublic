/** @jest-environment node */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Separate processes exercise actual Gun/Radisk and rule out an empty in-memory
// projection or a fresh-device shortcut hiding a failed erase.
const probe = `
const path = require('path');
const assert = require('node:assert/strict');
const createGun = require('gun');
const { registerCoreRoutes } = require('./src/server/routes/core-routes.ts');
const [dir, phase] = process.argv.slice(1);
const gun = createGun({ file: path.join(dir, 'radata'), peers: [], multicast: false,
  axe: false, stats: false, localStorage: false, WebSocket: function () {} });
const host = registerCoreRoutes(require('express')(), gun, 'a'.repeat(64), dir,
  { peerHostApiBase: 'http://127.0.0.1:1' });
const read = (key = 'marker') => host.request({ name: 'private.get', key });
const write = (value, key = 'marker') => host.request({ name: 'private.put', key, value });
(async () => {
  if (phase === 'write') {
    await write('previous');
    assert.equal(await read(), 'previous');
  } else if (phase === 'erase') {
    assert.equal(await read(), 'previous');
    await host.wipe();
    assert.equal(await read(), null);
    await write('next', 'replacement');
  } else {
    assert.equal(await read('replacement'), 'next');
    assert.equal(await read(), null);
    assert.deepEqual(await host.request({ name: 'private.keys' }), ['replacement']);
  }
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
`;

it('erases a private record and accepts a replacement on the same Gun across Node restarts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iin-core-erase-'));
  try {
    for (const phase of ['write', 'erase', 'verify']) {
      execFileSync(process.execPath, ['--import', 'tsx', '-e', probe, dir, phase], {
        cwd: path.resolve(__dirname, '../../..'), timeout: 25_000, stdio: 'pipe',
      });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);
