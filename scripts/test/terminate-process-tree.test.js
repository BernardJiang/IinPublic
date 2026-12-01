'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

test('terminates a child and grandchild without touching an unrelated process', { skip: process.platform === 'win32', timeout: 10_000 }, async (t) => {
  const parent = spawn('bash', ['-c', "bash -c 'sleep 120 & echo $!; wait' & echo $!; wait"], { stdio: ['ignore', 'pipe', 'inherit'] });
  const control = spawn('sleep', ['120']);
  t.after(() => { if (parent.exitCode === null && parent.signalCode === null) parent.kill('SIGTERM'); control.kill('SIGTERM'); });
  const ids = await new Promise((resolve, reject) => {
    let text = '';
    parent.stdout.on('data', (chunk) => {
      text += chunk;
      const lines = text.trim().split(/\s+/).filter(Boolean);
      if (lines.length >= 2) resolve(lines.map(Number));
    });
    parent.once('error', reject);
  });
  const script = path.resolve(__dirname, '../lib/terminate-process-tree.sh');
  const result = spawnSync('bash', ['-c', 'source "$1"; terminate_process_tree "$2"', 'cleanup-test', script, String(parent.pid)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; } };
  const deadline = Date.now() + 3_000;
  while (ids.some(alive) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(ids.filter(alive), []);
  assert.equal(alive(control.pid), true);
});
