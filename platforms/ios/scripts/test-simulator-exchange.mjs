import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const inputs = process.argv.slice(2);
const mode = inputs[0]?.startsWith('--') ? inputs.shift() : '--native';
const checkChatLatency = inputs.at(-1) === '--check-chat-latency';
if (checkChatLatency) inputs.pop();
const [deviceA, deviceB, ...extra] = inputs;
const slow = mode === '--safari-slow';
const normalSafari = mode === '--safari-native-restart';
const mixed = mode === '--safari-native' || normalSafari;
const nativeMedia = mode === '--native-media';
const native = mode === '--native' || nativeMedia;
const journey = mixed || mode === '--safari-turn' || nativeMedia;
const safariB = mode === '--safari-turn';
const chatArrivalBudgetMs = 2_000;
const validMode = native || ['--safari-native', '--safari-native-restart', '--safari-slow', '--safari-turn'].includes(mode);
const simulatorId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
if (!validMode || (checkChatLatency && !normalSafari) || extra.length || !simulatorId.test(deviceA ?? '') ||
    (slow ? !!deviceB : !simulatorId.test(deviceB ?? '') || deviceA.toLowerCase() === deviceB.toLowerCase())) {
  console.error('Usage: npm run test:ios:exchange -- <first-simulator-udid> <second-simulator-udid>');
  console.error('       Add --native-media before the simulator IDs to exercise chat attachment delivery.');
  console.error('   or: npm run test:ios:safari -- --safari-native|--safari-native-restart|--safari-turn <safari-udid> <peer-udid>');
  console.error('       Add --check-chat-latency to --safari-native-restart to enforce the chat budget after the restart checks.');
  console.error('   or: npm run test:ios:safari -- --safari-slow <safari-udid>');
  process.exit(2);
}

const root = fileURLToPath(new URL('../../../', import.meta.url));
const app = path.join(root, 'platforms/ios/build-simulator/Build/Products/Debug-iphonesimulator/IinPublic.app');
const relayEntry = path.join(root, 'dist/server/server/index.js');
const id = 'com.iinpublic.app';
const safariId = 'com.apple.mobilesafari';
const run = randomBytes(4).toString('hex');
const fixturePath = path.join(root, 'platforms/ios/tests/simulator-exchange.js');
const fixture = fs.readFileSync(fixturePath, 'utf8');
const safariHttp = path.join(root, 'platforms/ios/scripts/safari-simulator-http.cjs');
if (native || mixed) {
  assert(fs.existsSync(path.join(app, 'nodejs-project/device-tests/simulator-exchange.js')),
    'Build the Debug simulator app first (platforms/mobile/README.md).');
}
assert(fs.existsSync(relayEntry), 'Stage the shared bundle first (platforms/mobile/README.md).');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-ios-exchange-'));
const launches = new Map();
const safariSessions = new Set();
let hub;
let driver;
let turn;
let staticWeb;

function runToLog(command, args, name, options = {}) {
  const log = path.join(output, name);
  const stream = fs.openSync(log, 'w', 0o600);
  try {
    const child = spawn(command, args, { ...options, stdio: ['ignore', stream, stream] });
    return { child, log };
  } finally {
    fs.closeSync(stream);
  }
}

async function waitForLine({ child, log }, prefix, timeout) {
  const deadline = Date.now() + timeout;
  do {
    const line = fs.readFileSync(log, 'utf8').split('\n').find((entry) => entry.startsWith(prefix));
    if (line) return JSON.parse(line.slice(prefix.length));
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Process exited. See ${log}`);
    await wait(400);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${prefix.trim()} in ${log}`);
}

async function unusedPort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

function stopApp(device) {
  const launch = launches.get(device);
  if (!launch) return;
  try {
    execFileSync('/usr/bin/xcrun', ['simctl', 'terminate', device, id], { stdio: 'ignore', timeout: 10_000 });
  } finally {
    launch.child.kill();
    launches.delete(device);
  }
}

async function stopRelay() {
  const child = hub.child;
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill();
  });
}

async function exchange(device, port, hubUrl, role, expected) {
  const phase = expected ? 'relaunch' : 'exchange';
  const launch = runToLog('/usr/bin/xcrun', ['simctl', 'launch', '--console', device, id], `${role}-${phase}.log`, {
    env: {
      ...process.env,
      SIMCTL_CHILD_IINPUBLIC_LOCAL_PORT: String(port),
      SIMCTL_CHILD_IINPUBLIC_HUB_GUN_URL: hubUrl,
      SIMCTL_CHILD_IINPUBLIC_LAN_DISCOVERY_ENABLED: '0',
      SIMCTL_CHILD_IINPUBLIC_E2E_PORTABLE_CORE: '0',
      SIMCTL_CHILD_IINPUBLIC_SIMULATOR_EXCHANGE: JSON.stringify({ role, run, phase, expected, journey, nativeMedia }),
    },
  });
  launches.set(device, launch);
  const result = await waitForLine(launch, '[ios-exchange] ', 240_000);
  assert(!result.error, `Simulator ${role} (${phase}): ${result.error}`);
  return result;
}

async function webDriver(base, resource, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(base + resource, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(270_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`Safari WebDriver ${method} ${resource}: ${result.value?.message ?? response.status}`);
  return result.value;
}

async function safariExchange(base, device, hubUrl, role) {
  const { sessionId, capabilities } = await webDriver(base, '/session', {
    capabilities: { alwaysMatch: {
      browserName: 'Safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': device,
    } },
  });
  const session = `${base}/session/${sessionId}`;
  safariSessions.add(session);
  assert.equal(capabilities.platformName, 'iOS');
  assert.equal(capabilities['safari:useSimulator'], true);
  assert.equal(capabilities['safari:deviceUDID'].toLowerCase(), device.toLowerCase());
  console.log(`Safari ${role} is running on iOS ${capabilities['safari:platformVersion']} Simulator.`);
  await webDriver(session, '/timeouts', { script: 240_000, pageLoad: 45_000 });
  await webDriver(session, '/url', { url: hubUrl.replace(/\/gun$/, mode === '--safari-turn' ? '/?e2e_hub_turn=1' : '/') });
  const result = await runSafariScenario(session, role, slow ? 'slow-hub' : 'exchange');
  return { ...result, safariVersion: capabilities.browserVersion, iosVersion: capabilities['safari:platformVersion'] };
}

async function runSafariScenario(session, role, phase, expected) {
  const result = await webDriver(session, '/execute/async', {
    script: `const done = arguments[arguments.length - 1];
      const runExchange = ${fixture}
      runExchange(arguments[0]).then(done, (error) => done({ error: error.message }));`,
    args: [{ role, run, runtime: 'safari', phase, expected, journey }],
  });
  assert(!result.error, `Safari ${role} (${phase}): ${result.error}`);
  return result;
}

function safariScenario(phase, expected) {
  return { role: 'A', run, runtime: 'safari', phase, expected, journey };
}

async function openRegularSafari(server, hubUrl, phase) {
  const url = new URL('/', hubUrl);
  url.search = new URLSearchParams({ iosSimulatorRun: run, phase });
  execFileSync('/usr/bin/xcrun', ['simctl', 'openurl', deviceA, url.href], { stdio: 'inherit' });
  const result = await waitForLine(server, '[ios-safari] ', 180_000);
  assert(result && !result.error, `Safari (${phase}): ${result?.error ?? 'missing result'}`);
  return result;
}

// Safari can keep a SharedWorker alive after its only page leaves. Instrument just the
// loopback exchange origin so we can close that worker and test a cold read from IndexedDB.
const closeWorkerHook = `
  function listenForSimulatorClose(port) {
    port.addEventListener('message', (event) => {
      if (event.data?.type !== 'ios-simulator-close-worker') return;
      event.stopImmediatePropagation();
      port.postMessage({ type: 'ios-simulator-worker-closed' });
      self.close();
    }, true);
  }
  if ('onconnect' in self) self.addEventListener('connect', (event) => listenForSimulatorClose(event.ports[0]));
  else listenForSimulatorClose(self);
`;

function assertExchange(a, b) {
  assert.notEqual(a.identity, b.identity, 'The peers must have distinct identities.');
  assert.equal(a.peer, b.author);
  assert.equal(b.peer, a.author);
  assert.deepEqual(a.incoming, b.own);
  assert.deepEqual(b.incoming, a.own);
  console.log('Passed both directions over the direct graph. Each simulator received the other simulator’s Talk.');
}

function assertJourney(a, b, arrivalBudgetMs = chatArrivalBudgetMs) {
  assertExchange(a, b);
  assert(a.conversationId && a.conversationId === b.conversationId, 'The peers did not open the same matched conversation.');
  const arrivals = [];
  for (const [sender, receiver] of [[a, b], [b, a]]) {
    for (const index of [1, 2, 3, 4]) {
      const arrival = receiver.receivedAt[index] - sender.sent[index].startedAt;
      assert(arrival >= 0 && arrival <= arrivalBudgetMs, `Message ${index} arrived in ${arrival} ms.`);
      arrivals.push(arrival);
    }
  }
  console.log('Passed the matching answers, shared conversation, and four ordered direct messages in each direction.');
  return Math.max(...arrivals);
}

console.log(`Simulator exchange evidence directory: ${output}`);
try {
  const devices = JSON.parse(execFileSync('/usr/bin/xcrun', ['simctl', 'list', 'devices', 'available', '-j']));
  const iPhones = Object.entries(devices.devices).filter(([key]) => key.includes('.iOS-'))
    .flatMap(([, entries]) => entries).filter((entry) => entry.deviceTypeIdentifier?.includes('.iPhone-'));
  for (const device of slow ? [deviceA] : [deviceA, deviceB]) {
    assert(iPhones.some((entry) => entry.udid.toLowerCase() === device.toLowerCase()), 'Select two available iPhone simulators.');
    execFileSync('/usr/bin/xcrun', ['simctl', 'bootstatus', device, '-b'], { stdio: 'inherit' });
    if (native || (mixed && device === deviceB)) {
      execFileSync('/usr/bin/xcrun', ['simctl', 'install', device, app], { stdio: 'inherit' });
    }
  }

  const webRoot = path.resolve(process.env.IINPUBLIC_SAFARI_WEB_ROOT || path.join(root, 'dist/web'));
  fs.mkdirSync(path.join(output, 'dist'));
  fs.symlinkSync(webRoot, path.join(output, 'dist/web'), 'dir');
  fs.symlinkSync(path.join(root, 'public'), path.join(output, 'public'), 'dir');
  let turnEnv = {};
  if (mode === '--safari-turn') {
    assert(process.env.IINPUBLIC_SAFARI_WEB_ROOT, 'Set IINPUBLIC_SAFARI_WEB_ROOT to the DISABLE_HMR=true web build.');
    const socket = dgram.createSocket('udp4');
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, '127.0.0.1', resolve);
    });
    const { port } = socket.address();
    await new Promise((resolve) => socket.close(resolve));
    const secret = randomBytes(24).toString('hex');
    // Keep node-turn's allocation and nonce timers in a disposable child.
    turn = runToLog(process.execPath, ['--import', 'tsx', '-e', `
      const { startLocalTurnServer } = require(process.argv[1]);
      startLocalTurnServer(Number(process.argv[2]), process.env.TURN_SHARED_SECRET).then((server) => {
        console.log('[ios-turn-ready] ' + JSON.stringify({ port: server.port }));
        let reported = 0;
        setInterval(() => {
          const seen = server.relaysSeen();
          if (seen > reported) {
            reported = seen;
            console.log('[ios-turn-allocations] ' + seen);
          }
        }, 200).unref();
      }).catch((error) => { console.error(error); process.exitCode = 1; });
    `, path.join(root, 'tests/e2e/helpers/local-turn-server.ts'), String(port)], 'turn.log', {
      cwd: root, env: { PATH: process.env.PATH, TURN_SHARED_SECRET: secret },
    });
    await waitForLine(turn, '[ios-turn-ready] ', 10_000);
    turnEnv = { TURN_SERVER_HOST: '127.0.0.1', TURN_SERVER_PORT: String(port), TURN_SHARED_SECRET: secret };
  }
  // Run the real relay routes with a temporary store and a loopback-only listener.
  hub = runToLog(process.execPath, ['-e', `
    const { default: Server } = require(process.argv[1]);
    const { server } = new Server();
    if (process.argv[2] === 'regular-safari') {
      const { safariTestRoutes } = require(process.argv[3]);
      const fixture = require('node:fs').readFileSync(process.argv[4], 'utf8');
      const routes = safariTestRoutes('dist/web', fixture, JSON.parse(process.argv[5]));
      const [serve] = server.listeners('request');
      server.removeListener('request', serve);
      server.on('request', (req, res) => routes(req, res, () => serve.call(server, req, res)));
    }
    if (process.argv[2] === 'mixed') {
      const worker = require('node:fs').readFileSync('dist/web/core-worker.js', 'utf8');
      const [serve] = server.listeners('request');
      server.removeListener('request', serve);
      server.on('request', (req, res) => {
        if (req.method === 'GET' && req.url.split('?')[0] === '/core-worker.js') {
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(worker + '\\n' + process.argv[3]);
        } else {
          serve.call(server, req, res);
        }
      });
    }
    if (process.argv[2] === 'slow') {
      let released = false;
      const held = [];
      const [serve] = server.listeners('request');
      server.removeListener('request', serve);
      server.on('request', (req, res) => {
        if (req.method === 'GET' && req.url.split('?')[0] === '/api/chatrooms' && !released) {
          held.push({ req, res });
        } else if (req.method === 'POST' && req.url === '/__ios-test/release-places') {
          released = true;
          const pending = held.splice(0).filter((request) => !request.res.destroyed);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({held: pending.length}));
          for (const request of pending) serve.call(server, request.req, request.res);
        } else {
          serve.call(server, req, res);
        }
      });
    }
    server.listen(0, '127.0.0.1', function () {
      console.log('[ios-hub] ' + JSON.stringify({ port: this.address().port }));
    });
  `, relayEntry, ...(normalSafari ? ['regular-safari', safariHttp, fixturePath, JSON.stringify(safariScenario('exchange'))]
    : [slow ? 'slow' : mixed ? 'mixed' : 'normal', closeWorkerHook])], 'relay.log', {
    cwd: output,
    env: { PATH: process.env.PATH, NODE_ENV: 'production', RELAY_ONLY_HUB: '1', STAR_SERVER_PERSISTENCE: 'ephemeral',
      E2E_GUN_MEMORY_ONLY: '1', IINPUBLIC_NODE_MODULES_ROOT: path.join(root, 'node_modules'), ...turnEnv },
  });
  const relay = await waitForLine(hub, '[ios-hub] ', 30_000);
  const hubUrl = `http://127.0.0.1:${relay.port}/gun`;
  if (normalSafari) {
    const port = await unusedPort();
    const [a, b] = await Promise.all([
      openRegularSafari(hub, hubUrl, 'exchange'),
      exchange(deviceB, port, hubUrl, 'B'),
    ]);
    // Record chat timing, but reach the restart check even if the separate chat budget is exceeded.
    const result = { exchanged: { a, b }, worstArrivalMs: assertJourney(a, b, Infinity) };
    const saveResult = () => fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
    saveResult();

    stopApp(deviceB);
    await stopRelay();
    execFileSync('/usr/bin/xcrun', ['simctl', 'terminate', deviceA, safariId], { stdio: 'inherit' });
    execFileSync('/usr/bin/xcrun', ['simctl', 'shutdown', deviceA], { stdio: 'inherit' });
    console.log('Stopped native peer and relay, terminated Safari, and shut down its simulator.');

    result.restored = { b: await exchange(deviceB, port, 'http://127.0.0.1:1/gun', 'B', b) };
    saveResult();
    stopApp(deviceB);
    console.log('Passed offline native relaunch with the same Keychain identity and both local Talk bodies.');

    staticWeb = runToLog(process.execPath, ['-e', `
      const options = JSON.parse(process.argv[2]);
      options.fixture = require('node:fs').readFileSync(options.fixturePath, 'utf8');
      require(process.argv[1]).serveOffline(options);
    `, safariHttp, JSON.stringify({
      port: relay.port, webRoot, publicRoot: path.join(root, 'public'), gunRoot: path.join(root, 'node_modules/gun'),
      fixturePath, scenario: safariScenario('relaunch', a),
    })], 'safari-restart-web.log');
    await waitForLine(staticWeb, '[ios-static] ', 10_000);
    assert.equal((await fetch(hubUrl)).status, 404, 'The relay responded during Safari verification');
    execFileSync('/usr/bin/xcrun', ['simctl', 'bootstatus', deviceA, '-b'], { stdio: 'inherit' });
    result.restored.a = await openRegularSafari(staticWeb, hubUrl, 'relaunch');
    saveResult();
    console.log('Passed a full Safari restart with a new Gun worker, the same identity and both Talk bodies.');
    console.log(`Slowest direct chat arrival: ${result.worstArrivalMs} ms (target ${chatArrivalBudgetMs} ms).`);
    if (checkChatLatency) {
      assert(result.worstArrivalMs <= chatArrivalBudgetMs, 'Direct chat delivery exceeded the time budget.');
    }
  } else if (!native) {
    const port = await unusedPort();
    driver = runToLog('safaridriver', ['--port', String(port)], 'safaridriver.log');
    const base = `http://127.0.0.1:${port}`;
    for (let attempt = 0; ; attempt += 1) {
      try { await fetch(base + '/status', { signal: AbortSignal.timeout(1_000) }); break; } catch (error) {
        if (attempt === 30 || driver.child.exitCode !== null) throw error;
        await wait(200);
      }
    }
    if (slow) {
      const result = await safariExchange(base, deviceA, hubUrl, 'A');
      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
      console.log('Passed fresh Safari start, Contacts filters and Me with the Places response held.');
    } else {
      const nativePort = safariB ? undefined : await unusedPort();
      const [a, b] = await Promise.all([
        safariExchange(base, deviceA, hubUrl, 'A'),
        safariB ? safariExchange(base, deviceB, hubUrl, 'B') : exchange(deviceB, nativePort, hubUrl, 'B'),
      ]);
      const worstArrivalMs = assertJourney(a, b);
      let relaysSeen;
      if (turn) {
        const observations = fs.readFileSync(turn.log, 'utf8').matchAll(/^\[ios-turn-allocations\] ([0-9]+)$/gm);
        relaysSeen = Math.max(0, ...Array.from(observations, (match) => Number(match[1])));
        assert(relaysSeen >= 2, 'Both Safari peers must have a TURN relay allocation.');
        console.log(`The TURN server observed ${relaysSeen} concurrent allocations.`);
      }
      const result = {
        exchanged: { a, b }, relaysSeen, worstArrivalMs,
      };
      const saveResult = () => fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
      saveResult();
      if (mode === '--safari-native') {
        stopApp(deviceB);
        const [session] = safariSessions;
        // Close the worker and leave the page inside the same Safari automation data store.
        const closed = await webDriver(session, '/execute/async', {
          script: `const done = arguments[arguments.length - 1];
            const port = window.__iinpublic_app.getApp().gunService.getBridge().worker;
            const timer = setTimeout(() => done(false), 3000);
            port.addEventListener('message', ({ data }) => {
              if (data?.type !== 'ios-simulator-worker-closed') return;
              clearTimeout(timer);
              done(true);
            });
            port.postMessage({ type: 'ios-simulator-close-worker' });`, args: [],
        });
        assert(closed, 'Safari Gun worker did not acknowledge its shutdown');
        await webDriver(session, '/url', { url: 'about:blank' });
        await stopRelay();

        result.restored = { b: await exchange(deviceB, nativePort, 'http://127.0.0.1:1/gun', 'B', b) };
        saveResult();
        stopApp(deviceB);
        console.log('Passed offline native relaunch with the same Keychain identity and both local Talk bodies.');

        // Keep the same Safari origin for IndexedDB. Serve files only, with no relay behind them.
        staticWeb = runToLog(process.execPath, [path.join(root, 'scripts/e2e-static-web.mjs'), String(relay.port)], 'safari-relaunch-web.log', {
          cwd: root,
          env: { PATH: process.env.PATH, E2E_BIND_HOST: '127.0.0.1', E2E_STATIC_WEB_ROOT: webRoot },
        });
        const pageUrl = new URL('/', hubUrl).href;
        const deadline = Date.now() + 10_000;
        for (;;) {
          const ready = await fetch(pageUrl, { signal: AbortSignal.timeout(1_000) }).then((response) => response.ok, () => false);
          if (ready) break;
          assert(Date.now() < deadline && staticWeb.child.exitCode === null, `Static Safari server did not start. See ${staticWeb.log}`);
          await wait(200);
        }
        await webDriver(session, '/url', { url: pageUrl });
        result.restored.a = await runSafariScenario(session, 'A', 'relaunch', a);
        saveResult();
        console.log('Passed Safari page reopen with a new worker, the same browser identity and both local Talk bodies.');
      }
    }
  } else {
    const portA = await unusedPort();
    let portB = await unusedPort();
    while (portB === portA) portB = await unusedPort();
    const [a, b] = await Promise.all([
      exchange(deviceA, portA, hubUrl, 'A'),
      exchange(deviceB, portB, hubUrl, 'B'),
    ]);
    if (nativeMedia) {
      assertJourney(a, b, Infinity);
      assert(a.attachment && a.attachment === b.attachment, 'The peers did not render the same file.');
      console.log('Passed direct chat attachment delivery and verified the file is available on both simulators.');
    } else {
      assertExchange(a, b);
    }

    stopApp(deviceA);
    stopApp(deviceB);
    await stopRelay();
    const offline = 'http://127.0.0.1:1/gun';
    const restoredA = await exchange(deviceA, portA, offline, 'A', a);
    stopApp(deviceA);
    const restoredB = await exchange(deviceB, portB, offline, 'B', b);
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ exchanged: { a, b }, restored: { a: restoredA, b: restoredB } }, null, 2));
    console.log('Passed offline relaunch on both simulators. Each kept its Keychain identity and both Talk bodies.');
  }
} finally {
  for (const device of launches.keys()) {
    try { stopApp(device); } catch { /* Preserve the original test result. */ }
  }
  await Promise.allSettled(Array.from(safariSessions, (session) => webDriver(session, '', undefined, 'DELETE')));
  hub?.child.kill();
  driver?.child.kill();
  turn?.child.kill();
  staticWeb?.child.kill();
}
