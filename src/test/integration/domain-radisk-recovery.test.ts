/** The embedded core's HTTP route over real Gun/Radisk in separate Node processes. */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Gun's storage plugins do not initialize normally inside Jest's module sandbox. Run the real
// host in separate processes, so the second phase has neither the first runtime nor its cache.
const SCRIPT = `
console.log = () => {};
const makeGun = require('gun');
const express = require('express');
const request = require('supertest');
const path = require('path');
const { gunGraphStore } = require('./src/core/graph-store.ts');
const { DOMAIN_COMMANDS_PATH, DOMAIN_INTENTS_PATH } = require('./src/core/domain-command-kernel.ts');
const { registerCoreRoutes } = require('./src/server/routes/core-routes.ts');
const [directory, phase] = process.argv.slice(1);
const gun = makeGun({ file: path.join(directory, 'radata'), peers: [], multicast: false, axe: false, localStorage: false, until: 50, stats: false });
if (phase === 'interrupt') {
  let firstWritten;
  const firstDone = new Promise((resolve) => { firstWritten = resolve; });
  const get = gun.get.bind(gun);
  gun.get = (soul) => {
    const chain = get(soul);
    if (soul === DOMAIN_INTENTS_PATH + '/' + encodeURIComponent('partial-test:1')) {
      return { put: (_value, cb) => { void firstDone.then(() => cb({ err: 'injected write failure' })); return chain; } };
    }
    if (soul === DOMAIN_INTENTS_PATH) {
      return new Proxy(chain, { get(target, key) {
        if (key !== 'put') return Reflect.get(target, key);
        return (value, cb) => target.put(value, (ack) => {
          if (!ack?.err && value[encodeURIComponent('partial-test:0')]) firstWritten();
          cb(ack);
        });
      } });
    }
    return chain;
  };
}
if (phase === 'orphan') {
  const get = gun.get.bind(gun);
  gun.get = (soul) => {
    const chain = get(soul);
    if (soul === DOMAIN_COMMANDS_PATH + '/' + encodeURIComponent('partial-test')) {
      return new Proxy(chain, { get(target, key) {
        if (key !== 'put') return Reflect.get(target, key);
        return (_value, cb) => { cb({ err: 'injected command failure' }); return chain; };
      } });
    }
    return chain;
  };
}
const store = gunGraphStore(gun, { missWaitMs: 0 });
const token = 'a'.repeat(64);
const app = express();
app.use(express.json());
registerCoreRoutes(app, gun, token, directory);
const core = async (value) => {
  const response = await request(app).post('/api/core').set('authorization', 'Bearer ' + token).send({ request: value });
  if (!response.body.ok) throw new Error(response.body.error);
  return response.body.value;
};
const command = {
  version: 1, commandId: 'partial-test', aggregateId: 'test', kind: 'stage-effects',
  intents: [
    { kind: 'mailbox.deliver', recipientId: 'test-peer', envelope: { ciphertext: 'test-ciphertext' } },
    { kind: 'nearby.apply', action: 'refresh' },
  ],
};
(async () => {
  if (phase === 'interrupt' || phase === 'orphan') {
    let error = '';
    try { await core({ name: 'domain.execute', command }); } catch (e) { error = e.message; }
    process.stdout.write(JSON.stringify({ error, written: await store.childKeys(DOMAIN_INTENTS_PATH) }));
  } else {
    const before = await core({ name: 'domain.pending', consumerId: 'reader' });
    const result = await core({ name: 'domain.execute', command: phase === 'restart-shorter' ? { ...command, intents: [command.intents[0]] } : command });
    const after = await core({ name: 'domain.pending', consumerId: 'reader' });
    process.stdout.write(JSON.stringify({ before: before.length, replayed: result.replayed, kinds: after.map((i) => i.kind).sort() }));
  }
  process.exit(0);
})().catch((error) => { process.stderr.write(String(error.stack || error)); process.exit(1); });
`;

const LOOPBACK = path.resolve(__dirname, '../support/test-servers-on-loopback.js');

describe('domain journal with Radisk', () => {
  it('hides a partially written command after restart and repairs it on retry', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-radisk-recovery-'));
    const run = (phase: string) => JSON.parse(execFileSync(process.execPath, ['--require', 'tsx/cjs', '--require', LOOPBACK, '-e', SCRIPT, directory, phase], {
      cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', timeout: 30_000,
    }));
    try {
      expect(run('interrupt')).toEqual({ error: 'injected write failure', written: ['partial-test%3A0'] });
      expect(run('restart')).toEqual({ before: 0, replayed: false, kinds: ['mailbox.deliver', 'nearby.apply'] });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }, 65_000);

  it('does not recover an old extra intent after a shorter command commits', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-radisk-orphan-'));
    const run = (phase: string) => JSON.parse(execFileSync(process.execPath, ['--require', 'tsx/cjs', '--require', LOOPBACK, '-e', SCRIPT, directory, phase], {
      cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', timeout: 30_000,
    }));
    try {
      expect(run('orphan')).toEqual({ error: 'injected command failure', written: ['partial-test%3A0', 'partial-test%3A1'] });
      expect(run('restart-shorter')).toEqual({ before: 0, replayed: false, kinds: ['mailbox.deliver'] });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }, 65_000);
});
