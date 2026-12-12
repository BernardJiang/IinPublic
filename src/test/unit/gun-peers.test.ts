/** @jest-environment node */

// Each `gun.opt({ peers })` added one more `connection` listener to the node's Gun WebSocket server,
// and the phone GUI re-sent its LAN peers every discovery pass: after 730 repeats each incoming
// socket was greeted and heard 730 times and the P30's node died at 730 MB (OPEN-125, 2026-12-12).
// Runs in a child process: Gun's server wire and its peer reconnect timers stay out of Jest.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const SCRIPT = `
console.log = () => {};
const http = require('http');
const Gun = require('gun');
const { addGunPeers } = require(${JSON.stringify(path.join(ROOT, 'src/core/gun-peers.ts'))});
const start = () => new Promise((resolve) => { const server = http.createServer(); server.listen(0, '127.0.0.1', () => resolve(server)); });
const make = (web) => Gun({ web, radisk: false, file: false, localStorage: false, multicast: false, axe: false, peers: [] });
const count = (gun) => gun._.opt.ws.web.listeners('connection').length;
(async () => {
  const out = {};
  const plain = make(await start());
  out.plainBefore = count(plain);
  for (let i = 0; i < 3; i++) plain.opt({ peers: ['http://127.0.0.1:9/gun'] });
  out.plainAfter = count(plain);

  const gun = make(await start());
  out.added = [];
  for (let i = 0; i < 5; i++) out.added.push(addGunPeers(gun, ['http://127.0.0.1:9/gun']).length);
  out.added.push(addGunPeers(gun, ['http://127.0.0.1:10/gun', 'http://127.0.0.1:10/gun']).length);
  out.listeners = count(gun);
  out.peers = Object.keys(gun._.opt.peers).sort();
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
})().catch((e) => { process.stdout.write(JSON.stringify({ error: String(e && e.stack || e) })); process.exit(1); });
`;

describe('addGunPeers', () => {
  it('adds each peer once and leaves one connection listener on the Gun WebSocket server', () => {
    const dir = path.join(os.tmpdir(), 'iinpublic-e2e-radata');
    fs.mkdirSync(dir, { recursive: true });
    const script = path.join(dir, 'unit-gun-peers.cjs');
    fs.writeFileSync(script, SCRIPT);
    const raw = execFileSync(process.execPath, ['--import', 'tsx', script], {
      cwd: ROOT, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') }, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const out = JSON.parse(raw.slice(raw.indexOf('{')));
    expect(out.error).toBeUndefined();
    // What Gun does on its own: every opt() stacks another listener.
    expect(out.plainBefore).toBe(1);
    expect(out.plainAfter).toBe(4);
    expect(out.added).toEqual([1, 0, 0, 0, 0, 1]);
    expect(out.listeners).toBe(1);
    expect(out.peers).toEqual(['http://127.0.0.1:10/gun', 'http://127.0.0.1:9/gun']);
  });
});
