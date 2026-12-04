const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const helper = path.resolve(__dirname, '..', 'lib', 'phone-path-port-plan.sh');
const run = (program) => execFileSync('bash', ['-c', 'source "$1"; ' + program, 'test', helper], { encoding: 'utf8' }).trim();

test('phone shard offsets and all reserved ports are isolated by base', { skip: process.platform === 'win32' }, () => {
  assert.equal(run('phone_path_shard_offset 1500 1'), '1500');
  assert.equal(run('phone_path_shard_offset 1500 3'), '1540');
  const ports = run('phone_path_list_ports 1500 3').split('\n').map(Number);
  assert.equal(ports.length, 39);
  assert.equal(new Set(ports).size, ports.length);
  assert(ports.includes(19680));
  assert(ports.includes(19739));
  assert(!ports.includes(18180));
});

test('rejects malformed, zero-shard and overflowing plans', { skip: process.platform === 'win32' }, () => {
  for (const args of ['x 3', '0 0', '0 65', '47300 3', '1 -2']) {
    assert.equal(run(`if phone_path_validate_plan ${args}; then echo accepted; else echo rejected; fi`), 'rejected');
  }
  assert.equal(run('if phone_path_validate_plan 1500 3; then echo accepted; fi'), 'accepted');
});

test('test-all preflight rejects an occupied phone-path port before building', { skip: process.platform === 'win32', timeout: 10_000 }, async (t) => {
  try { execFileSync('which', ['lsof'], { stdio: 'ignore' }); } catch { t.skip('lsof unavailable'); return; }
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-port-preflight-'));
  try {
    const port = server.address().port;
    if (port < 18180 || port > 65476) { t.skip('ephemeral port outside phone test range'); return; }
    const base = String(port - 18180);
    const scripts = path.join(root, 'scripts');
    fs.mkdirSync(path.join(scripts, 'lib'), { recursive: true });
    for (const file of ['run-test-all.sh', 'lib/phone-path-port-plan.sh', 'lib/terminate-process-tree.sh']) {
      fs.copyFileSync(path.resolve(__dirname, '..', file), path.join(scripts, file));
    }
    const script = path.join(scripts, 'run-test-all.sh');
    const child = spawn('bash', [script], {
      env: { ...process.env, TEST_ALL_PORT_OFFSET: base, TEST_ALL_PHONE_PATH_PORT_OFFSET: base, PHONE_PATH_SHARDS: '3' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const timer = setTimeout(() => child.kill('SIGTERM'), 5_000);
    const code = await new Promise((resolve) => child.on('close', resolve));
    clearTimeout(timer);
    assert.notEqual(code, 0);
    assert.match(output, /E2E ports already in use/);
    assert.match(output, new RegExp(`\\b${port}\\b`));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
