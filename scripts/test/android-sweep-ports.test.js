const assert = require('node:assert/strict');
const net = require('node:net');
const test = require('node:test');

test('Android native lanes skip either occupied port while preserving free lane order', async () => {
  const { freeAndroidLanePorts } = await import('../lib/android-sweep-ports.mjs');
  const occupied = new Set([8578, 3399]);
  assert.deepEqual(await freeAndroidLanePorts([8578, 8478, 8378, 8278], async (port) => !occupied.has(port)), [8378, 8278]);
});

test('Android port preflight detects an existing local listener without stopping it', async () => {
  const { androidSweepPortAvailable } = await import('../lib/android-sweep-ports.mjs');
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    assert.equal(await androidSweepPortAvailable(port), false);
    assert.equal(server.listening, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await androidSweepPortAvailable(port), true);
});
