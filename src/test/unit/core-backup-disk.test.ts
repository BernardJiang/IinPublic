/** @jest-environment node */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Real Gun, Radisk and HTTP in separate processes, as an uninstall and a new install are: what one
// device had is on the other after its next start, and the first one has stopped until told otherwise.
const probe = `
const path = require('path');
const fs = require('fs');
const assert = require('node:assert/strict');
const { applyRestore, movedAt, restoredAt } = require('./src/node-app/device-backup.ts');
const [dir, phase, file] = process.argv.slice(1);
applyRestore(dir);
const createGun = require('gun');
const { registerCoreRoutes } = require('./src/server/routes/core-routes.ts');
const gun = createGun({ file: path.join(dir, 'radata'), peers: [], multicast: false,
  axe: false, stats: false, localStorage: false, WebSocket: function () {} });
const express = require('express');
const app = express();
app.use(express.json());
const token = 'a'.repeat(64);
const host = registerCoreRoutes(app, gun, token, dir, { peerHostApiBase: 'http://127.0.0.1:1' });
const read = (key) => host.request({ name: 'private.get', key });
const write = (key, value) => host.request({ name: 'private.put', key, value });
const server = app.listen(0, '127.0.0.1');
const identity = { pub: 'p', priv: 's', epub: 'e', epriv: 't' };
const call = (route, init = {}, auth = token) => fetch('http://127.0.0.1:' + server.address().port + '/api/device-backup' + route,
  { method: 'POST', ...init, headers: { ...init.headers, authorization: 'Bearer ' + auth } });
const backup = (body) => call('', { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const restore = (password) => call('/restore', { body: fs.readFileSync(file),
  headers: { 'content-type': 'application/octet-stream', 'x-backup-password': Buffer.from(password).toString('base64') } });
(async () => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  if (phase === 'backup') {
    await write('friends', 'Ada');
    assert.equal((await call('', {}, 'b'.repeat(64))).status, 404);
    assert.equal((await backup({ password: '' , identity })).status, 400);
    assert.equal(await read('friends'), 'Ada');
    await write('last', 'a moment before');
    const answer = await backup({ password: 'pass 密码', identity });
    fs.writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
    await assert.rejects(read('friends'), /has stopped/);
  } else if (phase === 'again') {
    // Nobody said the data moves on: the app's next start goes on as before.
    assert.equal(await read('last'), 'a moment before');
    await backup({ password: 'pass 密码', identity }).then((answer) => answer.arrayBuffer());
    assert.equal((await call('/saved')).status, 200);
  } else if (phase === 'stopped') {
    assert.ok(movedAt(dir));
    await assert.rejects(read('friends'), /has stopped/);
    await call('/resume');
    assert.equal(movedAt(dir), undefined);
  } else if (phase === 'restore') {
    await write('friends', 'nobody yet');
    await write('mine', 'the new install');
    assert.deepEqual(await (await restore('wrong')).json().then(({ ok, code }) => ({ ok, code })), { ok: false, code: 'password' });
    const answer = await (await restore('pass 密码')).json();
    assert.deepEqual({ ok: answer.ok, identity: answer.identity }, { ok: true, identity });
    assert.equal(await read('friends'), 'nobody yet');
    assert.equal((await call('/commit')).status, 200);
  } else {
    assert.ok(restoredAt(dir));
    assert.equal(await read('friends'), 'Ada');
    assert.equal(await read('last'), 'a moment before');
    assert.equal(await read('mine'), null);
    await write('after', 'goes on');
    assert.equal(await read('after'), 'goes on');
  }
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
`;

it('carries a device to a new install through a backup file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iin-core-backup-'));
  const [from, to, file] = ['old', 'new', 'my.backup'].map((name) => path.join(root, name)) as [string, string, string];
  const run = (dir: string, phase: string) => {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync(process.execPath, ['--import', 'tsx', '-e', probe, dir, phase, file], {
      cwd: path.resolve(__dirname, '../../..'), timeout: 40_000, stdio: 'pipe',
    });
  };
  try {
    run(from, 'backup');
    run(from, 'again');
    run(from, 'stopped');
    run(from, 'again');
    run(to, 'restore');
    run(to, 'verify');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 150_000);
