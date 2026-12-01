/** A real Node process and Radisk store, as used by the embedded-node core. */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Gun's storage plugins do not initialize normally inside Jest's module sandbox. Run the real
// adapter in separate processes, so the second phase has neither the first kernel nor its cache.
const SCRIPT = `
console.log = () => {};
const makeGun = require('gun');
const { gunGraphStore } = require('./src/core/graph-store.ts');
const { DomainCommandKernel, DOMAIN_INTENTS_PATH } = require('./src/core/domain-command-kernel.ts');
const [directory, phase] = process.argv.slice(1);
const gun = makeGun({ file: directory, peers: [], multicast: false, axe: false, localStorage: false, until: 50, stats: false });
const store = gunGraphStore(gun, { missWaitMs: 0 });
const command = {
  version: 1, commandId: 'partial-test', aggregateId: 'test', kind: 'stage-effects',
  intents: [
    { kind: 'mailbox.deliver', recipientId: 'test-peer', envelope: { ciphertext: 'test-ciphertext' } },
    { kind: 'nearby.apply', action: 'refresh' },
  ],
};
(async () => {
  if (phase === 'interrupt') {
    let firstWritten;
    const firstDone = new Promise((resolve) => { firstWritten = resolve; });
    const failing = { ...store, put: async (key, value) => {
      if (key === DOMAIN_INTENTS_PATH + '/' + encodeURIComponent('partial-test:1')) {
        await firstDone;
        throw new Error('injected write failure');
      }
      await store.put(key, value);
      if (key === DOMAIN_INTENTS_PATH + '/' + encodeURIComponent('partial-test:0')) firstWritten();
    } };
    let error = '';
    try { await new DomainCommandKernel(failing).execute(command); } catch (e) { error = e.message; }
    process.stdout.write(JSON.stringify({ error, written: await store.childKeys(DOMAIN_INTENTS_PATH) }));
  } else {
    const kernel = new DomainCommandKernel(store);
    const before = await kernel.pending({ consumerId: 'reader' });
    const result = await kernel.execute(command);
    const after = await kernel.pending({ consumerId: 'reader' });
    process.stdout.write(JSON.stringify({ before: before.length, replayed: result.replayed, kinds: after.map((i) => i.kind).sort() }));
  }
  process.exit(0);
})().catch((error) => { process.stderr.write(String(error.stack || error)); process.exit(1); });
`;

describe('domain journal with Radisk', () => {
  it('hides a partially written command after restart and repairs it on retry', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-radisk-recovery-'));
    const run = (phase: string) => JSON.parse(execFileSync(process.execPath, ['--require', 'tsx/cjs', '-e', SCRIPT, directory, phase], {
      cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8', timeout: 30_000,
    }));
    try {
      expect(run('interrupt')).toEqual({ error: 'injected write failure', written: ['partial-test%3A0'] });
      expect(run('restart')).toEqual({ before: 0, replayed: false, kinds: ['mailbox.deliver', 'nearby.apply'] });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }, 65_000);
});
